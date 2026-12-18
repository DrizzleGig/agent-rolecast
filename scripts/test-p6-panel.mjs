import { chromium } from 'playwright-core';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { sandbox } from '../test/review-helpers.mjs';
import { startPanel } from '../review/server.mjs';
const temp = sandbox();
let server, browser;
try {
  server = await startPanel(temp);
  browser = await chromium.launch({
    headless: true,
    ...(process.env.BROWSER_BIN ? { executablePath: process.env.BROWSER_BIN } : { channel: 'chrome' }),
    args: ['--disable-background-networking'],
  });
  const p = await browser.newPage({ viewport: { width: 1360, height: 920 } });
  p.setDefaultTimeout(5000);
  const errors = [],
    actions = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    if (u.origin !== server.origin && u.protocol !== 'file:') {
      errors.push(u.origin);
      return r.abort();
    }
    if (u.pathname.startsWith('/api/')) actions.push(u.pathname);
    return r.continue();
  });
  const button = (doit, id) =>
    p.locator('[data-do="' + doit + '"]' + (id ? '[data-id="' + id + '"]' : ''));
  const click = (...args) =>
    button(...args)
      .first()
      .click();
  const find = (t, root = '#sheet') => p.locator(root).getByText(t, { exact: false }).first().waitFor();
  const fit = async () =>
    assert.ok(
      await p.evaluate(() =>
        [document.documentElement, document.querySelector('#sheet .content')]
          .filter(Boolean)
          .every((el) => el.scrollWidth <= el.clientWidth + 1),
      ),
    );
  await p.goto(server.url);
  await click('demo');
  await click('budget');
  await p.selectOption('#budget-unit', 'credits');
  for (const [n, rate] of [
    [0, [50, 250]],
    [1, [200, 1000]],
    [2, [2.5, 12.5]],
  ]) {
    await p.fill('#rate-' + n + '-input', String(rate[0]));
    await p.fill('#rate-' + n + '-output', String(rate[1]));
  }
  await click('budgetPreview');
  await click('save');
  await find('版本 2', 'main');
  await click('compare');
  await p.fill('#baseline-name', '常用分工');
  await p.selectOption('#compare-pref', 'speed');
  await p.selectOption('#batch-route', 'gpt-6.3-astra|max');
  await click('compareRun');
  await find('插件推荐相对自选试算');
  await find('节省');
  await fit();
  if (process.env.P6_SCREENSHOTS) await p.screenshot({ path: '.p6/compare.png' });
  await p.setViewportSize({ width: 390, height: 840 });
  await fit();
  await click('saveBaseline');
  await find('已保存 · 常用分工', 'main');
  await p.reload();
  await click('compare');
  await fit();
  assert.equal(await p.inputValue('#compare-pref'), 'speed');
  assert.equal(await p.inputValue('[data-assign="T3"] [data-route]'), 'gpt-6.3-astra|max');
  await click('compareRun');
  await p.getByText('整套应用与全局偏好').click();
  await click('useManual');
  await find('保存后需重新确认');
  await fit();
  await click('close');
  assert.equal(actions.filter((x) => x === '/api/revise').length, 1);
  for (const action of ['review', 'confirm', 'start']) assert.ok(!actions.includes('/api/' + action));
  await click('edit', 'T4');
  await p.click('#sheet .check-fields summary');
  await fit();
  const field = (k) => '[name="dc-' + k + '"]';
  await p.selectOption(field('format'), 'notice');
  await p.fill(field('sources'), 'P1 P2');
  await p.fill(field('example'), '标题\n正文\n依据 P1 P2\n额外');
  await p.click('[data-try-rule]');
  await find('公告必须恰好三行');
  await p.fill(field('example'), '标题\n正文\n依据 P1 P2');
  await p.click('[data-try-rule]');
  await find('结构检查通过');
  await fit();
  await click('prepareRow');
  await click('save');
  await find('版本 3', 'main');
  await p.locator('[data-pick="T4"]').check();
  await click('review');
  await find('本地交付规范');
  await click('confirm');
  await find('已确认 · 等待前序', 'main');
  await click('new');
  await p.fill(
    '#source',
    JSON.stringify({
      goal: '验收',
      tasks: [{ id: 'X', title: '公告', delivery: { format: 'notice', sources: ['P1'] } }],
    }),
  );
  await click('create');
  await p.locator('[data-pick="X"]').check();
  await click('review');
  await click('confirm');
  await click('start', 'X');
  await click('accept', 'X');
  await find('公告必须恰好三行');
  assert.equal(await button('doAccept', 'X').isEnabled(), false);
  await click('returnWork', 'X');
  await find('未自动重发', 'main');
  assert.equal(actions.filter((x) => x === '/api/start').length, 1);
  await p.setViewportSize({ width: 1360, height: 920 });
  await p.goto(new URL('../dist/studio.html', import.meta.url).href);
  await p.selectOption('[data-key=preference]', 'speed');
  await p.click('[data-action=inspect]');
  await p.click('.check-fields summary');
  await p.selectOption(field('format'), 'text');
  await p.fill(field('required'), 'READY');
  await p.fill(field('example'), '本地 READY 测试草稿，不能导出');
  await p.click('[data-try-rule]');
  await find('结构检查通过', '#app');
  await p.click('button[value=assign]');
  const wait = p.waitForEvent('download');
  await p.click('[data-action=savePlan]');
  const draft = await readFile(await (await wait).path(), 'utf8');
  assert.doesNotMatch(draft, /不能导出/);
  assert.equal(JSON.parse(draft).preference, 'speed');
  assert.deepEqual(Object.values(JSON.parse(draft).roles)[0].delivery.required, ['READY']);
  assert.deepEqual(errors, []);
  console.log(
    'P6 Chrome desktop + mobile, baseline persistence, no implicit approvals, on-device preflight, return, role and draft export. No external requests.',
  );
} finally {
  await browser?.close();
  await server?.close();
  temp.remove();
}
