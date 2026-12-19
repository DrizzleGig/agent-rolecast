// Exercise the real ticket path with fixed receipts only. No participant interaction.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { startPanel } from '../review/server.mjs';
import { probes, schedule } from '../panel/lessons.mjs';
import { summarizeStudy } from '../panel/study.mjs';
import { summaryText } from '../panel/report.mjs';
const browser = await chromium.launch(
  process.env.BROWSER_BIN ? { executablePath: process.env.BROWSER_BIN } : { channel: 'chrome' },
);
try {
  for (const [host, width, first] of [
    ['codex', 390, 'full'],
    ['dsh', 1360, 'compact'],
  ]) {
    const s = await startPanel({ exercise: host });
    const p = await browser.newPage({ viewport: { width, height: 850 } });
    const errors = [],
      calls = [];
    p.setDefaultTimeout(9000);
    p.on('pageerror', (e) => errors.push(e.message));
    await p.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.origin !== s.origin) {
        errors.push(u.origin);
        return r.abort();
      }
      calls.push(u.pathname);
      return r.continue();
    });
    const learn = (k) =>
      p
        .locator('[data-learn="' + k + '"]:visible')
        .first()
        .click();
    const act = (k) =>
      p
        .locator('[data-do="' + k + '"]:visible')
        .first()
        .click();
    const close = () => p.locator('#sheet').waitFor({ state: 'hidden' });
    try {
      await p.goto(s.url);
      for (const expanded of [false, true, 'switch']) {
        const start = calls.filter((x) => x === '/api/start').length;
        await p.check('#consent');
        await learn('begin');
        for (const [, , ok] of probes(host)) await learn('probe' + ok);
        await p.selectOption('#course', 'quick');
        await p.selectOption('#quick-first', first);
        await p.selectOption('#bank', host === 'codex' ? '6' : '7');
        await p.selectOption('#variant', '0');
        await learn('configure');
        const list = schedule({ course: 'quick', first, baseline: 'quick', rotation: 0, variant: 0 });
        for (const [index, q] of list.entries()) {
          if (q.topic !== 'warm') await p.selectOption('#seen', 'new');
          await learn('start');
          await learn('ready');
          if (q.style === 'compact') {
            await p.locator('[data-do=compactReview]').press('Enter');
            await p.locator('#sheet .full-review').waitFor();
            if (expanded === 'switch' && q.topic !== 'warm') {
              await act('toFullReview');
              await p.locator('.full-review').waitFor({ state: 'detached' });
              assert.equal(calls.filter((x) => x === '/api/confirm').length, start + index);
            } else if (expanded && q.topic !== 'warm')
              await p.locator('.full-review summary').first().click();
          } else {
            assert.equal(await p.locator('[data-do=compactReview]').count(), 0);
            await act('all');
            await act('review');
          }
          await p.locator('#sheet [data-do=confirmRun]').waitFor();
          assert.equal(calls.filter((x) => x === '/api/start').length, start + index);
          await act('confirmRun');
          await close();
          await act('accept');
          await act('doAccept');
          await close();
        }
        const wait = p.waitForEvent('download');
        await learn('export');
        const file = await wait,
          raw = JSON.parse(await readFile(await file.path(), 'utf8'));
        const r = summarizeStudy(raw);
        assert.equal(r.source, 'script');
        assert.equal(r.bank, host === 'codex' ? 6 : 7);
        assert.equal(r.completed, 2);
        assert.equal(
          r.rounds.find((x) => x.style === 'compact').operations.counts.switchFull,
          Number(expanded === 'switch'),
        );
        assert.equal(r.totals, null);
        assert.equal(r.quickComparison.paired, !expanded, JSON.stringify(r.quickComparison));
        assert.equal(r.quickComparison.warmup.length, 2);
        assert.match(summaryText(r), expanded ? /展开或改用/ : /快速减完整/);
        assert.match(await p.innerText('#current-report'), expanded ? /展开或改用/ : /快速减完整/);
        assert.equal(calls.filter((x) => x === '/api/start').length, start + 4);
        assert.equal(calls.filter((x) => x === '/api/confirm').length, start + 4);
        await learn('clear');
      }
      assert.deepEqual(errors, []);
      console.log('PASS P7.9', host, first, '快速与完整独立对照、混合路径排除、每轮明确许可，外部请求 0');
    } catch (e) {
      console.error(errors, (await p.innerText('body')).slice(-400));
      throw e;
    } finally {
      await p.close();
      await s.close();
    }
  }
} finally {
  await browser.close();
}
