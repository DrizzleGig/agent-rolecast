import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  fchmodSync,
} from 'node:fs';
import { join, dirname, relative, isAbsolute, sep } from 'node:path';
import { safeName } from './work.mjs';
import { ensure, digest } from './contract.mjs';

const MAX = 128 * 1024;
export const hashText = (text) =>
  text === null ? null : createHash('sha256').update(text).digest('hex');
const conflict = '文件已变化，未覆盖新内容。请重新对比。';
const unsafe = '仅限项目内已有普通目录的 UTF-8 文本文件，不允许链接、设备或受保护路径。';
const within = (parent, file) => {
  const rel = relative(parent, file);
  return !(rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel));
};
const ident = (st) => [String(st.dev), String(st.ino)];
const stamp = (st) => digest([...ident(st), String(st.size), String(st.mtimeNs), String(st.mode)]);
const stat = (file) => lstatSync(file, { bigint: true, throwIfNoEntry: false });
export function validPath(path) {
  safeName(path);
  ensure(
    path.length <= 220 &&
      !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069~]/.test(path) &&
      path
        .split('/')
        .every(
          (p) => !/^(\s|node_modules$|(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$))/i.test(p),
        ),
    'FILES',
    unsafe,
  );
  return path;
}
function location(e, path) {
  const root = e.who.actual,
    parts = validPath(path).split('/'),
    name = parts.pop();
  let parent = root,
    ids = [];
  for (const p of parts) {
    parent = join(parent, p);
    const s = stat(parent);
    ensure(
      s?.isDirectory() && !s.isSymbolicLink() && relative(parent, realpathSync.native(parent)) === '',
      'FILES',
      unsafe,
    );
    ids.push(ident(s));
  }
  const file = join(parent, name);
  ensure(within(root, file) && !within(e.roles.root, file), 'FILES', unsafe);
  return { file, folder: digest(ids) };
}
function inspect(file, folder) {
  const st = stat(file);
  if (!st) return { text: null, sha: null, token: digest([folder, null]), mode: null };
  ensure(
    st.isFile() &&
      !st.isSymbolicLink() &&
      st.nlink === 1n &&
      st.size <= MAX &&
      relative(file, realpathSync.native(file)) === '',
    'FILES',
    unsafe + ' 文件上限 128 KiB。',
  );
  const fd = openSync(file, 'r');
  try {
    ensure(stamp(fstatSync(fd, { bigint: true })) === stamp(st), 'STALE', conflict);
    const raw = readFileSync(fd);
    ensure(
      stamp(fstatSync(fd, { bigint: true })) === stamp(st) && raw.byteLength <= MAX,
      'STALE',
      conflict,
    );
    const text = raw.toString('utf8');
    ensure(!text.includes('\0') && Buffer.from(text).equals(raw), 'FILES', unsafe);
    const sha = hashText(text);
    return { text, sha, token: digest([folder, stamp(st), sha]), mode: Number(st.mode & 511n) };
  } finally {
    closeSync(fd);
  }
}
export function snapshot(e, path) {
  const { file, folder } = location(e, path);
  return inspect(file, folder);
}
export function validateContent(text, path, restore = false) {
  ensure(
    typeof text === 'string' &&
      text.isWellFormed() &&
      !text.includes('\0') &&
      Buffer.byteLength(text) <= MAX,
    'FILES',
    '请选择不超过 128 KiB 的 UTF-8 文本。',
  );
  if (!restore && /\.json$/i.test(path)) {
    try {
      JSON.parse(text.replace(/^\ufeff/, ''));
    } catch {
      ensure(false, 'FILES', '交付内容不是有效 JSON，未写入。');
    }
  }
}
// A committed journal entry must precede this call. Publish via an exclusive hard link:
// a concurrently created destination is never replaced by the staged bytes.
export function replaceChecked(e, path, expected, next, mode, restore = false) {
  const { file, folder } = location(e, path);
  if (next !== null) validateContent(next, path, restore);
  const nonce = join(dirname(file), '.rolecast-' + randomUUID());
  const stage = nonce + '.new',
    old = nonce + '.old';
  let staged = false,
    moved = false,
    installed = false;
  const check = () => ensure(snapshot(e, path).token === expected.token, 'STALE', conflict);
  try {
    check();
    if (next !== null) {
      const fd = openSync(stage, 'wx', 0o600);
      staged = true;
      try {
        writeFileSync(fd, next, 'utf8');
        if (mode !== null && process.platform !== 'win32') fchmodSync(fd, mode);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      ensure(inspect(stage, folder).sha === hashText(next), 'FILES', '写入准备校验失败。');
    }
    check();
    if (expected.text !== null) {
      renameSync(file, old);
      moved = true;
      ensure(inspect(old, folder).token === expected.token, 'STALE', conflict);
    }
    ensure(location(e, path).folder === folder, 'STALE', conflict);
    if (next !== null) {
      linkSync(stage, file);
      installed = true;
      unlinkSync(stage);
      staged = false;
    }
    const result = snapshot(e, path);
    ensure(result.sha === hashText(next), 'VERIFY', '复读校验失败，请在写入记录中检查备份。');
    if (moved) {
      ensure(
        inspect(old, folder).token === expected.token,
        'STALE',
        '原文件有并发修改，已保留旁路副本，请检查项目目录。',
      );
      unlinkSync(old);
      moved = false;
    }
    return result;
  } catch (err) {
    if (moved && !installed && !stat(file)) {
      try {
        linkSync(old, file);
        unlinkSync(old);
        moved = false;
      } catch {}
    }
    if (moved)
      ensure(
        false,
        'VERIFY',
        '文件有并发变更，保留了同目录副本 ' + old.split(sep).at(-1) + '。请检查项目和备份。',
      );
    if (['STALE', 'FILES', 'VERIFY'].includes(err.code)) throw err;
    ensure(false, 'FILES', '文件操作未完成。请核对占用情况、目录权限和本次写入记录。');
  } finally {
    if (staged)
      try {
        unlinkSync(stage);
      } catch {}
  }
}
