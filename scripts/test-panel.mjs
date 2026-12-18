import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { sandbox } from '../test/review-helpers.mjs';
import { startPanel } from '../review/server.mjs';

const temp = sandbox();
let now = Date.now(),
  server,
  browser;
try {
  server = await startPanel({ ...temp, now: () => now, lease: 3000 });
  browser = await chromium.launch(
    process.env.BROWSER_BIN
      ? { headless: true, executablePath: process.env.BROWSER_BIN }
      : { channel: 'chrome', headless: true },
  );
  const context = await browser.newContext({ viewport: { width: 1360, height: 950 } });
  const errors = [],
    external = [];
  context.on('request', (r) => {
    if (new URL(r.url()).origin !== server.origin) external.push(r.url());
  });
  const connect = async (share = null) => {
    const p = await context.newPage();
    p.setDefaultTimeout(5000);
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => {
      if (m.type() === 'error' && !m.text().includes('409')) errors.push(m.text());
    });
    if (share)
      await p.addInitScript(
        (v) => sessionStorage.setItem('rolecast', v),
        await share.evaluate(() => sessionStorage.getItem('rolecast')),
      );
    await p.goto(share ? server.origin : server.url);
    const button = (action, id) =>
      p.locator('[data-do="' + action + '"]' + (id ? '[data-id="' + id + '"]' : ''));
    const click = async (a, id) => {
      if (process.env.PANEL_TRACE) console.log('click', a, id);
      await button(a, id).click();
    };
    const row = (id) => p.locator('[data-task="' + id + '"]');
    const check = (id) => p.locator('[data-pick="' + id + '"]').check();
    const contains = (s, root = 'main') =>
      p.locator(root).getByText(s, { exact: false }).first().waitFor();
    return { p, button, click, check, row, contains };
  };
  const { p, button, click, check, contains, row } = await connect();
  await click('demo');
  await row('T1').waitFor();
  assert.equal(new URL(p.url()).hash, '');
  await check('T3');
  await click('review');
  await contains('核对 1 项', '#sheet');
  const other = await connect(p);
  await other.click('edit', 'T3');
  await other.p.selectOption('#effort', 'medium');
  await other.click('prepareRow');
  await other.contains('受前序影响', '#sheet');
  await other.click('save');
  await other.contains('版本 2');
  await other.p.close();
  await p.bringToFront();
  await click('confirm');
  await contains('原页面已失效', '#sheet');
  const text = await p.locator('#sheet').innerText();
  assert.ok(text.includes('low') && text.includes('medium'));
  await p.locator('#sheet [data-do=refresh]').click();
  await contains('版本 2');
  await click('all');
  await click('review');
  await click('confirm');
  await button('start', 'T1').waitFor();
  await click('edit', 'T3');
  await p.selectOption('#effort', 'low');
  await click('prepareRow');
  await contains('T3、T5', '#sheet');
  await contains('T1、T2、T4', '#sheet');
  await click('save');
  await contains('版本 3');
  assert.match(await row('T3').innerText(), /需重新确认/);
  assert.match(await row('T4').innerText(), /已确认/);
  await p.selectOption('#scenario', 'lostReceipt');
  await click('start', 'T1');
  await button('reconcile', 'T1').waitFor();
  await p.reload();
  await click('reconcile', 'T1');
  await click('accept', 'T1');
  await click('doAccept', 'T1');
  await button('start', 'T2').waitFor();
  await p.selectOption('#scenario', 'afterClaim');
  await click('start', 'T2');
  await button('resume', 'T2').waitFor();
  now += 4000;
  await p.reload();
  await click('resume', 'T2');
  await click('accept', 'T2');
  await click('doAccept', 'T2');
  await button('start', 'T4').waitFor();
  await check('T3');
  await check('T5');
  await click('review');
  await click('confirmRun');
  await button('accept', 'T3').waitFor();
  await click('accept', 'T3');
  await click('doAccept', 'T3');
  await button('start', 'T5').waitFor();
  await p.selectOption('#scenario', 'noReceipt');
  await click('start', 'T4');
  await click('reconcile', 'T4');
  await button('abandon', 'T4').waitFor();
  now += 4000;
  await click('abandon', 'T4');
  await p.locator('#abandon-ack').check();
  await click('doAbandon', 'T4');
  await contains('已放弃追踪');
  await check('T4');
  await click('review');
  await click('confirm');
  await contains('需另行确认', '#sheet');
  await p.locator('#ack').check();
  await click('confirmRun');
  await button('accept', 'T4').waitFor();
  await click('start', 'T5');
  await button('accept', 'T5').waitFor();
  await click('tab', 'runs');
  await contains('运行与用量  6');
  await click('tab', 'approvals');
  await contains('确认历史  3');
  await p.setViewportSize({ width: 390, height: 844 });
  const fits = async () =>
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await fits();
  await click('tab', 'tasks');
  await fits();
  await click('new');
  await p.selectOption('#choose-host', 'dsh');
  await p.fill(
    '#source',
    JSON.stringify({
      goal: '<img src=x onerror=alert(1)>',
      tasks: [
        { id: 'D1', title: '更新 README', kind: 'document' },
        { id: 'D2', title: '复核 README', kind: 'document', dependsOn: ['D1'] },
      ],
    }),
  );
  await click('create');
  await row('D1').waitFor();
  await contains('deepseek-flash');
  await fits();
  assert.equal(await p.locator('img').count(), 0);
  await check('D1');
  await click('review');
  await contains('核对 1 项', '#sheet');
  assert.ok(await p.locator('#sheet').evaluate((n) => n.scrollWidth <= n.clientWidth + 1));
  await click('confirmRun');
  await button('accept', 'D1').waitFor();
  await fits();
  await click('accept', 'D1');
  await click('doAccept', 'D1');
  await contains('已验收');
  await click('edit', 'D2');
  await p.selectOption('#method', 'manual');
  await click('prepareRow');
  await click('save');
  await click('manual', 'D2');
  await p.fill('#manual-text', '已复核命令');
  await p.locator('#manual-ack').check();
  await click('doManual', 'D2');
  await contains('人工已验收');
  await fits();
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  console.log(
    'Chrome OK · paired session, stale-tab diff, partial reapproval, recovery, retry consent, Codex / DSH, mobile, inert imported text, 0 external requests',
  );
} finally {
  if (process.env.PANEL_TRACE) console.log('closing');
  await browser?.close();
  await server?.close();
  temp.remove();
}
