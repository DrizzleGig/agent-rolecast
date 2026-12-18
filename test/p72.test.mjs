import { test } from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { fixture, authorize, save } from './review-helpers.mjs';
import { names, plan, checkDelivery } from '../dist/planner/index.js';
import { difference } from '../review/comparison.mjs';
const { ASTRA, SOL, LUNA } = names;
function spec(v, preference = 'balanced') {
  return {
    name: '我的手选',
    preference,
    assignments: v.rows
      .filter((x) => x.route && x.method === 'agent')
      .map((r) => ({ id: r.id, role: r.ref, model: r.route.model, effort: r.route.effort })),
  };
}
const picks = (...pairs) => ({ picks: pairs.map(([id, side = 'manual']) => ({ id, side })) });
test('P7.2 仅采用五项之一，保留全局偏好和独立许可，预览列出所有下游', (t) => {
  const { e, id } = fixture(t);
  const permits = authorize(e, id, ['T1', 'T2', 'T3', 'T4', 'T5']);
  const prior = e.view(id),
    s = spec(prior, 'economy');
  assert.equal(e.comparison(id, 1, s).baseline, '当前方案');
  Object.assign(s.assignments[1], { model: ASTRA, effort: 'max' });
  const c = e.comparison(id, 1, s),
    selection = picks(['T2']);
  assert.equal(c.baseline, '自选试算');
  const run = (x, hash) => e.adopt(id, 1, s, c.hash, x, hash);
  const v = run(selection);
  assert.deepEqual(
    v.changes.map((x) => x.id),
    ['T2', 'T3', 'T4', 'T5'],
  );
  assert.ok(v.changes.slice(1).every((x) => x.kind === 'dependent'));
  assert.deepEqual(v.issues, []);
  assert.equal(e.view(id).revision, 1);
  assert.throws(() => run(picks(['T3']), v.hash), { code: 'PLAN_STALE' });
  run(selection, v.hash);
  const now = e.view(id);
  assert.equal(now.source.draft.preference, prior.source.draft.preference);
  assert.equal(now.rows[0].stamp, prior.rows[0].stamp);
  assert.equal(now.rows[0].permit.id, permits[0]);
  assert.equal(now.rows[1].route.effort, 'max');
  for (const i of [0, 2, 3, 4]) assert.deepEqual(now.source.draft.tasks[i], prior.source.draft.tasks[i]);
  assert.ok(now.rows.slice(1).every((x) => x.state === 'invalidated'));
  assert.throws(() => run(selection, v.hash), { code: 'PLAN_STALE' });
  assert.equal(e.host.count(), 0);
});
test('P7.2 采纳某项推荐时不改变全局偏好，只有整套应用才更新偏好', (t) => {
  const { e, id } = fixture(t),
    s = spec(e.view(id), 'economy');
  const c = e.comparison(id, 1, s);
  const selected = picks(['T4', 'recommended']);
  const one = e.adopt(id, 1, s, c.hash, selected);
  assert.deepEqual(one.issues, []);
  assert.equal(one.doc.source.draft.preference, 'balanced');
  assert.equal(one.doc.rows[3].route.model, c.recommended.rows[3].route.model);
  assert.equal(one.doc.source.draft.tasks[3].policy.routes.codex.model, LUNA);
  assert.deepEqual(one.doc.source.draft.tasks[2], e.view(id).source.draft.tasks[2]);
  assert.throws(() => e.adopt(id, 1, s, c.hash, { ...selected, globalPreference: true }), {
    code: 'SELECTION',
  });
  const all = { ...picks(...c.rows.map((x) => [x.id, 'recommended'])), globalPreference: true };
  const full = e.adopt(id, 1, s, c.hash, all);
  assert.deepEqual(full.issues, []);
  assert.equal(full.doc.source.draft.preference, 'economy');
});
test('P7.2 不接受伪造路线、重复项、脚本或空选，同条件不新建版本，已存对照与状态分别参与校验', (t) => {
  const { e, id } = fixture(t),
    s = spec(e.view(id)),
    c = e.comparison(id, 1, s);
  assert.ok(c.rows.every((x) => x.grade === '相同'));
  const apply = (choice, seal) => e.adopt(id, 1, s, c.hash, choice, seal);
  for (const selection of [
    picks(),
    picks(['T2'], ['T2']),
    picks(['T5']),
    picks(['T1', 'custom']),
    { picks: [{ id: 'T1', side: 'manual', model: ASTRA }] },
  ])
    assert.throws(() => apply(selection));
  const choice = picks(['T1']);
  const preview = apply(choice);
  assert.match(preview.issues.join(''), /没有变化/);
  assert.throws(() => apply(choice, preview.hash), { code: 'BLOCKED' });
  e.comparison(id, 1, s, c.hash);
  assert.throws(() => apply(choice), { code: 'PLAN_STALE' });
  const saved = e.comparison(id, 1, s);
  assert.equal(saved.baseline, '我的方案');
  authorize(e, id, ['T4']);
  assert.throws(() => e.adopt(id, 1, s, saved.hash, choice), { code: 'PLAN_STALE' });
  assert.equal(e.view(id).revision, 1);
  assert.equal(e.host.count(), 0);
});
test('P7.2 人设差异只试算，负差额及零分母保留，名额不足整单受阻', (t) => {
  const { e, id } = fixture(t),
    s = spec(e.view(id));
  s.assignments[2].role = 'builtin/engineer@1';
  const c = e.comparison(id, 1, s);
  assert.equal(c.comparable, false);
  assert.equal(c.rows[2].grade, '仅供试算');
  assert.ok(c.rows[2].standardChange);
  assert.equal(c.recommended.totals.seconds, null);
  assert.deepEqual(difference({ tokens: 0 }, { tokens: 100 }).tokens, { delta: -100, percent: null });
  save(e, id, (x) => {
    x.budget = { startLimit: 1 };
  });
  const b = e.comparison(id, 2, s);
  assert.equal(b.comparable, false);
  assert.ok(b.rows.every((x) => x.grade === '受阻' && x.reasons.some((t) => t.includes('启动名额不足'))));
  const choice = picks(['T3']);
  const p = e.adopt(id, 2, s, b.hash, choice);
  assert.match(p.issues.join(''), /启动名额不足/);
  assert.throws(() => e.adopt(id, 2, s, b.hash, choice, p.hash), { code: 'BLOCKED' });
});
test('P7.2 两边各自可行，组合后超出整单费用暂停线，不能保存', (t) => {
  const { e } = fixture(t);
  const rates = {
    [ASTRA]: { input: 1000, output: 1000 },
    [LUNA]: { input: 1, output: 1 },
    [SOL]: { input: 1, output: 1 },
  };
  const id = e.create({
    host: 'codex',
    draft: {
      goal: '混合花费',
      tasks: [
        { id: 'A', title: '判断取舍', kind: 'design' },
        { id: 'B', title: '文档', kind: 'document' },
      ],
    },
    budget: { unit: 'credits', rates, action: 'pause' },
  });
  const s = spec(e.view(id));
  Object.assign(s.assignments[0], { model: SOL, effort: 'low' });
  Object.assign(s.assignments[1], { model: ASTRA, effort: 'high' });
  const c = e.comparison(id, 1, s);
  const choice = picks(['A', 'recommended'], ['B']);
  const mixed = e.adopt(id, 1, s, c.hash, choice);
  const highest = Math.max(c.manual.totals.highCost, c.recommended.totals.highCost);
  assert.ok(mixed.budgetSummary.forecast.highCost > highest);
  save(e, id, (x) => {
    x.budget.costLine = Number((highest + 0.001).toFixed(6));
  });
  const r = e.comparison(id, 2, s);
  assert.deepEqual([...r.manual.issues, ...r.recommended.issues], []);
  const preview = e.adopt(id, 2, s, r.hash, choice);
  assert.match(preview.issues.join(''), /费用/);
  assert.throws(() => e.adopt(id, 2, s, r.hash, choice, preview.hash), { code: 'BLOCKED' });
  assert.equal(e.view(id).revision, 2);
});
test('P7.2 试算解锁只改变所选任务，项目锁和未选择的任务锁保持', (t) => {
  const { e, id } = fixture(t);
  save(e, id, (x) => {
    x.draft.rolePolicies = { 'builtin/editor': { routes: { codex: { model: SOL } } } };
    for (const i of [2, 3]) x.draft.tasks[i].policy = { routes: { codex: { effort: 'high' } } };
  });
  const prior = e.view(id),
    s = spec(prior);
  const choice = picks(['T3', 'recommended']);
  const c = e.comparison(id, 2, s);
  assert.equal(c.recommended.rows[2].route.effort, 'high');
  s.releaseTaskLocks = true;
  const suite = e.comparison(id, 2, s),
    q = e.adopt(id, 2, s, suite.hash, choice);
  assert.deepEqual(q.issues, []);
  assert.equal(q.doc.rows[2].route.model, SOL);
  assert.equal(q.doc.source.draft.tasks[2].policy.routes.codex.effort, undefined);
  assert.equal(q.doc.source.draft.tasks[3].policy.routes.codex.effort, 'high');
  assert.deepEqual(q.doc.source.draft.rolePolicies, prior.source.draft.rolePolicies);
});
test('P7.2 迁移审阅可主动分级，保留明示判断、高后果、冲突、材料与路线限制', () => {
  const run = (x) =>
    plan({ goal: '审阅', tasks: [{ id: 'A', title: '评估迁移兼容证据', ...x }] }, 'codex').rows[0];
  assert.equal(run({ reviewScope: 'facts' }).route.effort, 'medium');
  assert.equal(run({ reviewScope: 'risk' }).route.effort, 'high');
  assert.equal(run({ reviewScope: 'risk' }).route.model, ASTRA);
  for (const input of [
    { judgment: 'open' },
    { impact: 'high' },
    { conflicts: ['需核对'] },
    { missing: ['原件'] },
  ]) {
    assert.throws(() => run({ ...input, reviewScope: 'facts' }), /事实整理/);
  }
  assert.equal(
    run({ reviewScope: 'facts', policy: { routes: { codex: { effort: 'max' } } } }).route.effort,
    'max',
  );
  assert.equal(run({ title: '实际执行数据库迁移', method: 'agent' }).method, 'manual');
  assert.equal(run({ title: '编写迁移说明' }).method, 'agent');
});
test('P7.2 六份冻结证据原文的加粗、括注、分行及行内标题均能识别，缺件判断仍提示', (t) => {
  if (!existsSync(new URL('../docs/experiments/abc-v1/', import.meta.url)))
    return t.skip('需要另备原始实验归档');
  const warned = [];
  for (const [group, files, prefix] of [
    ['s2-migration', ['MIG-1', 'MIG-2', 'MIG-3'], 'M'],
    ['s3', ['A-COMPAT', 'B-COMPAT', 'C-COMPAT'], 'V'],
  ]) {
    for (const name of files) {
      const original = readFileSync(
        new URL(
          '../docs/experiments/abc-v1/' + group + '-results/outputs/' + name + '.txt',
          import.meta.url,
        ),
        'utf8',
      );
      const report = checkDelivery(
        { format: 'evidence', strictSections: true, sources: [1, 2, 3, 4].map((i) => prefix + i) },
        original,
      );
      assert.deepEqual(report.errors, [], name);
      if (report.warnings.length) warned.push(name);
    }
  }
  assert.deepEqual(warned, ['MIG-2', 'A-COMPAT', 'B-COMPAT']);
});
test('P7.2 旧证据规则可复读，严格分段识别 Markdown，拒绝空段、伪标题及编号堆积', (t) => {
  const original = { format: 'evidence', sources: ['F1'] },
    strict = { ...original, strictSections: true };
  const empty = '已验证\n不能证明\n最小补证步骤\nF1';
  assert.ok(checkDelivery(original, empty).ok);
  assert.equal(checkDelivery(strict, empty).errors.length, 3);
  const ok = '## 已验证\n文件保留 F1\n### 不能证明\n兼容性\n**最小补证步骤**\n在副本复验';
  assert.ok(checkDelivery(strict, ok).ok);
  for (const broken of [
    ok.replace('兼容性', '---'),
    ok.replace('文件保留', ''),
    ok + '\n## 已验证\nF1',
    ok.replace('不能证明', '补证步骤'),
    '~~~\n' + ok + '\n~~~',
  ])
    assert.equal(checkDelivery(strict, broken).ok, false);
  assert.throws(() => checkDelivery({ ...strict, format: 'text' }, ok));
  const { e, id } = fixture(t);
  save(e, id, (s) => {
    s.draft.tasks[2].delivery = original;
  });
  const before = e.view(id).rows[2];
  save(e, id, (s) => {
    s.draft.tasks[2].delivery = strict;
  });
  const after = e.view(id).rows[2];
  assert.notEqual(before.stamp, after.stamp);
  assert.equal(after.contract.format, 6);
  assert.deepEqual(after.contract.receiveFrom, ['T2']);
});
