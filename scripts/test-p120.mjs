import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { isolated } from '../p0/process.mjs';
import { pathToFileURL } from 'node:url';
const base = process.argv.includes('--installed')
  ? '../.p200/package-smoke/node_modules/agent-rolecast/'
  : '../';
const { startPanel } = await import(base + 'review/server.mjs');
const { levels } = await import(base + 'panel/console.mjs');
export async function exerciseConsole({
  page,
  host,
  server,
  live = false,
  firstRef,
  secondRef,
  report,
  onStart,
  verifyRun,
  afterApproval,
  buildPlan,
}) {
  const response = async (op, fn) => {
    const expected = page.waitForResponse((r) => r.url() === server.origin + '/api/' + op);
    const [r] = await Promise.all([expected, fn()]);
    const value = await r.json();
    if (!r.ok()) throw Error(op + ' ' + value.code + ' ' + String(value.message).slice(0, 150));
    return value;
  };
  const click = (name, id) =>
    page
      .locator('[data-do="' + name + '"]' + (id ? '[data-id="' + id + '"]' : '') + ':visible')
      .first()
      .click();
  const team = (op, key) =>
    page
      .locator('[data-team="' + op + '"]' + (key ? '[data-ref="' + key + '"]' : ''))
      .first()
      .click();
  const close = () => page.locator('#sheet').waitFor({ state: 'hidden' });
  const capture = async (name) => {
    const node = page.locator('.rc-board');
    const box = await node.evaluate((el) => ({
      width: el.scrollWidth,
      inner: el.clientWidth,
      body: document.documentElement.scrollWidth,
      screen: innerWidth,
    }));
    assert.ok(box.width <= box.inner + 1 && box.body <= box.screen + 1, JSON.stringify(box));
    await node.screenshot({
      path: join('.p160', host + (live ? '-live-' : '-console-') + name + '.png'),
    });
  };
  const setStage = async (i, actor, name, instruction) => {
    await team('step', String(i));
    await page.selectOption('#team-actor', actor);
    await page.fill('#team-step', name);
    await page.fill('#team-instruction', instruction);
    await page.fill('#team-acceptance', '仅交付本步指定内容');
  };
  let view, used;
  if (buildPlan) {
    view = await buildPlan({ page, host, click, response, firstRef, secondRef, report });
  } else {
    report.stage = 'library';
    await page.fill('#role-title', '为虚构写作工具制作一条春季标语，严格按本步要求交付。');
    await response('teamList', () => click('teams'));
    if (!live) {
      await page.locator('[data-template-id="team/parallel"]').waitFor();
      await page.screenshot({ path: '.p160/' + host + '-team-gallery.png' });
    }
    await team('edit', 'team/copy');
    await page.fill('#team-name', '春季品牌策划组');
    await page.fill('#team-keys', '春季标语');
    await team('step', '3');
    await team('remove');
    await setStage(
      0,
      firstRef || 'editor',
      '提取受众代号',
      '阅读指定的 audience-key Skill。首次使用第一期的两个汉字，有本轮修订要求时按新要求选择代号。调用 rolecast_check，plugin 填 P1，text 填两个汉字，检查通过后只回复这两个汉字。',
    );
    await setStage(
      1,
      secondRef || 'writer',
      '撰写品牌正文',
      '按指定的 rolecast-proof Skill 提取固定正文，保留标点，不加前缀。调用 rolecast_check，plugin 填 P1，text 填完整正文，通过后只回复检查过的正文。',
    );
    await page.check('#team-parallel');
    await setStage(
      2,
      'editor',
      '汇总成稿',
      '将 T1 已验收的两字代号与 T2 已验收的完整正文拼接，中间加一个全角冒号。保留所有原有标点。只回复拼接后的一行，不加任何其他内容。',
    );
    await page.check('#team-carry');
    await page.locator('#sheet .content').evaluate((n) => (n.scrollTop = 0));
    if (!live) await page.screenshot({ path: '.p160/' + host + '-team-edit.png' });
    const ref = await response('saveTeam', () => team('save'));
    await page.locator('[data-template-id="' + ref + '"]').waitFor();
    const downloaded = page.waitForEvent('download');
    page.once('dialog', (d) => d.accept());
    await team('export', ref);
    const file = await downloaded,
      path = await file.path();
    const body = readFileSync(path, 'utf8');
    assert.ok(!/project\/studio|bindings|permissions|agent-rolecast\/panel|rolecast-bindings/.test(body));
    assert.equal(JSON.parse(body).team.steps[1].parallel, true);
    await team('import');
    await response('importTeam', () => page.setInputFiles('#team-file', path));
    await page.locator('.tl-import').waitFor();
    if (live) {
      assert.equal(await page.locator('#team-actor').inputValue(), '');
      await page.selectOption('#team-actor', firstRef);
      await team('step', '1');
      await page.selectOption('#team-actor', secondRef);
    }
    await page.fill('#team-name', '春季协作 · 已导入');
    await page.fill('#team-keys', '');
    used = await response('saveTeam', () => team('apply'));
    await close();
    assert.notEqual(ref, used);
    assert.match(await page.innerText('#role-detail'), /同组并行/);
    report.imported = true;
    report.stage = 'create';
    view = await response('view', () => click('assignRole'));
  }
  const rows = view.rows;
  assert.deepEqual(
    levels(rows).map((g) => g.length),
    [2, 1],
  );
  assert.deepEqual(rows[2].contract.receiveFrom, ['T1', 'T2']);
  assert.ok(rows.every((r) => !r.contract.blocked.length && r.contract.method === 'agent'));
  assert.equal(await page.locator('.rc-node').count(), 3);
  const get = async () =>
    page.evaluate(async (id) => {
      const r = await fetch('/api/lookup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + sessionStorage.getItem('rolecast'),
        },
        body: JSON.stringify({ id }),
      });
      if (!r.ok) throw Error('lookup');
      return r.json();
    }, view.id);
  async function approve(rev) {
    report.stage = 'review ' + rev;
    await click('all');
    const check = await response('review', () => click('review'));
    assert.deepEqual(check.body.launch.ids, rev === 1 ? ['T1', 'T2'] : ['T1']);
    assert.deepEqual(
      check.body.rows.map((r) => r.id),
      rev === 1 ? ['T1', 'T2', 'T3'] : ['T1', 'T3'],
    );
    if (rev === 2) {
      assert.ok(check.body.rows.every((r) => r.retry));
      await page.check('#ack');
    }
    if (live) {
      assert.ok(
        check.body.rows.every(
          (r) =>
            !r.contract.work.files.length &&
            !r.contract.work.targets.length &&
            !r.contract.blocked.length,
        ),
      );
      await onStart(check, rev, response);
      await page.check('#ack-extensions');
      await page.check('#ack-live');
    }
    await response('confirm', () => click('confirm'));
    await close();
  }
  const runGroup = async (rev, indices) => {
    report.stage = 'start ' + rev + ' ' + indices.join();
    const started = await response('view', () => click('runGroup'));
    if (live && indices.length === 2) await capture('running');
    const end = Date.now() + 170000;
    let state = started;
    while (
      state.rows.some(
        (r, i) => indices.includes(i) && ['sending', 'running', 'claimed'].includes(r.state),
      ) &&
      Date.now() < end
    ) {
      await page.waitForTimeout(900);
      state = await get();
    }
    for (const i of indices) {
      const r = state.rows[i];
      if (r.state !== 'completed')
        throw Error(
          'Unexpected state ' + r.id + ' ' + r.state + ' ' + String(r.run?.reason).slice(0, 90),
        );
      if (live) await verifyRun(r, rev);
    }
    if (live && indices.length === 2) {
      const [one, two] = state.rows.map((r) => r.run);
      report.overlapMs =
        Math.min(one.lastEvidenceAt, two.lastEvidenceAt) - Math.max(one.sentAt, two.sentAt);
      assert.ok(report.overlapMs > 0, 'dispatches did not overlap');
    }
    for (const i of indices)
      await page
        .locator('[data-do=accept][data-id="T' + (i + 1) + '"]')
        .first()
        .waitFor();
    return state;
  };
  const assess = async (i, reject = false) => {
    report.stage = 'assess ' + i;
    await click(live ? 'accept' : 'boardAccept', 'T' + (i + 1));
    if (reject) {
      await page.selectOption('#return-reason', 'coverage');
      await page.fill('#finding', '本地记录 3715，原计划换期');
    }
    const result = await response('assess', () => click(reject ? 'returnWork' : 'doAccept'));
    assert.equal(result.state, reject ? 'failed' : 'accepted');
    await close();
  };
  await approve(1);
  if (afterApproval) return afterApproval({ get, response, click, assess, close, used, view, capture });
  await capture('ready');
  const first = await runGroup(1, [0, 1]);
  await assess(1);
  assert.equal((await get()).launch.ids.length, 0);
  await capture('partial');
  await assess(0);
  const firstMerge = await runGroup(1, [2]);
  assert.deepEqual(
    firstMerge.rows[2].run.inputs.map((x) => x.from),
    ['T1', 'T2'],
  );
  await assess(2, true);
  await capture('return');
  report.stage = 'rework';
  await page.locator('.rc-board [data-do=handoffBack]').click();
  await page.selectOption('#fix-target', 'T1');
  await page.fill('#fix-note', '请改为第二期指定的代号。仍须按原要求检查并仅交付两个汉字。');
  const preview = await response('previewRework', () => click('checkFix'));
  assert.deepEqual(preview.affected, ['T1', 'T3']);
  assert.deepEqual(preview.preserved, ['T2']);
  if (!live) await page.screenshot({ path: '.p160/' + host + '-impact.png' });
  await response('rework', () => click('commitFix'));
  await close();
  const next = await get();
  assert.equal(next.revision, 2);
  assert.equal(next.rows[1].run.id, first.rows[1].run.id);
  assert.ok(!JSON.stringify(next.source).includes('3715'));
  assert.equal(next.rows[1].state, 'accepted');
  assert.equal(next.launch.ids.length, 0);
  report.preserved = true;
  await approve(2);
  const second = await runGroup(2, [0]);
  await assess(0);
  const merged = await runGroup(2, [2]);
  assert.deepEqual(
    merged.rows[2].run.inputs.map((x) => x.hash),
    [second.rows[0].run.resultHash, first.rows[1].run.resultHash],
  );
  await assess(2);
  const final = await get();
  assert.ok(final.rows.every((x) => x.state === 'accepted'));
  assert.equal(final.runs.length, 5);
  await capture('done');
  if (!live) {
    await click('boardRun', 'T2');
    await page.locator('#sheet[open]').waitFor();
    await click('close');
    await close();
  }
  report.stage = 'done';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  mkdirSync('.p160', { recursive: true });
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    for (const host of ['codex', 'dsh']) {
      await isolated('p120-' + host, async (ctx) => {
        const home = join(ctx.home, 'ledger'),
          project = ctx.cwd;
        const panel = await startPanel({ home, project });
        const page = await browser.newPage({
          viewport: { width: host === 'codex' ? 1380 : 390, height: 940 },
        });
        page.setDefaultTimeout(12000);
        const report = {};
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        try {
          await page.route('**/*', (r) =>
            new URL(r.request().url()).origin === panel.origin ? r.continue() : r.abort(),
          );
          await page.goto(panel.url);
          await page.locator('#role-title').waitFor();
          await page.selectOption('#host', host);
          await exerciseConsole({ page, host, server: panel, report });
          assert.deepEqual(errors, []);
          console.log(
            'PASS',
            host,
            'isolated Edge simulated console, import, two-stage join, rejection and rework',
            report,
          );
        } catch (err) {
          console.log(
            'FAIL',
            host,
            report,
            errors,
            err.message.slice(0, 260),
            (await page.innerText('body')).slice(-160),
          );
          await page.screenshot({ path: '.p160/' + host + '-failure.png' });
          throw err;
        } finally {
          await page.close();
          await panel.close();
        }
      });
    }
  } finally {
    await browser.close();
  }
}
