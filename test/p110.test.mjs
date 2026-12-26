import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Engine } from '../review/engine.mjs';
import { sandbox } from './review-helpers.mjs';
import { assignments } from '../dist/planner/index.js';
import { archiveStudio, saveStudio, resolveAssignment } from '../review/studio.mjs';
import { sidebar } from '../dsh/index.mjs';
import { execFileSync } from 'node:child_process';
import { teamItems, archiveTeam, saveTeam } from '../review/teams.mjs';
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
const list = (e) => teamItems(e.roles, e.capabilities);
const team = (...steps) => ({
  ref: null,
  team: {
    name: '春季新品组',
    summary: '核实后交稿',
    keywords: ['春季上新'],
    steps: identity('主笔', 'writer', ...steps).studio.steps,
  },
});
test('预设为独立副本，逐步交接且能在两端生成待确认的执行清单', (t) => {
  const { e } = setup(t);
  const presets = list(e);
  assert.deepEqual(
    presets.map((r) => [r.id, r.steps.length]),
    [
      ['team/product', 4],
      ['team/copy', 4],
      ['team/review', 2],
      ['team/docs', 4],
      ['team/parallel', 4],
    ],
  );
  for (const r of presets) {
    const d = draft(e, r.id);
    assert.equal(d.tasks.length, r.steps.length);
    assert.deepEqual(
      Object.values(d.roles).map((c) => c.name),
      r.flow.map((m) => m.name),
    );
    for (const host of ['codex', 'dsh']) {
      const { rows } = e.view(e.create({ host, draft: d }));
      for (const [i, x] of rows.entries()) {
        assert.deepEqual(x.contract.blocked, []);
        assert.deepEqual(
          x.contract.receiveFrom ?? [],
          r.id === 'team/parallel' ? [[], ['T1'], ['T1'], ['T2', 'T3']][i] : i ? ['T' + i] : [],
        );
        assert.equal(x.contract.route.model, r.flow[i].routes[host].model);
        assert.equal(x.contract.route.effort, r.flow[i].routes[host].effort);
        assert.ok(!x.run);
      }
    }
  }
  presets[1].steps[0].actor = 'engineer';
  assert.equal(list(e)[1].steps[0].actor, 'editor');
});
test('保存自定义成员只使用当前卡片，成员改版或归档时阻止复用，保留原草稿', async (t) => {
  const { e } = setup(t);
  const a = identity('策略编辑', 'editor', 'writer', 'self');
  const ref = await saveStudio(e, a);
  const spec = team(ref, 'writer');
  spec.team.steps[1].carry = false;
  const role = await saveTeam(e, spec);
  const d = draft(e, role);
  assert.equal(d.tasks.length, 2);
  assert.deepEqual(d.tasks[1].dependsOn, ['T1']);
  assert.deepEqual(d.tasks[1].receiveFrom, []);
  const id = e.create({ host: 'codex', draft: d });
  const before = e.view(id).rows.map((r) => r.contract);
  a.card.name = '新策略编辑';
  a.card.policy.routes.codex.effort = a.card.policy.routes.codex.effort === 'low' ? 'high' : 'low';
  a.card.acceptance = '核实两个来源';
  const newRef = await saveStudio(e, { ...a, ref });
  const detail = list(e).at(-1).flow[0];
  assert.ok(detail.unavailable);
  assert.equal(detail.previous, 1);
  assert.equal(detail.next, 2);
  assert.equal(detail.updated, a.card.name);
  assert.deepEqual(detail.changed, ['模型与档位', '验收标准', '工作内容']);
  assert.throws(() => draft(e, role), { code: 'STALE_ROLE' });
  await assert.rejects(saveTeam(e, { ...spec, ref: role }), { code: 'STALE_ROLE' });
  spec.team.steps[0].actor = newRef;
  const changed = await saveTeam(e, { ...spec, ref: role });
  assert.equal(Object.values(draft(e, changed).roles)[0].name, a.card.name);
  archiveStudio(e, { ref: newRef, archived: true });
  assert.ok(list(e).at(-1).flow[0].removed);
  assert.throws(() => draft(e, changed), { code: 'STALE_ROLE' });
  assert.deepEqual(
    e.view(id).rows.map((r) => r.contract),
    before,
  );
});
test('预设检查默认能力变更，已存团队固定原能力，拒绝过期保存或注入绑定', async (t) => {
  const { e } = setup(t);
  const a = await pin(e, 0);
  const before = list(e)[2],
    spec = team('reviewer');
  e.capabilities.save({ host: 'dsh', role: 'reviewer', refs: [a] });
  assert.throws(
    () =>
      resolveAssignment(
        e.roles,
        { role: before.id, stamp: before.stamp, title: '代码复核' },
        e.capabilities,
      ),
    { code: 'STALE_TEAM' },
  );
  const step = spec.team.steps[0];
  step.expected = [];
  await assert.rejects(saveTeam(e, spec), { code: 'EXTENSION_CHANGED' });
  step.expected = [a];
  const ref = await saveTeam(e, spec);
  e.capabilities.save({ host: 'dsh', role: 'reviewer', refs: [] });
  assert.deepEqual(Object.values(draft(e, ref).roles)[0].bindings, [a]);
  assert.equal(list(e).at(-1).flow[0].bound.dsh, 1);
  assert.equal(list(e)[2].flow[1].bound.dsh, 0);
  const catalog = teamItems(e.roles, e.capabilities, true, { dsh: e.capabilities.defaults('dsh') });
  assert.deepEqual(catalog.at(-1).flow[0].defaultChanges, ['dsh']);
  assert.deepEqual(catalog[2].flow[1].defaultChanges, []);
  step.pins = [a];
  await assert.rejects(saveTeam(e, { ...spec, ref }));
});
test('并发更新同一版本只有一方成功，归档、恢复、同名与项目隔离', async (t) => {
  const { e, opts } = setup(t);
  const spec = team('engineer');
  const ref = await saveTeam(e, spec);
  await assert.rejects(saveTeam(e, spec), /名称/);
  await assert.rejects(saveStudio(e, identity(spec.team.name, 'editor', 'self')), /名称/);
  const output = await Promise.allSettled(
    ['甲', '乙'].map((summary) => saveTeam(e, { ref, team: { ...spec.team, summary } })),
  );
  assert.equal(output.filter((x) => x.status === 'fulfilled').length, 1);
  const v2 = output.find((x) => x.status === 'fulfilled').value;
  assert.ok(v2.endsWith('@2'));
  assert.throws(() => draft(e, ref), { code: 'STALE_TEAM' });
  const gone = archiveTeam(e, { ref: v2, archived: true });
  assert.equal(list(e).length, 5);
  assert.equal(teamItems(e.roles, e.capabilities, true).at(-1).archived, true);
  assert.throws(() => draft(e, gone), { code: 'STALE_TEAM' });
  const back = archiveTeam(e, { ref: gone, archived: false });
  assert.ok(back.endsWith('@4'));
  const second = new Engine({ ...opts, project: opts.root });
  try {
    assert.equal(list(second).length, 5);
    assert.throws(() => draft(second, back), { code: 'STALE_TEAM' });
  } finally {
    second.close();
  }
});
test('不接受准备步骤、嵌套工作流、越权内容、伪造引用或超限配置', async (t) => {
  const { e } = setup(t);
  for (const actor of [undefined, 'self', 'release', 'team/product', 'project/other@1', '../example']) {
    await assert.rejects(saveTeam(e, team(actor)));
  }
  for (const n of [0, 7]) await assert.rejects(saveTeam(e, team(...Array(n).fill('editor'))));
  const bad = team('editor');
  bad.team.approved = true;
  await assert.rejects(saveTeam(e, bad));
  await assert.rejects(saveTeam(e, { ...team('editor'), ref: 'team/copy' }));
  assert.equal(list(e).length, 5);
  const six = await saveTeam(e, team(...Array(6).fill('engineer')));
  assert.equal(draft(e, six).tasks.length, 6);
});
test('自动推荐对身份和团队统一消歧，手选覆盖且不会改变普通文案的默认身份', async (t) => {
  const { e } = setup(t);
  const a = identity('文案主笔', 'writer', 'self');
  a.studio.keywords = ['春季上新'];
  await saveStudio(e, a);
  const spec = team('writer', 'editor');
  spec.team.keywords.push('春季上新特辑');
  const role = await saveTeam(e, spec);
  assert.throws(() => resolveAssignment(e.roles, { title: '春季上新' }), /多个/);
  assert.equal(resolveAssignment(e.roles, { title: '春季上新', role }).tasks.length, 2);
  assert.equal(resolveAssignment(e.roles, { title: '春季上新特辑' }).tasks.length, 2);
  assert.equal(resolveAssignment(e.roles, { title: '帮我写一篇广告文案' }).tasks.length, 1);
});
test('命令行、MCP、DSH 侧栏都能复用同一项目团队，草稿不含授权', async (t) => {
  const { e, opts } = setup(t),
    role = await saveTeam(e, team('writer', 'reviewer', 'writer')),
    title = '春季上新';
  const cli = (args, input) =>
    execFileSync(
      process.execPath,
      [
        join(import.meta.dirname, '../bin/agent-rolecast.mjs'),
        ...args,
        '--home',
        opts.home,
        '--project',
        opts.project,
      ],
      { input, encoding: 'utf8', windowsHide: true, timeout: 30000 },
    ).trim();
  const auto = JSON.parse(cli(['assign', title]));
  assert.deepEqual(auto, JSON.parse(cli(['assign', title, '--role', role])));
  assert.equal(auto.tasks.length, 3);
  const draft = { assignment: { title, role } };
  const calls = [
    { method: 'initialize' },
    { method: 'tools/list' },
    { method: 'tools/call', params: { name: 'rolecast_prepare', arguments: { draft } } },
  ];
  const rpc = cli(
    ['mcp'],
    calls.map((v, id) => JSON.stringify({ jsonrpc: '2.0', id, ...v })).join('\n') + '\n',
  )
    .split('\n')
    .map((x) => JSON.parse(x));
  assert.equal(rpc[2].error, undefined);
  const codex = JSON.parse(rpc[2].result.content[0].text);
  const session = { id: 'lab', header: { cwd: opts.project } };
  const agents = new Map([[session.id, { session }]]);
  const handle = sidebar({ get: (k) => (k === 'agents' ? agents : null) }, opts);
  const action = (method, body = {}) =>
    handle(method, { sessionId: session.id, ...body }, undefined, { principal: { kind: 'owner' } });
  const { binding, identities } = (await action('open')).value;
  assert.equal(identities.find((v) => v.id === role).name, '团队 · 春季新品组');
  const dsh = (await action('prepare', { binding, text: JSON.stringify({ assignment: { title } }) }))
    .value;
  for (const response of [codex, dsh]) {
    assert.equal(response.approved, false);
    assert.equal(response.rows.length, 3);
    assert.ok(response.rows.every((r) => r.model && r.effort));
  }
  assert.equal((await action('start', { binding })).ok, false);
});
