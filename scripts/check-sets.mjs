import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';

export async function checkSets({ page, host, project, output, live, click, response, rpc, shot, id }) {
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
  await page.fill('#cs-note', '请修订第三行并解释标点。');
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
  await click('outputs');
  await ready('list');
  await act('list');
  await ready('open');
  await act('open');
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
    additionalRuns: 0,
  };
}
