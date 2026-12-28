import assert from 'node:assert/strict';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

export async function checkProject({
  page,
  host,
  project,
  live,
  output,
  click,
  shot,
  rpc,
  response,
  id,
}) {
  const file = join(project, 'sample-delivery.txt'),
    before = '旧版 · 只供测试\r\n',
    external = '另一位编辑刚刚保存。\r\n';
  writeFileSync(file, before, { flag: 'wx' });
  const ctl = (name) => page.locator('[data-oc=pf-' + name + ']').first();
  const act = (name) => ctl(name).click({ timeout: 12000 });
  const wait = async (sel) => {
    await page
      .locator(sel + ':visible,.oc-alert:visible')
      .first()
      .waitFor({ timeout: 26000 });
    if (await page.locator('.oc-alert').isVisible())
      throw Error(await page.locator('.oc-alert').innerText());
  };
  const ack = () => page.check('#pf-ack');
  const writing = async (op) => {
    assert(await ctl(op).isDisabled());
    await ack();
    return response('projectFlow', () => act(op));
  };
  const body = () => readFileSync(file, 'utf8');
  await page.click('#sheet [data-do=close]');
  await page.waitForSelector('#sheet', { state: 'hidden' });
  await click('outputs');
  await wait('[data-oc=pf-path]');
  const target = await page.locator('.oc-document').textContent();
  assert(target.includes('编辑补充'));
  await act('path');
  await page.fill('#pf-path', 'sample-delivery.txt');
  await writing('compare');
  await wait('[data-oc=pf-apply]');
  assert.equal(body(), before);
  await shot('project-compare');
  writeFileSync(file, external);
  await ack();
  await act('apply');
  await page.waitForSelector('.oc-alert:visible', { timeout: 12000 });
  assert.match(await page.locator('.oc-alert').innerText(), /文件已变化/);
  assert.equal(body(), external);
  assert(await ctl('apply').isDisabled());
  assert(!(await page.isChecked('#pf-ack')));
  await shot('conflict');
  await response('projectFlow', () => act('recheck'));
  await page.waitForFunction(() => document.querySelector('.oc-removed')?.textContent.includes('另一位'));
  const applied = await writing('apply');
  await wait('[data-oc=pf-inspect]');
  assert(applied.verified && body() === target);
  await shot('verified');
  await act('inspect');
  await wait('[data-oc=pf-rollback]');
  await shot('rollback');
  const rolled = await writing('rollback');
  assert.equal(rolled.status, 'rolled');
  assert.equal(body(), external);
  await act('vault');
  const pass = randomUUID();
  await page.fill('#pf-pass', pass);
  await page.fill('#pf-again', pass);
  await ack();
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 18000 }), act('backup')]);
  const path = join(output, host + (live ? '-live' : '') + '-backup.json');
  await dl.saveAs(path);
  assert(!readFileSync(path, 'utf8').includes('编辑补充'));
  await page.locator('[data-oc=back]').click();
  await wait('[data-oc=clear]');
  page.once('dialog', (d) => d.accept());
  await page.locator('[data-oc=clear]').click();
  await page.waitForSelector('.oc-pane .oc-accepted', { timeout: 12000 });
  await act('vault');
  await act('import');
  await page.setInputFiles('#pf-file', path);
  await page.fill('#pf-pass', pass);
  await act('preview');
  await wait('[data-oc=pf-restore]');
  await shot('restore');
  const restored = await writing('restore');
  assert.equal(restored.addVersions, 1);
  assert.equal(body(), external);
  await page.waitForSelector('.oc-pane .oc-empty');
  await page.locator('[data-oc=open]').first().click();
  await wait('.oc-pane .oc-delivered');
  assert.equal(await page.locator('.oc-document').textContent(), target);
  await act('transfer');
  await wait('#pf-actor');
  await page.selectOption('#pf-actor', 'editor');
  await page.fill('#pf-instruction', '请核对文案的语气与标点，只提出修改建议。');
  await act('route');
  await wait('[data-oc=pf-handoff]');
  await shot('handoff');
  if (!live) {
    await act('adjust');
    await wait('#pf-actor');
    assert.equal(await page.inputValue('#pf-actor'), 'editor');
    assert.equal(await page.inputValue('#pf-excerpt'), target);
    assert.match(await page.inputValue('#pf-instruction'), /标点/);
    await act('route');
    await wait('[data-oc=pf-handoff]');
  }
  const next = await writing('handoff');
  await page.waitForSelector('#sheet', { state: 'hidden', timeout: 12000 });
  assert.notEqual(next.id, id);
  const p = await rpc('lookup', { id: next.id });
  assert.equal(p.approvals.length + p.runs.length, 0);
  assert.equal(p.automation, null);
  assert.equal(p.rows[0].manual.result.text, target);
  assert.equal(p.rows[1].contract.persona.card.name, '文档编辑');
  const prev = await rpc('lookup', { id });
  assert.equal(prev.approvals.length, 1);
  assert.equal(prev.runs.length, 1);
  return {
    conflictStopped: true,
    verified: true,
    rollbackMatches: true,
    encryptedRestore: true,
    downstream: 'editor',
    newPermits: 0,
    newRuns: 0,
  };
}
