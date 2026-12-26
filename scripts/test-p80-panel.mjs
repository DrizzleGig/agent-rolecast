import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { isolated } from '../p0/process.mjs';
import { lab } from '../p0/wire.mjs';
import { configure, exe } from '../p0/codex.mjs';
const base = process.argv.includes('--installed')
  ? '../.p130/package-smoke/node_modules/agent-rolecast/'
  : '../';
const { startPanel } = await import(base + 'review/server.mjs');
const { inbox } = await import(base + 'review/inbox.mjs');

mkdirSync('.p80', { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const line = '墨页，草稿的新家。';
const errors = [];
try {
  for (const host of ['codex', 'dsh']) {
    try {
      await isolated('p80-panel-' + host, async (ctx) =>
        lab(
          host === 'codex' ? 'responses' : 'messages',
          ({ rec, n }) =>
            n === 1
              ? { replyModel: rec.model, tool: 'rolecast_check', args: { plugin: 'P1', text: line } }
              : { replyModel: rec.model, text: line },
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
            page.setDefaultTimeout(60000);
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
                .locator('[data-cap-action="' + name + '"]:visible')
                .first()
                .click();
            const summary = page.locator('[data-task=T1] .cap-summary');
            const waitFor = async (name, fn) => {
              const res = page.waitForResponse((r) => r.url() === server.origin + '/api/' + name);
              await fn();
              const value = await res;
              assert.ok(value.ok(), JSON.stringify(await value.json()).slice(0, 120));
              return value.json();
            };
            const close = () => page.locator('#sheet').waitFor({ state: 'hidden' });
            const fit = async () =>
              assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
            const capture = (name) =>
              page.screenshot({ path: '.p80/' + host + '-' + name + '.png', fullPage: true });
            try {
              await page.goto(server.url);
              await page.fill('#role-title', '给墨页写一句首页文案');
              await waitFor('extensions', () => local('toggle'));
              await page.locator('[aria-label="按来源筛选"]').selectOption('user');
              await page.locator('.cap-item [data-cap-preview]').first().click();
              assert.match(await page.innerText('.cap-item pre'), /品牌名保留原样/);
              await page.selectOption('[aria-label="绑定 brand-guide"]', 'required');
              await page.selectOption('[aria-label="按来源筛选"]', '');
              await page.selectOption('[aria-label="绑定 短文案检查"]', 'required');
              await waitFor('saveExtensions', () => local('save'));
              await fit();
              await capture('bindings');
              await page.click('[data-role=editor]');
              assert.equal(await page.innerText('.cap-count'), '未绑定');
              await page.click('[data-role=writer]');
              assert.match(await page.innerText('.cap-count'), /2 项必需/);
              const box = inbox({ home, project, dsh: host === 'dsh' });
              const b = box.prepare({ assignment: { title: '为墨页写一条宣传文案', role: 'writer' } });
              assert.equal(b.rows[0].boundCount, 2);
              assert.equal(box.read(b.id).roles['draft/writer'].bindings.length, 2);
              assert.ok(!JSON.stringify(b).includes('brand-guide'));
              await server.close();
              server = await open();
              await page.goto(server.url);
              await page.fill('#role-title', '给墨页写一句首页文案');
              assert.match(await page.innerText('.cap-count'), /2 项必需/);
              await act('assignRole');
              await summary.waitFor();
              assert.match(await summary.innerText(), /brand-guide/);
              await act('capEdit');
              await page.selectOption('#sheet [aria-label="绑定 brand-guide"]', 'optional');
              await act('applyCaps');
              await act('save');
              await close();
              assert.match(await summary.innerText(), /brand-guide · 可选/);
              await act('all');
              await act('review');
              await page
                .locator('#sheet .cap-evidence')
                .filter({ hasText: 'brand-guide' })
                .locator('[data-do=capPreview]')
                .click();
              assert.match(await page.innerText('#sheet .cap-evidence pre'), /品牌名保留原样/);
              await page.check('#ack-live');
              await act('confirmRun');
              assert.match(await page.innerText('#error'), /Skill/);
              assert.equal(requests.length, 0);
              await page.check('#ack-extensions');
              await act('confirmRun');
              await close();
              await act('accept');
              const sheet = page.locator('#sheet .cap-summary');
              assert.match(await sheet.innerText(), /正文已发送/);
              assert.match(await sheet.innerText(), /调用 1 次，1 次通过/);
              await fit();
              await capture('receipt');
              await act('doAccept');
              await close();
              assert.match(await page.innerText('[data-task=T1]'), /已验收/);
              await act('inbox');
              await act('proposal');
              assert.deepEqual(
                JSON.parse(await page.inputValue('#source')).roles['draft/writer'].bindings,
                box.read(b.id).roles['draft/writer'].bindings,
              );
              await act('create');
              await close();
              await page
                .locator('[data-task=T1] .cap-summary')
                .filter({ hasText: 'brand-guide · 必需' })
                .waitFor();
              assert.equal(requests.length, 2);
              assert.deepEqual(uncaught, []);
              console.log(
                'PASS',
                host,
                'Edge · 发现、筛选、预览、重启恢复默认、收件箱、修订、单独授权、调用和验收',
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
