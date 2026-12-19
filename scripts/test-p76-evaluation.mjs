import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { isolated, repo } from '../p0/process.mjs';
import { summarizeTrials } from '../review/trials.mjs';

const url = pathToFileURL(resolve('dist/evaluation.html')).href;
const legacy = [];
const browser = await chromium.launch(
  process.env.BROWSER_BIN ? { executablePath: process.env.BROWSER_BIN } : { channel: 'chrome' },
);
try {
  for (const [host, width, first] of [
    ['codex', 390, 'manual'],
    ['dsh', 1360, 'plugin'],
  ]) {
    const p = await browser.newPage({ viewport: { width, height: 840 }, acceptDownloads: true });
    const errors = [],
      downloads = [];
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('request', (r) => {
      if (r.url() !== url) errors.push('不应联网');
    });
    p.on('download', (f) => downloads.push(f.suggestedFilename()));
    p.setDefaultTimeout(6000);
    const click = (id) => p.click('#' + id);
    const fit = async () =>
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    async function save(key) {
      const ready = p.waitForEvent('download');
      await click(key);
      const file = await ready,
        raw = await readFile(await file.path(), 'utf8');
      assert.doesNotMatch(
        raw,
        /星桥|预约|周二|私人|[A-Z]:\\\\|\.sqlite|username|account|\d{4}-\d\d-\d\dT/i,
      );
      return JSON.parse(raw);
    }
    try {
      await p.goto(url);
      await p.selectOption('#host', host);
      await p.selectOption('#first', first);
      await p.selectOption('#exposure', 'new');
      assert.ok(await p.isDisabled('#begin'));
      await p.check('#consent');
      await click('begin');
      for (const method of first === 'manual' ? ['manual', 'plugin'] : ['plugin', 'manual']) {
        if (method !== first) await click('next');
        await click('route');
        if (method === 'manual') {
          assert.equal(await p.locator('#adjust,#restore').count(), 0);
          await click('check');
          assert.match(await p.innerText('#fault'), /档位未填写/);
          await click('pause');
          await click('resume');
          const [, role, route] = (await p.innerText('.info')).split('·').map((x) => x.trim());
          const [model, effort] = route.split(' / ');
          await p.selectOption('#role0', role);
          await p.selectOption('#model0', model);
          await p.selectOption('#effort0', effort === 'low' ? 'high' : 'low');
          await click('check');
          assert.match(await p.innerText('#fault'), /档位与约定不符/);
          await p.selectOption('#effort0', effort);
        } else {
          await fit();
          assert.ok(await p.isHidden('#editor'));
          assert.equal(await p.evaluate(() => document.activeElement.id), 'check');
          const expected = await p.inputValue('#role0');
          await p.focus('#adjust');
          await p.keyboard.press('Enter');
          assert.equal(await p.evaluate(() => document.activeElement.id), 'role0');
          await p.selectOption('#role0', '');
          await click('restore');
          assert.ok(await p.isHidden('#editor'));
          assert.equal(await p.inputValue('#role0'), expected);
          await click('adjust');
          await p.selectOption('#model0', '');
          await click('check');
          assert.equal(await p.evaluate(() => document.activeElement.id), 'model0');
          assert.equal(await p.getAttribute('#model0', 'aria-invalid'), 'true');
          await click('restore');
          await fit();
        }
        await click('check');
        await fit();
        assert.equal(await p.evaluate(() => document.activeElement.tagName), 'H2');
        assert.match(await p.innerText('.compare'), /任务约定[\s\S]*收到的回包/);
        if (method === 'plugin') {
          await click('accept');
          assert.match(await p.innerText('#fault'), /核对约定行数/);
        }
        await click('format');
      }
      await fit();
      assert.ok((await p.innerText('body')).includes('档位不一致'));
      assert.deepEqual(downloads, []);
      const x = await save('export-detail'),
        v2 = await save('export');
      legacy.push(v2);
      assert.deepEqual(x.sheet, v2);
      assert.equal(v2.format, 'agent-rolecast/trials-v2');
      assert.equal(x.format, 'agent-rolecast/evaluation-v1');
      assert.deepEqual(downloads, [
        'rolecast-evaluation-' + host + '-details.json',
        'rolecast-evaluation-' + host + '.json',
      ]);
      const a = summarizeTrials(x).pairs[0],
        b = summarizeTrials(v2).pairs[0];
      assert.ok(a.timingComparable, JSON.stringify(a.timingIssues));
      assert.equal(a.source, 'script');
      assert.equal(a.host, host);
      assert.deepEqual(a.phaseDeltaSeconds, b.phaseDeltaSeconds);
      assert.deepEqual(
        a.operations.map((o) => o.exposure),
        ['new', 'repeat'],
      );
      assert.equal(b.operations[0].corrections, null);
      const manual = a.operations.find((o) => o.method === 'manual').corrections;
      assert.equal(manual.checks, 2);
      assert.deepEqual(manual.effort, { empty: 1, mismatch: 1 });
      assert.deepEqual(manual.role, { empty: 1, mismatch: 0 });
      assert.equal(manual.model.empty, 1);
      const plugin = a.operations.find((o) => o.method === 'plugin').corrections;
      assert.equal(plugin.disposition.accept, 1);
      assert.equal(plugin.checks, 1);
      assert.equal(plugin.role.empty, 0);
      assert.equal(plugin.model.empty, 1);
      await click('reset');
      assert.ok(await p.isDisabled('#begin'));
      await p.check('#consent');
      await click('begin');
      await click('route');
      await click('stop');
      const partial = summarizeTrials(await save('export-detail')).pairs[0];
      assert.equal(partial.timingComparable, false);
      assert.equal(partial.operations[0].corrections.checks, 0);
      assert.equal(partial.operations[0].exposure, 'unknown');
      await click('reset');
      await p.selectOption('#host', host);
      await p.selectOption('#task', '2');
      await p.selectOption('#first', 'plugin');
      await p.check('#consent');
      await click('begin');
      await click('route');
      await click('adjust');
      await p.selectOption('#role0', '');
      await p.selectOption('#model1', '');
      await click('check');
      await p.click('[data-restore="0"]');
      assert.equal(await p.getAttribute('#model1', 'aria-invalid'), 'true');
      assert.match(await p.innerText('#fault'), /第 2 项模型未填写/);
      assert.notEqual(await p.inputValue('#role0'), '');
      assert.equal(await p.inputValue('#model1'), '');
      await fit();
      await click('restore');
      await click('check');
      await click('accept');
      assert.match(await p.innerText('#fault'), /覆盖的项数/);
      await click('evidence');
      assert.ok(await p.isVisible('#next'));
      await click('end');
      await click('reset');
      await p.selectOption('#host', host);
      await p.selectOption('#task', 'all');
      await p.selectOption('#first', 'plugin');
      await p.selectOption('#exposure0', 'repeat');
      await p.selectOption('#exposure1', 'new');
      await fit();
      await p.check('#consent');
      await click('begin');
      await click('route');
      await click('check');
      await click('format');
      await click('next');
      await click('route');
      const [, role, combo] = (await p.innerText('.info')).split('·').map((t) => t.trim());
      const [model, effort] = combo.split(' / ');
      for (const [key, value] of Object.entries({ role, model, effort }))
        await p.selectOption('#' + key + '0', value);
      await click('check');
      await click('format');
      await click('next');
      await click('stop');
      const mixed = await save('export-detail');
      assert.deepEqual(
        mixed.details.map((d) => d.exposure),
        ['repeat', 'repeat', 'new'],
      );
      assert.ok(await p.evaluate(() => localStorage.length === 0 && sessionStorage.length === 0));
      assert.deepEqual(errors, []);
      console.log(
        'PASS',
        host,
        width,
        'px · 同意、离席、分项与全部恢复、纠正、处置、两种导出、清空，联网 0',
      );
    } catch (err) {
      console.error(errors, (await p.innerText('body')).slice(-310));
      throw err;
    } finally {
      await p.close();
    }
  }
} finally {
  await browser.close();
}

if (process.argv.includes('--legacy')) {
  for (const [version, folder, pin] of [
    ...(process.argv.includes('--include-p76')
      ? [['p7.6', '.p76', 'a469cf6d704e80f999e63185c2f66421f4860ad7b1f760d242fa16cd06a831e7']]
      : []),
    ['p7.4', '.p74', 'ee9a82c6d65db2a36ce2d48a01e0cd0a6009032d8b814c32c9935c3b70c453b1'],
    ['p7.5', '.p75', 'fe3c0ad219238ec74103f8ed80bf7ceb9fdf6f61b43957e227ba9721e2268c37'],
  ]) {
    const file = join(repo, folder, 'agent-rolecast-0.0.1-' + version + '.tgz');
    assert.equal(
      createHash('sha256')
        .update(await readFile(file))
        .digest('hex'),
      pin,
    );
    await isolated('p76-reader', async ({ home, env }) => {
      execFileSync('tar', ['-xzf', file, '-C', home], { env, windowsHide: true });
      const old = await import(pathToFileURL(join(home, 'package', 'review', 'trials.mjs')));
      for (const v2 of legacy)
        assert.deepEqual(old.summarizeTrials(v2).groups, summarizeTrials(v2).groups);
      console.log('PASS', version, '原包可读取双宿主新版练习的兼容导出');
    });
  }
}
