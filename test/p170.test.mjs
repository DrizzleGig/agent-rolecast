import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdirSync, readdirSync } from 'node:fs';
import { sandbox, session } from './review-helpers.mjs';
import { Engine } from '../review/engine.mjs';
import { DSHEngine } from '../dsh/engine.mjs';
import { changeMemory, listMemory } from '../review/memory.mjs';
import { previewPlan, savePlanned } from '../review/planning.mjs';
import { quoteAdvice } from '../review/adviser.mjs';
import { downstream } from '../panel/memory.mjs';
import { adjust } from '../panel/dialogue.mjs';
import { saveStudio } from '../review/studio.mjs';
import { bases } from '../review/workflow.mjs';
const host = 'dsh',
  goal = '先写文案，再独立复核',
  secret = '南风测试资料299';
function setup(t) {
  const tmp = sandbox();
  const engines = [];
  t.after(() => {
    for (const e of engines) e.close();
    tmp.remove();
  });
  function open(project = tmp.project, account) {
    const opts = {
      ...tmp,
      project,
      capabilityOptions: {
        userHome: tmp.root,
        dshHome: join(tmp.root, 'dsh'),
        agentsHome: join(tmp.root, 'agents'),
      },
    };
    const e = account
      ? new DSHEngine(opts, {
          provider: 'deepseek-account',
          version: '0.3.0-rc.4',
          models: [
            { model: 'deepseek-flash', efforts: ['low', 'high'], context: 65536 },
            { model: 'deepseek-v4-pro', efforts: ['low', 'high'], context: 65536 },
          ],
          account,
          binding: 'test-' + account,
        })
      : new Engine(opts);
    engines.push(e);
    return e;
  }
  return { ...tmp, open, e: open() };
}
const read = (e) => listMemory(e, host).items;
const make = (e, kind = 'background', body = secret) =>
  changeMemory(
    e,
    {
      host,
      op: 'add',
      entry: { kind, title: '参考资料', ...(kind === 'role' ? { actor: body } : { body }) },
    },
    true,
  );
const ref = ({ id, version }, actor = 'writer') => ({ id, version, actor });
const save = (e, p) => savePlanned(e, session, p.key, true, p.memorySeal);
const preview = (e, spec = { goal, host }) => previewPlan(e, session, spec);
const edit = (e, n, op = 'edit', entry = { kind: 'decision', title: '新决定', body: '不再对外宣传' }) =>
  changeMemory(e, { op, host, id: n.id, version: n.version, ...(op === 'edit' ? { entry } : {}) }, true);
test('explicit only, scoped by project, host, account and mode, readable across restarts', (t) => {
  const { e, open, root } = setup(t);
  assert.deepEqual(read(e), []);
  assert.ok(!readdirSync(e.dir).some((n) => n.startsWith('memory-')));
  const note = make(e);
  assert.deepEqual(
    read(open()).map((x) => x.body),
    [secret],
  );
  const other = join(root, 'second');
  mkdirSync(other);
  assert.equal(read(open(other)).length, 0);
  assert.deepEqual(listMemory(e, 'codex').items, []);
  const one = open(undefined, 'one'),
    two = open(undefined, 'two');
  assert.deepEqual(read(one), []);
  make(one);
  assert.deepEqual(read(two), []);
  assert.throws(() => listMemory(one, 'codex'), { code: 'SCOPE' });
  assert.throws(() => edit(two, note, 'delete'));
  assert.equal(e.list().length, 0);
});
test('local edits guard against stale authors and allow deliberate deletion', (t) => {
  const { e, open } = setup(t);
  const n = make(e),
    other = open();
  const v = edit(other, n);
  assert.equal(v.version, 2);
  for (const op of ['edit', 'delete']) assert.throws(() => edit(e, n, op), { code: 'STALE' });
  assert.equal(read(e)[0].kind, 'decision');
  edit(e, v, 'delete');
  assert.deepEqual(read(other), []);
  assert.throws(() => edit(e, v));
});
test('rejects injected permissions, unknown roles, malformed values and missing consent', (t) => {
  const { e } = setup(t);
  const entry = { title: '一条', kind: 'background', body: '示例' };
  const write = (patch, ack = true) =>
    changeMemory(e, { host, op: 'add', entry: { ...entry, ...patch } }, ack);
  assert.throws(() => write({}, false));
  for (const patch of [
    { role: 'writer' },
    { kind: 'other' },
    { tools: ['read'] },
    { title: 'x\ny' },
    { body: 'x'.repeat(181) },
    { actor: 'writer' },
    { body: '' },
    { op: 'start' },
  ])
    assert.throws(() => write(patch));
  assert.throws(() => make(e, 'role', 'project/none'));
  assert.deepEqual(read(e), []);
});
test('favorite roles pin a project identity revision and carry no extra permissions', async (t) => {
  const { e } = setup(t);
  const card = structuredClone(bases.find((b) => b.id === 'writer').card);
  card.name = '本地品牌作者';
  const studio = {
    template: 'writer',
    keywords: ['品牌作者'],
    steps: [{ name: '起草', instruction: '写一句', carry: false }],
  };
  const actor = await saveStudio(e, { ref: null, card, studio });
  const star = make(e, 'role', actor);
  const { spec } = await preview(e);
  spec.steps[0].actor = actor;
  spec.steps[0].memory = [ref(star, actor)];
  const p = await preview(e, spec);
  assert.equal(p.info[0].actor, card.name);
  assert.equal(p.info[0].memory[0].body, '');
  const changed = adjust(p, 'T1 换成文档编辑');
  assert.ok(!changed.steps[0].memory);
  await assert.rejects(preview(e, { ...spec, steps: [{ ...spec.steps[0], actor: 'writer' }] }));
});
test('step scope, separate consent and immutable task snapshots survive forgetting', async (t) => {
  const { e } = setup(t);
  const notes = [
    make(e),
    make(e, 'preference', '不得超过十字'),
    make(e, 'decision', '沿用旧称'),
    make(e, 'role', 'writer'),
  ];
  const { spec } = await preview(e);
  assert.equal(spec.steps.length, 2);
  assert.doesNotMatch(JSON.stringify(spec), /南风测试资料/);
  spec.steps[0].memory = notes.map((n) => ref(n));
  const p = await preview(e, spec);
  assert.ok(p.memorySeal && p.key);
  assert.equal(p.spec.goal, goal);
  assert.ok(!p.info[1].memory);
  assert.deepEqual(p.spec.budget, spec.budget);
  await assert.rejects(savePlanned(e, session, p.key, true), { code: 'CONSENT' });
  await assert.rejects(savePlanned(e, session, p.key, true, 'invalid'), { code: 'CONSENT' });
  const id = await save(e, p),
    v = e.view(id);
  assert.equal(v.approvals.length + v.runs.length, 0);
  assert.equal(v.automation, null);
  assert.ok(v.rows[0].contract.brief.includes(secret));
  assert.match(v.rows[0].contract.acceptance, /不得超过十字/);
  assert.doesNotMatch(JSON.stringify(v.rows[1].contract), /南风测试资料|沿用旧称/);
  for (const n of notes) edit(e, n, 'delete');
  assert.deepEqual(read(e), []);
  assert.ok(e.view(id).rows[0].contract.brief.includes(secret));
  await assert.rejects(preview(e, spec), { code: 'STALE' });
});
test('stale, cross-project, wrong-actor, duplicate or forged references cannot become a draft', async (t) => {
  const { e, open, root } = setup(t);
  const n = make(e),
    { spec } = await preview(e);
  const r = ref(n);
  for (const memory of [
    [r, r],
    [{ ...r, actor: 'editor' }],
    [{ ...r, body: 'fake' }],
    [{ ...r, version: 7 }],
  ]) {
    spec.steps[0].memory = memory;
    await assert.rejects(preview(e, spec));
  }
  spec.steps[0].memory = [r];
  const other = join(root, 'second');
  mkdirSync(other);
  await assert.rejects(preview(open(other), spec));
  const p = await preview(e, spec);
  edit(open(), n);
  await assert.rejects(save(e, p), { code: 'STALE' });
  assert.equal(e.list().length, 0);
});
test('memory review lists downstream recipients including indirect transfers but skips wait-only links', () => {
  const p = {
    spec: { steps: [[], ['T1'], [], ['T2']].map((receiveFrom) => ({ receiveFrom })) },
    info: ['作者', '编辑', '设计', '审阅'].map((actor) => ({ actor })),
  };
  assert.deepEqual(downstream(p, 'T1'), ['T2 · 编辑', 'T4 · 审阅']);
  assert.deepEqual(downstream(p, 'T3'), []);
});
test('model planning receives only the brief, even when a step references project memory', async (t) => {
  const { open } = setup(t);
  const e = open(undefined, 'adviser');
  const note = make(e);
  const { spec } = await preview(e, { goal: '写一句文案', host });
  spec.steps[0].memory = [ref(note)];
  const p = await preview(e, spec);
  const quote = quoteAdvice(e, session, { revision: p.revision, tokenLine: 10000 });
  assert.ok(quote.key && quote.content.includes('写一句文案'));
  assert.ok(!quote.content.includes(note.body) && !quote.content.includes(note.title));
  assert.equal(e.all('SELECT * FROM attempts').length, 0);
});
