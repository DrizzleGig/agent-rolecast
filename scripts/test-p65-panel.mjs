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
  const create = async (draft) => {
    await p.fill('#source', JSON.stringify(draft));
    await click('create');
    await find(draft.goal, 'main h1');
  };
  const approve = async (id, context = false) => {
    await p.locator('[data-pick="' + id + '"]').check();
    await click('review');
    if (context) await p.check('#ack-context');
    await click('confirm');
    await click('start', id);
    await click('accept', id);
  };
  await click('import');
  await create(JSON.parse(await readFile('examples/engineering.json', 'utf8')));
  await click('edit', 'Fix');
  assert.equal(await p.inputValue('[name=dc-suite]'), 'counter');
  await fit();
  await click('close');
  await approve('Cause');
  assert.ok(await button('doAccept', 'Cause').isDisabled());
  await p.selectOption('#return-reason', 'coverage');
  await click('returnWork', 'Cause');
  await find('先补齐', 'main');
  assert.equal(await button('escalate', 'Cause').count(), 0);
  await click('new');
  await create({ goal: '分开判断', tasks: [{ id: 'X', title: '实现修复', kind: 'build' }] });
  await click('split', 'X');
  await click('previewSplit', 'X');
  await find('X-cause');
  await fit();
  await click('close');
  await approve('X');
  await p.fill('#finding', 'private-finding');
  await p.selectOption('#return-reason', 'implementation');
  await click('returnWork', 'X');
  await click('escalate', 'X');
  await find('high');
  await click('save');
  await p.locator('[data-pick="X"]').check();
  await click('review');
  await click('confirm');
  await p.locator('#retry-help').filter({ hasText: '另行确认' }).waitFor();
  assert.equal(await p.locator('#ack').getAttribute('aria-invalid'), 'true');
  await click('close');
  await click('timeEditor');
  await p.selectOption('#time-type', 'acceptance');
  await p.fill('#time-value', '17');
  await click('logTime');
  await find('17 秒', 'main');
  await click('timeEditor');
  await click('startClock');
  await click('stopClock');
  await click('tab', 'stats');
  await find('人工时间与交接', 'main');
  const download = p.waitForEvent('download');
  await click('report');
  const redacted = await readFile(await (await download).path(), 'utf8');
  assert.doesNotMatch(
    redacted,
    /private-finding|threadId|failureNote|分开判断|testRecord|principal|binding/i,
  );
  assert.equal(JSON.parse(redacted).timing.human.acceptance, 17);
  await p.setViewportSize({ width: 390, height: 840 });
  await fit();
  await click('new');
  await create({
    goal: '摘录回归',
    tasks: [
      { id: 'P', method: 'manual', title: '核验' },
      { id: 'D', kind: 'document', title: '文档', dependsOn: ['P'] },
    ],
  });
  await click('manual', 'P');
  await p.fill('#manual-text', '原文甲\n未勾选择行\n原文乙');
  await p.check('#manual-ack');
  await click('doManual', 'P');
  await p.waitForSelector('[data-do="manual"]', { state: 'detached' });
  await click('context', 'D');
  await p.selectOption('#ctx-mode', 'excerpt');
  await p.check('[name=crop]');
  await p.check('[name=line][value="1"]');
  await p.check('[name=line][value="3"]');
  await fit();
  await click('previewContext', 'D');
  await button('save').waitFor();
  await find('原文甲');
  assert.ok(!(await p.innerText('#sheet')).includes('未勾选择行'));
  assert.doesNotMatch(await p.textContent('#sheet'), /未勾选择行/);
  await click('save');
  await find('摘录交接', 'main');
  await approve('D', true);
  await click('doAccept', 'D');
  await click('new');
  await create(JSON.parse(await readFile('examples/handoff.json', 'utf8')));
  await click('context', 'A');
  await p.selectOption('#ctx-mode', 'keep');
  await click('previewContext', 'A');
  await click('save');
  await find('保留首轮', 'main');
  await approve('A', true);
  await click('doAccept', 'A');
  await find('可申请复用', 'main');
  await click('context', 'B');
  await p.selectOption('#ctx-mode', 'reuse');
  await click('previewContext', 'B');
  await find('完整指令');
  await fit();
  await click('save');
  await find('继承首轮上下文', 'main');
  await approve('B', true);
  await click('doAccept', 'B');
  assert.equal(actions.filter((x) => x === '/api/start').length, 5);
  assert.deepEqual(errors, []);
  console.log(
    'PASS Chrome · 1360/390 px · engineering, split, upgrade, retry, timing, excerpts, reuse and separate approvals. No external requests.',
  );
} catch (error) {
  console.error((await browser?.contexts()[0]?.pages()[0]?.locator('body').innerText())?.slice(-530));
  throw error;
} finally {
  await browser?.close();
  await server?.close();
  temp.remove();
}
