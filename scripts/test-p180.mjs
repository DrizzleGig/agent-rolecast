import { join } from 'node:path';
import { mkdirSync, existsSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { isolated } from '../p0/process.mjs';
const installed = process.argv.includes('--installed');
const base = installed ? '../.p190/package-smoke/node_modules/agent-rolecast/' : '../';
const { startPanel } = await import(base + 'review/server.mjs');
const output = join(import.meta.dirname, '..', '.p180');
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
  page.setDefaultTimeout(65000);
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
            ...document.querySelectorAll(
              '#sheet,#sheet .content,.cv,.pm,.pm-side,.pm-item,.pm-summary,.mg-tabs,.mg-extract',
            ),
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

    const mem = (name) =>
      page
        .locator('[data-mem="' + name + '"]:visible')
        .first()
        .click();

    report.stage = 'governance';
    const headline = '青汀，给想法留一页。';
    const goal = '为虚构的青汀笔记工具写一句官网首页文案。';
    const hiddenText = '旧版代号玉兰405';
    const other = 'demo@example.org';
    const data = [
      ['青汀 · 首页文案', '首页指定句子为「' + headline + '」'],
      ['内部记录', hiddenText],
      ['青汀 · 联系人', other],
      ['青汀 · 旧标准', '去年的口号', { expires: '2020-06-01' }],
      ['首页语气', '活泼', { kind: 'decision' }],
      ['首页语气', '克制', { kind: 'decision' }],
      ['首页交付要求', '逐字保留指定句子及标点，不加引号，不作解释。', { kind: 'preference' }],
    ];
    const mode = (name) => page.click('[data-mode="' + name + '"]');
    const count = async (n) => assert.equal(await page.locator('.pm-item').count(), n);
    const list = async () => (await rpc('listMemory', { host })).items;
    for (const [title, body, patch] of data) {
      const spec = { op: 'add', host, entry: { kind: 'background', title, body, ...patch } };
      if (body === other) {
        await assert.rejects(rpc('changeMemory', { spec, ack: true }), /CONSENT/);
        spec.riskAck = true;
      }
      await rpc('changeMemory', { spec, ack: true });
    }
    await page.fill('#role-title', goal);
    const start = await response('previewPlan', () => click('planner'));
    assert.equal(start.spec.steps.length, 1);
    assert.equal(start.spec.steps[0].actor, 'writer');
    assert.equal(start.memoryHints.counts[0], 2);
    assert.equal(start.memoryHints.review, 4);
    assert.ok(!start.memorySeal && !JSON.stringify(start).includes(headline));
    await page.locator('[data-np=memory]').first().click();
    await page.waitForSelector('.mg-dash');
    await count(7);
    assert.equal(await page.locator('.pm-item.is-used').count(), 0);
    assert.ok(!(await page.locator('.pm').textContent()).includes(other));
    await mode('risk');
    await count(1);
    assert.ok(await page.isDisabled('.pm-item [data-mem=pick]'));
    await mem('edit');
    await page.locator('#mg-risk:visible').waitFor();
    await page.check('#pm-local');
    assert.ok(await page.isDisabled('[data-mem=store]'));
    await page.check('#mg-sensitive');
    assert.ok(!(await page.isDisabled('[data-mem=store]')));
    await page.fill('#pm-title', '改动会清除授权');
    assert.ok(!(await page.isChecked('#mg-sensitive')));
    await mem('cancel');
    await mode('time');
    await count(1);
    assert.ok(await page.isDisabled('.pm-item [data-mem=pick]'));
    await mode('conflict');
    await count(2);
    await page.locator('.mg-peers summary').first().click();
    await shot('conflicts');
    if (!live) {
      await page.locator('.pm-item [data-mem=pick]').first().click();
      const cautioned = await response('previewPlan', () => mem('apply'));
      assert.ok(cautioned.reviewNeeded);
      await page.locator('#mg-warning:visible').waitFor();
      assert.ok(await page.isDisabled('#pm-ack'));
      await page.check('#mg-ack');
      assert.ok(!(await page.isDisabled('#pm-ack')));
      await page.locator('[data-np=memory]').first().click();
      await mode('conflict');
      await page.locator('.is-used [data-mem=pick]').click();
    }
    await mode('recommended');
    await count(2);
    await page.mouse.move(1, 1);
    await shot('recommended');
    await page.locator('.pm-item').filter({ hasText: '首页交付要求' }).locator('[data-mem=pick]').click();
    await page
      .locator('.pm-item')
      .filter({ hasText: '青汀 · 首页文案' })
      .locator('[data-mem=pick]')
      .click();
    assert.equal(await page.locator('.pm-item.is-used').count(), 2);
    const attached = await response('previewPlan', () => mem('apply'));
    assert.equal(attached.info[0].memory.length, 2);
    assert.equal(attached.spec.goal, goal);
    await page.fill(
      '#np-instruction',
      '只逐字输出项目背景中「」内的指定句子，保留标点，不要引号。不附加其他字符。',
    );
    await page.fill('[data-limit=tokenLine]', '10000');
    await page.fill('[data-limit=startLimit]', '1');
    if (live && host === 'dsh') await page.fill('[data-limit=requestLimit]', '1');
    const ready = await response('previewPlan', () => page.click('[data-np=refresh]'));
    assert.ok(ready.key && ready.forecast.high <= 10000 && !ready.reviewNeeded);
    if (live) {
      await talk('model');
      const quote = await response('quoteAdvice', () => talk('quote'));
      assert.ok(quote.content.includes(goal));
      for (const v of [headline, hiddenText, other]) assert.ok(!quote.content.includes(v));
      assert.ok(!ops.includes('askAdvice'));
      await talk('local');
    }
    await page.check('#pm-ack');
    await page.check('#np-ack');
    const view = await response('view', () =>
      response('savePlanned', () => page.click('[data-np=save]')),
    );
    assert.ok(view.rows[0].contract.brief.includes(headline));
    for (const v of [other, hiddenText, '去年的口号', '首页语气'])
      assert.ok(!JSON.stringify(view).includes(v));
    assert.equal(view.approvals.length + view.runs.length, 0);
    assert.equal(view.automation, null);
    report.memory = {
      stored: 7,
      matches: 2,
      selected: 2,
      automatic: 0,
      review: 4,
      unselectedInDraft: false,
      approvalsBefore: 0,
      advisorInvocations: 0,
    };
    {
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
      if (live)
        assert.ok(
          !c.work.targets.length && !c.work.files.length && !c.work.tools.length && !c.extensions,
        );
      else assert.ok(!c.reads.length && !c.writes.length && !c.extensions);
      if (live && host === 'dsh') assert.equal(c.requestLimit, 1);
      if (live) writeFileSync(lock, 'one live task only', { flag: 'wx' });
      const approval = await rpc('confirm', {
        key: ticket.key,
        seal: ticket.seal,
        ackRetry: false,
        ...(live ? { ackLive: true } : {}),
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
      if (live) assert.equal(run.result.text.trim(), headline);
      const final = await rpc('accept', { ...scope, run: run.id, resultHash: run.resultHash });
      assert.equal(final.state, 'accepted');
      const state = await rpc('lookup', { id: view.id });
      assert.equal(state.runs.length, 1);
      assert.equal(state.approvals.length, 1);
      assert.equal(state.automation, null);
      if (live) assert.equal((await rpc('adviceHistory')).length, 0);
      report.task = {
        model: c.route.model,
        effort: c.route.effort,
        run: run.id,
        tokens: live ? run[host].usage.totalTokens : 0,
        requests: run.dsh?.allowed ?? null,
        accepted: final.state === 'accepted',
      };
    }

    report.stage = 'suggestions';
    save();
    await response('view', () => click('refresh'));
    await page.locator('[data-do=memoryCandidates]:visible').first().waitFor();
    await response('listMemory', () => click('memoryCandidates'));
    await page.waitForSelector('.mg-candidate');
    const num = await page.locator('.mg-candidate').count();
    if (live) assert.ok((await page.locator('.mg-extract').textContent()).includes(headline));
    assert.equal((await list()).length, 7);
    await page.mouse.move(1, 1);
    await shot('extract');
    const candidate = page.locator('.mg-candidate').first();
    await candidate.locator('[data-mem=adopt]').click();
    assert.ok(!(await page.isChecked('#pm-local')));
    await mem('cancel');
    assert.equal((await list()).length, 7);
    if (!live) {
      page.once('dialog', (dialog) => dialog.accept());
      await response('changeMemory', () =>
        page.locator('.pm-item').filter({ hasText: hiddenText }).locator('[data-mem=forget]').click(),
      );
      await page.waitForFunction(() => document.querySelectorAll('.pm-item').length === 6);
      assert.equal(await page.locator('.mg-candidate').count(), num);
      await rpc('changeMemory', {
        spec: { op: 'add', host, entry: { kind: 'background', title: '内部记录', body: hiddenText } },
        ack: true,
      });
    }
    if (num > 1) await mem('dismiss');
    await mem('adopt');
    await page.fill('#pm-title', '本次验收 · 保留条目');
    await page.check('#pm-local');
    await response('changeMemory', () => mem('store'));
    assert.equal((await list()).length, 8);
    assert.ok(!ops.includes('askAdvice'));
    report.extraction = { count: num, autoSaved: 0, confirmed: 1 };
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
try {
  for (const host of hosts) {
    if (live) {
      const root = join(output, 'real-' + host),
        project = join(root, 'project');
      mkdirSync(project, { recursive: true });
      await exercise(host, root, project, join(root, 'ledger'));
    } else
      await isolated('p180-' + host, (ctx) =>
        exercise(host, ctx.home, ctx.cwd, join(ctx.home, 'ledger'), ctx),
      );
  }
} finally {
  await browser.close();
}
