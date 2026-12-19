// Local-only maintenance. Never load a host profile or open the active store for writing.
import { DatabaseSync, backup } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { basename, dirname, join, relative, resolve, sep, isAbsolute } from 'node:path';
import {
  existsSync,
  readFileSync,
  realpathSync,
  lstatSync,
  mkdirSync,
  writeFileSync,
  copyFileSync,
  constants,
  renameSync,
  chmodSync,
} from 'node:fs';
import { parseArgs } from 'node:util';
import { homedir } from 'node:os';
import { identity } from '../review/storage.mjs';
import { WorkerEngine } from '../review/worker.mjs';
import { digest, ensure, readJSON } from '../review/contract.mjs';
import { inspect, offlineReader, formats } from '../review/transition.mjs';
import { choose, shape } from '../dist/planner/schema.js';

const names = ['mock', 'codex', 'dsh'];
const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const assert = (value, message) => ensure(value, 'BACKUP', message);
const paths = (dir, host, sealed) => [
  join(dir, sealed ? 'review.snapshot' : 'review.sqlite'),
  join(dir, sealed ? 'receipts.snapshot' : host + '.sqlite'),
];
const tables = [
  'binding',
  'plans',
  'activity',
  'baselines',
  'revisions',
  'tickets',
  'approvals',
  'permits',
  'attempts',
  'observations',
  'handoffs',
  'journal',
];
const policy = '请先关闭所有面板与执行器。仅备份所选账本及回执库，个人角色库和宿主配置另行保留。';
function open(file) {
  assert(lstatSync(file).isFile(), '仅接受普通账本文件');
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA busy_timeout=3000;');
    assert(
      db.prepare('PRAGMA quick_check').get().quick_check === 'ok' &&
        !db.prepare('PRAGMA foreign_key_check').get(),
      '账本完整性检查未通过',
    );
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}
function signature(db, keys) {
  const hash = createHash('sha256');
  const schema = db
    .prepare("SELECT name,type,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name")
    .all();
  assert(
    schema.filter((r) => r.type === 'table').length === keys.length &&
      keys.every((k) => schema.some((r) => r.name === k && r.type === 'table')),
    '不支持的账本结构，请保留原件',
  );
  hash.update(JSON.stringify(schema));
  for (const k of keys) {
    hash.update(k);
    for (const row of db.prepare('SELECT * FROM ' + k + ' ORDER BY rowid').iterate())
      hash.update(JSON.stringify(row));
  }
  return hash.digest('hex');
}
const versions = (stores) =>
  stores.map((db) => db.prepare('PRAGMA data_version').get().data_version).join('/');
async function snapshot(dir, target, manifest, save) {
  const sealed = !!manifest;
  const available = sealed
    ? [manifest.receiver]
    : names.filter((n) => existsSync(join(dir, n + '.sqlite')));
  assert(available.length === 1, '缺少配套回执库或回执来源不唯一');
  const receiver = choose(available[0], names, '回执库');
  const files = paths(dir, receiver, sealed);
  const scope = sealed ? manifest.scope : basename(dir);
  assert(/^[a-f0-9]{64}$/.test(scope), '请选择 review-v1 下的具体账本目录');
  const stores = [];
  try {
    for (const file of files) stores.push(open(file));
    const before = versions(stores);
    for (const db of stores) {
      db.exec('BEGIN');
      const b = db.prepare('SELECT * FROM binding WHERE slot=1').get();
      assert(b?.version === 1 && b.scope === scope, '账本和回执身份不一致');
    }
    const [review, receipts] = stores;
    const reader = offlineReader(review, scope);
    const report = inspect(reader, target);
    const runs = new Set(
      review
        .prepare('SELECT id FROM attempts')
        .all()
        .map((x) => x.id),
    );
    const receiptTable = receiver === 'mock' ? 'deliveries' : 'receipts';
    const matched = new Set();
    for (const x of receipts.prepare('SELECT * FROM ' + receiptTable).iterate()) {
      const expected = reader.run(x.id);
      assert(expected.possiblySent, '回执缺少对应发送记录');
      if (receiver === 'mock') {
        assert(x.stamp === expected.stamp && x.signature === expected.signature, '模拟回执不匹配');
        if (x.receipt) {
          const receipt = JSON.parse(x.receipt);
          assert(
            receipt.id === x.id &&
              receipt.stamp === expected.stamp &&
              receipt.signature === expected.signature,
            '模拟回执内容不匹配',
          );
        }
      } else {
        const body = JSON.parse(x.body);
        assert(
          body.id === x.id &&
            body.stamp === expected.stamp &&
            body.signature === expected.signature &&
            digest(body) === x.seal &&
            (!expected.receiptHash || expected.receiptHash === x.seal),
          '宿主回执校验失败',
        );
      }
      if (['accepted', 'completed'].includes(expected.state)) {
        const verify = receiver === 'mock' ? reader.verifyResult : WorkerEngine.prototype.verifyResult;
        verify.call(
          { host: { lookup: () => JSON.parse(x.receipt ?? x.body ?? 'null') } },
          expected,
          expected.accepted ?? expected.resultHash,
        );
      }
      if (x.receipt || x.body) matched.add(x.id);
    }
    for (const id of runs) {
      const r = reader.run(id);
      if (['accepted', 'completed'].includes(r.state) || r.receiptHash)
        assert(matched.has(id), '缺少已经入账的回执，请保留原件并核对');
    }
    const expectedTables = review
      .prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='activity'")
      .get()
      ? tables
      : tables.filter((k) => k !== 'activity');
    const state = digest([
      signature(review, expectedTables),
      signature(receipts, ['binding', receiptTable]),
    ]);
    if (sealed) assert(manifest.state === state, '备份内容与清单不匹配');
    if (save) {
      for (const [i, file] of paths(save, receiver, true).entries()) {
        await backup(stores[i], file);
        const copy = new DatabaseSync(file);
        try {
          copy.exec('PRAGMA journal_mode=DELETE');
        } finally {
          copy.close();
        }
        chmodSync(file, 0o600);
      }
    }
    for (const db of stores) db.exec('COMMIT');
    assert(versions(stores) === before, '检查期间账本已变化，请在关闭执行器后使用新目录重试');
    return { receiver, scope, state, runs, report };
  } finally {
    for (const db of stores) db.close();
  }
}

function newDirectory(out, forbidden) {
  assert(out, '请用 --out 指定尚不存在的新目录');
  const path = resolve(out);
  const parent = realpathSync.native(dirname(path));
  const dest = join(parent, basename(path));
  for (const root of forbidden) {
    const name = relative(realpathSync.native(root), dest);
    assert(name === '..' || name.startsWith('..' + sep) || isAbsolute(name), '不可写入原账本或备份目录');
  }
  assert(!existsSync(dest), '目标目录已存在，不会覆盖');
  mkdirSync(dest, { mode: 0o700 });
  return dest;
}
function loadArchive(dir) {
  const file = join(dir, 'manifest.json');
  assert(lstatSync(file).isFile(), '缺少备份清单');
  const { seal, ...manifest } = shape(
    readJSON(readFileSync(file, 'utf8')),
    ['format', 'receiver', 'scope', 'state', 'created', 'hashes', 'seal'],
    '清单',
  );
  assert(
    manifest.format === 'agent-rolecast/backup-v1' && seal === digest(manifest),
    '清单损坏或备份未完成',
  );
  const files = paths(dir, choose(manifest.receiver, names, '回执库'), true);
  assert(Array.isArray(manifest.hashes) && manifest.hashes.length === 2, '缺少文件摘要');
  for (const [i, path] of files.entries()) {
    assert(lstatSync(path).isFile() && hash(path) === manifest.hashes[i], '文件摘要不一致');
    assert(!['-wal', '-shm', '-journal'].some((s) => existsSync(path + s)), '备份存在额外日志，拒绝读取');
  }
  return manifest;
}

export async function maintain(action, { ledger, from, out, target = 'p7.4' } = {}) {
  choose(action, ['check', 'backup', 'verify', 'rehearse'], '账本操作');
  choose(target, Object.keys(formats), '目标版本');
  if (action === 'check' || action === 'backup') {
    const dir = realpathSync.native(ledger);
    const save = action === 'backup' ? newDirectory(out, [dirname(dir)]) : null;
    const { receiver, scope, state, report } = await snapshot(dir, target, null, save);
    if (!save) return { action, receiver, report };
    const manifest = {
      format: 'agent-rolecast/backup-v1',
      created: new Date().toISOString(),
      receiver,
      scope,
      state,
      hashes: paths(save, receiver, true).map(hash),
    };
    await snapshot(save, target, manifest);
    writeFileSync(
      join(save, 'manifest.json'),
      JSON.stringify({ ...manifest, seal: digest(manifest) }, null, 2) + '\n',
      { flag: 'wx', mode: 0o600 },
    );
    return { action, receiver, verified: true, report };
  }
  assert(from, '请用 --from 指定备份目录');
  const source = realpathSync.native(from);
  const manifest = loadArchive(source);
  const saved = await snapshot(source, target, manifest);
  const { receiver, report } = saved;
  if (action === 'verify') return { action, receiver, verified: true, report };
  const dir = realpathSync.native(ledger);
  const live = await snapshot(dir, target);
  assert(live.receiver === receiver && live.scope === saved.scope, '备份不属于这个账本');
  const newAttempts = [...live.runs].filter((id) => !saved.runs.has(id)).length;
  const unchanged = live.state === saved.state;
  const allowed = unchanged && report.canRehearse && live.report.canRehearse;
  const result = {
    action,
    receiver,
    report: live.report,
    verified: true,
    unchanged,
    newAttempts,
    allowed,
    copied: false,
  };
  if (!allowed || !out) return result;
  const root = newDirectory(out, [source, dirname(dir)]);
  const staging = join(root, 'unverified');
  mkdirSync(staging, { mode: 0o700 });
  const inputs = paths(source, receiver, true);
  for (const [i, file] of paths(staging, receiver, false).entries()) {
    copyFileSync(inputs[i], file, constants.COPYFILE_EXCL);
    chmodSync(file, 0o600);
    assert(hash(file) === manifest.hashes[i], '复制期间备份已变化，副本未启用');
  }
  assert((await snapshot(dir, target)).state === live.state, '复制期间账本变化，副本未启用');
  const nested = join(root, 'review-v1');
  mkdirSync(nested, { mode: 0o700 });
  const dest = resolve(nested, saved.scope);
  assert(dirname(dest) === nested && dirname(staging) === root, '副本位置不正确');
  renameSync(staging, dest);
  return { ...result, copied: true };
}

const help = `agent-rolecast ledger check [--target p7.4] [--json]
agent-rolecast ledger backup --out 新备份目录
agent-rolecast ledger verify --from 备份目录
agent-rolecast ledger rehearse --from 备份目录 [--out 新的隔离目录]
默认检查当前项目本地模拟账本。可用 --home 和 --project 定位模拟项目，或 --ledger 指定面板显示的账本目录。目标版本 ${Object.keys(formats).join(' / ')}。
${policy}预演不会安装软件、启动任务、合并数据或覆盖原账本。`;
export async function ledgerCommand(args) {
  if (!args.length || args.includes('--help')) return console.log(help);
  const { values: v } = parseArgs({
    args: args.slice(1),
    options: {
      ledger: { type: 'string' },
      home: { type: 'string' },
      project: { type: 'string' },
      target: { type: 'string' },
      out: { type: 'string' },
      from: { type: 'string' },
      json: { type: 'boolean' },
    },
  });
  const action = args[0];
  if (v.ledger && (v.home || v.project)) throw Error('--ledger 与 --home、--project 不可混用');
  if (
    (v.out && !['backup', 'rehearse'].includes(action)) ||
    (v.from && !['verify', 'rehearse'].includes(action))
  )
    throw Error('请核对输入和输出目录');
  if (!v.ledger && action !== 'verify')
    v.ledger = join(
      resolve(v.home || process.env.ROLECAST_HOME || join(homedir(), '.agent-rolecast')),
      'review-v1',
      identity(v.project).scope,
    );
  const result = await maintain(action, v),
    r = result.report,
    c = r.counts;
  if (v.json) console.log(JSON.stringify(result, null, 2));
  else {
    console.log(
      'Rolecast · ' +
        result.receiver +
        ' · 目标 ' +
        r.target +
        ' · ' +
        c.plans +
        ' 个方案，' +
        c.attempts +
        ' 次尝试，' +
        c.validPermits +
        ' 个未用许可',
    );
    if (result.verified) console.log('备份及配套回执库校验通过');
    if (result.unchanged === false)
      console.log(
        '原账本已有变化，新增尝试 ' + result.newAttempts + ' 次。请保留两份记录，使用原账本对账。',
      );
    for (const i of r.issues) console.log(i.plan.slice(0, 8), i.task ?? '', i.ref ?? '', i.advice);
    console.log(
      result.copied
        ? '已生成独立副本，请只用原项目与隔离目录复核。'
        : result.allowed === false || !r.canRehearse
          ? '暂缓回退，保留原账本。'
          : '可在独立目录预演。',
    );
    console.log(policy);
  }
  if (result.allowed === false || (action === 'check' && !r.canUpgrade)) process.exitCode = 1;
}
