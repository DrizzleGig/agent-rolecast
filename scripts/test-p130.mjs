import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { isolated } from '../p0/process.mjs';
import { pathToFileURL } from 'node:url';
import { exerciseConsole } from './test-p120.mjs';
const base = process.argv.includes('--installed')
  ? '../.p230/package-smoke/node_modules/agent-rolecast/'
  : '../';
const { startPanel } = await import(base + 'review/server.mjs');
export async function exercisePilot(options) {
  const { live, host, page, report, verifyRun } = options;
  const screenshot = async (name) => {
    const outside = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(outside <= 1, 'overflow ' + outside);
    await page.screenshot({ path: '.p160/' + host + (live ? '-live-' : '-pilot-') + name + '.png' });
  };
  if (!live) {
    await page.fill('#role-title', '面向学生，先写文案再核查事实和定稿');
    await page.locator('[data-suggest="team/copy"][aria-pressed=true]').waitFor();
    await screenshot('recommend');
    await page.click('[data-role=writer]');
    assert.match(await page.innerText('#match'), /已指定/);
    await page.click('#auto-role');
  }
  await exerciseConsole({
    ...options,
    afterApproval: async ({ get, response, click, assess, close, used }) => {
      if (!live) {
        report.stage = 'schedule adjustment';
        await click('tune');
        const change = await response('preview', () => click('tunePreview'));
        assert.equal(change.doc.parallel, 1);
        await click('close');
        await close();
        assert.equal((await get()).revision, 1);
        // Drop transport on unload, even if the server did not receive revocation.
        report.stage = 'interrupt';
        const hold = '**/api/advanceAuto',
          stop = '**/api/stopAuto';
        const ignore = (route) => route.abort();
        await page.route(hold, ignore);
        await page.route(stop, ignore);
        await response('prepareAuto', () => click('prepareAuto'));
        await page.check('#ack-auto');
        await page.fill('#auto-limit', '1');
        assert.equal(await page.isChecked('#ack-auto'), false);
        await page.check('#ack-auto');
        await response('grantAuto', () => click('grantAuto'));
        await close();
        await page.reload();
        await page.locator('[data-do=stopAuto]').waitFor();
        await page.unroute(hold, ignore);
        await page.unroute(stop, ignore);
        await page.waitForTimeout(1550);
        assert.equal((await get()).runs.length, 0);
        await response('stopAuto', () => click('stopAuto'));
        await page.locator('[data-do=prepareAuto]').waitFor();
        assert.equal((await get()).automation, null);
      }
      report.stage = 'preview';
      const p = await response('prepareAuto', () => click('prepareAuto'));
      assert.equal(p.rows.length, 3);
      assert.equal(p.rows.filter((r) => r.blocked).length, 0);
      assert.ok(p.rows[2].manual);
      assert.equal(await page.locator('[data-do=grantAuto]').isDisabled(), true);
      assert.equal((await get()).runs.length, 0);
      if (live) {
        assert.equal(await page.locator('[data-auto-check]').count(), 2);
        for (const box of await page.locator('[data-auto-check]').all()) await box.check();
        await page.check('#ack-auto-checks');
        await page.check('#ack-auto-live');
      }
      await page.check('#ack-auto');
      await page.locator('#sheet .content').evaluate((n) => (n.scrollTop = 0));
      await screenshot('authorization');
      const g = await response('grantAuto', () => click('grantAuto'));
      assert.equal(g.limit, 3);
      assert.equal(g.checks.length, live ? 2 : 0);
      await close();
      report.stage = 'automatic';
      const wait = async (predicate) => {
        const end = Date.now() + 185000;
        while (Date.now() < end) {
          const state = await get();
          if (predicate(state)) return state;
          if (
            !state.automation ||
            state.rows.some((r) => ['failed', 'unknown', 'quarantined'].includes(r.state))
          )
            throw Error('auto stopped ' + state.rows.map((r) => r.state).join(','));
          await page.waitForTimeout(500);
        }
        throw Error('timeout');
      };
      await wait((s) => s.runs.length >= 1);
      await screenshot('running');
      if (!live) {
        await wait((s) => s.rows.slice(0, 2).every((r) => r.state === 'completed'));
        await assess(0);
        assert.equal((await get()).runs.length, 2);
        await assess(1);
      }
      const state = await wait((s) => s.rows[2].state === 'completed' && !s.automation);
      assert.equal(state.runs.length, 3);
      assert.deepEqual(
        state.rows.map((r) => r.state),
        ['accepted', 'accepted', 'completed'],
      );
      assert.equal(state.rows.filter((r) => r.run.autoAccepted).length, live ? 2 : 0);
      assert.deepEqual(
        state.rows[2].run.inputs.map((x) => x.from),
        ['T1', 'T2'],
      );
      assert.equal(state.journal.filter((x) => x.action === 'auto-start').length, 3);
      if (live) {
        const [a, b] = state.rows.map((r) => r.run);
        report.overlapMs = Math.min(a.lastEvidenceAt, b.lastEvidenceAt) - Math.max(a.sentAt, b.sentAt);
        for (const r of state.rows) await verifyRun(r, 1);
        assert.ok(report.overlapMs > 0);
      }
      await page.locator('[data-do=prepareAuto]').waitFor({ state: 'hidden' });
      await assess(2);
      if (options.buildPlan) {
        const final = await get();
        assert.ok(final.rows.every((r) => r.state === 'accepted'));
        assert.equal(final.automation, null);
        assert.equal(final.runs.length, 3);
        await screenshot('planning-complete');
        await page.reload();
        await page.locator('.rc-pilot').waitFor();
        assert.equal((await get()).runs.length, 3);
        report.stage = 'done';
        return;
      }
      report.stage = 'statistics';
      const summary = await response('outcomes', () => click('outcomes'));
      const group = summary.groups.find((x) => x.ref === used);
      assert.ok(group, 'missing selected team');
      assert.equal(group.firstPass, 3);
      assert.equal(group.finished, 1);
      assert.equal(group.automatic, live ? 2 : 0);
      assert.equal(group.live, !!live);
      assert.equal(group.host, host);
      report.group = group;
      await page.locator('.rc-metrics').waitFor();
      await screenshot('statistics');
      await click('close');
      await close();
      await page.reload();
      await page.locator('.rc-pilot').waitFor();
      await page.waitForTimeout(1500);
      assert.equal((await get()).runs.length, 3);
      if (options.learning)
        await options.learning({
          page,
          get,
          click,
          response,
          close,
          used,
          screenshot,
          host,
          report,
          live,
        });
      report.stage = 'done';
    },
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await runPanelTests();
export async function runPanelTests(learning) {
  mkdirSync('.p160', { recursive: true });
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    for (const host of ['codex', 'dsh'])
      await isolated('p130-' + host, async (ctx) => {
        const server = await startPanel({ home: join(ctx.home, 'ledger'), project: ctx.cwd });
        const page = await browser.newPage({
          viewport: { width: host === 'codex' ? 1380 : 390, height: 940 },
        });
        page.setDefaultTimeout(30000);
        const errors = [],
          report = {};
        page.on('pageerror', (e) => errors.push(e.message));
        try {
          await page.route('**/*', (r) =>
            new URL(r.request().url()).origin === server.origin ? r.continue() : r.abort(),
          );
          await page.goto(server.url);
          await page.selectOption('#host', host);
          await exercisePilot({ page, host, server, report, learning });
          assert.deepEqual(errors, []);
          console.log('PASS Edge', host, report.stage, report.group.firstPass);
        } catch (e) {
          await page.screenshot({ path: '.p160/' + host + '-pilot-failure.png' });
          console.log('FAIL', report.stage, errors, e.message.slice(0, 280));
          throw e;
        } finally {
          await page.close();
          await server.close();
        }
      });
  } finally {
    await browser.close();
  }
}
