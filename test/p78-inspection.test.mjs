import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, authorize, session } from './review-helpers.mjs';
import { checkDelivery, sourceIds } from '../dist/planner/index.js';
import { downstream, returnPreview, receiptSignals, retrySummary } from '../panel/inspection.mjs';

const signals = (rule, text) =>
  receiptSignals(
    { checks: [rule] },
    {
      result: { text },
      check: { items: [checkDelivery(rule, text)] },
    },
    sourceIds,
  );
test('P7.8 编号只按原始文本核对，附注与第三行多余内容单列，不替用户裁定', () => {
  const rule = { format: 'notice', sources: ['F1', 'F2', 'F3'] };
  const good = '通知\n正文\n依据 F1 F2 F3';
  assert.ok(signals(rule, good).every((x) => !x.attention));
  const bad = '通知\n正文 F3\n依据 F1 F2\n附注 F3';
  const findings = signals(rule, bad);
  assert.deepEqual(
    findings.filter((x) => x.attention).map((x) => x.label),
    ['最终回复 · F3', '最终回复 · 三行公告', '依据行'],
  );
  assert.match(findings.find((x) => x.label.includes('三行')).detail, /多出 1 行/);
  const c = { acceptance: '须附编号 1、2、3，缺件退回补齐' };
  const r = { result: { text: '编号 1、2、23。' } };
  assert.deepEqual(
    receiptSignals(c, r, sourceIds)
      .filter((x) => x.attention)
      .map((x) => x.label),
    ['编号 3'],
  );
  assert.deepEqual(receiptSignals({ acceptance: '请复核事实' }, r, sourceIds), []);
  assert.equal(r.result.text, '编号 1、2、23。');
});
test('P7.8 负、零增量和重放逐项核对，不能用相同操作的第二个增量冒充覆盖', () => {
  const spec = { format: 'vectors', suite: 'counter', coverage: ['negative', 'zero', 'replay'] };
  const example = (op, delta, value, seen) => ({
    event: { op, delta },
    point: 'ok',
    expected: { ack: true, state: { value, seen } },
  });
  const steps = [example('x', -4, 3, ['x']), example('x', 0, 3, ['x'])];
  const raw = () =>
    [
      '```js',
      'function apply(){ throw Error("must not execute"); }',
      '```',
      '```json',
      JSON.stringify([{ initial: { value: 7, seen: [] }, steps }]),
      '```',
    ].join('\n');
  assert.equal(checkDelivery(spec, raw()).ok, false);
  assert.match(signals(spec, raw()).find((x) => x.label.includes('零增量')).detail, /必测缺项/);
  steps.push(example('y', 0, 3, ['x', 'y']));
  const verified = checkDelivery(spec, raw());
  assert.equal(verified.ok, true, verified.errors.join());
  assert.equal(verified.engineering.codeExecuted, false);
  assert.ok(
    signals(spec, raw())
      .filter((x) => /负增量|零增量|重放/.test(x.label))
      .every((x) => !x.attention && x.detail.includes('独立实测')),
  );
});
test('P7.8 较小版本更新另一个对象不应被抑制，也不能改变其他对象', () => {
  const rule = { format: 'vectors', suite: 'revision', coverage: ['crossId', 'replay'] };
  const a = { id: 'A', revision: 8, text: 'a' },
    b = { id: 'B', revision: 1, text: 'b' };
  const records = [a, b],
    steps = [{ event: b, point: 'ok', repeat: 2, expected: { ack: true, records } }];
  const text = () =>
    [
      '```js',
      'function merge(){}',
      '```',
      '```json',
      JSON.stringify([{ initial: [a], steps }]),
      '```',
    ].join('\n');
  assert.equal(checkDelivery(rule, text()).ok, true);
  assert.equal(signals(rule, text()).find((x) => x.label.includes('跨对象')).attention, false);
  records[0] = { ...a, text: 'x' };
  assert.equal(checkDelivery(rule, text()).ok, false);
});
for (const host of ['codex', 'dsh']) {
  test('P7.8 ' + host + ' 未决只查原号，退回按实际依赖撤销，已花用量保留，重审前无新派遣', (t) => {
    const { e } = fixture(t);
    const id = e.create({
      host,
      draft: {
        goal: '按约核验',
        tasks: [
          { id: 'A', title: '待核对原稿' },
          { id: 'B', title: '等待', dependsOn: ['A'], receiveFrom: [] },
          { id: 'C', title: '接收', dependsOn: ['B'] },
          { id: 'D', title: '独立' },
        ],
      },
    });
    const [a, b, c, d] = authorize(e, id, ['A', 'B', 'C', 'D']);
    const sent = e.start(id, 1, a, 'lostReceipt');
    const unknown = e.ingest(sent.id, null);
    assert.equal(unknown.state, 'unknown');
    assert.throws(() => authorize(e, id, ['A'], true));
    assert.equal(e.start(id, 1, a).id, sent.id);
    const r = e.reconcile(id, 1, sent.id);
    assert.equal(r.state, 'completed');
    assert.equal(e.host.count(), 1);
    const before = e.view(id);
    assert.deepEqual(
      downstream(before.rows, 'A').map((r) => r.id),
      ['B', 'C'],
    );
    assert.match(returnPreview(before.rows, 'A'), /撤销 B、C/);
    const returned = e.accept(id, 1, r.id, r.resultHash, { reason: 'materials', severe: false });
    assert.deepEqual(returned.invalidated, ['B', 'C']);
    const next = e.view(id);
    assert.equal(next.rows.find((x) => x.id === 'D').permit.id, d);
    assert.equal(next.rows.find((x) => x.id === 'D').state, 'approved');
    const line = retrySummary(
      next,
      next.rows.find((x) => x.id === 'A'),
      { money: () => '未知', size: (x) => x + ' Token' },
      { run: r.id, invalidated: returned.invalidated },
    );
    assert.match(line, /撤销的下游许可 B、C.*需核对许可 A、B、C.*上沿 \d+ Token/);
    for (const stale of [b, c]) assert.throws(() => e.start(id, 1, stale));
    const q = e.review(session, id, 1, ['A', 'B', 'C']);
    assert.throws(() => e.confirm(session, q.key, q.seal), { code: 'RETRY_CONSENT' });
    assert.equal(q.body.budgetSummary.used.starts, 1);
    assert.equal(e.host.count(), 1);
    const again = e.confirm(session, q.key, q.seal, true);
    assert.equal(again.permits.length, 3);
    assert.equal(e.host.count(), 1);
    assert.equal(e.view(id).runs[0].id, r.id);
  });
}
