import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, authorize, session } from './review-helpers.mjs';
import { inspect } from '../review/transition.mjs';
import { Engine } from '../review/engine.mjs';
import { teamDraft, teamItems } from '../review/teams.mjs';
import { resolveAssignment } from '../review/studio.mjs';
import { recommendTeams } from '../dist/planner/index.js';
import { outcomes } from '../review/outcomes.mjs';
import {
  prepareAuto,
  grantAuto,
  advanceAuto,
  stopAuto,
  manualReason,
  rankReady,
} from '../review/autopilot.mjs';
function setup(t, budget, config, modify) {
  const ctx = fixture(t, config),
    { e } = ctx;
  const draft = teamDraft(e.roles, { title: '写文案并核查事实', role: 'team/parallel' }, e.capabilities);
  modify?.(draft);
  const id = e.create({ draft, host: 'codex', ...(budget ? { budget } : {}) });
  const tasks = draft.tasks.map((x) => x.id);
  const permits = tasks.map((x) => authorize(e, id, [x])[0]);
  const options = () => prepareAuto(e, session, id, 1);
  const grant = (spec = {}, p = options()) =>
    grantAuto(e, session, id, 1, p.key, {
      tasks,
      checks: [],
      ack: true,
      limit: tasks.length,
      minutes: 10,
      ...spec,
    });
  const advance = (g) => advanceAuto(e, session, id, 1, g.key);
  return { ...ctx, id, permits, options, grant, advance };
}
test('多步语义与单身份意图分离，显式选择优先且跨宿主能力不可误推', (t) => {
  const { e } = fixture(t),
    teams = teamItems(e.roles, e.capabilities);
  for (const [title, role] of [
    ['写文案', undefined],
    ['并行写文案和核查事实', 'parallel'],
    ['写文案并复核事实', 'copy'],
    ['先检查代码风险', 'review'],
    ['设计功能然后审查', 'product'],
    ['先核对再写安装步骤', 'docs'],
  ]) {
    assert.equal(recommendTeams(title, teams, 'codex')[0]?.id, role ? 'team/' + role : undefined);
  }
  assert.equal(resolveAssignment(e.roles, { title: '写文案并复核事实' }, e.capabilities).tasks.length, 4);
  assert.equal(
    resolveAssignment(e.roles, { title: '写文案并复核事实', role: 'writer' }, e.capabilities).tasks
      .length,
    1,
  );
  assert.equal(
    recommendTeams(
      '蓝莓',
      [{ id: 'team/x', name: '蓝莓', keywords: [], flow: [{ bound: { dsh: 1 } }] }],
      'codex',
    ).length,
    0,
  );
});
test('授权绑定会话、版本、许可与明确范围；普通轮询不会执行', (t) => {
  const { e, id, grant, advance, options } = setup(t);
  const p = options();
  assert.throws(() => grant({ checks: ['T4'], ackChecks: true }, p));
  assert.throws(() => grant({ limit: 5 }, p));
  assert.throws(() => grant({ slots: 3 }, p));
  assert.throws(() => grant({ tasks: ['T1', 'T1'] }, p));
  assert.throws(() => grant({ ack: false }, p));
  const g = grant({}, p);
  assert.throws(() => grant({}, p));
  assert.throws(() => advanceAuto(e, 'unrelated', id, 1, g.key));
  assert.throws(() => advanceAuto(e, session, id, 1, g.grant));
  assert.equal(e.view(id).runs.length, 0);
  assert.equal(inspect(e, 'v0.12.0').canUpgrade, false);
  assert.ok(inspect(e, 'v0.13.0').issues.some((x) => x.kind === 'automation'));
  assert.equal(advance(g).task, 'T1');
  assert.ok(!JSON.stringify(e.view(id)).includes(g.key));
  assert.equal(advance(g).action, undefined);
  assert.equal(e.view(id).runs.length, 1);
  assert.equal(stopAuto(e, id, 1, g.grant).stopped, true);
  assert.throws(() => advance(g));
  assert.equal(e.view(id).rows[1].state, 'approved');
});
test('两个窗口争用最后一个启动额度，跨进程停止后旧密钥不可重放', (t) => {
  const { e, id, advance, grant, permits, home, project } = setup(t, { startLimit: 2 });
  const other = new Engine({ project, home });
  try {
    const r = e.start(id, 1, permits[0]);
    e.accept(id, 1, r.id, r.resultHash);
    assert.throws(() => grant({ tasks: ['T2', 'T3'], limit: 2 }));
    const g = grant({ tasks: ['T2', 'T3'], limit: 1 });
    assert.throws(() => advanceAuto(other, session, id, 1, g.key));
    const first = advance(g);
    assert.ok(['T2', 'T3'].includes(first.task));
    const rest = first.task === 'T2' ? 2 : 1;
    assert.throws(() => other.claim(id, 1, permits[rest]), { code: 'BUDGET' });
    assert.equal(other.view(id).automation.used, 1);
    stopAuto(other, id, 1, g.grant);
    assert.throws(() => advance(g));
    assert.equal(e.view(id).runs.length, 2);
  } finally {
    other.close();
  }
});
test('过期、预览后被替换、人工接管均停止且不重复派遣', (t) => {
  let now = Date.now();
  const { e, id, options, grant, advance, permits } = setup(t, undefined, { now: () => now });
  const p = options();
  now += 121000;
  assert.throws(() => grant({}, p));
  const g = grant({ minutes: 1 });
  now += 61000;
  assert.throws(() => advance(g));
  assert.equal(e.view(id).runs.length, 0);
  const next = grant();
  e.start(id, 1, permits[0]);
  assert.throws(() => advance(next));
  assert.equal(e.view(id).runs.length, 1);
});
test('自动验收只限明确勾选的中间稿，核对结果哈希，末步保留人工', (t) => {
  const { e, id, advance, grant } = setup(t, undefined, {}, (draft) => {
    for (const card of Object.values(draft.roles))
      card.delivery = { format: 'text', required: ['模拟交付'] };
  });
  assert.throws(() => grant({ checks: ['T1'] }));
  const g = grant({ checks: ['T1', 'T2', 'T3'], ackChecks: true });
  for (let i = 0; i < 8; i++) advance(g);
  assert.deepEqual(
    e.view(id).rows.map((r) => r.state),
    ['accepted', 'accepted', 'accepted', 'completed'],
  );
  assert.equal(e.view(id).automation, null);
  assert.ok(e.view(id).rows[0].run.autoAccepted);
  assert.equal(e.view(id).rows[3].run.autoAccepted, undefined);
  assert.equal(outcomes(e).groups.length, 0);
});
test('检查不通过即停止，禁止将结果传给下游', (t) => {
  const { e, id, advance, grant } = setup(t, undefined, {}, (draft) => {
    Object.values(draft.roles)[0].delivery = { format: 'text', required: ['不存在的交付'] };
  });
  const g = grant({ checks: ['T1'], ackChecks: true });
  advance(g);
  assert.throws(() => advance(g));
  assert.equal(e.view(id).automation, null);
  assert.equal(e.view(id).runs.length, 1);
  assert.equal(e.view(id).rows[0].state, 'completed');
});
test('效果统计按模板分组，不把缺失用量视为零；人工验收后继续', (t) => {
  const { e, id, advance, grant } = setup(t);
  const g = grant();
  for (let i = 0; i < 4; i++) {
    const task = advance(g).task;
    const row = e.view(id).rows.find((r) => r.id === task);
    e.accept(id, 1, row.run.id, row.run.resultHash);
  }
  advance(g);
  const { groups, unclassified } = outcomes(e);
  assert.equal(unclassified, 1);
  assert.equal(groups.length, 1);
  const [a] = groups;
  assert.equal(a.ref, 'team/parallel');
  assert.equal(a.firstPass, 4);
  assert.equal(a.finished, 1);
  assert.equal(a.measured, 0);
  assert.equal(a.automatic, 0);
  assert.equal(a.live, false);
});
test('提示线需人工判断，自动跳过高风险分支且保留普通许可', (t) => {
  const { e, id, permits, advance, grant } = setup(t, {
    action: 'warn',
    tasks: { T2: { tokenLine: 1 } },
  });
  const first = e.start(id, 1, permits[0]);
  e.accept(id, 1, first.id, first.resultHash);
  const g = grant({ tasks: ['T2', 'T3', 'T4'], limit: 3 });
  assert.equal(advance(g).task, 'T3');
  assert.equal(advance(g).stopped, true);
  const p = e.view(id);
  assert.equal(p.rows[1].state, 'approved');
  assert.ok(p.launch.ids.includes('T2'));
  assert.ok(p.rows[1].autoPauses.length);
});
test('撤回许可后无法代发，另一次授权及预览不会复用旧范围', (t) => {
  const { e, id, permits, grant, advance } = setup(t);
  const g = grant();
  e.revoke(id, 1, permits[0]);
  assert.throws(() => advance(g));
  assert.equal(e.view(id).runs.length, 0);
  assert.equal(e.view(id).automation, null);
});
test('限制自动启动次数独立于方案，保留未使用的许可', (t) => {
  const { e, id, grant, advance } = setup(t);
  const g = grant({ limit: 1, slots: 1 });
  advance(g);
  assert.match(advance(g).reason, /次数/);
  assert.equal(e.view(id).runs.length, 1);
  assert.equal(e.view(id).rows.filter((r) => r.state === 'approved').length, 3);
  assert.throws(() => advance(g));
});
test('调度优先最长后续链，文件、复核和最终交付禁止自动放行', (t) => {
  const { e, id } = setup(t);
  const p = e.view(id);
  assert.equal(rankReady(p, [p.rows[3], p.rows[0]])[0].id, 'T1');
  p.rows[0].contract.checks = [{ required: ['a'], testProof: true }];
  assert.ok(manualReason(p, p.rows[0]));
  assert.ok(manualReason(p, p.rows[3]));
});
