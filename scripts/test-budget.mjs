// Real workers, isolated profiles and loopback only. No account or external requests.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { isolated } from '../p0/process.mjs';
import { lab } from '../p0/wire.mjs';
import { exe, configure, approved } from '../p0/codex.mjs';
import { createCodexEngine } from '../codex/engine.mjs';
import { DSHEngine, discover } from '../dsh/engine.mjs';
import { token } from '../review/contract.mjs';

const actor = token(),
  model = 'deepseek-flash',
  cases = [];
const flags = (ctx, url) => ({
  home: join(ctx.home, 'ledger'),
  project: ctx.cwd,
  models: [model],
  provider: 'deepseek-official',
  fixture: { url },
});
const profile = await isolated('p5-list', async (ctx) =>
  lab(
    'messages',
    () => assert.fail(),
    (url) => discover(flags(ctx, url)),
  ),
);
const task = (id, tool = false, m = model) => ({
  id,
  title: '核对文档',
  kind: 'document',
  policy: { routes: { [m === model ? 'dsh' : 'codex']: { model: m, effort: 'low' } } },
  ...(tool ? { writes: [id + '.md'], tools: ['write'] } : {}),
});
const tool = (id) => ({ tool: 'stage_file', args: { path: id + '.md', content: 'OK' } });
const approve = (e, id, tasks) => {
  const q = e.review(actor, id, 1, tasks);
  return e.confirm(actor, q.key, q.seal, false, true).permits.map((p) => p.id);
};
const priced = {
  unit: 'credits',
  rates: { [model]: { input: 2, output: 8 } },
  tasks: { X: { estimate: { input: 50, output: 20 } } },
};
const record = (test, requests, v, r) => {
  const { totals, used } = v.budgetSummary;
  cases.push({
    test,
    host: v.host.host,
    version: v.host.version,
    received: requests.length,
    status: requests.map((x) => x.status),
    state: r?.state,
    starts: used.starts,
    requests: totals.requests,
    measured: totals.measured,
    tokens: totals.tokens,
    cost: totals.groups[0]?.known,
    missing: totals.steps - totals.measured,
    interruptRequested: r?.codex?.interruptRequested,
  });
  console.log('PASS', test, JSON.stringify(cases.at(-1)));
};
async function run(name, mode, budget, count) {
  await isolated('p5-dsh', (ctx) =>
    lab(
      'messages',
      ({ n, rec }) =>
        n !== 1
          ? { text: 'OK', replyModel: rec.model }
          : mode === 'tool'
            ? tool('X')
            : mode === 'retry'
              ? { error: 500 }
              : { text: 'OK', replyModel: rec.model },
      async (url, requests) => {
        const e = new DSHEngine(flags(ctx, url), profile);
        try {
          const id = e.create({
            host: 'dsh',
            draft: { goal: '测试开销', tasks: [task('X', mode === 'tool')] },
            budget,
            requestLimit: 3,
            retryLimit: mode === 'retry' ? 1 : 0,
          });
          const [permit] = approve(e, id, ['X']);
          let r;
          if (!count) assert.throws(() => e.start(id, 1, permit), { code: 'BUDGET' });
          else {
            const started = e.start(id, 1, permit);
            await e.idle();
            r = e.run(started.id);
            assert.equal(e.start(id, 1, permit).id, r.id);
            assert.equal(e.reconcile(id, 1, r.id).state, r.state);
          }
          const v = e.view(id);
          record(name, requests, v, r);
          assert.equal(requests.length, count, name + ' ' + r?.reason);
          assert.equal(v.budgetSummary.totals.requests, count);
          if (count === 1 && mode !== 'first') {
            assert.equal(r.state, 'quarantined');
            assert.equal(r.dsh.attempts[1].sent, false);
            assert.ok(r.dsh.attempts[1].blocked);
          } else if (count) assert.equal(r.state, 'completed', r.reason);
          if (mode === 'tool' && budget.rates)
            assert.equal(v.usage[0].cost, count * 0.00028, JSON.stringify(r.dsh.attempts[0].usage));
          if (mode === 'retry') assert.equal(v.usage[0].cost, null);
        } finally {
          await e.shutdown();
        }
      },
    ),
  );
}
await run(
  'DSH missing price, pause before first',
  'first',
  { unit: 'credits', action: 'pause', costLine: 2 },
  0,
);
await run('DSH shared cap on tool continuation', 'tool', { requestLimit: 1 }, 1);
await run('DSH shared cap on retry', 'retry', { requestLimit: 1 }, 1);
await run(
  'DSH missing 500 usage, pause before retry',
  'retry',
  { ...priced, action: 'pause', costLine: 1 },
  1,
);
await run('DSH tokens, pause on actual usage', 'tool', { ...priced, action: 'pause', tokenLine: 100 }, 1);
await run('DSH credits, reserve next step', 'tool', { ...priced, action: 'pause', costLine: 0.0005 }, 1);
await run(
  'DSH warning only, both requests priced',
  'tool',
  { ...priced, action: 'warn', tokenLine: 100 },
  2,
);
await run('DSH failed attempt and success, partial coverage', 'retry', { ...priced, requestLimit: 2 }, 2);

await isolated('p5-pair', (ctx) =>
  lab(
    'messages',
    ({ body }) => tool(JSON.stringify(body).includes('Y.md') ? 'Y' : 'X'),
    async (url, requests) => {
      const a = new DSHEngine(flags(ctx, url), profile),
        b = new DSHEngine(flags(ctx, url), profile);
      try {
        const id = a.create({
          host: 'dsh',
          draft: { goal: '测试并发开销', maxParallel: 2, tasks: [task('X', true), task('Y', true)] },
          requestLimit: 3,
          budget: { requestLimit: 2 },
        });
        const [x, y] = approve(a, id, ['X', 'Y']);
        const first = a.start(id, 1, x),
          second = b.start(id, 1, y);
        await Promise.all([a.idle(), b.idle()]);
        const v = a.view(id);
        record('DSH two workers share two requests', requests, v);
        assert.equal(requests.length, 2);
        assert.equal(v.budgetSummary.remaining.requests, 0);
        for (const r of [first, second]) {
          const run = a.run(r.id);
          assert.equal(run.dsh.allowed, 1);
          assert.match(run.reason, /剩余请求/);
        }
      } finally {
        await Promise.all([a.shutdown(), b.shutdown()]);
      }
    },
  ),
);

for (const pause of [false, true]) {
  await isolated('p5-codex', (ctx) =>
    lab(
      'responses',
      ({ n }) => (!pause && n === 1 ? { error: 500 } : { text: 'OK' }),
      async (url, requests) => {
        await configure(ctx, url, { hooks: false, retries: 1 });
        const e = await createCodexEngine({
          home: join(ctx.home, 'ledger'),
          project: ctx.cwd,
          fixture: ctx,
          executable: exe,
        });
        try {
          const draft = {
            goal: '测试工作轮预算',
            tasks: [task('X', false, approved.model), task('Y', false, approved.model)],
          };
          const blocked = e.create({
            host: 'codex',
            draft: { ...draft, goal: '逐请求上限' },
            budget: { requestLimit: 1 },
          });
          assert.throws(() => approve(e, blocked, ['X']), { code: 'BLOCKED' });
          assert.equal(requests.length, 0);
          const budget = {
            unit: 'API-CNY',
            rates: { [approved.model]: { input: 2, output: 8 } },
            startLimit: 1,
            ...(pause ? { action: 'pause', tokenLine: 100, tasks: priced.tasks } : {}),
          };
          const id = e.create({ host: 'codex', draft, budget });
          const [x] = approve(e, id, ['X']),
            [y] = approve(e, id, ['Y']);
          const r = e.start(id, 1, x);
          await e.idle();
          assert.throws(() => e.start(id, 1, y), { code: 'BUDGET' });
          const v = e.view(id),
            run = e.run(r.id);
          record(
            pause
              ? 'Codex interrupt on observed overage'
              : 'Codex one turn, internal retry, no request guarantee',
            requests,
            v,
            run,
          );
          assert.equal(requests.length, pause ? 1 : 2);
          assert.equal(v.usage[0].requests, null);
          assert.equal(v.usage[0].tokens, 110);
          assert.equal(v.usage[0].cost, 0.00028);
          if (pause) {
            assert.ok(run.codex.budgetStop);
            assert.ok(run.codex.interruptRequested);
            assert.notEqual(run.state, 'completed');
          } else assert.equal(run.state, 'completed');
        } finally {
          await e.shutdown();
        }
      },
    ),
  );
}
mkdirSync('.p713', { recursive: true });
writeFileSync(
  '.p713/budget.json',
  JSON.stringify(
    {
      scope:
        'Isolated local clients, loopback only. Synthetic usage, rates and results. No bill or service-side verification.',
      cases,
    },
    null,
    2,
  ) + '\n',
);
const frozen = JSON.parse(
  readFileSync(new URL('../docs/evidence/p6-budget.json', import.meta.url), 'utf8'),
);
// The newer DSH build has a separate identity, but each usage and dispatch field must match.
assert.ok(['0.3.0-rc.3', '0.3.0-rc.4'].includes(profile.version));
const expected = frozen.cases.map((c) => (c.host === 'dsh' ? { ...c, version: profile.version } : c));
assert.deepEqual(JSON.parse(JSON.stringify(cases)), expected);
console.log('PASS', cases.length, '个场景与 P6 预算基线一致');
