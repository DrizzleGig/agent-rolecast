import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { isolated } from '../p0/process.mjs';
import { lab } from '../p0/wire.mjs';
import { configure, exe } from '../p0/codex.mjs';
const base = process.argv.includes('--installed')
  ? '../.p90/package-smoke/node_modules/agent-rolecast/'
  : '../';
const { startPanel } = await import(base + 'review/server.mjs');
const { inbox } = await import(base + 'review/inbox.mjs');

mkdirSync('.p90', { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const line = '墨页，草稿的新家。';
const errors = [];
try {
  for (const host of ['codex', 'dsh']) {
    if (process.argv[2] && ['codex', 'dsh'].includes(process.argv[2]) && host !== process.argv[2])
      continue;
    try {
      const payloads = [];
      await isolated('p90-panel-' + host, async (ctx) =>
        lab(
          host === 'codex' ? 'responses' : 'messages',
          ({ rec, n, body }) => {
            payloads.push(JSON.stringify(body));
            return n === 2
              ? { replyModel: rec.model, tool: 'rolecast_check', args: { plugin: 'P1', text: line } }
              : { replyModel: rec.model, text: n === 1 ? '已确认的受众星河' : line };
          },
          async (url, requests) => {
            const home = join(ctx.home, 'ledger'),
              project = ctx.cwd,
              dshHome = join(ctx.home, 'dsh');
            if (host === 'codex') await configure(ctx, url, { hooks: false, retries: 0 });
            const dir = join(host === 'codex' ? ctx.env.CODEX_HOME : dshHome, 'skills', 'brand-guide');
            mkdirSync(dir, { recursive: true });
            writeFileSync(
              join(dir, 'SKILL.md'),
              '---\nname: brand-guide\ndescription: 本项目品牌写作规范\n---\n品牌名保留原样，只写一行。',
            );
            const open = () =>
              startPanel({
                home,
                project,
                ...(host === 'codex'
                  ? { codex: true, fixture: ctx, executable: exe }
                  : {
                      dsh: true,
                      provider: 'deepseek-official',
                      models: ['deepseek-flash'],
                      fixture: { url },
                      capabilityOptions: { dshHome, agentsHome: join(ctx.home, 'agents') },
                    }),
              });
            let server = await open();
            const page = await browser.newPage({
              viewport: { width: host === 'codex' ? 1380 : 390, height: 950 },
            });
            const uncaught = [];
            page.setDefaultTimeout(15000);
            page.on('pageerror', (e) => uncaught.push(e.message));
            await page.route('**/*', (r) =>
              new URL(r.request().url()).origin === server.origin ? r.continue() : r.abort(),
            );
            const act = (name) =>
              page
                .locator('[data-do="' + name + '"]:visible')
                .first()
                .click();
            const local = (name) =>
              page
                .locator('#sheet [data-cap-action="' + name + '"]:visible')
                .first()
                .click();
            const waitFor = async (name, fn) => {
              const res = page.waitForResponse((r) => r.url() === server.origin + '/api/' + name);
              const [value] = await Promise.all([res, fn()]);
              assert.ok(value.ok(), JSON.stringify(await value.json()).slice(0, 120));
              return value.json();
            };
            const close = () => page.locator('#sheet').waitFor({ state: 'hidden' });
            const fit = async () =>
              assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
            const capture = async (name) =>
              page.screenshot({
                path: '.p90/' + host + '-' + name + '.png',
                fullPage: !(await page.locator('#sheet[open]').count()),
              });
            try {
              await page.goto(server.url);
              const studio = (name) =>
                page
                  .locator('[data-studio="' + name + '"]:visible:enabled')
                  .first()
                  .click();
              const tab = (n) => page.click('[data-ws-tab="' + n + '"]');
              const fill = (k, v) => page.fill('#ws-' + k, v);
              const title = '为墨页写一条产品标语';
              await page.fill('#role-title', title);
              await act('studio');
              await fill('name', '品牌主笔');
              await fill('keywords', '产品标语，品牌故事');
              page.once('dialog', (dialog) => dialog.dismiss());
              await page.keyboard.press('Escape');
              assert.equal(await page.inputValue('#ws-name'), '品牌主笔');
              assert.ok(await page.isVisible('#sheet[open]'));
              await fill('audience', '第一次使用写作软件的作者');
              await fill('style', '温和简练，每句只讲一件事');
              await capture('studio');
              await fit();
              await tab(1);
              const effort = host === 'codex' ? 'low' : 'high';
              await page.selectOption('#ws-' + host + '-effort', effort);
              await waitFor('extensions', () => local('toggle'));
              await page.selectOption('#sheet [aria-label="绑定 brand-guide"]', 'required');
              await page.selectOption('#sheet [aria-label="绑定 短文案检查"]', 'required');
              await capture('skills');
              await tab(2);
              await studio('add');
              await page.fill('[data-stage="1"] [data-key=name]', '确定受众');
              await page.fill(
                '[data-stage="1"] [data-key=instruction]',
                '给出目标人群及其最关注的问题。',
              );
              await studio('up');
              await page.check('[data-stage="1"] [data-key=carry]');
              await page.locator('.ws-main').evaluate((node) => (node.scrollTop = 0));
              await capture('workflow');
              await fit();
              await tab(3);
              await fill('required', '墨页');
              await fill('max', '36');
              await page.check('#ws-no-links');
              await page.click('.ws-main details summary');
              await fill('sample', '不合格');
              await studio('test');
              assert.doesNotMatch(await page.innerText('#ws-result'), /通过/);
              await fill('sample', line);
              await studio('test');
              assert.match(await page.innerText('#ws-result'), /通过/);
              await capture('acceptance');
              const ref = await waitFor('saveStudio', () => studio('save'));
              await close();
              assert.equal(await page.inputValue('#role-title'), title);
              const box = inbox({ home, project, dsh: host === 'dsh' });
              const b = box.prepare({ assignment: { title } });
              assert.equal(b.rows.length, 2);
              assert.equal(b.rows[1].boundCount, 2);
              assert.equal(b.rows[0].effort, effort);
              assert.equal(b.rows[1].effort, effort);
              assert.ok(!JSON.stringify(b).includes('brand-guide'));
              await server.close();
              server = await open();
              await page.goto(server.url);
              await page.fill('#role-title', title);
              assert.equal(
                await page.locator('[data-role="' + ref + '"]').getAttribute('aria-pressed'),
                'true',
              );
              await capture('picker');
              const v = await waitFor('view', () => act('assignRole'));
              assert.equal(v.rows.length, 2);
              assert.deepEqual(v.rows[1].contract.receiveFrom, ['T1']);
              for (const r of v.rows) assert.deepEqual(r.contract.blocked, []);
              assert.equal(v.rows[0].contract.extensions, undefined);
              assert.equal(v.rows[1].contract.extensions.items.length, 2);
              await act('all');
              await act('review');
              await page.check('#ack-live');
              await page.check('#ack-extensions');
              await act('confirmRun');
              await close();
              for (let i = 0; i < 2; i++) {
                if (i) await act('start');
                await act('accept');
                if (!i) assert.equal(requests.length, 1);
                else assert.match(await page.innerText('#sheet .cap-summary'), /调用 1 次/);
                await act('doAccept');
                await close();
              }
              assert.equal(requests.length, 3);
              assert.ok(!payloads[0].includes('品牌名保留原样'));
              assert.ok(
                payloads[1].includes('品牌名保留原样') && payloads[1].includes('已确认的受众星河'),
              );
              assert.match(await page.innerText('[data-task=T2]'), /已验收/);
              await act('studio');
              await fill('name', '品牌主笔修订');
              const revised = await waitFor('saveStudio', () => studio('save'));
              assert.ok(revised.endsWith('@2'));
              await page.locator('#sheet .role-picker').waitFor();
              await act('close');
              assert.match(await page.innerText('[data-task=T2]'), /品牌主笔 ·|品牌主笔\s/);
              await act('studio');
              await studio('copy');
              assert.equal(await page.inputValue('#ws-name'), '品牌主笔修订 副本');
              const duplicate = await waitFor('saveStudio', () => studio('save'));
              assert.ok(duplicate.endsWith('@1') && duplicate !== ref);
              await page.locator('#sheet .role-picker').waitFor();
              await page.locator('#sheet [data-do=studio][data-id="' + duplicate + '"]').click();
              page.once('dialog', (dialog) => dialog.accept());
              const archived = await waitFor('archiveStudio', () => studio('archive'));
              assert.ok(archived.endsWith('@2'));
              await page.locator('#sheet .role-picker').waitFor();
              assert.equal(await page.locator('#sheet [data-role="' + duplicate + '"]').count(), 0);
              await act('close');
              await act('studio');
              await page.click('.ws-library details summary');
              await page.click('[data-ref="' + archived + '"]');
              assert.ok(await page.isDisabled('[data-studio=save]'));
              page.once('dialog', (dialog) => dialog.accept());
              const restored = await waitFor('archiveStudio', () => studio('archive'));
              assert.ok(restored.endsWith('@3'));
              await page.locator('#sheet [data-role="' + restored + '"]').waitFor();
              await act('close');
              assert.deepEqual(uncaught, []);
              console.log(
                'PASS',
                host,
                'Edge 身份工作室、插件与 Skill、排序、验收、重启、双段交接、版本隔离及收件箱',
              );
            } catch (e) {
              console.error(
                'FAIL',
                host,
                e.message.slice(0, 350),
                uncaught,
                requests.length,
                (await page.innerText('body')).slice(-360),
              );
              await capture('failure');
              throw e;
            } finally {
              await page.close();
              await server.close();
            }
          },
        ),
      );
    } catch (e) {
      errors.push(e);
      console.error(e.stack?.slice(0, 560));
    }
  }
} finally {
  await browser.close();
}
if (errors.length) process.exitCode = 1;
