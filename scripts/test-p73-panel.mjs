import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { startPanel } from '../review/server.mjs';
import { Engine } from '../review/engine.mjs';
import { DSHEngine } from '../dsh/engine.mjs';
import { isolated, repo } from '../p0/process.mjs';
import { lab } from '../p0/wire.mjs';
import { manual, permit } from '../test/p71-helpers.mjs';

const browser = await chromium.launch({
  headless: true,
  ...(process.env.BROWSER_BIN ? { executablePath: process.env.BROWSER_BIN } : { channel: 'chrome' }),
  args: ['--disable-background-networking'],
});
const messages = [],
  actions = [];
async function open(server) {
  const p = await browser.newPage({ viewport: { width: 1360, height: 968 } });
  p.setDefaultTimeout(7000);
  p.on('pageerror', (err) => messages.push(err.message));
  await p.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.origin !== server.origin) {
      messages.push(u.origin);
      return route.abort();
    }
    if (u.pathname.startsWith('/api/')) actions.push(u.pathname.slice(5));
    return route.continue();
  });
  await p.goto(server.url);
  const button = (action, id) =>
    p.locator('[data-do="' + action + '"]' + (id ? '[data-id="' + id + '"]' : '')).first();
  const press = async (action, id) => {
    const el = button(action, id);
    await el.focus();
    await el.press('Enter');
  };
  const fit = async () =>
    assert.ok(
      await p.evaluate(() =>
        [
          document.documentElement,
          document.querySelector('#sheet .content'),
          document.querySelector('#sheet footer'),
        ]
          .filter((x) => x && x.clientWidth)
          .every((el) => el.scrollWidth <= el.clientWidth + 1),
      ),
      '不应横向溢出',
    );
  const narrow = async () => {
    await p.setViewportSize({ width: 390, height: 844 });
    await fit();
  };
  const sheet = p.locator('#sheet');
  const find = async (text, root = '#sheet') =>
    p.locator(root).getByText(text, { exact: false }).first().waitFor();
  const capture = async (name) => {
    if (process.env.P73_SCREENSHOTS) {
      mkdirSync(join(repo, '.p73'), { recursive: true });
      await p.screenshot({ path: join(repo, '.p73', name + '.png') });
    }
  };
  return { p, press, find, fit, narrow, button, sheet, capture };
}
try {
  await isolated('p73-ui', async (ctx) => {
    const temp = { home: join(ctx.home, 'local'), project: ctx.cwd };
    const server = await startPanel(temp);
    try {
      const { p, press, find, fit, narrow, button, sheet, capture } = await open(server);
      await press('demo');
      await find('当前方案与插件推荐', 'main');
      await press('compare');
      await p.selectOption('#compare-pref', 'economy');
      await press('compareRun');
      await find('插件推荐相对当前方案');
      const pick = p.locator('[data-adopt="T4"]');
      assert.equal(await pick.inputValue(), '');
      assert.ok(await button('previewPicks').isDisabled());
      await fit();
      await capture('choices-wide');
      await pick.focus();
      await pick.press('End');
      await pick.press('Enter');
      if ((await pick.inputValue()) !== 'recommended') await pick.selectOption('recommended');
      await narrow();
      assert.ok(await button('previewPicks').isEnabled());
      await press('previewPicks');
      await find('保留原偏好');
      await find('gpt-6-luna');
      await fit();
      await press('backPicks');
      assert.equal(await pick.inputValue(), 'recommended');
      await press('previewPicks');
      await press('save');
      await find('版本 2', 'main');
      assert.equal(actions.filter((x) => x === 'adopt').length, 1);
      await press('edit', 'T2');
      await p.selectOption('#verification', 'independent');
      await press('prepareRow', 'T2');
      await find('本地交付规范');
      await fit();
      await press('close');
      await press('new');
      await p.fill(
        '#source',
        JSON.stringify({
          goal: '能力核对',
          tasks: [
            { id: 'X', title: '执行回归测试', tools: ['test'], kind: 'build' },
            { id: 'Y', title: '评估迁移兼容证据' },
          ],
        }),
      );
      await press('create');
      await find('不能执行回归测试', 'main');
      assert.ok(await p.locator('[data-pick=X]').isDisabled());
      await press('edit', 'X');
      await p.selectOption('#verification', 'draft');
      await press('prepareRow', 'X');
      await find('只交测试草稿');
      await press('save');
      await find('版本 2', 'main');
      await press('edit', 'Y');
      await p.selectOption('#review-scope', 'facts');
      await press('prepareRow', 'Y');
      await find('最小补证步骤');
      await fit();
      await press('close');
      await p.locator('[data-pick=X]').press('Space');
      await press('review');
      await find('同类可靠计时不足');
      await find('无终端');
      await fit();
      await capture('confirm-narrow');
      await press('close');
      await press('new');
      await p.fill(
        '#source',
        JSON.stringify({
          goal: '摘录风险',
          tasks: [
            { id: 'P', title: '人工核实', method: 'manual' },
            { id: 'X', title: '文档', dependsOn: ['P'] },
          ],
        }),
      );
      await press('create');
      await press('manual', 'P');
      await p.fill('#manual-text', '事实 F1\n未验证 F2\n~~~js\n示例\n~~~');
      await p.check('#manual-ack');
      await press('doManual', 'P');
      await button('manual', 'P').waitFor({ state: 'detached' });
      await press('context', 'X');
      await p.selectOption('#ctx-mode', 'excerpt');
      await p.check('[name=crop]');
      await p.check('[name=line][value="1"]');
      await press('previewContext', 'X');
      await find('遗漏来源编号 F2');
      await find('限制说明有删节');
      await find('代码围栏');
      await p.locator('.excerpt-review summary').first().press('Enter');
      await find('未验证 F2');
      await p.locator('.excerpt-review summary').first().press('Enter');
      await p.waitForFunction(() => !document.querySelector('#sheet').textContent.includes('未验证 F2'));
      await fit();
      await press('close');
      const db = new Engine(temp);
      const blocked = db.create({
        host: 'codex',
        budget: {
          startLimit: 1,
          unit: 'credits',
          rates: {
            'gpt-6.3-astra': { input: 200, output: 1000 },
            'gpt-6.2-sol': { input: 50, output: 250 },
          },
        },
        draft: {
          goal: '名额不足',
          tasks: [
            { id: 'A', title: '文档' },
            { id: 'B', title: '文档' },
          ],
        },
      });
      db.close();
      await press('refresh');
      await p.locator('#plans option[value="' + blocked + '"]').waitFor({ state: 'attached' });
      await p.selectOption('#plans', blocked);
      await p.locator('[data-task=A]').waitFor();
      await press('compare');
      await p.selectOption('#batch-route', 'gpt-6.3-astra|max');
      await press('compareRun');
      await find('启动名额不足');
      assert.doesNotMatch(await sheet.textContent(), /预计节省/);
      await p.selectOption('[data-adopt=A]', 'manual');
      await press('previewPicks');
      await find('启动名额不足');
      assert.ok(await button('save').isDisabled());
      await fit();
      await p.close();
    } finally {
      await server.close();
    }
  });
  await isolated('p73-recovery', (ctx) =>
    lab(
      'messages',
      () => assert.fail('未启动不能请求'),
      async (url, requests) => {
        const options = {
          home: join(ctx.home, 'ledger'),
          project: ctx.cwd,
          dsh: true,
          fixture: { url },
          models: ['deepseek-flash'],
          provider: 'deepseek-official',
        };
        const a = new DSHEngine(options, {
          account: 'none',
          binding: 'synthetic-before',
          scope: 'fixture',
          provider: 'deepseek-official',
          version: '0.3.0-rc.3',
          models: [{ model: 'deepseek-flash', efforts: ['low', 'high'], context: 16384 }],
        });
        try {
          const old = a.create({
            host: 'dsh',
            draft: {
              goal: '跨绑定',
              tasks: [
                { id: 'P', title: '原始', method: 'manual' },
                { id: 'D', title: '更新文档', dependsOn: ['P'] },
              ],
            },
          });
          manual(a, old, 'P', 'DO_NOT_MIGRATE');
          permit(a, old, 'D');
        } finally {
          a.close();
        }
        const server = await startPanel(options);
        try {
          const { p, press, find, fit, narrow, button, sheet, capture } = await open(server);
          await find('原分工只读', 'main');
          assert.ok(await p.locator('[data-pick=D]').isDisabled());
          assert.equal(await button('start', 'D').count(), 0);
          await fit();
          await capture('binding-wide');
          await press('recovery');
          assert.equal(await sheet.locator('[data-recover]').count(), 1);
          assert.ok(await button('previewRecovery').isDisabled());
          await p.locator('[data-recover="D"]').press('Space');
          await press('previewRecovery');
          await find('需重新提交验收');
          await narrow();
          assert.doesNotMatch(await sheet.textContent(), /DO_NOT_MIGRATE/);
          assert.ok(await button('recoverDraft').isDisabled());
          await p.locator('#ack-recovery').press('Space');
          await press('recoverDraft');
          await button('manual', 'P').waitFor();
          assert.doesNotMatch(await p.innerText('main'), /DO_NOT_MIGRATE/);
          await p.locator('[data-pick=D]').press('Space');
          await press('review');
          await find('真实额度');
          await find('预装材料');
          await find('当前账号');
          assert.equal(await p.locator('#ack-live').isChecked(), false);
          assert.equal(await button('confirmRun').count(), 0);
          await fit();
          await capture('real-narrow');
          assert.equal(requests.length, 0);
          await p.close();
        } finally {
          await server.close();
        }
      },
    ),
  );
  assert.deepEqual(messages, []);
  for (const action of ['confirm', 'start', 'resume', 'assess'])
    assert.ok(!actions.includes(action), action);
  console.log(
    'PASS Chrome 1360/390 键盘、单项采纳与回退、超额无节省、能力、摘录提示、绑定重建与真实额度勾选，模型请求 0',
  );
} finally {
  await browser.close();
}
