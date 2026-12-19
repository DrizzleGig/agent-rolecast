// 固定练习数据，只检查流程和导出，不把脚本速度当作真人读数。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { startPanel } from '../review/server.mjs';
import { probes, schedule, material, diagnostics } from '../panel/lessons.mjs';
import { studyFormatV4, summarizeStudy } from '../panel/study.mjs';
import { summaryText } from '../panel/report.mjs';
import { plan } from '../dist/planner/index.js';
const browser = await chromium.launch(
  process.env.BROWSER_BIN
    ? { executablePath: process.env.BROWSER_BIN, headless: true }
    : { channel: 'chrome', headless: true },
);
try {
  for (const host of ['codex', 'dsh']) {
    const dsh = host === 'dsh';
    const server = await startPanel({ exercise: host });
    const p = await browser.newPage({
      viewport: { width: dsh ? 390 : 1360, height: 860 },
      acceptDownloads: true,
    });
    p.setDefaultTimeout(7000);
    const errors = [],
      calls = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.route('**/*', (route) => {
      const u = new URL(route.request().url());
      if (u.origin !== server.origin) {
        errors.push('外部请求');
        return route.abort();
      }
      calls.push(u.pathname);
      return route.continue();
    });
    const starts = () => calls.filter((x) => x === '/api/start').length;
    const learn = (key) =>
      p
        .locator('[data-learn=' + key + ']:visible')
        .first()
        .click();
    const act = (key, id) =>
      p
        .locator('[data-do=' + key + ']' + (id ? '[data-id=' + id + ']' : '') + ':visible')
        .first()
        .click();
    const close = () => p.locator('#sheet').waitFor({ state: 'hidden' });
    try {
      await p.goto(server.url);
      for (const course of Object.keys(diagnostics)) {
        const design = {
          course,
          first: dsh ? 'manual' : 'panel',
          baseline: dsh ? 'reset' : 'reuse',
          rotation: 0,
          variant: Number(dsh),
          bank: dsh ? 7 : 6,
        };
        await p.check('#consent');
        await learn('begin');
        for (const q of probes(host)) await learn('probe' + q[2]);
        await p.selectOption('#baseline', 'legacy');
        await p.selectOption('#course', course);
        assert.equal(await p.inputValue('#baseline'), 'reuse');
        for (const k of ['first', 'baseline', 'variant', 'bank'])
          await p.selectOption('#' + k, String(design[k]));
        await learn('configure');
        for (const desc of schedule(design)) {
          const formal = desc.topic !== 'warm';
          const m = material(host, desc);
          if (formal) {
            await p.selectOption('#seen', 'new');
            await p.selectOption('#familiar', 'repeat');
          }
          await learn('start');
          await learn('ready');
          const rows = plan(m.target.draft, host).rows;
          for (const [i, s] of m.steps.entries()) {
            const id = s.task.id,
              r = rows[i];
            if (desc.method === 'manual') {
              for (const [key, v] of Object.entries({
                person: r.role.card.name,
                model: r.route.model,
                effort: r.route.effort,
              })) {
                if ((await p.inputValue('#' + key)) !== v) await p.selectOption('#' + key, v);
              }
              if (i) {
                await learn('send');
                await p.selectOption('#receive', 'none');
                await learn('send');
                await p.selectOption('#receive', 'A');
              }
              await learn('send');
              if (s.lost) {
                await learn('resend');
                await learn('reconcile');
              }
              if (formal && course === 'verdict') {
                assert.match(await p.innerText('#lesson'), /编号 \d+ · /);
                await learn(s.incomplete ? 'pass' : 'missing');
              }
              if (s.incomplete) {
                await learn('missing');
                await learn('send');
              }
              await learn('pass');
              continue;
            }
            if (i === 1) await act('locateTask', id);
            await act('reviewTask', id);
            const before = starts();
            await act('confirmRun');
            await close();
            if (s.lost) {
              await p.locator('[data-do=reconcile]').waitFor();
              assert.match(await p.innerText('#guide-step'), dsh ? /名额/ : /累计差/);
              assert.equal(await p.locator('[data-do=start]:visible').count(), 0);
              await act('reconcile', id);
            }
            await act('accept', id);
            assert.equal(starts(), before + 1);
            if (formal && course === 'verdict') {
              assert.match(await p.innerText('#sheet'), /编号 \d+/);
              await act(s.incomplete ? 'doAccept' : 'returnWork', id);
              await p.locator('#sheet #error').waitFor();
            }
            if (s.incomplete) {
              await act('materials', id);
              await act('returnWork', id);
              await close();
              await act('reviewTask', id);
              await p.check('#ack');
              await act('confirmRun');
              await close();
              await act('accept', id);
            }
            await act('doAccept', id);
            await close();
          }
        }
        await p.locator('#current-report').waitFor();
        const download = p.waitForEvent('download');
        await learn('export');
        const raw = JSON.parse(await readFile(await (await download).path(), 'utf8'));
        const r = summarizeStudy(raw);
        assert.equal(raw.format, studyFormatV4);
        assert.equal(r.source, 'script');
        assert.equal(r.completed, course === 'verdict' ? 4 : 2);
        assert.equal(r.totals, null);
        assert.deepEqual(r.comparisons, []);
        assert.doesNotMatch(summaryText(r), /undefined|NaN/);
        assert.match(await p.innerText('#current-report'), /独立诊断/);
        for (const row of r.rounds) assert.equal(row.familiarity, 'repeat');
        for (const d of r.diagnostic) {
          assert.equal(d.passedMissing + d.returnedComplete, 0);
          if (course === 'verdict') {
            assert.equal(d.missing, 1);
            assert.equal(d.complete, 1);
            assert.equal(d.firstCorrect, 0);
            assert.equal(d.blockedAccept, 1);
            assert.equal(d.blockedReturn, 1);
          }
          if (course === 'recovery') {
            assert.equal(d.resendAttempts, d.method === 'manual' ? 1 : 0);
            assert.equal(d.submitted, 1);
            assert.equal(d.reconciled, 1);
          }
        }
        if (course === 'transition') {
          const next = r.rounds.find((x) => x.method === 'panel').operations.starts[1];
          assert.equal(next.reason, 'accept');
          for (const k of ['availableMs', 'locateMs', 'openMs', 'shownMs', 'confirmMs', 'sendMs'])
            assert.ok(Number.isFinite(next[k]), JSON.stringify(next));
          assert.equal(next.pickMs, null);
          const c = r.rounds.find((x) => x.method === 'manual').operations.counts;
          assert.equal(c.emptyReceive, 1);
          assert.equal(c.differentReceive, 1);
        }
        assert.deepEqual(errors, []);
        console.log('PASS P7.10', host, course, r.completed, '轮，外部请求 0');
        await learn('clear');
      }
    } catch (e) {
      console.error(errors, (await p.innerText('body')).slice(-520));
      throw e;
    } finally {
      await p.close();
      await server.close();
    }
  }
} finally {
  await browser.close();
}
