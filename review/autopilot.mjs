import { randomUUID } from 'node:crypto';
import { shape, integer } from '../dist/planner/schema.js';
import { token, ensure } from './contract.mjs';
import { dispatchPreview, occupied } from './dispatch.mjs';

// Only the tab that exchanged this preview can drive it. The journal stores
// non-secret ids for cross-process revocation and transactional accounting.
const sessions = new WeakMap();
function state(e) {
  if (!sessions.has(e)) sessions.set(e, new Map());
  return sessions.get(e);
}
const selected = (p, id) => p.rows.find((r) => r.id === id);
const cannot = (r) => {
  const c = r.contract;
  if (r.state !== 'approved' || c.manual || c.method !== 'agent') return '仅限已批准、未使用的模型许可';
  if (c.retryLimit > 0) return '请先将宿主自动重试设为零';
  if (r.attempts) return '重试或返工需人工启动';
  if (c.context || c.reads.length || c.writes.length || c.work?.targets?.length)
    return '涉及文件或共享线程，需人工启动';
  if (c.blocked.length || r.scopeIssue) return '请先处理范围或能力变化';
  return null;
};
export function manualReason(p, r) {
  const c = r.contract;
  if (!p.rows.some((x) => x.contract.deps.includes(r.id))) return '最终交付由你验收';
  if (
    c.checks?.some((q) => q.testProof || q.requirePass || q.recordReview || q.evidenceRecords || q.target)
  )
    return '需要人工复核或实测';
  if (
    !c.checks?.some((q) => q.required?.length || (q.minChars > 0 && q.minChars === q.maxChars)) &&
    !c.extensions?.items.some((x) => x.required && x.kind === 'tool' && !x.skipped)
  )
    return '无明确的文本检查或必需校验插件';
  return null;
}
function control(e, id) {
  const record = e.one(
    "SELECT action,detail FROM journal WHERE plan=? AND action IN ('auto-grant','auto-stop') ORDER BY seq DESC LIMIT 1",
    id,
  );
  return record?.action === 'auto-grant' ? JSON.parse(record.detail) : null;
}
function count(e, id, grant) {
  return e.one(
    "SELECT COUNT(*) AS n FROM journal WHERE plan=? AND action='auto-start' AND json_extract(detail,'$.grant')=?",
    id,
    grant,
  ).n;
}
export function autoStatus(e, id) {
  const grant = control(e, id);
  if (grant && grant.expires > e.now()) return { ...grant, used: count(e, id, grant.grant) };
  return null;
}
export function prepareAuto(e, session, id, rev) {
  ensure(
    !e.one("SELECT 1 FROM journal WHERE plan=? AND action='project-repair'", id),
    'AUTO',
    '返工身份必须逐轮手动核准和启动。',
  );
  const p = e.view(id);
  e.editable(id, rev);
  ensure(p.revision === rev, 'STALE', '请刷新方案');
  const rows = p.rows
    .filter((r) => r.state === 'approved')
    .map((r) => ({
      id: r.id,
      permit: r.permit.id,
      stamp: r.stamp,
      expires: r.permit.expires,
      blocked: cannot(r),
      manual: manualReason(p, r),
      name: r.contract.persona.card.name,
      model: r.contract.route?.model,
      effort: r.contract.route?.effort,
      high: r.estimate?.high ?? null,
      requestLimit: r.contract.requestLimit,
      waiting: r.waiting,
      reason: r.autoPauses?.[0] ?? null,
    }));
  ensure(
    rows.some((r) => !r.blocked),
    'AUTO',
    '请先单独批准可自动调度的无文件任务。返工与重试需手动启动',
  );
  const key = token(),
    expires = e.now() + 120000;
  const preview = {
    id,
    rev,
    key,
    tick: p.tick,
    expires,
    rows,
    live: !!e.runtime,
    host: p.host.host,
    parallel: p.parallel,
    remaining: p.budgetSummary.remaining,
  };
  state(e).set('preview:' + id, { preview, session });
  return preview;
}
function ids(xs, allowed) {
  ensure(
    Array.isArray(xs) && new Set(xs).size === xs.length && xs.every((x) => allowed.includes(x)),
    'INPUT',
    '请选择预览范围内的步骤',
  );
  return xs;
}
export function grantAuto(e, session, id, rev, key, spec) {
  const { tasks, checks, limit, minutes, slots, ack, ackLive, ackChecks } = shape(
    spec,
    ['tasks', 'checks', 'limit', 'minutes', 'slots', 'ack', 'ackLive', 'ackChecks'],
    '调度授权',
  );
  const cache = state(e),
    pending = cache.get('preview:' + id),
    p = pending?.preview;
  ensure(
    p && p.key === key && pending.session === session && p.rev === rev && p.expires > e.now(),
    'STALE',
    '请重新核对调度范围',
  );
  ensure(ack === true && (!p.live || ackLive === true), 'INPUT', '请确认本次自动启动及真实额度消耗');
  ids(
    tasks,
    p.rows.filter((r) => !r.blocked).map((r) => r.id),
  );
  ensure(tasks.length > 0, 'INPUT', '至少选择一项');
  ids(
    checks,
    p.rows.filter((r) => tasks.includes(r.id) && !r.manual).map((r) => r.id),
  );
  ensure(!checks.length || ackChecks === true, 'INPUT', '请确认自动验收并向后续步骤传递正文');
  integer(limit, '本次启动上限', 1, Math.min(tasks.length, p.remaining.starts ?? tasks.length));
  integer(minutes, '授权分钟', 1, 60);
  const rows = p.rows.filter((r) => tasks.includes(r.id));
  const grant = {
    grant: randomUUID(),
    rev,
    limit,
    slots: integer(slots === undefined ? p.parallel : slots, '本轮并发', 1, p.parallel),
    tasks,
    checks,
    expires: Math.min(e.now() + minutes * 60000, ...rows.map((r) => r.expires)),
  };
  const secret = token();
  e.tx(() => {
    const { tick } = e.editable(id, rev);
    ensure(
      tick === p.tick && grant.expires > e.now() && !autoStatus(e, id),
      'STALE',
      '状态或许可已变化，已有授权请先停止',
    );
    e.audit(id, 'auto-grant', { ...grant, permits: rows.map((r) => r.permit) });
  });
  cache.delete('preview:' + id);
  cache.set(id, { ...grant, secret, session, rows });
  return { ...grant, key: secret };
}
export function stopAuto(e, id, rev, grant, reason = '用户停止') {
  const stopped = e.tx(() => {
    const current = control(e, id);
    if (current?.grant !== grant || current.rev !== rev) return false;
    e.audit(id, 'auto-stop', { grant, reason });
    return true;
  });
  if (state(e).get(id)?.grant === grant) state(e).delete(id);
  return { stopped, reason };
}
function check(e, id, g, tick) {
  const { tick: current } = e.editable(id, g.rev);
  ensure(control(e, id)?.grant === g.grant && g.expires > e.now(), 'AUTO', '授权已停止或到期');
  ensure(current === tick, 'STALE', '调度期间方案状态变化，请核对');
}
// Longest downstream chain first. Recompute capacity, file conflicts,
// dependencies and budget after every receipt instead of enqueuing a batch.
export function rankReady(p, rows) {
  const depth = new Map();
  function weight(id) {
    if (!depth.has(id))
      depth.set(
        id,
        1 + Math.max(0, ...p.rows.filter((x) => x.contract.deps.includes(id)).map((x) => weight(x.id))),
      );
    return depth.get(id);
  }
  return [...rows].sort(
    (a, b) =>
      weight(b.id) - weight(a.id) || (a.estimate?.high ?? Infinity) - (b.estimate?.high ?? Infinity),
  );
}
export function advanceAuto(e, session, id, rev, key) {
  const g = state(e).get(id);
  ensure(
    g && g.rev === rev && g.secret === key && g.session === session,
    'AUTO',
    '当前页面没有有效调度授权',
  );
  const done = (reason) => stopAuto(e, id, rev, g.grant, reason);
  try {
    const p = e.view(id);
    const used = e.tx(() => {
      check(e, id, g, p.tick);
      return count(e, id, g.grant);
    }, false);
    const rows = g.rows.map((f) => {
      const r = selected(p, f.id);
      ensure(
        r?.permit?.id === f.permit && r.stamp === f.stamp && r.permit.expires > e.now(),
        'AUTO',
        '许可已变化或过期',
      );
      ensure(
        r.state === 'approved' ||
          (r.run?.autoGrant === g.grant &&
            ['claimed', 'sending', 'running', 'completed', 'accepted'].includes(r.state)),
        'AUTO',
        r.id + ' 已人工接手、失败或状态不确定',
      );
      return r;
    });
    if (p.rows.some((r) => ['unknown', 'stopping', 'quarantined'].includes(r.state)))
      return done('存在待核对的运行，暂停自动推进');
    const gate = (action) => (doc, row, run) => {
      check(e, id, g, p.tick);
      ensure(
        g.rows.some((f) => f.id === row.id && f.stamp === row.stamp && f.permit === run.permit),
        'AUTO',
        '超出调度范围',
      );
      if (action === 'auto-start') {
        ensure(count(e, id, g.grant) < g.limit, 'BUDGET', '本次启动次数已用尽');
        const active = e.one(
          "SELECT COUNT(*) AS n FROM attempts WHERE plan=? AND state IN ('claimed','running','sending','stopping','unknown') AND json_extract(body,'$.autoGrant')=?",
          id,
          g.grant,
        );
        ensure(active.n < g.slots, 'CAPACITY', '本次调度并发名额已满');
        run.autoGrant = g.grant;
      } else {
        ensure(
          run.autoGrant === g.grant &&
            g.checks.includes(row.id) &&
            !manualReason(doc, row) &&
            !run.artifacts?.length &&
            run.check?.ok !== false,
          'AUTO',
          '该项须人工复核',
        );
        run.autoAccepted = true;
      }
      e.audit(id, action, { grant: g.grant, run: run.id, task: row.id, permit: run.permit });
    };
    const ready = rows.find((r) => r.state === 'completed' && g.checks.includes(r.id));
    if (ready) {
      e.accept(id, rev, ready.run.id, ready.run.resultHash, undefined, undefined, gate('auto-accept'));
      return { reason: ready.id + ' 规则验收通过', task: ready.id, action: 'accept' };
    }
    const pending = rows
      .filter((r) => r.state === 'approved')
      .map((r) => ({ ...r, budgetPauses: r.autoPauses ?? r.budgetPauses }));
    const waiting = rows.some((r) => ['claimed', 'sending', 'running'].includes(r.state));
    if (used < g.limit && pending.length) {
      if (rows.filter((r) => ['claimed', 'sending', 'running'].includes(r.state)).length >= g.slots)
        return { reason: '本轮并发已满，等待交付' };
      const order = rankReady(p, pending);
      const decision = dispatchPreview(order, occupied(e));
      if (decision.ids.length) {
        const next = selected(p, decision.ids[0]);
        ensure(!cannot(next), 'AUTO', '启动范围已发生变化');
        const run = e.start(id, rev, next.permit.id, 'normal', gate('auto-start'));
        ensure(run.autoGrant === g.grant, 'AUTO', '已由其他窗口接手');
        return {
          action: 'start',
          task: next.id,
          reason: '已启动 ' + next.id + (next.id !== order[0].id ? ' · 已跳过暂不可用的步骤' : ''),
        };
      }
      if (
        !waiting &&
        pending.every((r) => r.budgetPauses?.length || r.waiting.length) &&
        pending.some((r) => !r.waiting.length && r.budgetPauses?.length)
      )
        return done('预算拦截，请复核剩余额度');
      return { reason: decision.deferred[0]?.reason ?? '等待上游验收' };
    }
    if (waiting) return { reason: '等待交付检查' };
    return done(pending.length ? '本次启动次数已用尽' : '授权内步骤已派遣，请验收剩余交付');
  } catch (err) {
    done('状态或验收条件变化，已停止');
    throw err;
  }
}
