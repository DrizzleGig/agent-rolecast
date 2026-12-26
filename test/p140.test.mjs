import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, authorize, accept, session } from './review-helpers.mjs';
import { learning, rateDelivery } from '../review/learning.mjs';
import { teamDraft, teamItems, saveTeam, archiveTeam } from '../review/teams.mjs';
import { workCategory, historyPicks } from '../dist/planner/index.js';
import { stepDelta } from '../panel/learning.mjs';
import { prepareAuto, grantAuto, advanceAuto, stopAuto } from '../review/autopilot.mjs';
const sample = {
  name: '双人文案组',
  keywords: [],
  summary: '输出后复核',
  steps: [
    {
      name: '撰写',
      actor: 'writer',
      instruction: '起草内部描述语 77423',
      acceptance: '简洁',
      carry: false,
    },
    { name: '复核', actor: 'reviewer', instruction: '核对最终文案', carry: true },
  ],
};
const draft = (e, role, title) => teamDraft(e.roles, { role, title }, e.capabilities);
async function setup(t) {
  const { e } = fixture(t);
  const ref = await saveTeam(e, { ref: null, team: sample });
  const plan = (title = '写文案 小溪', host = 'codex', teamRef = ref) => {
    const id = e.create({ host, teamRef, draft: draft(e, teamRef, title) });
    const permits = authorize(e, id, ['T1', 'T2']);
    return { id, permits };
  };
  const finish = (title, host, role) => {
    const { id, permits } = plan(title, host, role);
    const [first, last] = permits.map((p) => accept(e, id, p));
    return { id, first, last };
  };
  const get = (host = 'codex') => learning(e, host);
  const pick = () =>
    historyPicks('写文案 旅行', teamItems(e.roles, e.capabilities), 'codex', get().signals);
  return { e, ref, plan, finish, get, pick };
}
const rate = (e, id, r, value = 'use', previous = 0) =>
  rateDelivery(e, id, 1, { run: r.id, hash: r.resultHash, value, previous });
test('项目内明确评价按任务目标去重、撤回且不自动更换指定团队', async (t) => {
  const { e, finish, get, pick, ref } = await setup(t);
  const records = ['写文案 A', '写文案 B', '写文案 C', '写文案  c'].map((x) => finish(x));
  assert.equal(get().signals.length, 0);
  for (const r of records.slice(0, 2)) rate(e, r.id, r.last);
  assert.equal(pick().length, 0);
  const third = records[2];
  rate(e, third.id, third.last, 'edit');
  assert.equal(pick()[0].ref, ref);
  assert.equal(pick()[0].good, 2);
  const last = records[3];
  rate(e, last.id, last.last);
  assert.equal(pick()[0].total, 3);
  assert.equal(pick()[0].good, 3);
  assert.equal(
    historyPicks('单人写文案', teamItems(e.roles, e.capabilities), 'codex', get().signals).length,
    0,
  );
  rate(e, records[0].id, records[0].last, 'clear', get().ratings[records[0].last.id].seq);
  assert.equal(pick().length, 0);
  assert.ok(!JSON.stringify(get()).includes('77423'));
  assert.ok(!JSON.stringify(get()).includes('模拟交付'));
  assert.ok(!JSON.stringify(get()).includes('写文案 A'));
});
test('只读分析不生成票据、派遣或许可，过期窗口不能覆盖新评价', async (t) => {
  const { e, finish, get } = await setup(t);
  const r = finish();
  const before = e.view(r.id);
  get();
  get();
  assert.deepEqual(e.view(r.id).tick, before.tick);
  rate(e, r.id, r.first, 'miss');
  assert.equal(get().signals.length, 0);
  assert.throws(() => rate(e, r.id, r.first, 'use', 0), { code: 'STALE' });
  assert.throws(() => rate(e, r.id, { ...r.last, resultHash: r.first.resultHash }));
  assert.throws(() => rate(e, r.id, r.last, 'unauthorized'));
  assert.throws(() =>
    rateDelivery(e, r.id, 1, {
      run: r.last.id,
      hash: r.last.resultHash,
      value: 'use',
      previous: 0,
      approve: true,
    }),
  );
  const after = e.view(r.id);
  assert.deepEqual(after.runs, before.runs);
  assert.deepEqual(after.approvals, before.approvals);
  assert.equal(after.revision, 1);
  const g = get().groups.find((x) => x.plans);
  assert.equal(g.members[0].miss, 1);
  assert.ok(g.advice.some((x) => x.why.includes('不适用 1')));
});
test('主体与宿主隔离，撤回、伪造、未验收和跨方案评价不能改变学习结果', async (t) => {
  const { e, finish, get, plan } = await setup(t);
  const a = finish('写文案 A', 'dsh'),
    b = plan();
  rate(e, a.id, a.last);
  assert.equal(get().signals.length, 0);
  assert.equal(get('dsh').signals[0].total, 1);
  assert.throws(() => rate(e, b.id, a.last));
  assert.throws(() => get('external'));
  const r = e.start(b.id, 1, b.permits[0]);
  assert.throws(() => rate(e, b.id, r));
  assert.equal(get().signals.length, 0);
});
test('规则验收和普通验收都不默认生成用户好评，活动授权期间禁写', async (t) => {
  const { e, plan, get } = await setup(t);
  const { id, permits } = plan();
  const r = accept(e, id, permits[0]);
  const p = prepareAuto(e, session, id, 1);
  const g = grantAuto(e, session, id, 1, p.key, {
    tasks: ['T2'],
    checks: [],
    limit: 1,
    minutes: 2,
    ack: true,
  });
  assert.throws(() => rate(e, id, r), { code: 'AUTO' });
  advanceAuto(e, session, id, 1, g.key);
  stopAuto(e, id, 1, g.grant);
  assert.equal(get().signals.length, 0);
});
test('真实驳回生成对应建议，失败与内容差评分开', async (t) => {
  const { e, plan, get } = await setup(t);
  const { id, permits } = plan();
  const r = e.start(id, 1, permits[0]);
  e.accept(id, 1, r.id, r.resultHash, { reason: 'format', severe: false });
  const g = get().groups.find((x) => x.plans);
  assert.equal(g.members[0].returned, 1);
  assert.equal(g.members[0].failed, 0);
  assert.equal(g.members[0].miss, 0);
  assert.ok(g.advice[0].text.includes('格式'));
  assert.throws(() => rate(e, id, r));
});
test('版本对比保留历史配置和样本，复制与归档不会继承旧版推荐', async (t) => {
  const { e, ref, finish, get, pick } = await setup(t);
  for (const title of ['文案一', '文案二', '文案三']) {
    const a = finish(title);
    rate(e, a.id, a.last);
  }
  assert.equal(pick().length, 1);
  const next = structuredClone(sample);
  next.steps[1].actor = 'editor';
  next.steps[1].instruction = '调整验收步骤';
  const v2 = await saveTeam(e, { ref, team: next });
  const clone = await saveTeam(e, { ref: null, team: { ...next, name: '独立副本' } });
  const other = finish('文案四', 'codex', clone);
  rate(e, other.id, other.last);
  const list = get().groups;
  const old = list.find((x) => x.ref === ref),
    latest = list.find((x) => x.ref === v2);
  assert.equal(old.finished, 3);
  assert.equal(old.current, false);
  assert.equal(latest.plans, 0);
  assert.equal(old.family, latest.family);
  assert.notEqual(list.find((x) => x.ref === clone).family, old.family);
  assert.ok(stepDelta(old.steps, latest.steps)[1].changes.includes('成员'));
  assert.ok(stepDelta(old.steps, latest.steps)[1].changes.includes('指令或验收标准'));
  assert.equal(pick().length, 0);
  await archiveTeam(e, { ref: v2, archived: true });
  assert.ok(
    get()
      .groups.filter((x) => x.family === old.family)
      .every((x) => !x.available),
  );
});
test('两个版本均有明确评价时分别计数，修改当前版本不会回写旧版', async (t) => {
  const { e, ref, finish, get, pick } = await setup(t);
  const v2 = { ...sample, steps: sample.steps.map((s) => ({ ...s, acceptance: '修改后更明确' })) };
  for (const title of ['春季文案', '夏季文案', '秋季文案']) {
    const old = finish(title);
    rate(e, old.id, old.last, 'edit');
  }
  const next = await saveTeam(e, { ref, team: v2 });
  for (const title of ['春季文案', '夏季文案', '秋季文案']) {
    const cur = finish(title, 'codex', next);
    rate(e, cur.id, cur.last, 'use');
  }
  const list = get().groups;
  const a = list.find((g) => g.ref === ref),
    b = list.find((g) => g.ref === next);
  assert.equal(a.metrics.edit, 3);
  assert.equal(a.metrics.use, 0);
  assert.equal(b.metrics.use, 3);
  assert.equal(b.metrics.edit, 0);
  assert.equal(a.members[1].edit, 3);
  assert.equal(b.members[1].use, 3);
  assert.deepEqual(
    pick().map((s) => s.ref),
    [next],
  );
});
test('缺少样本、类别不符、身份不可用和模板指纹变化时不推荐', () => {
  const signals = [{ ref: 'team/test', stamp: 'record', category: '文案', total: 3, good: 3 }];
  const t = {
    id: 'team/test',
    name: '写作',
    stamp: 'record',
    keywords: [],
    flow: [{ bound: { codex: 1 } }],
  };
  assert.equal(workCategory('排查后编写教程'), '文档');
  for (const [title, team, host] of [
    ['文案', { ...t, stamp: 'changed' }, 'codex'],
    ['文案', t, 'dsh'],
    ['指南', t, 'codex'],
    ['文案', { ...t, archived: true }, 'codex'],
  ]) {
    assert.equal(historyPicks(title, [team], host, signals).length, 0);
  }
});
