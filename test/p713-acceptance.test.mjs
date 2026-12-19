import test from 'node:test';
import assert from 'node:assert/strict';
import { checkDelivery } from '../dist/planner/index.js';
import { Engine, proofBinding } from '../review/engine.mjs';
import { practiceStore } from '../review/ledger.mjs';
import { transition } from '../review/transition.mjs';
import { authorize } from './review-helpers.mjs';

const result = { kind: 'result', subject: '清单比对', expect: '一致' };
const source = (mode = 'respond') => ({ id: 'V4', mode, check: result });
const gap = (why) => 'V4｜无记录｜原因=' + why;
const pass = { reason: 'pass', severe: false };
function scenario(t, host, delivery, text, manual = false) {
  const e = new Engine({
    [practiceStore](_order, r) {
      r.result.text = text;
    },
  });
  t.after(() => e.close());
  const id = e.create({
    host,
    draft: {
      goal: '核验',
      tasks: [
        { id: 'B', title: '核对', delivery, ...(manual ? { method: 'manual' } : {}) },
        { id: 'C', title: '汇总', dependsOn: ['B'], receiveFrom: ['B'] },
      ],
    },
  });
  const v = () => e.view(id);
  const before = () => {
    const x = v();
    return [x.tick, x.runs, x.approvals, x.rows.map((r) => [r.state, r.waiting, r.permit]), x.journal];
  };
  if (manual)
    return {
      e,
      id,
      v,
      before,
      accept: () => e.acceptManual(id, 1, 'B', v().rows[0].stamp, { type: 'accepted-facts', text }, true),
    };
  const [b, c] = authorize(e, id, ['B', 'C']);
  const run = e.start(id, 1, b);
  const accept = (patch, reason = 'pass') =>
    e.accept(id, 1, run.id, run.resultHash, {
      ...pass,
      reason,
      ...(patch
        ? {
            proof: {
              status: 'passed',
              inputs: 'unchanged',
              scope: '回放三项',
              basis: '回放三项均通过',
              binding: proofBinding(v().rows[0], 1, run),
              ...patch,
            },
          }
        : {}),
    });
  return { e, id, v, before, accept, startC: () => e.start(id, 1, c) };
}
function rejected(s, code, ...args) {
  const before = s.before();
  assert.throws(() => s.accept(...args), { code });
  assert.deepEqual(s.before(), before);
  assert.deepEqual(s.v().rows[1].waiting, ['B']);
}
for (const host of ['codex', 'dsh']) {
  test(host + ' 实测通过与明确否定矛盾时不改变账本，带范围的说明保留原文', (t) => {
    const s = scenario(t, host, { requirePass: true }, '原稿');
    assert.equal(s.v().rows[0].contract.format, 10);
    assert.equal(transition(s.e, 'v0.7.12').counts.unsupported, 1);
    for (const answer of [
      '未执行',
      '未执行。',
      '未运行',
      '测试失败',
      '未测试！',
      '未核实\n。',
      '无法判定．',
      '未 通 过',
      'ＦＡＩＬＥＤ',
      '失败',
      '未执行测试。',
      '具体说明',
    ]) {
      for (const field of ['basis', 'scope']) rejected(s, 'TEST_PROOF', { [field]: answer });
    }
    for (const status of ['notRun', 'unknown', 'failed']) rejected(s, 'TEST_PROOF', { status });
    const basis = '首次失败，修复后复测三项均通过';
    const accepted = s.accept({ scope: '未执行线上压测，已完成约定离线回放', basis });
    assert.equal(accepted.testRecord.basis, basis);
    assert.equal(s.startC().inputs[0].hash, accepted.resultHash);
  });
  test(host + ' 未做或失败可直接退回，不虚填依据，不能用旧声明补交', (t) => {
    for (const status of ['notRun', 'failed', 'unknown']) {
      const s = scenario(t, host, { requirePass: true }, '原稿');
      const r = s.accept({ status, inputs: 'unknown', scope: '', basis: '' }, 'coverage');
      assert.equal(r.testRecord.status, status);
      assert.equal(r.testRecord.basis, '');
      assert.equal(r.feedback.reason, 'coverage');
      assert.throws(() => s.accept({}), { code: 'NOT_READY' });
      assert.equal(s.v().runs.length, 1);
      assert.throws(s.startC);
    }
  });
  test(host + ' 旧模板、短原因与诚实缺口，两种提交路径逐条核实', (t) => {
    for (const manual of [false, true])
      for (const [why, mode, ok] of [
        ['具体说明', 'respond', false],
        ['待补。。', 'respond', false],
        ['未授权', 'respond', true],
        ['未获回放授权', 'respond', true],
        ['未获回放授权', 'provide', false],
      ]) {
        const s = scenario(t, host, { evidenceRecords: [source(mode)] }, gap(why), manual);
        if (!ok) rejected(s, 'DELIVERY');
        else {
          s.accept();
          assert.equal(s.v().rows[0].state, 'accepted');
          if (!manual) assert.equal(s.startC().state, 'completed');
        }
      }
  });
  test(host + ' 逐条约定按对象区分，旧计数提示不改为强阻断', (t) => {
    for (const typed of [false, true]) {
      const rule = {
        evidenceRecords: [
          source('provide'),
          {
            id: '723',
            mode: 'provide',
            ...(typed ? { check: { kind: 'count', subject: '回放检查', unit: '项' } } : {}),
          },
        ],
      };
      const s = scenario(
        t,
        host,
        rule,
        'V4｜已提供｜清单比对=一致\n723｜已提供｜回放检查共 3 项，失败 5 项',
      );
      if (typed) rejected(s, 'DELIVERY');
      else {
        assert.match(s.v().rows[0].run.check.items[0].warnings.join(' '), /失败数似乎超过总数/);
        s.accept();
        assert.equal(s.startC().state, 'completed');
      }
    }
  });
}
test('缺口占位、错段与冲突的约束按模式生效', () => {
  for (const mode of ['provide', 'respond', 'advisory']) {
    const check = (text) => checkDelivery({ evidenceRecords: [source(mode)] }, text);
    for (const text of [
      '未附 V4',
      gap('。。。'),
      gap('具体说明！'),
      gap('待补。。'),
      gap('未授权') + '\nV4｜已提供｜清单比对=一致',
    ]) {
      assert.equal(check(text).ok, mode === 'advisory');
      assert.equal(check(text).records[0].met, false);
    }
    assert.equal(
      checkDelivery(
        { format: 'evidence', evidenceRecords: [source(mode)] },
        '已验证\n' + gap('未授权') + '\n不能证明\n无\n最小补证步骤\n申请授权',
      ).ok,
      mode === 'advisory',
    );
    const value = check(gap('未授权') + '\n' + gap('未授权'));
    assert.equal(value.ok, mode !== 'provide');
    assert.equal(value.records[0].state, 'gap');
  }
});
