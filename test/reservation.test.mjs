import test from 'node:test';
import assert from 'node:assert/strict';
import { templates, names } from '../dist/planner/index.js';
import { session } from './review-helpers.mjs';
import { workOrder } from '../codex/work.mjs';
import { offline, manual, permit, seed } from './p71-helpers.mjs';

const pause = { action: 'pause', tokenLine: 500 };
function scenario(e, host) {
  let seq = 0;
  return ({
    bytes = 10,
    duty = '写说明',
    acceptance = '清楚完整',
    budget = {},
    goal = '样本' + ++seq,
    source = true,
  } = {}) => {
    const id = e.create({
      host,
      budget,
      draft: {
        goal,
        roles: { 'draft/member': { ...templates.editor, duty } },
        tasks: [
          { id: 'A', title: '人工', method: 'manual' },
          {
            id: 'X',
            title: '撰写文档',
            kind: 'document',
            role: 'draft/member',
            acceptance,
            dependsOn: ['A'],
            ...(source ? {} : { receiveFrom: [] }),
          },
        ],
      },
    });
    if (bytes !== null) manual(e, id, 'A', 'a'.repeat(bytes));
    return id;
  };
}
const row = (e, id) => e.view(id).rows[1];
for (const host of ['codex', 'dsh']) {
  test('P7.1 ' + host + ' 0 至 3 条短交接记录均不降低 8 KiB 暂停预留', (t) => {
    const e = offline(t, host),
      make = scenario(e, host);
    const id = make({ bytes: 8192, budget: pause }),
      before = row(e, id).estimate;
    for (let n = 0; n <= 3; n++) {
      if (n) seed(e, make());
      const f = row(e, id).estimate;
      assert.equal(f.high, before.high);
      assert.equal(f.history.samples, 0);
      const p = permit(e, id);
      assert.throws(() => e.claim(id, 1, p), { code: 'BUDGET' });
      assert.equal(e.view(id).runs.length, 0);
      e.revoke(id, 1, p);
    }
  });
  test('P7.1 ' + host + ' 可靠样本只影响通常值或提高预留。同名异卡、异验收和异交接不匹配', (t) => {
    const e = offline(t, host),
      make = scenario(e, host),
      id = make({ budget: pause });
    const base = row(e, id).estimate;
    for (let n = 1; n <= 3; n++) {
      seed(e, make());
      const f = row(e, id).estimate;
      assert.equal(f.history.samples, n);
      assert.equal(f.high, base.high);
      assert.equal(f.basis, n < 3 ? 'planning' : 'history');
      if (n === 3) assert.equal(f.tokens, 110);
      assert.throws(() => e.claim(id, 1, permit(e, id)), { code: 'BUDGET' });
      e.revoke(id, 1, row(e, id).permit.id);
    }
    for (const diff of [
      { duty: '逐段写出迁移排障指南' },
      { acceptance: '补充所有步骤' },
      { source: false },
      { bytes: null },
    ])
      assert.equal(row(e, make(diff)).estimate.history.samples, 0);
    seed(e, make(), 16000);
    assert.equal(row(e, id).estimate.high, 16000);
  });
  test('P7.1 ' + host + ' 交接预留随确认封存，不随后来廉价样本漂移，未验收时预留完整上限', (t) => {
    const e = offline(t, host),
      make = scenario(e, host),
      id = make({ bytes: null, budget: { action: 'pause', tokenLine: 60000 } });
    const pre = row(e, id).estimate;
    assert.equal(pre.materials.pending, 1);
    const p = permit(e, id);
    manual(e, id, 'A', 'a'.repeat(8192));
    for (let n = 0; n < 3; n++) seed(e, make({ bytes: 8192 }));
    const r = e.claim(id, 1, p);
    assert.equal(e.run(r.id).reservation.tokens, pre.high);
    assert.equal(e.validateClaim(r.id, r.key).facts[0].text.length, 8192);
    const changed = e.run(r.id);
    changed.reservation.tokens = 5;
    e.tx(() => e.persist(changed, 'fixture'));
    assert.throws(() => e.validateClaim(r.id, r.key), { code: 'BUDGET' });
  });
  test('P7.1 ' + host + ' 手填可明确覆盖，提示模式仍能领取，独立计价且旧核对页失效', (t) => {
    const e = offline(t, host),
      make = scenario(e, host);
    const id = make({
      budget: { ...pause, tokenLine: 110, tasks: { X: { estimate: { input: 100, output: 10 } } } },
    });
    const q = e.review(session, id, 1, ['X']);
    assert.equal(q.body.rows[0].estimate.high, 110);
    assert.ok(q.body.rows[0].estimate.planning.high > 110);
    assert.ok(q.body.rows[0].budgetWarnings.some((x) => x.includes('手填')));
    seed(e, make());
    assert.throws(() => e.confirm(session, q.key, q.seal, false, true), { code: 'PLAN_STALE' });
    const r = e.claim(id, 1, permit(e, id));
    assert.equal(e.run(r.id).reservation.tokens, 110);
    e.revoke(id, 1, row(e, id).permit.id);
    const warn = make({ budget: { ...pause, action: 'warn' } });
    assert.ok(e.claim(warn, 1, permit(e, warn)).fresh);
  });
  test('P7.1 ' + host + ' 当前费率重价，历史低价不缩减费用预留，缺价时暂停', (t) => {
    const e = offline(t, host),
      make = scenario(e, host);
    const model = host === 'codex' ? names.SOL : names.FLASH;
    const budget = {
      unit: 'credits',
      action: 'pause',
      costLine: 0.001,
      rates: { [model]: { input: 1, output: 10, cacheRead: 0 } },
    };
    const id = make({ budget }),
      initial = row(e, id).estimate;
    for (let i = 0; i < 3; i++) seed(e, make(), 110, host === 'codex' ? { cachedInputTokens: 80 } : {});
    const f = row(e, id).estimate;
    assert.equal(f.highCost, initial.highCost);
    assert.ok(f.cost < f.highCost);
    assert.throws(() => e.claim(id, 1, permit(e, id)), { code: 'BUDGET' });
    const missing = make({ budget: { ...budget, rates: {} } });
    assert.equal(row(e, missing).estimate.highCost, null);
    assert.throws(() => e.claim(missing, 1, permit(e, missing)), { code: 'BUDGET' });
  });
  test('P7.1 ' + host + ' 排队不占交接预留，用户只为实际发送的材料留量', (t) => {
    const e = offline(t, host),
      make = scenario(e, host);
    const small = row(e, make({ source: false })).estimate;
    const big = row(e, make({ bytes: 8192, source: false })).estimate;
    assert.equal(big.materials.handoffBytes, 0);
    assert.equal(big.high, small.high);
    assert.equal(big.tokens, small.tokens);
    assert.ok(row(e, make({ bytes: 8192 })).estimate.high > big.high);
  });
}

test('P7.1 DSH 续步出站占用上一笔已见用量加下一请求预留，其他任务不能重复使用余额', (t) => {
  const e = offline(t, 'dsh');
  const fixed = { estimate: { input: 100, output: 10 } };
  const id = e.create({
    host: 'dsh',
    draft: {
      goal: '并发',
      maxParallel: 2,
      tasks: ['X', 'Y'].map((id) => ({ id, title: '编写文档', kind: 'document' })),
    },
    budget: {
      action: 'pause',
      tokenLine: 329,
      unit: 'credits',
      rates: { [names.FLASH]: { input: 2, output: 8 } },
      tasks: { X: fixed, Y: fixed },
    },
  });
  const x = permit(e, id),
    y = permit(e, id, 'Y');
  const { id: run, key } = e.claim(id, 1, x);
  const { contract } = e.validateClaim(run, key);
  const state = {
    threadId: run,
    turnId: run,
    attempts: [
      {
        sent: true,
        kind: 'first',
        status: 200,
        usage: { inputTokens: 100, outputTokens: 10, totalTokens: 110 },
      },
    ],
    allowed: 1,
  };
  e.fence(run, key, state, { input: [{ text: workOrder(contract, [], []).text }] });
  state.attempts.push({ sent: true, kind: 'tool', usage: null, status: null });
  state.allowed++;
  assert.equal(e.checkpoint(run, state, true, true), undefined);
  const { used, remaining } = e.view(id).budgetSummary;
  assert.equal(used.tokens, 220);
  assert.equal(used.cost, 0.00056);
  assert.equal(remaining.tokens, 109);
  assert.throws(() => e.claim(id, 1, y), { code: 'BUDGET' });
  state.attempts[1].status = 200;
  state.attempts[1].usage = { inputTokens: 50, outputTokens: 10, totalTokens: 60 };
  e.checkpoint(run, state);
  assert.equal(e.view(id).budgetSummary.used.tokens, 170);
  assert.ok(e.claim(id, 1, y).fresh);
});
