// Installed clients + disposable providers. No personal accounts or project files.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { isolated } from '../p0/process.mjs';
import { lab } from '../p0/wire.mjs';
import { configure, exe } from '../p0/codex.mjs';
import { startPanel } from '../review/server.mjs';

const path = 'docs/README.md',
  content = '# 草稿\n\n仅供本地核对。';
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const failures = [];
try {
  for (const host of ['codex', 'dsh']) {
    try {
      await isolated('p714-files-' + host, async (ctx) =>
        lab(
          host === 'codex' ? 'responses' : 'messages',
          ({ rec, n }) =>
            n === 1
              ? { replyModel: rec.model, tool: 'stage_file', args: { path, content } }
              : { replyModel: rec.model, text: '完成说明' },
          async (url, requests) => {
            assert.equal(new URL(url).hostname, '127.0.0.1');
            if (host === 'codex') await configure(ctx, url, { hooks: false, retries: 0 });
            const server = await startPanel({
              home: join(ctx.home, 'ledger'),
              project: ctx.cwd,
              ...(host === 'codex'
                ? { codex: true, executable: exe, fixture: ctx }
                : {
                    dsh: true,
                    fixture: { url },
                    provider: 'deepseek-official',
                    models: ['deepseek-flash'],
                  }),
            });
            const page = await browser.newPage({
              viewport: { width: 1360, height: 860 },
              acceptDownloads: true,
            });
            page.setDefaultTimeout(90000);
            const act = (name) =>
              page
                .locator('[data-do="' + name + '"]:visible')
                .first()
                .click();
            const close = () => page.locator('#sheet').waitFor({ state: 'hidden' });
            const errors = [];
            page.on('pageerror', (e) => errors.push(e.message));
            await page.route('**/*', (r) =>
              new URL(r.request().url()).origin === server.origin ? r.continue() : r.abort(),
            );
            try {
              await page.goto(server.url);
              for (const deliver of [true, false]) {
                if (!deliver) await act('roles');
                await page.fill('#role-title', deliver ? '撰写 README 文档' : '撰写另一份 README 文档');
                await page.click('.role-files summary');
                await page.fill('#role-required', path);
                await page.fill('#role-optional', 'notes.md');
                await act('assignRole');
                await close();
                await act('all');
                await act('review');
                await page.check('#ack-live');
                await act('confirmRun');
                await close();
                await act('accept');
                const panel = page.locator('#sheet');
                const text = await panel.innerText();
                assert.match(text, /可选[\s\S]*notes\.md/);
                assert.equal(await panel.locator('[data-do=doAccept]').isDisabled(), !deliver);
                if (deliver) {
                  const download = page.waitForEvent('download');
                  await act('exportDraft');
                  const item = await download;
                  assert.match(item.suggestedFilename(), /^待核验-.*\.json$/);
                  const body = JSON.parse(await readFile(await item.path(), 'utf8'));
                  assert.equal(body.status, '待核验');
                  assert.ok(body.run && body.resultHash);
                  assert.deepEqual(body.files, [
                    { path, content, sha256: createHash('sha256').update(content).digest('hex') },
                  ]);
                  assert.equal(requests.length, 2);
                  await act('doAccept');
                  await close();
                  assert.match(await page.innerText('[data-task=T1]'), /已验收/);
                } else {
                  assert.match(text, /缺件/);
                  assert.equal(requests.length, 3);
                }
              }
              assert.ok(!existsSync(join(ctx.cwd, path)));
              assert.deepEqual(errors, []);
              console.log(
                'PASS',
                host,
                '必交与可选文件、待核验导出及摘要、缺件阻断，3 个本机回环请求，项目无落盘',
              );
            } catch (e) {
              console.error(
                host,
                'page',
                errors,
                'requests',
                requests.length,
                (await page.locator('body').innerText()).slice(-320),
              );
              throw e;
            } finally {
              await page.close();
              await server.close();
            }
          },
        ),
      );
    } catch (e) {
      failures.push(e);
      console.error(host, e.message.slice(0, 350));
    }
  }
} finally {
  await browser.close();
}
if (failures.length) throw new AggregateError(failures, '文件交付检查未通过');
