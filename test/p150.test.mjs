import test from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fixture, session } from './review-helpers.mjs';
import { propose, previewPlan, savePlanned } from '../review/planning.mjs';
import { estimate } from '../review/usage.mjs';
import { bases } from '../review/workflow.mjs';
import { saveStudio } from '../review/studio.mjs';
const host = 'dsh';
const goal = '为产品准备发布，包括检查代码、整理更新日志、撰写宣传文案，最后统一审核。不要实际发布。';
const forecast = (e, spec = { goal, host }) => previewPlan(e, session, spec);
const actors = (goal) => propose(goal).steps.map((s) => s.actor);
const pin = ({ id, host, hash }) => ({ id, host, hash, required: true });
function counts(e) {
  return ['plans', 'tickets', 'approvals', 'attempts', 'permits', 'journal'].map(
    (table) => e.one('SELECT count(*) n FROM ' + table).n,
  );
}
test('DSH budgets one continuation for mandatory checks, preserving already approved estimates', () => {
  const row = {
    demand: 'routine',
    contract: {
      mode: 'dsh-worker',
      work: { targets: [] },
      task: { contextTokens: 0 },
      writes: [],
      extensions: { items: [{ kind: 'tool', required: true }] },
    },
  };
  const args = [row, { bytes: 160, handoffBytes: 0, pending: 0, inherited: 0 }, {}, undefined];
  const next = estimate(...args),
    old = estimate(...args, 'p7.1');
  assert.equal(next.requests, 2);
  assert.equal(next.rule, 'p15');
  assert.equal(old.requests, 1);
  assert.ok(next.high > old.high);
  row.contract.extensions.items[0].required = false;
  assert.equal(estimate(...args).requests, 1);
  row.contract.mode = 'codex-worker';
  assert.equal(estimate(...args).requests, null);
});
test('planning separates preparation from execution, and infers ordered fan-out/fan-in', () => {
  const { steps } = propose(goal);
  assert.deepEqual(actors(goal), ['engineer', 'editor', 'writer', 'reviewer']);
  assert.deepEqual(
    steps.map((s) => s.deps),
    [[], ['T1'], ['T1'], ['T2', 'T3']],
  );
  assert.deepEqual(actors('帮我准备一次产品发布'), ['editor', 'editor', 'outreach', 'reviewer']);
  assert.deepEqual(actors('只写一篇文案，不要写公告和文档'), ['writer']);
  assert.deepEqual(actors('为产品写一篇营销文案，适合社群发布，80 字以内'), ['writer']);
  assert.deepEqual(actors('先调研用户需求，再并行写产品文档和宣传文案，最后统一审稿'), [
    'editor',
    'editor',
    'writer',
    'reviewer',
  ]);
  const pair = propose('让工程师和文档编辑分别检查代码和更新文档，再让审阅员复核').steps;
  assert.deepEqual(
    pair.map((x) => x.actor),
    ['engineer', 'editor', 'reviewer'],
  );
  assert.deepEqual(
    pair.map((x) => x.deps),
    [[], [], ['T1', 'T2']],
  );
  assert.match(pair[0].name, /检查代码/);
  assert.deepEqual(actors('写文案但不要发布'), ['writer']);
  assert.deepEqual(actors('先定位受众，再写文案，最后复核'), ['editor', 'writer', 'reviewer']);
  assert.deepEqual(actors('write copy and draft an announcement, then review'), [
    'writer',
    'outreach',
    'reviewer',
  ]);
  assert.deepEqual(
    propose('逐个写文案、整理日志、准备公告').steps.map((x) => x.deps),
    [[], ['T1'], ['T2']],
  );
  assert.deepEqual(
    propose('并行写文案和公告，最后汇总').steps.map((x) => x.deps),
    [[], [], ['T1', 'T2']],
  );
  assert.throws(() => propose('写文案、写文案、写文案、写文案、写文案、写文案、写文案'), /超过 6/);
});
test('preview is read-only and single use, saving a proposal produces no permits, materials or runs', async (t) => {
  const { e } = fixture(t);
  const before = counts(e);
  const plan = await forecast(e);
  assert.deepEqual(counts(e), before);
  assert.deepEqual(
    plan.info.map((x) => x.wave),
    [1, 2, 2, 3],
  );
  assert.ok(plan.forecast.high >= plan.forecast.tokens && plan.forecast.tokens > 0);
  assert.equal(plan.forecast.starts, 4);
  assert.equal(plan.forecast.cost, null);
  await assert.rejects(savePlanned(e, session, plan.key, false));
  await assert.rejects(savePlanned(e, 'another', plan.key, true));
  plan.spec.steps[0].actor = 'writer';
  const results = await Promise.allSettled([1, 2].map(() => savePlanned(e, session, plan.key, true)));
  assert.deepEqual(results.map((x) => x.status).sort(), ['fulfilled', 'rejected']);
  const view = e.view(results.find((x) => x.status === 'fulfilled').value);
  assert.equal(view.automation, null);
  assert.equal(view.approvals.length, 0);
  assert.equal(view.rows[0].contract.persona.card.name, '工程师');
  assert.equal(view.source.budget.startLimit, 4);
  assert.deepEqual(view.budgetSummary.forecast, plan.forecast);
  assert.ok(
    view.rows.every(
      (r) =>
        r.state === 'pending' &&
        !r.permit &&
        !r.run &&
        !r.contract.writes.length &&
        !r.contract.reads.length &&
        r.contract.tools.every((x) => x === 'read') &&
        !r.contract.materials.length,
    ),
  );
  await assert.rejects(savePlanned(e, session, plan.key, true));
});
test('uncertain intent, tied custom matches and superseded previews cannot silently commit', async (t) => {
  const { e } = fixture(t),
    before = counts(e);
  const old = await forecast(e);
  const unknown = await forecast(e, { host, goal: '帮我看看' });
  assert.equal(unknown.key, null);
  assert.equal(unknown.spec.steps[0].actor, '');
  await assert.rejects(savePlanned(e, session, old.key, true));
  await assert.rejects(savePlanned(e, session, unknown.key, true));
  assert.deepEqual(before, counts(e));
  assert.equal(
    propose(
      '墨页文案',
      ['甲', '乙'].map((name) => ({ id: name, name, keywords: ['墨页'] })),
    ).steps[0].actor,
    '',
  );
  const fixed = unknown.spec;
  fixed.steps[0].actor = 'editor';
  assert.ok((await forecast(e, fixed)).key);
});
test('dependency checks separate waiting from sharing and preserve explicit limits', async (t) => {
  const { e } = fixture(t);
  const { spec } = await forecast(e);
  spec.steps[1].receiveFrom = [];
  spec.maxParallel = 1;
  spec.budget = { startLimit: 2, tokenLine: 1 };
  const next = await forecast(e, spec);
  assert.deepEqual(
    next.info.map((x) => x.wave),
    [1, 2, 3, 4],
  );
  assert.ok(next.notices.some((x) => x.includes('暂停')));
  const view = e.view(await savePlanned(e, session, next.key, true));
  assert.deepEqual(view.rows[1].contract.receiveFrom, []);
  assert.deepEqual(view.rows[1].contract.deps, ['T1']);
  assert.equal(view.source.budget.action, 'pause');
  assert.equal(view.source.budget.startLimit, 2);
  assert.equal(view.source.budget.tokenLine, 1);
  assert.ok(view.budgetSummary.stops.length);
  await assert.rejects(forecast(e, { ...spec, maxParallel: 0 }));
  await assert.rejects(forecast(e, { ...spec, requestLimit: 2 }));
  await assert.rejects(forecast(e, { ...spec, context: { T1: 'do work' } }));
  await assert.rejects(forecast(e, { ...spec, budget: { action: 'warn' } }));
  for (const patch of [
    { deps: ['T2'] },
    { deps: ['T1', 'T1'] },
    { receiveFrom: ['T4'] },
    { actor: 'release' },
    { writes: ['notes'] },
    { tools: ['bash'] },
    { auto: true },
  ]) {
    const changed = structuredClone(spec);
    Object.assign(changed.steps[1], patch);
    await assert.rejects(forecast(e, changed));
  }
});
test('capability suggestions are optional, local, versioned and scoped to the assigned member', async (t) => {
  const { e, home, project } = fixture(t);
  const write = (path, value) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, value);
  };
  const path = join(project, '.agents', 'skills', 'sample', 'SKILL.md');
  const originalSkill = '---\nname: brand-guide\ndescription: 文案示例\n---\nPRIVATE_SKILL_TEXT';
  write(path, originalSkill);
  write(
    join(home, 'plugins', 'sample', 'rolecast.plugin.json'),
    JSON.stringify({
      format: 'rolecast/check-v1',
      name: '品牌规则',
      version: '1',
      roles: ['writer'],
      description: '文案标点',
      rules: { minChars: 2 },
    }),
  );
  const p = await forecast(e, { host, goal: '用 brand-guide 写宣传文案' });
  const info = p.info[0],
    skill = info.candidates.find((x) => x.origin === 'project'),
    tool = info.candidates.find((x) => x.origin === 'user' && x.name === '品牌规则');
  assert.ok(skill && tool && info.candidates.some((x) => x.origin === 'builtin'));
  assert.doesNotMatch(JSON.stringify(p), /PRIVATE_SKILL_TEXT/);
  assert.deepEqual(info.extensions, []);
  const step = p.spec.steps[0];
  step.extra = [{ ...pin(skill), host: 'codex' }];
  await assert.rejects(forecast(e, p.spec));
  step.extra = [pin(tool), pin(skill)];
  const extra = await forecast(e, p.spec);
  assert.equal(extra.info[0].extensions.length, 2);
  const view = e.view(await savePlanned(e, session, extra.key, true));
  assert.equal(view.rows[0].contract.extensions.items.length, 2);
  assert.deepEqual(e.capabilities.defaults(host), {});
  const stale = await forecast(e, p.spec);
  write(path, 'new version');
  await assert.rejects(savePlanned(e, session, stale.key, true));
  await assert.rejects(previewPlan(e, session, p.spec, true), { code: 'EXTENSION_CHANGED' });
  write(path, originalSkill);
  const restored = await previewPlan(e, session, p.spec, true);
  assert.ok(restored.key && restored.key !== stale.key);
  assert.deepEqual(restored.spec.steps[0].extra, step.extra);
  await assert.rejects(savePlanned(e, session, stale.key, true));
  step.actor = 'engineer';
  step.extra = [pin(tool)];
  await assert.rejects(forecast(e, p.spec));
});
test('pinned custom identity uses saved route; a revision between preview and save invalidates the plan', async (t) => {
  const { e } = fixture(t);
  const card = structuredClone(bases.find((x) => x.id === 'writer').card);
  card.name = '品牌主笔';
  const studio = {
    template: 'writer',
    keywords: ['墨页'],
    steps: [{ name: '起草', instruction: '单句', carry: false }],
  };
  const ref = await saveStudio(e, { ref: null, card, studio });
  const preview = await forecast(e, { host, goal: '帮我写墨页文案' });
  assert.equal(preview.spec.steps[0].actor, ref);
  assert.equal(preview.info[0].route.model, card.policy.routes[host].model);
  await saveStudio(e, { ref, card: { ...card, duty: '负责新版文案' }, studio });
  await assert.rejects(savePlanned(e, session, preview.key, true));
});
