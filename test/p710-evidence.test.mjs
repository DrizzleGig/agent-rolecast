import test from 'node:test';
import assert from 'node:assert/strict';
import { checkDelivery, delivery, deliveryBrief, exactIds } from '../dist/planner/index.js';
import { inspectDelivery, requireDelivery } from '../review/delivery.mjs';
import { transition } from '../review/transition.mjs';
import { Engine } from '../review/engine.mjs';
import { practiceStore } from '../review/ledger.mjs';
import { authorize, save } from './review-helpers.mjs';
import { recoveryDecision, recoveryMeter } from '../panel/quick.mjs';
import { suggestedIds } from '../panel/delivery.mjs';

const rule = { format: 'text', evidenceIds: { required: ['001', '343', 'V3'], advisory: ['V4'] } };
const good = '已核验 001、343 和 V3。';
test('P7.10 完整证据编号保留大小写和前导零，旧文字规则不被重写', () => {
  assert.deepEqual(suggestedIds('须附编号 001、343、343，复核'), ['001', '343']);
  for (const x of [
    '001、3430、V3',
    '001、0343、V3',
    '001、343.5、V3',
    '1、343、V3',
    '001、343、v3',
    '001、342–344、V3',
    '001、001、V3',
    '001、343、V2-V4',
    '001、343、V2–V4',
    '001、V3、T343',
  ]) {
    const r = checkDelivery(rule, x);
    assert.equal(r.ok, false, x);
  }
  assert.equal(checkDelivery({ format: 'text', required: ['343'] }, '3430').ok, true);
  assert.equal(exactIds('001，V3。').has('001'), true);
  const r = checkDelivery(rule, good);
  assert.equal(r.ok, true);
  assert.equal(r.warnings.length, 1);
  assert.equal(checkDelivery(rule, good + ' V4 未核实。').codes.entries.at(-1).uncertain, true);
  assert.match(deliveryBrief(rule), /必需证据编号 001、343、V3.*提示证据编号 V4/s);
  for (const spec of [
    {},
    { required: [] },
    { required: ['a', 'a'] },
    { required: ['A'], advisory: ['A'] },
    { required: ['1 2'] },
    { required: ['1.0'] },
    { required: [1] },
    { unknown: ['a'] },
    { required: Array.from({ length: 33 }, (_, i) => String(i)) },
  ]) {
    assert.throws(() => delivery({ evidenceIds: spec }));
  }
});
test('P7.10 采用提示或必需编号不削弱旧三段约束，空白补证仍被拦截', () => {
  const base = { format: 'evidence' };
  for (const text of ['没有三段结构', '已验证\n核实 001\n不能证明\n没有依据\n最小补证步骤']) {
    const { errors } = checkDelivery(base, text);
    assert.ok(errors.length);
    for (const mode of ['required', 'advisory']) {
      const result = checkDelivery({ ...base, evidenceIds: { [mode]: ['001'] } }, text);
      assert.equal(result.ok, false);
      assert.ok(errors.every((message) => result.errors.includes(message)));
    }
  }
  const complete = '已验证\n核实 001\n不能证明\n内容待查\n最小补证步骤\n补查来源';
  assert.equal(checkDelivery({ ...base, evidenceIds: { required: ['001'] } }, complete).ok, true);
  assert.equal(checkDelivery({ ...base, evidenceIds: { advisory: ['002'] } }, complete).ok, true);
});
test('P7.10 只有指定文件和约定证据段可以满足必需编号，提示项不阻断', () => {
  const a = { ...rule, target: 'draft.md', format: 'sections' },
    c = { checks: [a] };
  const text = '【正文】\n' + good + '\n【依据】\n001、V3\n【未验证】\n343 仍在核实';
  const file = (content) => [{ path: 'draft.md', content }];
  assert.throws(() => requireDelivery(c, { text: good }, file(text)), { code: 'DELIVERY' });
  assert.throws(() => requireDelivery(c, { text: good }, []), { code: 'DELIVERY' });
  assert.equal(inspectDelivery(c, {}, [...file(text), ...file(good)]).ok, false);
  const result = requireDelivery(c, {}, file(text.replace('001、V3', good)));
  assert.equal(result.items[0].codes.entries[1].uncertain, true);
  const section = { ...rule, format: 'evidence' };
  const doc = '已验证\n完成 001、V3\n不能证明\n343 不可确认\n最小补证步骤\n读取来源';
  assert.equal(checkDelivery(section, doc).ok, false);
  assert.equal(checkDelivery(section, doc.replace('001、V3', good)).ok, true);
  assert.equal(
    checkDelivery(
      { format: 'evidence', evidenceIds: { advisory: ['A'] } },
      '已验证一条，不能证明另一条，最小补证步骤是复核',
    ).ok,
    true,
  );
});
for (const host of ['codex', 'dsh']) {
  function setup(t) {
    const queue = ['001 3430 V3', good, '汇总'];
    const engine = new Engine({
      [practiceStore]: (_env, rec) => {
        rec.result.text = queue.shift();
      },
    });
    t.after(() => engine.close());
    const id = engine.create({
      host,
      draft: {
        goal: '按约核验',
        tasks: [
          { id: 'B', title: '核对清单', delivery: structuredClone(rule) },
          { id: 'C', title: '仅接收核验结果', dependsOn: ['B'], receiveFrom: ['B'] },
        ],
      },
    });
    return { engine, id };
  }
  test('P7.10 ' + host + ' 缺件拒绝两种验收入口，退回撤销旧许可，补齐仅传新摘要', (t) => {
    const { engine: e, id } = setup(t);
    const v = e.view(id);
    assert.equal(v.rows[0].contract.format, 7);
    assert.equal(transition(e, 'p7.9').counts.unsupported, 1);
    for (const name of ['p7.10', '0.7.10', 'v0.7.10'])
      assert.equal(transition(e, name).counts.unsupported, 0);
    const [b, c] = authorize(e, id, ['B', 'C']);
    const first = e.start(id, 1, b);
    assert.equal(first.check.ok, false);
    for (const f of [undefined, { reason: 'pass', severe: false }])
      assert.throws(() => e.accept(id, 1, first.id, first.resultHash, f), { code: 'DELIVERY' });
    assert.deepEqual(e.view(id).rows[1].waiting, ['B']);
    assert.throws(() => e.start(id, 1, c));
    const out = e.accept(id, 1, first.id, first.resultHash, { reason: 'materials', severe: false });
    assert.equal(out.state, 'failed');
    assert.throws(() => e.start(id, 1, c));
    assert.equal(e.view(id).runs.length, 1);
    const second = e.start(id, 1, authorize(e, id, ['B'], true)[0]);
    assert.equal(second.check.ok, true);
    assert.throws(() => e.accept(id, 1, second.id, first.resultHash));
    e.accept(id, 1, second.id, second.resultHash);
    assert.throws(() => e.start(id, 1, c));
    const final = e.start(id, 1, authorize(e, id, ['C'])[0]);
    assert.equal(final.inputs.length, 1);
    assert.equal(final.inputs[0].run, second.id);
    assert.equal(final.inputs[0].hash, second.resultHash);
  });
  test('P7.10 ' + host + ' 编辑证据清单必须重新确认，旧摘要、许可与下游失效', (t) => {
    const { engine: e, id } = setup(t);
    const [b, c] = authorize(e, id, ['B', 'C']);
    save(e, id, (src) => {
      src.draft.tasks[0].delivery.evidenceIds.required.push('X1');
    });
    for (const permit of [b, c]) assert.throws(() => e.start(id, 2, permit));
    assert.equal(e.view(id).runs.length, 0);
  });
  test('P7.10 ' + host + ' 本人提交也需核验，交付物不能用相邻编号替代', (t) => {
    const { engine: e } = setup(t);
    const id = e.create({
      host,
      draft: { goal: '人工', tasks: [{ id: 'A', title: '核对', method: 'manual', delivery: rule }] },
    });
    const { stamp } = e.view(id).rows[0];
    const pass = (text) => e.acceptManual(id, 1, 'A', stamp, { type: 'accepted-facts', text }, true);
    assert.throws(() => pass('001 3430 V3'), { code: 'DELIVERY' });
    assert.equal(pass(good).check.ok, true);
  });
}
test('P7.10 恢复提示区分原号、线程与剩余名额，不补零', () => {
  const r = { id: 'R5', mode: 'codex-worker', state: 'unknown', codex: { threadId: 'M' } };
  const c = recoveryDecision(r, { context: { reuse: { threadId: 'K' } } });
  assert.equal(c.run, 'R5');
  assert.match(c.meter, /不能跨线程/);
  assert.match(c.action, /对账/);
  assert.equal(recoveryDecision({ ...r, state: 'accepted' }, {}), null);
  const d = {
    ...r,
    mode: 'dsh-worker',
    dsh: {
      allowed: 2,
      attempts: [
        { kind: 'first', sent: true },
        { kind: 'tool', sent: true },
      ],
    },
  };
  assert.match(recoveryDecision(d, { requestLimit: 2, retryLimit: 1 }).meter, /不能追加.*自动重试上限 1/);
  for (const attempts of [
    [
      { kind: 'first', sent: true },
      { kind: 'first', sent: true },
    ],
    [{ kind: 'first', sent: true }, {}],
    null,
  ])
    assert.match(recoveryMeter({ ...d, dsh: { allowed: 2, attempts } }, { requestLimit: 4 }), /未知/);
});
