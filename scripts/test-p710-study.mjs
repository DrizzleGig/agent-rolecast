// 固定练习数据，只检查流程和导出，不把脚本速度当作真人读数。
import { faultClick, faultMode } from './p713-faults.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { startPanel } from '../review/server.mjs';
import { probes, schedule, material, diagnostics, focused } from '../panel/lessons.mjs';
import { studyFormatV7, summarizeStudy } from '../panel/study.mjs';
import { summaryText } from '../panel/report.mjs';
import { plan } from '../dist/planner/index.js';
const next = process.argv.includes('--p711');
const dropWrite = process.argv.includes('--drop-write');
const dropStart = process.argv.includes('--drop-start');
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
    p.setDefaultTimeout(process.env.ROLECAST_SLOW_BROWSER === '1' ? 30000 : 7000);
    const errors = [],
      calls = [];
    p.on('pageerror', (e) => errors.push(e.message));
    let loseNext = false,
      loseWrite = '',
      loseRead = false;
    p.on('request', (r) => calls.push(new URL(r.url()).pathname));
    await p.route('**/*', async (route) => {
      const u = new URL(route.request().url());
      if (u.origin !== server.origin) {
        errors.push('外部请求');
        return route.abort();
      }

      if (loseWrite && u.pathname === '/api/' + loseWrite) {
        loseWrite = '';
        const result = await route.fetch();
        assert.ok(result.ok());
        return route.abort();
      }
      if (loseRead && u.pathname === '/api/lookup') {
        loseRead = false;
        return route.abort();
      }
      if (loseNext && u.pathname === '/api/start') {
        loseNext = false;
        await route.fetch();
        return route.abort();
      }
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
      courses: for (const course of Object.keys(diagnostics).filter(
        (k) => next === Object.hasOwn(focused, k),
      )) {
        if ((dropWrite || faultMode) && !['retry', 'relay'].includes(course)) continue;
        if (dropStart && course !== 'retry') continue;
        const design = {
          format: studyFormatV7,
          course,
          first: dsh ? 'manual' : 'panel',
          baseline: dsh ? 'reset' : 'reuse',
          rotation: 0,
          variant: Number(dsh),
          bank: (next ? 8 : 6) + Number(dsh),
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
            if (await p.isEnabled('#familiar')) await p.selectOption('#familiar', 'repeat');
            else assert.equal(await p.inputValue('#familiar'), 'repeat');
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
              if (i && desc.topic === 'relay') {
                assert.equal(
                  await p.inputValue('#receive'),
                  m.initial.draft.tasks[i].receiveFrom[0] ?? 'none',
                );
                await p.selectOption('#receive', s.task.receiveFrom[0]);
              } else if (i) {
                await learn('send');
                await p.selectOption('#receive', 'none');
                await learn('send');
                await p.selectOption('#receive', s.task.receiveFrom[0]);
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
            if (desc.condition === 'repair' && id === 'C') {
              await p.check('[data-pick=C]');
              await act('context', 'C');
              await p.check('[name=receive][value=B]');
              await act('previewContext');
              if (dropWrite && formal) loseWrite = 'revise';
              if (faultMode && formal) {
                await faultClick(p, host, true, 'save');
                if (faultMode === 'stop') {
                  assert.deepEqual(errors, []);
                  await learn('clear');
                  continue courses;
                }
              } else await act('save');
              await p.locator('#sheet [data-do=confirmRun]').waitFor();
            } else await act('reviewTask', id);
            const before = starts();
            if (dropStart && formal && i === 0) loseNext = true;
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
              if (next) {
                assert.equal(await p.locator('[data-do=doAccept]').isDisabled(), true);
                await p.selectOption('#return-reason', 'other');
                await act('returnWork', id);
                await p.locator('#sheet #error').waitFor();
                assert.match(await p.innerText('#sheet #error'), /退回原因/);
                await act('materials', id);
                await act('cancelMaterials', id);
              }
              await act('materials', id);
              if (dropWrite && formal) {
                loseWrite = 'assess';
                loseRead = true;
              }
              const prev = calls.filter((x) => x === '/api/assess').length;
              if (faultMode && formal) {
                await faultClick(p, host, true, 'returnWork');
                if (faultMode === 'stop') {
                  assert.deepEqual(errors, []);
                  await learn('clear');
                  continue courses;
                }
              } else await act('returnWork', id);
              if (dropWrite && formal) await act('lookupWrite');
              await close();
              assert.equal(calls.filter((x) => x === '/api/assess').length, prev + 1);
              await act('reviewTask', id);
              if (next) {
                const before = calls.filter((x) => x === '/api/confirm').length;
                await act('confirmRun');
                assert.equal(calls.filter((x) => x === '/api/confirm').length, before);
              }
              await p.check('#ack');
              await act('confirmRun');
              await close();
              await act('accept', id);
            }
            if (dropWrite && formal && i === 1) loseWrite = 'assess';
            if (faultMode && faultMode !== 'stop' && formal && course === 'retry' && i === 0)
              await faultClick(p, host, true, 'doAccept');
            else await act('doAccept', id);
            await close();
          }
        }
        await p.locator('#current-report').waitFor();
        const download = p.waitForEvent('download');
        await learn('export');
        const raw = JSON.parse(await readFile(await (await download).path(), 'utf8'));
        const r = summarizeStudy(raw);
        assert.equal(raw.format, studyFormatV7);
        assert.equal(r.source, 'script');
        assert.equal(
          r.completed,
          course === 'mixed' ? 8 : course === 'relay' || course === 'verdict' ? 4 : 2,
        );
        for (const row of r.rounds.filter((x) => x.method === 'panel')) {
          const t = row.trace;
          assert.equal(t.starts.length, row.counts.submissions);
          if (faultMode && (course === 'retry' || row.condition === 'repair')) {
            const n = course === 'retry' ? 2 : 1;
            if (['view', 'list'].includes(faultMode))
              assert.deepEqual(row.refresh, { failed: n, restored: n });
            else assert.deepEqual(row.writes, { unknown: n, found: n });
            assert.equal(row.activeMs, null);
          }
          if (dropWrite) {
            const expected = 1 + row.counts.returns + Number(row.condition === 'repair');
            assert.deepEqual(row.writes, { unknown: expected, found: expected });
            assert.equal(row.activeMs, null);
            assert.match(summaryText(r), /按原记录查回/);
          }
          if (dropStart) {
            assert.equal(t.starts[0].recovered, true);
            assert.equal(t.starts[0].submitted, true);
            assert.equal(t.starts[0].submitMs, null);
            assert.equal(row.activeMs, null);
            assert.match(summaryText(r), /按原许可查回/);
          }
          assert.equal(
            t.confirmations.filter((x) => x.outcome === 'issued').length,
            row.counts.approvals,
          );
          if (next && row.counts.returns) {
            assert.equal(row.actions.wrongReason, 1);
            assert.equal(row.actions.wrongAccept + row.actions.wrongReturn, 0);
            assert.equal(r.observation.blockedAccept, 0);
            assert.match(summaryText(r), /退回理由不符/);
            assert.ok(t.confirmations.some((x) => x.outcome === 'local' && x.reason === 'Retry'));
            assert.ok(t.receipts.some((x) => x.disabled && x.previews === 2 && x.cancels === 1));
          }
          if (course === 'relay') {
            assert.deepEqual(t.starts.at(-1).received, [2]);
            assert.equal(t.edits.length, Number(row.condition === 'repair'));
            if (t.edits.length) {
              assert.deepEqual(t.edits[0].after, [3]);
              assert.equal(t.edits[0].reselected, 0);
              if (dropWrite || faultMode) assert.equal(t.edits[0].toReviewMs, null);
              else assert.ok(Number.isFinite(t.edits[0].toReviewMs));
            }
          }
        }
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
        console.log(
          dropStart ? 'PASS 启动回包丢失' : next ? 'PASS P7.11' : 'PASS P7.10',
          host,
          course,
          r.completed,
          '轮，外部请求 0',
        );
        await learn('clear');
      }
    } catch (e) {
      console.error(errors, (await p.innerText('body', { timeout: 2000 }).catch(() => '')).slice(-520));
      throw e;
    } finally {
      await p.close();
      await server.close();
    }
  }
} finally {
  await browser.close();
}
