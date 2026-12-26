import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Engine } from '../review/engine.mjs';
import { sandbox, session } from './review-helpers.mjs';
import { assignments, plan } from '../dist/planner/index.js';
import { archiveStudio, saveStudio, resolveAssignment, studioItems } from '../review/studio.mjs';
import { sidebar } from '../dsh/index.mjs';
import { inbox } from '../review/inbox.mjs';
function setup(t) {
  const tmp = sandbox(),
    opts = {
      ...tmp,
      capabilityOptions: {
        dshHome: join(tmp.root, 'dsh'),
        agentsHome: join(tmp.root, 'agents'),
        userHome: tmp.root,
      },
    };
  const e = new Engine(opts);
  t.after(() => {
    e.close();
    tmp.remove();
  });
  return { e, opts };
}
function identity(name, template, ...actors) {
  const card = structuredClone(assignments.find((t) => t.id === template).card);
  card.name = name;
  card.delivery = { format: 'text', required: [name] };
  const steps = actors.map((actor, i) => ({
    name: '交付' + (i + 1),
    instruction: '执行第' + (i + 1) + '步',
    acceptance: '核实第' + (i + 1) + '步',
    carry: i !== 0,
    ...(actor ? { actor } : {}),
  }));
  return { ref: null, card, studio: { template, keywords: [name], steps } };
}
const draft = (e, role) => resolveAssignment(e.roles, { role, title: '撰写工作说明' });
async function pin(e, n) {
  const host = 'dsh',
    c = await e.capabilities.scan(host);
  const { id, hash } = c.items.filter((x) => x.origin === 'builtin' && x.kind === 'tool')[n];
  return { id, hash, host, required: true };
}
test('多身份展开只取参与者本身，不嵌套流程。每步模型、档位、交付规则和验收独立', async (t) => {
  const { e, opts } = setup(t);
  const member = identity('校订', 'editor', 'self', 'reviewer');
  member.card.policy.routes = {
    codex: { model: 'gpt-6.3-astra', effort: 'high' },
    dsh: { model: 'deepseek-v4-pro', effort: 'low' },
  };
  const ref = await saveStudio(e, member);
  const team = identity('成稿', 'writer', ref, 'reviewer', 'self');
  team.studio.steps[2].carry = false;
  const id = await saveStudio(e, team),
    d = draft(e, id);
  assert.equal(d.tasks.length, 3);
  assert.deepEqual(
    d.tasks.map((v) => v.kind),
    ['document', 'review', 'outreach'],
  );
  const agents = new Map([['team', { session: { id: 'team', header: { cwd: opts.project } } }]]);
  const panel = sidebar({ get: (k) => (k === 'agents' ? agents : null) }, opts);
  const projects = await panel('open', { sessionId: 'team' }, undefined, {
    principal: { kind: 'owner' },
  });
  const presented = projects.value.identities.find((v) => v.id === id).flow;
  assert.deepEqual(
    presented.map((v) => v.name),
    ['校订', '审阅员', '成稿'],
  );
  assert.deepEqual(
    presented.map((v) => v.route.model),
    ['deepseek-v4-pro', 'deepseek-flash', 'deepseek-flash'],
  );
  const cards = Object.values(d.roles);
  assert.equal(cards[0].name, '校订');
  assert.deepEqual(cards[0].delivery, member.card.delivery);
  assert.equal(cards[1].name, '审阅员');
  assert.deepEqual(cards[1].policy.tools, ['read']);
  assert.deepEqual(cards[2].delivery, team.card.delivery);
  assert.ok(
    cards[0].acceptance.includes(member.card.acceptance) && cards[0].acceptance.includes('核实第1步'),
  );
  assert.equal(d.hostOptions.dsh.proPreset, true);
  for (const host of ['codex', 'dsh']) {
    const { rows } = e.view(e.create({ host, draft: d }));
    for (const [i, row] of rows.entries()) {
      assert.equal(row.contract.route.model, cards[i].policy.routes[host].model);
      assert.equal(row.contract.route.effort, cards[i].policy.routes[host].effort);
      assert.deepEqual(row.contract.blocked, []);
    }
    assert.deepEqual(rows[1].contract.receiveFrom, ['T1']);
    assert.deepEqual(rows[2].contract.receiveFrom, []);
    assert.deepEqual(d.tasks[2].dependsOn, ['T2']);
  }
});
test('每步能力仅来自所选身份，内置模板默认绑定随流程固定，收件箱和面板一致', async (t) => {
  const { e, opts } = setup(t);
  const a = await pin(e, 0),
    b = await pin(e, 1),
    c = await pin(e, 2);
  const helper = identity('主笔', 'writer', 'self');
  helper.card.bindings = [a];
  const ref = await saveStudio(e, helper);
  e.capabilities.save({ host: 'dsh', role: 'reviewer', refs: [b] });
  const workflow = identity('团队', 'editor', ref, 'reviewer', 'self');
  workflow.card.bindings = [c];
  workflow.studio.steps[1].expected = [];
  await assert.rejects(saveStudio(e, workflow), { code: 'EXTENSION_CHANGED' });
  workflow.studio.steps[1].expected = [b];
  const id = await saveStudio(e, workflow);
  e.capabilities.save({ host: 'dsh', role: 'reviewer', refs: [] });
  const d = draft(e, id);
  assert.deepEqual(
    Object.values(d.roles).map((card) => card.bindings),
    [[a], [b], [c]],
  );
  const rows = e.view(e.create({ draft: d, host: 'dsh' })).rows;
  assert.deepEqual(
    rows.map((r) => r.contract.extensions.items[0].hash),
    [a.hash, b.hash, c.hash],
  );
  assert.ok(rows.every((r) => !r.contract.blocked.length));
  assert.ok(plan(d, 'codex').rows.every((r) => r.errors.some((msg) => msg.includes('跨宿主'))));
  const box = inbox({ ...opts, dsh: true });
  const summary = box.prepare({ assignment: { title: '团队' } });
  assert.deepEqual(
    summary.rows.map((r) => r.boundCount),
    [1, 1, 1],
  );
  assert.equal(summary.approved, false);
  assert.ok(!JSON.stringify(summary).includes(a.hash));
  const key = e.create({ draft: d, host: 'dsh' });
  const q = e.review(session, key, 1, ['T1', 'T2', 'T3']);
  assert.deepEqual(q.body.launch.ids, ['T1']);
  assert.throws(() => e.confirm(session, q.key, q.seal), { code: 'EXTENSION_CONSENT' });
});
test('成员更新、归档或跨项目时阻止新派遣，旧任务保留完整人设副本', async (t) => {
  const { e } = setup(t),
    other = setup(t).e;
  const member = identity('原编辑', 'editor', 'self');
  const role = await saveStudio(e, member);
  const work = identity('改稿', 'writer', role);
  const ref = await saveStudio(e, work);
  const key = e.create({ host: 'codex', draft: draft(e, ref) });
  await assert.rejects(saveStudio(other, work));
  member.card.name = '新编辑';
  const v2 = await saveStudio(e, { ...member, ref: role });
  assert.throws(() => draft(e, ref), { code: 'STALE_ROLE' });
  assert.ok(studioItems(e.roles).find((x) => x.id === ref).flow[0].unavailable);
  await assert.rejects(saveStudio(e, { ...work, ref }), { code: 'STALE_ROLE' });
  const latest = identity('改稿', 'writer', v2);
  const next = await saveStudio(e, { ...latest, ref });
  assert.equal(Object.values(draft(e, next).roles)[0].name, '新编辑');
  archiveStudio(e, { ref: v2, archived: true });
  assert.throws(() => draft(e, next));
  assert.equal(e.view(key).rows[0].contract.persona.card.name, '原编辑');
});
test('禁止伪造步骤来源、绕过版本和自动发布，支持同一身份多次参与', async (t) => {
  const { e } = setup(t);
  for (const actor of [
    'release',
    'builtin/editor',
    'project/studio-unversioned',
    'personal/editor@1',
    'draft/author@1',
    'self@2',
    'unknown',
  ]) {
    await assert.rejects(saveStudio(e, identity('甲', 'writer', actor)));
  }
  const x = identity('甲', 'writer', 'reviewer');
  x.studio.steps[0].pins = [await pin(e, 0)];
  await assert.rejects(saveStudio(e, x));
  const id = await saveStudio(e, identity('甲', 'writer', 'self', 'reviewer', 'self'));
  const ext = resolveAssignment(e.roles, { role: id, title: '立即发布文案' });
  assert.equal(Object.keys(ext.roles).length, 3);
  assert.ok(plan(ext, 'codex').rows.every((row) => row.method === 'manual'));
  await assert.rejects(saveStudio(e, { ...identity('甲', 'writer', id), ref: id }));
});
test('v0.9 旧流程无额外权限。显式选用本身份后独立应用规则，重新排序不会串用角色', async (t) => {
  const { e } = setup(t);
  const old = identity('旧稿', 'writer', undefined, undefined);
  old.card.bindings = [await pin(e, 0)];
  const id = await saveStudio(e, old);
  const a = Object.values(draft(e, id).roles);
  assert.equal(a[0].bindings, undefined);
  assert.equal(a[0].delivery, undefined);
  assert.deepEqual(a[1].bindings, old.card.bindings);
  old.studio.steps[0].actor = 'self';
  old.studio.steps[1].actor = 'reviewer';
  const updated = await saveStudio(e, { ...old, ref: id });
  const b = Object.values(draft(e, updated).roles);
  assert.deepEqual(b[0].bindings, old.card.bindings);
  assert.deepEqual(b[0].delivery, old.card.delivery);
  assert.equal(b[1].bindings, undefined);
  assert.equal(b[1].name, '审阅员');
});
