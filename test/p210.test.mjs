import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { existsSync, linkSync, mkdirSync, readFileSync, writeFileSync, symlinkSync } from 'node:fs';
import { fixture, authorize, accept, session } from './review-helpers.mjs';
import { projectFlow } from '../review/project-flow.mjs';
import { outputAction } from '../review/outputs.mjs';
import { Engine } from '../review/engine.mjs';
function init(t, options) {
  const f = fixture(t, options),
    { e, id, project } = f;
  const original = accept(e, id, authorize(e, id)[0]);
  const outputs = (op, x = {}) => outputAction(e, { host: 'codex', op, ...x });
  const head = () => {
    const v = outputs('list', { plan: id }).items[0];
    return { id: v.id, ref: v.ref, plan: id };
  };
  const pin = head(),
    file = join(project, 'draft.md');
  const act = (op, x = {}, sid = session) => projectFlow(e, sid, { host: 'codex', op, ...x });
  const preview = (path = 'draft.md', src = pin) => act('compare', { path, pin: src, readAck: true });
  const apply = (key, x = {}) => act('apply', { key, writeAck: true, ...x });
  const inspect = (id) => act('inspect', { id, readAck: true });
  const undo = (key) => act('rollback', { key, rollbackAck: true });
  return { ...f, original, outputs, head, pin, file, act, preview, apply, inspect, undo };
}
test('逐项写入，必须单独确认。备份先于写入，逐字复读并还原 BOM 和换行', async (t) => {
  const { original, e, id, file, act, preview, apply, inspect, undo } = init(t);
  const before = '\ufeff第一行\r\n第二行\r\n';
  writeFileSync(file, before);
  const v = await preview();
  assert.equal(v.before, before);
  assert.equal(v.after, original.result.text);
  await assert.rejects(act('apply', { key: v.key }), { code: 'CONSENT' });
  await assert.rejects(act('apply', { key: v.key, writeAck: true }, 'other'), { code: 'STALE' });
  assert.equal(readFileSync(file, 'utf8'), before);
  const result = await apply(v.key);
  assert.equal(result.verified, true);
  assert.equal(readFileSync(file, 'utf8'), original.result.text);
  await assert.rejects(apply(v.key));
  const backup = await inspect(result.id);
  assert(backup.exact && backup.key);
  assert.equal(backup.after, before);
  await assert.rejects(act('rollback', { key: backup.key }), { code: 'CONSENT' });
  const restored = await undo(backup.key);
  assert.equal(restored.status, 'rolled');
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.equal((await inspect(result.id)).key, null);
  assert.equal(e.view(id).approvals.length, 1);
  assert.equal(e.host.count(), 1);
});
test('新增文件可撤销，写入后外部编辑不可覆盖或回滚，票据不得复用', async (t) => {
  const { file, preview, apply, inspect, undo, act } = init(t);
  const a = await preview();
  assert.equal(a.before, null);
  writeFileSync(file, '外部新建');
  await assert.rejects(apply(a.key), { code: 'STALE' });
  assert.equal(readFileSync(file, 'utf8'), '外部新建');
  const b = await preview();
  writeFileSync(file, '外部修改');
  await assert.rejects(apply(b.key), { code: 'STALE' });
  assert.equal((await act('history')).items.length, 0);
  const x = await apply((await preview()).key);
  const y = await inspect(x.id);
  writeFileSync(file, '继续编辑');
  await assert.rejects(undo(y.key), { code: 'STALE' });
  assert.equal(readFileSync(file, 'utf8'), '继续编辑');
  assert.equal((await inspect(x.id)).key, null);
  const z = await apply((await preview('new.txt')).key);
  await undo((await inspect(z.id)).key);
  assert(!existsSync(join(file, '..', 'new.txt')));
});
test('交接只生成独立待审任务，接收指定正文，不复用旧许可', async (t) => {
  const { e, id, pin, original, act } = init(t);
  const user = await act('members');
  assert(user.items.some((x) => x.id === 'editor'));
  const data = {
    pin,
    actor: 'editor',
    excerpt: original.result.text,
    instruction: '请核对交付成果并给出修改意见。',
    line: 10000,
  };
  await assert.rejects(act('route', { ...data, excerpt: '其他来源' }));
  const v = await act('route', data);
  assert.equal(v.name, '文档编辑');
  await assert.rejects(act('handoff', { key: v.key }), { code: 'CONSENT' });
  const next = await act('handoff', { key: v.key, handoffAck: true });
  assert.notEqual(next.id, id);
  const p = e.view(next.id);
  assert.equal(p.approvals.length + p.runs.length, 0);
  assert.equal(p.automation, null);
  assert.equal(p.rows[0].manual.result.text, original.result.text);
  assert.deepEqual(p.rows[1].contract.deps, ['T0']);
  assert.equal(p.rows[1].contract.budget.startLimit, 1);
  assert.equal(e.view(id).runs.length, 1);
  assert.equal(e.host.count(), 1);
  await assert.rejects(act('handoff', { key: v.key, handoffAck: true }));
  const permit = authorize(e, next.id, ['T1'])[0];
  const run = accept(e, next.id, permit);
  assert.equal(run.inputs.length, 1);
  assert.equal(run.inputs[0].hash, p.rows[0].manual.hash);
});

test('限制路径、硬链接、联接、超限或非文本内容、非法 JSON。单独确认敏感副本', async (t) => {
  const { file, project, root, preview, apply, inspect, undo, act, pin } = init(t);
  for (const path of [
    '../a.txt',
    'D:/notes.txt',
    'x\\a.txt',
    'hidden/.env.txt',
    '.git/x.md',
    'nul.txt',
    'auth.json',
    'token.md',
    'x:ads.md',
    'node_modules/foo.txt',
    'no.txt/../a.txt',
    'bad.json',
    'out.bin',
  ])
    await assert.rejects(preview(path), { code: 'FILES' });
  await assert.rejects(act('compare', { pin, path: 'a.txt' }), { code: 'CONSENT' });
  writeFileSync(file, 'sample@example.org');
  const a = await preview();
  assert(a.risk.length);
  await assert.rejects(apply(a.key), { code: 'CONSENT' });
  const r = await apply((await preview()).key, { riskAck: true });
  const b = await inspect(r.id);
  await assert.rejects(undo(b.key), { code: 'CONSENT' });
  writeFileSync(file, Buffer.from([0xff, 0]));
  await assert.rejects(preview(), { code: 'FILES' });
  writeFileSync(file, 'x'.repeat(131073));
  await assert.rejects(preview(), { code: 'FILES' });
  writeFileSync(file, 'original');
  linkSync(file, join(project, 'other.txt'));
  await assert.rejects(preview(), { code: 'FILES' });
  mkdirSync(join(root, 'outside'));
  symlinkSync(join(root, 'outside'), join(project, 'alias'), 'junction');
  await assert.rejects(preview('alias/test.md'), { code: 'FILES' });
});
test('加密快照恢复原件下的多次修订和写入前备份，不签发许可，不回写项目', async (t) => {
  const { e, id, project, home, file, preview, apply, act, outputs, head, pin } = init(t);
  const pass = '仅在测试数据中使用-1234';
  writeFileSync(file, '写入前的本地原稿');
  outputs('save', { ...pin, ack: true, text: '修订记录二' });
  outputs('deliver', { ...head(), ack: true });
  const applied = await apply((await preview('draft.md', head())).key);
  outputs('save', { ...head(), ack: true, text: '最后的草稿三' });
  await assert.rejects(act('backup', { pass }), { code: 'CONSENT' });
  const saved = await act('backup', { pass, backupAck: true });
  const { archive } = saved;
  assert.equal(saved.revisions, 2);
  assert.equal(saved.files, 1);
  for (const secret of [pass, '最后的草稿三', '写入前的本地原稿', project])
    assert(!JSON.stringify(archive).includes(secret));
  await assert.rejects(act('previewRestore', { archive, pass: pass + 'bad' }));
  await assert.rejects(
    act('previewRestore', {
      archive: { ...archive, payload: archive.payload.slice(0, -4) + 'AAAA' },
      pass,
    }),
  );
  await assert.rejects(act('previewRestore', { archive, pass, host: 'dsh' }));
  const other = fixture(t);
  await assert.rejects(
    projectFlow(other.e, session, { op: 'previewRestore', archive, pass, host: 'codex' }),
  );
  outputs('clear', { ...head(), ack: true });
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(join(e.dir, 'outputs-v1-codex.sqlite'));
  db.exec('DELETE FROM changes');
  db.close();
  const check = await act('previewRestore', { archive, pass });
  assert.equal(check.addFiles, 1);
  assert.equal(check.addVersions, 2);
  await assert.rejects(act('restore', { key: check.key }), { code: 'CONSENT' });
  assert.equal(head().ref, pin.ref);
  await act('restore', { key: check.key, restoreAck: true });
  assert.equal(outputs('read', head()).text, '最后的草稿三');
  assert.equal(readFileSync(file, 'utf8'), '修订记录二');
  assert.equal(e.view(id).approvals.length, 1);
  const reopened = new Engine({ project, home });
  try {
    const flow = (op, x) => projectFlow(reopened, session, { op, host: 'codex', ...x });
    const rev = await flow('inspect', { id: applied.id, readAck: true });
    assert.equal(rev.after, '写入前的本地原稿');
    await flow('rollback', { key: rev.key, rollbackAck: true });
    assert.equal(readFileSync(file, 'utf8'), '写入前的本地原稿');
    await assert.rejects(flow('previewRestore', { archive, pass }), { code: 'CONFLICT' });
  } finally {
    reopened.close();
  }
});
test('移除写入备份需要确认，不影响现有项目文件，旧回滚凭证立即失效', async (t) => {
  const { file, preview, apply, inspect, undo, act } = init(t);
  writeFileSync(file, '单独的本机备份');
  const r = await apply((await preview()).key);
  const after = readFileSync(file, 'utf8'),
    v = await inspect(r.id);
  await assert.rejects(act('forget', { id: r.id }), { code: 'CONSENT' });
  await act('forget', { id: r.id, forgetAck: true });
  await assert.rejects(undo(v.key));
  assert.equal((await act('history')).items.length, 0);
  assert.equal(readFileSync(file, 'utf8'), after);
});
test('备份恢复拒绝预览后变化和同版分叉，写入预览不能跨会话、宿主或超过时限', async (t) => {
  let now = Date.now();
  const { preview, apply, act, outputs, head, pin, file } = init(t, { now: () => now });
  const a = await preview();
  now += 300001;
  await assert.rejects(apply(a.key), { code: 'STALE' });
  assert(!existsSync(file));
  const b = await preview();
  await assert.rejects(act('apply', { key: b.key, host: 'dsh', writeAck: true }), { code: 'STALE' });
  const pass = 'this-is-fake-archive';
  outputs('save', { ...pin, ack: true, text: 'original branch' });
  const { archive } = await act('backup', { pass, backupAck: true });
  outputs('clear', { ...head(), ack: true });
  const { key } = await act('previewRestore', { archive, pass });
  outputs('save', { ...pin, ack: true, text: 'another branch' });
  await assert.rejects(act('restore', { key, restoreAck: true }));
  await assert.rejects(act('previewRestore', { archive, pass }), { code: 'CONFLICT' });
  assert.equal(outputs('read', head()).text, 'another branch');
});
