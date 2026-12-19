import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { sandbox, save } from '../test/review-helpers.mjs';
import { Engine } from '../review/engine.mjs';
import { startPanel } from '../review/server.mjs';

const browser = await chromium.launch(
  process.env.BROWSER_BIN ? { executablePath: process.env.BROWSER_BIN } : { channel: 'chrome' },
);
try {
  for (const host of ['codex', 'dsh']) {
    const box = sandbox(),
      engine = new Engine(box);
    const create = () =>
      engine.create({
        host,
        draft: { goal: '编辑可见文本', tasks: [{ id: 'A', title: '撰写场馆通知', kind: 'document' }] },
      });
    const id = create();
    const panel = await startPanel(box);
    const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = [],
      api = [];
    p.setDefaultTimeout(5000);
    p.on('pageerror', (e) => errors.push(e.message));
    await p.route('**/*', (r) => {
      const url = new URL(r.request().url());
      if (url.origin !== panel.origin) {
        errors.push('外部请求');
        return r.abort();
      }
      if (url.pathname.startsWith('/api/')) api.push(url.pathname.slice(5));
      return r.continue();
    });
    const sheet = p.locator('#sheet');
    const button = (key) => p.locator(`[data-do="${key}"]:visible`).first();
    const press = (key) => button(key).press('Enter');
    const fit = async () =>
      assert.deepEqual(
        await p.evaluate(() =>
          [
            document.documentElement,
            ...document.querySelectorAll('#sheet .content,.compact-review,.compact-pairs,.receipt > div'),
          ]
            .filter((e) => e.scrollWidth > e.clientWidth + 2)
            .map((e) => e.className || e.tagName),
        ),
        [],
      );
    const open = async () => {
      await press('compactReview');
      const card = p.locator('#sheet [data-compact]');
      await card.waitFor();
      const text = await card.innerText();
      for (const term of [
        host.toUpperCase(),
        '文档编辑',
        '模型与档位',
        '无前序',
        '预留上沿',
        '宿主能力',
        '许可仅可使用一次',
        '验收',
        '本机模拟',
      ])
        assert.ok(text.includes(term), term);
      assert.ok(!(await p.locator('#sheet .review-head').isVisible()));
      await fit();
    };
    try {
      await p.goto(panel.url);
      await open();
      await p.locator('.full-review > summary').press('Enter');
      await sheet.locator('.review-head').waitFor();
      await fit();
      assert.equal(engine.host.count(), 0);
      assert.equal(engine.view(id).approvals.length, 0);
      assert.equal(api.filter((a) => a === 'review').length, 1);
      await p.keyboard.press('Escape');
      await p.check('[data-pick="A"]');
      await press('review');
      await sheet.locator('.review-head').waitFor();
      assert.equal(await p.locator('[data-compact]').count(), 0);
      await p.keyboard.press('Escape');
      await open();
      save(engine, id, (input) => {
        input.draft.tasks[0].acceptance = '仅一行，不附说明';
      });
      await press('confirmRun');
      await sheet.getByText('原页面已失效').waitFor();
      assert.equal(engine.host.count(), 0);
      assert.equal(engine.view(id).approvals.length, 0);
      await sheet.locator('[data-do=refresh]').press('Enter');
      await sheet.waitFor({ state: 'hidden' });
      assert.equal(await button('compactReview').count(), 0);
      const second = create();
      await p.reload();
      await p.selectOption('#plans', second);
      await open();
      await press('confirm');
      await button('start').waitFor();
      assert.equal(engine.host.count(), 0);
      assert.equal(engine.view(second).approvals.length, 1);
      await press('start');
      await button('accept').waitFor();
      assert.equal(engine.host.count(), 1);
      await press('accept');
      await sheet.locator('.receipt').waitFor();
      await fit();
      await press('doAccept');
      await sheet.waitFor({ state: 'hidden' });
      assert.equal(engine.view(second).rows[0].state, 'accepted');
      const third = create();
      await p.reload();
      await p.selectOption('#plans', third);
      await p.setViewportSize({ width: 1360, height: 900 });
      await open();
      await press('confirmRun');
      await button('accept').waitFor();
      assert.equal(engine.view(third).approvals.length, 1);
      assert.equal(engine.host.count(), 2);
      const scopePlan = engine.create({
        host,
        draft: {
          goal: '核对证据',
          tasks: [{ id: 'A', title: '评估迁移兼容证据', kind: 'review', reviewScope: 'facts' }],
        },
      });
      await p.reload();
      await p.selectOption('#plans', scopePlan);
      await p.setViewportSize({ width: 390, height: 844 });
      await p.check('[data-pick="A"]');
      await press('review');
      const list = sheet.locator('.scope-summary');
      await list.waitFor();
      assert.match(await list.innerText(), /列出已知事实.*负责人裁定/s);
      assert.match(await list.innerText(), /一份文件可以包含多条证据.*保留迁后新增修改/s);
      await fit();
      await press('confirmRun');
      await button('accept').waitFor();
      await press('accept');
      await list.waitFor();
      assert.match(await list.innerText(), /证据条目/);
      await fit();
      assert.equal(engine.host.count(), 3);
      assert.deepEqual(errors, []);
      console.log(
        'PASS',
        host,
        '390 / 1360 · 键盘快速核对、完整入口、跨页过期、仅确认、确认并模拟、审批与验收的审阅范围，外部请求 0',
      );
    } catch (err) {
      console.error(host, errors, api.slice(-8), (await p.innerText('body')).slice(-450));
      throw err;
    } finally {
      await p.close();
      await panel.close();
      engine.close();
      box.remove();
    }
  }
} finally {
  await browser.close();
}
