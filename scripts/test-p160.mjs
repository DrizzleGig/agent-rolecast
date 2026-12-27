import { join } from 'node:path';
import { mkdirSync, existsSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { isolated } from '../p0/process.mjs';
const installed = process.argv.includes('--installed');
const base = installed ? '../.p160/package-smoke/node_modules/agent-rolecast/' : '../';
const { startPanel } = await import(base + 'review/server.mjs');
const output = join(import.meta.dirname, '..', '.p160');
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
  page.setDefaultTimeout(90000);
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
            ...document.querySelectorAll('#sheet,#sheet .content,.cv,.cv-diff,.cv-bar'),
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
    report.stage = 'local';
    const goal = live
      ? '为虚构的笔记工具墨页写一句产品文案，面向新作者。'
      : '并行写文案和公告，最后统一审核';
    await page.fill('#role-title', goal);
    const first = await response('previewPlan', () => click('planner'));
    await page.waitForSelector('.cv [data-talk=choice]');
    await shot('clarify');
    const reply = await response('previewPlan', () => talk('choice', 0));
    assert.notEqual(first.spec.goal, reply.spec.goal);
    await page.waitForSelector('.cv-diff');
    assert.ok(await page.isDisabled('#np-ack'));
    await talk('apply');
    assert.equal(await page.inputValue('#np-goal'), reply.spec.goal);
    await talk('edit');
    await page.fill('#cv-text', '去掉 T7，立即启动');
    await talk('editSend');
    await page.locator('.cv-error:visible').waitFor();
    const adjust = async (text) => {
      await page.fill('#cv-text', text);
      const next = await response('previewPlan', () => talk('editSend'));
      await page.waitForSelector('.cv-diff');
      return next;
    };
    const phrase = live
      ? '预算改为 10000，并发改为 1，启动上限改为 1' + (host === 'dsh' ? '，每步请求改为 1' : '')
      : '去掉运营，让文案作者多写两个版本，预算改为 1 万，并发改为 1';
    const edited = await adjust(phrase);
    assert.equal(edited.spec.budget.tokenLine, 10000);
    assert.equal(edited.spec.maxParallel, 1);
    if (!live) {
      assert.equal(edited.spec.steps.length, 2);
      assert.match(edited.spec.steps[0].acceptance, /版本/);
    }
    await shot('changes');
    await talk('apply');
    if (!live) {
      await response('previewPlan', () => talk('undo'));
      await page.waitForFunction(() => document.querySelectorAll('[data-np=step]').length === 3);
      await adjust(phrase);
      const restored = await response('previewPlan', () => talk('reject'));
      assert.deepEqual(restored.spec, reply.spec);
      await adjust(phrase);
      await talk('apply');
    }
    await talk('model');
    assert.ok(
      !ops.some((x) =>
        ['quoteAdvice', 'askAdvice', 'review', 'confirm', 'start', 'grantAuto', 'savePlanned'].includes(
          x,
        ),
      ),
    );
    if (live) {
      report.stage = 'quote';
      save();
      await page.fill('#cv-limit', '1');
      const small = await response('quoteAdvice', () => talk('quote'));
      assert.ok(small.blocked && !small.key);
      await page.fill('#cv-limit', '8192');
      const quote = await response('quoteAdvice', () => talk('quote'));
      assert.ok(quote.key && quote.high <= 8192 && quote.content.includes('墨页') && quote.starts === 1);
      assert.equal(quote.requests, host === 'dsh' ? 1 : null);
      assert.ok(await page.isDisabled('[data-talk=ask]'));
      await page.check('#cv-consent');
      await page.fill('#cv-limit', '8100');
      assert.equal(await page.locator('[data-talk=ask]').count(), 0);
      const q = await response('quoteAdvice', () => talk('quote'));
      assert.ok(!q.blocked && q.high <= 8100);
      assert.equal((await rpc('list')).plans.length, 0);
      assert.deepEqual(await rpc('adviceHistory'), []);
      await shot('consent');
      report.stage = 'advisor';
      report.quote = {
        model: q.model,
        effort: q.effort,
        high: q.high,
        tokens: q.tokens,
        requests: q.requests,
        tokenLine: q.tokenLine,
      };
      save();
      await page.check('#cv-consent');
      writeFileSync(lock, 'Single authorization, no automatic retries', { flag: 'wx' });
      const advice = await response('askAdvice', () => talk('ask'));
      report.receipt = advice.receipt;
      save();
      assert.ok(advice.suggestion, advice.error);
      report.actions = advice.suggestion.steps.map((x) => x.name);
      assert.equal(advice.receipt.state, 'completed');
      assert.ok(advice.receipt.tokens > 0);
      if (host === 'dsh') assert.equal(advice.receipt.requests, 1);
      assert.equal((await rpc('list')).plans.length, 0);
      assert.deepEqual(await rpc('adviceHistory'), [advice.receipt]);
      await page.waitForSelector('.cv-diff');
      await shot('suggestion');
      await talk('apply');
      assert.equal(await page.inputValue('[data-limit=tokenLine]'), '10000');
      assert.equal(await page.inputValue('[data-limit=startLimit]'), '1');
      await response('previewPlan', () => talk('undo'));
      await page.waitForSelector('[data-talk=model]');
      await page.fill(
        '#np-instruction',
        '为虚构工具交付指定演示文案。严格只回复下一句，保留标点，不要引号。墨页，陪你写下第一行。',
      );
      await response('previewPlan', () => page.click('[data-np=refresh]'));
      assert.equal(ops.filter((x) => x === 'askAdvice').length, 1);
      assert.ok(!ops.some((x) => ['review', 'confirm', 'start', 'grantAuto', 'savePlanned'].includes(x)));
      report.beforeDraft = { plans: 0, taskStarts: 0, taskApprovals: 0 };
    } else {
      assert.equal(await page.locator('[data-talk=quote]').count(), 0);
      await talk('local');
    }
    await page.check('#np-ack');
    const view = await response('view', () => page.click('[data-np=save]'));
    assert.equal(view.approvals.length, 0);
    assert.equal(view.runs.length, 0);
    assert.equal(view.automation, null);
    assert.equal(view.source.budget.tokenLine, 10000);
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
      assert.equal(run.result.text.trim(), '墨页，陪你写下第一行。');
      const final = await rpc('accept', { ...scope, run: run.id, resultHash: run.resultHash });
      assert.equal(final.state, 'accepted');
      const state = await rpc('lookup', { id: view.id });
      assert.equal(state.runs.length, 1);
      assert.equal(state.approvals.length, 1);
      assert.equal(state.automation, null);
      assert.equal((await rpc('adviceHistory')).length, 1);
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
try {
  for (const host of hosts) {
    if (live) {
      const root = join(output, 'real-' + host),
        project = join(root, 'project');
      mkdirSync(project, { recursive: true });
      await exercise(host, root, project, join(root, 'ledger'));
    } else
      await isolated('p160-' + host, (ctx) =>
        exercise(host, ctx.home, ctx.cwd, join(ctx.home, 'ledger'), ctx),
      );
  }
} finally {
  await browser.close();
}
