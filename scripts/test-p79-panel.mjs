import { readFile } from 'node:fs/promises';
import { summarizeStudy } from '../panel/study.mjs';
// 本机脚本复现。使用独立练习服务，无外部请求，不接入真人评测会话。
// 先只核准 A、B，保留 C 待更正。在 B 缺件时分别尝试验收与按默认原因退回。
// 检查提示和退回入口的可见范围。脚本点击不计作真人数据。
import { chromium } from 'playwright-core';
import { startPanel } from '../review/server.mjs';
import { schedule, probes, material } from '../panel/lessons.mjs';
import { plan } from '../dist/planner/index.js';
import assert from 'node:assert/strict';
const required = process.argv.includes('--required');
const browser = await chromium.launch(
  process.env.BROWSER_BIN
    ? { executablePath: process.env.BROWSER_BIN, headless: true }
    : { channel: 'chrome', headless: true },
);
try {
  for (const [host, width] of [
    ['dsh', 1360],
    ['dsh', 390],
    ['codex', 1360],
    ['codex', 390],
  ]) {
    const s = await startPanel({ exercise: host });
    const p = await browser.newPage({ viewport: { width, height: 850 }, acceptDownloads: true });
    const log = { host, width, external: 0, starts: 0 };
    p.setDefaultTimeout(9000);
    let assess = 0;
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.origin !== s.origin) {
        log.external++;
        return r.abort();
      }
      if (u.pathname === '/api/start') log.starts++;
      if (u.pathname === '/api/assess') assess++;
      return r.continue();
    });
    const learn = (k) =>
      p
        .locator('[data-learn="' + k + '"]:visible')
        .first()
        .click();
    const press = (k, i) =>
      p
        .locator('[data-do="' + k + '"]' + (i ? '[data-id="' + i + '"]' : '') + ':visible')
        .first()
        .click();
    const close = () => p.locator('#sheet').waitFor({ state: 'hidden' });
    const bank = required ? (host === 'dsh' ? 7 : 6) : 2;
    const setup = {
      bank,
      course: 'evidence',
      first: 'panel',
      variant: 1,
      baseline: 'reuse',
      rotation: 0,
    };
    const list = schedule(setup);
    const open = async () => {
      if (await p.locator('#seen').count()) {
        assert.ok(await p.locator('[data-learn=start]').isDisabled());
        await p.selectOption('#seen', 'unknown');
        assert.match(await p.innerText('#eligible'), /不计算/);
        await p.selectOption('#seen', 'new');
      }
      await learn('start');
      await learn('ready');
    };
    try {
      await p.goto(s.url);
      assert.equal(await p.evaluate(() => navigator.webdriver), true);
      await p.check('#consent');
      await learn('begin');
      for (const q of probes(host)) await learn('probe' + q[2]);
      for (const k of ['first', 'variant', 'course', 'baseline'])
        await p.selectOption('#' + k, '' + setup[k]);
      await p.selectOption('#bank', String(bank));
      await learn('configure');
      await open();
      await press('all');
      await press('review');
      await press('confirmRun');
      await close();
      await press('accept', 'A');
      await press('doAccept', 'A');
      await close();
      await open();
      const r = plan(material(host, list[1]).target.draft, host).rows[0];
      for (const [k, v] of Object.entries({
        person: r.role.card.name,
        model: r.route.model,
        effort: r.route.effort,
      }))
        await p.selectOption('#' + k, v);
      await learn('send');
      await learn('pass');
      await open();
      const mismatch = async (k, id) => {
        const w = p.waitForResponse((r) =>
          r.url().endsWith(k === 'confirm' ? '/api/confirm' : '/api/assess'),
        );
        await press(k, id);
        const reply = await (await w).json();
        assert.equal(reply.code, 'LAB_MISMATCH');
        await p.locator('#sheet #error').waitFor({ state: 'visible' });
        return reply.message;
      };
      await press('all');
      await press('review');
      log.cBlocked = await mismatch('confirm');
      log.visibleRemedyInReview = await p.locator('#sheet [data-do=reviewContext]:visible').count();
      assert.ok(log.visibleRemedyInReview >= 1);
      await press('close');
      await close();
      for (const id of ['A', 'B', 'C'])
        await p.locator('[data-pick="' + id + '"]').setChecked(id !== 'C');
      await press('review');
      await press('confirmRun');
      await close();
      await press('accept', 'A');
      await press('doAccept', 'A');
      await close();
      await press('start', 'B');
      await p.locator('[data-do=accept][data-id=B]:visible').waitFor();
      log.guideB = await p.innerText('#guide-step');
      await press('accept', 'B');
      const view = () =>
        p.evaluate(() => {
          const c = document.querySelector('#sheet .content');
          const rect = c.getBoundingClientRect();
          const info = (sel) => {
            const e = c.querySelector(sel);
            if (!e) return null;
            const b = e.getBoundingClientRect();
            return {
              text: e.innerText?.slice(0, 75),
              fullyVisible: b.top >= rect.top && b.bottom <= rect.bottom,
              visiblePx: Math.max(
                0,
                Math.round(Math.min(b.bottom, rect.bottom) - Math.max(b.top, rect.top)),
              ),
            };
          };
          return {
            warning: info('.receipt-action strong'),
            action: info('[data-do=materials]'),
            reason: info('#return-reason'),
            error: info('#error'),
            scroll: c.scrollTop,
            maxScroll: c.scrollHeight - c.clientHeight,
          };
        });
      log.before = await view();
      if (process.env.P79_SCREENSHOTS)
        await p.screenshot({ path: '.p79/b-receipt-' + host + '-' + width + '.png' });
      assert.ok(
        log.before.action?.fullyVisible && log.before.warning?.fullyVisible,
        JSON.stringify(log.before),
      );
      log.defaultReason = await p.inputValue('#return-reason');
      assert.equal(log.defaultReason, 'other');
      if (required) {
        assert.ok(await p.locator('[data-do=doAccept]').isDisabled());
        assert.equal(await p.locator('[data-do=start][data-id=C]').count(), 0);
      } else log.acceptBlocked = await mismatch('doAccept', 'B');
      await p.waitForTimeout(200);
      log.after = await view();
      log.returnBlocked = await mismatch('returnWork', 'B');
      assert.notEqual(log.acceptBlocked, log.returnBlocked);
      assert.match(log.guideB, /^B · 打开原稿/);
      const materialButton = p.locator('#sheet [data-do=materials]');
      assert.match(
        await p.innerText('.receipt-action'),
        required ? (host === 'dsh' ? /862/ : /743/) : host === 'dsh' ? /153/ : /143/,
      );
      const n = assess;
      if (width === 390) await materialButton.press('Enter');
      else await materialButton.click();
      assert.equal(await p.inputValue('#return-reason'), 'materials');
      assert.match(await p.innerText('#material-preview'), /下游 C.*预留上沿/s);
      assert.equal(assess, n);
      if (process.env.P79_SCREENSHOTS)
        await p.screenshot({ path: '.p79/b-confirm-' + host + '-' + width + '.png' });
      assert.ok(
        await p.evaluate(() =>
          ['#sheet .content', '.receipt-action'].every((k) => {
            const x = document.querySelector(k);
            return x.scrollWidth <= x.clientWidth + 2;
          }),
        ),
      );
      const acceptButton = p.locator('#sheet [data-do=doAccept]');
      assert.equal(await acceptButton.isVisible(), false);
      await press('cancelMaterials');
      assert.equal(await acceptButton.isVisible(), true);
      assert.equal(await p.inputValue('#return-reason'), 'other');
      assert.equal(await p.locator('#material-preview').isVisible(), false);
      await p.locator('#return-reason').press('End');
      await p.locator('#return-reason').press('ArrowUp');
      assert.equal(await p.inputValue('#return-reason'), 'materials');
      assert.equal(await acceptButton.isVisible(), false);
      assert.equal(assess, n);
      await p.locator('[data-do=returnWork]').evaluate((x) => {
        x.click();
        x.click();
      });
      await close();
      log.guideAfterReturn = await p.innerText('#guide-step');
      assert.match(log.guideAfterReturn, /^B · 已退回/);
      assert.equal(assess, n + 1);
      assert.equal(log.starts, 3);
      await p.check('[data-pick=B]');
      await press('review');
      await p.check('#ack');
      await press('confirmRun');
      await close();
      await press('accept', 'B');
      assert.equal(await materialButton.count(), 0);
      await press('doAccept', 'B');
      await close();
      assert.match(await p.innerText('#guide-step'), /^C 等待 A、B，只接收 B/);
      await p.check('[data-pick=C]');
      await press('review');
      await press('reviewContext', 'C');
      assert.ok(!(await p.isChecked('[name=receive][value=A]')));
      assert.ok(!(await p.isChecked('[name=receive][value=B]')));
      await p.check('[name=receive][value=B]');
      await press('previewContext');
      await press('save');
      await p.locator('#sheet [data-do=confirmRun]').waitFor();
      assert.match(await p.innerText('#sheet'), /C 等待 A、B，只接收 B/);
      assert.equal(log.starts, 4);
      await press('confirmRun');
      await close();
      await press('accept', 'C');
      await press('doAccept', 'C');
      await close();
      assert.equal(log.starts, 5);
      await learn('end');
      const download = p.waitForEvent('download');
      await learn('export');
      const file = await download;
      const raw = JSON.parse(await readFile(await file.path(), 'utf8'));
      const report = summarizeStudy(raw);
      assert.equal(report.source, 'script');
      assert.equal(report.bank, bank);
      assert.ok(file.suggestedFilename().includes(report.session));
      const row = report.rounds[0];
      assert.deepEqual(row.actions, {
        wrongAccept: required ? 0 : 1,
        wrongReturn: 0,
        wrongReason: 1,
        repeatSubmit: 1,
        chooseMaterials: 1,
        wrongHandoff: 1,
      });
      assert.equal(row.operations.counts.cancelMaterials, 1);
      assert.equal(row.operations.counts.listMaterials, 1);
      assert.equal(row.operations.starts[1].preApproved, true);
      assert.equal(row.operations.starts[2].preApproved, false);
      assert.equal(row.operations.receipts[1].missing, true);
      assert.equal(row.operations.receipts[2].missing, false);
      assert.equal(row.counts.accepted, 3);
      assert.equal(row.counts.returns, 1);
      assert.deepEqual(errors, []);
      log.source = 'script';
      assert.equal(log.external, 0);
      console.log(
        required ? 'PASS P7.10 必需编号' : 'PASS P7.9',
        host,
        width,
        '先确认 A、B，退回补证、重复提交保护、修改交接后重审 C，外部请求 0',
      );
    } catch (err) {
      console.error(JSON.stringify(log), (await p.innerText('body')).slice(-320));
      throw err;
    } finally {
      await p.close();
      await s.close();
    }
  }
} finally {
  await browser.close();
}
