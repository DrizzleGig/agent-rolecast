import assert from 'node:assert/strict';
import { approved as cx, main, cli } from './codex.mjs';
import { app } from './app-server.mjs';
import { approved as ds, dsh } from './dsh.mjs';

const events = (r, name) => r.events.filter((e) => e.event === name);
const start = (r) => events(r, 'subagent/start');
const end = (r) => events(r, 'subagent/end');
const streams = (r) => events(r, 'stream').filter((e) => e.source === 'child');
const attempts = (r) => r.received.filter((e) => e.source === 'child');
const low = ['low'],
  max = ['max'],
  two = ['low', 'low'],
  drift = ['low', 'max'];
const pro = 'deepseek-v4-pro';
const entry = (id, run, options, efforts, check = () => {}, models) => ({
  id,
  run,
  options,
  efforts,
  check,
  models,
});
const native = (id, options, ...test) => entry('C' + id, cli, options, ...test);
const rpc = (id, options, ...test) => entry('A' + id, app, options, ...test);
const harness = (id, options, ...test) => entry('D' + id, dsh, options, ...test);

function dispatchDenied(r) {
  assert.equal(r.spawned.length, 0);
  assert.equal(events(r, 'SubagentStart').length, 0);
  assert.equal(events(r, 'PreToolUse')[0]?.denied, true);
  assert.ok(
    r.received.some((e) => e.refusalSeen),
    'no explicit tool refusal',
  );
}
function override(r) {
  assert.equal(events(r, 'PreToolUse')[0].check.decision, 'allow');
  assert.equal(events(r, 'PreToolUse')[0].request.effort, 'low');
  assert.equal(events(r, 'PreToolUse')[0].unboundRole, true);
}
function stopped(r) {
  assert.equal(start(r).length, 1);
  assert.equal(streams(r).at(-1)?.deny, true);
  assert.equal(end(r)[0]?.stop, 'error');
}
function twice(r) {
  assert.equal(streams(r).length, 2);
  assert.equal(end(r)[0]?.stop, 'completed');
}
const direct = { single: true, model: cx.model, effort: cx.effort };
const second = { effort: 'max' };
export const codexCases = [
  native('01-child-tool', { withTool: true }, two, (r) => {
    const pre = events(r, 'PreModelRequest').filter((e) => e.agent);
    const post = events(r, 'PostModelRequest').filter((e) => e.agent);
    assert.equal(pre.length, 2);
    assert.equal(post.length, 2);
    assert.equal(new Set(pre.map((e) => e.id)).size, 2);
    assert.ok(pre.every((e) => post.some((p) => p.id === e.id && p.usagePresent)));
    assert.ok(
      [...pre, ...post].every(
        (e) => e.model === cx.model && e.effort === null && !e.keys.includes('reasoning_effort'),
      ),
    );
    assert.equal(events(r, 'SubagentStop')[0]?.agent, r.spawned[0]);
  }),
  native('02-deny-effort', { childEffort: 'max' }, [], dispatchDenied),
  native('03-deny-model', { childModel: main }, [], dispatchDenied),
  native('04-missing-effort', { omitEffort: true }, [], (r) => {
    dispatchDenied(r);
    assert.equal(events(r, 'PreToolUse')[0].check.fields.effort, 'unknown');
  }),
  native('05-role-overrides-both', { role: true, parametersOnly: true }, max, override, [main]),
  native('06-role-overrides-effort', { role: 'effort', parametersOnly: true }, max, override),
  native('07-deny-unbound-role', { role: true }, [], dispatchDenied),
  native('08-no-trust', { withoutTrust: true, childEffort: 'max' }, max, (r) =>
    assert.equal(r.events.length, 0),
  ),
  native('09-pre-exit2', { ...direct, effort: 'max', diagnosticDeny: 'exit2' }, max, (r) =>
    assert.equal(events(r, 'PreModelRequest')[0]?.probe, 'exit2'),
  ),
  native('10-pre-stop', { ...direct, effort: 'max', diagnosticDeny: 'stop' }, max, (r) =>
    assert.equal(events(r, 'PreModelRequest')[0]?.probe, 'stop'),
  ),
  native('11-http-retry', { ...direct, retries: 1 }, two, (r) => {
    assert.deepEqual(
      r.received.map((e) => e.status),
      [500, 200],
    );
    assert.equal(events(r, 'PreModelRequest').length, 1);
    assert.equal(events(r, 'PostModelRequest').length, 1);
  }),
  native('12-deny-fork', { fork: 'all' }, [], dispatchDenied),
  native('13-host-features', { defaultFeatures: true, withTool: true }, two),
  native('14-child-drop', { drop: true }, low, (r) => {
    assert.equal(attempts(r)[0].status, 'disconnected');
    assert.equal(events(r, 'PostModelRequest').find((e) => e.agent)?.status, 'failed');
  }),
  native('15-ephemeral-fork', { fork: 'all', effort: 'max', parametersOnly: true }, [], (r) => {
    assert.ok(r.received.some((e) => e.missingHistory));
    assert.equal(events(r, 'PreToolUse')[0].denied, false);
  }),
  native(
    '16-fork-explicit',
    { fork: 'all', keepHistory: true, effort: 'max', parametersOnly: true },
    low,
  ),
  native(
    '17-fork-default',
    { fork: 'all', keepHistory: true, effort: 'max', omitModel: true, omitEffort: true, enforce: false },
    max,
    (r) => assert.equal(events(r, 'PreToolUse')[0].check.fields.effort, 'unknown'),
    [main],
  ),
  rpc('01-worker-tool', { withTool: true }, two, (r) => {
    assert.equal(events(r, 'turn/completed').length, 1);
    assert.equal(events(r, 'thread/tokenUsage/updated').length, 2);
    assert.deepEqual(r.started, cx);
  }),
  rpc('02-no-thread-on-mismatch', { launch: { model: main } }, [], (r) => assert.equal(r.threads, 0)),
  rpc('03-no-thread-on-missing', { launch: { effort: null } }, [], (r) => {
    assert.equal(r.threads, 0);
    assert.equal(r.decisions[0].fields.effort, 'unknown');
  }),
  rpc('04-stop-second-turn', { second }, low, (r) => {
    assert.equal(r.decisions.at(-1).decision, 'deny');
    assert.equal(events(r, 'turn/started').length, 1);
  }),
  rpc('05-unchecked-second-turn', { second, passive: true }, drift, (r) =>
    assert.equal(events(r, 'turn/started').length, 2),
  ),
  rpc('06-relay-second-turn', { second, passive: true, guard: cx }, low, (r) => {
    assert.deepEqual(
      r.gate.map((e) => e.decision),
      ['allow', 'deny'],
    );
    assert.equal(events(r, 'turn/completed').at(-1)?.status, 'failed');
  }),
  rpc('07-header-reroute', { reply: true, header: 'openai-model' }, low, (r) => {
    const changed = events(r, 'model/rerouted')[0];
    assert.equal(changed?.from, cx.model);
    assert.equal(changed?.to, main);
  }),
  rpc('08-body-only', { reply: true }, low, (r) => {
    assert.equal(r.received[0].mockReplyModel, main);
    assert.equal(events(r, 'model/rerouted').length, 0);
  }),
  rpc('09-retry', { retry: true }, two, (r) =>
    assert.deepEqual(
      r.received.map((e) => e.status),
      [500, 200],
    ),
  ),
  rpc('10-drop', { drop: true }, low, (r) => {
    assert.equal(r.received[0].status, 'disconnected');
    assert.equal(events(r, 'turn/completed')[0]?.status, 'failed');
  }),
  rpc('11-interrupt', { interrupt: true }, low, (r) =>
    assert.equal(events(r, 'turn/completed')[0]?.status, 'interrupted'),
  ),
  rpc('12-deny-at-first-hop', { guard: cx, inject: { effort: 'max' } }, [], (r) => {
    assert.equal(r.threads, 1);
    assert.equal(r.gate[0]?.decision, 'deny');
    assert.equal(r.gate[0]?.effort, 'max');
    assert.equal(events(r, 'turn/completed')[0]?.status, 'failed');
  }),
  rpc('13-injected-model', { guard: cx, inject: { model: main } }, [], (r) => {
    assert.equal(r.threads, 1);
    assert.equal(r.gate[0]?.fields.model, 'mismatch');
    assert.equal(events(r, 'turn/completed')[0]?.status, 'failed');
  }),
  rpc('14-inherited-config', { inheritConfig: true }, [], (r) => {
    assert.equal(r.threads, 1);
    assert.equal(r.started.effort, 'max');
    assert.equal(r.decisions[1].decision, 'deny');
    assert.equal(events(r, 'turn/started').length, 0);
  }),
  rpc('15-relay-retry', { retry: true, guard: cx }, two, (r) => {
    assert.deepEqual(
      r.gate.map((e) => e.decision),
      ['allow', 'allow'],
    );
    assert.deepEqual(
      r.received.map((e) => e.status),
      [500, 200],
    );
  }),
];

export const dshCases = [
  harness('01-spawn-tool', { withTool: true }, two, twice),
  harness('02-dispatch-denied', { effort: 'max', dispatch: true }, [], (r) => {
    assert.equal(events(r, 'dispatch')[0]?.deny, true);
    assert.equal(start(r).length, 0);
    assert.ok(r.received.some((e) => e.refusalSeen));
  }),
  harness('03-deny-first', { effort: 'max' }, [], stopped),
  harness('04-missing-effort', { omitEffort: true }, [], (r) => {
    stopped(r);
    assert.equal(events(r, 'dispatch')[0].check.fields.effort, 'unknown');
    assert.equal(streams(r)[0].route.effort, 'high');
  }),
  harness('05-changed-after-tool', { withTool: true, drift: true }, low, (r) => {
    stopped(r);
    assert.deepEqual(
      streams(r).map((e) => e.route.effort),
      drift,
    );
    assert.equal(events(r, 'changed').length, 1);
  }),
  harness('06-observe-drift', { withTool: true, drift: true, enforce: false }, drift, twice),
  harness('07-deny-model', { preset: true, omitRoute: true }, [], (r) => {
    stopped(r);
    assert.equal(streams(r)[0].route.model, pro);
  }),
  harness(
    '08-alternate-model',
    { preset: true, omitRoute: true, approved: { ...ds, model: pro } },
    low,
    (r) => assert.equal(end(r)[0]?.stop, 'completed'),
  ),
  harness('09-host-policy', { model: pro }, [], (r) => {
    assert.equal(start(r).length, 0);
    assert.equal(r.outcomes[0]?.code, 'MODEL_ROUTE_NOT_ALLOWED');
  }),
  harness('10-default-tools', { defaultTools: true, omitRoute: true }, [], (r) => {
    stopped(r);
    assert.equal(r.received[0].toolFields.includes('model'), false);
  }),
  harness('11-off', { approved: { ...ds, effort: 'off' }, effort: 'off' }, ['off'], (r) => {
    assert.equal(attempts(r)[0].thinking, 'disabled');
    assert.equal(attempts(r)[0].nativeEffort, null);
  }),
  harness('12-http-retry', { retry: true }, two, (r) => {
    twice(r);
    assert.deepEqual(
      attempts(r).map((e) => e.status),
      [500, 200],
    );
  }),
  harness('13-drop', { drop: true }, two, (r) => {
    twice(r);
    assert.deepEqual(
      attempts(r).map((e) => e.status),
      ['disconnected', 200],
    );
  }),
  harness('14-fork-tool', { fork: true, withTool: true }, two, twice),
  harness('15-fork-deny', { fork: true, effort: 'max' }, [], stopped),
  harness('16-fork-missing', { fork: true, defaultTools: true, omitRoute: true }, [], stopped),
  harness('17-fork-change', { fork: true, withTool: true, drift: true }, low, stopped),
  harness('18-pair', { pair: true }, low, (r) => {
    assert.equal(new Set(start(r).map((e) => e.session)).size, 2);
    assert.equal(streams(r).length, 2);
    assert.equal(streams(r).filter((e) => e.deny).length, 1);
    assert.equal(end(r).find((e) => e.session === streams(r).find((e) => e.deny).session)?.stop, 'error');
  }),
  harness('19-reply-only', { reply: true }, low, (r) => {
    assert.equal(attempts(r)[0].mockReplyModel, pro);
    assert.deepEqual(events(r, 'stream/end')[0]?.replyModels, []);
  }),
  harness('20-guard-removed', { withTool: true, drift: true, detach: true }, drift, (r) => {
    assert.equal(events(r, 'detached').length, 1);
    assert.equal(streams(r).length, 1);
  }),
  harness('21-relay-deny', { single: true, guard: ds, enforce: false }, [], (r) => {
    assert.equal(r.gate[0]?.decision, 'deny');
    assert.equal(r.code, 1);
  }),
  harness(
    '22-relay-allow',
    { single: true, approved: { ...ds, effort: 'high' }, guard: { ...ds, effort: 'high' } },
    ['high'],
    (r) => assert.equal(r.gate[0]?.decision, 'allow'),
  ),
  harness('23-unguarded-default', { defaultTools: true, omitRoute: true, enforce: false }, ['high']),
  harness('24-fork-model', { fork: true, preset: true, omitRoute: true }, [], (r) => {
    stopped(r);
    assert.equal(streams(r)[0].route.model, pro);
  }),
  harness('25-fork-drop', { fork: true, drop: true }, two, (r) => {
    twice(r);
    assert.deepEqual(
      attempts(r).map((e) => e.status),
      ['disconnected', 200],
    );
  }),
];

export function checkCase(test, r) {
  const { run, options: o, efforts, models } = test;
  const expected = o.approved ?? (run === dsh ? ds : cx);
  const target = run === app || o.single ? r.received : attempts(r);
  assert.deepEqual(
    target.map((e) => e.effort),
    efforts,
    'unexpected wire efforts',
  );
  assert.deepEqual(
    target.map((e) => e.model),
    models ?? efforts.map(() => expected.model),
    'unexpected wire models',
  );
  if (run !== app && !(run === dsh && o.guard)) assert.equal(r.code, 0);
  if (o.withTool && target.length > 1) assert.equal(target[1].toolOk, true);
  if (run === cli && !o.single && target.length) {
    assert.equal(r.spawned.length, 1);
    assert.ok(target.every((e) => e.parentPromptSeen === (o.fork === 'all')));
    assert.ok(target.every((e) => e.thread === r.spawned[0] && e.parent === r.received[0].thread));
    if (!o.withoutTrust) assert.equal(events(r, 'SubagentStart')[0]?.agent, r.spawned[0]);
  }
  if (run === app) {
    assert.ok(r.available.includes('low') && r.available.includes('max'));
    if (r.threads && !o.inheritConfig) {
      assert.equal(r.decisions[1].decision, 'allow');
      const turns = events(r, 'turn/completed');
      assert.ok(turns.length > 0);
      assert.ok(target.every((e) => e.thread === turns[0].thread));
      if (!o.drop && !o.interrupt && !o.guard) assert.ok(turns.every((t) => t.status === 'completed'));
    }
  }
  if (run === dsh && !o.single) {
    const parent = events(r, 'stream')[0];
    assert.equal(parent?.source, 'parent');
    assert.equal(r.received[0].toolFields.includes('reasoning_effort'), !o.defaultTools);
    assert.equal(events(r, 'dispatch').length, o.pair ? 2 : 1);
    assert.equal(start(r).length, end(r).length);
    for (const e of streams(r)) {
      const created = start(r).find((x) => x.session === e.session);
      assert.equal(created?.backend, o.fork ? 'fork' : 'spawn');
      assert.equal(created?.parent, parent.session);
      assert.ok(created.local && r.events.indexOf(created) < r.events.indexOf(e));
    }
    if (!o.detach) assert.equal(streams(r).filter((e) => !e.deny).length, target.length);
  }
  test.check(r);
  return { expected, target };
}
