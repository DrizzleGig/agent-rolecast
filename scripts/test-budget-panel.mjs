import { chromium } from 'playwright-core';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { startPanel } from '../review/server.mjs';
import { isolated } from '../p0/process.mjs';
import { lab } from '../p0/wire.mjs';

await isolated('budget-ui', (ctx) =>
  lab(
    'messages',
    ({ rec }) => ({ replyModel: rec.model, text: 'private-result' }),
    async (url, requests) => {
      const panel = await startPanel({
        home: join(ctx.home, 'db'),
        project: ctx.cwd,
        dsh: true,
        fixture: { url },
        provider: 'deepseek-official',
        models: ['deepseek-flash'],
      });
      let browser;
      try {
        browser = await chromium.launch(
          process.env.BROWSER_BIN
            ? { headless: true, executablePath: process.env.BROWSER_BIN }
            : { headless: true, channel: 'chrome' },
        );
        const p = await browser.newPage({
          viewport: { width: 1360, height: 940 },
          acceptDownloads: true,
        });
        const errors = [],
          outside = [];
        p.on('pageerror', (e) => errors.push(e.message));
        p.on('request', (r) => {
          if (new URL(r.url()).origin !== panel.origin) outside.push(new URL(r.url()).origin);
        });
        p.setDefaultTimeout(8500);
        const action = (name, id) =>
          p.locator('[data-do="' + name + '"]' + (id ? '[data-id="' + id + '"]' : '')).first();
        const click = (...args) => action(...args).click();
        const within = async (selector) =>
          assert.ok(
            await p.locator(selector).evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
            selector + ' has horizontal overflow',
          );
        await p.goto(panel.url);
        await click('import');
        const draft = {
          goal: 'private-goal',
          tasks: [{ id: 'X', title: 'private-title', kind: 'document' }],
        };
        await p.fill('#source', JSON.stringify(draft));
        await click('create');
        await action('budget').focus();
        await p.keyboard.press('Enter');
        await p.selectOption('#budget-unit', 'API-CNY');
        await p.fill('#rate-0-input', '12');
        await p.selectOption('#budget-unit', 'credits');
        assert.equal(await p.inputValue('#rate-0-input'), '');
        await p.selectOption('#budget-action', 'pause');
        await p.fill('#budget-requests', '2');
        await p.fill('#budget-start', '2');
        await p.fill('#budget-tokens', '500');
        await p.fill('#budget-cost', '1');
        await p.fill('#rate-0-input', '2');
        await p.fill('#rate-0-output', '8');
        await p.locator('#sheet details summary').first().click();
        await p.fill('#item-0-input', '100');
        await p.fill('#item-0-output', '10');
        await p.fill('#item-0-requestLimit', '1');
        await p.setViewportSize({ width: 390, height: 830 });
        await within('#sheet .content');
        await click('budgetPreview');
        await action('save').waitFor();
        assert.match(await p.innerText('#sheet'), /0.00028 积分/);
        await click('save');
        await p.getByText('版本 2', { exact: true }).first().waitFor();
        await within('html');
        await p.locator('[data-pick=X]').check();
        await click('review');
        await action('confirmRun').waitFor();
        const screen = await p.innerText('#sheet');
        for (const term of [
          '所选任务预计消耗',
          '110 Token',
          '0.00028 积分',
          '上限 1 次',
          '无完整验收样本',
          '手填预留低于当前材料的规划上沿',
        ])
          assert.ok(screen.includes(term), term);
        assert.equal(requests.length, 0);
        await within('#sheet .content');
        await p.check('#ack-live');
        await click('confirmRun');
        await action('accept').waitFor({ timeout: 25000 });
        assert.equal(requests.length, 1);
        await click('accept');
        await p.fill('#minutes', '3');
        await click('doAccept');
        await p.locator('#sheet').waitFor({ state: 'hidden' });
        await click('tab', 'stats');
        await action('report').waitFor();
        await within('html');
        assert.match(await p.innerText('main'), /3 分钟/);
        assert.match(await p.innerText('main'), /已见 110 Token/);
        await p.setViewportSize({ width: 1360, height: 940 });
        const downloaded = p.waitForEvent('download');
        await click('report');
        const text = await readFile(await (await downloaded).path(), 'utf8');
        const report = JSON.parse(text);
        assert.doesNotMatch(
          text,
          /private-|threadId|approvalId|principal|binding|sessionId|home|providerKey|credential/i,
        );
        assert.ok(!text.includes(ctx.cwd));
        assert.equal(report.totals.accepted, 1);
        assert.equal(report.runs[0].cost, 0.00028);
        assert.equal(report.runs[0].approved.tokens, 110);
        assert.equal(report.runs[0].records[0].usage.input, 100);
        assert.equal(report.runs[0].records[0].cost, 0.00028);
        assert.equal(report.totals.output, 10);
        assert.equal(report.totals.reviewMinutes, 3);
        await click('new');
        await p.fill('#source', JSON.stringify({ ...draft, goal: 'another-task' }));
        await click('create');
        await p.locator('[data-pick=X]').check();
        await click('review');
        await p
          .locator('#sheet')
          .getByText(/同类 1 次已验收/)
          .first()
          .waitFor({ state: 'attached' });
        const next = await p.innerText('#sheet');
        assert.match(next, /本地规划.*同类 1 次已验收.*仅供参考/);
        assert.match(next, /放行预留/);
        assert.doesNotMatch(next, /已验收中位数/);
        await p.keyboard.press('Escape');
        assert.equal(requests.length, 1);
        assert.deepEqual(outside, []);
        assert.deepEqual(errors, []);
        console.log(
          'PASS 390 / 1360 px, keyboard, reset on unit change, approval, one DSH fixture, private export, next task history',
        );
      } finally {
        await browser?.close();
        await panel.close();
      }
    },
  ),
);
