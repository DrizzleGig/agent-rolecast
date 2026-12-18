import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { library } from '../bin/library.mjs';
import { templates } from '../dist/planner/index.js';

function fixture(t) {
  const base = mkdtempSync(join(tmpdir(), 'rolecast-personas-'));
  const project = join(base, 'repo'),
    other = join(base, 'other'),
    home = join(base, 'library');
  mkdirSync(project);
  mkdirSync(other);
  t.after(() => {
    if (base.startsWith(join(tmpdir(), 'rolecast-personas-')))
      rmSync(base, { recursive: true, force: true, maxRetries: 3 });
  });
  const run = (args, input = '', status = 0, root = project) => {
    const result = spawnSync(
      process.execPath,
      [resolve('bin/agent-rolecast.mjs'), ...args, '--json', '--home', home],
      {
        cwd: root,
        input,
        encoding: 'utf8',
        windowsHide: true,
        timeout: 10000,
      },
    );
    assert.equal(result.status, status, result.stderr + ' ' + result.stdout.slice(0, 160));
    return status ? result.stderr : JSON.parse(result.stdout);
  };
  return { project, other, home, run };
}
test('R01-02 · preview, create, edit by stable id, pin earlier version and isolate projects', (t) => {
  const { project, other, home, run } = fixture(t);
  const create = ['role', 'create', 'personal/doc', '--from', 'editor'];
  assert.equal(run(create).previewOnly, true);
  assert.equal(existsSync(home), false);
  assert.equal(run([...create, '--save']).revision, 1);
  const projectRole = run(['role', 'create', 'project/doc', '--from', 'personal/doc@1', '--save']);
  assert.equal(projectRole.origin, '复制自 personal/doc@1');
  const edit = [
    'role',
    'edit',
    'personal/doc@1',
    '--name',
    '安装编辑',
    '--host',
    'codex',
    '--lock-effort',
    'high',
  ];
  assert.deepEqual(run(edit).changes.sort(), ['name', 'policy']);
  assert.equal(run([...edit, '--save']).revision, 2);
  assert.match(run([...edit, '--save'], '', 2), /版本已改变/);
  assert.equal(run(['role', 'show', 'personal/doc@1']).card.name, '文档编辑');
  assert.equal(run(['role', 'show', 'project/doc']).card.name, '文档编辑');
  const plan = run(
    ['plan', '-', '--host', 'codex'],
    JSON.stringify({
      goal: '写文档',
      tasks: [
        { id: 'a', title: 'README', role: 'personal/doc@1' },
        { id: 'b', title: 'README', role: 'personal/doc' },
        { id: 'c', title: 'README', role: 'project/doc' },
      ],
    }),
  );
  assert.deepEqual(
    plan.rows.map((r) => r.ref),
    ['personal/doc@1', 'personal/doc@2', 'project/doc@1'],
  );
  assert.deepEqual(
    plan.rows.map((r) => r.route.effort),
    ['low', 'high', 'low'],
  );
  assert.equal(run(['role', 'list'], '', 0, other).length, 5);
  assert.deepEqual(readdirSync(project), []);
  const restored = run([
    'role',
    'edit',
    'personal/doc',
    '--host',
    'codex',
    '--lock-effort',
    '-',
    '--save',
  ]);
  assert.equal(restored.card.policy.routes.codex.effort, undefined);
});
test('R02 · history survives archive, restore and concurrent update', (t) => {
  const { home, project, run } = fixture(t);
  const a = library({ home, project }),
    b = library({ home, project });
  a.save('personal/writer', templates.editor, 'initial');
  const stale = b.load('personal/writer');
  a.save(stale.id, { ...stale.card, name: '新名称' }, 'second', 1);
  assert.throws(() => b.save(stale.id, stale.card, 'stale', 1), /版本已改变/);
  assert.equal(run(['role', 'archive', stale.id]).archived, true);
  assert.equal(a.list().length, 4);
  assert.throws(() => a.load(stale.id + '@1'), /归档/);
  assert.equal(a.load(stale.id + '@1', true).card.name, '文档编辑');
  assert.equal(run(['role', 'restore', stale.id]).archived, false);
  assert.equal(a.load(stale.id).card.name, '新名称');
  assert.deepEqual(
    a.history(stale.id).map((r) => r.revision),
    [1, 2, 3, 4],
  );
  assert.throws(() => a.save('builtin/editor', templates.editor, 'bad'));
  assert.throws(() => a.save('personal/../editor', templates.editor, 'bad'));
});
test('R04 · explicitly save an imported card, reject unknown tools and executable fields', (t) => {
  const { run, home } = fixture(t);
  const raw = JSON.stringify({ ...templates.editor, autoApprove: true, script: 'do not run' });
  assert.equal(run(['role', 'import', '-'], raw).trusted, false);
  assert.match(run(['role', 'import', '-', '--as', 'personal/abc', '--save'], raw, 2), /拒绝保存/);
  assert.equal(existsSync(home), false);
  assert.equal(
    run(['role', 'import', '-', '--as', 'personal/abc', '--save'], JSON.stringify(templates.editor))
      .revision,
    1,
  );
  assert.deepEqual(run(['role', 'export', 'personal/abc']), templates.editor);
  assert.equal(
    run(['role', 'create', 'personal/story', '--brief', '只从测试结论写更新说明', '--save']).card.policy
      .tools[0],
    'read',
  );
  assert.match(
    run(['role', 'edit', 'personal/abc', '--lock-model', 'auto', '--host', 'codex', '--save'], '', 2),
    /需要明确/,
  );
  assert.match(run(['role', 'edit', 'editor', '--save'], '', 2), /只读/);
});
test('offline CLI, no background creation, no fake approvals', (t) => {
  const { run, home } = fixture(t);
  const plans = run(['demo']);
  assert.equal(plans.length, 2);
  assert.ok(plans.every((p) => p.canExecute === false));
  const flag = run(['recommend', '写文档', '--missing', '迁移证据']);
  assert.equal(flag.summary.blocked, 1);
  assert.equal(run(['capabilities', '--host', 'dsh', '--entry', 'fork']).control, 'stream');
  assert.match(run(['plan', '-'], '{"goal":"test","tasks":[],"approved":true}', 2), /approved/);
  assert.match(
    run(
      ['plan', '-', '--control', 'advice'],
      JSON.stringify({ goal: '任务', tasks: [], policy: { control: 'request' } }),
      2,
    ),
    /已有核验/,
  );
  assert.equal(existsSync(home), false);
});
test('card import reviews field differences and updates only the indicated version', (t) => {
  const { run } = fixture(t);
  const base = ['role', 'import', '-', '--as', 'personal/news'];
  run([...base, '--save'], JSON.stringify(templates.editor));
  const next = JSON.stringify({ ...templates.editor, name: '公告核对' });
  const review = run(['role', 'import', '-', '--as', 'personal/news@1'], next);
  assert.deepEqual(review.changes, ['name']);
  assert.match(run([...base, '--save'], next, 2), /已存在/);
  assert.equal(run(['role', 'import', '-', '--as', 'personal/news@1', '--save'], next).revision, 2);
  assert.match(run(['role', 'import', '-', '--as', 'personal/news@1', '--save'], next, 2), /版本已改变/);
});
