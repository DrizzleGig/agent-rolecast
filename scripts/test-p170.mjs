import { join } from 'node:path';
import { mkdirSync, existsSync, writeFileSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { isolated } from '../p0/process.mjs';
const installed = process.argv.includes('--installed');
const base = installed ? '../.p190/package-smoke/node_modules/agent-rolecast/' : '../';
const { startPanel } = await import(base + 'review/server.mjs');
const output = join(import.meta.dirname, '..', '.p170');
mkdirSync(output, { recursive: true });
const live = process.argv[2] === '--live';
const hosts = live ? process.argv.slice(3) : ['codex', 'dsh'];
assert.ok(
  hosts.length &&
    hosts.every((x) => ['codex', 'dsh'].includes(x)) &&
    new Set(hosts).size === hosts.length,
);
const browser = await chromium.launch({ headless: true, channel: 'msedge' });
async function exercise(host, root, project, home, fixture) {
  const lock = join(root, 'started');
  if (live && existsSync(lock)) throw Error('This fixture already has a live authorization. No repeats.');
  const options = {
    home,
    project,
    ...(!live
      ? {
          capabilityOptions: {
            fixture,
            userHome: root,
            dshHome: fixture.env.DSH_HOME,
            agentsHome: join(root, 'agents'),
          },
        }
      : host === 'codex'
        ? { codex: true }
        : { dsh: true, models: ['deepseek-flash', 'deepseek-v4-pro'], provider: 'deepseek-account' }),
  };
  const panel = await startPanel(options);
  const page = await browser.newPage({
    viewport: { width: live ? 1440 : host === 'codex' ? 1360 : 390, height: 960 },
  });
  page.setDefaultTimeout(25000);
  const errors = [],
    ops = [];
  const report = { host, stage: 'open' };
  const save = () => {
    if (live) writeFileSync(join(root, 'summary.json'), JSON.stringify(report, null, 2));
  };
  const shot = async (name) => {
    await page.locator('#sheet[open] .content').evaluateAll((ns) => ns.forEach((n) => (n.scrollTop = 0)));
    await page.screenshot({ path: join(output, host + (live ? '-live-' : '-') + name + '.png') });
    if (name !== 'failure')
      assert.ok(
        await page.evaluate(() =>
          [
            document.documentElement,
            ...document.querySelectorAll('#sheet,#sheet .content,.cv,.pm,.pm-side,.pm-item,.pm-summary'),
          ].every((n) => n.scrollWidth <= n.clientWidth + 1),
        ),
      );
  };
  const click = (op) =>
    page
      .locator('[data-do="' + op + '"]:visible')
      .first()
      .click();
  const talk = (op, n = 0) =>
    page
      .locator('[data-talk="' + op + '"]')
      .nth(n)
      .click();
  const response = async (op, fn) => {
    const [r] = await Promise.all([
      page.waitForResponse((r) => r.url() === panel.origin + '/api/' + op),
      fn(),
    ]);
    const data = await r.json();
    if (!r.ok()) throw Error(op + ' ' + data.code + ' ' + String(data.message).slice(0, 120));
    return data;
  };
  const rpc = async (op, data = {}) =>
    page.evaluate(
      async ({ op, data }) => {
        const r = await fetch('/api/' + op, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + sessionStorage.getItem('rolecast'),
          },
          body: JSON.stringify(data),
        });
        const v = await r.json();
        if (!r.ok) throw Error(v.code + ' ' + v.message);
        return v;
      },
      { op, data },
    );
  try {
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (route) => {
      const u = new URL(route.request().url());
      if (u.origin !== panel.origin) return route.abort();
      if (u.pathname.startsWith('/api/')) ops.push(u.pathname.slice(5));
      return route.continue();
    });
    const info = await response('list', () => page.goto(panel.url));
    assert.equal(!!info.live, live);
    if (!live) await page.selectOption('#host', host);
    else {
      assert.equal(info.host, host);
      report.version = info.version;
    }
    report.stage = 'memory';
    const mem = (name) =>
      page
        .locator('[data-mem="' + name + '"]:visible')
        .first()
        .click();
    const open = () => response('listMemory', () => page.locator('[data-np=memory]').first().click());
    const headline = '松笺，留住刚冒头的灵感。';
    const goal = '为虚构的笔记工具写一句首页文案。';
    const reference = '旧代号棠梨905';
    const examples = [
      ['background', '旧版内部记录', reference],
      ['decision', '首页文案定稿', '沿用已定稿的主页短句，不做改写。'],
      ['preference', '一句话交付', '只交付指定句子的原文，保留标点，不加引号和说明。'],
      ['role', '首页文案负责人', 'writer'],
      ['background', '松笺 · 产品首页', '虚构工具的首页指定句子为「' + headline + '」'],
    ];
    if (!live) {
      await shot('entry');
      const empty = await response('listMemory', () => click('projectMemory'));
      assert.deepEqual(empty.items, []);
      assert.ok(!ops.includes('previewPlan'));
      await mem('back');
      await page.click('#sheet [data-do=close]');
    }
    await page.fill('#role-title', goal);
    const p = await response('previewPlan', () => click('planner'));
    assert.equal(p.spec.steps.length, 1);
    assert.equal(p.spec.steps[0].actor, 'writer');
    assert.ok(!p.memorySeal);
    assert.equal((await open()).items.length, 0);
    for (const [kind, title, value] of examples) {
      await mem('new');
      await page.check('input[name=pm-kind][value=' + kind + ']');
      await page.fill('#pm-title', title);
      if (kind === 'role') await page.selectOption('#pm-actor', value);
      else {
        if (kind === 'decision') {
          await mem('outline');
          assert.match(await page.inputValue('#pm-body'), /T1/);
        }
        await page.fill('#pm-body', value);
      }
      assert.ok(await page.isDisabled('[data-mem=store]'));
      await page.check('#pm-local');
      const row = await response('changeMemory', () => mem('store'));
      assert.equal(row.version, 1);
      await page.locator('.pm-item').filter({ hasText: title }).waitFor();
    }
    if (!live) {
      await mem('new');
      await page.fill('#pm-title', '临时记忆');
      await page.fill('#pm-body', '<img src=x onerror="alert(1)">');
      await page.check('#pm-local');
      await response('changeMemory', () => mem('store'));
      const temporary = page.locator('.pm-item').filter({ hasText: '临时记忆' });
      await temporary.waitFor();
      assert.equal(await temporary.locator('img').count(), 0);
      await temporary.locator('[data-mem=edit]').click();
      await page.fill('#pm-body', '替换临时记忆');
      await page.check('#pm-local');
      const changed = await response('changeMemory', () => mem('store'));
      assert.equal(changed.version, 2);
      page.once('dialog', (d) => d.accept());
      await response('changeMemory', () => temporary.locator('[data-mem=forget]').click());
    }
    const entries = (await rpc('listMemory', { host })).items;
    assert.equal(entries.length, 5);
    assert.equal((await rpc('list')).plans.length, 0);
    assert.ok(!JSON.stringify(await rpc('list')).includes(reference));
    await mem('back');
    assert.equal((await open()).items.length, 5);
    await page.fill('#pm-search', '松笺');
    assert.equal(await page.locator('.pm-item').count(), 1);
    await page.fill('#pm-search', '');
    await page.locator('[data-mem=filter][data-kind=role]').click();
    assert.equal(await page.locator('.pm-item').count(), 1);
    await page.locator('[data-mem=filter][data-kind=all]').click();
    const pick = (title) =>
      page.locator('.pm-item').filter({ hasText: title }).locator('[data-mem=pick]').click();
    for (const [, title] of examples.slice(1)) await pick(title);
    assert.equal(await page.locator('.pm-item.is-used').count(), 4);
    await shot('library');
    const selected = await response('previewPlan', () => mem('apply'));
    assert.equal(selected.info[0].memory.length, 4);
    assert.equal(selected.spec.goal, goal);
    assert.ok(selected.memorySeal);
    await page.locator('.pm-summary').waitFor();
    assert.ok(await page.isDisabled('#np-ack'));
    await assert.rejects(rpc('savePlanned', { key: selected.key, ack: true }), /CONSENT/);
    await page.check('#pm-ack');
    await page.fill(
      '#np-instruction',
      '只逐字输出项目背景中「」内的指定句子，保留标点，不要引号。不附加其他字符。',
    );
    assert.ok(!(await page.isChecked('#pm-ack')));
    await page.fill('[data-limit=tokenLine]', '10000');
    await page.fill('[data-limit=startLimit]', '1');
    if (live && host === 'dsh') await page.fill('[data-limit=requestLimit]', '1');
    const ready = await response('previewPlan', () => page.click('[data-np=refresh]'));
    assert.equal(ready.info[0].memory.length, 4);
    assert.ok(ready.key && ready.forecast.high <= 10000);
    assert.equal(ready.spec.budget.startLimit, 1);
    assert.deepEqual(ready.problems, []);
    await shot('review');
    if (live) {
      await talk('model');
      const quote = await response('quoteAdvice', () => talk('quote'));
      assert.ok(quote.content.includes(goal));
      for (const value of [headline, reference, ...examples.map((x) => x[1])])
        assert.ok(!quote.content.includes(value));
      assert.ok(!ops.includes('askAdvice'));
      assert.deepEqual(await rpc('adviceHistory'), []);
      await talk('local');
    }
    assert.equal((await rpc('list')).plans.length, 0);
    if (!live) {
      const n = entries.find((n) => n.kind === 'decision');
      await rpc('changeMemory', {
        ack: true,
        spec: {
          host,
          op: 'edit',
          id: n.id,
          version: n.version,
          entry: { kind: n.kind, title: n.title, body: n.body + '沿用第二次决定。' },
        },
      });
      await page.check('#pm-ack');
      await page.check('#np-ack');
      await assert.rejects(
        response('savePlanned', () => page.click('[data-np=save]')),
        /STALE/,
      );
      await page.locator('#np-status').filter({ hasText: '记忆' }).waitFor();
      await open();
      await pick(n.title);
      const restored = await response('previewPlan', () => mem('apply'));
      assert.equal(restored.info[0].memory.find((r) => r.id === n.id).version, 2);
      assert.equal(restored.spec.budget.tokenLine, 10000);
      assert.ok(!(await page.isChecked('#pm-ack')));
    }
    await page.check('#pm-ack');
    await page.check('#np-ack');
    const view = await response('view', () =>
      response('savePlanned', () => page.click('[data-np=save]')),
    );
    const card = view.rows[0].contract;
    assert.ok(card.brief.includes(headline) && card.brief.includes('定稿'));
    assert.ok(card.acceptance.includes('只交付指定句子'));
    assert.ok(!JSON.stringify(view).includes(reference));
    assert.equal(view.approvals.length + view.runs.length, 0);
    assert.equal(view.automation, null);
    assert.equal(view.source.budget.tokenLine, 10000);
    report.memory = {
      stored: entries.length,
      selected: 4,
      automatic: 0,
      unselectedInDraft: false,
      approvalsBefore: 0,
      advisorInvocations: 0,
    };
    if (live) {
      report.stage = 'task';
      save();
      const scope = { id: view.id, rev: 1 };
      assert.equal(view.rows.length, 1);
      const ticket = await rpc('review', { ...scope, ids: ['T1'] });
      const row = ticket.body.rows[0],
        c = row.contract;
      assert.ok(
        row.estimate.high <= 10000 && c.budget.startLimit === 1 && c.persona.card.name === '文案作者',
      );
      assert.ok(!c.work.targets.length && !c.work.files.length && !c.work.tools.length && !c.extensions);
      if (host === 'dsh') assert.equal(c.requestLimit, 1);
      writeFileSync(lock, 'one live task only', { flag: 'wx' });
      const approval = await rpc('confirm', {
        key: ticket.key,
        seal: ticket.seal,
        ackRetry: false,
        ackLive: true,
      });
      const started = await rpc('start', {
        ...scope,
        permit: approval.permits[0].id,
        scenario: 'normal',
      });
      const end = Date.now() + 120000;
      let run = started;
      while (['claimed', 'sending', 'running'].includes(run.state) && Date.now() < end) {
        await page.waitForTimeout(750);
        run = (await rpc('lookup', { id: view.id })).runs[0];
      }
      assert.equal(run.state, 'completed');
      assert.equal(run.result.text.trim(), headline);
      const final = await rpc('accept', { ...scope, run: run.id, resultHash: run.resultHash });
      assert.equal(final.state, 'accepted');
      const state = await rpc('lookup', { id: view.id });
      assert.equal(state.runs.length, 1);
      assert.equal(state.approvals.length, 1);
      assert.equal(state.automation, null);
      assert.equal((await rpc('adviceHistory')).length, 0);
      report.task = {
        model: c.route.model,
        effort: c.route.effort,
        run: run.id,
        tokens: run[host].usage.totalTokens,
        requests: run.dsh?.allowed ?? null,
        accepted: final.state === 'accepted',
      };
    }
    assert.deepEqual(errors, []);
    report.stage = 'done';
    console.log('PASS', JSON.stringify(report));
  } catch (e) {
    await shot('failure').catch(() => {});
    console.error(host, report.stage, errors, ops.slice(-8));
    throw e;
  } finally {
    save();
    await page.close();
    await panel.close();
  }
}
async function recheck(host) {
  const root = join(output, 'real-' + host),
    summary = JSON.parse(readFileSync(join(root, 'summary.json'), 'utf8'));
  assert.ok(summary.host === host && summary.task.accepted && summary.stage === 'done');
  const panel = await startPanel({
    project: join(root, 'project'),
    home: join(root, 'ledger'),
    ...(host === 'codex'
      ? { codex: true }
      : { dsh: true, models: ['deepseek-flash', 'deepseek-v4-pro'], provider: 'deepseek-account' }),
  });
  const page = await browser.newPage({ viewport: { width: 1360, height: 960 } });
  const permitted = ['pair', 'list', 'view', 'lookup', 'learningHints', 'listMemory', 'previewPlan'];
  const blocked = [];
  try {
    await page.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.origin !== panel.origin) return r.abort();
      if (u.pathname.startsWith('/api/') && !permitted.includes(u.pathname.slice(5))) {
        blocked.push(u.pathname);
        return r.abort();
      }
      return r.continue();
    });
    async function follow(op, fn) {
      const [res] = await Promise.all([
        page.waitForResponse((r) => r.url() === panel.origin + '/api/' + op),
        fn(),
      ]);
      const v = await res.json();
      assert.ok(res.ok(), v.message);
      return v;
    }
    const info = await follow('list', () => page.goto(panel.url));
    assert.ok(
      info.live && info.host === host && info.version === summary.version && info.plans.length === 1,
    );
    await page.locator('[data-do=roles]:visible').first().click();
    await page.fill('#role-title', '先整理更新日志，再独立复核');
    const preview = await follow('previewPlan', () =>
      page.locator('#sheet [data-do=planner]:visible').first().click(),
    );
    assert.equal(preview.spec.steps[0].actor, 'editor');
    assert.equal(preview.spec.steps.length, 2);
    assert.ok(!preview.memorySeal && !JSON.stringify(preview).includes('旧代号棠梨905'));
    const entries = await follow('listMemory', () => page.locator('[data-np=memory]').first().click());
    assert.equal(entries.items.length, 5);
    assert.equal(await page.locator('.pm-item.is-used').count(), 0);
    for (const text of ['首页文案负责人', '松笺 · 产品首页']) {
      await page.locator('.pm-item').filter({ hasText: text }).locator('[data-mem=pick]').click();
    }
    await page.selectOption('#pm-step', '1');
    await page.locator('.pm-item').filter({ hasText: '一句话交付' }).locator('[data-mem=pick]').click();
    const next = await follow('previewPlan', () => page.click('[data-mem=apply]'));
    assert.equal(next.spec.steps[0].actor, 'writer');
    assert.deepEqual(
      next.info.map((r) => r.memory.map((n) => n.kind)),
      [['role', 'background'], ['preference']],
    );
    assert.doesNotMatch(JSON.stringify(next.info[1]), /松笺/);
    assert.deepEqual(next.spec.budget, preview.spec.budget);
    await page.waitForSelector('.pm-summary .pm-flow');
    assert.ok(await page.isDisabled('#np-ack'));
    await page.screenshot({ path: join(output, host + '-reuse.png') });
    assert.deepEqual(blocked, []);
    console.log(
      'PASS',
      host,
      'reopened, 5 local memories, 0 automatic, 3 reused on 2 steps, forwarding disclosure, no launch',
    );
  } finally {
    await page.close();
    await panel.close();
  }
}
try {
  for (const host of hosts) {
    if (process.argv.includes('--recheck')) {
      await recheck(host);
      continue;
    }
    if (live) {
      const root = join(output, 'real-' + host),
        project = join(root, 'project');
      mkdirSync(project, { recursive: true });
      await exercise(host, root, project, join(root, 'ledger'));
    } else
      await isolated('p170-' + host, (ctx) =>
        exercise(host, ctx.home, ctx.cwd, join(ctx.home, 'ledger'), ctx),
      );
  }
} finally {
  await browser.close();
}
