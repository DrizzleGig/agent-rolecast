import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, authorize, session, save, accept } from './review-helpers.mjs';
import { Engine } from '../review/engine.mjs';
import { forecast } from '../review/usage.mjs';
import { usageDelta } from '../codex/turn.mjs';
import { checkDelivery, plan, names } from '../dist/planner/index.js';
import { excerpt, selectedText, transferStats } from '../review/context.mjs';
import { summarizeTime } from '../review/time.mjs';
import { workOrder } from '../codex/work.mjs';

const route = (host, extra, preference = 'balanced') =>
  plan({ goal: 'g', preference, tasks: [{ id: 'T', title: 't', ...extra }] }, host).rows[0].route;
const two = () => ({
  host: 'codex',
  draft: {
    goal: 'g',
    tasks: [
      { id: 'A', title: 'a', kind: 'build' },
      { id: 'B', title: 'b', kind: 'build', dependsOn: ['A'] },
    ],
  },
});
const approveContext = (e, id, task) => {
  const q = e.review(session, id, e.view(id).revision, [task]);
  assert.throws(() => e.confirm(session, q.key, q.seal), { code: 'CONTEXT_CONSENT' });
  return e.confirm(session, q.key, q.seal, false, false, true).permits[0].id;
};
const counter = {
  format: 'vectors',
  suite: 'counter',
  coverage: ['before', 'after', 'replay', 'zero', 'negative'],
};
const revision = {
  format: 'vectors',
  suite: 'revision',
  coverage: ['gap', 'older', 'crossId', 'position'],
};
function vectors(rows, name = 'apply') {
  return [
    '```js',
    'function ' + name + '(){throw Error("never execute")}',
    '```',
    '```json',
    JSON.stringify(rows),
    '```',
  ].join('\n');
}
const event = (op, delta, point, value, seen) => ({
  event: { op, delta },
  point,
  expected: { state: { value, seen }, ack: point === 'ok' },
});
test('P6.4 route depends on diagnostic uncertainty and verified scope. Explicit locks and risk take priority', () => {
  const d = { title: '诊断重复提交的根因' },
    b = { kind: 'build', delivery: counter };
  assert.equal(route('codex', d, 'economy').model, names.ASTRA);
  assert.equal(route('codex', d).effort, 'high');
  assert.equal(route('codex', { ...d, judgment: 'bounded' }).effort, 'medium');
  assert.equal(route('codex', b, 'economy').effort, 'medium');
  assert.equal(route('codex', b, 'quality').effort, 'high');
  assert.equal(route('codex', { ...b, impact: 'high' }).model, names.ASTRA);
  assert.equal(route('dsh', b, 'economy').effort, 'high');
  assert.equal(
    route('codex', { ...d, policy: { routes: { codex: { model: names.SOL, effort: 'low' } } } }).effort,
    'low',
  );
});
test('P6.4 numbered diagnostic assertions cannot be satisfied by repeated lines or a missing mechanism', () => {
  const spec = { format: 'diagnosis', minCases: 2 };
  const start = '根因是部分提交。反例 A。修复方案是事务。\n断言\n1. 中断保留旧态\n';
  assert.equal(checkDelivery(spec, start + '2. 中断保留旧态').ok, false);
  assert.equal(checkDelivery(spec, start + '2. 重放不重复新增').ok, true);
  assert.equal(checkDelivery(spec, '重复提交').ok, false);
});
test('P6.4 counter vectors check all transitions including before/after, replay, negative delta and zero', () => {
  const group = {
    initial: { value: 0, seen: [] },
    steps: [
      event('A', 0, 'before', 0, []),
      event('A', 0, 'after', 0, ['A']),
      { ...event('A', 0, 'ok', 0, ['A']), repeat: 4 },
      event('B', -2, 'ok', -2, ['A', 'B']),
    ],
  };
  const ok = checkDelivery(counter, vectors([group]));
  assert.equal(ok.ok, true, ok.errors.join());
  assert.equal(ok.engineering.steps, 7);
  assert.equal(ok.engineering.codeExecuted, false);
  assert.equal(ok.engineering.inputUnchanged, null);
  group.steps[1].expected.state.seen = [];
  assert.equal(checkDelivery(counter, vectors([group])).ok, false);
  group.steps[1].expected.state.seen = ['A'];
  group.steps[2].expected.ack = false;
  assert.equal(checkDelivery(counter, vectors([group])).ok, false);
});
test('P6.4 malformed, duplicate, oversized or mislabeled tests cannot claim coverage', () => {
  const row = { state: { value: 0, seen: [] }, ...event('a', 2, 'ok', 2, ['a']) },
    spec = { ...counter, coverage: undefined };
  assert.equal(checkDelivery(spec, vectors([row])).ok, true);
  assert.equal(checkDelivery(counter, vectors([row])).ok, false);
  for (const raw of [
    vectors([row], 'merge'),
    vectors([{ ...row, repeat: 101 }]),
    vectors([row]).replace('"delta":2', '"delta":4,"delta":2'),
    vectors([{ ...row, point: 'unknown' }]),
    vectors([{ ...row, event: { op: 'a', delta: null } }]),
    vectors([{ ...row, steps: [] }]),
  ]) {
    assert.equal(checkDelivery(spec, raw).ok, false);
  }
  assert.throws(() => checkDelivery({ ...spec, coverage: ['gap'] }, vectors([row])));
});
test('P6.4 per-ID versions, original order and late events are verified independently of names', () => {
  const a = { id: '__proto__', revision: 1, text: 'a' },
    b = { id: 'b', revision: 9, text: 'b' },
    next = { ...a, revision: 4, text: 'next' };
  const row = {
    initial: [b],
    steps: [{ event: a, point: 'ok', expected: { ack: true, records: [b, a] } }],
  };
  const move = {
    initial: [a, b],
    steps: [
      { event: next, point: 'ok', expected: { ack: true, records: [next, b] } },
      { event: a, point: 'ok', expected: { ack: true, records: [next, b] } },
    ],
  };
  const result = () => checkDelivery(revision, vectors([row, move], 'merge'));
  assert.equal(result().ok, true);
  move.steps[1].expected.records = [b, next];
  assert.equal(result().ok, false);
  move.steps[1].expected.records = [a, b];
  assert.equal(result().ok, false);
});
test('P6.4 a test record binds to the exact result and stays out of usage. Legacy accept cannot bypass it', (t) => {
  const { e } = fixture(t),
    input = two();
  input.draft.tasks[0].delivery = { format: 'text', testProof: true };
  const id = e.create(input),
    [a, b] = authorize(e, id, ['A', 'B']),
    r = e.start(id, 1, a);
  assert.equal(e.view(id).rows[0].contract.format, 4);
  assert.throws(() => e.accept(id, 1, r.id, r.resultHash), { code: 'TEST_PROOF' });
  assert.throws(() => e.start(id, 1, b), { code: 'WAITING' });
  const result = e.accept(id, 1, r.id, r.resultHash, {
    reason: 'pass',
    severe: false,
    testRecord: 'owner-test-reference',
  });
  assert.ok(result.testRecord.hash);
  assert.ok(!JSON.stringify(e.view(id).usage).includes('owner-test-reference'));
  assert.equal(e.start(id, 1, b).state, 'completed');
});
test('P6.4 implementation failure revokes downstream, preserves paid attempt and requires new cost confirmation', (t) => {
  const { e } = fixture(t),
    input = two();
  input.budget = { unit: 'credits', startLimit: 3, rates: { [names.SOL]: { input: 30, output: 90 } } };
  const id = e.create(input),
    [a, b] = authorize(e, id, ['A', 'B']),
    r = e.start(id, 1, a);
  e.accept(id, 1, r.id, r.resultHash, { reason: 'implementation', severe: true });
  const v = e.view(id),
    next = v.rows[0].escalation;
  assert.equal(next.route.effort, 'high');
  assert.ok(next.estimate.cost > 0);
  assert.equal(v.rows[1].state, 'invalidated');
  assert.throws(() => e.start(id, 1, b));
  assert.equal(e.host.count(), 1);
  save(e, id, (p) => {
    p.draft.tasks[0].policy = {
      routes: { codex: { model: next.route.model, effort: next.route.effort } },
    };
  });
  assert.throws(() => authorize(e, id, ['A']), { code: 'RETRY_CONSENT' });
  const [nextPermit] = authorize(e, id, ['A'], true);
  assert.equal(e.host.count(), 1);
  e.start(id, 2, nextPermit);
  assert.equal(e.view(id).runs.length, 2);
  assert.equal(e.view(id).timing.summary.model.retries, 1);
  assert.equal(e.run(r.id).feedback.severe, true);
});
test('P6.4 formatting, coverage, tool, input gaps and hard locks do not propose escalation', (t) => {
  const { e } = fixture(t);
  for (const reason of ['format', 'coverage', 'materials', 'tool', 'other', 'reasoning']) {
    const input = two();
    if (reason === 'reasoning')
      input.draft.tasks[0].policy = { routes: { codex: { model: names.SOL, effort: 'medium' } } };
    const id = e.create(input),
      [a] = authorize(e, id, ['A']),
      r = e.start(id, 1, a);
    e.accept(id, 1, r.id, r.resultHash, { reason, severe: false });
    assert.equal(e.view(id).rows[0].escalation.route, null);
  }
});
test('P6.4 upgrade cannot bypass the previous start cap', (t) => {
  const { e } = fixture(t),
    id = e.create({ ...two(), budget: { startLimit: 1 } });
  const [a] = authorize(e, id, ['A']),
    r = e.start(id, 1, a);
  e.accept(id, 1, r.id, r.resultHash, { reason: 'reasoning', severe: false });
  save(e, id, (p) => {
    p.draft.tasks[0].policy = { routes: { codex: { effort: 'high' } } };
  });
  assert.throws(() => authorize(e, id, ['A'], true), { code: 'BUDGET' });
  assert.equal(e.host.count(), 1);
});
test('P6.5 excerpt must come from exact accepted lines. New consent is separate, previous permit is invalidated', (t) => {
  const { e } = fixture(t),
    input = two();
  input.draft.tasks[0].method = 'manual';
  const id = e.create(input),
    [old] = authorize(e, id, ['B']);
  const raw = '事实一\n仅供复核\n未验证迁移';
  const spec = { B: { mode: 'excerpt', excerpts: [{ from: 'A', lines: [1, 3] }] } };
  assert.throws(() => e.revise(id, 1, { ...input, context: spec }), { code: 'CONTEXT' });
  const manual = e.acceptManual(
    id,
    1,
    'A',
    e.view(id).rows[0].stamp,
    { type: 'accepted-facts', text: raw },
    true,
  );
  save(e, id, (p) => {
    p.context = spec;
  });
  assert.throws(() => e.start(id, 2, old));
  const c = e.view(id).rows[1].contract;
  assert.equal(c.context.excerpts[0].source, manual.id);
  assert.equal(selectedText(c, 'A', raw), '事实一\n未验证迁移');
  assert.throws(() => selectedText(c, 'A', '替换\n私有\n未验证迁移'));
  const p = approveContext(e, id, 'B'),
    r = e.start(id, 2, p);
  assert.equal(r.inputs[0].hash, manual.hash);
  assert.equal(e.view(id).rows[0].manual.result.text, raw);
  assert.equal(e.start(id, 2, p).id, r.id);
});
test('P6.5 excerpt rejects duplicate, blank, out of range, reordered and non-reducing choices', () => {
  for (const pick of [[], [2], [0], [4], [1, 1], [3, 1], [1, 2, 3]])
    assert.throws(() => excerpt('a\n\nb', pick));
  assert.equal(excerpt('a\r\nb\r\nc', [1, 3]), 'a\nc');
});
test('P6.5 consent pins a single matching parent. Reject model, effort, source file, role, control and sibling drift', (t) => {
  const { e } = fixture(t),
    input = two();
  input.context = { A: { mode: 'keep' } };
  const id = e.create(input),
    permit = approveContext(e, id, 'A');
  accept(e, id, permit);
  input.context.B = { mode: 'reuse' };
  const preview = e.revise(id, 1, input);
  assert.deepEqual(
    preview.changes.map((x) => x.id),
    ['B'],
  );
  for (const diff of [
    { role: 'editor' },
    { reads: ['a.txt'] },
    { materials: ['new'] },
    { tools: ['verify'] },
    { writes: ['f.txt'] },
    { policy: { control: 'turn' } },
    { policy: { routes: { codex: { model: names.ASTRA } } } },
    { policy: { routes: { codex: { effort: 'high' } } } },
  ]) {
    const changed = structuredClone(input);
    Object.assign(changed.draft.tasks[1], diff);
    assert.throws(() => e.revise(id, 1, changed), { code: 'CONTEXT' });
  }
  const duplicate = structuredClone(input);
  duplicate.draft.tasks.push({ ...duplicate.draft.tasks[1], id: 'C' });
  duplicate.context.C = { mode: 'reuse' };
  assert.throws(() => e.revise(id, 1, duplicate), { code: 'CONTEXT' });
  e.revise(id, 1, input, preview.hash);
  const b = approveContext(e, id, 'B');
  assert.equal(e.start(id, 2, b).inputs[0].from, 'A');
});
test('P6.5 DSH and unapproved or non-isolated threads cannot be retained', (t) => {
  const { e } = fixture(t),
    input = two();
  assert.throws(() => e.create({ ...input, host: 'dsh', context: { A: { mode: 'keep' } } }), {
    code: 'CONTEXT',
  });
  assert.throws(() => e.create({ ...input, context: { B: { mode: 'keep' } } }), { code: 'CONTEXT' });
  assert.throws(() => e.create({ ...input, context: { B: { mode: 'reuse' } } }), { code: 'CONTEXT' });
  const id = e.create(input);
  accept(e, id, authorize(e, id, ['A'])[0]);
  assert.throws(() => e.revise(id, 1, { ...input, context: { B: { mode: 'reuse' } } }), {
    code: 'CONTEXT',
  });
});
test('P6.5 reuse sends only current instruction and keeps the unchanged base scope', () => {
  const c = {
    work: { targets: [], instructions: 'bound' },
    brief: 'new instruction',
    goal: 'old goal',
    scopeText: 'new',
    context: { mode: 'reuse' },
  };
  const facts = [{ from: 'A', text: 'old accepted answer' }];
  const order = workOrder(c, facts, [{ info: { path: 'a.txt' }, text: 'file' }]);
  assert.deepEqual(JSON.parse(order.text), { task: 'new', brief: c.brief, acceptedPrevious: 'A' });
  assert.equal(transferStats(c, facts).submittedBytes, 0);
});
test('P6.5 thread usage is charged once, with monotonic, internally consistent subtotals', () => {
  const a = {
    inputTokens: 90,
    cachedInputTokens: 12,
    outputTokens: 10,
    reasoningOutputTokens: 5,
    totalTokens: 100,
  };
  const b = {
    inputTokens: 120,
    cachedInputTokens: 15,
    outputTokens: 19,
    reasoningOutputTokens: 11,
    totalTokens: 139,
  };
  assert.equal(usageDelta(b, a).totalTokens, 39);
  assert.equal(usageDelta(b, a).cachedInputTokens, 3);
  for (const invalid of [
    { totalTokens: 138 },
    { cachedInputTokens: 5 },
    { reasoningOutputTokens: 17 },
    { inputTokens: null },
    { cachedInputTokens: 50 },
  ]) {
    assert.equal(usageDelta({ ...b, ...invalid }, a), null);
  }
  assert.equal(usageDelta(a, b), null);
});
test('P6.5 time survives restart, cannot duplicate or silently edit segments, never invalidates a review', (t) => {
  let now = 100;
  const { e, id, home, project } = fixture(t, { now: () => now }),
    other = new Engine({ home, project, now: () => now });
  try {
    const q = e.review(session, id, 1, ['T1']);
    const cmd = { key: 'a', action: 'begin', phase: 'operation', task: 'T1' };
    e.clock(id, 1, cmd);
    now += 5000;
    other.clock(id, 1, { key: 'a', action: 'pulse' });
    assert.throws(() => other.clock(id, 1, { ...cmd, key: 'b' }), { code: 'BUSY' });
    now += 3000;
    other.clock(id, 1, { key: 'a', action: 'pause' });
    e.clock(id, 1, { key: 'a', action: 'pause' });
    const log = { key: 'r', action: 'log', phase: 'rework', seconds: 11 };
    e.clock(id, 1, log);
    e.clock(id, 1, log);
    assert.throws(() => e.clock(id, 1, { ...log, seconds: 12 }), { code: 'CONFLICT' });
    assert.deepEqual(e.view(id).timing.summary.human, { operation: 8, rework: 11, acceptance: null });
    assert.equal(e.view(id).timing.summary.loggedSeconds, 19);
    assert.equal(e.confirm(session, q.key, q.seal).permits.length, 1);
  } finally {
    other.close();
  }
});
test('P6.5 stale timing and backwards clocks stop at the last heartbeat, retries and overlaps stay separate', (t) => {
  let now = 100;
  const { e, id } = fixture(t, { now: () => now });
  const start = (key) => e.clock(id, 1, { key, action: 'begin', phase: 'acceptance' });
  start('abc');
  now += 10000;
  e.clock(id, 1, { key: 'abc', action: 'pulse' });
  now += 450000;
  assert.equal(e.view(id).timing.active, null);
  start('def');
  now -= 1000;
  e.clock(id, 1, { key: 'def', action: 'pause' });
  const { summary } = e.view(id).timing;
  assert.equal(summary.human.acceptance, 10);
  assert.equal(summary.interrupted, 2);
  const t0 = summarizeTime(
    [],
    [
      { started: true, first: true, waitSeconds: 12 },
      { started: true, first: false, waitSeconds: null },
    ],
  );
  assert.equal(t0.model.knownSeconds, 12);
  assert.equal(t0.model.seconds, null);
  assert.equal(t0.model.retrySeconds, null);
  assert.equal(t0.loggedSeconds, null);
});

test('P6.5 before and after preview uses actual UTF-8 bytes for approved handoffs, without changing old receipts', (t) => {
  const { e } = fixture(t);
  const input = two();
  input.draft.tasks[0].method = 'manual';
  const id = e.create(input),
    raw = '一'.repeat(1000) + '\n' + '二'.repeat(1000);
  const row = () => e.view(id).rows[1];
  const unaccepted = row().estimate;
  e.acceptManual(id, 1, 'A', e.view(id).rows[0].stamp, { type: 'accepted-facts', text: raw }, true);
  const full = row().estimate;
  assert.ok(full.tokens > unaccepted.tokens);
  const next = { ...input, context: { B: { mode: 'excerpt', excerpts: [{ from: 'A', lines: [1] }] } } };
  const preview = e.revise(id, 1, next);
  const after = preview.estimates.find((x) => x.id === 'B').estimate;
  assert.ok(full.tokens - after.tokens >= 1000);
  assert.equal(row().estimate.tokens, full.tokens);
  assert.equal(e.view(id).approvals.length, 0);
});

test('P6.5 reuse forecasts count one copy of the carried context including source files', (t) => {
  const { e } = fixture(t),
    v = e.view(e.create(two())),
    row = v.rows[1];
  const f = () => forecast(v, row, []).input;
  row.contract.work = { files: [], targets: [], instructions: 'stable' };
  const fresh = f();
  row.contract.work.files = [{ size: 30000 }];
  assert.equal(f() - fresh, 10000);
  row.contract.context = { mode: 'reuse', reuse: { priorTokens: 20000 } };
  const shared = f();
  row.contract.work.files = [];
  assert.equal(f(), shared);
  row.contract.context.reuse.priorTokens += 17;
  assert.equal(f(), shared + 17);
});
