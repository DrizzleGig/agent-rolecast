import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { isolated } from '../p0/process.mjs';

const base = process.argv.includes('--installed')
  ? '../.p200/package-smoke/node_modules/agent-rolecast/'
  : '../';
const { startPanel } = await import(base + 'review/server.mjs');
const op = (name) => '[data-np="' + name + '"]';
const shot = (page, name) => page.screenshot({ path: join('.p160', name + '.png') });
const waitFor = (page, action, fn) =>
  Promise.all([page.waitForResponse((r) => r.url().endsWith('/api/' + action)), fn()]).then(
    async ([r]) => {
      const v = await r.json();
      assert.ok(r.ok(), v.message);
      return v;
    },
  );

export async function buildNatural({
  page,
  host,
  click,
  response,
  firstRef,
  secondRef,
  report,
  recheckOnly = false,
}) {
  report.stage = 'natural plan';
  await page.fill(
    '#role-title',
    '为虚构写作工具准备春季标语，包括并行请策略编辑提取两字代号、品牌主笔撰写品牌正文，最后由文档编辑汇总成稿。',
  );
  const initial = await response('previewPlan', () => click('planner'));
  assert.deepEqual(
    initial.spec.steps.map((x) => x.actor),
    [firstRef, secondRef, 'editor'],
  );
  assert.deepEqual(
    initial.spec.steps.map((x) => x.deps),
    [[], [], ['T1', 'T2']],
  );
  assert.deepEqual(
    initial.info.map((x) => x.extensions.length),
    [2, 2, 0],
  );
  assert.equal(initial.forecast.starts, 3);
  assert.deepEqual(initial.problems, []);
  assert.ok(await page.isDisabled(op('save')));
  report.plan = {
    actors: initial.info.map((x) => x.actor),
    waves: initial.info.map((x) => x.wave),
    before: initial.forecast,
  };
  const instructions = [
    '阅读指定的 audience-key Skill。首次使用第一期的两个汉字，有本轮修订要求时按新要求选择代号。调用 rolecast_check，plugin 填 P1，text 填两个汉字，检查通过后只回复这两个汉字。',
    '按指定的 rolecast-proof Skill 提取固定正文，保留标点，不加前缀。调用 rolecast_check，plugin 填 P1，text 填完整正文，通过后只回复检查过的正文。',
    '将 T1 已验收的两字代号与 T2 已验收的完整正文拼接，中间加一个全角冒号。保留所有原有标点。只回复拼接后的一行，不加任何其他内容。',
  ];
  for (const [i, text] of instructions.entries()) {
    await page.click(op('step') + '[data-i="' + i + '"]');
    await page.fill('#np-instruction', text);
    await page.fill('#np-acceptance', '仅交付本步指定内容');
  }
  const ready = await response('previewPlan', () => page.click(op('refresh')));
  assert.deepEqual(ready.problems, []);
  assert.equal(!!ready.existing, recheckOnly);
  report.plan.after = ready.forecast;
  await page.locator('#sheet .content').evaluate((el) => (el.scrollTop = 0));
  if (recheckOnly) {
    assert.equal(ready.forecast.starts, 3);
    assert.equal(ready.forecast.requests, host === 'dsh' ? 5 : null);
    await page.getByText('查看既有记录', { exact: true }).waitFor();
    await shot(page, host + '-live-recheck');
    return;
  }
  await shot(page, host + '-live-plan');
  await page.check('#np-ack');
  const view = await response('view', () => page.click(op('save')));
  assert.equal(view.runs.length, 0);
  assert.equal(view.approvals.length, 0);
  assert.equal(view.automation, null);
  assert.equal(view.source.budget.startLimit, 3);
  assert.ok(view.rows.every((r) => !r.permit && r.state === 'pending'));
  report.plan.beforeApproval = { runs: 0, permits: 0, automation: false };
  return view;
}
// Reopen only the completed fictional fixture. The browser allows preview and reads only.
async function recheck(browser, host) {
  const dir = join(import.meta.dirname, '..', '.p160', 'real-team-' + host);
  const prior = JSON.parse(readFileSync(join(dir, 'summary.json'), 'utf8'));
  assert.equal(prior.stage, 'done');
  assert.equal(prior.results.length, 3);
  const panel = await startPanel({
    home: join(dir, 'ledger'),
    project: join(dir, 'project'),
    ...(host === 'codex'
      ? { codex: true }
      : { dsh: true, models: ['deepseek-flash', 'deepseek-v4-pro'], provider: 'deepseek-account' }),
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.setDefaultTimeout(60000);
  try {
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== panel.origin) return route.abort();
      if (
        url.pathname.startsWith('/api/') &&
        !['pair', 'list', 'lookup', 'view', 'previewPlan', 'learningHints'].includes(
          url.pathname.slice(5),
        )
      )
        return route.abort();
      return route.continue();
    });
    const response = (action, fn) => waitFor(page, action, fn);
    const info = await response('list', () => page.goto(panel.url));
    assert.ok(info.live && info.host === host);
    const click = (name) =>
      page
        .locator((name === 'planner' ? '#sheet ' : '') + '[data-do="' + name + '"]:visible')
        .first()
        .click();
    const role = (name) => info.custom.find((x) => x.name === name).id;
    await click('roles');
    const report = {};
    await buildNatural({
      page,
      host,
      response,
      click,
      firstRef: role('策略编辑'),
      secondRef: role('品牌主笔'),
      report,
      recheckOnly: true,
    });
    console.log(host, report.plan.after);
    writeFileSync(join(dir, 'recheck.json'), JSON.stringify(report.plan, null, 2));
  } catch (e) {
    await shot(page, host + '-recheck-failed');
    throw e;
  } finally {
    await page.close();
    await panel.close();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  mkdirSync('.p160', { recursive: true });
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    for (const host of ['codex', 'dsh']) {
      if (process.argv.includes('--recheck')) {
        await recheck(browser, host);
        continue;
      }
      await isolated('p150-' + host, async (ctx) => {
        // Use a controlled attachment so user plugin churn cannot change the assertion.
        const home = join(ctx.home, 'ledger');
        const dir = join(home, 'plugins', 'planning-check');
        mkdirSync(dir, { recursive: true });
        const plugin = join(dir, 'rolecast.plugin.json');
        const revision = (version) =>
          writeFileSync(
            plugin,
            JSON.stringify({
              format: 'rolecast/check-v1',
              name: '规划文档校验',
              description: '仅用于本地更新日志测试',
              roles: ['editor'],
              version,
              rules: { minChars: 2 },
            }),
          );
        revision('1');
        const panel = await startPanel({
          home,
          project: ctx.cwd,
          capabilityOptions: {
            fixture: ctx,
            userHome: ctx.home,
            dshHome: ctx.env.DSH_HOME,
            agentsHome: join(ctx.home, 'agents'),
          },
        });
        const page = await browser.newPage({
          viewport: { width: host === 'codex' ? 1380 : 390, height: 940 },
        });
        const errors = [],
          requests = [];
        page.setDefaultTimeout(60000);
        page.on('pageerror', (e) => errors.push(e.message));
        page.on('request', (r) => requests.push(r.url().split('/').pop()));
        try {
          await page.route('**/*', (r) =>
            new URL(r.request().url()).origin === panel.origin ? r.continue() : r.abort(),
          );
          await page.goto(panel.url);
          await page.selectOption('#host', host);
          await page.fill(
            '#role-title',
            '为产品准备发布，包括检查代码、整理更新日志、撰写宣传文案，最后统一审核。不要实际发布。',
          );
          await shot(page, host + '-entry');
          const result = await waitFor(page, 'previewPlan', () => page.click('[data-do=planner]'));
          assert.deepEqual(
            result.info.map((x) => x.wave),
            [1, 2, 2, 3],
          );
          await page.waitForSelector('#np-actor');
          await page.click(op('step') + '[data-i="1"]');
          await page.locator('#sheet .content').evaluate((n) => (n.scrollTop = 0));
          await shot(page, host + '-plan');
          assert.ok(
            await page.evaluate(() =>
              [
                document.documentElement,
                ...document.querySelectorAll('#sheet,#sheet .content,.np,.np-grid,.np-card'),
              ].every((el) => el.scrollWidth <= el.clientWidth + 1),
            ),
          );
          assert.ok(await page.isDisabled(op('save')));
          await page.check('#np-ack');
          await page.selectOption('[data-from=T1]', 'wait');
          assert.ok(await page.isDisabled(op('save')));
          assert.equal(await page.isChecked('#np-ack'), false);
          await page.fill('[data-limit=maxParallel]', '1');
          await page.fill('[data-limit=tokenLine]', '1');
          const check = page.locator('.np-cap').filter({ hasText: '规划文档校验' });
          await check.locator(op('inspect')).click();
          await check.locator('pre').waitFor();
          await check.locator('[data-extra]').check();
          const adjusted = await waitFor(page, 'previewPlan', () => page.click(op('refresh')));
          assert.equal(adjusted.spec.steps[1].extra.length, 1);
          assert.ok(adjusted.notices.some((v) => v.includes('暂停') || v.includes('Token')));
          assert.deepEqual(
            adjusted.info.map((x) => x.wave),
            [1, 2, 3, 4],
          );
          await page.click(op('add'));
          await page.click(op('remove'));
          await page.fill('[data-limit=tokenLine]', '');
          const ready = await waitFor(page, 'previewPlan', () => page.click(op('refresh')));
          assert.equal(ready.forecast.starts, 4);
          await page.check('#np-ack');
          revision('2');
          const [blocked] = await Promise.all([
            page.waitForResponse((r) => r.url().endsWith('/api/savePlanned')),
            page.click(op('save')),
          ]);
          assert.equal(blocked.status(), 409);
          assert.equal((await blocked.json()).code, 'EXTENSION_CHANGED');
          await page.locator('#np-status').filter({ hasText: '能力缺失' }).waitFor();
          assert.ok(await page.isDisabled(op('save')));
          assert.equal(await page.isChecked('#np-ack'), false);
          assert.ok(!requests.includes('view'));
          revision('1');
          await waitFor(page, 'previewPlan', () => page.click(op('refresh')));
          await page.check('#np-ack');
          const view = await waitFor(page, 'view', () =>
            waitFor(page, 'savePlanned', () => page.click(op('save'))),
          );
          assert.deepEqual(view.rows[1].contract.receiveFrom, []);
          assert.equal(view.rows[1].contract.extensions.items.length, 1);
          assert.equal(view.runs.length, 0);
          assert.equal(view.approvals.length, 0);
          assert.ok(
            !requests.some((op) =>
              ['review', 'confirm', 'grantAuto', 'start', 'saveExtensions', 'saveTeam'].includes(op),
            ),
          );
          assert.deepEqual(errors, []);
          console.log(
            'PASS',
            host,
            'Edge plan, edit, capability preview, budget guard, changed plugin blocked, draft without grants',
          );
        } catch (e) {
          console.error(errors, requests.slice(-8));
          await shot(page, host + '-planning-error');
          throw e;
        } finally {
          await page.close();
          await panel.close();
        }
      });
    }
  } finally {
    await browser.close();
  }
}
