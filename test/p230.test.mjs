import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { fixture, authorize, accept, session } from './review-helpers.mjs';
import { outputAction } from '../review/outputs.mjs';
import { changeSet } from '../review/change-sets.mjs';
import { prepareAuto } from '../review/autopilot.mjs';
import { projectFlow } from '../review/project-flow.mjs';
async function setup(t) {
  const { e, id: parent, project } = fixture(t);
  const out = (op, q) => outputAction(e, { op, host: 'codex', ...q });
  const run = (op, q, s = session) => changeSet(e, s, { host: 'codex', op, ...q });
  const put = (path, value) => writeFileSync(join(project, path), value);
  const read = () => readFileSync(join(project, 'demo.md'), 'utf8');
  function deliver(plan, text) {
    const v = out('list', { plan }).items.find((x) => x.task === 'T1');
    const d = out('save', { id: v.id, ref: v.ref, text, ack: true });
    const final = out('deliver', { id: v.id, ref: d.ref, ack: true });
    return { plan, id: v.id, ref: final.ref };
  }
  accept(e, parent, authorize(e, parent)[0]);
  put('demo.md', 'origin');
  const pin = deliver(parent, 'start\nkept\nbad');
  const comp = await run('compare', { rows: [{ pin, path: 'demo.md' }], readAck: true });
  const { id } = await run('apply', {
    key: (await run('prepare', { key: comp.key, choices: [[0]] })).key,
    writeAck: true,
  });
  const inspect = () => run('details', { id });
  put(
    'package.json',
    JSON.stringify({ scripts: { test: 'node probe.cjs', build: 'node -v', lint: 'node -v' } }),
  );
  put(
    'probe.cjs',
    "if(!require('node:fs').readFileSync('demo.md','utf8').endsWith('ok')){console.error('demo.md:3:1');process.exitCode=1}",
  );
  const check = async (kind = 'test') =>
    run('execute', { key: (await run('script', { kind, id, readAck: true })).key, runAck: true });
  await check();
  const quote = (q = {}) =>
    run('fix', { id, index: 0, note: 'fix the last line', limit: 10000, total: 20000, max: 2, ...q });
  const draft = async (q = {}) => (await run('draft', { key: (await quote(q)).key, draftAck: true })).id;
  async function hand(text) {
    const plan = await draft();
    assert.equal(e.view(plan).repairOrigin.set, id);
    const permit = authorize(e, plan)[0];
    assert.throws(() => prepareAuto(e, session, plan, 1), { code: 'AUTO' });
    accept(e, plan, permit);
    const v = deliver(plan, text);
    return { plan, source: v.id, ref: v.ref, id, readAck: true };
  }
  const choose = async (options) => {
    const comp = await run('recompare', options);
    return run('prepare', { key: comp.key, choices: [[comp.rows[0].parts.length - 1]] });
  };
  const apply = (q) => run('apply', { key: q.key, writeAck: true });
  const review = async () =>
    run('review', {
      id,
      decision: 'accepted',
      seal: (await inspect()).seal,
      skipAck: true,
      reviewAck: true,
    });
  return {
    e,
    parent,
    id,
    put,
    read,
    run,
    draft,
    hand,
    quote,
    inspect,
    choose,
    apply,
    review,
    check,
    pin,
  };
}

test('两轮逐块采纳，旧通过项必须重查，报告和整组回滚保留首次快照', async (t) => {
  const { e, id, read, run, hand, inspect, choose, apply, review, check, quote } = await setup(t);
  await check('build');
  const first = await hand('replace\nkept\nstill bad');
  await assert.rejects(run('recompare', { ...first, readAck: false }), { code: 'CONSENT' });
  const q = await choose(first);
  await assert.rejects(run('apply', { key: q.key }), { code: 'CONSENT' });
  await apply(q);
  await assert.rejects(apply(q), { code: 'STALE' });
  assert.equal(read(), 'start\nkept\nstill bad');
  await assert.rejects(review(), { code: 'VERIFY' });
  await check();
  const next = await hand('new\nkept\nok');
  await assert.rejects(quote(), { code: 'BUDGET' });
  await assert.rejects(choose(first), { code: 'STALE' });
  await apply(await choose(next));
  assert.equal(read(), 'start\nkept\nok');
  await check();
  await assert.rejects(review(), { code: 'VERIFY' });
  await check('build');
  await check('lint');
  await review();
  const { report: r } = await inspect();
  assert.equal(r.rounds.length, 2);
  assert.equal(r.budget.starts, 2);
  assert.equal(r.budget.remaining, 0);
  assert.equal(r.outcome, 'accepted');
  assert.deepEqual(
    r.issues.map((i) => i.clearedAtRun),
    [4, 4],
  );
  assert.deepEqual(r.checks, { missing: [], failed: [], stale: [] });
  assert.deepEqual(
    r.runs.map((x) => x.edition),
    [0, 0, 1, 2, 2, 2],
  );
  assert.equal(r.patches[1].previous, r.patches[0].expected);
  assert.equal(r.patches[1].kept, 1);
  assert(!/still bad|fix the last line|probe.cjs|kept/.test(JSON.stringify(r).replaceAll('"kept"', '')));
  const archive = await projectFlow(e, session, {
    op: 'backup',
    host: 'codex',
    pass: 'example-only-temp',
    backupAck: true,
  });
  assert(archive.files > 0);
  const vault = (op, q) => projectFlow(e, session, { op, host: 'codex', ...q });
  await run('forget', { id, forgetAck: true });
  const restore = await vault('previewRestore', { archive: archive.archive, pass: 'example-only-temp' });
  await vault('restore', { key: restore.key, restoreAck: true });
  assert.deepEqual((await inspect()).report, r);
  assert.equal(read(), 'start\nkept\nok');
  const key = (await run('inspect', { id, readAck: true })).key;
  await run('undo', { key, undoAck: true });
  assert.equal(read(), 'origin');
  assert.equal((await inspect()).report.outcome, 'rolled');
});
test('作废旧草稿，锁定每组额度并阻止越权增配', async (t) => {
  const { e, draft, quote, inspect } = await setup(t);
  const a = await draft({ total: 15000 });
  const p = authorize(e, a)[0];
  await assert.rejects(quote({ total: 15000 }), { code: 'BUDGET' });
  await assert.rejects(quote({ total: 30000, max: 3 }), { code: 'BUDGET' });
  await draft({ limit: 5000, total: 15000 });
  assert.throws(() => e.start(a, 1, p), { code: 'STALE' });
  assert.equal(e.view(a).runs.length, 0);
  assert.equal((await inspect()).report.budget.remaining, 0);
});
test('修订预览绑定原变更集、任务及文件，外部编辑使写入失效', async (t) => {
  const { hand, pin, choose, apply, put, read, inspect } = await setup(t);
  const next = await hand('start\nkept\nok');
  await assert.rejects(choose({ ...next, source: pin.id, ref: pin.ref }), { code: 'STALE' });
  const q = await choose(next);
  put('demo.md', 'other');
  await assert.rejects(apply(q), { code: 'STALE' });
  assert.equal(read(), 'other');
  assert.equal((await inspect()).report.edition, 0);
});
test('原变更集已回滚时撤销待启动资格，原许可不可直接派遣', async (t) => {
  const { e, id, run, draft } = await setup(t);
  const plan = await draft();
  const permit = authorize(e, plan)[0];
  const key = (await run('inspect', { id, readAck: true })).key;
  await run('undo', { key, undoAck: true });
  assert.throws(() => e.start(plan, 1, permit), { code: 'STALE' });
  assert.equal(e.view(plan).runs.length, 0);
});

test('工作流返工从身份本身恢复职责和验收要求，不携带原任务指令和记忆', async () => {
  const { repairCard } = await import('../review/repair-cycles.mjs');
  const { bases, compileWorkflow } = await import('../review/workflow.mjs');
  const source = bases.find((x) => x.id === 'writer').card;
  const original = compileWorkflow(
    null,
    null,
    [
      {
        actor: 'writer',
        name: '写初稿',
        instruction: '只输出指定旧稿。\n【项目背景 · 标题】临时背景',
        acceptance: '【交付偏好】首次任务私有偏好',
      },
    ],
    '原稿任务',
  );
  const ref = original.tasks[0].role;
  const card = original.roles[ref.split('@')[0]];
  const fresh = repairCard({ card, ref });
  assert(fresh.duty.startsWith(source.duty));
  assert.equal(fresh.acceptance, source.acceptance);
  assert.deepEqual(fresh.policy, card.policy);
  assert(!/临时背景|指定旧稿|首次任务私有偏好/.test(JSON.stringify(fresh)));
  assert(card.duty.includes('指定旧稿'));
  const custom = { ...card, name: '独立编辑' };
  const saved = { ...source, name: '独立编辑' };
  const customResult = repairCard(
    { card: custom, ref: 'draft/hello-v2-s1@1' },
    {
      load: (key) => {
        assert.equal(key, 'project/hello@2');
        return { card: saved };
      },
    },
  );
  assert.equal(customResult.acceptance, saved.acceptance);
  assert(!JSON.stringify(customResult).includes('临时背景'));
});
test('跳过从未执行的命令须单独确认，最终报告不能将其计作已通过', async (t) => {
  const { id, hand, choose, apply, check, review, run, inspect } = await setup(t);
  await apply(await choose(await hand('start\nkept\nok')));
  await check();
  const { seal } = await inspect();
  await assert.rejects(run('review', { id, decision: 'accepted', reviewAck: true, seal }), {
    code: 'CONSENT',
  });
  await review();
  const { report } = await inspect();
  assert.equal(report.outcome, 'manual');
  assert.deepEqual(report.manual, ['build', 'lint']);
  assert.deepEqual(
    report.latest.map((x) => x.status),
    ['missing', 'passed', 'missing'],
  );
});
