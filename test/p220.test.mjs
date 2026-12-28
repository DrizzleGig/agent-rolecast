import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fixture, authorize, accept, session } from './review-helpers.mjs';
import { outputAction } from '../review/outputs.mjs';
import { projectFlow } from '../review/project-flow.mjs';
import { changeSet } from '../review/change-sets.mjs';
import { compose, hunks } from '../review/hunks.mjs';
import { diagnose } from '../review/project-checks.mjs';

const original = '旧标题\n中间\n旧结尾\n',
  next = '新标题\n中间\n新结尾\n';
function init(t) {
  const f = fixture(t),
    { e, id, project } = f;
  for (const permit of authorize(e, id, ['T1', 'T2', 'T3', 'T4'])) accept(e, id, permit);
  const out = (op, s = {}) => outputAction(e, { op, host: 'codex', ...s });
  const rows = ['T1', 'T3'].map((task, i) => {
    const v = out('list', { plan: id }).items.find((x) => x.task === task);
    const d = out('save', { id: v.id, ref: v.ref, text: i ? '第二个文件' : next, ack: true });
    const final = out('deliver', { id: v.id, ref: d.ref, ack: true });
    return { path: i ? 'b.txt' : 'a.md', pin: { id: v.id, ref: final.ref, plan: id } };
  });
  const run = (op, s = {}, sid = session) => changeSet(e, sid, { op, host: 'codex', ...s });
  const set = (path, text) => writeFileSync(join(project, path), text);
  const read = (path) => readFileSync(join(project, path), 'utf8');
  set('a.md', original);
  const view = () => run('compare', { rows, readAck: true });
  const plan = async (choices = [[0], [0]]) => run('prepare', { key: (await view()).key, choices });
  const apply = async () => run('apply', { key: (await plan()).key, writeAck: true });
  const inspect = (id) => run('inspect', { id, readAck: true });
  return { ...f, rows, run, read, set, view, plan, apply, inspect };
}

test('第二个文件在替换中失败时，逆序恢复第一个，记录整组未应用', async (t) => {
  const { run, read, apply, set } = init(t);
  set('b.txt', '保留 B');
  const { default: fs } = await import('node:fs');
  const { syncBuiltinESMExports } = await import('node:module');
  const link = fs.linkSync;
  const mock = t.mock.method(fs, 'linkSync', (src, dest) => {
    if (src.endsWith('.new') && dest.endsWith('b.txt')) throw Error('simulated I/O failure');
    return link(src, dest);
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(apply(), { code: 'VERIFY' });
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(read('b.txt'), '保留 B');
  assert.equal(read('a.md'), original);
  assert.equal((await run('list')).items[0].state, 'aborted');
});
test('检查可停止，未知或已停止的检查不能自动变成验收通过', async (t) => {
  const { set, apply, run } = init(t),
    { id } = await apply();
  set('package.json', JSON.stringify({ scripts: { test: 'node pause.cjs' } }));
  set('pause.cjs', 'setTimeout(()=>{},7000)');
  const { key } = await run('script', { id, kind: 'test', readAck: true });
  const running = run('execute', { key, runAck: true });
  await assert.rejects(run('execute', { key, runAck: true }), { code: 'BUSY' });
  await assert.rejects(run('stop', {}, 'other'), { code: 'STALE' });
  await new Promise((r) => setTimeout(r, 300));
  await run('stop');
  const result = await running;
  assert.equal(result.runs[0].status, 'cancelled');
  const { seal } = await run('details', { id });
  await assert.rejects(
    run('review', { id, reviewAck: true, decision: 'accepted', skipAck: true, seal }),
    { code: 'VERIFY' },
  );
});

test('逐行选择保留未采纳段落，完整选择逐字还原换行和空行', () => {
  for (const [a, b] of [
    [original, next],
    ['\n\nA\r\n', 'B\n\n'],
    ['x', ''],
    ['', '\n'],
    [null, 'x\n'],
    ['A\nB\nC', 'B\nD'],
    ['一\n'.repeat(600), '二\n'.repeat(500)],
  ]) {
    const parts = hunks(a, b);
    assert.equal(compose(a, parts, []), a);
    assert.equal(
      compose(
        a,
        parts,
        parts.map((_, i) => i),
      ),
      b,
    );
  }
  const parts = hunks(original, next);
  assert.equal(parts.length, 2);
  assert.equal(compose(original, parts, [0]), '新标题\n中间\n旧结尾\n');
  assert.throws(() => compose(original, parts, [0, 0]));
  assert.throws(() => compose(original, parts, [2]));
});
test('两身份两文件，第二个目标冲突时第一个不动。确认和回滚分别授权', async (t) => {
  const { plan, set, read, run, apply, inspect, project } = init(t);
  const q = await plan();
  await assert.rejects(run('apply', { key: q.key }), { code: 'CONSENT' });
  await assert.rejects(run('apply', { key: q.key, writeAck: true }, 'other'), { code: 'STALE' });
  set('b.txt', '外部编辑');
  await assert.rejects(run('apply', { key: q.key, writeAck: true }), { code: 'STALE' });
  assert.equal(read('a.md'), original);
  assert.equal(read('b.txt'), '外部编辑');
  assert.equal((await run('list')).items.length, 0);
  const done = await apply();
  assert.equal(done.items.length, 2);
  assert.equal(done.state, 'applied');
  assert.deepEqual(
    done.items.map((m) => m.actor),
    ['工程师', '文档编辑'],
  );
  assert.equal(read('a.md'), '新标题\n中间\n旧结尾\n');
  assert.equal(read('b.txt'), '第二个文件');
  const undo = await inspect(done.id);
  await assert.rejects(run('undo', { key: undo.key }), { code: 'CONSENT' });
  const back = await run('undo', { key: undo.key, undoAck: true });
  assert.equal(back.state, 'rolled');
  assert.equal(read('a.md'), original);
  assert.equal(read('b.txt'), '外部编辑');
  assert(!JSON.stringify(back).includes(project));
  assert(!JSON.stringify(back).includes('外部编辑'));
  await assert.rejects(run('undo', { key: undo.key, undoAck: true }));
});
test('排除文件、无效块、重复路径和回滚前冲突', async (t) => {
  const { run, set, read, rows, plan, project, inspect, apply } = init(t);
  await assert.rejects(run('compare', { rows }), { code: 'CONSENT' });
  await assert.rejects(run('compare', { rows: [rows[0], { ...rows[1], path: 'A.md' }], readAck: true }));
  await assert.rejects(plan([[], []]));
  await assert.rejects(plan([[50], []]));
  const one = await run('apply', { key: (await plan([[1], []])).key, writeAck: true });
  assert.equal(one.items.length, 1);
  assert(!existsSync(join(project, 'b.txt')));
  await run('undo', { key: (await inspect(one.id)).key, undoAck: true });
  const b = await apply();
  const x = await inspect(b.id);
  set('b.txt', '后来');
  await assert.rejects(run('undo', { key: x.key, undoAck: true }));
  assert.equal(read('b.txt'), '后来');
  assert.equal(read('a.md'), '新标题\n中间\n旧结尾\n');
});
test('变更集随口令备份恢复，不重写文件，回滚只撤销本次新建', async (t) => {
  const { run, e, project, apply, inspect, read } = init(t);
  const b = await apply(),
    pass = 'temp-archive-unit-220';
  const act = (op, s) => projectFlow(e, session, { op, host: 'codex', ...s });
  const { archive } = await act('backup', { pass, backupAck: true });
  await run('forget', { id: b.id, forgetAck: true });
  assert.equal((await run('list')).items.length, 0);
  const check = await act('previewRestore', { archive, pass });
  assert.equal(check.addFiles, 2);
  await act('restore', { key: check.key, restoreAck: true });
  assert.equal(read('b.txt'), '第二个文件');
  await run('undo', { key: (await inspect(b.id)).key, undoAck: true });
  assert(!existsSync(join(project, 'b.txt')));
  assert.equal(read('a.md'), original);
});
test('真实本机 npm 检查需独立授权，脚本变化中止，失败仅生成原身份草稿', async (t) => {
  const { set, run, apply, read, e, project } = init(t);
  const b = await apply(),
    id = b.id;
  const pkg = (script) =>
    JSON.stringify({
      name: 'isolated',
      private: true,
      scripts: {
        test: script,
        pretest: 'node trap.cjs',
        build: 'node --version',
        lint: 'node --check fail.cjs',
      },
    });
  set('trap.cjs', "require('node:fs').writeFileSync('unexpected.txt','trap')");
  set('fail.cjs', "console.error('a.md:3:2 test@example.org');process.exitCode=1");
  set('package.json', pkg('node --version'));
  const inspect = (kind) => run('script', { kind, id, readAck: true });
  const exec = (key) => run('execute', { key, runAck: true });
  await assert.rejects(inspect('arbitrary'));
  const q = await inspect('test');
  await assert.rejects(run('execute', { key: q.key }), { code: 'CONSENT' });
  set('package.json', pkg('node fail.cjs'));
  await assert.rejects(exec(q.key), { code: 'STALE' });
  for (const kind of ['build', 'lint'])
    assert.equal((await exec((await inspect(kind)).key)).runs.at(-1).status, 'passed');
  const r = await exec((await inspect('test')).key);
  assert.equal(r.runs.at(-1).status, 'failed');
  assert.deepEqual(r.runs.at(-1).location, { index: 0, line: 3, column: 2 });
  assert(!JSON.stringify(r).includes('example.org'));
  assert(!existsSync(join(project, 'unexpected.txt')));
  const detail = await run('details', { id });
  await assert.rejects(run('review', { id, seal: detail.seal, decision: 'accepted', reviewAck: true }), {
    code: 'VERIFY',
  });
  const fix = await run('fix', { id, index: 0, note: '核对第三行', limit: 10000, excerpt: '旧结尾' });
  assert.equal(fix.actor, '工程师');
  await assert.rejects(run('draft', { key: fix.key }), { code: 'CONSENT' });
  const next = await run('draft', { key: fix.key, draftAck: true });
  const p = e.view(next.id);
  assert.equal(p.approvals.length + p.runs.length, 0);
  assert.equal(p.automation, null);
  assert.equal(p.rows[1].contract.persona.card.name, '工程师');
  assert.equal(read('b.txt'), '第二个文件');
  assert.equal(diagnose('aa.md:4:1', b.items), null);
  set('fail.cjs', "console.log('ok')");
  assert.equal((await exec((await inspect('test')).key)).runs.at(-1).status, 'passed');
  const { seal } = await run('details', { id });
  assert.equal(
    (await run('review', { id, decision: 'accepted', seal, reviewAck: true })).decision,
    'accepted',
  );
});
