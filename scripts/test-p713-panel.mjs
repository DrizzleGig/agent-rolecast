// Local exercise only. All requests outside its loopback server are denied.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { startPanel } from '../review/server.mjs';
import { probes, material, schedule } from '../panel/lessons.mjs';
import { studyFormatV7, summarizeStudy } from '../panel/study.mjs';
import { plan } from '../dist/planner/index.js';
const browser = await chromium.launch(
  process.env.BROWSER_BIN ? { executablePath: process.env.BROWSER_BIN } : { channel: 'chrome' },
);
try {
  for (const host of ['codex', 'dsh']) {
    const desktop = host === 'codex';
    const server = await startPanel({ exercise: host });
    const p = await browser.newPage({
      viewport: { width: desktop ? 1360 : 390, height: 860 },
      acceptDownloads: true,
    });
    const errors = [],
      calls = [];
    p.on('pageerror', (e) => errors.push(e.message));
    p.setDefaultTimeout(process.env.ROLECAST_SLOW_BROWSER === '1' ? 30000 : 10000);
    await p.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== server.origin) {
        errors.push('外部请求');
        return route.abort();
      }
      if (url.pathname.startsWith('/api/')) calls.push(url.pathname.slice(5));
      return route.continue();
    });
    const learn = (key) =>
      p
        .locator('[data-learn="' + key + '"]:visible')
        .first()
        .click();
    const act = (key, id) =>
      p
        .locator('[data-do="' + key + '"]' + (id ? '[data-id=' + id + ']' : '') + ':visible')
        .first()
        .click();
    const close = () => p.locator('#sheet').waitFor({ state: 'hidden' });
    const count = (key) => calls.filter((x) => x === key).length;
    try {
      await p.goto(server.url);
      for (const course of ['judgment', 'resubmit']) {
        const free = course === 'judgment';
        const opts = {
          course,
          format: studyFormatV7,
          first: desktop && !free ? 'panel' : 'manual',
          baseline: 'blank',
          bank: desktop ? 10 : 11,
          rotation: 0,
          variant: Number(!desktop),
        };
        await p.check('#consent');
        await learn('begin');
        for (const probe of probes(host)) await learn('probe' + probe[2]);
        await p.selectOption('#course', course);
        for (const k of ['variant', 'bank', ...(free ? [] : ['first', 'baseline'])])
          await p.selectOption('#' + k, String(opts[k]));
        await learn('configure');
        const before = calls.length;
        for (const d of schedule(opts)) {
          const m = material(host, d);
          if (d.topic !== 'warm') {
            await p.selectOption('#seen', 'new');
            if (await p.isEnabled('#familiar')) await p.selectOption('#familiar', 'first');
          }
          await learn('start');
          if (free) {
            assert.doesNotMatch(await p.innerText('#lesson'), /首次选择 ·/);
            await learn('vote-' + (d.example === 1 ? 'accept' : d.example === 0 ? 'reject' : m.expected));
            assert.match(await p.innerText('#lesson'), /首次选择 ·/);
            await learn('final-' + m.expected);
            continue;
          }
          await learn('ready');
          const rows = plan(m.target.draft, host).rows;
          for (const [i, s] of m.steps.entries()) {
            const id = s.task.id,
              r = rows[i];
            if (d.method === 'manual') {
              for (const [k, v] of Object.entries({
                person: r.role.card.name,
                model: r.route.model,
                effort: r.route.effort,
              })) {
                if ((await p.inputValue('#' + k)) !== v) await p.selectOption('#' + k, v);
              }
              if (i) await p.selectOption('#receive', 'A');
              await learn('send');
              for (const partial of [s.incomplete, s.again].filter(Boolean)) {
                assert.equal(await p.innerText('.receipt pre'), partial);
                await learn('missing');
                await learn('send');
              }
              await learn('pass');
              continue;
            }
            for (let n = 0; n <= (s.again ? 2 : 0); n++) {
              const started = count('start');
              await act('reviewTask', id);
              if (n) {
                await p.locator('#ack').waitFor();
                const diff = await p.innerText('.retry-diff');
                assert.match(diff, /上次未满足/);
                if (n === 2)
                  assert.match(diff, d.condition === 'repeated' ? /连续两次未满足/ : /上一次缺口不同/);
                assert.equal(await p.isChecked('#ack'), false);
                await act('confirmRun');
                assert.equal(count('start'), started);
                await p.check('#ack');
              }
              await act('confirmRun');
              await close();
              assert.equal(count('start'), started + 1);
              await act('accept', id);
              const accept = p.locator('[data-do=doAccept]');
              if (s.again && n < 2) {
                assert.equal(await accept.isDisabled(), true);
                await act('materials', id);
                await act('returnWork', id);
                await close();
              } else {
                if (s.again) {
                  assert.match(await p.innerText('#sheet'), /已回应，未验证/);
                  await p.selectOption('#proof-status', 'passed');
                  await p.selectOption('#proof-inputs', 'unchanged');
                }
                await act('doAccept', id);
                await close();
              }
            }
          }
        }
        if (free) assert.deepEqual(calls.slice(before), []);
        const dl = p.waitForEvent('download');
        await learn('export');
        const raw = JSON.parse(await readFile(await (await dl).path(), 'utf8'));
        const report = summarizeStudy(raw);
        assert.equal(raw.format, studyFormatV7);
        assert.equal(raw.source, 'script');
        assert.equal(report.completed, free ? 12 : 4);
        if (free) {
          assert.equal(report.independent.firstCorrect, 10);
          assert.equal(report.independent.finalCorrect, 12);
          assert.match(await p.innerText('#current-report'), /缺件误验 1\/3 · 完整误退 1\/2/);
          const prefix = structuredClone(raw);
          prefix.rounds.pop();
          await p.setInputFiles(
            '#read-sheet',
            [raw, prefix].map((x, i) => ({
              name: 'copy' + i + '.json',
              mimeType: 'application/json',
              buffer: Buffer.from(JSON.stringify(x)),
            })),
          );
          await p.getByText(/仅保留第 1 份/).click();
          assert.match(await p.innerText('#read-status'), /已排除第 2 份.*前缀.*与本次记录一致/);
        } else {
          for (const r of report.rounds) {
            assert.equal(r.counts.returns, 2);
            assert.deepEqual(
              r.trace.receipts.filter((x) => x.task === 2).map((x) => x.missing),
              [true, true, false],
            );
          }
          assert.equal(report.taskB[1].firstAcceptError.eligible, 0);
        }
        assert.deepEqual(errors, []);
        console.log('PASS', host, course, report.completed, '轮，外部请求 0');
        await learn('clear');
      }
    } catch (error) {
      console.error(errors, (await p.innerText('body')).slice(-760));
      throw error;
    } finally {
      await p.close();
      await server.close();
    }
  }
} finally {
  await browser.close();
}
