import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
export async function checkOutputs({ host, page, output, run, view, live, click, shot, rpc }) {
  const doc = page.locator('.oc-document').first(),
    control = (k) => page.locator('[data-oc="' + k + '"]').first(),
    act = (k) => control(k).click();
  const wait = (sel) => page.locator(sel).first().waitFor({ timeout: 24000 });
  const original = run.result.text,
    revised = original.trim() + '\n编辑补充 · 第二版';
  const visible = async (value) => {
    await wait('.oc-document');
    assert.equal(await doc.textContent(), value);
  };
  await click('outputs');
  await visible(original);
  await shot('preview');
  await act('edit');
  await page.fill('#oc-edit', '草稿 sample@example.org');
  await page.check('#oc-save-ack');
  assert(await control('save').isDisabled());
  await page.fill('#oc-edit', revised);
  assert(!(await page.isChecked('#oc-save-ack')));
  await page.check('#oc-save-ack');
  await act('save');
  await wait('[data-oc=proof]');
  assert(!(await control('export').count()));
  await act('compare');
  await wait('.oc-diff');
  assert.match(await page.locator('.oc-added').first().textContent(), /编辑补充/);
  await shot('compare');
  await act('back');
  await act('proof');
  await wait('#oc-deliver-ack');
  assert(await control('deliver').isDisabled());
  await page.check('#oc-deliver-ack');
  await act('deliver');
  await wait('.oc-pane .oc-delivered');
  await visible(revised);
  await shot('delivered');
  await page.selectOption('#oc-version', { index: 1 });
  await wait('.oc-pane .oc-accepted');
  await visible(original);
  await page.selectOption('#oc-version', { index: 0 });
  await wait('.oc-pane .oc-delivered');
  await act('pick');
  await page.selectOption('#oc-version', { index: 1 });
  await wait('.oc-pane .oc-accepted');
  assert.equal(await control('pick').textContent(), '改选此版本');
  await act('pick');
  assert.match(await page.locator('.oc-list').innerText(), /已选 V1/);
  await page.selectOption('#oc-version', { index: 0 });
  await wait('.oc-pane .oc-delivered');
  await act('pick');
  assert.match(await page.locator('.oc-list').innerText(), /已选 V2/);
  await act('bundle');
  await wait('#oc-export-ack');
  assert(await control('download').isDisabled());
  await page.check('#oc-export-ack');
  await page.selectOption('#oc-format', 'json');
  assert(!(await page.isChecked('#oc-export-ack')));
  await page.selectOption('#oc-format', 'txt');
  await page.check('#oc-export-ack');
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), act('download')]);
  const file = join(output, host + (live ? '-live' : '') + '-output.txt');
  await d.saveAs(file);
  assert.equal(readFileSync(file, 'utf8'), revised);
  await page.selectOption('#oc-scope', 'history');
  await wait('.oc-pane .oc-empty');
  await page.fill('#oc-query', '未命中示例词890');
  await act('search');
  await wait('.oc-list .oc-empty');
  await page.fill('#oc-query', '编辑补充');
  await page.press('#oc-query', 'Enter');
  await wait('[data-oc=open]');
  await act('open');
  await visible(revised);
  await shot('history');
  const before = await rpc('lookup', { id: view.id });
  assert.equal(before.approvals.length, 1);
  assert.equal(before.runs.length, 1);
  assert.equal(before.runs[0].accepted, run.resultHash);
  assert.equal(before.runs[0].result.text, original);
  assert.equal(before.automation, null);
  await page.click('#sheet [data-do=close]');
  await page.waitForSelector('#sheet', { state: 'hidden' });
  return {
    versions: 2,
    acceptedHashUnchanged: true,
    localOnly: true,
    exportMatches: true,
    history: true,
  };
}
