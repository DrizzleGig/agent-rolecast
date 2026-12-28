import { randomUUID, createHash } from 'node:crypto';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { shape, choose, str } from '../dist/planner/schema.js';
import { digest, ensure, validateFacts } from './contract.mjs';
import { connect, transact } from './storage.mjs';
import { risks } from '../panel/output-text.mjs';

// Keep user revisions separate from the receipt and its accepted hash. The host never reads this database.
const schema = `CREATE TABLE IF NOT EXISTS change_sets(id TEXT PRIMARY KEY,body TEXT NOT NULL,seal TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS changes(id TEXT PRIMARY KEY,body TEXT NOT NULL,seal TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS editions(
 source TEXT NOT NULL, seq INTEGER NOT NULL, body TEXT NOT NULL, seal TEXT NOT NULL,
 PRIMARY KEY(source,seq)
) STRICT;`;
const stale = '成果状态已变化，请刷新后重新核对。';
function store(e, host, write, fn) {
  const file = join(e.dir, 'outputs-v1-' + host + '.sqlite');
  if (!write && !existsSync(file)) return fn(null);
  const db = connect(file, digest([e.who.scope, host, 'outputs-v1']), schema);
  try {
    db.exec('PRAGMA secure_delete=ON');
    return transact(db, () => fn(db), write);
  } finally {
    db.close();
  }
}
function parseSaved(saved) {
  try {
    return JSON.parse(saved.body);
  } catch {
    ensure(false, 'STORAGE', '无法读取本地成果记录。');
  }
}
const mask = (s) => (risks(s).length ? '已隐藏敏感标题' : s);
function* sources(e, host, plan) {
  const documents = new Map();
  for (const manual of [false, true]) {
    const table = manual ? 'handoffs' : 'attempts';
    const rows = e.all(
      `SELECT id,plan,task,stamp FROM ${table} WHERE ${manual ? '1' : "state IN ('accepted','completed','failed')"}${plan ? ' AND plan=?' : ''} ORDER BY rowid DESC`,
      ...(plan ? [plan] : []),
    );
    for (const item of rows) {
      let r;
      if (manual) {
        const saved = e.one('SELECT body,seal FROM handoffs WHERE id=?', item.id);
        r = parseSaved(saved);
        ensure(
          digest(r) === saved.seal && ['id', 'plan', 'task', 'stamp'].every((k) => item[k] === r[k]),
          'STORAGE',
          '人工成果校验失败。',
        );
      } else r = e.run(item.id);
      if (!manual && r.state === 'failed' && !r.returnedAt) continue;
      const key = r.plan + '/' + r.revision;
      if (!documents.has(key)) documents.set(key, e.doc(r.plan, r.revision));
      const d = documents.get(key);
      if (d.host.host !== host || (e.runtime && e.profile.binding !== d.host.binding)) continue;
      const row = e.item(d, r.task);
      const status = manual ? 'accepted' : r.state === 'failed' ? 'returned' : r.state;
      const hash = manual ? r.hash : r.resultHash;
      ensure(
        row.stamp === r.stamp &&
          validateFacts(r.result) === hash &&
          (manual || status !== 'accepted' || r.accepted === hash),
        'STORAGE',
        '交付摘要或原始分工已变化。',
      );
      const common = {
        plan: r.plan,
        revision: r.revision,
        task: r.task,
        order: d.rows.indexOf(row),
        title: mask(row.contract.title || d.goal),
        actor: manual ? '人工交付' : mask(row.contract.persona.card.name),
        status,
        at: r.acceptedAt ?? r.returnedAt ?? r.at ?? r.created,
      };
      const parts = [{ path: '', content: r.result.text }, ...(r.artifacts ?? [])];
      for (const [index, part] of parts.entries()) {
        if (index)
          ensure(
            typeof part.path === 'string' &&
              typeof part.content === 'string' &&
              createHash('sha256').update(part.content).digest('hex') === part.sha256,
            'STORAGE',
            '暂存文件内容校验失败。',
          );
        const id = digest([e.who.scope, host, manual, r.id, index, part.path, part.content]);
        yield {
          meta: {
            ...common,
            id,
            file: mask(part.path),
            type: index ? 'file' : 'text',
            group: digest([r.plan, r.task, part.path]),
          },
          text: part.content,
          goal: d.goal,
          verify() {
            if (!manual) e.verifyResult(r, hash);
          },
        };
      }
    }
  }
}
function versions(db, source) {
  const { id, at, status } = source.meta;
  const list = [{ source: id, seq: 1, status, text: source.text, at }];
  if (db)
    for (const saved of db.prepare('SELECT * FROM editions WHERE source=? ORDER BY seq').all(id)) {
      const v = parseSaved(saved);
      ensure(
        v.seq === list.length + 1 && v.seq === saved.seq && v.source === id && digest(v) === saved.seal,
        'STORAGE',
        '本机修订记录校验失败。',
      );
      list.push(v);
    }
  return list.map((v) => ({ ...v, ref: digest(v), risk: risks(v.text) }));
}
function describe(v) {
  return { seq: v.seq, status: v.status, ref: v.ref, risk: v.risk, at: v.at, size: v.text.length };
}
function pinned(list, ref) {
  const v = list.find((v) => v.ref === ref);
  ensure(v, 'STALE', stale);
  return v;
}
function scan(e, db, s) {
  const query = s.query ?? '';
  ensure(typeof query === 'string' && query.length <= 120, 'INPUT', '检索词过长。');
  const needle = query.trim().normalize('NFKC').toLowerCase();
  const items = [];
  for (const src of sources(e, s.host, s.plan)) {
    const list = versions(db, src),
      m = src.meta;
    const match = (t) => t.normalize('NFKC').toLowerCase().includes(needle);
    const found =
      !needle || [m.actor, m.title, m.file, m.task, src.goal].some(match)
        ? list.at(-1)
        : list
            .slice()
            .reverse()
            .find((v) => match(v.text));
    if (!found) continue;
    items.push({ ...m, ...describe(found), count: list.length });
  }
  items.sort((a, b) => b.at - a.at || a.order - b.order);
  const offset = s.offset ?? 0;
  ensure(Number.isSafeInteger(offset) && offset >= 0, 'INPUT', '页码无效。');
  return { items: items.slice(offset, offset + 60), total: items.length };
}
function select(e, db, s) {
  ensure(
    Array.isArray(s.picks) && s.picks.length >= 1 && s.picks.length <= 24,
    'INPUT',
    '请选 1 至 24 项成果。',
  );
  const ids = new Set();
  for (const p of s.picks) {
    shape(p, ['id', 'ref'], '成果');
    ids.add(str(p.id, '成果编号', 64));
  }
  ensure(ids.size === s.picks.length, 'INPUT', '同一成果只能选择一个版本。');
  const selected = new Map();
  for (const src of sources(e, s.host, s.plan)) {
    if (!ids.has(src.meta.id)) continue;
    const v = pinned(versions(db, src), s.picks.find((p) => p.id === src.meta.id).ref);
    ensure(
      ['accepted', 'delivered'].includes(v.status),
      'CONSENT',
      '仅可汇总已验收原件或已确认重新交付的版本。',
    );
    ensure(!v.risk.length || s.riskAck === true, 'CONSENT', '汇总含敏感信息，请另行确认。');
    src.verify();
    const { actor, task, title, file, plan } = src.meta;
    selected.set(src.meta.id, {
      actor,
      task,
      title,
      file,
      plan,
      version: v.seq,
      status: v.status,
      text: v.text,
    });
  }
  ensure(selected.size === ids.size, 'STALE', stale);
  const items = s.picks.map((p) => selected.get(p.id));
  ensure(new Set(items.map((x) => x.plan)).size === 1, 'SCOPE', '每次只能汇总同一个任务中的成果。');
  ensure(
    items.reduce((sum, x) => sum + Buffer.byteLength(x.text), 0) <= 1024 * 1024,
    'INPUT',
    '本次内容超过 1 MiB，请减少选择。',
  );
  return { items: items.map(({ plan, ...x }) => x) };
}
function apply(e, db, s) {
  if (s.op === 'list') return scan(e, db, s);
  if (s.op === 'collect') return select(e, db, s);
  let src;
  for (const item of sources(e, s.host, s.plan)) {
    if (item.meta.id === s.id) {
      src = item;
      break;
    }
  }
  ensure(src, 'MISSING', '当前项目和宿主下没有此成果。');
  const list = versions(db, src),
    head = list.at(-1),
    v = pinned(list, s.ref);
  const visible = !v.risk.length || s.riskAck === true;
  if (s.op === 'read')
    return { ...src.meta, ...describe(v), text: visible ? v.text : null, versions: list.map(describe) };
  ensure(
    s.ack === true && src.meta.status === 'accepted',
    'CONSENT',
    '仅可处理已验收原件的本地修订，请单独确认。',
  );
  ensure(v === head, 'STALE', stale);
  src.verify();
  if (s.op === 'clear') {
    ensure(v.seq > 1, 'INPUT', '不能删除验收原件。');
    db.prepare('DELETE FROM editions WHERE source=?').run(s.id);
    return describe(list[0]);
  }
  let edit;
  if (s.op === 'save') {
    ensure(
      typeof s.text === 'string' &&
        s.text.trim() &&
        s.text !== head.text &&
        Buffer.byteLength(s.text) <= 131072 &&
        !s.text.includes('\u0000'),
      'INPUT',
      '请修改内容后再保存，修订上限为 128 KiB。',
    );
    ensure(
      visible && (!risks(s.text).length || s.riskAck === true),
      'CONSENT',
      '涉及敏感内容，请另行确认。',
    );
    edit = {
      seq: head.seq + 1,
      id: randomUUID(),
      source: s.id,
      status: 'draft',
      at: e.now(),
      text: s.text,
    };
  } else {
    ensure(head.status === 'draft' && visible, 'CONSENT', '请核对最新修订和敏感提示后再交付。');
    edit = {
      seq: head.seq,
      id: head.id,
      source: s.id,
      status: 'delivered',
      at: e.now(),
      text: head.text,
    };
  }
  db.prepare('INSERT OR REPLACE INTO editions (source,seq,body,seal) VALUES(?,?,?,?)').run(
    s.id,
    edit.seq,
    JSON.stringify(edit),
    digest(edit),
  );
  return describe({ ...edit, ref: digest(edit), risk: risks(edit.text) });
}
export function outputAction(e, raw) {
  const s = shape(
    raw,
    ['op', 'host', 'plan', 'query', 'offset', 'id', 'ref', 'text', 'ack', 'riskAck', 'picks'],
    '成果操作',
  );
  choose(s.op, ['list', 'read', 'collect', 'save', 'deliver', 'clear'], '操作');
  choose(s.host, ['codex', 'dsh'], '宿主');
  if (s.plan !== undefined) str(s.plan, '任务编号', 64);
  const write = ['save', 'deliver', 'clear'].includes(s.op);
  ensure(
    e.dir && !e.closing && (!e.runtime || e.runtime.host === s.host),
    'SCOPE',
    '请在当前项目和宿主下查看成果。',
  );
  if (write) ensure(s.ack === true, 'CONSENT', '请确认本次本机操作。');
  return e.tx(() => store(e, s.host, write, (db) => apply(e, db, s)), write);
}

export { store as outputStore, sources, versions, select as selectOutputs };
