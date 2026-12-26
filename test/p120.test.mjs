import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, authorize, accept } from './review-helpers.mjs';
import { saveTeam, teamDraft, teamItems } from '../review/teams.mjs';
import { exportTeam, importTeam } from '../review/transfer.mjs';
import { saveStudio } from '../review/studio.mjs';
import { assignments } from '../dist/planner/index.js';
import { levels } from '../panel/console.mjs';

const example = () => ({
  name: '双线策划组',
  summary: '并行给出两个要点再汇总',
  keywords: ['双线策划'],
  steps: ['editor', 'writer', 'reviewer', 'writer'].map((actor, i) => ({
    actor,
    name: '工作 ' + i,
    instruction: '任务 ' + i,
    acceptance: '验收 ' + i,
    parallel: i === 1,
    carry: true,
  })),
});
async function setup(t, host = 'codex', team = example()) {
  const { e } = fixture(t);
  const role = await saveTeam(e, { ref: null, team });
  const draft = teamDraft(e.roles, { role, title: '为虚构的产品写标语' }, e.capabilities);
  const id = e.create({ host, draft });
  return { e, id, draft, role };
}
for (const host of ['codex', 'dsh']) {
  test(host + ' 可并行两项，合并等待全部验收，定向返工仅切换指定分支和下游的版本', async (t) => {
    const { e, id, draft } = await setup(t, host);
    const all = ['T1', 'T2', 'T3', 'T4'];
    assert.deepEqual(
      draft.tasks.map((t) => t.dependsOn ?? []),
      [[], [], ['T1', 'T2'], ['T3']],
    );
    const [a, b, c, d] = authorize(e, id, all);
    const view = e.view(id);
    assert.deepEqual(view.launch.ids, ['T1', 'T2']);
    assert.deepEqual(
      levels(view.rows).map((g) => g.length),
      [2, 1, 1],
    );
    const first = accept(e, id, a);
    assert.throws(() => e.start(id, 1, c), { code: 'WAITING' });
    const second = accept(e, id, b);
    const third = e.start(id, 1, c);
    assert.deepEqual(
      third.inputs.map((r) => r.from),
      ['T1', 'T2'],
    );
    const spec = { run: third.id, target: 'T1', note: '请补一个限定词' };
    assert.throws(() => e.rework(id, 1, spec), { code: 'NOT_READY' });
    e.accept(id, 1, third.id, third.resultHash, {
      reason: 'coverage',
      severe: false,
      finding: '不应发送的本地退回记录',
    });
    assert.throws(() => e.rework(id, 1, { ...spec, target: 'T4' }));
    const preview = e.rework(id, 1, spec);
    assert.deepEqual(preview.affected, ['T1', 'T3', 'T4']);
    assert.deepEqual(preview.preserved, ['T2']);
    assert.equal(e.view(id).revision, 1);
    assert.throws(() => e.rework(id, 1, { ...spec, note: '替换要求' }, preview.hash), {
      code: 'PLAN_STALE',
    });
    e.rework(id, 1, spec, preview.hash);
    const next = e.view(id);
    assert.equal(next.revision, 2);
    assert.deepEqual(
      next.runs.map((r) => r.id),
      [third.id, second.id, first.id],
    );
    assert.equal(next.rows[1].state, 'accepted');
    assert.equal(next.rows[1].stamp, view.rows[1].stamp);
    assert.match(next.rows[0].contract.brief, /请补一个限定词/);
    assert.ok(!JSON.stringify(next.source).includes('不应发送'));
    assert.ok(!next.launch.ids.length);
    assert.throws(() => e.start(id, 2, d));
    assert.throws(() => e.rework(id, 1, spec, preview.hash));
    const [x, y, z] = authorize(e, id, ['T1', 'T3', 'T4'], true);
    const newer = accept(e, id, x, 2);
    const merged = e.start(id, 2, y);
    assert.deepEqual(
      merged.inputs.map((r) => r.hash),
      [newer.resultHash, second.resultHash],
    );
    e.accept(id, 2, merged.id, merged.resultHash);
    accept(e, id, z, 2);
    assert.ok(e.view(id).rows.every((r) => r.state === 'accepted'));
  });
}
test('在途成员受保护，返工可以与未受影响的独立分支共存', (t) => {
  for (const host of ['codex', 'dsh']) {
    const { e } = fixture(t);
    const draft = teamDraft(e.roles, { title: '写一条春季标语', role: 'team/parallel' }, e.capabilities);
    const id = e.create({ host, draft });
    const [p, q, r] = authorize(e, id, ['T1', 'T2', 'T3', 'T4']);
    accept(e, id, p);
    const inFlight = e.start(id, 1, r, 'afterClaim');
    const bad = e.start(id, 1, q);
    e.accept(id, 1, bad.id, bad.resultHash, { reason: 'format', severe: false });
    const spec = { run: bad.id, target: 'T1', note: '请修订摘要' };
    assert.throws(() => e.rework(id, 1, spec), { code: 'LOCKED' });
    const self = { ...spec, target: 'T2' };
    const check = e.rework(id, 1, self);
    assert.deepEqual(check.preserved, ['T1', 'T3']);
    e.rework(id, 1, self, check.hash);
    const v = e.view(id);
    assert.equal(v.rows[2].run.id, inFlight.id);
    assert.equal(v.rows[2].state, 'claimed');
  }
});
test('并行组前后都能合并。关闭交接保留验收依赖，首步不能并行', async (t) => {
  const data = example();
  data.steps[1].parallel = false;
  data.steps[2].parallel = true;
  data.steps[2].carry = false;
  const { e, draft } = await setup(t, 'dsh', data);
  assert.deepEqual(
    draft.tasks.map((s) => s.receiveFrom ?? []),
    [[], ['T1'], [], ['T2', 'T3']],
  );
  assert.deepEqual(draft.tasks[2].dependsOn, ['T1']);
  data.steps[0].parallel = true;
  await assert.rejects(saveTeam(e, { ref: null, team: data }), /并行/);
});
test('驳回原成员后允许明确返工，不能借此修改另一分支，之前的预览随运行状态失效', async (t) => {
  const { e, id } = await setup(t);
  const [p, q] = authorize(e, id, ['T1', 'T2']);
  const run = e.start(id, 1, p);
  e.accept(id, 1, run.id, run.resultHash, { reason: 'format', severe: false });
  const spec = { run: run.id, target: 'T1', note: '使用单行' };
  const preview = e.rework(id, 1, spec);
  accept(e, id, q);
  assert.throws(() => e.rework(id, 1, { ...spec, target: 'T2' }), { code: 'INPUT' });
  assert.throws(() => e.rework(id, 1, spec, preview.hash), { code: 'PLAN_STALE' });
  const latest = e.rework(id, 1, spec);
  e.rework(id, 1, spec, latest.hash);
  assert.equal(e.view(id).rows[1].state, 'accepted');
});
test('跨项目模板只带成员占位和工作说明，禁止携带授权。预览不写入', async (t) => {
  const { e } = fixture(t),
    other = fixture(t).e;
  const card = structuredClone(assignments.find((x) => x.id === 'editor').card);
  card.name = '资料员';
  card.duty = '私有角色要求';
  const team = example();
  team.steps[0].actor = await saveStudio(e, {
    ref: null,
    card,
    studio: {
      template: 'editor',
      keywords: [],
      steps: [{ name: '梳理', instruction: '核对', actor: 'self', carry: false }],
    },
  });
  const ref = await saveTeam(e, { ref: null, team });
  const text = exportTeam(e, ref);
  assert.doesNotMatch(text, /project\/studio|私有角色要求|pins|hash|bindings|routes/);
  const data = importTeam(text);
  assert.equal(data.steps[0].member, '资料员');
  assert.equal(data.steps[0].actor, '');
  assert.equal(teamItems(other.roles, other.capabilities).length, 5);
  await assert.rejects(saveTeam(other, { ref: null, team: data }));
  delete data.steps[0].member;
  data.steps[0].actor = 'editor';
  const copy = await saveTeam(other, { ref: null, team: data });
  assert.deepEqual(importTeam(exportTeam(other, copy)), data);
  for (const change of [
    (x) => (x.format = 'team/unknown'),
    (x) => (x.team.permissions = true),
    (x) => (x.team.steps[0].pins = []),
    (x) => (x.team.steps[1].actor = 'release'),
    (x) => (x.team.steps[2].actor = team.steps[0].actor),
    (x) => (x.team.steps[1].expected = []),
  ]) {
    const x = JSON.parse(text);
    change(x);
    assert.throws(() => importTeam(JSON.stringify(x)));
  }
  assert.throws(() => importTeam(' '.repeat(131073)));
  assert.throws(() => importTeam('{"team":{},"team":{}}'));
});
