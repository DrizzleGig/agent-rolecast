import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine, proofBinding } from '../review/engine.mjs';
import { practiceStore } from '../review/ledger.mjs';
import { transition } from '../review/transition.mjs';
import draft from '../examples/strict-records.json' with { type: 'json' };
import { plan, checkDelivery, delivery, deliveryBrief } from '../dist/planner/index.js';
import { requireDelivery } from '../review/delivery.mjs';
import { applyConditions } from '../panel/delivery.mjs';
import { session, authorize, save } from './review-helpers.mjs';
const count = { kind: 'count', subject: 'V4重放检查', unit: '项', total: 3, maxFailed: 0 };
const spec = (check = count, mode = 'provide', id = '001') => ({
  evidenceRecords: [{ id, mode, check }],
});
const row = (n = 3, f = 0, u = '项') => '001｜已提供｜V4重放检查共 ' + n + ' 项，失败 ' + f + ' ' + u;
const bad = [
  row(3, 5),
  row(3, 0, '次'),
  row(3, 1),
  row(2),
  row(0),
  row(-1),
  row(3, -1),
  row(3, 0.5),
  row(10000001),
  row().replace('001', '1'),
  row().replace('V4', 'v4'),
  row().replace('V4', 'V40'),
  '001｜已提供｜编号=001',
  '001｜已提供｜已补齐=是',
  '未附 001',
  '001｜无记录｜原因=未做回放',
  '应有编号清单 001',
  row() + '\n' + row(3, 1),
  row() + '\n' + row(3, 5),
  row() + '\n001｜无记录｜原因=未做回放',
];
test('条件按对象、单位、计数关系和目标判定，保留复本位置与真实矛盾', () => {
  for (const s of bad) assert.equal(checkDelivery(spec(), s).ok, false, s);
  const r = checkDelivery(spec(), row() + '\n' + row().replaceAll('｜', ' | ').replace('3 项', '3项'));
  assert.equal(r.ok, true);
  assert.deepEqual(r.records[0].lines, [1, 2]);
  assert.equal(checkDelivery(spec(), row() + '\n' + row(3, 1)).records[0].state, 'conflict');
  assert.equal(checkDelivery(spec({ ...count, total: 0 }), row(0)).ok, true);
  const any = { kind: 'count', subject: count.subject, unit: '项', minimum: 2 };
  assert.equal(checkDelivery(spec(any), row(4, 4)).ok, true);
  assert.equal(checkDelivery(spec(any), row(4, 5)).ok, false);
  const target = { ...spec(), target: 'draft.md' };
  assert.throws(() =>
    requireDelivery({ checks: [target] }, { text: row() }, [{ path: 'else.md', content: row() }]),
  );
  assert.ok(requireDelivery({ checks: [target] }, null, [{ path: 'draft.md', content: row() }]).ok);
  assert.match(deliveryBrief(delivery(spec())), /V4重放检查共 N/);
  assert.doesNotMatch(deliveryBrief(delivery(spec())), /723｜已提供/);
  for (const check of [
    { ...count, total: 1.1 },
    { ...count, maxFailed: 4 },
    { ...count, minimum: 2 },
    { ...count, subject: '编号' },
    { ...count, unit: '秒' },
    { ...count, kind: 'result' },
  ])
    assert.throws(() => delivery(spec(check)));
});
test('可记录预期失败、缺口及提示，旧工作单保留原义', () => {
  const result = { kind: 'result', subject: '2.0清单比对', expect: '不一致' };
  const line = 'V4｜已提供｜2.0清单比对=不一致';
  assert.ok(checkDelivery(spec(result, 'provide', 'V4'), line).ok);
  assert.ok(!checkDelivery(spec(result, 'provide', 'V4'), line.replace('不一致', '一致')).ok);
  const gap = '已验证\n已有日志\n不能证明\nV4｜无记录｜原因=未做回放\n最小补证步骤\n执行回放';
  assert.equal(
    checkDelivery({ ...spec(result, 'respond', 'V4'), format: 'evidence' }, gap).records[0].state,
    'gap',
  );
  assert.ok(checkDelivery(spec(count, 'advisory'), '未附 001').ok);
  assert.ok(
    checkDelivery({ evidenceRecords: [{ id: '001', mode: 'provide' }] }, '001｜已提供｜编号=001').ok,
  );
  const parsed = applyConditions(
    [
      { id: 'V4', mode: 'provide' },
      { id: '001', mode: 'respond' },
    ],
    'V4｜2.0清单比对｜结论｜不一致\n001|重放|>=3项|任意',
  );
  assert.deepEqual(parsed[0].check, result);
  assert.equal(parsed[1].check.minimum, 3);
  for (const text of ['V4|检查|3项|0', '001|检查|3.1项|0', '001|检查|3项|0\n001|检查|3项|0'])
    assert.throws(() => applyConditions([{ id: '001' }], text));
});
function scenario(t, host, delivery, text, manual = false) {
  const e = new Engine({
    [practiceStore]: (order, r) => {
      r.result.text = typeof text === 'function' ? text(order) : text;
    },
  });
  t.after(() => e.close());
  const id = e.create({
    host,
    draft: {
      goal: '验证记录',
      tasks: [
        { id: 'B', title: '核对', delivery, ...(manual ? { method: 'manual' } : {}) },
        { id: 'C', title: '汇总', dependsOn: ['B'], receiveFrom: ['B'] },
      ],
    },
  });
  return { e, id, v: () => e.view(id) };
}
const pass = { reason: 'pass', severe: false };
test('导入格式 9 示例，实测要求不能降为本人验收，多文件摘要变化要求重新声明', () => {
  for (const host of ['codex', 'dsh']) {
    const { rows } = plan(draft, host);
    assert.deepEqual(
      rows.flatMap((r) => r.errors),
      [],
    );
    const sample = structuredClone(draft);
    sample.tasks[1].method = 'manual';
    assert.match(plan(sample, host).rows[1].errors.join(' '), /受管/);
    const text =
      '已验证\n723｜已提供｜V4重放检查共 3 项，失败 0 项\n不能证明\nV4｜无记录｜原因=尚未取得第二份清单\n最小补证步骤\n取回第二份清单，逐条比对并保留差异。';
    assert.ok(checkDelivery(draft.tasks[1].delivery, text).ok);
    const run = {
      id: 'r',
      plan: 'p',
      resultHash: 'hash',
      artifacts: [
        { path: 'a', sha256: 'first' },
        { path: 'b', sha256: 'second' },
      ],
    };
    const original = proofBinding(rows[1], 1, run);
    assert.notEqual(original, proofBinding(rows[1], 2, run));
    run.artifacts[1].sha256 = 'replaced';
    assert.notEqual(original, proofBinding(rows[1], 1, run));
  }
});
for (const host of ['codex', 'dsh']) {
  test(host + ' 服务端三入口，拒绝误放时不改许可或解锁 C', (t) => {
    for (const [text, ok] of [...bad.map((x) => [x, false]), [row(), true]]) {
      const { e, id, v } = scenario(t, host, spec(), text);
      const [b, c] = authorize(e, id, ['B', 'C']),
        r = e.start(id, 1, b);
      const before = v().tick;
      const accept = (f) => e.accept(id, 1, r.id, r.resultHash, f);
      if (ok) {
        assert.equal(accept(pass).state, 'accepted');
        assert.equal(v().runs.length, 1);
        assert.equal(e.start(id, 1, c).inputs[0].hash, r.resultHash);
      } else {
        for (const f of [undefined, pass]) assert.throws(() => accept(f), { code: 'DELIVERY' });
        assert.equal(v().tick, before);
        assert.deepEqual(v().rows[1].waiting, ['B']);
        assert.equal(v().runs.length, 1);
      }
      const m = scenario(t, host, spec(), text, true);
      const manual = () =>
        m.e.acceptManual(m.id, 1, 'B', m.v().rows[0].stamp, { type: 'accepted-facts', text }, true);
      if (ok) assert.ok(manual().check.ok);
      else assert.throws(manual, { code: 'DELIVERY' });
    }
  });
  test(host + ' 独立实测手工声明须绑定原稿且已通过，失败可以退回', (t) => {
    const { e, id, v } = scenario(t, host, { requirePass: true }, '原稿');
    assert.equal(transition(e, 'v0.7.11').counts.unsupported, 1);
    assert.equal(transition(e, 'v0.7.12').counts.unsupported, 1);
    assert.equal(transition(e, 'v0.7.13').counts.unsupported, 0);
    const [b, c] = authorize(e, id, ['B', 'C']),
      r = e.start(id, 1, b);
    const proof = {
      binding: proofBinding(v().rows[0], 1, r),
      scope: '回放三项',
      basis: '全部通过',
      inputs: 'unchanged',
      status: 'passed',
    };
    const accept = (f) => e.accept(id, 1, r.id, r.resultHash, f);
    for (const note of [undefined, '未执行', '×', '独立回放 3 项，失败 1 项', '已通过'])
      assert.throws(() => accept(note ? { ...pass, testRecord: note } : undefined), {
        code: 'TEST_PROOF',
      });
    for (const patch of [
      { status: 'notRun' },
      { inputs: 'changed' },
      { status: 'failed' },
      { status: 'unknown' },
      { inputs: 'unknown' },
      { binding: 'old' },
      { basis: '×' },
      { basis: '未执行' },
      { scope: '' },
      { source: 'system' },
    ])
      assert.throws(() => accept({ ...pass, proof: { ...proof, ...patch } }));
    assert.deepEqual(v().rows[1].waiting, ['B']);
    const returned = accept({
      reason: 'coverage',
      severe: false,
      proof: { ...proof, status: 'failed', basis: '失败一项' },
    });
    assert.equal(returned.testRecord.status, 'failed');
    assert.throws(() => e.start(id, 1, c));
    const next = e.start(id, 1, authorize(e, id, ['B'], true)[0]);
    const finish = () => e.accept(id, 1, next.id, next.resultHash, { ...pass, proof });
    assert.throws(finish, { code: 'TEST_PROOF' });
    proof.binding = proofBinding(v().rows[0], 1, next);
    assert.equal(finish().testRecord.source, 'manual');
    assert.equal(v().runs.length, 2);
  });
  test(host + ' 连续缺件对照最近一次已发工作单，退回说明不随单发送', (t) => {
    const sent = [];
    const { e, id, v } = scenario(t, host, spec(), (order) => {
      sent.push(order);
      return sent.length === 3 ? row() : row(3, 5);
    });
    for (let i = 0; i < 2; i++) {
      const r = e.start(id, 1, authorize(e, id, ['B'], !!i)[0]);
      assert.throws(() => e.accept(id, 1, r.id, r.resultHash));
      e.accept(id, 1, r.id, r.resultHash, { reason: 'materials', severe: false, finding: '本地标记' });
      const q = e.review(session, id, 1, ['B']).body.rows[0];
      assert.equal(q.retryDiff.status, 'same');
      assert.equal(q.retryDiff.run, r.id);
      assert.ok(!JSON.stringify(q).includes('本地标记'));
    }
    save(e, id, (s) => {
      s.draft.tasks[0].acceptance = '请补交三项回放结果';
    });
    const q = e.review(session, id, 2, ['B']).body.rows[0];
    assert.equal(q.retryDiff.status, 'changed');
    assert.ok(q.retryDiff.changed.includes('指令与验收条件'));
    const [third] = authorize(e, id, ['B'], true);
    assert.equal(v().runs.length, 2);
    const correct = e.start(id, 2, third);
    assert.equal(e.accept(id, 2, correct.id, correct.resultHash).state, 'accepted');
    assert.equal(sent.length, 3);
    assert.equal(sent[0].briefHash, sent[1].briefHash);
    assert.notEqual(sent[1].briefHash, sent[2].briefHash);
    assert.ok(sent.every((x) => !x.inputs.length && !JSON.stringify(x).includes('本地标记')));
    const [downstream] = authorize(e, id, ['C']);
    assert.equal(e.start(id, 2, downstream).inputs[0].hash, correct.resultHash);
  });
}
