import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { sandbox, authorize } from '../test/review-helpers.mjs';
import { Engine } from '../review/engine.mjs';
import { startPanel } from '../review/server.mjs';

const sample = (host) => {
  const models = { codex: 'gpt-6.2-sol', dsh: 'deepseek-flash' },
    other = host === 'codex' ? 'dsh' : 'codex';
  return {
    host,
    draft: {
      goal: '核实离线任务 <img src=x>',
      preference: 'balanced',
      rolePolicies: { editor: { routes: { [host]: { model: models[host] } } } },
      tasks: [
        { id: 'A', title: '核对资料', kind: 'document' },
        {
          id: 'B',
          title: '整理摘要',
          kind: 'document',
          policy: {
            control: 'dispatch',
            routes: {
              [host]: { model: models[host], effort: 'high', preferEffort: 'low' },
              [other]: { model: models[other], effort: 'low' },
            },
          },
        },
        { id: 'C', title: '填写标题', kind: 'document' },
        { id: 'D', title: '汇总结果', kind: 'document', dependsOn: ['B'], receiveFrom: ['B'] },
        { id: 'E', title: '核对末尾', kind: 'document', dependsOn: ['B'], receiveFrom: [] },
      ],
    },
    budget: { unit: 'tokens', action: 'pause', tokenLine: 100000, startLimit: 9 },
  };
};

const browser = await chromium.launch(
  process.env.BROWSER_BIN ? { executablePath: process.env.BROWSER_BIN } : { channel: 'chrome' },
);
try {
  for (const [host, width] of [
    ['codex', 390],
    ['dsh', 1360],
  ]) {
    const box = sandbox();
    const engine = new Engine(box);
    const id = engine.create(sample(host));
    const panel = await startPanel(box);
    const p = await browser.newPage({ viewport: { width, height: 850 } });
    const errors = [],
      actions = [];
    const view = () => engine.view(id);
    p.setDefaultTimeout(6500);
    p.on('pageerror', (e) => errors.push(e.message));
    await p.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.origin !== panel.origin) {
        errors.push(u.origin);
        return r.abort();
      }
      if (u.pathname.startsWith('/api/')) actions.push(u.pathname.slice(5));
      return r.continue();
    });
    const find = (a, id, root = p) =>
      root.locator(`[data-do="${a}"]${id ? '[data-id="' + id + '"]' : ''}`);
    const click = (a, id, root) => find(a, id, root).click();
    const sheet = p.locator('#sheet');
    const fit = async () =>
      assert.deepEqual(
        await p.evaluate(() =>
          [
            document.documentElement,
            document.querySelector('#sheet .content'),
            ...document.querySelectorAll('.review-item,.receipt > div'),
          ]
            .filter((el) => el && el.scrollWidth > el.clientWidth + 1)
            .map((el) => el.className || el.tagName),
        ),
        [],
      );
    const shot = async (name) => {
      if (process.env.P76_SCREENSHOTS)
        await p.screenshot({ path: '.p78/' + name + '-' + width + '.png' });
    };
    const close = async () => {
      await p.keyboard.press('Escape');
      await sheet.waitFor({ state: 'hidden' });
    };
    const values = () => p.locator('#model,#effort').evaluateAll((els) => els.map((el) => el.value));
    const noApproval = () => {
      assert.deepEqual(
        actions.filter((x) => ['confirm', 'start', 'adopt', 'accept', 'reconcile'].includes(x)),
        [],
      );
      assert.equal(engine.host.count(), 0);
    };
    try {
      await p.goto(panel.url);
      for (const task of ['A', 'B', 'D', 'E']) await p.check('[data-pick="' + task + '"]');
      await click('review');
      const regular = sheet.locator('.regular > .review-more');
      await find('confirm').waitFor();
      assert.deepEqual(
        await sheet.locator('[data-review]').evaluateAll((els) => els.map((el) => el.dataset.review)),
        ['B', 'D', 'A', 'E'],
      );
      assert.match(await sheet.innerText(), /优先核对 2 项/);
      assert.match(await sheet.locator('[data-review=E]').innerText(), /只等待验收[\s\S]*接收来源 · 无/);
      assert.match(await sheet.locator('[data-review=D]').innerText(), /交接内容[\s\S]*接收来源 · B/);
      assert.match(await sheet.locator('[data-review=A]').innerText(), /放行预留/);
      assert.equal(await regular.count(), 2);
      assert.equal(await sheet.locator('.regular > details[open]').count(), 0);
      await fit();
      await shot('review');
      await find('jumpReview', 'B').press('Enter');
      assert.equal(await p.evaluate(() => document.activeElement.dataset.review), 'B');
      await shot('priority');
      assert.equal(await sheet.locator('.quick-index details button').count(), 2);
      await sheet.locator('.quick-index summary').press('Enter');
      await find('jumpReview', 'E').press('Enter');
      assert.equal(await p.evaluate(() => document.activeElement.dataset.review), 'E');
      await fit();
      await find('expandReview').press('Enter');
      assert.equal(await sheet.locator('.regular > details[open]').count(), 2);
      await fit();
      await click('expandReview');
      assert.equal(await sheet.locator('.regular > details[open]').count(), 0);
      await find('reviewEdit', 'B').press('Enter');
      assert.equal(await find('confirm').count(), 0);
      const expected = sample(host).draft.tasks[1].policy.routes[host];
      const buttons = [expected.model, expected.effort];
      assert.deepEqual(await values(), buttons);
      await p.fill('#title', '草稿中的新标题');
      await p.focus('#restore-route');
      await p.keyboard.press('Enter');
      assert.equal(await p.evaluate(() => document.activeElement.id), 'undo-route');
      assert.deepEqual(await values(), ['', '']);
      assert.equal(await p.inputValue('#title'), '草稿中的新标题');
      await fit();
      await shot('restore');
      await p.keyboard.press('Enter');
      assert.deepEqual(await values(), buttons);
      await p.click('#restore-route');
      await click('prepareRow', 'B');
      await find('save').waitFor();
      assert.match(await sheet.innerText(), /修改后[\s\S]*\/ low/);
      await fit();
      noApproval();
      assert.deepEqual(view().approvals, []);
      assert.equal(view().revision, 1);
      const [before, keep] = authorize(engine, id, ['B', 'C', 'D']);
      await click('save');
      await sheet.getByText('原页面已失效').waitFor();
      assert.equal(view().revision, 1);
      await click('refresh', null, sheet);
      await sheet.waitFor({ state: 'hidden' });
      // Another approval before opening a preview also invalidates the old editor.
      await click('edit', 'B');
      await p.click('#restore-route');
      authorize(engine, id, ['A']);
      await click('prepareRow', 'B');
      await sheet.getByText('原页面已失效').waitFor();
      assert.equal(await find('save').count(), 0);
      await click('refresh', null, sheet);
      await sheet.waitFor({ state: 'hidden' });
      const original = view();
      await click('edit', 'B');
      await p.click('#restore-route');
      await click('prepareRow', 'B');
      await find('save').waitFor();
      assert.match(await sheet.innerText(), /失效许可[\s\S]*B、D[\s\S]*保留许可[\s\S]*A、C/);
      await click('save');
      await sheet.waitFor({ state: 'hidden' });
      const after = view();
      const expectedSource = structuredClone(original.source);
      delete expectedSource.draft.tasks[1].policy.routes[host].model;
      delete expectedSource.draft.tasks[1].policy.routes[host].effort;
      assert.deepEqual(after.source, expectedSource);
      assert.equal(after.revision, 2);
      assert.equal(after.rows[1].route.model, expected.model);
      assert.equal(after.rows[1].route.effort, 'low');
      assert.equal(after.rows[1].state, 'invalidated');
      assert.equal(after.rows[2].permit.id, keep);
      assert.equal(after.rows[3].state, 'invalidated');
      assert.throws(() => engine.start(id, 2, before));
      assert.equal(after.approvals.length, 2);
      noApproval();
      await p.check('[data-pick=B]');
      await click('review');
      await find('confirm').waitFor();
      assert.match(await sheet.innerText(), /分工有变/);
      await click('confirm');
      await sheet.waitFor({ state: 'hidden' });
      assert.equal(engine.host.count(), 0);
      await click('start', 'B');
      await click('accept', 'B');
      await sheet.locator('.receipt').waitFor();
      const result = view().rows[1].run.result.text;
      assert.equal(await sheet.locator('.receipt > div:nth-child(2) pre').first().textContent(), result);
      assert.match(await sheet.innerText(), /任务约定[\s\S]*原始交付[\s\S]*核验证据/);
      await fit();
      await shot('receipt');
      assert.equal(await p.locator('img[src=x]').count(), 0);
      await close();
      assert.equal(view().rows[1].state, 'completed');
      await click('accept', 'B');
      await click('doAccept', 'B');
      await sheet.waitFor({ state: 'hidden' });
      assert.equal(view().rows[1].state, 'accepted');
      // Mock usage has no token receipt. The original token guard must still stop C.
      assert.ok(view().rows[2].budgetPauses.length);
      assert.equal(await find('start', 'C').count(), 0);
      const separate = engine.create({
        host,
        draft: { goal: '核对未知运行', tasks: [{ id: 'C', title: '独立模拟' }] },
      });
      authorize(engine, separate, ['C']);
      await p.reload();
      await p.locator('#plans').waitFor();
      await p.selectOption('#plans', separate);
      await find('start', 'C').waitFor();
      await p.selectOption('#scenario', 'noReceipt');
      await click('start', 'C');
      const card = p.locator('[data-task=C]');
      await card.getByText(/尚无确定的终态回执/).waitFor();
      assert.ok((await card.innerText()).includes(engine.view(separate).rows[0].run.id));
      assert.equal(await find('start', 'C').count(), 0);
      assert.equal(await find('accept', 'C').count(), 0);
      assert.equal(await find('reconcile', 'C').count(), 1);
      await fit();
      assert.equal(actions.filter((a) => a === 'start').length, 2);
      assert.deepEqual(errors, []);
      console.log(
        'PASS',
        host,
        width,
        'px · 优先核对、键盘撤销、跨页过期、精准失效、原稿验收、未决只对账，外部请求 0',
      );
    } catch (error) {
      console.error(errors, actions, (await p.innerText('body')).slice(-400));
      throw error;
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
