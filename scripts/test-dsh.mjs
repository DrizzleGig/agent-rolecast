// Run the installed DSH on an empty disposable profile. No real key or account.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { isolated } from '../p0/process.mjs';
import { lab } from '../p0/wire.mjs';
import { DSHEngine, discover } from '../dsh/engine.mjs';
import { token } from '../review/contract.mjs';
const provider = 'deepseek-official',
  model = 'deepseek-flash',
  effort = 'low',
  actor = token();
const cases = [];
const record = (name, details) => {
  console.log('PASS', name);
  cases.push({ name, ...details });
};
const flags = (ctx, url, fixture = {}) => ({
  home: join(ctx.home, 'db'),
  project: ctx.cwd,
  models: [model],
  provider,
  fixture: { url, ...fixture },
});
const task = (id = 'A', withTool = false, level = 'low') => ({
  id,
  title: '撰写使用说明',
  kind: 'document',
  policy: { routes: { dsh: { model, effort: level } } },
  ...(withTool ? { writes: ['draft.md'], tools: ['write'] } : {}),
});
const plan = (tasks, requestLimit = 3, retryLimit = 0) => ({
  host: 'dsh',
  draft: { goal: '验证 DSH', maxParallel: 2, tasks },
  requestLimit,
  retryLimit,
});
function approve(e, input) {
  const id = e.create(input),
    v = e.view(id);
  assert.equal(e.create(input), id);
  assert.equal(v.host.control, 'request');
  const q = e.review(
    actor,
    id,
    1,
    v.rows.map((r) => r.id),
  );
  assert.throws(() => e.confirm(actor, q.key, q.seal), { code: 'CONSENT' });
  const a = e.confirm(actor, q.key, q.seal, false, true);
  assert.deepEqual(e.confirm(actor, q.key, q.seal, false, true), a);
  return { id, permits: a.permits.map((p) => p.id) };
}
const profile = await isolated(
  'catalog',
  async (ctx) =>
    await lab(
      'messages',
      async () => assert.fail('discovery must not send'),
      async (url) => discover(flags(ctx, url)),
    ),
);
delete profile.received;
delete profile.gate;
assert.equal(profile.models.length, 1);
const tool = { tool: 'stage_file', args: { path: 'draft.md', content: '草稿' } };
async function check(
  mode,
  fault = {},
  expected = 'completed',
  count = mode === 'first' ? 1 : 2,
  extra = {},
) {
  const name = [
    mode,
    ...Object.keys(fault)
      .filter((k) => k !== 'at')
      .map((k) => k + '-' + fault[k]),
    extra.label,
  ]
    .filter(Boolean)
    .join('/');
  await isolated('p4', async (ctx) =>
    lab(
      'messages',
      async ({ n, body, headers, rec }) => {
        rec.child = headers['x-deepseek-harness-session-id'];
        assert.ok(rec.child);
        assert.deepEqual(
          (body.tools ?? []).map((t) => t.name),
          mode === 'tool' ? ['stage_file'] : [],
        );
        if (n === 1 && mode === 'tool') return tool;
        if (n === 1 && mode === 'retry') return { error: 500 };
        if (extra.step) return extra.step;
        return { replyModel: rec.model, text: 'OK' };
      },
      async (url, requests) => {
        const config = flags(ctx, url, fault),
          e = new DSHEngine(config, profile);
        try {
          const {
            id,
            permits: [p],
          } = approve(
            e,
            plan(
              [task('A', mode === 'tool', extra.level)],
              extra.limit,
              extra.retries ?? (mode === 'retry' ? 1 : 0),
            ),
          );
          const run = e.start(id, 1, p);
          assert.equal(e.start(id, 1, p).id, run.id);
          await e.idle();
          const r = e.run(run.id);
          assert.equal(r.state, expected, name + ' ' + r.state + ' ' + r.reason);
          assert.equal(requests.length, count, name + ' wire count');
          assert.equal(e.view(id).totals.requests, count);
          assert.equal(e.start(id, 1, p).id, run.id);
          assert.equal(requests.length, count);
          if (count) {
            assert.throws(() => e.resume(id, 1, r.id), { code: 'LEASE' });
            assert.equal(e.reconcile(id, 1, r.id).state, expected);
          }
          const a = r.dsh?.attempts ?? [];
          if (expected === 'completed') {
            assert.equal(a.at(-1).kind, mode);
            if (mode !== 'first') assert.equal(a[1].inherited, true);
            if (mode === 'tool') {
              assert.equal(r.artifacts[0]?.content, '草稿');
              assert.ok(!existsSync(join(ctx.cwd, 'draft.md')));
            }
            e.accept(id, 1, run.id, r.resultHash);
          }
          if (fault.detach) assert.match(r.reason, /流检查/);
          if (fault.change || fault.wire || fault.reload || fault.providerChange)
            assert.ok(a.at(-1)?.blocked);
          if (fault.wire) assert.notEqual(a.at(-1).wire[fault.wire], a.at(-1).stream[fault.wire]);
          for (const [i, rec] of requests.entries()) {
            assert.equal(rec.child, r.dsh.threadId);
            assert.deepEqual([rec.model, rec.effort], [model, extra.level ?? effort]);
            assert.deepEqual(a[i].wire, { provider, model, effort: extra.level ?? effort });
          }
          record(name, {
            state: r.state,
            received: requests.map((x) => [x.model, x.effort, x.status]),
            attempts: a.map(
              ({ kind, selected, header, stream, wire, sent, blocked, inherited, reported }) => ({
                kind,
                selected,
                header,
                inherited,
                stream,
                wire,
                permitted: sent,
                reported,
                blocked,
              }),
            ),
            reason: r.reason,
          });
        } finally {
          await e.shutdown();
        }
      },
    ),
  );
}
async function sequence(name, steps, expected, pro = false) {
  await isolated('p4-seq', async (ctx) =>
    lab(
      'messages',
      async ({ n, rec }) => steps[n - 1] ?? { replyModel: rec.model },
      async (url, requests) => {
        const options = flags(ctx, url),
          chosen = pro ? 'deepseek-v4-pro' : model;
        if (pro) options.models = [chosen];
        const e = new DSHEngine(options, pro ? await discover(options) : profile);
        const input = plan([task('A', steps.includes(tool))], 4, 1);
        if (pro) {
          input.draft.hostOptions = { dsh: { proPreset: true } };
          input.draft.tasks[0].policy.routes.dsh.model = chosen;
        }
        try {
          const {
            id,
            permits: [permit],
          } = approve(e, input);
          const run = e.start(id, 1, permit);
          await e.idle();
          const r = e.run(run.id);
          assert.equal(r.state, expected, name + ' ' + r.reason);
          assert.equal(requests.length, steps.length + (expected === 'completed' ? 1 : 0), name);
          assert.ok(requests.every((x) => x.model === chosen && x.effort === 'low'));
          assert.ok(r.dsh.retries <= 1);
          record(name, {
            state: r.state,
            received: requests.map((x) => [x.model, x.effort, x.status]),
            attempts: r.dsh.attempts.map((a) => [a.kind, a.sent]),
            retries: r.dsh.retries,
          });
        } finally {
          await e.shutdown();
        }
      },
    ),
  );
}
const work = [
  () => sequence('pro-preset', [], 'completed', true),
  () => sequence('tool-then-retry', [tool, { error: 500 }], 'completed'),
  () => sequence('retry-ceiling', [{ error: 500 }, { error: 500 }], 'quarantined'),
];
for (const mode of ['first', 'tool', 'retry']) {
  const at = mode === 'first' ? 1 : 2;
  work.push(() => check(mode));
  for (const field of ['model', 'effort']) {
    for (const layer of ['change', 'wire'])
      work.push(() => check(mode, { at, [layer]: field }, at === 1 ? 'failed' : 'quarantined', at - 1));
  }
}
work.push(
  () => check('retry', { at: 2, reload: true }, 'quarantined', 1),
  () => check('retry', {}, 'failed', 1, { retries: 0, label: 'no-auto' }),
  () => check('tool', {}, 'quarantined', 1, { limit: 1, label: 'request-limit' }),
  () =>
    check('first', {}, 'quarantined', 1, {
      step: { replyModel: 'deepseek-v4-pro' },
      label: 'reported-drift',
    }),
  () => check('first', {}, 'unknown', 1, { step: { drop: true }, retries: 1, label: 'disconnected' }),
  () => check('tool', { at: 2, detach: true }, 'quarantined', 1),
  () => check('first', { at: 1, detach: true }, 'failed', 0),
  () => check('retry', { at: 2, detach: true }, 'quarantined', 1),
  () => check('retry', { at: 2, providerChange: true }, 'quarantined', 1),
  ...['off', 'high', 'max'].map(
    (level) => () => check('first', {}, 'completed', 1, { level, label: level }),
  ),
);
async function run() {
  const errors = [];
  while (work.length) {
    try {
      await work.shift()();
    } catch (e) {
      errors.push(e);
      console.error(e.message);
    }
  }
  if (errors.length) throw errors[0];
}
if (process.argv.includes('--recovery')) work.length = 0;
const results = await Promise.allSettled([run(), run(), run()]);
for (const r of results) if (r.status === 'rejected') console.error(r.reason);
if (results.some((r) => r.status === 'rejected')) throw Error('DSH lab failed');
function save() {
  mkdirSync('.p713/dsh', { recursive: true });
  writeFileSync(
    '.p713/dsh/integration.json',
    JSON.stringify(
      {
        version: profile.version,
        provider,
        models: profile.models,
        upstream: '127.0.0.1',
        cases: cases.sort((a, b) => a.name.localeCompare(b.name)),
      },
      null,
      2,
    ) + '\n',
  );
}

async function crash(phase) {
  await isolated('p4-crash', async (ctx) =>
    lab(
      'messages',
      async ({ rec }) => ({ replyModel: rec.model }),
      async (url, requests) => {
        const config = flags(ctx, url),
          e = new DSHEngine(config, profile);
        const {
          id,
          permits: [p],
        } = approve(e, plan([task()]));
        e.close();
        const child = spawn(
          process.execPath,
          [
            fileURLToPath(new URL('./p4-crash.mjs', import.meta.url)),
            JSON.stringify({ config, phase, profile, id, p }),
          ],
          {
            env: ctx.env,
            cwd: ctx.cwd,
            windowsHide: true,
            stdio: ['ignore', 'ignore', 'pipe'],
            timeout: 30000,
          },
        );
        let err = '';
        child.stderr.on('data', (d) => (err += d));
        assert.equal(await new Promise((r) => child.once('exit', r)), 77, err.slice(-600));
        const again = new DSHEngine({ ...config, now: () => Date.now() + 90000 }, profile);
        try {
          const run = again.view(id).runs[0];
          const before = requests.length;
          assert.equal(before, ['claim', 'boundary'].includes(phase) ? 0 : 1);
          if (phase === 'claim') {
            assert.equal(again.resume(id, 1, run.id).id, run.id);
            await again.idle();
            assert.equal(requests.length, 1);
          } else {
            assert.throws(() => again.resume(id, 1, run.id), { code: 'LEASE' });
          }
          const expected = ['claim', 'receipt'].includes(phase) ? 'completed' : 'unknown';
          for (let i = 0; i < 2; i++) assert.equal(again.reconcile(id, 1, run.id).state, expected);
          assert.equal(again.start(id, 1, p).id, run.id);
          await again.idle();
          assert.equal(requests.length, phase === 'claim' ? 1 : before);
          if (expected === 'unknown') {
            assert.throws(() => again.review(actor, id, 1, ['A']));
            again.abandon(id, 1, run.id, true);
            const q = again.review(actor, id, 1, ['A']);
            assert.throws(() => again.confirm(actor, q.key, q.seal, false, true));
          }
          record('crash/' + phase, { before, after: requests.length, state: expected });
        } finally {
          await again.shutdown();
        }
      },
    ),
  );
}
async function concurrent() {
  await isolated('p4-parallel', async (ctx) =>
    lab(
      'messages',
      async ({ headers, rec }) => {
        rec.child = headers['x-deepseek-harness-session-id'];
        await delay(100);
        return { replyModel: rec.model };
      },
      async (url, requests) => {
        const e = new DSHEngine(flags(ctx, url), profile);
        try {
          const { id, permits } = approve(e, plan([task(), task('B', false, 'high')]));
          const runs = permits.map((p) => e.start(id, 1, p));
          await e.idle();
          assert.equal(requests.length, 2);
          assert.equal(new Set(requests.map((x) => x.child)).size, 2);
          for (const r of runs) {
            const run = e.run(r.id);
            assert.equal(run.state, 'completed');
            const rec = requests.find((x) => x.child === run.dsh.threadId);
            assert.equal(rec.effort, run.task === 'A' ? 'low' : 'high');
          }
          record('concurrent', {
            received: requests.map((x) => [x.model, x.effort]),
            distinctChildren: true,
          });
        } finally {
          await e.shutdown();
        }
      },
    ),
  );
}
async function interrupt() {
  await isolated('p4-stop', async (ctx) =>
    lab(
      'messages',
      async () => ({ hold: true }),
      async (url, requests) => {
        const e = new DSHEngine(flags(ctx, url), profile);
        try {
          const {
            id,
            permits: [p],
          } = approve(e, plan([task()]));
          const run = e.start(id, 1, p);
          for (let i = 0; i < 300 && !requests.length; i++) await delay(50);
          assert.equal(requests.length, 1);
          e.revoke(id, 1, p);
          await e.idle();
          const r = e.reconcile(id, 1, run.id);
          assert.ok(['cancelled', 'stopping'].includes(r.state), r.state);
          assert.equal(e.start(id, 1, p).id, run.id);
          assert.equal(requests.length, 1);
          record('interrupt', { state: r.state, received: 1 });
        } finally {
          await e.shutdown();
        }
      },
    ),
  );
}
await Promise.all([crash('claim'), crash('boundary'), crash('response')]);
await Promise.all([crash('receipt'), concurrent(), interrupt()]);
save();
