// Inspect sealed data only. No host client, ticket creation, file probing or
// reconciliation is required to decide which records need attention.
import { autoStatus } from './autopilot.mjs';
import { Engine } from './engine.mjs';
import { digest, ensure } from './contract.mjs';
import { scopeIssue, formatOf } from './context.mjs';
import { checkReservation } from './budget.mjs';
import { maxGap, unpack } from './time.mjs';
import { inFlight } from './ledger.mjs';
import { choose } from '../dist/planner/schema.js';

export const formats = {
  'v0.12.0': 12,
  '0.12.0': 12,
  p12: 12,
  'v0.13.0': 12,
  '0.13.0': 12,
  p13: 12,
  'v0.14.0': 12,
  '0.14.0': 12,
  p14: 12,
  '0.15.0': 12,
  'v0.15.0': 12,
  p15: 12,
  '0.16.0': 12,
  'v0.16.0': 12,
  p16: 12,
  '0.17.0': 12,
  'v0.17.0': 12,
  p17: 12,
  '0.18.0': 12,
  'v0.18.0': 12,
  p18: 12,
  '0.19.0': 12,
  'v0.19.0': 12,
  p19: 12,
  '0.20.0': 12,
  'v0.20.0': 12,
  p20: 12,
  '0.21.0': 12,
  'v0.21.0': 12,
  p21: 12,
  '0.22.0': 12,
  'v0.22.0': 12,
  '0.23.0': 12,
  'v0.23.0': 12,
  p22: 12,
  p23: 12,
  'v0.11.0': 12,
  '0.11.0': 12,
  p11: 12,
  'v0.10.0': 12,
  '0.10.0': 12,
  p10: 12,
  'v0.9.0': 12,
  '0.9.0': 12,
  p9: 12,
  'v0.8.0': 12,
  '0.8.0': 12,
  p8: 12,
  'v0.7.14': 11,
  '0.7.14': 11,
  'p7.14': 11,
  'v0.7.13': 10,
  '0.7.13': 10,
  'p7.13': 10,
  'v0.7.12': 9,
  '0.7.12': 9,
  'p7.12': 9,
  'v0.7.11': 8,
  '0.7.11': 8,
  'p7.11': 8,
  'v0.7.10': 7,
  '0.7.10': 7,
  'p7.10': 7,
  'p7.9': 6,
  'p7.8': 6,
  'p7.7': 6,
  'p7.6': 6,
  'p7.5': 6,
  'p7.4': 6,
  'p7.3': 6,
  'p7.1': 5,
  'p6.5': 4,
  'p6.0': 3,
};
export function transition(engine, target) {
  return engine.tx(() => inspect(engine, target), false);
}
// Reuse exactly the live seal, permit and reservation readers without opening
// a writable Ledger, creating missing tables or loading an adapter.
export function offlineReader(db, scope) {
  return Object.assign(Object.create(Engine.prototype), { db, who: { scope }, now: Date.now });
}
export function inspect(e, target) {
  choose(target, Object.keys(formats), '目标版本');
  const now = e.now(),
    maxFormat = formats[target];
  const plans = e.all('SELECT id,rev FROM plans ORDER BY rowid');
  const issues = [];
  const counts = {
    plans: plans.length,
    versions: 0,
    accepted: 0,
    pendingReview: 0,
    attempts: 0,
    unresolved: 0,
    validPermits: 0,
    expiredPermits: 0,
    oldFormat: 0,
    unsupported: 0,
  };
  const issue = (plan, task, kind, advice, ref) =>
    issues.push({ plan, task, kind, advice, ...(ref ? { ref } : {}) });
  for (const { plan, rev } of e.all('SELECT plan,rev FROM revisions')) {
    const doc = e.doc(plan, rev);
    counts.versions++;
    for (const r of doc.rows)
      ensure(
        r.stamp === digest({ contract: r.contract, since: r.since }),
        'STORAGE',
        '历史工作单摘要不符',
      );
  }
  for (const { id } of e.all('SELECT id FROM attempts ORDER BY rowid')) {
    const r = e.run(id);
    counts.attempts++;
    const grant = e.one('SELECT * FROM permits WHERE id=?', r.permit);
    ensure(
      grant?.state === 'used' &&
        grant.plan === r.plan &&
        grant.task === r.task &&
        grant.stamp === r.stamp &&
        grant.approval === r.approval,
      'STORAGE',
      '尝试与原许可不匹配',
    );
    if (inFlight.includes(r.state) || (r.possiblySent && !r.terminal)) {
      counts.unresolved++;
      issue(
        r.plan,
        r.task,
        'unresolved',
        r.possiblySent
          ? '保留当前版本，在“运行与用量”按原运行号对账。勿重发。'
          : '已领取尚未发送，请在原版本处理租约或撤回。',
        r.id,
      );
    } else if (r.state === 'completed') {
      counts.pendingReview++;
      issue(r.plan, r.task, 'review', '回执待验收，先在原版本核对交付。', r.id);
    }
  }
  for (const { id, rev } of plans) {
    const doc = e.doc(id, rev);
    for (const row of doc.rows) {
      if (e.status(doc, row).state === 'accepted') counts.accepted++;
      const c = row.contract;
      if (c.format < 5) counts.oldFormat++;
      if (c.format > maxFormat || c.format !== formatOf(c)) {
        counts.unsupported++;
        issue(
          id,
          row.id,
          'format',
          '目标支持格式 1–' +
            maxFormat +
            '，当前工作单为格式 ' +
            c.format +
            '。保留新版查询，勿交给旧执行器。',
        );
      }
    }
  }
  for (const ticket of e.all('SELECT body,seal FROM tickets')) {
    ensure(digest(JSON.parse(ticket.body)) === ticket.seal, 'STORAGE', '确认快照校验失败');
  }
  for (const grant of e.all('SELECT p.*,a.rev FROM permits p JOIN approvals a ON a.id=p.approval')) {
    ensure(
      ['approved', 'revoked', 'invalidated', 'used'].includes(grant.state),
      'STORAGE',
      '许可状态异常',
    );
    ensure(
      (grant.state === 'used') === !!e.one('SELECT 1 FROM attempts WHERE permit=?', grant.id),
      'STORAGE',
      '许可与使用记录不符',
    );
    const approved = e.approved(e.doc(grant.plan, grant.rev), grant.id);
    if (grant.state !== 'approved') continue;
    if (grant.expires <= now) {
      counts.expiredPermits++;
      continue;
    }
    counts.validPermits++;
    const { doc } = e.current(grant.plan);
    const row = doc.rows.find((r) => r.id === grant.task);
    if (!row || row.stamp !== grant.stamp) {
      issue(grant.plan, grant.task, 'stale', '原许可与当前任务不匹配，请撤回或等待过期。');
      continue;
    }
    const scope = scopeIssue(row.contract);
    if (scope) {
      issue(grant.plan, grant.task, 'scope', scope);
      continue;
    }
    try {
      checkReservation(e, doc, row, approved.estimate, approved.reservation);
    } catch (error) {
      if (error.code !== 'BUDGET') throw error;
      issue(grant.plan, grant.task, 'budget', error.message);
      continue;
    }
    issue(
      grant.plan,
      grant.task,
      'permit',
      '尚有有效许可。升级时保留，创建可打开的回退副本前须撤回或等到期。',
    );
  }
  for (const a of e.all('SELECT id,plan,task,stamp,body,seal FROM handoffs')) {
    const m = JSON.parse(a.body);
    ensure(
      digest(m) === a.seal && ['id', 'plan', 'task', 'stamp'].every((k) => m[k] === a[k]),
      'STORAGE',
      '人工交付校验失败',
    );
  }
  // P6.0 predates local timing. Inspect it without adding the table.
  if (e.one("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='activity'"))
    for (const a of e.all('SELECT * FROM activity')) {
      const m = unpack(a);
      if (m.active && now >= m.end && now - m.end <= maxGap)
        issue(m.plan, m.task, 'clock', '请先暂停人工计时。');
    }
  if (e.one("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='journal'"))
    for (const { id } of plans) {
      if (autoStatus(e, id))
        issue(id, null, 'automation', '请先停止自动推进或等待授权到期，再切换版本。');
    }
  const blocking = issues.some((i) => i.kind !== 'permit');
  return { target, maxFormat, counts, issues, canUpgrade: !blocking, canRehearse: !issues.length };
}
