import { DatabaseSync } from 'node:sqlite';
import { resolve, join } from 'node:path';
import { realpathSync, statSync, mkdirSync } from 'node:fs';
import { userInfo } from 'node:os';
import { digest, ensure } from './contract.mjs';

export function identity(project, profile = 'local-demo') {
  const logical = resolve(project || process.cwd());
  const actual = realpathSync.native(logical);
  const info = statSync(actual, { bigint: true });
  ensure(info.isDirectory(), 'PROJECT', '项目路径无效');
  const user = userInfo();
  const principal = digest([user.username, user.uid, user.homedir]);
  // Distinguish another checkout, a replaced directory, and an alias at the same time.
  const scope = digest({
    principal,
    actual,
    logical,
    device: String(info.dev),
    inode: String(info.ino),
    profile,
  });
  return { principal, actual, logical, scope, profile };
}
export function connect(file, scope, schema) {
  const db = new DatabaseSync(file);
  try {
    db.exec(
      'PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF;',
    );
    ensure(db.prepare('PRAGMA quick_check').get().quick_check === 'ok', 'STORAGE', '账本检查失败');
    db.exec('BEGIN IMMEDIATE');
    db.exec(
      'CREATE TABLE IF NOT EXISTS binding(slot INTEGER PRIMARY KEY CHECK(slot=1), scope TEXT NOT NULL, version INTEGER NOT NULL) STRICT;',
    );
    db.prepare('INSERT OR IGNORE INTO binding VALUES (1,?,1)').run(scope);
    const meta = db.prepare('SELECT * FROM binding').get();
    ensure(meta.scope === scope && meta.version === 1, 'BINDING', '账本身份或结构版本不一致');
    db.exec(schema);
    db.exec('COMMIT');
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}
export const schema = `
 CREATE TABLE IF NOT EXISTS plans(id TEXT PRIMARY KEY,rev INTEGER NOT NULL,tick INTEGER NOT NULL,created INTEGER NOT NULL) STRICT;
 CREATE TABLE IF NOT EXISTS activity(id TEXT PRIMARY KEY, plan TEXT REFERENCES plans,last INTEGER NOT NULL,active INTEGER NOT NULL,body TEXT NOT NULL,seal TEXT NOT NULL) STRICT;
 CREATE UNIQUE INDEX IF NOT EXISTS one_timer ON activity(active) WHERE active=1;
 CREATE INDEX IF NOT EXISTS time_by_plan ON activity(plan);
 CREATE TABLE IF NOT EXISTS baselines(plan TEXT REFERENCES plans,host TEXT,body TEXT NOT NULL,hash TEXT NOT NULL,PRIMARY KEY(plan,host)) STRICT;
 CREATE TABLE IF NOT EXISTS revisions(plan TEXT REFERENCES plans,rev INTEGER,hash TEXT NOT NULL,doc TEXT NOT NULL,PRIMARY KEY(plan,rev)) STRICT;
 CREATE TABLE IF NOT EXISTS tickets(key TEXT PRIMARY KEY,session TEXT NOT NULL,plan TEXT REFERENCES plans,rev INTEGER,tick INTEGER,expires INTEGER,body TEXT NOT NULL,seal TEXT NOT NULL,receipt TEXT) STRICT;
 CREATE TABLE IF NOT EXISTS approvals(id TEXT PRIMARY KEY,plan TEXT REFERENCES plans,rev INTEGER,ticket TEXT UNIQUE REFERENCES tickets,at INTEGER,expires INTEGER,body TEXT NOT NULL) STRICT;
 CREATE TABLE IF NOT EXISTS permits(id TEXT PRIMARY KEY,approval TEXT REFERENCES approvals,plan TEXT REFERENCES plans,task TEXT NOT NULL,stamp TEXT NOT NULL,state TEXT NOT NULL,expires INTEGER NOT NULL,UNIQUE(approval,task)) STRICT;
 CREATE TABLE IF NOT EXISTS attempts(id TEXT PRIMARY KEY,plan TEXT REFERENCES plans,task TEXT NOT NULL,permit TEXT UNIQUE REFERENCES permits,stamp TEXT NOT NULL,state TEXT NOT NULL,body TEXT NOT NULL,seal TEXT NOT NULL) STRICT;
 CREATE TABLE IF NOT EXISTS observations(key TEXT PRIMARY KEY,run TEXT REFERENCES attempts,body TEXT NOT NULL) STRICT;
 CREATE TABLE IF NOT EXISTS handoffs(id TEXT PRIMARY KEY,plan TEXT REFERENCES plans,task TEXT NOT NULL,stamp TEXT NOT NULL,active INTEGER NOT NULL,body TEXT NOT NULL,seal TEXT NOT NULL) STRICT;
 CREATE UNIQUE INDEX IF NOT EXISTS one_handoff ON handoffs(plan,task,stamp) WHERE active=1;
 CREATE TABLE IF NOT EXISTS journal(seq INTEGER PRIMARY KEY,plan TEXT REFERENCES plans,at INTEGER,action TEXT NOT NULL,detail TEXT NOT NULL) STRICT;
 CREATE INDEX IF NOT EXISTS by_plan ON permits(plan,task,stamp);
 CREATE INDEX IF NOT EXISTS by_status ON attempts(state);
`;
export function folder(root, scope) {
  const dir = join(root, 'review-v1', scope);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}
export function transact(db, fn, write = true) {
  db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
  try {
    const value = fn();
    db.exec('COMMIT');
    return value;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {}
    throw error;
  }
}
