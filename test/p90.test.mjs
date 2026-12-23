import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { sidebar } from '../dsh/index.mjs';
import { Engine } from '../review/engine.mjs';
import { sandbox } from './review-helpers.mjs';
import {
  archiveStudio,
  saveStudio,
  resolveAssignment,
  studioItems,
  studioList,
} from '../review/studio.mjs';
import { assignments, matchCustom, plan } from '../dist/planner/index.js';

function project(t) {
  const tmp = sandbox();
  const opts = {
    ...tmp,
    capabilityOptions: {
      userHome: tmp.root,
      agentsHome: join(tmp.root, 'agents'),
      dshHome: join(tmp.root, 'dsh'),
    },
  };
  const e = new Engine(opts);
  t.after(() => {
    e.close();
    tmp.remove();
  });
  return { e, opts };
}
function spec() {
  const card = structuredClone(assignments.find((a) => a.id === 'writer').card);
  card.name = '品牌主笔';
  card.policy.routes.codex.effort = 'low';
  card.policy.routes.dsh.effort = 'high';
  card.delivery = {
    format: 'text',
    noLinks: true,
    required: ['墨页'],
    forbidden: ['限时'],
    maxChars: 24,
  };
  const studio = {
    template: 'writer',
    keywords: ['产品标语', 'Slogan', 'slogan'],
    steps: [
      { name: '定位', instruction: '给出受众', acceptance: '仅一个群体', carry: false },
      { name: '提案', instruction: '给出提案', acceptance: '给出两条', carry: false },
      { name: '定稿', instruction: '写出成稿', acceptance: '交稿一条', carry: true },
    ],
  };
  return { ref: null, card, studio };
}
test('工作室按项目隔离，编辑校验版本，归档与恢复不改已展开的任务', async (t) => {
  const { e, opts } = project(t);
  const input = spec();
  const ref = await saveStudio(e, input);
  const row = studioList(e).items[0];
  assert.deepEqual(row.studio.keywords, ['产品标语', 'slogan']);
  const dir = join(opts.root, 'second');
  mkdirSync(dir);
  const other = new Engine({ ...opts, project: dir });
  try {
    assert.deepEqual(studioItems(other.roles), []);
    assert.throws(() => resolveAssignment(other.roles, { title: '文案', role: ref }));
  } finally {
    other.close();
  }
  const title = '写一句产品标语';
  const draft = resolveAssignment(e.roles, { title });
  const id = e.create({ draft, host: 'codex' });
  const before = e.view(id).source;
  const changed = spec();
  changed.ref = ref;
  changed.card.name = '新主笔';
  const v2 = await saveStudio(e, changed);
  assert.ok(v2.endsWith('@2'));
  await assert.rejects(saveStudio(e, changed), { code: 'STALE_ROLE' });
  assert.throws(() => resolveAssignment(e.roles, { title, role: ref }), { code: 'STALE_ROLE' });
  const v3 = archiveStudio(e, { ref: v2, archived: true });
  assert.deepEqual(studioItems(e.roles), []);
  assert.throws(() => resolveAssignment(e.roles, { title, role: v3 }), /归档/);
  const v4 = archiveStudio(e, { ref: v3, archived: false });
  assert.equal(studioItems(e.roles)[0].id, v4);
  assert.equal(studioItems(e.roles)[0].steps.length, 3);
  assert.deepEqual(e.view(id).source, before);
  assert.ok(JSON.stringify(before).includes('品牌主笔'));
});
test('工作流按宿主锁定模型与档位，顺序依赖与正文交接分离，检查只落在末步', async (t) => {
  const { e } = project(t),
    input = spec();
  const ref = await saveStudio(e, input);
  const draft = resolveAssignment(e.roles, { title: 'SLOGAN' });
  assert.deepEqual(draft.tasks[1].dependsOn, ['T1']);
  assert.deepEqual(draft.tasks[1].receiveFrom, []);
  assert.deepEqual(draft.tasks[2].receiveFrom, ['T2']);
  const [first, , last] = Object.values(draft.roles);
  assert.equal(first.delivery, undefined);
  assert.equal(first.acceptance, '仅一个群体');
  assert.match(last.acceptance, /交稿一条/);
  assert.deepEqual(last.delivery, input.card.delivery);
  for (const host of ['codex', 'dsh']) {
    const v = e.view(e.create({ host, draft }));
    assert.deepEqual(v.rows[1].contract.receiveFrom, []);
    assert.deepEqual(v.rows[2].contract.receiveFrom, ['T2']);
    for (const row of v.rows) {
      assert.equal(row.contract.route.model, input.card.policy.routes[host].model);
      assert.equal(row.contract.route.effort, input.card.policy.routes[host].effort);
      assert.deepEqual(row.contract.blocked, []);
    }
  }
  const direct = plan(
    { goal: '省略流程', tasks: [{ id: 'T1', title: '定稿', role: ref }] },
    'codex',
    e.roles.load,
  );
  assert.match(direct.rows[0].errors.join(' '), /展开/);
  const outside = plan(resolveAssignment(e.roles, { title: '立即发布产品标语' }), 'codex');
  assert.ok(outside.rows.every((r) => r.method === 'manual'));
});
test('绑定校验真实来源、指纹与宿主，必需能力不可用时拒绝，初稿不附带能力', async (t) => {
  const { e } = project(t),
    input = spec();
  const { id, hash } = (await e.capabilities.scan('dsh')).items.find(
    (x) => x.kind === 'tool' && x.origin === 'builtin',
  );
  input.card.bindings = [{ id, hash: '0'.repeat(64), required: true, host: 'dsh' }];
  await assert.rejects(saveStudio(e, input), { code: 'EXTENSION_CHANGED' });
  input.card.bindings[0].hash = hash;
  await saveStudio(e, input);
  const draft = resolveAssignment(e.roles, { title: '品牌主笔' });
  assert.equal(Object.values(draft.roles)[0].bindings, undefined);
  assert.deepEqual(Object.values(draft.roles).at(-1).bindings, input.card.bindings);
  assert.match(plan(draft, 'codex').rows[2].errors.join(' '), /跨宿主/);
  const v = e.view(e.create({ host: 'dsh', draft }));
  assert.equal(v.rows[2].contract.extensions.items[0].hash, hash);
});
test('同长度匹配显式消歧，允许手动覆盖，内置推荐继续可用', async (t) => {
  const { e } = project(t),
    a = spec(),
    b = spec();
  b.card.name = '第二主笔';
  b.studio.keywords = ['产品标语', '产品标语英文版'];
  const role = await saveStudio(e, a),
    other = await saveStudio(e, b);
  assert.equal(matchCustom('产品标语英文版', studioItems(e.roles)), other);
  assert.throws(() => resolveAssignment(e.roles, { title: '产品标语' }), /多个/);
  assert.equal(resolveAssignment(e.roles, { title: '产品标语', role }).tasks.length, 3);
  assert.equal(resolveAssignment(e.roles, { title: '更新 README 文档' }).tasks.length, 1);
  await assert.rejects(saveStudio(e, b), /名称/);
  const archived = archiveStudio(e, { ref: role, archived: true });
  await saveStudio(e, a);
  assert.throws(() => archiveStudio(e, { ref: archived, archived: false }), /同名/);
});
test('同一项目身份从命令行、Codex MCP 和 DSH 侧栏生成同样的步骤，草稿无授权', async (t) => {
  const { e, opts } = project(t),
    role = await saveStudio(e, spec());
  const title = '写一句产品标语';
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
  assert.equal(identities.find((v) => v.id === role).name, '品牌主笔');
  const dsh = (await action('prepare', { binding, text: JSON.stringify({ assignment: { title } }) }))
    .value;
  for (const [v, effort] of [
    [codex, 'low'],
    [dsh, 'high'],
  ]) {
    assert.equal(v.approved, false);
    assert.equal(v.rows.length, 3);
    assert.ok(v.rows.every((r) => r.effort === effort));
  }
  assert.equal((await action('start', { binding })).ok, false);
});
test('无效路由、模板、交付条件和工作流不会写入版本库', async (t) => {
  const { e } = project(t);
  for (const mutate of [
    (v) => (v.studio.steps = []),
    (v) => (v.studio.steps = Array(7).fill(v.studio.steps[0])),
    (v) => (v.studio.steps[1].carry = 1),
    (v) => (v.studio.template = 'release'),
    (v) => (v.studio.steps[0].instruction = ' '),
    (v) => (v.card.delivery.minChars = 30),
    (v) => (v.card.delivery.forbidden = ['墨']),
    (v) => (v.card.policy.routes.codex.model = 'fake'),
    (v) => (v.card.policy.routes.dsh.effort = 'invalid'),
  ]) {
    const input = spec();
    mutate(input);
    await assert.rejects(saveStudio(e, input));
  }
  assert.deepEqual(studioList(e).items, []);
});
