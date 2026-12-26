import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { builtin, builtinIds, parseJSON, parseRef, persona, refOf } from '../dist/planner/index.js';

// Project roles live in the user's library. Merely opening a checkout never imports or adopts its files.
export function library({ home, project } = {}) {
  const root = resolve(home || process.env.ROLECAST_HOME || join(homedir(), '.agent-rolecast'));
  const real = realpathSync(resolve(project || process.cwd()));
  if (!statSync(real).isDirectory()) throw Error('项目应为目录');
  const identity = createHash('sha256')
    .update(process.platform === 'win32' ? real.toLowerCase() : real)
    .digest('hex');
  const dirs = { personal: join(root, 'personal'), project: join(root, 'projects', identity) };
  function path(ref) {
    const { scope, name } = parseRef(ref);
    if (!Object.hasOwn(dirs, scope)) throw Error('请使用 personal/标识 或 project/标识，模板只读');
    return join(dirs[scope], name);
  }
  function revisions(id) {
    const folder = path(id);
    if (!existsSync(folder)) return [];
    return readdirSync(folder)
      .filter((f) => /^[1-9]\d{0,6}\.json$/.test(f))
      .map((f) => Number.parseInt(f, 10))
      .sort((a, b) => a - b);
  }
  function version(id, n) {
    if (!n) throw Error('角色不存在 ' + id);
    const data = parseJSON(readFileSync(join(path(id), n + '.json'), 'utf8'));
    if (
      data?.id !== id ||
      data?.revision !== n ||
      typeof data.archived !== 'boolean' ||
      typeof data.origin !== 'string'
    )
      throw Error('角色记录无效 ' + id);
    return {
      id,
      revision: n,
      card: persona(data.card),
      origin: data.origin,
      archived: data.archived,
      savedAt: data.savedAt,
      ...(data.studio ? { studio: data.studio } : {}),
    };
  }
  function load(raw, includeArchived = false) {
    const { scope, id, revision } = parseRef(raw);
    if (scope === 'builtin') return builtin(raw);
    const current = version(id, revisions(id).at(-1));
    if (!includeArchived && current.archived) throw Error('角色已归档，请选择其他人设或先恢复 ' + id);
    const selected = revision ? version(id, revision) : current;
    if (!includeArchived && selected.archived) throw Error('该版本已归档 ' + raw);
    return selected;
  }
  function list(all = false) {
    const records = builtinIds.map((name) => builtin(name));
    for (const [scope, dir] of Object.entries(dirs)) {
      if (!existsSync(dir)) continue;
      for (const item of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
        a.name.localeCompare(b.name),
      )) {
        if (!item.isDirectory() || !item.name.match(/^[a-z0-9][a-z0-9_-]*$/)) continue;
        const id = scope + '/' + item.name;
        if (!revisions(id).length) continue;
        const row = load(id, true);
        if (all || !row.archived) records.push(row);
      }
    }
    return records;
  }
  function save(raw, card, origin, previous = 0, archived = false, studio) {
    const { id, revision } = parseRef(raw);
    const folder = path(id);
    const last = revisions(id).at(-1) ?? 0;
    if (last !== previous || (revision && revision !== previous))
      throw Error('角色已存在或版本已改变，请重新查看 ' + id);
    const workflow = studio ?? (last ? version(id, last).studio : undefined);
    const next = {
      ...(workflow ? { studio: workflow } : {}),
      id,
      revision: last + 1,
      card: persona(card),
      archived,
      origin,
      savedAt: new Date().toISOString(),
    };
    commitRevision(folder, next);
    return next;
  }
  function history(id) {
    const ref = parseRef(id);
    if (ref.scope === 'builtin') return [builtin(id)];
    const rows = revisions(ref.id).map((n) => version(ref.id, n));
    if (!rows.length) throw Error('找不到角色 ' + id);
    return rows;
  }
  function archive(id, active) {
    const before = load(id, true);
    if (before.archived === active) throw Error('该人设已经处于目标状态');
    return save(
      id,
      before.card,
      (active ? '归档自 ' : '恢复自 ') + refOf(before),
      before.revision,
      active,
    );
  }
  return {
    root,
    teamDir: join(root, 'teams', identity),
    project: real,
    list,
    load,
    history,
    save,
    archive,
  };
}

export function commitRevision(folder, next) {
  const { id } = next;
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const temp = join(folder, '.' + randomUUID() + '.tmp');
  // Write the complete immutable record first. The hard link cannot replace a concurrently published revision.
  writeFileSync(temp, JSON.stringify(next, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  try {
    linkSync(temp, join(folder, next.revision + '.json'));
  } catch (e) {
    if (e.code === 'EEXIST') throw Error('检测到并发修改，请重新查看 ' + id);
    throw e;
  } finally {
    unlinkSync(temp);
  }
}
