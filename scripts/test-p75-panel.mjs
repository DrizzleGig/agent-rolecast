import { chromium } from 'playwright-core';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { sandbox, authorize } from '../test/review-helpers.mjs';
import { Engine } from '../review/engine.mjs';
import { startPanel } from '../review/server.mjs';
import { summarizeTrials } from '../review/trials.mjs';
const box = sandbox();
const e = new Engine(box);
let panel, browser;
try {
  panel = await startPanel(box);
  browser = await chromium.launch(
    process.env.BROWSER_BIN ? { executablePath: process.env.BROWSER_BIN } : { channel: 'chrome' },
  );
  const errors = [],
    actions = [];
  const p = await browser.newPage({ acceptDownloads: true });
  p.on('pageerror', (err) => errors.push(err.message));
  await p.route('**/*', (r) => {
    const u = new URL(r.request().url());
    if (u.origin !== panel.origin) {
      errors.push(u.origin);
      return r.abort();
    }
    if (u.pathname.startsWith('/api/')) actions.push(u.pathname.slice(5));
    return r.continue();
  });
  p.setDefaultTimeout(7000);
  const button = (key) => p.locator('[data-do="' + key + '"]').first();
  const click = (key) => button(key).click();
  const fit = async () =>
    assert.deepEqual(
      await p.evaluate(() =>
        [document.documentElement, document.querySelector('#sheet .content')]
          .filter((x) => x.scrollWidth > x.clientWidth + 1)
          .map((x) => x.tagName),
      ),
      [],
    );
  const close = async () => {
    await click('close');
    await p.locator('#sheet').waitFor({ state: 'hidden' });
  };
  await p.goto(panel.url);
  try {
    await click('portfolio');
    await p.getByText('当前账本还没有方案。').waitFor();
    assert.equal(await button('aggregate').isDisabled(), true);
    await close();
    await click('transition');
    await p.locator('#version-target').waitFor();
    await close();
    const add = (goal, tokens) =>
      e.create({
        host: 'codex',
        draft: { goal, tasks: [{ id: 'X', title: '说明', receiveFrom: [] }] },
        budget: { unit: 'tokens', action: 'pause', overhead: { main: { tokens } } },
      });
    const ids = [add('PRIVATE A <img src=x>', 12), add('PRIVATE B', 12)];
    await p.reload();
    for (const width of [1360, 390]) {
      await p.setViewportSize({ width, height: 850 });
      await button('portfolio').focus();
      await p.keyboard.press('Enter');
      await p.locator('#plan-0').waitFor();
      for (const key of ['#plan-0', '#plan-1']) await p.check(key);
      const expense = p.locator('[data-expense="main"]');
      assert.equal(await expense.inputValue(), 'unknown');
      await expense.selectOption('shared');
      await p.uncheck('#plan-1');
      assert.equal(await button('aggregate').isDisabled(), true);
      await p.check('#plan-1');
      assert.equal(await expense.inputValue(), 'unknown');
      await expense.selectOption('shared');
      await fit();
      await click('aggregate');
      await p.locator('#export-portfolio').waitFor();
      await fit();
      const download = p.waitForEvent('download');
      await p.click('#export-portfolio');
      const file = await download;
      const text = await readFile(await file.path(), 'utf8');
      for (const secret of ['PRIVATE', 'rolecast-p2', ...ids]) assert.ok(!text.includes(secret));
      const sheet = JSON.parse(text);
      assert.equal(sheet.overhead.length, 1);
      assert.equal(summarizeTrials(sheet).goals, 2);
      await close();
      await click('transition');
      await p.selectOption('#version-target', 'p6.5');
      await p.locator('#sheet [data-do=transition]').press('Enter');
      await p.getByText(/暂缓切换/).waitFor();
      assert.ok((await p.innerText('#checked-version pre')).includes('--target p6.5'));
      await fit();
      await close();
      console.log('PASS', width, 'px · 键盘、另计确认重置、脱敏导出重算、旧版阻断与操作说明');
    }
    await click('portfolio');
    for (const k of ['#plan-0', '#plan-1']) await p.check(k);
    authorize(e, ids[0], ['X']);
    await click('aggregate');
    await p.getByText('原页面已失效').waitFor();
    assert.equal(await p.locator('#export-portfolio').count(), 0);
    assert.deepEqual(errors, []);
    assert.deepEqual(
      actions.filter(
        (x) => !['pair', 'list', 'view', 'portfolioList', 'portfolio', 'transition'].includes(x),
      ),
      [],
    );
    assert.equal(e.host.count(), 0);
    console.log('PASS 空账本、跨标签变更、表格过期、未授权写入和外部请求均为零');
  } catch (error) {
    console.error(errors, (await p.innerText('body')).slice(-490));
    throw error;
  }
} finally {
  await browser?.close();
  await panel?.close();
  e.close();
  box.remove();
}
