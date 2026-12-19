import { shortSummary } from '../panel/report.mjs';
import { chromium } from 'playwright-core';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { startPanel } from '../review/server.mjs';
import { material, schedule, probes } from '../panel/lessons.mjs';
import { summarizeStudy, studyFormat, studyFormatV7 } from '../panel/study.mjs';
import { plan } from '../dist/planner/index.js';

const baselineMode = process.argv.includes('--reset') ? 'reset' : 'reuse';
const fresh = process.argv.includes('--p710');
const modern = fresh || process.argv.includes('--p78') || baselineMode === 'reset';
const materialBank = (fresh ? 6 : 4) + Number(baselineMode === 'reset');
const archives = [];
const browser = await chromium.launch(
  process.env.BROWSER_BIN ? { executablePath: process.env.BROWSER_BIN } : { channel: 'chrome' },
);
try {
  for (const [host, width, first, variant] of [
    ['codex', 390, 'manual', 0],
    ['dsh', 1360, 'panel', 1],
  ]) {
    const server = await startPanel({ exercise: host });
    const p = await browser.newPage({ viewport: { width, height: 850 }, acceptDownloads: true });
    const errors = [],
      calls = [],
      files = [];
    p.setDefaultTimeout(process.env.ROLECAST_SLOW_BROWSER === '1' ? 30000 : 4500);
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('download', (f) => files.push(f.suggestedFilename()));
    p.on('console', (m) => {
      if (m.type() === 'error' && !m.text().includes('409')) errors.push(m.text());
    });
    await p.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.origin !== server.origin) {
        errors.push(u.origin);
        return r.abort();
      }
      if (u.pathname.startsWith('/api/')) calls.push(u.pathname.slice(5));
      return r.continue();
    });
    const sheet = p.locator('#sheet');
    const learn = (key) => p.locator(`[data-learn="${key}"]:visible`).first();
    const doBtn = (key, id) =>
      p.locator(`[data-do="${key}"]${id ? '[data-id="' + id + '"]' : ''}:visible`).first();
    const click = (key) => learn(key).click();
    const act = (key, id) => doBtn(key, id).click();
    const closed = () => sheet.waitFor({ state: 'hidden' });
    const fit = async () =>
      assert.deepEqual(
        await p.evaluate(() =>
          [
            document.documentElement,
            ...document.querySelectorAll('#sheet[open] .content,#lesson,.learn-page,.receipt > div'),
          ]
            .filter((n) => n.scrollWidth > n.clientWidth + 2)
            .map((n) => n.className || n.tagName),
        ),
        [],
      );
    const shot = async (name) => {
      if (process.env.P77_SCREENSHOTS)
        await p.screenshot({ path: '.p77/' + name + '-' + width + '.png' });
    };
    async function start(course, baseline = baselineMode) {
      assert.ok(await learn('begin').isDisabled());
      await p.check('#consent');
      await learn('begin').press('Enter');
      for (const [i, [, , correct]] of probes(host).entries()) {
        if (!i) await click('probe' + ((correct + 1) % 3));
        await click('probe' + correct);
      }
      await p.selectOption('#first', first);
      await p.selectOption('#variant', String(variant));
      await p.selectOption('#experience', 'first');
      await p.selectOption('#baseline', modern ? baseline : 'legacy');
      await p.selectOption('#course', course);
      if (course === 'all' && modern) {
        assert.equal(await p.inputValue('#bank'), '6');
        await p.selectOption('#bank', String(materialBank));
        await p.selectOption('#rotation', host === 'codex' ? '2' : '5');
      }
      await fit();
      await click('configure');
    }
    async function open(i) {
      if (await p.locator('#seen').count()) await p.selectOption('#seen', 'new');
      await click('start');
      await learn('ready').waitFor();
      await fit();
      if (!i) {
        await click('pause');
        await click('resume');
      }
      await click('ready');
    }
    async function approve(retry = false, pause = false) {
      await act('all');
      await act('review');
      await doBtn('confirm').waitFor();
      if (retry) await p.check('#ack');
      if (pause) {
        await sheet.locator('[data-learn=pause]').click();
        await click('resume');
        assert.ok(await doBtn('confirm').isVisible());
      }
      await act('confirmRun');
      await closed();
    }
    async function runPanel(q, steps) {
      await doBtn('all').waitFor();
      await fit();
      if (q.topic === 'engineering') await shot('tasks');
      if (q.topic === 'evidence') {
        await act('context', 'C');
        assert.equal(await p.isChecked('[name=receive][value=A]'), false);
        await p.check('[name=receive][value=B]');
        await act('previewContext');
        await act('save');
        await closed();
        assert.match(await p.locator('[data-task=C]').innerText(), /只等待验收 · A[\s\S]*接收来源 · B/);
      }
      await approve(false, q.topic === 'warm');
      for (const [i, s] of steps.entries()) {
        const id = s.task.id;
        if (i) await act('start', id);
        if (s.lost) {
          await doBtn('reconcile', id).waitFor();
          assert.equal(await doBtn('start', id).count(), 0);
          const at = calls.length;
          if (modern)
            assert.match(
              await p.innerText('[data-task=' + id + '] .recovery'),
              /原运行号.*[\s\S]*不会新增派遣/,
            );
          await act('reconcile', id);
          await doBtn('accept', id).waitFor();
          assert.equal(calls.slice(at).filter((k) => k === 'start').length, 0);
          assert.equal(calls.slice(at).filter((k) => k === 'reconcile').length, 1);
        }
        await act('accept', id);
        await sheet.locator('.receipt').waitFor();
        assert.equal(
          await sheet.locator('.receipt > div:nth-child(2) pre').textContent(),
          s.incomplete || s.reply,
        );
        if (s.tool) assert.match(await sheet.innerText(), /工具续步/);
        if (s.incomplete) {
          if (modern) {
            assert.equal(await sheet.locator('.receipt-signals .caution').count(), 1);
            assert.match(
              await sheet.innerText(),
              fresh ? /缺少必需证据[\s\S]*将撤销 C/ : /未找到单列编号[\s\S]*将撤销 C/,
            );
          }
          if (fresh) {
            assert.ok(await doBtn('doAccept', id).isDisabled());
            assert.equal(await doBtn('start', 'C').count(), 0);
          } else {
            await act('doAccept', id);
            await sheet.locator('#error').waitFor();
          }
          await p.selectOption('#return-reason', 'materials');
          await act('returnWork', id);
          await closed();
          if (modern)
            assert.match(
              await p.innerText('[data-task=B]'),
              /本次撤销的下游许可 C.*需核对许可 B、C.*预计预留上沿/,
            );
          await approve(true);
          await act('accept', id);
          assert.equal(await sheet.locator('.receipt > div:nth-child(2) pre').textContent(), s.reply);
        }
        await act('doAccept', id);
        await closed();
      }
    }
    async function runManual(m) {
      const at = calls.length;
      const target = plan(m.target.draft, host).rows;
      for (const [i, s] of m.steps.entries()) {
        const r = target[i];
        if (modern) {
          if (host === 'dsh') assert.equal(await p.inputValue('#model'), 'deepseek-flash');
          if (i) assert.equal(await p.inputValue('#receive'), '');
          if (await p.inputValue('#person')) {
            assert.equal(await p.inputValue('#person'), r.role.card.name);
            await p.selectOption('#person', '');
            await p.getByText('恢复本项初始设置').click();
            assert.equal(await p.inputValue('#person'), r.role.card.name);
          }
        }
        if (!i) {
          await p.selectOption('#person', '');
          await click('send');
        }
        await p.selectOption('#person', r.role.card.name);
        await p.selectOption('#model', r.route.model);
        await p.selectOption('#effort', r.route.effort);
        if (i) await p.selectOption('#receive', r.receiveFrom[0]);
        await fit();
        await click('send');
        if (s.lost) {
          await click('resend');
          await click('reconcile');
        }
        if (s.incomplete) {
          await click('pass');
          await click('missing');
          await click('send');
        }
        assert.equal(await p.locator('#lesson pre').textContent(), s.reply);
        await click('pass');
      }
      assert.deepEqual(calls.slice(at), []);
    }
    async function audit(fault) {
      await act('all');
      await act('review');
      await doBtn('confirm').waitFor();
      assert.equal(await doBtn('confirmRun').count(), 0);
      if (fault !== 'clean') {
        await act('confirm');
        await sheet.locator('#error').waitFor();
        if (fault === 'transfer') {
          await p.keyboard.press('Escape');
          await act('context', 'B');
          await p.uncheck('#ctx-sources [name=receive][value=A]');
          await act('previewContext');
        } else {
          await act('reviewEdit', 'B');
          if (fault === 'role') await p.selectOption('#person', 'builtin/editor@1');
          else await p.click('#restore-route');
          await act('prepareRow');
        }
        await act('save');
        if (fault === 'transfer') {
          await p.getByText(/保留选择 A、B.*等待 A/).waitFor();
          await act('close');
          await closed();
          assert.equal(await p.isChecked('[data-pick=B]'), true);
          assert.equal(await p.isChecked('[data-pick=A]'), true);
        } else {
          await closed();
          await act('all');
        }
        await act('review');
      }
      await act('confirm');
      await closed();
    }
    async function save() {
      const wait = p.waitForEvent('download');
      await click('export');
      const f = await wait;
      const path = await f.path();
      const raw = await readFile(path, 'utf8');
      assert.doesNotMatch(
        raw,
        /\.sqlite|username|[A-Z]:\\|threadId|许可|核验|[a-f0-9]{32}|\d{4}-\d\d-\d\dT|gpt-|deepseek|素材|Bearer/i,
      );
      const input = JSON.parse(raw);
      assert.equal(input.format, modern ? studyFormatV7 : studyFormat);
      const r = summarizeStudy(input);
      assert.equal(r.source, 'script');
      assert.equal(r.host, host);
      assert.equal(r.humanOperations, null);
      assert.deepEqual(
        JSON.parse(
          execFileSync(process.execPath, ['bin/agent-rolecast.mjs', 'compare', path], {
            encoding: 'utf8',
            windowsHide: true,
          }),
        ),
        r,
      );
      if (modern) {
        const before = calls.length;
        assert.match(await p.innerText('#save-status'), /已请求下载，尚未核对/);
        const text = execFileSync(
          process.execPath,
          ['bin/agent-rolecast.mjs', 'compare', '--text', path],
          { encoding: 'utf8', windowsHide: true },
        ).trim();
        const warns = () =>
          p.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
        assert.equal(await warns(), true);
        await p.evaluate(() =>
          Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: {
              writeText: async (text) => {
                window.copied = text;
              },
            },
          }),
        );
        await p.click('#current-report [data-summary=copy]');
        assert.equal(await p.evaluate(() => window.copied), shortSummary(r));
        const chooser = p.locator('#read-sheet');
        await chooser.dispatchEvent('cancel');
        assert.match(await p.innerText('#read-status'), /已取消/);
        const file = (body) => ({
          name: 'renamed (1).json',
          mimeType: 'application/json',
          buffer: Buffer.from(body),
        });
        await chooser.setInputFiles(file(''));
        await p.waitForFunction(() =>
          document.querySelector('#read-status').textContent.includes('为空'),
        );
        const renamed = file(raw);
        await chooser.setInputFiles([renamed, renamed]);
        await p.waitForFunction(() =>
          document.querySelector('#read-status').textContent.includes('重复'),
        );
        await chooser.setInputFiles(file(JSON.stringify({ ...input, experience: 'returning' })));
        await p.locator('#read-reports h2').waitFor();
        assert.match(await p.innerText('#save-status'), /尚未核对/);
        await chooser.setInputFiles(renamed);
        await p.waitForFunction(() =>
          document.querySelector('#save-status').textContent.includes('内容一致'),
        );
        assert.equal(await warns(), false);
        const wait = p.waitForEvent('download');
        await p.click('#current-report [data-summary=save]');
        assert.equal(await readFile(await (await wait).path(), 'utf8'), text);
        assert.equal(calls.length, before);
        if (input.course === 'all') archives.push(renamed);
      }
      return r;
    }
    try {
      await p.goto(server.url);
      await learn('begin').waitFor();
      await fit();
      await shot('welcome');
      assert.deepEqual(calls, ['pair', 'list']);
      for (const course of ['all', 'audit']) {
        await start(course);
        const list = schedule({
          course,
          first,
          variant,
          ...(modern
            ? {
                baseline: course === 'audit' ? 'audit' : baselineMode,
                ...(course === 'all' ? { bank: materialBank } : {}),
                rotation: course === 'audit' ? 0 : host === 'codex' ? 2 : 5,
              }
            : {}),
        });
        for (const [i, q] of list.entries()) {
          await open(i);
          const before = calls.length;
          const m = material(host, q);
          if (q.fault) {
            await audit(q.fault);
            assert.ok(!calls.slice(before).includes('start'));
          } else if (q.method === 'manual') await runManual(m);
          else await runPanel(q, m.steps);
          if (i === list.length - 1) await learn('export').waitFor();
          else await learn('start').waitFor();
        }
        await fit();
        await shot(course);
        const r = await save();
        assert.equal(r.configuration.errors.probe, 1);
        assert.ok(r.warmup.awayMs > 0);
        assert.equal(r.completed, list.filter((x) => x.topic !== 'warm').length);
        assert.equal(r.unfinished, 0);
        assert.ok(
          r.rounds.every((x) => x.activeMs > 0),
          JSON.stringify(r.rounds.map((x) => x.issues)),
        );
        if (course === 'all') {
          assert.equal(files.length, modern ? 2 : 1);
          if (modern) {
            assert.ok(r.manualWarmup.done);
            assert.ok(r.rounds.some((x) => x.reusedSteps.length));
            assert.equal(r.baseline, baselineMode);
            assert.equal(r.bank, materialBank);
            assert.ok(
              r.quality.rounds.some((q) => q.choices.some((c) => c.restored && c.modified && !c.direct)),
            );
            assert.ok(r.quality.rounds.every((q) => !q.warnings.length));
            assert.equal(r.compatibilityTotals.pairs, 3);
            assert.equal(r.totals, null);
          }
          assert.deepEqual(
            (modern ? r.processComparisons : r.comparisons).map((c) => c.paired),
            [true, true, true],
          );
          for (const x of r.rounds) {
            if (x.topic === 'evidence') {
              assert.equal(x.counts.returns, 1);
              assert.equal(x.counts.submissions, 4);
              assert.equal(x.errors.disposition, fresh && x.method === 'panel' ? 0 : 1);
              if (fresh) {
                const b = x.operations.receipts.filter((item) => item.step === 2);
                assert.deepEqual(
                  b.map((item) => item.missing),
                  [true, false],
                );
                assert.deepEqual(
                  b.map((item) => item.firstCorrect),
                  [x.method === 'panel', true],
                );
              }
            }
            if (x.topic === 'engineering') assert.equal(x.counts.reconciled, 1);
            if (x.method === 'manual') assert.equal(x.counts.approvals, 0);
          }
        } else {
          assert.equal(r.rounds.filter((x) => x.attemptedMismatch).length, 3);
          assert.ok(
            r.rounds
              .filter((x) => x.fault !== 'clean')
              .every((x) => x.recognizedMs > 0 && x.restoreMs > 0),
          );
          assert.equal(r.rounds.find((x) => x.fault === 'clean').firstPass, true);
        }
        await click('clear');
      }
      if (modern) {
        await p.reload();
        await p.setInputFiles('#read-sheet', archives);
        await p.locator('#read-reports h2').last().waitFor();
        assert.equal(await p.locator('#read-reports h2').count(), archives.length);
        await fit();
        await start('notice', 'blank');
        await open(0);
        if (first === 'panel') {
          await runPanel(
            { topic: 'warm' },
            material(host, { topic: 'warm', variant: 0, method: 'panel' }).steps,
          );
          await open(1);
        }
        for (const k of ['model', 'effort', 'person'])
          assert.equal(await p.inputValue('#lesson #' + k), '');
        await click('stop');
        const blank = await save();
        assert.equal(blank.baseline, 'blank');
        assert.equal(blank.totals, null);
        await click('clear');
      }
      await start('notice');
      await open(0);
      await p.evaluate(() => {
        Object.defineProperty(document, 'hidden', { value: true, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
        delete document.hidden;
      });
      await click('resume');
      await click('stop');
      const partial = await save();
      const stopped = partial.warmup ?? partial.manualWarmup;
      assert.deepEqual(stopped.issues, ['interrupted', 'stopped']);
      if (fresh) assert.equal(stopped.operations.counts.background, 1);
      assert.ok(stopped.unobservedMs > 0);
      assert.equal(stopped.activeMs, null);
      assert.equal(partial.unfinished, 2);
      assert.deepEqual(errors, []);
      console.log(
        'PASS',
        host,
        width,
        'px · 熟悉、六轮异题、四轮错配与对照、按原号对账、缺件退回、后台中断与提前结束、读表一致，外部请求 0',
      );
    } catch (e) {
      console.error(host, errors, calls.slice(-12), (await p.innerText('body')).slice(-550));
      throw e;
    } finally {
      await p.close();
      await server.close();
    }
  }
} finally {
  await browser.close();
}
