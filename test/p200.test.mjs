import { createHash } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { Engine } from '../review/engine.mjs';
import { fixture, authorize, accept, save } from './review-helpers.mjs';
import { outputAction } from '../review/outputs.mjs';
import { changes, risks, combine, downloadSpec } from '../panel/output-text.mjs';

const pin = ({ id, ref }) => ({ id, ref });
function init(t) {
  const f = fixture(t),
    { e, id } = f;
  const api = (op, s = {}) => outputAction(e, { op, host: 'codex', ...s });
  const list = (s = {}) => api('list', s).items;
  const act = (op, v, s = {}) => api(op, { ...pin(v), ...s });
  const first = () => accept(e, id, authorize(e, id, ['T1'])[0]);
  return { ...f, api, list, act, first };
}
test('成果目录不返回正文，任务归属与宿主隔离，预览不创建副本', (t) => {
  const { e, id, list, first, act, api } = init(t);
  const run = first(),
    [v] = list({ plan: id });
  assert(v);
  assert(!JSON.stringify(list()).includes(run.result.text));
  assert.equal(act('read', v).text, run.result.text);
  assert.equal(list({ query: run.result.text.slice(2, 8) }).length, 1);
  assert.deepEqual(list({ host: 'dsh' }), []);
  assert.throws(() => act('read', v, { host: 'dsh' }), { code: 'MISSING' });
  assert.throws(() => act('read', v, { plan: 'unrelated' }), { code: 'MISSING' });
  assert.equal(existsSync(join(e.dir, 'outputs-v1-codex.sqlite')), false);
  assert.throws(() => api('read', { ...pin(v), path: 'private' }));
  const b = fixture(t);
  assert.throws(() => outputAction(b.e, { op: 'read', host: 'codex', ...pin(v) }), { code: 'MISSING' });
});
test('本机修订保留原件并逐次确认，重开可读，并发旧预览失效', (t) => {
  const { e, id, list, first, act, api, home, project } = init(t);
  const run = first(),
    [v] = list(),
    before = e.view(id);
  const text = '本机第二稿\n逐字导出。';
  assert.throws(() => act('save', v, { text }), { code: 'CONSENT' });
  const draft = act('save', v, { text, ack: true });
  const d = { id: v.id, ...draft };
  assert.equal(list()[0].status, 'draft');
  assert.throws(() => act('save', v, { text, ack: true }), { code: 'STALE' });
  assert.throws(() => act('deliver', d), { code: 'CONSENT' });
  assert.throws(() => api('collect', { picks: [pin(d)] }), { code: 'CONSENT' });
  const final = act('deliver', d, { ack: true });
  assert.equal(final.seq, 2);
  assert.equal(final.status, 'delivered');
  assert.throws(() => act('deliver', d, { ack: true }), { code: 'STALE' });
  assert.equal(act('read', v).text, run.result.text);
  assert.equal(list({ query: '本机第二稿' })[0].ref, final.ref);
  const reopened = new Engine({ project, home });
  try {
    assert.equal(
      outputAction(reopened, { host: 'codex', op: 'read', id: v.id, ref: final.ref }).text,
      text,
    );
  } finally {
    reopened.close();
  }
  const after = e.view(id);
  for (const k of ['approvals', 'runs', 'journal', 'tick', 'automation'])
    assert.deepEqual(after[k], before[k]);
  assert.equal(after.runs[0].accepted, run.resultHash);
  assert.throws(() => act('clear', list()[0]), { code: 'CONSENT' });
  act('clear', list()[0], { ack: true });
  assert.deepEqual(list(), [v]);
  assert.equal(e.host.count(), 1);
});
test('多人汇总严格限于选定版本和顺序，拒绝跨任务与重复条目', (t) => {
  const { e, id, api, list } = init(t);
  const permits = authorize(e, id, ['T1', 'T2', 'T3', 'T4']);
  for (const p of permits) accept(e, id, p);
  const rows = list({ plan: id });
  const selected = ['T4', 'T1', 'T3'].map((key) => rows.find((r) => r.task === key));
  const picks = selected.map(pin);
  const data = api('collect', { picks }).items;
  assert.deepEqual(
    data.map((x) => x.task),
    ['T4', 'T1', 'T3'],
  );
  assert.equal(new Set(data.map((x) => x.actor)).size, 3);
  assert(!combine(data).includes('T2 ·'));
  assert.throws(() => api('collect', { picks: [picks[0], picks[0]] }));
  const other = e.create({ host: 'codex', draft: e.view(id).source.draft });
  accept(e, other, authorize(e, other, ['T1'])[0]);
  assert.throws(() => api('collect', { picks: [picks[0], pin(list({ plan: other })[0])] }), {
    code: 'SCOPE',
  });
  assert.deepEqual(JSON.parse(downloadSpec(data, 'json').content).items, data);
});
test('待验收与驳回只供核对，不能作为正式交付导出或修订', (t) => {
  const { e, id, api, list, act } = init(t);
  const run = e.start(id, 1, authorize(e, id, ['T1'])[0]);
  const pending = list()[0];
  assert.equal(pending.status, 'completed');
  assert.equal(act('read', pending).text, run.result.text);
  assert.throws(() => act('save', pending, { ack: true, text: '覆盖' }), { code: 'CONSENT' });
  assert.throws(() => api('collect', { picks: [pin(pending)] }), { code: 'CONSENT' });
  e.accept(id, 1, run.id, run.resultHash, { reason: 'other', severe: false });
  const returned = list()[0];
  assert.equal(returned.status, 'returned');
  assert.throws(() => act('read', pending), { code: 'STALE' });
  assert.throws(() => api('collect', { picks: [pin(returned)] }), { code: 'CONSENT' });
});
test('人工交付与敏感修订必须分别显式确认，清除后原验收有效', (t) => {
  const { e, id, api, list, act } = init(t);
  save(e, id, (s) => (s.draft.tasks[0].method = 'continue'));
  const v = e.view(id),
    body = { type: 'accepted-facts', text: '用户联络 sample@example.org' };
  e.acceptManual(id, 2, 'T1', v.rows[0].stamp, body, true);
  const [n] = list();
  assert.equal(n.actor, '人工交付');
  assert.equal(act('read', n).text, null);
  assert.equal(act('read', n, { riskAck: true }).text, body.text);
  assert.throws(() => api('collect', { picks: [pin(n)] }), { code: 'CONSENT' });
  const edit = { text: '新邮箱 test@example.net', ack: true };
  assert.throws(() => act('save', n, edit), { code: 'CONSENT' });
  act('save', n, { ...edit, riskAck: true });
  assert.equal(act('read', list()[0]).text, null);
  assert.throws(() => act('deliver', list()[0], { ack: true }), { code: 'CONSENT' });
  act('clear', list()[0], { ack: true });
  assert.equal(e.view(id).rows[0].manual.result.text, body.text);
});
test('本机修订内容发生损坏后拒绝继续显示或交付', (t) => {
  const { e, act, list, first } = init(t);
  first();
  act('save', list()[0], { ack: true, text: '第二稿' });
  const db = new DatabaseSync(join(e.dir, 'outputs-v1-codex.sqlite'));
  db.exec("UPDATE editions SET body='{}'");
  db.close();
  assert.throws(() => list(), { code: 'STORAGE' });
});
test('模拟暂存文件与正文隔离，导出精确保留换行并检查暂存内容校验和', (t) => {
  const { e, list, act, api, first } = init(t);
  const run = first(),
    read = e.run.bind(e);
  const content = '\n示例文件 <b>不可执行</b>\r\n\n';
  const staged = {
    path: 'notes/preview.md',
    content,
    sha256: createHash('sha256').update(content).digest('hex'),
  };
  e.run = (key) => ({ ...read(key), artifacts: [staged] });
  const [v] = list({ query: 'preview.md' });
  assert.equal(v.type, 'file');
  assert.equal(list().length, 2);
  assert.equal(act('read', v).text, content);
  const items = api('collect', { picks: [pin(v)] }).items;
  const exported = downloadSpec(items, 'txt');
  assert.equal(exported.content, content);
  assert.equal(exported.filename, 'Rolecast-T1-v1-preview.md.txt');
  assert(!JSON.stringify(items).includes(run.result.text));
  const next = act('save', v, { text: '本地修改', ack: true });
  act('deliver', { ...v, ...next }, { ack: true });
  assert.equal(staged.content, content);
  assert.equal(act('read', v).text, content);
  staged.content = 'changed';
  assert.throws(() => list(), { code: 'STORAGE' });
});
test('逐行对比还原两侧文本，特殊字符和大文件保持为数据', () => {
  for (const [a, b] of [
    ['A\nB\nC', 'A\nX\nB\nD'],
    ['', '末尾\n'],
    ['一行\r\n两行', '一行\n两行'],
    ['a\n'.repeat(1000), 'b\n'.repeat(900)],
  ]) {
    const d = changes(a, b);
    assert.equal(
      d
        .filter((x) => x[0] !== 'added')
        .map((x) => x[1])
        .join('\n'),
      a,
    );
    assert.equal(
      d
        .filter((x) => x[0] !== 'removed')
        .map((x) => x[1])
        .join('\n'),
      b,
    );
  }
  const item = {
    file: '../../abc.html',
    task: 'T1',
    actor: '<img src=x>',
    text: '<script>danger</script>',
    version: 1,
  };
  const txt = downloadSpec([item], 'txt');
  assert.equal(txt.content, item.text);
  assert.match(txt.filename, /\.txt$/);
  assert(!txt.filename.includes('/'));
  assert(!downloadSpec([item], 'md').content.includes('<img'));
  assert(risks('a'.repeat(445) + ' unit@example.org').length);
});
