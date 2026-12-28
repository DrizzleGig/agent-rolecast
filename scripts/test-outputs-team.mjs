import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { isolated } from '../p0/process.mjs';
import { accept, authorize } from '../test/review-helpers.mjs';
const base = process.argv.includes('--installed')
  ? '../.p230/package-smoke/node_modules/agent-rolecast/'
  : '../';
const { Engine } = await import(base + 'review/engine.mjs');
const { startPanel } = await import(base + 'review/server.mjs');
const { example } = await import(base + 'dist/planner/index.js');
const out = join(import.meta.dirname, '..', '.p230');
mkdirSync(out, { recursive: true });
await isolated('outputs-team', async (ctx) => {
  const options = {
    home: join(ctx.home, 'ledger'),
    project: ctx.cwd,
    capabilityOptions: {
      fixture: ctx,
      userHome: ctx.home,
      dshHome: ctx.env.DSH_HOME,
      agentsHome: join(ctx.home, 'agents'),
    },
  };
  const e = new Engine(options);
  try {
    const id = e.create({ host: 'codex', draft: example() });
    for (const p of authorize(e, id, ['T1', 'T2', 'T3', 'T4'])) accept(e, id, p);
  } finally {
    e.close();
  }
  const panel = await startPanel(options);
  let browser;
  try {
    browser = await chromium.launch({ headless: true, channel: 'msedge' });
    const page = await browser.newPage({ viewport: { width: 1390, height: 1000 } });
    const issues = [];
    page.on('pageerror', (e) => issues.push(e.message));
    await page.route('**/*', (route) =>
      new URL(route.request().url()).origin === panel.origin ? route.continue() : route.abort(),
    );
    await page.goto(panel.url);
    const btn = (k) => page.locator('[data-oc="' + k + '"]');
    await page.locator('[data-do=outputs]:visible').first().click();
    await page.waitForSelector('.oc-document');
    assert.equal(await btn('open').count(), 4);
    for (const task of ['T1', 'T3', 'T4']) {
      await btn('open').filter({ hasText: task }).first().click();
      await page.waitForFunction(
        (s) => document.querySelector('.oc-pane .oc-line small')?.textContent.startsWith(s),
        task,
      );
      await btn('pick').click();
    }
    await btn('bundle').click();
    await page.waitForSelector('#oc-export-ack');
    await page.check('#oc-export-ack');
    await btn('up').last().click();
    await page.waitForFunction(() =>
      document.querySelectorAll('.oc-parts small')[1]?.textContent.startsWith('T4'),
    );
    assert(!(await page.isChecked('#oc-export-ack')));
    await page.selectOption('#oc-format', 'txt');
    await page.locator('#sheet .content').evaluate((n) => (n.scrollTop = 0));
    await page.screenshot({ path: join(out, 'team-summary.png') });
    assert(
      await page.evaluate(() =>
        [...document.querySelectorAll('.oc,.oc-grid,.oc-pane,.oc-parts,.oc-line')].every(
          (n) => n.scrollWidth <= n.clientWidth + 1,
        ),
      ),
    );
    for (const format of ['json', 'md']) {
      await page.selectOption('#oc-format', format);
      await page.check('#oc-export-ack');
      const [download] = await Promise.all([page.waitForEvent('download'), btn('download').click()]);
      const file = join(out, 'team.' + format);
      await download.saveAs(file);
      const raw = readFileSync(file, 'utf8');
      assert.equal(raw, await page.locator('.oc-document').textContent());
      assert((await page.locator('#oc-filename').textContent()).includes(download.suggestedFilename()));
      assert(!/T2|prompt|brief|signature|events|approval|session|project|ledger/i.test(raw));
      if (format === 'json') {
        const { items } = JSON.parse(raw);
        assert.deepEqual(
          items.map((v) => v.task),
          ['T1', 'T4', 'T3'],
        );
        assert.equal(new Set(items.map((v) => v.actor)).size, 3);
        assert(items.every((v) => v.version === 1 && v.status === 'accepted'));
        console.log('PASS', items.map((v) => v.task + ' ' + v.actor).join(', '));
      } else assert.deepEqual(raw.match(/## T\d/g), ['## T1', '## T4', '## T3']);
    }
    await btn('drop').first().click();
    await page.waitForFunction(() => document.querySelectorAll('.oc-parts small').length === 2);
    assert(!(await page.isChecked('#oc-export-ack')));
    assert.deepEqual(issues, []);
    console.log('PASS Edge team summary, Markdown & JSON, reorder, omit, remove.');
  } finally {
    await browser?.close();
    await panel.close();
  }
});
