import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { templates, plan, exportCard } from '../dist/planner/index.js';
const browser = await chromium.launch(
  process.env.BROWSER_BIN
    ? { headless: true, executablePath: process.env.BROWSER_BIN }
    : { channel: 'chrome', headless: true },
);
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 950 }, offline: true });
  const requests = [],
    errors = [];
  page.on('request', (r) => {
    if (!r.url().startsWith('file:')) requests.push(r.url());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(4500);
  await page.goto(new URL('../dist/studio.html', import.meta.url).href);
  const action = (a, v) =>
    page.locator('[data-action="' + a + '"]' + (v ? '[data-value="' + v + '"]' : ''));
  const click = async (a, v) => action(a, v).click();
  const field = (name, scope = '#app') => page.locator(scope + ' [name="' + name + '"]');
  const dialog = () => page.locator('#edit button[type=submit]').click();
  const details = async () => page.locator('#detail').innerText();
  const download = async (name) => {
    const wait = page.waitForEvent('download');
    await click(name);
    const file = await wait;
    return JSON.parse(await readFile(await file.path(), 'utf8'));
  };
  const upload = async (name, content, fileName = 'input.json') => {
    const wait = page.waitForEvent('filechooser');
    await click(name);
    const chooser = await wait;
    await chooser.setFiles({
      name: fileName,
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(content),
    });
    await page.locator('#modal[open]').waitFor();
  };
  assert.equal(await page.locator('button.task').count(), 5);
  assert.match(await details(), /6.2 Sol \/ low/);
  await field('task-effort').selectOption('low');
  await click('inspect');
  await field('name').fill('说明编辑');
  await field('codex-effort').selectOption('high');
  await field('dsh-effort').selectOption('low');
  await page.locator('button[value=assign]').click();
  assert.match(await details(), /锁定冲突/);
  await field('task-effort').selectOption('');
  assert.match(await details(), /6.2 Sol \/ high/);
  const draft = await download('savePlan');
  const report = await download('saveReport');
  assert.deepEqual(report, JSON.parse(JSON.stringify(plan(draft, 'codex'))));
  assert.equal(Object.keys(draft.roles).length, 1);
  await click('host', 'dsh');
  assert.match(await details(), /Flash \/ low/);
  await field('control').selectOption('request');
  assert.match(await details(), /强制核对/);
  assert.equal((await download('saveReport')).summary.firstWaveAgents, 0);
  await field('control').selectOption('stream');
  assert.match(await details(), /Flash \/ low/);
  await click('host', 'codex');
  assert.match(await details(), /需调整方案/);
  assert.equal((await download('saveReport')).rows[2].route, null);
  await field('entry').selectOption('native');
  assert.match(await details(), /派遣前核对/);
  await click('fresh');
  await field('goal', '#edit').fill('根据核实记录整理 README');
  await dialog();
  assert.equal(await page.locator('button.task').count(), 1);
  await click('add');
  await field('title', '#edit').fill('撰写公告');
  await field('dependsOn', '#edit').fill('T9');
  await dialog();
  assert.match(await page.locator('#modalError').innerText(), /不存在/);
  await field('dependsOn', '#edit').fill('T1');
  await field('receiveMode', '#edit').selectOption('some');
  await dialog();
  assert.equal(await page.locator('button.task').count(), 2);
  const restricted = await download('savePlan');
  assert.deepEqual(restricted.tasks[1].receiveFrom, []);
  await upload('loadPlan', JSON.stringify(restricted));
  await dialog();
  assert.deepEqual((await download('saveReport')).rows[1].receiveFrom, []);
  await click('team');
  await upload('importCard', JSON.stringify({ ...templates.editor, script: '<img onerror="alert(1)">' }));
  assert.equal(await page.locator('#edit button[type=submit]').isDisabled(), true);
  assert.equal(await page.locator('#modal img').count(), 0);
  await click('cancel');
  await upload('importCard', exportCard(templates.editor, true), 'role.md');
  await dialog();
  assert.equal(await field('name').inputValue(), templates.editor.name);
  await field('name').fill('测试编辑');
  await click('tasks');
  await click('cancel');
  assert.equal(await field('name').inputValue(), '测试编辑');
  await page.locator('button[value=assign]').click();
  assert.match(await details(), /测试编辑/);
  await upload('loadPlan', JSON.stringify(draft));
  await dialog();
  await click('select', 'T3');
  assert.match(await details(), /6.2 Sol \/ high/);
  await click('swap');
  await dialog();
  assert.match(await details(), /负责人裁定/);
  for (const width of [1360, 1024, 768, 390, 360]) {
    await page.setViewportSize({ width, height: 850 });
    for (const s of ['tasks', 'team']) {
      await click(s);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.equal(overflow, 0, 'Unexpected horizontal overflow for ' + s + ' at ' + width);
    }
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
  console.log(
    'PASS · offline studio, role copies and locks, host and assurance changes, dependencies, import/export, CLI parity, 5 viewport widths, zero remote requests',
  );
} finally {
  await browser.close();
}
