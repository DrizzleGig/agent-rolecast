import { fileURLToPath } from 'node:url';
// The only model upstream in this suite is the loopback server in p0/wire.mjs.
// Never pass the user's home, login, proxy or global plugin configuration to these children.
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { isolated, command } from '../p0/process.mjs';
import { lab } from '../p0/wire.mjs';
import { exe, configure, approved } from '../p0/codex.mjs';
import { createCodexEngine } from '../codex/engine.mjs';
import { newThread, openSession, turnParams } from '../codex/session.mjs';
import { inbox } from '../codex/inbox.mjs';
import { runTurn } from '../codex/turn.mjs';
import { connect } from '../codex/rpc.mjs';
import { buildBundle } from '../codex/plugin.mjs';
import { startPanel } from '../review/server.mjs';
import { example } from '../dist/planner/index.js';

const actor = 'test-only-human-panel'.repeat(3);
const cases = [];
const record = (test, details) => {
  cases.push({ test, ...details });
  console.log('PASS', test);
};
const flags = (ctx, executable) => ({
  home: join(ctx.home, 'ledger'),
  project: ctx.cwd,
  fixture: ctx,
  executable,
});
const single = () => ({
  goal: '本机文本测试',
  tasks: [
    {
      id: 'R1',
      title: '编写简短说明',
      kind: 'document',
      policy: { routes: { codex: { model: approved.model, effort: 'low' } } },
    },
  ],
});
function authorize(e, draft = single()) {
  const id = e.create({ host: 'codex', draft }),
    v = e.view(id);
  assert.ok(v.host.live);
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
async function exercise(executable, name, respond, callback, options = {}) {
  return isolated('p3', async (ctx) =>
    lab('responses', respond, async (url, requests) => {
      await configure(ctx, url, { hooks: false, ...options });
      const config = flags(ctx, executable);
      const e = await createCodexEngine(config);
      try {
        await callback(e, requests, ctx, config);
        record(name, {
          received: requests.length,
          routes: requests.map((r) => [r.model, r.effort, r.serviceTier]),
        });
      } finally {
        await e.shutdown();
      }
    }),
  );
}

async function workflow(executable, label) {
  const threads = [];
  await exercise(
    executable,
    label + ' T1–T5',
    async ({ n, headers, body }) => {
      threads.push(headers['thread-id']);
      assert.ok(!body.service_tier || body.service_tier === 'default');
      assert.equal(body.tools?.length ?? 0, 0);
      if (n === 2) {
        assert.match(JSON.stringify(body.input), /stage_file/);
        return {
          tool: 'stage_file',
          args: { path: 'src/recovery.ts', content: 'export const ready = true;' },
        };
      }
      if (n === 3)
        return {
          tool: 'stage_file',
          args: { path: 'test/recovery.test.ts', content: 'export const testCase = true;' },
        };
      if (n === 5) return { tool: 'stage_file', args: { path: 'README.md', content: '# Draft' } };
      return { text: '已验证的事实 ' + n };
    },
    async (e, requests, ctx) => {
      writeFileSync(join(ctx.cwd, 'package.json'), JSON.stringify({ name: 'sample', version: '1.0.0' }));
      const { id, permits } = authorize(e, example());
      const v = e.view(id);
      for (const [i, p] of permits.entries()) {
        const first = e.start(id, 1, p);
        assert.equal(e.start(id, 1, p).id, first.id);
        await e.idle();
        const run = e.run(first.id);
        assert.equal(run.state, 'completed', run.reason);
        if (i !== 4) {
          const actual = requests.filter((_, j) => threads[j] === run.codex.threadId);
          assert.ok(actual.length);
          assert.ok(
            actual.every((x) => x.model === v.rows[i].route.model && x.effort === v.rows[i].route.effort),
          );
          assert.equal(run.codex.service.effort, null);
          assert.equal(run.codex.request.effort, null);
        }
        if (i === 1) assert.equal(run.artifacts.length, 2);
        if (i === 2) assert.equal(run.artifacts[0].path, 'README.md');
        if (i === 4) {
          assert.equal(run.codex, null);
          assert.match(run.result.text, /package\.json/);
        }
        e.accept(id, 1, first.id, run.resultHash);
        assert.equal(e.reconcile(id, 1, first.id).state, 'accepted');
      }
      assert.equal(new Set(threads).size, 4);
      assert.equal(requests.length, 7);
      assert.equal(e.view(id).totals.totalTokens, 770);
      assert.equal(e.view(id).totals.modelTurns, 4);
      assert(!existsSync(join(ctx.cwd, 'README.md')));
    },
  );
}
async function faultTests(executable, label) {
  await exercise(
    executable,
    label + ' reject changed model/effort before send',
    () => ({}),
    async (e, requests, ctx, config) => {
      const session = await openSession(config);
      try {
        const thread = await newThread(session, approved);
        for (const changed of [{ model: 'gpt-6.3-astra' }, { effort: 'max' }]) {
          await assert.rejects(
            runTurn({
              session,
              thread,
              route: approved,
              text: 'no',
              params: { ...turnParams(thread.threadId, approved, 'no'), ...changed },
              beforeSend: () => assert.fail('not authorized'),
            }),
            { code: 'TURN_MISMATCH' },
          );
        }
        assert.equal(requests.length, 0);
      } finally {
        await session.close();
      }
    },
  );
  await exercise(
    executable,
    label + ' header reroute',
    () => ({ replyModel: 'gpt-6.3-astra', headers: { 'openai-model': 'gpt-6.3-astra' } }),
    async (e, requests) => {
      const { id, permits } = authorize(e);
      const r = e.start(id, 1, permits[0]);
      await e.idle();
      const v = e.run(r.id);
      assert.equal(requests.length, 1);
      assert.equal(v.codex.reroutes[0]?.to, 'gpt-6.3-astra');
      assert.equal(v.codex.interruptRequested, true);
      assert.equal(v.state, 'quarantined');
      assert.equal(e.reconcile(id, 1, v.id).state, 'quarantined');
      assert.throws(() => e.accept(id, 1, v.id, v.resultHash), { code: 'NOT_READY' });
    },
  );
  const sent = Promise.withResolvers();
  await exercise(
    executable,
    label + ' cancel in flight',
    () => {
      sent.resolve();
      return { hold: true };
    },
    async (e, requests) => {
      const { id, permits } = authorize(e);
      const r = e.start(id, 1, permits[0]);
      await Promise.race([sent.promise, e.idle()]);
      assert.equal(requests.length, 1);
      e.revoke(id, 1, permits[0]);
      assert.equal(e.run(r.id).state, 'stopping');
      await e.idle();
      assert.equal(e.run(r.id).state, 'cancelled');
      assert.equal(e.run(r.id).terminal, 'interrupted');
      assert.equal(e.start(id, 1, permits[0]).id, r.id);
      assert.equal(requests.length, 1);
    },
  );
}

async function native(executable, label) {
  await isolated('p3', async (ctx) => {
    const info = buildBundle({ project: ctx.cwd, home: ctx.home, out: join(ctx.home, 'market') });

    for (const trust of [true, false]) {
      let denied = false,
        childRequests = 0;
      const report = await lab(
        'responses',
        async ({ n, body, headers }) => {
          if (n === 1)
            return {
              tool: 'spawn_agent',
              args: {
                task_name: 'rolecast_check',
                message: 'test',
                fork_turns: 'none',
                model: approved.model,
                reasoning_effort: 'low',
              },
              ns: 'collaboration',
            };
          if (headers['x-codex-parent-thread-id']) childRequests++;
          else if (!trust)
            for (let i = 0; i < 30 && !childRequests; i++) await new Promise((r) => setTimeout(r, 100));
          if (JSON.stringify(body.input).includes('ROLECAST_DENY')) denied = true;
          return { text: 'OK' };
        },
        async (url, received) => {
          await configure(ctx, url, { hooks: false });
          for (const args of [
            ['plugin', 'marketplace', 'add', info.path],
            ['plugin', 'add', info.selector],
          ]) {
            const result = await command(executable, args, ctx);
            assert.equal(result.code, 0, result.stderr.slice(-220));
          }
          const rpc = connect({ fixture: ctx, executable });
          try {
            await rpc.initialize();
            const s = await rpc.request('skills/list', { cwds: [ctx.cwd] });
            assert.ok(s.data.some((x) => x.skills.some((a) => a.name.endsWith('agent-rolecast'))));
            const m = await rpc.request('mcpServerStatus/list', { limit: 50 });
            assert.deepEqual(Object.keys(m.data.find((x) => x.name === 'rolecast').tools).sort(), [
              'rolecast_prepare',
              'rolecast_status',
            ]);
            const h = await rpc.request('hooks/list', { cwds: [ctx.cwd] });
            assert.equal(h.data[0].hooks[0].trustStatus, 'untrusted');
          } finally {
            await rpc.close();
          }
          // Test-only trust override. This CODEX_HOME was just created and contains only our generated plugin.
          const r = await command(
            executable,
            [
              'exec',
              '--skip-git-repo-check',
              '--sandbox',
              'read-only',
              '--ephemeral',
              '--json',
              ...(trust ? ['--dangerously-bypass-hook-trust'] : []),
              'Test only',
            ],
            ctx,
          );
          assert.equal(r.code, 0);
          const nativeSpawn = r.stdout
            .split('\n')
            .filter((s) => s.startsWith('{'))
            .map((s) => JSON.parse(s))
            .some((x) => x.item?.tool === 'spawn_agent' && x.item.receiver_thread_ids?.length);
          assert.equal(nativeSpawn, !trust);
        },
      );
      assert.equal(denied, trust);
      assert.equal(childRequests, trust ? 0 : 1);
      record(label + ' native hook ' + (trust ? 'isolated trust override' : 'untrusted control'), {
        denied,
        received: report.received.length,
        childRequests,
        skill: true,
        mcp: true,
      });
    }
  });
}
async function crashes() {
  for (const phase of ['claim', 'boundary', 'sent', 'received']) {
    await exercise(
      exe,
      'hard exit ' + phase,
      () => ({ text: 'OK' }),
      async (e, requests, ctx, config) => {
        const { id, permits } = authorize(e);
        const child = await command(
          process.execPath,
          [fileURLToPath(new URL('./p3-crash.mjs', import.meta.url)), id, permits[0], phase],
          ctx,
        );
        assert.equal(child.code, 77, child.stderr.slice(-220));
        const restart = await createCodexEngine({ ...config, now: () => Date.now() + 60000 });
        try {
          const r = restart.view(id).runs[0];
          if (phase === 'claim') {
            assert.equal(requests.length, 0);
            restart.resume(id, 1, r.id);
            await restart.idle();
            assert.equal(restart.run(r.id).state, 'completed');
          } else {
            for (let i = 0; i < 3; i++)
              assert.equal(
                restart.reconcile(id, 1, r.id).state,
                phase === 'received' ? 'completed' : 'unknown',
              );
            assert.throws(() => restart.resume(id, 1, r.id), { code: 'LEASE' });
          }
          assert.equal(restart.start(id, 1, permits[0]).id, r.id);
          assert.equal(restart.view(id).totals.runs, 1);
          assert.equal(requests.length, phase === 'boundary' ? 0 : 1);
        } finally {
          await restart.shutdown();
        }
      },
    );
  }
}
async function browserTest() {
  await isolated('p3', (ctx) =>
    lab(
      'responses',
      async () => ({ text: 'OK' }),
      async (url, requests) => {
        await configure(ctx, url, { hooks: false });
        const opts = flags(ctx, exe);
        const draft = single();
        const proposal = inbox(opts).prepare(draft);
        const panel = await startPanel({ ...opts, codex: true });
        let browser;
        try {
          browser = await chromium.launch(
            process.env.BROWSER_BIN
              ? { headless: true, executablePath: process.env.BROWSER_BIN }
              : { channel: 'msedge', headless: true },
          );
          const page = await browser.newPage({ viewport: { width: 1360, height: 980 } });
          const external = [],
            errors = [];
          page.on('request', (r) => {
            if (new URL(r.url()).origin !== panel.origin) external.push(r.url());
          });
          page.on('pageerror', (e) => errors.push(e.message));
          page.setDefaultTimeout(8500);
          const click = (a) =>
            page
              .locator('[data-do="' + a + '"]')
              .first()
              .click();
          await page.goto(panel.url);
          await click('inbox');
          await click('proposal');
          await click('create');
          await click('all');
          await click('review');
          await click('confirm');
          await page.locator('#error').waitFor();
          assert.equal(requests.length, 0);
          await page.locator('#ack-live').check();
          await click('confirm');
          await click('start');
          await click('accept');
          const content = await page.locator('#sheet').innerText();
          assert.match(content, /实际出站/);
          assert.match(content, /未知/);
          assert.match(content, /110/);
          assert.ok(
            await page
              .locator('.proof')
              .evaluate((n) => n.clientHeight >= n.scrollHeight - 2 && n.clientHeight > 130),
          );
          await page.screenshot({ path: '.p110/codex/worker.png' });
          await page.setViewportSize({ width: 390, height: 844 });
          assert.ok(await page.locator('#sheet').evaluate((n) => n.scrollWidth <= n.clientWidth + 1));
          await click('doAccept');
          await page.getByText('已验收', { exact: true }).waitFor();
          assert.equal(inbox(opts).status(proposal.id).rows[0].state, 'accepted');
          assert.equal(requests.length, 1);
          assert.deepEqual(external, []);
          assert.deepEqual(errors, []);
          record('Browser, inbox, consent, thread evidence, acceptance', { received: 1, external: 0 });
        } finally {
          await browser?.close();
          await panel.close();
        }
      },
    ),
  );
}
function desktopPath() {
  if (process.env.ROLECAST_DESKTOP_BIN) return process.env.ROLECAST_DESKTOP_BIN;
  if (process.platform !== 'win32') return null;
  try {
    const dir = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '(Get-AppxPackage -Name OpenAI.Codex).InstallLocation',
      ],
      { windowsHide: true, encoding: 'utf8' },
    ).trim();
    const path = join(dir, 'app', 'resources', 'codex.exe');
    if (dir && existsSync(path)) return path;
  } catch {}
  return null;
}
mkdirSync('.p110/codex', { recursive: true });
const desktop = desktopPath();
const binaries = [[exe, 'CLI'], ...(desktop ? [[desktop, 'Desktop bundled backend']] : [])];
const tested = [];
for (const [executable, label] of binaries) {
  const version = execFileSync(executable, ['--version'], { windowsHide: true, encoding: 'utf8' }).trim();
  tested.push({ label, version });
  await workflow(executable, label);
  await faultTests(executable, label);
  await native(executable, label);
}
await exercise(
  exe,
  'host retry, one lease, two requests',
  ({ n }) => (n === 1 ? { error: 500 } : { text: 'OK' }),
  async (e, requests) => {
    const { id, permits } = authorize(e);
    const first = e.start(id, 1, permits[0]);
    await e.idle();
    assert.equal(e.run(first.id).state, 'completed');
    assert.equal(requests.length, 2);
    assert.equal(e.view(id).totals.modelTurns, 1);
    assert.equal(e.view(id).totals.requests, null);
  },
  { retries: 1 },
);
await exercise(
  exe,
  'two panel instances share the same live permit',
  () => ({ text: 'OK' }),
  async (e, requests, ctx, config) => {
    const second = await createCodexEngine(config);
    try {
      const { id, permits } = authorize(e);
      const first = e.start(id, 1, permits[0]);
      assert.equal(second.start(id, 1, permits[0]).id, first.id);
      await e.idle();
      assert.equal(second.create({ host: 'codex', draft: single() }), id);
      assert.equal(second.view(id).runs.length, 1);
      assert.equal(second.view(id).runs[0].state, 'completed');
      assert.equal(requests.length, 1);
    } finally {
      await second.shutdown();
    }
  },
);
await crashes();
await browserTest();
const report = {
  verifiedAt: new Date().toISOString(),
  tested,
  desktopGUI: false,
  mode: 'installed binaries, temporary home and loopback HTTP only',
  cases,
};
writeFileSync('.p110/codex/integration.json', JSON.stringify(report, null, 2) + '\n');
console.log('PASS', cases.length, 'Codex integration checks. No live account traffic.');
