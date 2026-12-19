import { chromium } from 'playwright-core';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { sandbox } from '../test/review-helpers.mjs';
import { startPanel } from '../review/server.mjs';
import { summarizeTrials } from '../review/trials.mjs';
const box = sandbox();
let panel, browser;
try {
  panel = await startPanel(box);
  browser = await chromium.launch(
    process.env.BROWSER_BIN ? { executablePath: process.env.BROWSER_BIN } : { channel: 'chrome' },
  );
  const p = await browser.newPage({ viewport: { width: 1360, height: 920 }, acceptDownloads: true });
  const errors = [],
    actions = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.route('**/*', (r) => {
    const u = new URL(r.request().url());
    if (u.origin !== panel.origin) {
      errors.push(u.origin);
      return r.abort();
    }
    if (u.pathname.startsWith('/api/')) actions.push(u.pathname);
    return r.continue();
  });
  p.setDefaultTimeout(9000);
  const button = (act, id) =>
    p.locator('[data-do="' + act + '"]' + (id ? '[data-id="' + id + '"]' : '')).first();
  const click = (...args) => button(...args).click();
  const mark = async (key) => {
    await click('timeEditor');
    if (key === 'finished') await p.check('#full-time');
    await click('markTime', key);
    await p.locator('#sheet').waitFor({ state: 'hidden' });
  };
  const fit = async () =>
    assert.ok(
      await p.evaluate(() =>
        [document.documentElement, document.querySelector('#sheet .content')].every(
          (el) => el.scrollWidth <= el.clientWidth + 1,
        ),
      ),
    );
  await p.goto(panel.url);
  await click('import');
  await p.fill(
    '#source',
    JSON.stringify({
      goal: 'private-goal',
      tasks: [{ id: 'secretKey', title: 'private-title', method: 'manual' }],
    }),
  );
  await click('create');
  await mark('received');
  await mark('away');
  await mark('back');
  await click('timeEditor');
  await p.selectOption('#time-type', 'preparation');
  await click('startClock');
  await click('stopClock');
  await click('manual', 'secretKey');
  await p.fill('#manual-text', 'private-original');
  await p.check('#manual-ack');
  await click('doManual', 'secretKey');
  await button('manual').waitFor({ state: 'detached' });
  await mark('finished');
  await click('tab', 'stats');
  await button('trialView').focus();
  await p.keyboard.press('Enter');
  await p.locator('#download-trial').waitFor();
  assert.match(await p.innerText('#sheet'), /整份交付 · 首过/);
  await fit();
  await p.setViewportSize({ width: 390, height: 840 });
  await fit();
  const down = p.waitForEvent('download');
  await p.click('#download-trial');
  const text = await readFile(await (await down).path(), 'utf8');
  assert.doesNotMatch(
    text,
    /private|secretKey|principal|permit|account|failureNote|testRecord|thread|digest|sha256|approval|binding|https?:/i,
  );
  assert.ok(!text.includes(box.cwd));
  const data = JSON.parse(text);
  assert.equal(data.format, 'agent-rolecast/trials-v2');
  const g = summarizeTrials(data).groups[0];
  assert.equal(g.starts, 0);
  assert.equal(g.accepted, 1);
  assert.equal(g.costPerAccepted, null);
  assert.ok(g.time.activeSeconds > 0);
  assert.ok(g.time.elapsedSeconds >= g.time.activeSeconds);
  await click('close');
  const old = p.waitForEvent('download');
  await click('report');
  const legacy = JSON.parse(await readFile(await (await old).path(), 'utf8'));
  assert.equal(legacy.format, 'agent-rolecast/usage-v1');
  assert.equal(legacy.timing.human.preparation, undefined);
  assert.equal(legacy.timing.human.operation, g.time.activeSeconds);
  assert.equal(actions.filter((x) => x === '/api/trials').length, 1);
  assert.equal(
    actions.filter((x) => ['/api/confirm', '/api/start', '/api/revise'].includes(x)).length,
    0,
  );
  assert.deepEqual(errors, []);
  console.log('PASS Chrome · 1360/390 · 键盘、起止与离席、整单验收、脱敏导出、旧格式 · 授权与派遣 0');
} catch (e) {
  console.error((await browser?.contexts()[0]?.pages()[0]?.locator('body').innerText())?.slice(-520));
  throw e;
} finally {
  await browser?.close();
  await panel?.close();
  box.remove();
}
