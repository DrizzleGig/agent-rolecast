import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { sandbox } from '../test/review-helpers.mjs';
import { startPanel } from '../review/server.mjs';

mkdirSync('.p714', { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  for (const host of ['codex', 'dsh']) {
    const temp = sandbox();
    const server = await startPanel(temp);
    const p = await browser.newPage({ viewport: { width: host === 'codex' ? 1360 : 390, height: 900 } });
    const errors = [],
      calls = [];
    p.setDefaultTimeout(20000);
    p.on('pageerror', (e) => errors.push(e.message));
    await p.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== server.origin) {
        errors.push('external');
        return route.abort();
      }
      if (url.pathname.startsWith('/api/')) calls.push(url.pathname.slice(5));
      return route.continue();
    });
    const btn = (name, id) =>
      p.locator('[data-do="' + name + '"]' + (id ? '[data-id="' + id + '"]' : '') + ':visible').first();
    const act = (...args) => btn(...args).click();
    const close = () => p.locator('#sheet').waitFor({ state: 'hidden' });
    const fit = async () =>
      assert.equal(
        await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        true,
      );
    const shot = async (name) =>
      p.screenshot({ path: '.p714/' + host + '-' + name + '.png', fullPage: true });
    async function create(draft) {
      await act('new');
      await p.selectOption('#choose-host', host);
      await p.fill('#source', JSON.stringify(draft));
      await act('create');
      await close();
      await p.getByRole('heading', { name: draft.goal, exact: true }).waitFor();
    }
    try {
      await p.goto(server.url);
      await p.selectOption('#host', host);
      await p.fill('#role-title', '给写作工具写一段面向新作者的首页文案，80 字以内。');
      assert.equal(await p.getAttribute('[data-role=writer]', 'aria-pressed'), 'true');
      assert.match(
        await p.innerText('.role-route'),
        host === 'codex' ? /gpt-6.2-sol.*medium/ : /deepseek-flash.*low/,
      );
      assert.equal(calls.includes('extensions'), false);
      await fit();
      await shot('roles');
      await p.click('[data-role=editor]');
      await p.fill('#role-title', '写一段文案');
      assert.equal(await p.getAttribute('[data-role=editor]', 'aria-pressed'), 'true');
      await p.click('#auto-role');
      await act('assignRole');
      await p.locator('[data-task=T1]').waitFor();
      assert.match(await p.innerText('[data-task=T1]'), /文案作者/);
      assert.equal(calls.includes('confirm'), false);
      await act('edit', 'T1');
      await p.locator('#fixed-route:visible').waitFor();
      assert.equal(await p.locator('#model').isVisible(), false);
      await act('close');
      await act('roles');
      await p.fill('#role-title', '审阅提交的证据');
      await act('appendRole');
      await act('save');
      await close();
      assert.match(await p.innerText('[data-task=T2]'), /审阅员/);
      await create({
        goal: '单个并发名额',
        maxParallel: 1,
        tasks: ['A', 'B'].map((id) => ({ id, title: '核对文档 ' + id })),
      });
      await p.selectOption('#scenario', 'interruptible');
      await act('all');
      await act('review');
      assert.match(await btn('confirmRun').innerText(), /1 项.*A/);
      assert.match(await p.innerText('.dispatch-preview'), /并发/);
      await act('confirmRun');
      await close();
      await btn('reconcile', 'A').waitFor();
      assert.equal(await btn('start', 'B').count(), 0);
      assert.equal(calls.filter((x) => x === 'start').length, 1);
      assert.match(await p.innerText('[data-task=B]'), /并发/);
      await fit();
      await shot('waiting');
      await act('revoke', 'A');
      if (await p.locator('#sheet').isVisible()) await act('doRevoke');
      await close();
      await act('reconcile', 'A');
      await btn('start', 'B').waitFor();
      await act('start', 'B');
      await btn('accept', 'B').waitFor();
      await create({
        goal: '验收三项',
        tasks: [{ id: 'X', title: '提供测试草稿', delivery: { requirePass: true, testTotal: 3 } }],
      });
      await act('all');
      await act('review');
      await act('confirmRun');
      await close();
      await act('accept', 'X');
      await p.selectOption('#proof-status', 'passed');
      await p.selectOption('#proof-inputs', 'unchanged');
      await p.fill('#proof-scope', '离线三项回放');
      await p.fill('#proof-basis', '共执行 3 项，失败 1 项。');
      await p.fill('#proof-executed', '3');
      await p.fill('#proof-failed', '1');
      await p.fill('#proof-skipped', '0');
      const before = calls.filter((x) => x === 'assess').length;
      await act('doAccept');
      await p.locator('#error:visible').waitFor();
      assert.match(await p.innerText('#error'), /本轮要求/);
      await p.fill('#proof-failed', '0');
      await act('doAccept');
      await p.locator('#error').filter({ hasText: '实测依据' }).waitFor();
      assert.equal(calls.filter((x) => x === 'assess').length, before);
      const starts = calls.filter((x) => x === 'start').length;
      await p.selectOption('#proof-status', 'failed');
      await p.fill('#proof-failed', '1');
      await act('recordTest');
      await close();
      await act('accept', 'X');
      await p.getByText('此前实测 · 1 轮', { exact: true }).first().waitFor();
      assert.equal(calls.filter((x) => x === 'start').length, starts);
      await p.selectOption('#proof-status', 'passed');
      await p.selectOption('#proof-inputs', 'unchanged');
      await p.fill('#proof-scope', '离线三项回放');
      await p.fill('#proof-executed', '3');
      await p.fill('#proof-failed', '0');
      await p.fill('#proof-skipped', '0');
      await p.fill('#proof-basis', '首次失败，修复后复测三项均通过');
      await act('doAccept');
      await close();
      assert.match(await p.innerText('[data-task=X]'), /已验收/);
      await act('roles');
      await p.fill('#role-title', '编写 README 教程');
      await p.click('.role-files summary');
      await p.fill('#role-required', 'README.md');
      await p.fill('#role-optional', 'CHANGELOG.md');
      await act('assignRole');
      await close();
      const row = await p.innerText('[data-task=T1]');
      assert.match(row, /必交[\s\S]*README\.md/);
      assert.match(row, /可选[\s\S]*CHANGELOG\.md/);
      await act('all');
      await act('review');
      await act('confirmRun');
      await close();
      await act('accept', 'T1');
      assert.equal(await btn('doAccept').isDisabled(), true);
      assert.match(await p.innerText('#sheet'), /缺件/);
      assert.deepEqual(errors, []);
      console.log('PASS', host, 'Edge 身份、追加、并发、补位、结构化验收，外部请求 0');
    } catch (error) {
      console.log(
        'page errors',
        errors,
        'recent actions',
        calls.slice(-9),
        (await p.locator('body').innerText()).slice(-390),
      );
      await shot('failure');
      throw error;
    } finally {
      await p.close();
      await server.close();
      temp.remove();
    }
  }
} finally {
  await browser.close();
}
