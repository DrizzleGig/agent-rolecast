// Exercise native clients against loopback only. The first branch must wait for its peer
// before either HTTP response is released. Sequential dispatch cannot satisfy this test.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { isolated } from '../p0/process.mjs';
import { lab } from '../p0/wire.mjs';
import { configure, exe } from '../p0/codex.mjs';
const automatic = process.argv.includes('--auto');
const root = process.argv.includes('--installed')
  ? '../.p130/package-smoke/node_modules/agent-rolecast/'
  : '../';
const { startPanel } = await import(root + 'review/server.mjs');
mkdirSync('.p130', { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  for (const host of ['codex', 'dsh']) {
    await isolated('p120-client-' + host, async (ctx) => {
      const payloads = [];
      const rendezvous = Promise.withResolvers();
      let concurrent = false;
      await lab(
        host === 'codex' ? 'responses' : 'messages',
        async ({ body, rec, n }) => {
          const payload = JSON.stringify(body);
          payloads.push(payload);
          const review = payload.includes('独立列出有证据的卖点');
          if (n === 3) rendezvous.resolve(true);
          if (n === 2) {
            let timer;
            try {
              concurrent = await Promise.race([
                rendezvous.promise,
                new Promise((r) => {
                  timer = setTimeout(() => r(false), 16000);
                }),
              ]);
            } finally {
              clearTimeout(timer);
            }
          }
          return {
            replyModel: rec.model,
            text:
              n === 1 ? '简报青禾381' : n === 4 ? '交付南风912' : review ? '事实山茶628' : '初稿春雨745',
          };
        },
        async (url, requests) => {
          if (host === 'codex') await configure(ctx, url, { hooks: false, retries: 0 });
          const panel = await startPanel({
            home: join(ctx.home, 'ledger'),
            project: ctx.cwd,
            ...(host === 'codex'
              ? { codex: true, fixture: ctx, executable: exe }
              : {
                  dsh: true,
                  fixture: { url },
                  provider: 'deepseek-official',
                  models: ['deepseek-flash', 'deepseek-v4-pro'],
                  capabilityOptions: {
                    dshHome: join(ctx.home, 'dsh'),
                    agentsHome: join(ctx.home, 'agents'),
                  },
                }),
          });
          const page = await browser.newPage({
            viewport: { width: host === 'codex' ? 1360 : 390, height: 920 },
          });
          page.setDefaultTimeout(45000);
          const click = (k, id) =>
            page
              .locator('[data-do="' + k + '"]' + (id ? '[data-id="' + id + '"]' : '') + ':visible')
              .first()
              .click();
          const close = () => page.locator('#sheet').waitFor({ state: 'hidden' });
          const accept = async (id) => {
            await click('boardAccept', id);
            await click('doAccept');
            await close();
          };
          try {
            await page.route('**/*', (r) =>
              new URL(r.request().url()).origin === panel.origin ? r.continue() : r.abort(),
            );
            await page.goto(panel.url);
            await page.fill('#role-title', '给虚构写作工具拟一条标语');
            await click('teams');
            await page.click('[data-team=use][data-ref="team/parallel"]');
            await close();
            await click('assignRole');
            await page.locator('.rc-lane').first().waitFor();
            assert.equal(await page.locator('.rc-lane').count(), 3);
            await click('all');
            await click('review');
            await page.check('#ack-live');
            await click('confirm');
            await close();
            assert.equal(requests.length, 0);
            if (automatic) {
              await click('prepareAuto');
              await page.check('#ack-auto-live');
              await page.check('#ack-auto');
              assert.equal(requests.length, 0);
              await click('grantAuto');
              await close();
            } else await click('runGroup');
            await accept('T1');
            if (!automatic) await click('runGroup');
            await page.locator('[data-do=boardAccept][data-id=T3]').waitFor();
            await page.locator('[data-do=boardAccept][data-id=T2]').waitFor();
            assert.ok(concurrent, 'Both requests must arrive before either branch can finish');
            assert.equal(requests.length, 3);
            for (const payload of payloads.slice(1)) {
              assert.match(payload, /简报青禾381/);
              assert.doesNotMatch(payload, /事实山茶628|初稿春雨745/);
            }
            await accept('T2');
            assert.equal(await page.locator('[data-do=runGroup]').count(), 0);
            if (automatic) {
              const held = await page.locator('.rc-board').elementHandle();
              await page.waitForTimeout(1700);
              assert.ok(
                await held.evaluate((el) => el.isConnected),
                'waiting for human review must preserve the board',
              );
            }
            await page.locator('.rc-board').screenshot({ path: '.p130/' + host + '-preset.png' });
            await accept('T3');
            if (!automatic) await click('runGroup');
            if (automatic) {
              await page.locator('[data-do=boardAccept][data-id=T4]').waitFor();
              await page.locator('[data-do=stopAuto]').waitFor({ state: 'hidden' });
            }
            await accept('T4');
            assert.equal(requests.length, 4);
            assert.match(payloads[3], /初稿春雨745/);
            assert.match(payloads[3], /事实山茶628/);
            assert.doesNotMatch(payloads[3], /简报青禾381/);
            assert.equal(await page.locator('.rc-accepted.rc-node').count(), 4);
            console.log(
              'PASS',
              host,
              automatic ? 'authorized automation' : 'manual',
              'native parallel preset, concurrent requests, branch isolation and verified join',
            );
          } finally {
            await page.close();
            await panel.close();
          }
        },
      );
    });
  }
} finally {
  await browser.close();
}
