import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { array, choose, integer, shape, str } from '../dist/planner/schema.js';
import { connect, identity, transact } from './storage.mjs';
import { ensure, digest } from './contract.mjs';
import { studioItems } from './studio.mjs';
import { bases, hosts } from './workflow.mjs';

const schema = `CREATE TABLE IF NOT EXISTS notes (
 id TEXT PRIMARY KEY, version INTEGER NOT NULL, kind TEXT NOT NULL,
 title TEXT NOT NULL, body TEXT NOT NULL, actor TEXT NOT NULL, updated INTEGER NOT NULL
) STRICT;`;
const labels = { background: '项目背景', role: '常用身份', preference: '交付偏好', decision: '历史决策' };
const stale = '项目记忆已更新或删除，请重新选择后核对。';
function checkScope(e, host) {
  choose(host, hosts, '宿主');
  ensure(
    e.dir && !e.closing && (!e.runtime || e.runtime.host === host),
    'SCOPE',
    '只能访问当前项目和宿主的记忆。',
  );
  ensure(
    identity(e.who.logical, e.who.profile).scope === e.who.scope,
    'SCOPE',
    '项目目录已变化，请重新打开面板。',
  );
}
// A separate local store. Empty projects, ordinary planning and advisor ledgers
// need no database. Hold the write lock through draft creation for pinned notes.
function access(e, host, create, write, fn) {
  checkScope(e, host);
  const file = join(e.dir, 'memory-v1-' + host + '.sqlite');
  if (!create && !existsSync(file)) return fn(null);
  const db = connect(file, digest([e.who.scope, host, 'memory-v1']), schema);
  try {
    db.exec('PRAGMA secure_delete=ON');
    return transact(db, () => fn(db), write);
  } finally {
    db.close();
  }
}
function members(e) {
  return [
    ...studioItems(e.roles).map(({ id, name }) => ({ id, name, custom: true })),
    ...bases.map((b) => ({ id: b.id, name: b.card.name })),
  ];
}
export function listMemory(e, host) {
  return access(e, host, false, false, (db) => ({
    host,
    live: !!e.runtime,
    project: e.who.logical,
    members: members(e),
    items: db ? db.prepare('SELECT * FROM notes ORDER BY updated DESC, rowid DESC').all() : [],
  }));
}
function current(db, id, version) {
  const row = db?.prepare('SELECT * FROM notes WHERE id=?').get(str(id, '记忆编号', 40));
  ensure(row && row.version === integer(version, '记忆版本'), 'STALE', stale);
  return row;
}
export function changeMemory(e, raw, ack) {
  ensure(ack === true, 'CONSENT', '请确认本次本地记忆修改。');
  const { host, op, id, version, entry } = shape(
    raw,
    ['host', 'op', 'id', 'version', 'entry'],
    '记忆修改',
  );
  choose(op, ['add', 'edit', 'delete'], '操作');
  return access(e, host, op === 'add', true, (db) => {
    if (op !== 'add') current(db, id, version);
    else ensure(id === undefined && version === undefined, 'INPUT', '新建记忆无需指定编号。');
    if (op === 'delete') {
      ensure(entry === undefined, 'INPUT', '删除只需指定编号和版本。');
      db.prepare('DELETE FROM notes WHERE id=?').run(id);
      return { id, deleted: true };
    }
    const rec = shape(entry, ['kind', 'title', 'body', 'actor'], '记忆内容');
    const kind = choose(rec.kind, Object.keys(labels), '记忆类型');
    const title = str(rec.title, '标题', 36);
    ensure(!title.includes('\n'), 'INPUT', '标题应为单行。');
    const role = kind === 'role';
    ensure(
      role ? rec.body === undefined : rec.actor === undefined,
      'INPUT',
      '常用身份仅保存身份引用，其他记忆仅保存文字。',
    );
    const actor = role
      ? choose(
          rec.actor,
          members(e).map((m) => m.id),
          '常用身份',
        )
      : '';
    const body = role ? '' : str(rec.body, '记忆正文', 180);
    const row = {
      id: id ?? randomUUID(),
      version: (version ?? 0) + 1,
      kind,
      title,
      body,
      actor,
      updated: e.now(),
    };
    if (op === 'add') {
      ensure(
        db.prepare('SELECT count(*) n FROM notes').get().n < 60,
        'INPUT',
        '每个项目和宿主最多保存 60 条，请先整理。',
      );
      db.prepare(
        'INSERT INTO notes (id,version,kind,title,body,actor,updated) VALUES (?,?,?,?,?,?,?)',
      ).run(row.id, row.version, kind, title, body, actor, row.updated);
    } else
      db.prepare('UPDATE notes SET version=?,kind=?,title=?,body=?,actor=?,updated=? WHERE id=?').run(
        row.version,
        kind,
        title,
        body,
        actor,
        row.updated,
        id,
      );
    return row;
  });
}
export function withMemory(e, spec, saving, fn) {
  if (!Array.isArray(spec.steps) || !spec.steps.some((s) => s?.memory !== undefined)) return fn(null);
  return access(e, spec.host, false, saving, (db) => fn(db));
}
export function resolveMemory(db, raw, actor) {
  const seen = new Set();
  return array(raw, '本步记忆', (ref, i) => {
    const p = shape(ref, ['id', 'version', 'actor'], '记忆引用');
    ensure(
      i < 6 && actor && p.actor === actor && !seen.has(p.id),
      'INPUT',
      '每步最多选六条不同记忆，换人后请重新选择。',
    );
    const item = current(db, p.id, p.version);
    if (item.kind === 'role')
      ensure(item.actor === actor && !seen.has('role'), 'STALE', '常用身份已变化，请重新选择。');
    seen.add(item.id);
    if (item.kind === 'role') seen.add('role');
    return item;
  });
}
// Text is attached only to this worker. It never becomes part of the common
// goal, capability discovery, advisor quote, team template or user defaults.
export function materializeMemory(step, items) {
  const parts = [step.instruction],
    criteria = [step.acceptance];
  for (const n of items) {
    if (n.kind === 'role') continue;
    const text = '【' + labels[n.kind] + ' · ' + n.title + '】' + n.body;
    if (n.kind === 'preference') criteria.push(text);
    else parts.push(text);
  }
  const instruction = parts.join('\n'),
    acceptance = criteria.filter(Boolean).join('\n');
  ensure(
    instruction.length <= 800 && acceptance.length <= 400,
    'INPUT',
    '本步附加内容过长，请精简要求或减少记忆。',
  );
  return { instruction, acceptance };
}
