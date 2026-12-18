import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sandbox, session as browser } from './review-helpers.mjs';
import { example } from '../dist/planner/index.js';
import { digest } from '../review/contract.mjs';
import { CodexEngine } from '../codex/engine.mjs';
import { checkTurn, turnParams, listModels, newThread } from '../codex/session.mjs';
import { runTurn } from '../codex/turn.mjs';
import { materials, workOrder } from '../codex/work.mjs';
import { roleSources } from '../codex/plugin.mjs';
import { inbox } from '../codex/inbox.mjs';

const route = { model: 'gpt-6.2-sol', provider: 'openai', effort: 'low' };
const profile = {
  provider: 'openai',
  version: '0.179.0-alpha.5.1',
  binding: 'test',
  account: 'test',
  models: [{ model: route.model, efforts: ['low', 'medium', 'high'] }],
};
const thread = { threadId: 'T', ack: { ...route, speed: 'standard' } };
const text = 'test';
function fixture(t) {
  const box = sandbox();
  const e = new CodexEngine(box, profile);
  t.after(() => {
    e.close();
    box.remove();
  });
  const draft = example();
  draft.tasks = [draft.tasks[2]];
  draft.tasks[0].dependsOn = [];
  const id = e.create({ host: 'codex', draft });
  return { ...box, e, id, draft };
}
test('catalog pages, visibility and native identifiers are required before opening a worker', async () => {
  const m = {
    ...route,
    id: route.model,
    hidden: false,
    supportedReasoningEfforts: [{ reasoningEffort: 'low' }],
  };
  const result = await listModels({
    request: async (_, p) =>
      p.cursor
        ? { data: [m] }
        : {
            nextCursor: 'more',
            data: [
              { ...m, hidden: true },
              { ...m, id: 'display alias' },
            ],
          },
  });
  assert.equal(result.length, 1);
  await assert.rejects(listModels({ request: async () => ({ nextCursor: 'repeat', data: [] }) }), {
    code: 'CATALOG',
  });
  let calls = 0;
  const s = {
    profile,
    rpc: {
      cwd: process.cwd(),
      request: async () => {
        calls++;
        return {
          model: route.model,
          modelProvider: 'openai',
          reasoningEffort: 'max',
          approvalPolicy: 'never',
          sandbox: { type: 'readOnly' },
          cwd: process.cwd(),
          serviceTier: 'default',
          thread: { id: 'T', ephemeral: true },
          isolatedDynamicTools: true,
          instructionSources: [],
        };
      },
    },
  };
  await assert.rejects(newThread(s, { ...route, effort: 'max' }), { code: 'CATALOG' });
  assert.equal(calls, 0);
  await assert.rejects(newThread(s, route), { code: 'THREAD_MISMATCH' });
  assert.equal(calls, 1);
});
test('real approval carries separate live consent and cannot be converted from a simulation', (t) => {
  const { e, id, draft } = fixture(t);
  assert.throws(() => e.create({ host: 'dsh', draft }), { code: 'SCOPE' });
  const q = e.review(browser, id, 1, ['T3']);
  assert.equal(e.create({ draft, host: 'codex' }), id);
  assert.equal(e.list().length, 1);
  assert.equal(q.body.rows[0].contract.mode, 'codex-worker');
  assert.equal(q.body.rows[0].contract.route.provider, 'openai');
  assert.throws(() => e.confirm(browser, q.key, q.seal), { code: 'CONSENT' });
  assert.equal(e.view(id).approvals.length, 0);
  const p = e.confirm(browser, q.key, q.seal, false, true).permits[0];
  assert.throws(() => e.start(id, 1, p.id, 'lostReceipt'), { code: 'SCOPE' });
  assert.equal(e.view(id).runs.length, 0);
  const required = structuredClone(draft);
  required.policy = { requiredServiceEvidence: ['effort'] };
  const other = e.create({ host: 'codex', draft: required });
  assert.throws(() => e.review(browser, other, 1, ['T3']), { code: 'BLOCKED' });
});
test('pre-submit guard rejects mutated model, effort, tier, thread, material or inherited mode', async () => {
  for (const override of [
    { effort: 'max' },
    { model: 'other' },
    { serviceTier: 'priority' },
    { threadId: 'two' },
    { input: [] },
    { collaborationMode: {} },
  ]) {
    let count = 0;
    const params = { ...turnParams(thread.threadId, route, text), ...override };
    assert.throws(() => checkTurn(thread, route, text, params), { code: 'TURN_MISMATCH' });
    await assert.rejects(
      runTurn({
        session: {
          recheck: async () => {},
          rpc: {
            listen() {},
            request() {
              count++;
            },
          },
        },
        route,
        thread,
        text,
        params,
        beforeSend: () => count++,
      }),
      { code: 'TURN_MISMATCH' },
    );
    assert.equal(count, 0);
  }
});
for (const drift of ['model/rerouted', 'thread/settings/updated', 'missing', 'clean']) {
  test('correlate notifications, interrupt on drift, retain cumulative usage · ' + drift, async () => {
    const calls = [];
    let notify;
    const ids = { threadId: 'T', turnId: 'U' },
      turn = { id: 'U', status: 'completed', items: [] };
    const rpc = {
      closed: new Promise(() => {}),
      listen(fn) {
        notify = fn;
      },
      async request(method) {
        calls.push(method);
        if (method === 'turn/interrupt') return {};
        notify('turn/started', { ...ids, turn: { id: 'U' } });
        notify('model/rerouted', { ...ids, threadId: 'other', toModel: 'ignored' });
        notify('model/rerouted', { ...ids, turnId: 'other', toModel: 'ignored' });
        notify('turn/completed', { threadId: 'T', turn: { id: 'other', status: 'completed' } });
        if (drift === 'model/rerouted')
          notify(drift, { ...ids, fromModel: route.model, toModel: 'other' });
        if (drift === 'thread/settings/updated' || drift === 'missing')
          notify('thread/settings/updated', {
            ...ids,
            threadSettings: {
              model: route.model,
              modelProvider: 'openai',
              effort: drift === 'missing' ? undefined : 'max',
              serviceTier: 'default',
            },
          });
        for (const totalTokens of [80, 120, 120, 90])
          notify('thread/tokenUsage/updated', {
            ...ids,
            tokenUsage: {
              total: {
                totalTokens,
                inputTokens: 100,
                outputTokens: 20,
                cachedInputTokens: 50,
                reasoningOutputTokens: 10,
              },
            },
          });
        notify('turn/completed', { ...ids, turn });
        return { turn };
      },
    };
    const result = await runTurn({
      session: { rpc, recheck: async () => {} },
      text,
      route,
      thread,
      beforeSend: () => calls.push('commit'),
    });
    assert.deepEqual(
      calls,
      drift === 'clean' ? ['commit', 'turn/start'] : ['commit', 'turn/start', 'turn/interrupt'],
    );
    assert.equal(result.state.usage.totalTokens, 120);
    assert.equal(result.state.request.count, null);
    assert.equal(result.state.service.effort, null);
    assert.equal(!!result.state.deviation, drift !== 'clean');
  });
}
test('exact material fingerprint, changed file requires review, staged files never touch project', (t) => {
  const { e, project, draft } = fixture(t);
  writeFileSync(join(project, 'notes.md'), 'facts');
  draft.tasks[0].reads = ['notes.md'];
  const id = e.create({ draft, host: 'codex' });
  const v = e.view(id);
  const c = v.rows[0].contract;
  const files = materials(project, c);
  const order = workOrder(c, [], files);
  assert.match(order.text, /facts/);
  const call = { tool: 'stage_file', callId: 'C', arguments: { path: 'README.md', content: 'text' } };
  order.onTool(call);
  order.onTool(call);
  assert.equal(order.artifacts.size, 1);
  assert.throws(() => order.onTool({ ...call, arguments: { path: '../x', content: 'x' } }));
  assert(!existsSync(join(project, 'README.md')));
  writeFileSync(join(project, 'notes.md'), 'updated');
  assert.throws(() => materials(project, c), { code: 'INPUT_CHANGED' });
  const preview = e.revise(id, 1, v.source);
  assert.ok(preview.changes[0].fields.some((f) => f.key === 'work'));
  e.revise(id, 1, v.source, preview.hash);
  assert.equal(e.view(id).revision, 2);
});
test('C01 · explicit native role fields report per-file conflicts without taking control of native calls', (t) => {
  const { project, home } = fixture(t);
  for (const [base, body] of [
    [home, 'model = "gpt-6.3-astra"'],
    [join(project, '.codex'), 'model_reasoning_effort = "max"'],
  ]) {
    mkdirSync(join(base, 'agents'), { recursive: true });
    writeFileSync(join(base, 'agents', 'editor.toml'), body);
  }
  const d = roleSources(project, 'editor', route.model, route.effort, home);
  assert.deepEqual(
    d.sources.map((s) => [s.model.status, s.effort.status]),
    [
      ['mismatch', 'unknown'],
      ['unknown', 'mismatch'],
    ],
  );
  assert.equal(d.nativePermit, false);
  assert.equal(readFileSync(d.sources[0].path, 'utf8'), 'model = "gpt-6.3-astra"');
});
test('MCP exposes only draft submission and project-scoped public status, no approval or execution', (t) => {
  const { project, home, draft, e } = fixture(t);
  const send = (name, args) => ({ method: 'tools/call', params: { name, arguments: args } });
  const calls = [
    { method: 'initialize', params: {} },
    { method: 'tools/list' },
    send('rolecast_prepare', { draft }),
    send('rolecast_prepare', { draft: { ...draft, approved: true } }),
    send('approve', {}),
    send('start', {}),
    send('rolecast_status', { id: digest(draft) }),
    send('rolecast_prepare', { draft, project: 'other' }),
  ];
  const input = calls.map((req, id) => JSON.stringify({ jsonrpc: '2.0', id, ...req })).join('\n') + '\n';
  const res = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL('../bin/agent-rolecast.mjs', import.meta.url)),
      'mcp',
      '--home',
      home,
      '--project',
      project,
    ],
    { input, encoding: 'utf8', windowsHide: true },
  );
  assert.equal(res.status, 0, res.stderr);
  const data = res.stdout
    .trim()
    .split('\n')
    .map((x) => JSON.parse(x));
  assert.deepEqual(
    data[1].result.tools.map((t) => t.name),
    ['rolecast_prepare', 'rolecast_status'],
  );
  assert.equal(JSON.parse(data[2].result.content[0].text).approved, false);
  for (const i of [3, 4, 5, 7]) assert.ok(data[i].error);
  assert.equal(inbox({ home, project }).list().length, 1);
  assert.equal(JSON.parse(data[6].result.content[0].text).state, 'awaiting-panel');
  assert.equal(e.one('SELECT count(*) n FROM permits').n, 0);
});
test('hook ignores ordinary calls and rejects only the reserved native task prefix', () => {
  const run = (task_name) =>
    spawnSync(process.execPath, [fileURLToPath(new URL('../codex/hook.mjs', import.meta.url))], {
      input: JSON.stringify({
        hook_event_name: 'PreToolUse',
        tool_name: 'collaborationspawn_agent',
        tool_input: { task_name },
      }),
      encoding: 'utf8',
      windowsHide: true,
    });
  assert.equal(run('unrelated').stdout, '');
  assert.equal(JSON.parse(run('rolecast_editor').stdout).hookSpecificOutput.permissionDecision, 'deny');
});
