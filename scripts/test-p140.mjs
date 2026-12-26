import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { isolated } from '../p0/process.mjs';
import { runPanelTests } from './test-p130.mjs';

async function rpc(page, op, b = {}) {
  return page.evaluate(
    async ([op, body]) => {
      const res = await fetch('/api/' + op, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + sessionStorage.getItem('rolecast'),
        },
        body: JSON.stringify(body),
      });
      const v = await res.json();
      if (!res.ok) throw Error(v.message);
      return v;
    },
    [op, b],
  );
}
export async function exerciseLearning({
  page,
  get,
  click,
  response,
  close,
  used,
  screenshot,
  host,
  report,
  live,
}) {
  report.stage = 'learning';
  const p = await get();
  const data = await response('learning', () => click('learning'));
  const group = data.groups.find((g) => g.ref === used);
  assert.equal(data.links[p.id], group.key);
  assert.equal(data.signals.length, 0);
  assert.equal(group.members.length, 3);
  assert.equal(group.metrics.auto, live ? 2 : 0);
  assert.equal(group.metrics.use, 0);
  assert.equal(group.metrics.tokens, report.group.tokens);
  const tab = (i) => page.locator('[data-ltab="' + i + '"]').click();
  const overview = () => page.locator('.lc-stats').waitFor();
  await overview();
  const final = p.rows.at(-1).run;
  const vote = async (value) => {
    await page.locator('[data-run="' + final.id + '"][data-rate="' + value + '"]').click();
    const before = await get();
    assert.equal(before.runs.length, 3);
    await response('learning', () => page.locator('[data-confirm]').click());
    await page.getByText('已更新本机评价。', { exact: false }).waitFor();
  };
  await vote('edit');
  const rec = await rpc(page, 'learning', { host });
  assert.equal(rec.ratings[final.id].value, 'edit');
  assert.equal(rec.signals[0].total, 1);
  assert.equal(rec.signals[0].good, 0);
  await page.locator('#sheet .content').evaluate((n) => (n.scrollTop = 0));
  await screenshot('learning');
  await tab(1);
  assert.equal(await page.locator('.lc-members article').count(), 3);
  await screenshot('members');
  await tab(2);
  assert.match(await page.innerText('.lc-section'), /需修改 1/);
  await screenshot('advice');
  await page.locator('[data-copy]').click();
  await page.locator('#team-name').waitFor();
  assert.match(await page.inputValue('#team-name'), /副本/);
  assert.equal(await page.inputValue('#team-keys'), '');
  await click('close');
  await close();
  const { teams } = await rpc(page, 'teamList');
  const t = teams.find((t) => t.id === used);
  assert.ok(t);
  assert.equal(teams.filter((x) => x.name.includes('副本')).length, 0);
  await click('learning');
  await overview();
  await vote('clear');
  const after = await rpc(page, 'learning', { host });
  assert.equal(after.signals.length, 0);
  await click('close');
  await close();
  // Only modify this disposable project template. No approval, launch or feedback is carried to v2.
  const change = structuredClone(t.steps);
  change[2].acceptance = '汇总后复核标点与事实';
  const next = await rpc(page, 'saveTeam', {
    spec: { ref: used, team: { name: t.name, summary: t.summary, steps: change, keywords: t.keywords } },
  });
  const versions = await response('learning', () => click('learning'));
  const v2 = versions.groups.find((x) => x.ref === next);
  const v1 = versions.groups.find((x) => x.ref === used);
  assert.equal(v2.family, v1.family);
  assert.equal(v1.current, false);
  assert.equal(v2.current, true);
  assert.equal(v2.plans, 0);
  assert.equal(v1.finished, 1);
  await page.selectOption('[data-group]', v2.key);
  await tab(3);
  await page.locator('.lc-compare').first().waitFor();
  assert.match(await page.innerText('.lc-section'), /指令或验收标准/);
  assert.match(await page.innerText('.lc-section'), /样本偏少/);
  const overflow = await page
    .locator('.learning-dialog .content')
    .evaluate((el) => el.scrollWidth - el.clientWidth);
  assert.ok(overflow <= 1, 'learning width ' + overflow);
  await screenshot('versions');
  await click('close');
  await close();
  const done = await get();
  assert.deepEqual(done.runs, p.runs);
  assert.deepEqual(done.approvals, p.approvals);
  assert.equal(done.automation, null);
  assert.equal(done.revision, 1);
  report.learning = {
    members: 3,
    auto: group.metrics.auto,
    initialVotes: 0,
    testVoteWithdrawn: true,
    version1Plans: 1,
    version2Plans: 0,
    extraStarts: 0,
  };
}
async function checkPicks() {
  const base = process.argv.includes('--installed')
    ? '../.p140/package-smoke/node_modules/agent-rolecast/'
    : '../';
  const { startPanel } = await import(base + 'review/server.mjs');
  const { Engine } = await import(base + 'review/engine.mjs');
  const { saveTeam, teamDraft } = await import(base + 'review/teams.mjs');
  const { rateDelivery } = await import(base + 'review/learning.mjs');
  await isolated('p140-recommend', async (ctx) => {
    const opts = { home: join(ctx.home, 'ledger'), project: ctx.cwd };
    const e = new Engine(opts);
    const role = await saveTeam(e, {
      ref: null,
      team: {
        name: '品牌双人组',
        summary: '起草与交付',
        keywords: [],
        steps: [
          { actor: 'writer', name: '初稿', instruction: '撰写', carry: false },
          { actor: 'editor', name: '成稿', instruction: '定稿', carry: true },
        ],
      },
    });
    try {
      for (const title of ['宣传文案 春', '文案 夏', '文案 秋']) {
        const draft = teamDraft(e.roles, { title, role }, e.capabilities);
        const id = e.create({ host: 'codex', draft, teamRef: role }),
          session = 'i'.repeat(40);
        const q = e.review(session, id, 1, ['T1', 'T2']);
        const a = e.confirm(session, q.key, q.seal);
        let run;
        for (const p of a.permits) {
          run = e.start(id, 1, p.id);
          e.accept(id, 1, run.id, run.resultHash);
        }
        rateDelivery(e, id, 1, { run: run.id, hash: run.resultHash, value: 'use', previous: 0 });
      }
    } finally {
      e.close();
    }
    const server = await startPanel(opts),
      browser = await chromium.launch({ channel: 'msedge', headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 1340, height: 960 } });
      await page.goto(server.url);
      await page.click('[data-do=roles]');
      await page.fill('#role-title', '冬季主题文案');
      const hint = page.locator('[data-history]');
      await hint.waitFor();
      assert.equal(await hint.count(), 1);
      assert.match(await page.innerText('#match'), /文案作者/);
      await page.screenshot({ path: '.p140/recommend.png' });
      await hint.click();
      assert.match(await page.innerText('#match'), /已指定.*品牌双人组/);
      await page.fill('#role-title', '写一本安装教程');
      assert.match(await page.innerText('#match'), /已指定.*品牌双人组/);
      await page.click('#auto-role');
      assert.equal(await hint.count(), 0);
      assert.equal((await rpc(page, 'list')).plans.length, 3);
      console.log('PASS recommendation is optional and changing text preserves explicit choice');
    } finally {
      await browser.close();
      await server.close();
    }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runPanelTests(exerciseLearning);
  await checkPicks();
}
