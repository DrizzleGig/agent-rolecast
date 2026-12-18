import test from 'node:test';
import assert from 'node:assert/strict';
import {
  plan,
  snapshot,
  example,
  eventExample,
  templates,
  previewCard,
  exportCard,
  parsePlan,
  persona,
} from '../dist/planner/index.js';
import { readFileSync } from 'node:fs';

const goal = '整理使用说明';
const item = (task = {}, opts = {}, host = 'codex') =>
  plan({ goal, tasks: [{ id: 'A', title: '更新 README', ...task }], ...opts }, host).rows[0];
const cx = (routes) => ({ routes: { codex: routes } });
const model = 'gpt-6.2-sol';
const effort = 'high';
const opts = (codex) => ({ hostOptions: { codex } });

test('R01 · two hosts plan the same goal, keep identity, and never grant authority', () => {
  const input = example(),
    before = structuredClone(input);
  const codex = plan(input, 'codex'),
    dsh = plan(input, 'dsh');
  assert.deepEqual(input, before);
  assert.deepEqual(
    codex.rows.map((r) => r.route && [r.route.model, r.route.effort]),
    [['gpt-6.3-astra', 'high'], [model, 'medium'], [model, 'low'], [model, 'low'], null],
  );
  assert.deepEqual(
    dsh.rows.map((r) => r.route?.effort),
    ['high', 'high', 'low', 'low', undefined],
  );
  assert.deepEqual(
    codex.rows.map((r) => r.ref),
    dsh.rows.map((r) => r.ref),
  );
  assert.deepEqual(
    codex.waves.map((w) => w.ids),
    [['T1'], ['T2'], ['T3', 'T4'], ['T5']],
  );
  assert.deepEqual(
    dsh.rows.map((r) => r.method),
    ['agent', 'agent', 'agent', 'agent', 'script'],
  );
  assert.equal(codex.canExecute, false);
  assert.equal(codex.cost.estimate, null);
  assert.equal(codex.boundaries.externalActions, false);
  assert.throws(() => {
    codex.rows[0].role.card.name = 'rewrite';
  });
  assert.equal(codex.rows[1].ref, codex.rows[0].ref);
  assert.ok(codex.rows[2].alternative);
  assert.equal(codex.rows[2].control.available, 'turn');
  assert.equal(dsh.rows[2].control.available, 'stream');
});
test('R02 · draft copy does not mutate the template or leak a lock to the other host', () => {
  const copy = { ...templates.editor, name: '文档编辑', policy: cx({ effort }) };
  const data = { roles: { 'draft/editor': copy } };
  const t = { role: 'draft/editor' };
  assert.equal(item(t, data).route.effort, effort);
  assert.equal(item(t, data, 'dsh').route.effort, 'low');
  assert.equal(item().route.effort, 'low');
  assert.equal(item(t, data).ref, 'draft/editor@1');
  assert.ok(!Object.isFrozen(copy));
});
test('R03 · four lock combinations, native effort ids, explicit opt-in only', () => {
  for (const [spec, m, e] of [
    [{}, model, 'low'],
    [{ model: 'gpt-6.3-astra' }, 'gpt-6.3-astra', 'low'],
    [{ effort }, model, 'high'],
    [{ model, effort: 'max' }, model, 'max'],
  ]) {
    const r = item({ policy: cx(spec) });
    assert.deepEqual([r.route.model, r.route.effort], [m, e]);
    if (r.alternative && spec.model) assert.equal(r.alternative.model, spec.model);
    if (r.alternative && spec.effort) assert.equal(r.alternative.effort, spec.effort);
  }
  assert.equal(item({ policy: cx({ model: 'gpt-6-luna', effort: 'ultra' }) }).state, 'blocked');
  assert.equal(item({ policy: cx({ preferEffort: 'max' }) }).route.effort, 'low');
  const off = { policy: { routes: { dsh: { effort: 'off' } } } };
  assert.equal(item(off, {}, 'dsh').route.effort, 'off');
  assert.equal(item({ policy: { routes: { dsh: { effort: 'medium' } } } }, {}, 'dsh').route, null);
});
test('R03 · project restrictions intersect with user policy and the task cannot override locks', () => {
  const p = {
    rolePolicies: { editor: cx({ effort: 'high' }) },
    policy: cx({ preferModel: 'gpt-6.3-astra' }),
  };
  const mismatch = item({ policy: cx({ effort: 'low' }) }, p);
  assert.match(mismatch.errors.join(' '), /项目人设.*本次任务/);
  assert.equal(mismatch.route, null);
  assert.equal(item({ policy: cx({ preferModel: model }) }, p).route.model, model);
  assert.equal(
    item({ policy: { providers: ['rolecast-local'] } }, { policy: { providers: ['deepseek-official'] } })
      .route,
    null,
  );
  assert.equal(
    item({ policy: { control: 'advice' } }, { policy: { control: 'request' } }).state,
    'blocked',
  );
});
test('R04 · cards round trip as inert data, scripts and unknown tools never grant authority', () => {
  for (const md of [true, false]) {
    const r = previewCard(exportCard(templates.editor, md).replaceAll('\n', '\r\n'));
    assert.deepEqual(r.card, templates.editor);
    assert.equal(r.trusted, false);
  }
  for (const extra of [
    { script: 'anything' },
    { autoApprove: true },
    { policy: { tools: ['shell'] } },
    { policy: { routes: { codex: { speed: 'fast' } } } },
  ]) {
    const result = previewCard(JSON.stringify({ ...templates.engineer, ...extra }));
    assert.ok(result.issues.length);
    assert.equal(result.card, undefined);
    assert.equal(result.trusted, false);
  }
  assert.throws(() => previewCard('{"__proto__":{"autoApprove":true}}'));
  assert.throws(() => persona({ name: 'x' }));
  assert.throws(() => item({ approved: true }));
  assert.throws(() => item({}, opts({ control: 'request' })));
});
test('R05 · same file, different judgment, unresolved facts stay out of the model', () => {
  const plain = item(),
    open = item({ judgment: 'open' }),
    held = item({ conflicts: ['迁移条件冲突'] });
  assert.equal(plain.route.effort, 'low');
  assert.equal(open.route.effort, 'high');
  assert.equal(held.route, null);
  assert.equal(held.state, 'blocked');
  const partial = plan(
    {
      goal,
      tasks: [
        { id: 'A', title: '更新 README', conflicts: ['迁移前提不明'], safePart: '只更新安装命令' },
        { id: 'B', title: '准备发布', checklist: '核包', dependsOn: ['A'] },
      ],
    },
    'codex',
  );
  assert.equal(partial.rows[0].scope, '只更新安装命令');
  assert.equal(partial.rows[0].state, 'partial');
  assert.equal(partial.rows[1].wave, null);
  assert.equal(item({ missing: ['测试记录'] }).route, null);
});
test('R06 · avoid splitting tiny edits and expensive handoffs and never overlap writes', () => {
  for (const handoff of ['tiny', 'ongoing', 'large']) {
    const t = item({ handoff });
    assert.equal(t.method, 'continue');
    assert.equal(t.wave, null);
    assert.equal(t.route, null);
  }
  const result = plan(
    {
      goal,
      tasks: [
        { id: 'A', title: '代码', writes: ['docs/Guide.md'], materials: ['摘要'] },
        { id: 'B', title: '整理文档', reads: ['DOCS'], materials: ['摘要'] },
        { id: 'C', title: '修改', writes: ['docs\\guide.md'] },
      ],
    },
    'codex',
  );
  assert.deepEqual(
    result.rows.map((t) => t.wave),
    [1, 2, 3],
  );
  assert.match(result.rows[1].warnings.join(' '), /共用材料/);
  assert.throws(() => item({ writes: ['../outside'] }));
  assert.throws(() => item({ writes: ['C:\\private.txt'] }));
});
test('R07 · stop conflicting commitments while independent work can continue', () => {
  const p = plan(eventExample(), 'codex');
  assert.equal(p.rows[0].state, 'blocked');
  assert.equal(p.rows[1].wave, 1);
  assert.equal(p.rows[2].wave, null);
  assert.equal(item({ title: '正式发布插件', method: 'agent' }).method, 'manual');
  assert.equal(item({ method: 'script', checklist: '核对包摘要' }).route, null);
  assert.equal(item({ method: 'script' }).state, 'blocked');
});
test('R08 · no assumed isolation or unlimited tools and paths', () => {
  const soft = item({ policy: { readOnly: 'instruction' } });
  assert.match(soft.warnings.join(''), /仅为指令/);
  assert.equal(item({ policy: { readOnly: 'required' } }).route, null);
  assert.equal(item({ writes: ['guide.md'], policy: { readOnly: 'instruction' } }).route, null);
  assert.equal(item({ tools: ['test'] }).route, null);
  assert.equal(item({ policy: { paths: ['docs'] }, writes: ['docs2/readme'] }).route, null);
  assert.equal(item({ policy: { paths: ['docs'] }, writes: ['docs/readme'] }).route.model, model);
  assert.equal(item({}, opts({ tools: [] })).route, null);
});
test('P0 · minimum verification and service evidence cannot be silently reduced', () => {
  for (const [host, entry, available] of [
    ['codex', 'native', 'dispatch'],
    ['codex', 'worker', 'turn'],
    ['codex', 'desktop', 'advice'],
    ['dsh', 'spawn', 'stream'],
    ['dsh', 'fork', 'stream'],
    ['dsh', 'external', 'advice'],
  ]) {
    const options = { hostOptions: { [host]: { entry } } };
    const row = item({ policy: { control: available } }, options, host);
    assert.equal(row.control.available, available);
    assert.equal(row.control.live, false);
    assert.ok(row.route);
    if (available === 'advice') assert.equal(row.wave, null);
    assert.equal(item({ policy: { control: 'request' } }, options, host).route, null);
    for (const field of ['model', 'effort'])
      assert.equal(item({ policy: { requiredServiceEvidence: [field] } }, options, host).route, null);
  }
  assert.equal(item({}, opts({ guardActive: false })).state, 'blocked');
  assert.equal(item({}, opts({ version: 'other' })).state, 'blocked');
  assert.equal(item({ policy: { control: 'turn' } }, opts({ entry: 'native' })).state, 'blocked');
  assert.equal(item({}, { hostOptions: { dsh: { modelSelection: false } } }, 'dsh').route, null);
});
test('P0 · snapshot references only existing archived scenarios and host models', () => {
  for (const [host, entries] of [
    ['codex', ['native', 'worker']],
    ['dsh', ['spawn', 'fork']],
  ]) {
    const evidence = JSON.parse(readFileSync('docs/evidence/p0-' + host + '.json', 'utf8'));
    for (const entry of entries) {
      const h = snapshot(host, { entry });
      assert.ok(evidence.version.endsWith(h.version));
      assert.ok(h.evidence.every((id) => evidence.cases.some((c) => c.id.startsWith(id + '-'))));
      assert.equal(h.allRequests, false);
      assert.deepEqual(h.serviceEvidence, []);
    }
  }
});
test('catalog can be narrowed but not extended by a plan file', () => {
  assert.equal(item({}, opts({ available: [] })).route, null);
  assert.equal(item({}, opts({ available: [{ model: 'other', efforts: ['max'] }] })).route, null);
  assert.equal(item({}, opts({ available: [{ model, efforts: ['max'] }] })).route, null);
  assert.equal(item({ contextTokens: 500001 }).route, null);
  assert.equal(
    item({ contextTokens: 100 }, opts({ available: [{ model, context: 30, efforts: ['low'] }] })).route,
    null,
  );
  const pro = { policy: { routes: { dsh: { model: 'deepseek-v4-pro' } } } };
  assert.equal(item(pro, {}, 'dsh').route, null);
  assert.equal(item(pro, { hostOptions: { dsh: { proPreset: true } } }, 'dsh').route.effort, 'low');
  assert.throws(() => parsePlan({ goal, tasks: [], approved: true }));
});
test('graph rejects ambiguity, preserves dependencies, and limits parallelism', () => {
  const a = { id: 'A', title: '写文档' },
    b = { id: 'B', title: '实现' };
  const run = (tasks) => plan({ goal, tasks, maxParallel: 1 }, 'codex');
  assert.deepEqual(
    run([a, b]).rows.map((r) => r.wave),
    [1, 2],
  );
  assert.equal(run([{ ...a, dependsOn: ['B'] }, b]).rows[0].id, 'B');
  assert.throws(() => run([a, a]));
  assert.throws(() => run([{ ...a, dependsOn: ['C'] }]));
  assert.throws(
    () =>
      run([
        { ...a, dependsOn: ['B'] },
        { ...b, dependsOn: ['A'] },
      ]),
    /成环/,
  );
});
test('recommendation proof links require the exact model and effort at the tested entry', () => {
  const list = [
    item(),
    item({}, opts({ entry: 'native' })),
    item({}, {}, 'dsh'),
    item({}, { hostOptions: { dsh: { entry: 'fork' } } }, 'dsh'),
    item(
      { policy: { routes: { dsh: { model: 'deepseek-v4-pro' } } } },
      { hostOptions: { dsh: { proPreset: true } } },
      'dsh',
    ),
  ];
  for (const [index, row] of list.entries()) {
    const host = index < 2 ? 'codex' : 'dsh';
    const data = JSON.parse(readFileSync('docs/evidence/p0-' + host + '.json', 'utf8'));
    assert.ok(row.control.sample);
    const found = data.cases.find((c) => c.id.startsWith(row.control.sample + '-'));
    assert.deepEqual(found.expected, row.route);
    assert.equal(found.wire.status.effort, 'match');
  }
  assert.equal(item({ policy: cx({ effort: 'max' }) }).control.sample, null);
  assert.equal(
    item({ policy: { control: 'advice' } }, opts({ guardActive: false })).control.sample,
    null,
  );
});
test('fact conflicts, tools for scripts, preference changes and split boundaries', () => {
  assert.equal(item({ title: '海报写 30 人，报名表写 20 人' }).state, 'blocked');
  assert.equal(
    item({ method: 'script', checklist: '检查清单', policy: { tools: ['read'] } }).state,
    'blocked',
  );
  assert.equal(item({ kind: 'build' }, { preference: 'economy' }).route.effort, 'low');
  assert.equal(item({ kind: 'build' }, { preference: 'quality' }).route.effort, 'high');
  assert.equal(item({ policy: cx({ effort: 'high' }) }).route.model, model);
  assert.match(item({ policy: cx({ effort: 'high' }) }, {}, 'dsh').warnings.join(''), /重新核对/);
});
