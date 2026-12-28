import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';

export async function checkSets({
  page,
  host,
  project,
  output,
  live,
  click,
  response,
  rpc,
  shot,
  id,
  cycles,
  approveRepair,
}) {
  const ctl = (k, n = 0) => page.locator('[data-oc=cs-' + k + ']').nth(n);
  const act = (k, n = 0) => ctl(k, n).click({ timeout: 12000 });
  const wait = async (selector) => {
    await page
      .locator(selector + ':visible,.oc-alert:visible')
      .first()
      .waitFor({ timeout: 45000 });
    if (await page.locator('.oc-alert').isVisible())
      throw Error(await page.locator('.oc-alert').textContent());
  };
  const ready = (k) => wait('[data-oc=cs-' + k + ']');
  const file = (name) => join(project, name),
    read = (name) => readFileSync(file(name), 'utf8'),
    seed = (name, text) => writeFileSync(file(name), text, { flag: 'wx' });
  const approved = async (op) => {
    assert(await ctl(op).isDisabled(), op);
    await page.check('#cs-ack');
    return response('changeSet', () => act(op));
  };
  const scrollShot = async (name) => {
    await page.locator('.oc-pane').evaluate((n) => (n.scrollTop = 0));
    await shot('set-' + name);
    assert(
      await page.evaluate(() =>
        [
          ...document.querySelectorAll('.cs,.cs-target,.cs-group,.cs-file,.cs-foot,.cs-checks,.cs-part'),
        ].every((n) => n.scrollWidth <= n.clientWidth + 1),
      ),
    );
  };
  await page.click('#sheet [data-do=close]');
  await page.waitForSelector('#sheet', { state: 'hidden' });
  await click('outputs');
  await ready('new');
  const target = await page.locator('.oc-document').textContent(),
    old = '保留的说明\n' + target.split('\n')[0] + '\n原版结尾';
  const other = '另一位编辑后来保存的内容';
  seed('a.md', old);
  seed('b.txt', '旧版');
  seed(
    'package.json',
    JSON.stringify({
      name: 'test-checks',
      private: true,
      scripts: {
        build: 'node verify.cjs build',
        test: 'node verify.cjs test',
        lint: 'node --check verify.cjs',
      },
    }),
  );
  seed(
    'verify.cjs',
    "const fs=require('node:fs');const lines=fs.readFileSync('a.md','utf8').split('\\n');if(process.argv[2]==='build'){const html=lines.map(x=>'<p>'+x.replaceAll('&','&amp;').replaceAll('<','&lt;')+'</p>').join('');fs.writeFileSync('sample.html',html)}else if(!lines[2]?.endsWith('。')){console.error('a.md:3:2 末行缺少句号，敏感标记 hidden@example.org');process.exitCode=1}",
  );
  await act('new');
  await ready('add');
  await act('add');
  await wait('[data-path="1"]');
  await page.fill('[data-path="0"]', 'a.md');
  await page.fill('[data-path="1"]', 'b.txt');
  const compare = async () => {
    await approved('compare');
    await ready('prepare');
    assert.equal(await page.locator('[data-file="0"]').count(), 2);
    await page.locator('[data-file="0"]').last().check();
    await act('all', 1);
    await scrollShot('diff');
    await act('prepare');
    await ready('apply');
  };
  await compare();
  writeFileSync(file('b.txt'), other);
  await page.check('#cs-ack');
  await act('apply');
  await page.waitForSelector('.oc-alert:visible', { timeout: 12000 });
  assert.match(await page.locator('.oc-alert').textContent(), /变化/);
  assert(await ctl('apply').isDisabled());
  assert.equal(read('a.md'), old);
  assert.equal(read('b.txt'), other);
  await scrollShot('conflict');
  await act('setup');
  await ready('compare');
  await compare();
  const applied = await approved('apply');
  await ready('script');
  assert.equal(applied.items.length, 2);
  assert.equal(read('a.md'), '保留的说明\n' + target);
  assert.equal(read('b.txt'), target);
  for (const [i, kind] of ['build', 'test', 'lint'].entries()) {
    await act('script', i);
    await ready('execute');
    if (kind === 'test') await scrollShot('command');
    const r = await approved('execute');
    await ready('script');
    assert.equal(r.runs.at(-1).kind, kind);
    assert.equal(r.runs.at(-1).status, kind === 'test' ? 'failed' : 'passed');
    if (kind === 'build') assert(read('sample.html').includes('<p>保留的说明</p>'));
  }
  assert.equal(await ctl('accept').count(), 0);
  await scrollShot('results');
  await page.check('#cs-ack');
  await act('reject');
  await page.waitForFunction(() => document.querySelector('.cs-head span')?.innerText === '已驳回');
  await act('report');
  await ready('download');
  await page.check('#cs-ack');
  const [dl] = await Promise.all([page.waitForEvent('download'), act('download')]);
  const outfile = join(output, host + (live ? '-live' : '') + '-report.json');
  await dl.saveAs(outfile);
  const raw = readFileSync(outfile, 'utf8'),
    report = JSON.parse(raw);
  assert.equal(report.decision, 'rejected');
  assert.equal(report.runs.length, 3);
  assert.equal(report.runs[1].location.line, 3);
  assert(
    !raw.includes('hidden@example.org') &&
      !raw.includes('编辑补充') &&
      !raw.includes('verify.cjs') &&
      !raw.includes('保留的说明'),
  );
  await act('detail');
  await ready('fix');
  await act('fix');
  await wait('#cs-note');
  const revised = '修订标题\n' + target + '。';
  await page.fill(
    '#cs-note',
    cycles
      ? '修订结果应为以下三行原文，逐字输出方括号内的全部内容，保留换行和末尾句号，不含方括号。[' +
          revised +
          ']'
      : '请修订第三行并解释标点。',
  );
  if (cycles) {
    await page.fill('#cs-max', '2');
    await page.fill('#cs-total', '20000');
  }
  await act('quote');
  await ready('draft');
  await scrollShot('repair');
  const draft = await approved('draft');
  await page.waitForSelector('#sheet', { state: 'hidden', timeout: 20000 });
  const p = await rpc('lookup', { id: draft.id }),
    first = await rpc('lookup', { id });
  assert.equal(p.approvals.length + p.runs.length, 0);
  assert.equal(p.automation, null);
  assert.equal(p.rows[1].contract.persona.card.name, first.rows[0].contract.persona.card.name);
  assert.equal(p.rows[1].contract.route.model, first.rows[0].contract.route.model);
  assert.equal(first.runs.length, 1);
  const cycle = cycles
    ? await followCycle({
        host,
        live,
        page,
        click,
        scrollShot,
        response,
        rpc,
        approveRepair,
        act,
        ready,
        approved,
        read,
        output,
        applied,
        p,
        revised,
        target,
      })
    : null;
  if (!cycle) {
    await click('outputs');
    await ready('list');
    await act('list');
    await ready('open');
    await act('open');
  }
  await ready('inspect');
  await act('inspect');
  await ready('undo');
  await scrollShot('undo');
  await approved('undo');
  await page.waitForFunction(() => document.querySelector('.cs-head span')?.innerText === '已回滚');
  assert.equal(read('a.md'), old);
  assert.equal(read('b.txt'), other);
  return {
    files: 2,
    selectedBlocks: 2,
    conflictStopped: true,
    rollback: true,
    commands: report.runs.map((r) => r.status),
    failureLine: 3,
    draftActor: p.rows[1].contract.persona.card.name,
    additionalRuns: cycles ? 1 : 0,
    ...(cycle ? { cycle } : {}),
  };
}

async function followCycle({
  host,
  live,
  page,
  click,
  scrollShot,
  response,
  rpc,
  approveRepair,
  act,
  ready,
  approved,
  read,
  output,
  applied,
  p,
  revised,
  target,
}) {
  assert.equal(p.repairOrigin.set, applied.id);
  await page.waitForSelector('[data-do=repairSet]:visible');
  await click('repairSet');
  await ready('visit');
  await scrollShot('linked');
  await act('visit');
  await page.waitForSelector('#sheet', { state: 'hidden' });
  const ticket = await response('review', () => click('wb-reviewTask'));
  const c = ticket.body.rows[0].contract;
  assert.equal(ticket.body.rows.length, 1);
  assert.equal(c.id, p.id);
  assert(!/只逐字输出项目背景|【项目背景|禁止带出测试代号930/.test(c.brief));
  assert.equal(c.persona.card.name, '文案作者');
  assert.equal(c.budget.startLimit, 1);
  assert.equal(c.budget.tokenLine, 10000);
  assert(!c.extensions && !c.reads.length && !c.writes.length);
  assert(ticket.body.rows[0].estimate.high <= 10000);
  if (live) {
    assert.equal(c.work.files.length + c.work.targets.length + c.work.tools.length, 0);
    if (host === 'dsh') assert(c.requestLimit === 1 && c.retryLimit === 0);
    await page.check('#ack-live');
  }
  approveRepair(p.id);
  const confirmed = await response('view', () => response('confirm', () => click('confirm')));
  assert.equal(confirmed.id, p.id);
  assert.equal(confirmed.approvals.length, 1);
  assert.equal(confirmed.runs.length, 0);
  const start = await response('start', () => click('wb-start'));
  await page.locator('[data-do=wb-accept]:visible').waitFor({ timeout: 150000 });
  const view = await rpc('lookup', { id: p.id });
  assert.equal(view.runs.length, 1);
  const run = view.runs[0];
  assert.equal(run.id, start.id);
  assert.equal(run.state, 'completed');
  if (live) assert.equal(run.result.text.trim(), revised);
  await click('wb-accept');
  await page.waitForSelector('[data-do=doAccept]');
  const final = await response('view', () => response('assess', () => click('doAccept')));
  assert.equal(final.rows[1].state, 'accepted');
  if (!live) {
    // Simulated workers return a canned response. Supply a deterministic local redelivery for UI checks.
    const out = (op, q) => rpc('outputs', { spec: { op, host, plan: p.id, ...q } });
    const v = (await out('list')).items.find((x) => x.task === 'T1');
    const d = await out('save', { id: v.id, ref: v.ref, text: revised, ack: true });
    await out('deliver', { id: v.id, ref: d.ref, ack: true });
  }
  await click('repairSet');
  await ready('recompare');
  await scrollShot('returned');
  await act('recompare');
  await ready('prepare');
  const parts = page.locator('[data-file="0"]');
  assert.equal(await parts.count(), 2);
  await parts.last().check();
  await scrollShot('select');
  await act('prepare');
  await ready('apply');
  await approved('apply');
  assert.equal(read('a.md'), '保留的说明\n' + target + '。');
  assert.equal(read('b.txt'), target);
  await ready('script');
  assert.equal(await page.locator('[data-oc=cs-accept]').count(), 0);
  assert.equal(await page.locator('[data-oc=cs-script]').nth(1).textContent(), '复查失败项');
  await scrollShot('stale');
  for (const i of [1, 0, 2]) {
    await act('script', i);
    await ready('execute');
    const b = await approved('execute');
    assert.equal(b.runs.at(-1).status, 'passed');
    assert.equal(b.runs.at(-1).edition, 1);
    await ready('script');
    if (i === 1) assert.equal(await page.locator('[data-oc=cs-accept]').count(), 0);
  }
  assert(read('sample.html').includes('第二版。</p>'));
  await ready('accept');
  await approved('accept');
  await page.waitForFunction(() => document.querySelector('.cs-head span')?.innerText === '验收通过');
  await scrollShot('approved');
  await act('report');
  await ready('download');
  await page.check('#cs-ack');
  const [download] = await Promise.all([page.waitForEvent('download'), act('download')]);
  const outfile = join(output, host + (live ? '-live' : '') + '-final.json');
  await download.saveAs(outfile);
  const raw = readFileSync(outfile, 'utf8'),
    r = JSON.parse(raw);
  assert.equal(r.outcome, 'accepted');
  assert.equal(r.runs.length, 6);
  assert.equal(r.patches.length, 1);
  assert.equal(r.patches[0].kept, 1);
  assert.equal(r.rounds[0].plan, p.id);
  assert.equal(r.budget.starts, 1);
  assert(!/hidden@example|编辑补充|verify.cjs|保留的说明|修订标题|禁止带出/.test(raw));
  assert.deepEqual(r.checks, { failed: [], stale: [], missing: [] });
  if (live) assert.equal(r.budget.spent, run[host].usage.totalTokens);
  await act('detail');
  return {
    plan: p.id,
    actor: c.persona.card.name,
    model: c.route.model,
    effort: c.route.effort,
    tokens: r.budget.spent,
    requests: run.dsh?.allowed ?? null,
    accepted: true,
    checks: r.runs.map((x) => x.status),
    selection: '1/2',
    extraStarts: 0,
  };
}
