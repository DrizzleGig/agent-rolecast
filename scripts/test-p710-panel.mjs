// 在普通面板上注入固定回执，通用引擎仍独立检查交付。不使用练习判题器。
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { practiceStore } from '../review/ledger.mjs';
import { startPanel } from '../review/server.mjs';

const browser = await chromium.launch(
  process.env.BROWSER_BIN ? { executablePath: process.env.BROWSER_BIN } : { channel: 'chrome' },
);
try {
  for (const [host, width] of [
    ['codex', 390],
    ['dsh', 1360],
    ['codex', 1360],
    ['dsh', 390],
  ]) {
    const requests = [],
      errors = [],
      calls = [],
      picked = [];
    const s = await startPanel({
      [practiceStore]: (env, receipt) => {
        requests.push(env.task);
        receipt.result.text =
          env.task === 'B'
            ? requests.filter((x) => x === 'B').length === 1
              ? '原文 001、002、3430。'
              : '已核实 001、002、343。'
            : '仅本地交付';
      },
    });
    const p = await browser.newPage({ viewport: { width, height: 850 } });
    p.setDefaultTimeout(6500);
    p.on('pageerror', (e) => errors.push(e.message));
    await p.route('**/*', (route) => {
      const u = new URL(route.request().url());
      if (u.origin !== s.origin) {
        errors.push(u.origin);
        return route.abort();
      }
      if (u.pathname.startsWith('/api/')) calls.push(u.pathname);
      if (u.pathname === '/api/review') picked.push(route.request().postDataJSON().ids);
      return route.continue();
    });
    const sheet = p.locator('#sheet');
    const element = (k, id) =>
      p.locator('[data-do="' + k + '"]' + (id ? '[data-id="' + id + '"]' : '') + ':visible').first();
    const press = (k, id) => element(k, id).press('Enter');
    const close = () => sheet.waitFor({ state: 'hidden' });
    const fit = async () =>
      assert.ok(
        await p.evaluate(() =>
          [
            document.documentElement,
            ...document.querySelectorAll('#sheet .content,.evidence-state,.next-work'),
          ].every((e) => e.scrollWidth <= e.clientWidth + 2),
        ),
      );
    try {
      await p.goto(s.url);
      await p.selectOption('#host', host);
      await press('import');
      await p.fill(
        '#source',
        JSON.stringify({
          goal: '核验证据',
          tasks: [
            { id: 'A', title: '说明任务' },
            {
              id: 'B',
              title: '核对清单',
              acceptance: '须附编号 001、002、343，缺件退回补齐',
              dependsOn: ['A'],
            },
            { id: 'C', title: '汇总', dependsOn: ['A', 'B'], receiveFrom: ['B'] },
            { id: 'D', title: '独立事项' },
          ],
        }),
      );
      await press('create');
      await close();
      await p.check('[data-pick=D]');
      await press('reviewTask', 'A');
      await element('confirmRun').waitFor();
      assert.deepEqual(picked.at(-1), ['A']);
      assert.deepEqual(requests, []);
      await press('confirmRun');
      await close();
      await press('accept', 'A');
      await press('doAccept');
      await close();
      await press('reviewTask', 'B');
      await press('reviewEvidence', 'B');
      await p.locator('[data-evidence-suggestion]').click();
      assert.equal(await p.inputValue('[name=dc-must]'), '001 002 343');
      await p.fill('[name=dc-suggest]', 'V4');
      await press('prepareRow');
      await press('save');
      await element('confirmRun').waitFor();
      assert.match(await sheet.innerText(), /必需 001、002、343.*提示 V4/);
      assert.deepEqual(requests, ['A']);
      await fit();
      await press('confirmRun');
      await close();
      await press('accept', 'B');
      await element('materials').waitFor();
      await fit();
      assert.equal(await element('doAccept').isDisabled(), true);
      assert.match(await sheet.innerText(), /缺少必需证据/);
      await press('materials');
      await press('cancelMaterials');
      assert.equal(await element('doAccept').isDisabled(), true);
      await press('materials');
      await press('returnWork');
      await close();
      await press('reviewTask', 'B');
      await p.check('#ack');
      assert.deepEqual(requests, ['A', 'B']);
      await press('confirmRun');
      await close();
      await press('accept', 'B');
      await element('doAccept').waitFor();
      await press('doAccept');
      await sheet.locator('#error').waitFor();
      assert.equal(calls.filter((x) => x === '/api/assess').length, 2);
      await p.check('#evidence-ack');
      await press('doAccept');
      await close();
      await press('reviewTask', 'C');
      await element('confirmRun').waitFor();
      assert.match(await sheet.innerText(), /C 等待 A、B，只接收 B/);
      assert.deepEqual(requests, ['A', 'B', 'B']);
      assert.deepEqual(errors, []);
      console.log(
        'PASS',
        host,
        width,
        '普通面板单项核对、明确规则、缺件与回退、提示确认、下游待授权，无外部请求',
      );
    } catch (error) {
      console.error(errors, requests, picked, (await p.innerText('body')).slice(-550));
      throw error;
    } finally {
      await p.close();
      await s.close();
    }
  }
} finally {
  await browser.close();
}
