import { randomBytes, scryptSync, createCipheriv, createDecipheriv } from 'node:crypto';
import { shape } from '../dist/planner/schema.js';
import { ensure, digest } from './contract.mjs';
import { versions, sources } from './outputs.mjs';
import { hashText, validPath, validateContent } from './project-files.mjs';

const format = 'rolecast-output-backup-1';
const fail = '成果备份无效、口令错误或项目与宿主不匹配。';
const limit = 16 * 1024 * 1024;
const bound = (e, host) => digest([format, e.who.scope, host, e.profile?.binding ?? null]);
const passkey = (pass, salt) => {
  ensure(
    typeof pass === 'string' && pass.trim().length >= 10 && pass.length <= 256,
    'INPUT',
    '请使用 10 至 256 个字符的独立备份口令。',
  );
  return scryptSync(pass, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
};
function record(r) {
  let v;
  try {
    v = JSON.parse(r.body);
  } catch {}
  ensure(v && v.id === r.id && digest(v) === r.seal, 'STORAGE', '文件备份记录损坏。');
  return v;
}
export function journal(db) {
  return db ? db.prepare('SELECT * FROM changes ORDER BY rowid DESC').all().map(record) : [];
}
export function put(db, v) {
  db.prepare(
    'INSERT INTO changes VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body,seal=excluded.seal',
  ).run(v.id, JSON.stringify(v), digest(v));
}
export function batches(db) {
  return db ? db.prepare('SELECT * FROM change_sets ORDER BY rowid DESC').all().map(record) : [];
}
export function putBatch(db, v) {
  db.prepare(
    'INSERT INTO change_sets VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body,seal=excluded.seal',
  ).run(v.id, JSON.stringify(v), digest(v));
}
function inventory(e, host, db) {
  const all = [];
  for (const src of sources(e, host)) {
    const [original, ...later] = versions(db, src).map(({ ref, risk, ...v }) => v);
    all.push({
      id: src.meta.id,
      plan: src.meta.plan,
      task: src.meta.task,
      file: src.meta.file,
      actor: src.meta.actor,
      original,
      later,
    });
  }
  const ids = new Set(all.map((x) => x.id));
  const files = journal(db).filter((c) => ids.has(c.source));
  const sets = batches(db).filter((x) => x.items.every((m) => ids.has(m.source)));
  return { all, files, sets };
}
function counts(data) {
  return {
    originals: data.all.length,
    revisions: data.all.reduce((n, x) => n + x.later.length, 0),
    files: data.files.length + (data.sets ?? []).reduce((n, b) => n + b.items.length, 0),
  };
}
export function backup(e, host, db, pass) {
  const data = inventory(e, host, db),
    raw = Buffer.from(JSON.stringify(data));
  ensure(
    raw.length <= limit,
    'INPUT',
    '当前成果库超过 16 MiB，未生成部分备份。请关闭面板后备份完整账本目录。',
  );
  const salt = randomBytes(16),
    iv = randomBytes(12);
  const enc = createCipheriv('aes-256-gcm', passkey(pass, salt), iv);
  enc.setAAD(Buffer.from(bound(e, host)));
  const payload = Buffer.concat([salt, iv, enc.update(raw), enc.final(), enc.getAuthTag()]).toString(
    'base64',
  );
  return { archive: { format, payload }, ...counts(data) };
}
export function unpack(e, host, archive, pass) {
  const a = shape(archive, ['format', 'payload'], '成果备份');
  ensure(
    a.format === format && typeof a.payload === 'string' && a.payload.length < 22500000,
    'INPUT',
    fail,
  );
  const raw = Buffer.from(a.payload, 'base64');
  ensure(
    raw.length > 44 && raw.length <= limit + 44 && raw.toString('base64') === a.payload,
    'INPUT',
    fail,
  );
  const dec = createDecipheriv('aes-256-gcm', passkey(pass, raw.subarray(0, 16)), raw.subarray(16, 28));
  dec.setAAD(Buffer.from(bound(e, host)));
  dec.setAuthTag(raw.subarray(-16));
  try {
    return JSON.parse(Buffer.concat([dec.update(raw.subarray(28, -16)), dec.final()]).toString('utf8'));
  } catch {
    ensure(false, 'INPUT', fail);
  }
}
// Rebuild only missing local history. Neither an approval nor a trusted host receipt can come from a file.
export function merge(e, host, db, data, save = false) {
  ensure(Array.isArray(data?.all) && Array.isArray(data.files), 'INPUT', fail);
  const existing = inventory(e, host, db),
    rows = new Map(existing.all.map((x) => [x.id, x])),
    files = new Map(existing.files.map((x) => [x.id, x]));
  const incoming = new Set(),
    newRows = [],
    newFiles = [];
  for (const x of data.all) {
    const current = rows.get(x.id);
    ensure(
      !incoming.has(x.id) &&
        current &&
        current.plan === x.plan &&
        current.task === x.task &&
        current.original.text === x.original?.text &&
        Array.isArray(x.later),
      'SCOPE',
      '找不到匹配的验收原件或条目重复，请先核对原项目账本。',
    );
    incoming.add(x.id);
    for (const [i, v] of x.later.entries()) {
      shape(v, ['source', 'seq', 'id', 'status', 'text', 'at'], '成果版本');
      ensure(
        current.original.status === 'accepted' &&
          v.source === x.id &&
          v.seq === i + 2 &&
          typeof v.id === 'string' &&
          Number.isSafeInteger(v.at) &&
          ['draft', 'delivered'].includes(v.status),
        'INPUT',
        fail,
      );
      validateContent(v.text, '', true);
      ensure(v.text.trim(), 'INPUT', fail);
      if (i < current.later.length)
        ensure(digest(current.later[i]) === digest(v), 'CONFLICT', '修订历史已分叉，未覆盖任何版本。');
      else newRows.push(v);
    }
  }
  const seen = new Set();
  for (const c of data.files) {
    shape(
      c,
      ['id', 'source', 'path', 'seq', 'at', 'before', 'want', 'status', 'appliedToken', 'rolledAt'],
      '写入记录',
    );
    ensure(
      !seen.has(c.id) &&
        incoming.has(c.source) &&
        typeof c.id === 'string' &&
        Number.isSafeInteger(c.seq) &&
        Number.isSafeInteger(c.at) &&
        ['prepared', 'verified', 'rolled', 'failed'].includes(c.status) &&
        /^[0-9a-f]{64}$/.test(c.want),
      'INPUT',
      fail,
    );
    seen.add(c.id);
    validPath(c.path);
    shape(c.before, ['sha', 'text', 'mode', 'token'], '写入前副本');
    if (c.before.text !== null) {
      validateContent(c.before.text, c.path, true);
      ensure(
        Number.isInteger(c.before.mode) && c.before.mode >= 0 && c.before.mode <= 511,
        'INPUT',
        fail,
      );
    }
    ensure(c.before.sha === hashText(c.before.text), 'INPUT', fail);
    if (files.has(c.id))
      ensure(digest(files.get(c.id)) === digest(c), 'CONFLICT', '项目写入记录已变化，未覆盖现有记录。');
    else newFiles.push(c);
  }
  const fresh = [];
  const seenSets = new Set();
  for (const b of data.sets ?? []) {
    ensure(
      typeof b.id === 'string' &&
        !seenSets.has(b.id) &&
        Array.isArray(b.items) &&
        b.items.length > 0 &&
        b.items.length <= 12 &&
        Array.isArray(b.runs) &&
        Array.isArray(b.events),
      'INPUT',
      fail,
    );
    seenSets.add(b.id);
    const paths = new Set();
    for (const m of b.items) {
      const key = validPath(m.path).normalize('NFKC').toLowerCase();
      ensure(
        !paths.has(key) &&
          incoming.has(m.source) &&
          rows.get(m.source)?.plan === b.plan &&
          /^[0-9a-f]{64}$/.test(m.want),
        'INPUT',
        fail,
      );
      paths.add(key);
      if (m.before.text !== null) {
        validateContent(m.before.text, m.path, true);
        ensure(
          Number.isInteger(m.before.mode) && m.before.mode >= 0 && m.before.mode <= 511,
          'INPUT',
          fail,
        );
      }
      ensure(m.before.sha === hashText(m.before.text), 'INPUT', fail);
    }
    const patches = b.patches ?? [];
    ensure(Array.isArray(patches) && patches.length <= 20, 'INPUT', fail);
    const last = new Map();
    for (const [i, p] of [...patches, ...(b.pendingPatch ? [b.pendingPatch] : [])].entries()) {
      const journal = e.one(
        "SELECT detail FROM journal WHERE plan=? AND action='project-repair'",
        p.plan,
      );
      const info = journal && JSON.parse(journal.detail);
      const src = rows.get(p.source);
      ensure(
        info &&
          info.set === b.id &&
          info.file === p.file &&
          info.from === b.plan &&
          b.items[p.file] &&
          p.edition === i + 1 &&
          (info.base ?? 0) === i &&
          incoming.has(p.source) &&
          src?.plan === p.plan &&
          src.task === 'T1' &&
          /^[0-9a-f]{64}$/.test(p.expected) &&
          /^[0-9a-f]{64}$/.test(p.previous) &&
          (!last.has(p.file) || last.get(p.file) === p.previous) &&
          p.before?.sha === p.previous &&
          hashText(p.before.text) === p.previous,
        'INPUT',
        fail,
      );
      validateContent(p.before.text, b.items[p.file].path, true);
      if (i < patches.length) last.set(p.file, p.expected);
    }
    for (const [index, sha] of last) ensure(b.items[index].want === sha, 'INPUT', fail);
    for (const r of b.runs)
      ensure(
        Number.isSafeInteger(r.edition ?? 0) &&
          (r.edition ?? 0) >= 0 &&
          (r.edition ?? 0) <= patches.length,
        'INPUT',
        fail,
      );
    const prior = existing.sets.find((x) => x.id === b.id);
    if (prior) ensure(digest(prior) === digest(b), 'CONFLICT', '变更集历史有分叉。');
    else fresh.push(b);
  }
  if (save) {
    for (const b of fresh.reverse()) putBatch(db, b);
    for (const v of newRows)
      db.prepare('INSERT INTO editions VALUES (?,?,?,?)').run(
        v.source,
        v.seq,
        JSON.stringify(v),
        digest(v),
      );
    for (const c of newFiles.reverse()) put(db, c);
  }
  return {
    ...counts(data),
    addVersions: newRows.length,
    addFiles: newFiles.length + fresh.reduce((n, b) => n + b.items.length, 0),
    seal: digest(existing),
  };
}
