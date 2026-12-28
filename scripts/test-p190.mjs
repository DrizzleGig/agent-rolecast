import { join } from 'node:path';
import { mkdirSync, existsSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { isolated } from '../p0/process.mjs';
const installed = process.argv.includes('--installed');
const base = installed ? '../.p230/package-smoke/node_modules/agent-rolecast/' : '../';
const { startPanel } = await import(base + 'review/server.mjs');
const probe = process.argv.includes('--probe');
const cycles = process.argv.includes('--cycles');
const sets = cycles || process.argv.includes('--sets');
const projectFlow = sets || process.argv.includes('--project-flow');
const outputs = probe || projectFlow || process.argv.includes('--outputs');
const output = join(
  import.meta.dirname,
  '..',
  cycles || probe ? '.p230' : sets ? '.p220' : projectFlow ? '.p210' : outputs ? '.p200' : '.p190',
);
mkdirSync(output, { recursive: true });
const live = process.argv[2] === '--live';
if (live && cycles)
  assert(process.argv.includes('--authorize-repair'), 'Live repair requires separate approval');
const hosts = live
  ? process.argv
      .slice(3)
      .filter(
        (x) =>
          x !== '--outputs' &&
          x !== '--project-flow' &&
          x !== '--sets' &&
          x !== '--cycles' &&
          x !== '--probe' &&
          x !== '--authorize-repair',
      )
  : ['codex', 'dsh'];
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
    viewport: { width: live ? 1440 : host === 'codex' ? 1360 : 390, height: 980 },
  });
  page.setDefaultTimeout(95000);
  const errors = [],
    ops = [];
  let repairPlan = null;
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
              '#sheet,#sheet .content,.wb-desk,.wb-title,.wb-path,.wb-home,.wb-actions,.wb-focus,.pm,.np-grid,.oc,.oc-pane,.oc-top,.oc-actions,.oc-list',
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
      if (u.pathname.startsWith('/api/')) {
        const op = u.pathname.slice(5);
        if (
          op === 'askAdvice' ||
          op === 'grantAuto' ||
          (['confirm', 'start', 'assess'].includes(op) &&
            ops.filter((x) => x === op).length >= (repairPlan ? 2 : 1))
        )
          return route.abort();
        ops.push(op);
      }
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

    const goal = '为虚构的星屿便签工具写一句官网首页文案。',
      headline = outputs ? '星屿，把今天写进明天。' : '星屿，记下今天的灵感。';
    const phase = async (value) => {
      await page.waitForFunction(
        (v) => document.querySelector('.wb-desk [aria-current]')?.textContent.includes(v),
        value,
      );
    };
    report.stage = 'home';
    await page.waitForSelector('.wb-home');
    if (!live) {
      await page.click('[data-sample="0"]');
      assert.match(await page.inputValue('#role-title'), /文案/);
      await page.fill('#role-title', '邮箱 demo@example.org');
      await page.waitForSelector('.wb-private:visible');
    }
    for (const [title, body] of [
      ['星屿 · 首页', '首页指定文案为「' + headline + '」'],
      ['内部别名', '禁止带出测试代号930'],
    ]) {
      await rpc('changeMemory', {
        spec: { op: 'add', host, entry: { kind: 'background', title, body } },
        ack: true,
      });
    }
    await page.fill('#role-title', goal);
    await page.mouse.move(1, 1);
    await shot('home');
    assert(!ops.includes('listMemory') && !ops.includes('previewPlan'));
    const p = await response('previewPlan', () =>
      host === 'codex' ? page.press('#role-title', 'Control+Enter') : click('planner'),
    );
    assert.equal(p.spec.steps.length, 1);
    assert.equal(p.spec.steps[0].actor, 'writer');
    assert(!p.memorySeal && !JSON.stringify(p).includes(headline));
    assert.equal(p.memoryHints.counts[0], 1);
    await page.waitForSelector('#np-instruction');
    await shot('proposal');
    report.stage = 'plan';
    const np = (x) =>
      page
        .locator('[data-np="' + x + '"]:visible')
        .first()
        .click();
    await response('listMemory', () => np('memory'));
    await page.click('[data-mode="recommended"]');
    assert.equal(await page.locator('.pm-item.is-used').count(), 0);
    await mem('pick');
    await response('previewPlan', () => mem('apply'));
    await page.fill(
      '#np-instruction',
      '只逐字输出项目背景中「」内的指定句子，保留标点，不要引号。不附加其他字符。',
    );
    await page.fill('[data-limit=tokenLine]', '10000');
    await page.fill('[data-limit=startLimit]', '1');
    if (live && host === 'dsh') await page.fill('[data-limit=requestLimit]', '1');
    const ready = await response('previewPlan', () => np('refresh'));
    assert(ready.key && ready.forecast.high <= 10000 && ready.info[0].memory.length === 1);
    assert(await page.isDisabled('#np-ack'));
    await page.check('#pm-ack');
    await page.check('#np-ack');
    const view = await response('view', () => response('savePlanned', () => np('save')));
    assert(
      view.rows[0].contract.brief.includes(headline) &&
        !JSON.stringify(view).includes('禁止带出测试代号930'),
    );
    assert.equal(view.approvals.length + view.runs.length, 0);
    assert.equal(view.automation, null);
    assert(!ops.includes('confirm') && !ops.includes('start'));
    await phase('核对授权');
    await shot('review');
    report.stage = 'review';
    const ticket = await response('review', () => click('wb-reviewTask'));
    const c = ticket.body.rows[0].contract;
    assert.equal(c.budget.tokenLine, 10000);
    assert.equal(c.budget.startLimit, 1);
    assert.equal(c.persona.card.name, '文案作者');
    assert(!c.extensions && ticket.body.rows[0].estimate.high <= 10000);
    if (live) {
      assert.equal(c.work.files.length + c.work.targets.length + c.work.tools.length, 0);
      if (host === 'dsh') assert(c.requestLimit === 1 && c.retryLimit === 0);
      await page.check('#ack-live');
    } else assert(!c.reads.length && !c.writes.length);
    assert(!ops.includes('confirm') && !ops.includes('start'));
    if (live) writeFileSync(lock, 'one synthetic live task only', { flag: 'wx' });
    report.stage = 'confirmation';
    save();
    const confirmed = await response('view', () => response('confirm', () => click('confirm')));
    assert.equal(confirmed.approvals.length, 1);
    assert.equal(confirmed.runs.length, 0);
    assert(!ops.includes('start'));
    await phase('执行任务');
    await shot('ready');
    report.stage = 'execution';
    save();
    const started = await response('start', () => click('wb-start'));
    await page.locator('[data-do="wb-accept"]:visible').waitFor({ timeout: 150000 });
    await phase('验收交付');
    await shot('delivery');
    const pending = await rpc('lookup', { id: view.id });
    assert.equal(pending.runs.length, 1);
    const run = pending.runs[0];
    assert.equal(run.id, started.id);
    assert.equal(run.state, 'completed');
    if (live) assert.equal(run.result.text.trim(), headline);
    report.stage = 'acceptance';
    save();
    await click('wb-accept');
    await page.waitForSelector('[data-do=doAccept]');
    if (live) assert((await page.locator('#sheet .content').innerText()).includes(headline));
    assert(!ops.includes('assess'));
    const final = await response('view', () => response('assess', () => click('doAccept')));
    assert.equal(final.rows[0].state, 'accepted');
    assert.equal(final.runs.length, 1);
    await phase('沉淀记忆');
    assert.equal(ops.filter((x) => x === 'listMemory').length, 1);
    await shot('finish');
    report.task = {
      model: c.route.model,
      effort: c.route.effort,
      run: run.id,
      tokens: live ? run[host].usage.totalTokens : 0,
      requests: run.dsh?.allowed ?? null,
      accepted: true,
    };
    if (outputs) {
      report.stage = 'outputs';
      save();
      const { checkOutputs } = await import('./check-outputs.mjs');
      report.outputs = await checkOutputs({ host, page, output, run, view, live, click, shot, rpc });
    }
    report.stage = 'memory';
    save();
    if (!live) {
      const before = ops.length;
      await click('wb-skip');
      await page.waitForSelector('[data-do=wb-planner]');
      assert.deepEqual(ops.slice(before), []);
    }
    const notes = await response('listMemory', () => click('memoryCandidates'));
    assert.equal(notes.items.length, 2);
    await page.waitForSelector('.mg-candidate');
    await shot('extract');
    const num = await page.locator('.mg-candidate').count();
    if (live) assert((await page.locator('.mg-extract').innerText()).includes(headline));
    await mem('adopt');
    assert(!(await page.isChecked('#pm-local')));
    await mem('cancel');
    if (num > 1) await mem('dismiss');
    await mem('adopt');
    await page.fill('#pm-title', '本次验收 · 已保留');
    await page.check('#pm-local');
    await response('changeMemory', () => mem('store'));
    await page.waitForSelector('.pm-item');
    await mem('back');
    await page.waitForSelector('[data-do="wb-planner"]:visible');
    assert.match(await page.locator('.wb-focus').innerText(), /已确认保存/);
    await shot('saved');
    const stored = (await rpc('listMemory', { host })).items;
    assert.equal(stored.length, 3);
    assert.equal(stored.filter((x) => x.title === '本次验收 · 已保留').length, 1);
    for (const op of ['start', 'confirm', 'assess']) assert.equal(ops.filter((x) => x === op).length, 1);
    assert(!ops.includes('askAdvice') && !ops.includes('grantAuto'));
    await click('wb-planner');
    await page.waitForSelector('#np-goal');
    assert.equal(await page.inputValue('#np-goal'), '');
    await page.fill('#np-goal', goal);
    const next = await response('previewPlan', () => np('parse'));
    assert(
      !next.memorySeal && !JSON.stringify(next).includes(headline) && next.memoryHints.counts[0] >= 1,
    );
    report.memory = {
      initial: 2,
      recommended: 1,
      selected: 1,
      automatic: 0,
      candidates: num,
      adopted: 1,
      nextAutoSelected: 0,
    };
    report.actions = ops
      .filter((x) => ['savePlanned', 'review', 'confirm', 'start', 'assess', 'changeMemory'].includes(x))
      .slice(2);
    assert.deepEqual(report.actions, [
      'savePlanned',
      'review',
      'confirm',
      'start',
      'assess',
      'changeMemory',
    ]);
    if (probe) {
      assert(!projectFlow);
      const v = await rpc('changeSet', { spec: { host, op: 'list' } });
      assert.equal(v.items.length, 0);
      report.beforeRepair = {
        plans: 1,
        starts: ops.filter((k) => k === 'start').length,
        changes: v.items.length,
      };
    }
    if (projectFlow) {
      report.stage = 'project-flow';
      save();
      const checkProject = sets
        ? (await import('./check-sets.mjs')).checkSets
        : (await import('./check-project.mjs')).checkProject;
      report.flow = await checkProject({
        page,
        host,
        project,
        live,
        output,
        click,
        shot,
        rpc,
        response,
        id: view.id,
        cycles,
        approveRepair: (plan) => {
          assert(cycles && !repairPlan && plan !== view.id);
          if (live) writeFileSync(join(root, 'repair-started'), plan, { flag: 'wx' });
          repairPlan = plan;
        },
      });
      for (const op of ['start', 'assess', 'confirm'])
        assert.equal(ops.filter((x) => x === op).length, cycles ? 2 : 1);
    }
    report.stage = 'done';
    assert.deepEqual(errors, []);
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
      await isolated('p190-' + host, (ctx) =>
        exercise(host, ctx.home, ctx.cwd, join(ctx.home, 'ledger'), ctx),
      );
  }
} finally {
  await browser.close();
}
