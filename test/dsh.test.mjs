import test from 'node:test';
import assert from 'node:assert/strict';
import { sandbox, session } from './review-helpers.mjs';
import { digest } from '../review/contract.mjs';
import { DSHEngine, liveSnapshot } from '../dsh/engine.mjs';
import { policy } from '../dsh/process.mjs';
import { sidebar } from '../dsh/index.mjs';
import { gate } from '../dsh/gate.mjs';
import { snapshot } from '../dist/planner/index.js';
import { inbox } from '../codex/inbox.mjs';
const provider = 'deepseek-account',
  model = 'deepseek-flash',
  effort = 'low',
  route = { provider, model, effort };
const profile = {
  provider,
  version: '0.3.0-rc.3',
  models: [{ model, efforts: ['low', 'high'], context: 4096 }],
  account: 'test',
  binding: 'test',
};
const draft = {
  goal: '准备安装说明',
  tasks: [{ id: 'X', title: '写说明', kind: 'document', policy: { control: 'request' } }],
};
function fixture(t) {
  const box = sandbox();
  const e = new DSHEngine(box, structuredClone(profile));
  t.after(() => {
    e.close();
    box.remove();
  });
  const input = { host: 'dsh', draft: structuredClone(draft) };
  const id = e.create(input);
  return { e, input, id };
}
test('D01 · no implicit allowlist, provider fallback, fork, desktop or external upgrade', () => {
  for (const value of [
    {},
    { models: [] },
    { models: [model, model] },
    { provider: 'unknown', models: [model] },
  ])
    assert.throws(() => policy(value));
  for (const option of [
    { entry: 'fork' },
    { entry: 'external' },
    { entry: 'desktop' },
    { modelSelection: false },
    { guardActive: false },
    { version: 'unknown' },
  ])
    assert.throws(() => liveSnapshot(profile, snapshot('dsh', option)), { code: 'SCOPE' });
  const s = liveSnapshot(
    profile,
    snapshot('dsh', { proPreset: true, available: [{ model, efforts: ['low', 'max'] }] }),
  );
  assert.deepEqual(s.models, [{ model, efforts: ['low'], context: 4096 }]);
  assert.deepEqual(s.serviceEvidence, []);
});
test('D01 · selection and retry budgets belong to the approved revision', (t) => {
  const { e, input, id } = fixture(t);
  const row = e.view(id).rows[0].contract;
  assert.deepEqual(row.route, route);
  assert.equal(row.requestLimit, 4);
  assert.equal(row.retryLimit, 0);
  assert.ok(row.work.instructions.includes('任务执行者'));
  assert.match(row.preset, /^rolecast-[a-f0-9]{24}$/);
  const q = e.review(session, id, 1, ['X']);
  assert.throws(() => e.confirm('b'.repeat(40), q.key, q.seal, false, true));
  const a = e.confirm(session, q.key, q.seal, false, true);
  const p = a.permits[0].id;
  const edited = { ...input, requestLimit: 2, retryLimit: 1 };
  const v = e.revise(id, 1, edited);
  assert.ok(v.changes[0].fields.some((f) => f.key === 'retryLimit'));
  e.revise(id, 1, edited, v.hash);
  assert.throws(() => e.claim(id, 2, p));
  assert.equal(e.view(id).rows[0].state, 'invalidated');
  for (const opts of [
    { retryLimit: 1, requestLimit: 1 },
    { requestLimit: 33 },
    { retryLimit: -1 },
    { retryLimit: 3 },
    { host: 'codex' },
  ])
    assert.throws(() => e.create({ ...input, ...opts }));
});
test('D01 · catalog change invalidates approval before claim, no fallback', (t) => {
  const { e, id } = fixture(t);
  const q = e.review(session, id, 1, ['X']),
    p = e.confirm(session, q.key, q.seal, false, true).permits[0];
  e.profile.models[0].efforts = ['high'];
  assert.throws(() => e.claim(id, 1, p.id), { code: 'PLAN_STALE' });
  assert.equal(e.view(id).runs.length, 0);
});
test('D05 · sidebar owner can propose, never approve or launch. Status is session-bound', async (t) => {
  const box = sandbox();
  t.after(() => box.remove());
  const agents = new Map(['A', 'B'].map((id) => [id, { session: { id, header: { cwd: box.project } } }]));
  const handle = sidebar({ get: (key) => (key === 'agents' ? agents : null) }, box);
  const call = (method, payload = {}, kind = 'owner') =>
    handle(method, { sessionId: 'A', ...payload }, undefined, { principal: { kind } });
  for (const kind of ['member', 'reader', null]) assert.equal((await call('open', {}, kind)).ok, false);
  const { binding } = (await call('open')).value;
  for (const method of ['confirm', 'review', 'start', 'revoke', 'resume', 'abandon'])
    assert.equal((await call(method, { binding })).ok, false);
  const text = JSON.stringify(draft);
  assert.equal((await call('prepare', { sessionId: 'B', binding, text })).ok, false);
  const { value } = await call('prepare', { binding, text });
  assert.equal(value.approved, false);
  assert.equal(inbox({ ...box, dsh: true }).list().length, 1);
  assert.equal(inbox(box).list().length, 0);
  assert.equal((await call('status', { binding, id: value.id })).ok, true);
  const other = (await call('open', { sessionId: 'B' })).value;
  assert.equal(
    (await call('status', { binding: other.binding, sessionId: 'B', id: value.id })).ok,
    false,
  );
  agents.delete('A');
  assert.equal((await call('status', { binding, id: value.id })).ok, false);
});
const job = { text: 'test', preset: 'rolecast-test', route, requestLimit: 3, retryLimit: 1 };
const common = { child: 'c', run: 'r' };
const bind = {
  ...common,
  kind: 'bind',
  parent: 'p',
  local: true,
  backend: 'spawn',
  profile,
  prepared: route,
  preset: job.preset,
  order: digest(job.text),
};
const stream = {
  ...common,
  kind: 'stream',
  index: 1,
  header: route,
  headerSeq: 7,
  selected: route,
  route,
  policy: true,
};
const wire = { ...common, kind: 'wire', index: 1, route, valid: true };
for (const [name, events] of Object.entries({
  'wrong preset': [{ ...bind, preset: 'rolecast-other' }],
  unbound: [stream],
  'wrong parent': [{ ...bind, parent: 'c' }],
  'wrong profile': [{ ...bind, profile: {} }],
  'other child': [bind, { ...stream, child: 'x' }],
  'unknown header': [bind, { ...stream, header: undefined }],
  'pending drift': [bind, { ...stream, selected: { ...route, effort: 'max' } }],
  'stream drift': [bind, { ...stream, route: { ...route, model: 'other' } }],
  'outbound provider': [bind, stream, { ...wire, route: { ...route, provider: 'other' } }],
  'missing wire effort': [bind, stream, { ...wire, route: { ...route, effort: null } }],
  'late detach': [bind, stream, { ...common, kind: 'bypass' }],
  'missing session header': [bind, stream, { ...wire, valid: false }],
})) {
  test('D03 · reject ' + name + ' before forwarding', () => {
    const g = gate(job, profile);
    for (const e of events.slice(0, -1)) assert.equal(g.observe(e), true);
    assert.equal(g.observe(events.at(-1)), false);
    assert.equal(g.observe(wire), false);
    assert.equal(g.state.allowed, 0);
  });
}
test('D04 · one stream ticket permits at most one transport attempt', () => {
  const g = gate(job, profile);
  for (const e of [bind, stream, wire]) assert.equal(g.observe(e), true);
  assert.equal(g.observe(wire), false);
  assert.equal(g.state.allowed, 1);
});
test('D04 · stop and durable write failure never release the next request', () => {
  let stopped = false;
  const g = gate(job, profile, {
    stopped: () => stopped,
    commit: (_s, k) => {
      if (k === 'wire') throw Error('storage offline');
    },
  });
  g.observe(bind);
  g.observe(stream);
  assert.throws(() => g.observe(wire), /storage offline/);
  stopped = true;
  assert.equal(g.observe(wire), false);
});
test('D04 · the retry allowance cannot replay a call whose receipt is missing', () => {
  const g = gate(job, profile);
  for (const e of [bind, stream, wire]) assert.equal(g.observe(e), true);
  assert.equal(g.observe({ ...stream, index: 2, retry: true }), false);
  assert.equal(g.state.allowed, 1);
});
