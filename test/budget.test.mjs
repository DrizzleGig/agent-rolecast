import test from 'node:test';
import assert from 'node:assert/strict';
import { sandbox, session } from './review-helpers.mjs';
import { DSHEngine } from '../dsh/engine.mjs';
import { CodexEngine } from '../codex/engine.mjs';
import { forecast, observation, totals } from '../review/usage.mjs';
import { normalizeUsage, price } from '../review/pricing.mjs';
import { workOrder } from '../codex/work.mjs';

const provider = 'deepseek-official',
  model = 'deepseek-flash';
const profile = {
  provider,
  version: '0.3.0-rc.3',
  models: [{ model, efforts: ['low', 'high'], context: 16384 }],
  account: 'test',
  binding: 'test',
};
const rate = { input: 2, output: 8, cacheRead: 1, cacheWrite: 3 };
const item = (id = 'X', kind = 'document') => ({ id, title: '整理安装说明 ' + id, kind });
const input = (budget = {}, tasks = [item()]) => ({
  host: 'dsh',
  draft: { goal: '文档', tasks },
  budget,
});
const metered = { inputTokens: 100, outputTokens: 10, totalTokens: 110 };
const step = (usage = metered, kind = 'first') => ({ sent: true, usage, kind, status: 200 });
const planned = { input: 100, output: 10 };
function setup(t) {
  const box = sandbox(),
    e = new DSHEngine(box, profile);
  t.after(() => {
    e.close();
    box.remove();
  });
  return { e, box };
}
function approve(e, id, ids = ['X'], retry = false) {
  const q = e.review(session, id, e.view(id).revision, ids);
  return e.confirm(session, q.key, q.seal, retry, true).permits.map((p) => p.id);
}
function complete(e, id, p, steps = [step()], reason = 'pass') {
  const rev = e.view(id).revision;
  const { id: run, key } = e.claim(id, rev, p);
  const { contract: c } = e.validateClaim(run, key);
  const state = {
    threadId: run,
    turnId: run,
    attempts: steps,
    allowed: steps.length,
    usage: { totalTokens: steps.reduce((n, a) => n + (a.usage?.totalTokens ?? 0), 0) },
  };
  const rec = e.fence(run, key, state, { input: [{ text: workOrder(c, [], []).text }] });
  e.host.put({
    id: run,
    signature: rec.signature,
    stamp: rec.stamp,
    terminal: 'completed',
    state,
    at: e.run(run).sentAt + 2000,
    artifacts: [],
    result: { type: 'accepted-facts', text: 'ok' },
  });
  const r = e.finish(run);
  return e.accept(id, rev, run, r.resultHash, { reason, minutes: 2, severe: false });
}
test('V08 · cache and reasoning are counted once and old totals without a split are not priced', () => {
  const c = normalizeUsage(
    {
      totalTokens: 130,
      inputTokens: 100,
      cachedInputTokens: 30,
      cacheWriteInputTokens: 10,
      outputTokens: 30,
      reasoningOutputTokens: 20,
    },
    'codex',
  );
  const d = normalizeUsage(
    { totalTokens: 130, inputTokens: 60, cacheReadTokens: 30, cacheWriteTokens: 10, outputTokens: 30 },
    'dsh',
  );
  assert.equal(price(c, rate), 0.00042);
  assert.equal(price(d, rate), 0.00042);
  assert.equal(price(c, { input: 2, output: 8 }), null);
  assert.equal(price(normalizeUsage({ totalTokens: 130 }, 'dsh'), rate), null);
  assert.equal(price(normalizeUsage({ ...metered, totalTokens: 72 }, 'dsh'), rate), null);
  assert.equal(price(normalizeUsage(metered, 'codex'), rate), null);
  assert.equal(price(normalizeUsage(metered, 'dsh'), { input: 0, output: 0 }), 0);
});
test('V08 · partial coverage, failures and different billing units remain separate', (t) => {
  const { e } = setup(t);
  const doc = e.view(e.create(input({ unit: 'API-USD', rates: { [model]: rate } })));
  const r = {
    id: 'A',
    mode: 'dsh-worker',
    plan: doc.id,
    task: 'X',
    terminal: 'failed',
    state: 'failed',
    possiblySent: true,
    dsh: { attempts: [step(), step(null, 'retry')], allowed: 2 },
  };
  const a = observation(r, doc.rows[0], doc.host);
  assert.equal(a.tokens, 110);
  assert.equal(a.cost, null);
  assert.equal(a.knownCost, 0.00028);
  const all = totals([a, { ...a, id: 'B', unit: 'credits', cost: 2, knownCost: 2, accepted: true }]);
  assert.equal(all.groups.length, 2);
  assert.equal(all.tokensPerAccepted, null);
  assert.equal(all.costPerAccepted, null);
  assert.equal(all.retries, 2);
  assert.equal(all.steps, 4);
  assert.equal(all.measured, 2);
});
test('budget shape and unit validation reject typos, hard currency promises and mixed units', (t) => {
  const { e } = setup(t);
  for (const raw of [
    { hard: true },
    { unit: 'EUR' },
    { costLine: 3 },
    { unit: 'API-CNY', rates: { [model]: { input: -1 } } },
    { tasks: { X: { estimate: { output: 5 } } } },
    { tasks: { Z: { tokenLine: 4 } } },
    { action: 'ignore' },
    { unit: 'subscription', rates: {} },
  ]) {
    assert.throws(() => e.create(input(raw)));
  }
});
test('review includes per-task limits, manual estimate, approved rates and plan overhead', (t) => {
  const { e } = setup(t);
  const id = e.create(
    input({
      unit: 'credits',
      requestLimit: 8,
      startLimit: 3,
      tokenLine: 115,
      rates: { [model]: rate },
      tasks: { X: { requestLimit: 2, retryLimit: 1, estimate: planned } },
      overhead: { main: { tokens: 10, cost: 1 } },
    }),
  );
  const b = e.review(session, id, 1, ['X']).body,
    r = b.rows[0];
  assert.equal(r.estimate.tokens, 110);
  assert.equal(r.estimate.cost, 0.00028);
  assert.equal(r.estimate.requestLimit, 2);
  assert.equal(r.contract.retryLimit, 1);
  assert.ok(b.budgetSummary.warnings.length);
  assert.equal(b.budgetSummary.used.cost, 1);
  assert.equal(b.budgetSummary.forecast.starts, 1);
  assert.equal(r.estimate.history.samples, 0);
});
test('V09 · Codex refuses plan-wide or per-task hard request limits', (t) => {
  const box = sandbox(),
    e = new CodexEngine(box, {
      provider: 'openai',
      models: [{ model: 'gpt-6.2-sol', efforts: ['low'] }],
      binding: 'c',
      version: '0.179.0-alpha.5.1',
      account: 'test',
    });
  t.after(() => {
    e.close();
    box.remove();
  });
  for (const budget of [{ requestLimit: 1 }, { tasks: { X: { requestLimit: 1 } } }]) {
    const id = e.create({ ...input(budget), host: 'codex' });
    assert.throws(() => approve(e, id), { code: 'BLOCKED' });
  }
  const id = e.create({ ...input({ startLimit: 1 }), host: 'codex' });
  assert.equal(e.view(id).rows[0].estimate.requestLimit, null);
});
test('a shared plan cap reserves claimed work across processes and survives recovery', (t) => {
  const { e, box } = setup(t);
  const id = e.create(input({ startLimit: 1 }, [item(), item('Y')]));
  const [a] = approve(e, id),
    [b] = approve(e, id, ['Y']);
  const other = new DSHEngine(box, profile);
  try {
    const run = e.claim(id, 1, a);
    assert.throws(() => other.claim(id, 1, b), { code: 'BUDGET' });
    assert.equal(other.view(id).budgetSummary.used.starts, 1);
    e.revoke(id, 1, a);
    assert.equal(other.view(id).budgetSummary.used.starts, 0);
    const next = other.claim(id, 1, b);
    assert.notEqual(run.id, next.id);
    assert.equal(e.start(id, 1, b).id, next.id);
  } finally {
    other.close();
  }
});
test('spend guards hold unknown prices and honor the warning-only choice', (t) => {
  const { e } = setup(t);
  for (const action of ['pause', 'warn']) {
    const id = e.create(input({ action, costLine: 1, unit: 'API-CNY' }));
    const [p] = approve(e, id);
    if (action === 'pause') {
      assert.throws(() => e.claim(id, 1, p), { code: 'BUDGET' });
      assert.equal(e.view(id).runs.length, 0);
    } else assert.ok(e.claim(id, 1, p).fresh);
  }
});
test('unfinished cost reserves reduce headroom for other work, including nested per-task budgets', (t) => {
  const { e } = setup(t);
  const id = e.create(
    input(
      { tokenLine: 170, action: 'pause', tasks: { X: { estimate: planned }, Y: { estimate: planned } } },
      [item(), item('Y')],
    ),
  );
  const [a, b] = approve(e, id, ['X', 'Y']);
  e.claim(id, 1, a);
  assert.throws(() => e.claim(id, 1, b), { code: 'BUDGET' });
  assert.equal(e.view(id).budgetSummary.remaining.tokens, 60);
});
test('completed rows and old spending survive price or budget changes, unstarted permits do not', (t) => {
  const { e } = setup(t);
  const raw = input({ unit: 'credits', rates: { [model]: rate } }, [item(), item('Y')]);
  const id = e.create(raw),
    [a, b] = approve(e, id, ['X', 'Y']);
  complete(e, id, a);
  raw.budget.rates = { [model]: { ...rate, output: 20 } };
  const q = e.revise(id, 1, raw);
  assert.deepEqual(q.locked, []);
  assert.deepEqual(
    q.changes.map((c) => c.id),
    ['Y'],
  );
  e.revise(id, 1, raw, q.hash);
  assert.throws(() => e.claim(id, 2, b));
  const v = e.view(id);
  assert.equal(v.rows[0].state, 'accepted');
  assert.equal(v.usage[0].cost, 0.00028);
  assert.equal(v.rows[1].estimate.history.estimatedCost, 0.0004);
  assert.equal(v.rows[1].estimate.basis, 'planning');
  assert.equal(v.rows[1].estimate.cost, v.rows[1].estimate.planning.cost);
  assert.equal(v.budgetSummary.totals.reviewMinutes, 2);
});
test('history is scoped, quality-gated and advisory. Old confirmation cannot approve a refreshed estimate', (t) => {
  const { e } = setup(t);
  function seed(i, effort, n, reason = 'pass') {
    const raw = input();
    raw.draft.goal = '样本' + i;
    raw.draft.tasks[0].policy = { routes: { dsh: { effort } } };
    const id = e.create(raw),
      [p] = approve(e, id);
    return complete(e, id, p, [step({ inputTokens: n, outputTokens: 10, totalTokens: n + 10 })], reason);
  }
  const id = e.create(input()),
    q = e.review(session, id, 1, ['X']);
  for (let i = 0; i < 3; i++) {
    seed(i, 'low', 300 + i);
    seed(i + 4, 'high', 120);
  }
  assert.throws(() => e.confirm(session, q.key, q.seal, false, true), { code: 'PLAN_STALE' });
  const v = e.view(id),
    x = v.rows[0];
  assert.equal(x.estimate.tokens, 311);
  assert.equal(x.estimate.history.samples, 3);
  assert.equal(x.estimate.suggestion.route.effort, 'high');
  const limited = e.view(e.create(input({ tokenLine: 129, action: 'pause' }))).rows[0];
  assert.equal(limited.estimate.suggestion, null);
  assert.ok(limited.budgetPauses.length);
  const less = e.view(e.create(input({ tokenLine: 130, action: 'pause' }))).rows[0];
  // P7.1: the cheapest historical sample no longer sets the execution reserve.
  assert.equal(less.estimate.suggestion, null);
  const enough = e.view(e.create(input({ tokenLine: x.estimate.planning.high, action: 'pause' })))
    .rows[0];
  assert.equal(enough.estimate.suggestion.route.effort, 'high');
  const priced = e.view(e.create(input({ unit: 'credits', rates: { [model]: rate } }))).rows[0];
  assert.equal(priced.estimate.suggestion.metric, 'cost');
  assert.ok(priced.estimate.suggestion.after < priced.estimate.suggestion.before);
  assert.ok(!priced.estimate.history.groups.length);
  assert.equal(x.route.effort, 'low');
  assert.equal(v.runs.length, 0);
  const locked = input();
  locked.draft.tasks[0].policy = { routes: { dsh: { effort: 'low' } } };
  assert.equal(e.view(e.create(locked)).rows[0].estimate.suggestion, null);
  assert.equal(e.view(e.create(input({}, [item('Y', 'build')]))).rows[0].estimate.history.samples, 0);
  seed(10, 'high', 180, 'reasoning');
  assert.equal(e.view(id).rows[0].estimate.suggestion, null);
});
test('a manual rejection freezes its result, blocks dependents and needs a new retry decision', (t) => {
  const { e } = setup(t);
  const id = e.create(input({}, [item(), { ...item('Y'), dependsOn: ['X'] }]));
  const [p] = approve(e, id, ['X', 'Y']);
  const r = complete(e, id, p, undefined, 'materials');
  assert.equal(r.state, 'failed');
  assert.equal(e.reconcile(id, 1, r.id).state, 'failed');
  assert.notEqual(e.view(id).rows[1].state, 'approved');
  const q = e.review(session, id, 1, ['X']);
  assert.throws(() => e.confirm(session, q.key, q.seal, false, true), { code: 'RETRY_CONSENT' });
  assert.equal(e.view(id).budgetSummary.totals.failedTokens, 110);
});

test('the first per-item edit invalidates only affected permits. Pre-P5 workers cannot run a budgeted contract', (t) => {
  const { e } = setup(t);
  const raw = input({}, [item(), item('Y')]);
  delete raw.budget;
  const id = e.create(raw),
    [x, y] = approve(e, id, ['X', 'Y']);
  raw.budget = { tasks: { X: { requestLimit: 1, tokenLine: 10 } }, action: 'warn' };
  const p = e.revise(id, 1, raw);
  assert.deepEqual(
    p.changes.map((r) => r.id),
    ['X'],
  );
  e.revise(id, 1, raw, p.hash);
  assert.equal(e.view(id).rows[0].contract.format, 2);
  assert.throws(() => e.claim(id, 2, x));
  assert.ok(e.claim(id, 2, y).fresh);
});
test('rejection reasons and serious mistakes gate historical recommendations', (t) => {
  for (const why of ['reasoning', 'materials', 'tool', 'other']) {
    const { e } = setup(t);
    function seed(n, effort, reason = 'pass') {
      const raw = input();
      raw.draft.goal = why + ' ' + effort + n;
      raw.draft.tasks[0].policy = { routes: { dsh: { effort } } };
      const id = e.create(raw),
        [p] = approve(e, id);
      const tokens = effort === 'low' ? 300 : 110;
      complete(e, id, p, [step({ ...metered, inputTokens: tokens - 10, totalTokens: tokens })], reason);
    }
    for (const effort of ['low', 'high']) for (let i = 0; i < 3; i++) seed(i, effort);
    seed(4, 'low', why);
    const id = e.create(input());
    const f = e.view(id).rows[0].estimate;
    assert.equal(f.history.tokensPerAccepted, 400);
    assert.equal(f.history.firstPassed, 3);
    if (why === 'reasoning') {
      assert.equal(f.suggestion.reason, 'quality');
      assert.equal(f.suggestion.route.effort, 'high');
    } else assert.equal(f.suggestion, null);
  }
});
test('a selected budget covers the selection, previews the pause and fails closed on a hard shortage', (t) => {
  const { e } = setup(t);
  const id = e.create(
    input({ action: 'pause', requestLimit: 1, tasks: { X: { estimate: planned, tokenLine: 50 } } }, [
      item(),
      item('Y'),
    ]),
  );
  const q = e.review(session, id, 1, ['X', 'Y']);
  assert.deepEqual(q.body.budgetSummary.paused, ['X']);
  assert.equal(q.body.budgetSummary.stops.length, 1);
  assert.throws(() => e.confirm(session, q.key, q.seal, false, true), { code: 'BUDGET' });
  const b = e.review(session, id, 1, ['Y']).body;
  assert.equal(b.budgetSummary.forecast.starts, 1);
  assert.deepEqual(b.budgetSummary.paused, []);
  assert.deepEqual(b.budgetSummary.stops, []);
});

test('approved estimates remain fixed as history grows and large, tool-based tasks use separate samples', (t) => {
  const { e } = setup(t);
  const id = e.create(input({ tokenLine: 5000, action: 'pause' })),
    [p] = approve(e, id);
  const fixed = e.view(id).rows[0].estimate;
  const a = e.create(input({ unit: 'subscription' })),
    [q] = approve(e, a);
  complete(e, a, q);
  const after = e.view(id).rows[0];
  assert.deepEqual(after.estimate, fixed);
  const big = e.create(input({}, [{ ...item(), contextTokens: 12000 }]));
  const tool = e.create(input({}, [{ ...item(), writes: ['README.md'], tools: ['write'] }]));
  for (const plan of [big, tool]) assert.equal(e.view(plan).rows[0].estimate.history.samples, 0);
  const run = e.claim(id, 1, p);
  assert.equal(e.run(run.id).reservation.tokens, fixed.high);
  assert.equal(e.view(id).usage[0].approved.tokens, fixed.tokens);
});
test('a lost DSH response still consumes one plan request after restart and never becomes a free retry', (t) => {
  const { e, box } = setup(t);
  const id = e.create(input({ requestLimit: 1 }, [item(), item('Y')]));
  const [x] = approve(e, id),
    [y] = approve(e, id, ['Y']);
  const { id: run, key } = e.claim(id, 1, x);
  const { contract: c } = e.validateClaim(run, key);
  const state = {
    threadId: run,
    turnId: run,
    attempts: [{ kind: 'first', sent: true, usage: null }],
    allowed: 1,
  };
  e.fence(run, key, state, { input: [{ text: workOrder(c, [], []).text }] });
  const second = new DSHEngine(box, profile);
  try {
    assert.equal(second.start(id, 1, x).id, run);
    assert.throws(() => second.claim(id, 1, y), { code: 'BUDGET' });
    const v = second.view(id);
    assert.equal(v.budgetSummary.totals.tokens, null);
    assert.equal(v.budgetSummary.totals.unknown, 1);
    assert.equal(v.budgetSummary.remaining.requests, 0);
    assert.equal(v.usage[0].records[0].cost, null);
    assert.equal(v.runs.length, 1);
  } finally {
    second.close();
  }
});
