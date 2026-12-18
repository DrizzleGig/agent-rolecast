import { chromium } from 'playwright-core';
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
  const page = await browser.newPage({ viewport: { width: 1360, height: 930 } });
  page.setDefaultTimeout(10000);
  const errors = [],
    calls = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== server.origin) {
      errors.push(url.origin);
      return route.abort();
    }
    if (url.pathname.startsWith('/api/')) calls.push(url.pathname);
    return route.continue();
  });
  const button = (name, id) =>
    page.locator('[data-do="' + name + '"]' + (id ? '[data-id="' + id + '"]' : '')).first();
  const click = (...args) => button(...args).click();
  const card = (id) => page.locator('[data-task="' + id + '"]');
  const sheet = page.locator('#sheet');
  const fit = async () =>
    assert.ok(
      await page.evaluate(() =>
        [document.documentElement, document.querySelector('#sheet .content')]
          .filter(Boolean)
          .every((el) => el.scrollWidth <= el.clientWidth + 1),
      ),
    );
  const find = (selector) => page.locator(selector).first().waitFor();
  await page.goto(server.url);
  await click('import');
  await page.fill(
    '#source',
    JSON.stringify({
      goal: '本机权限复核',
      tasks: [
        { id: 'A', title: '准备', method: 'manual', writes: ['demo.md'] },
        { id: 'B', title: '审阅', method: 'manual' },
        { id: 'D', title: '文档', kind: 'document', writes: ['demo.md'], dependsOn: ['B'] },
        { id: 'X', title: '修复', kind: 'build', dependsOn: ['A'], receiveFrom: [] },
      ],
    }),
  );
  await click('create');
  await find('[data-task="D"]');
  assert.match(await card('D').innerText(), /只等待验收 · A/);
  assert.match(await card('D').innerText(), /接收来源 · B.*待验收/);
  for (const [id, text] of [
    ['A', 'DO_NOT_SHARE'],
    ['B', '准许'],
  ]) {
    await click('manual', id);
    await page.fill('#manual-text', text);
    await page.check('#manual-ack');
    await click('doManual', id);
    await button('manual', id).waitFor({ state: 'detached' });
  }
  await click('detail', 'D');
  assert.match(await sheet.innerText(), /B · 全文 · 6 B/);
  assert.match(await sheet.innerText(), /放行预留/);
  assert.doesNotMatch(await sheet.textContent(), /DO_NOT_SHARE/);
  await fit();
  await click('close');
  await page.setViewportSize({ width: 390, height: 830 });
  await click('context', 'D');
  assert.equal(await page.locator('[name=receive]').count(), 1);
  await page.uncheck('[name=receive][value=B]');
  await fit();
  await click('previewContext', 'D');
  await button('save').waitFor();
  assert.match(await sheet.innerText(), /接收来源 · 无/);
  assert.doesNotMatch(await sheet.textContent(), /DO_NOT_SHARE|准许/);
  await fit();
  await click('save');
  await card('D')
    .getByText(/接收来源 · 无/)
    .first()
    .waitFor();
  await page.check('[data-pick=D]');
  await click('review');
  await button('confirm').waitFor();
  assert.match(await sheet.innerText(), /规划上沿/);
  assert.match(await sheet.innerText(), /接收来源 · 无/);
  assert.doesNotMatch(await sheet.textContent(), /DO_NOT_SHARE|准许/);
  await fit();
  await click('close');
  await click('split', 'X');
  await click('previewSplit', 'X');
  await button('save').waitFor();
  assert.match(await sheet.innerText(), /接收来源 · X-cause/);
  await click('save');
  await find('[data-task="X-cause"]');
  assert.match(await card('X-cause').innerText(), /接收来源 · 无/);
  assert.match(await card('X').innerText(), /接收来源 · X-cause/);
  assert.deepEqual(
    calls.filter((p) => ['/api/start', '/api/confirm'].includes(p)),
    [],
  );
  assert.deepEqual(errors, []);
  console.log('PASS 1360/390 px · 等待与接收、字节和预留、排除全文、拆分、零批准、零发送');
} catch (err) {
  console.error((await browser?.contexts()[0]?.pages()[0]?.locator('body').innerText())?.slice(-840));
  throw err;
} finally {
  await browser?.close();
  await server?.close();
  temp.remove();
}
