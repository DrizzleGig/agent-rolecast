import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { summarizeTrials } from '../review/trials.mjs';
const browser = await chromium.launch(
  process.env.BROWSER_BIN ? { executablePath: process.env.BROWSER_BIN } : { channel: 'chrome' },
);
try {
  const url = pathToFileURL(resolve('dist/evaluation.html')).href;
  for (const [host, width] of [
    ['codex', 1360],
    ['dsh', 390],
  ]) {
    const p = await browser.newPage({ viewport: { width, height: 900 }, acceptDownloads: true });
    p.setDefaultTimeout(4200);
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('request', (r) => {
      if (r.url() !== url) errors.push('外部请求 ' + r.url());
    });
    const fit = async () =>
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    const click = (id) => p.click('#' + id);
    const save = async () => {
      const file = p.waitForEvent('download');
      await click('export');
      const raw = await readFile(await (await file).path(), 'utf8');
      assert.doesNotMatch(
        raw,
        /account|private|home|binding|username|\.sqlite|[A-Z]:\\\\|\d{4}-\d\d-\d\dT|星桥|周二|风速计/,
      );
      return JSON.parse(raw);
    };
    try {
      await p.goto(url);
      await fit();
      assert.ok(await p.isDisabled('#begin'));
      assert.equal(await p.inputValue('#host'), 'codex');
      await p.selectOption('#host', host);
      await p.selectOption('#task', 'all');
      await p.selectOption('#first', 'manual');
      await p.check('#consent');
      await p.focus('#begin');
      await p.keyboard.press('Enter');
      for (let i = 0; i < 8; i++) {
        if (i) await click('next');
        if (!i) {
          await click('pause');
          await click('resume');
        }
        await click('route');
        await fit();
        if (!i) {
          await click('check');
          assert.match(await p.innerText('#fault'), /请核对/);
        }
        const refs = (await p.innerText('.info')).split('\n');
        for (const [k, line] of refs.entries()) {
          const [, role, combo] = line.split('·').map((t) => t.trim());
          const [model, effort] = combo.split(' / ');
          for (const [key, value] of Object.entries({ role, model, effort })) {
            const id = '#' + key + k;
            if ([0, 3, 4, 7].includes(i)) {
              assert.equal(await p.inputValue(id), '');
              await p.selectOption(id, value);
            } else assert.equal(await p.inputValue(id), value);
          }
        }
        await click('check');
        await fit();
        if (i === 1) await click('accept');
        await click(['format', 'reconcile', 'evidence', 'accept'][Math.floor(i / 2)]);
      }
      await fit();
      const sheet = await save();
      assert.equal(sheet.goals.length, 8);
      const r = summarizeTrials(sheet);
      assert.equal(r.pairs.length, 4);
      assert.ok(
        r.pairs.every(
          (q) =>
            q.comparable &&
            q.timingComparable &&
            q.source === 'script' &&
            Number.isFinite(q.pluginMinusManualSeconds),
        ),
      );
      for (const g of r.groups) {
        assert.equal(g.source, 'script');
        assert.equal(g.host, host);
        assert.equal(g.starts, 0);
        assert.equal(g.accepted, 4);
        assert.equal(g.revised, 1);
        assert.ok(g.time.activeSeconds > 0);
        assert.equal(g.cost, null);
        assert.equal(g.tokens, null);
      }
      assert.equal(sheet.goals[0].timing.periods.filter((x) => x.phase === 'away').length, 1);
      await click('reset');
      await p.check('#consent');
      await click('begin');
      await p.evaluate(() => {
        Object.defineProperty(document, 'hidden', { value: true, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
        delete document.hidden;
      });
      await click('resume');
      await click('stop');
      const partial = summarizeTrials(await save());
      assert.equal(partial.groups[0].failed, 1);
      assert.equal(partial.groups[0].time.activeSeconds, null);
      assert.equal(partial.pairs[0].comparable, false);
      assert.equal(partial.pairs[0].pluginMinusManualSeconds, null);
      assert.deepEqual(errors, []);
      console.log(
        'PASS',
        host,
        width,
        'px · 4 对手选和推荐，键盘、暂停、纠错、失焦、提前结束、脱敏，网络请求 0',
      );
    } catch (e) {
      console.error(errors, (await p.innerText('body')).slice(-410));
      throw e;
    } finally {
      await p.close();
    }
  }
} finally {
  await browser.close();
}
