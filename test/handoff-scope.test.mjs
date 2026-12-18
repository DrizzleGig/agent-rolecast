import test from 'node:test';
import assert from 'node:assert/strict';
import { plan } from '../dist/planner/index.js';
import { fixture, authorize, accept, save, session } from './review-helpers.mjs';
import { offline, manual, permit } from './p71-helpers.mjs';
import { workOrder } from '../codex/work.mjs';

const parent = (id) => ({ id, title: '人工 ' + id, method: 'manual' });
const doc = (id, dependsOn = []) => ({ id, title: '撰写说明 ' + id, kind: 'document', dependsOn });
const shared = { writes: ['shared.md'] };
const pair = (host) => ({
  host,
  draft: {
    goal: '排队',
    tasks: [
      { ...parent('P'), ...shared },
      { ...doc('D'), ...shared },
    ],
  },
});
test('P7.0 接收来源按显式依赖规范化，保留空集，拒绝重复、未知、越界与自指', () => {
  const draft = { goal: '来源', tasks: [parent('P'), parent('Q'), parent('A'), doc('D', ['P', 'Q'])] };
  const read = () => plan(draft, 'codex').rows.at(-1).receiveFrom;
  const d = draft.tasks.at(-1);
  assert.deepEqual(read(), ['P', 'Q']);
  d.receiveFrom = ['Q', 'P'];
  assert.deepEqual(read(), ['P', 'Q']);
  d.receiveFrom = [];
  assert.deepEqual(read(), []);
  for (const bad of [['A'], ['D'], ['P', 'P'], ['Z'], null, 'P']) {
    d.receiveFrom = bad;
    assert.throws(read);
  }
});
for (const host of ['codex', 'dsh']) {
  test('P7.0 ' + host + ' 自动串行保留等待与完整性检查，排除未声明的摘要', (t) => {
    const e = offline(t, host),
      id = e.create(pair(host));
    const p = permit(e, id, 'D');
    assert.throws(() => e.claim(id, 1, p), { code: 'WAITING' });
    manual(e, id, 'P', 'SYNTHETIC-P');
    const r = e.claim(id, 1, p);
    const { contract: c, facts, files } = e.validateClaim(r.id, r.key);
    assert.deepEqual(c.deps, ['P']);
    assert.deepEqual(facts, []);
    assert.deepEqual(c.receiveFrom, []);
    assert.equal(c.format, 5);
    assert.equal(workOrder(c, facts, files).text.includes('SYNTHETIC-P'), false);
    assert.deepEqual(e.run(r.id).inputs, []);
    assert.throws(() => workOrder(c, [{ from: 'P', text: 'SYNTHETIC-P' }], files), {
      code: 'INPUT_CHANGED',
    });
    assert.equal(e.run(r.id).possiblySent, false);
    assert.throws(() => e.checkHost(e.view(id), { ...c, format: 1 }), { code: 'PLAN_STALE' });
    assert.throws(() => e.checkHost(e.view(id), { ...c, receiveFrom: ['P'] }), { code: 'PLAN_STALE' });
    e.sql("UPDATE handoffs SET active=0 WHERE task='P'");
    assert.throws(() => e.validateClaim(r.id, r.key), { code: 'WAITING' });
  });
  test('P7.0 ' + host + ' 只发送指定来源，禁止排除项摘录，其他项按原顺序交全文或选行', (t) => {
    const e = offline(t, host),
      raw = {
        host,
        draft: {
          goal: '按项交接',
          tasks: [
            parent('P'),
            parent('Q'),
            parent('R'),
            { ...doc('D', ['P', 'Q', 'R']), receiveFrom: ['R', 'P'] },
          ],
        },
      };
    const id = e.create(raw);
    for (const task of ['P', 'Q', 'R']) manual(e, id, task, task + '1\n' + task + '2');
    const pick = (from) => ({ D: { mode: 'excerpt', excerpts: [{ from, lines: [1] }] } });
    assert.throws(() => e.revise(id, 1, { ...raw, context: pick('Q') }), { code: 'CONTEXT' });
    save(e, id, (s) => (s.context = pick('R')));
    const r = e.claim(id, 2, permit(e, id, 'D'));
    const { facts } = e.validateClaim(r.id, r.key);
    assert.deepEqual(facts, [
      { from: 'P', text: 'P1\nP2' },
      { from: 'R', text: 'R1' },
    ]);
    assert.equal(e.view(id).rows.at(-1).estimate.materials.handoffBytes, 7);
  });
}
test('P7.0 模拟路径的空接收仍等待，改动只影响本项及其下游，独立许可保留', (t) => {
  const { e } = fixture(t);
  const id = e.create({
    host: 'codex',
    draft: { goal: '变更', tasks: [parent('P'), doc('D', ['P']), doc('X', ['D']), doc('E')] },
  });
  const [d, , other] = authorize(e, id, ['D', 'X', 'E']);
  manual(e, id, 'P', 'protected');
  const change = save(e, id, (s) => (s.draft.tasks[1].receiveFrom = []));
  assert.deepEqual(
    change.changes.map((x) => x.id),
    ['D', 'X'],
  );
  assert.deepEqual(change.changes[0].fields.find((x) => x.key === 'receiveFrom').after, []);
  assert.throws(() => e.claim(id, 2, d));
  assert.deepEqual(e.start(id, 2, authorize(e, id, ['D'])[0]).inputs, []);
  assert.equal(e.start(id, 2, other).state, 'completed');
});
test('P7.0 显式排除前序后不能通过复用继承，单独确认不批准前序，撤回仍传播', (t) => {
  const { e } = fixture(t);
  const input = {
    host: 'codex',
    context: { A: { mode: 'keep' } },
    draft: { goal: '隔离', tasks: [doc('A'), { ...doc('B', ['A']), receiveFrom: [] }] },
  };
  const id = e.create(input);
  authorize(e, id, ['B']);
  assert.equal(e.view(id).rows[0].state, 'pending');
  function first() {
    const q = e.review(session, id, 1, ['A']);
    return e.confirm(session, q.key, q.seal, false, false, true).permits[0].id;
  }
  e.revoke(id, 1, first());
  assert.notEqual(e.view(id).rows[1].state, 'approved');
  accept(e, id, first());
  assert.equal(e.view(id).rows[1].contextOptions.reuse, false);
  input.context.B = { mode: 'reuse' };
  assert.throws(() => e.revise(id, 1, input), { code: 'CONTEXT' });
});
