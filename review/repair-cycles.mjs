import { integer } from '../dist/planner/schema.js';
import { ensure, digest } from './contract.mjs';
import { observations, totals } from './usage.mjs';
import { outputStore, sources, versions } from './outputs.mjs';
import { batches } from './output-archive.mjs';
import { snapshot } from './project-files.mjs';
import { kinds } from './project-checks.mjs';

import { bases } from './workflow.mjs';
// Workflow cards store task-specific notes and selected memories in both
// duty and acceptance. Never copy those materialised fields to a new dispatch.
export function repairCard(persona, roles) {
  const card = structuredClone(persona.card);
  const ref = persona.ref;
  const workflow = /^draft\/(.+)-s\d+@\d+$/.exec(ref);
  if (workflow || card.duty.includes('本步要求')) {
    const key = workflow?.[1] ?? '';
    const custom = /^(.+)-v(\d+)$/.exec(key);
    let base = bases.find((x) => 'studio-' + x.id === key)?.card;
    if (custom) {
      try {
        base = roles.load('project/' + custom[1] + '@' + custom[2]).card;
      } catch {
        /* Archived snapshots can be unavailable in an imported plan. */
      }
    }
    const known = base && base.name === card.name && card.duty.startsWith(base.duty);
    card.duty = known ? base.duty : '负责核对交接要求并提交修订稿';
    card.acceptance = known ? base.acceptance : '修正本轮指出的问题并保留未涉及的内容';
    if (!known || card.deliverable !== base.deliverable) card.deliverable = '可逐项核对的修订稿';
  }
  const suffix = '本轮只根据新交接中明确的返工要求提交完整修订正文，保留指定的换行和标点，不附说明。';
  if (card.duty.length + suffix.length + 1 <= 2000)
    card.duty += (/[。！？.!?]$/u.test(card.duty) ? '' : '。') + suffix;
  return card;
}
export const edition = (b) => b.patches?.length ?? 0;
export const lastCheck = (b, k) =>
  b.runs.findLast((r) => r.kind === k && (r.edition ?? 0) === edition(b));
export function checkState(b) {
  const failed = [],
    stale = [],
    missing = [];
  for (const k of kinds) {
    const recent = lastCheck(b, k),
      prior = b.runs.findLast((r) => r.kind === k);
    if (!prior) missing.push(k);
    else if (prior.status !== 'passed') failed.push(k);
    else if (!recent) stale.push(k);
  }
  return { failed, stale, missing };
}
// Journal links also cover 0.22 drafts. Deleting a backup must never reset dispatch allowances.
export function origin(e, plan) {
  const r = e.one("SELECT detail FROM journal WHERE action='project-repair' AND plan=?", plan);
  return r ? JSON.parse(r.detail) : null;
}
export function historyOf(e, b) {
  const list = e.all(
    "SELECT plan,at,detail FROM journal WHERE action='project-repair' AND json_extract(detail,'$.set')=? ORDER BY seq",
    b.id,
  );
  const rounds = [];
  let allocated = 0,
    spent = 0,
    unmeasured = 0,
    starts = 0,
    policy = null;
  for (const row of list) {
    const link = JSON.parse(row.detail);
    ensure(link.from === b.plan && b.items[link.file], 'STALE', '返工来源与原变更集不匹配。');
    const { doc } = e.current(row.plan);
    const task = e.item(e.doc(row.plan, 1), 'T1');
    const s = doc.revision === 1 ? e.status(doc, task) : null;
    const usage = totals(observations(e, row.plan));
    const line = link.limit ?? task.contract.budget.tokenLine;
    if (link.policy) policy ??= link.policy;
    const measured = !e.runtime || usage.complete;
    allocated += line;
    spent += usage.tokens ?? 0;
    if (!measured) unmeasured++;
    starts += usage.starts;
    const patch = b.patches?.find((x) => x.plan === row.plan);
    rounds.push({
      number: rounds.length + 1,
      plan: row.plan,
      file: link.file,
      at: row.at,
      base: link.base ?? 0,
      limit: line,
      starts: usage.starts,
      tokens: e.runtime && measured ? (usage.tokens ?? 0) : null,
      state: doc.revision === 1 ? s.state : 'changed',
      active: !!(usage.claimed || usage.unknown),
      applied: patch?.edition ?? null,
      model: task.contract.route.model,
      effort: task.contract.route.effort,
    });
  }
  return {
    rounds,
    budget: {
      policy,
      allocated,
      spent: e.runtime ? spent : null,
      unmeasured,
      starts,
      remaining: policy ? Math.max(0, policy.total - Math.max(allocated, spent)) : null,
    },
  };
}
export function nextRound(e, b, q) {
  const { rounds, budget } = historyOf(e, b);
  const limit = integer(q.limit, '单轮暂停线', 1, 10000000);
  const locked = budget.policy;
  const policy = {
    max: integer(q.max ?? locked?.max ?? 3, '返工次数', 1, 20),
    total: integer(q.total ?? locked?.total ?? Math.min(10000000, limit * 3), '总分配额', 1, 10000000),
  };
  ensure(
    !locked || digest(locked) === digest(policy),
    'BUDGET',
    '首轮已确认返工上限，不能通过后续草稿改变。',
  );
  ensure(
    !rounds.some((x) => x.active) && !budget.unmeasured,
    'BUDGET',
    '上一轮尚在运行或用量不完整，不能继续分配。',
  );
  ensure(rounds.length < policy.max, 'BUDGET', '已达到本组返工次数上限。');
  const remaining = policy.total - Math.max(budget.allocated, budget.spent ?? 0);
  ensure(limit <= remaining, 'BUDGET', '本轮超过剩余分配额 ' + Math.max(0, remaining) + ' Token。');
  return {
    set: b.id,
    from: b.plan,
    file: q.index,
    number: rounds.length + 1,
    base: edition(b),
    limit,
    policy,
    remaining: remaining - limit,
  };
}
export function candidate(e, host, b, round) {
  if (
    !round ||
    round.applied ||
    round.state !== 'accepted' ||
    b.state !== 'applied' ||
    round.base !== edition(b) ||
    b.decision === 'accepted'
  )
    return [];
  return outputStore(e, host, false, (db) => {
    const result = [];
    for (const src of sources(e, host, round.plan)) {
      if (src.meta.task !== 'T1' || src.meta.status !== 'accepted' || src.meta.revision !== 1) continue;
      for (const v of versions(db, src).reverse())
        if (['accepted', 'delivered'].includes(v.status))
          result.push({
            id: src.meta.id,
            ref: v.ref,
            seq: v.seq,
            file: src.meta.file,
            risk: !!v.risk.length,
          });
    }
    return result;
  });
}
export function allowRepair(e, doc, runId) {
  const link = origin(e, doc.id);
  if (!link) return;
  const b = outputStore(e, doc.host.host, false, (db) => batches(db).find((x) => x.id === link.set));
  ensure(
    b?.state === 'applied' &&
      b.decision !== 'accepted' &&
      edition(b) === (link.base ?? 0) &&
      doc.revision === 1,
    'STALE',
    '原变更集已关闭、已修订或身份已变化，请回到项目验收。',
  );
  const { rounds, budget } = historyOf(e, b);
  const latest = rounds.at(-1);
  ensure(
    latest?.plan === doc.id &&
      kinds.some((k) => {
        const r = lastCheck(b, k);
        return r?.status === 'failed' && (!r.location || r.location.index === link.file);
      }),
    'STALE',
    '仅最新一轮未解决的返工可手动启动。',
  );
  ensure(
    !e.one('SELECT id FROM attempts WHERE plan=? AND id<>?', doc.id, runId ?? ''),
    'BUDGET',
    '每份返工草稿只允许一次启动，请从项目验收创建下一轮。',
  );
  ensure(
    !budget.unmeasured &&
      (!budget.policy ||
        (rounds.length <= budget.policy.max &&
          budget.allocated <= budget.policy.total &&
          (budget.spent ?? 0) + latest.limit <= budget.policy.total)),
    'BUDGET',
    '返工预算已用尽或用量不完整。',
  );
  for (const m of b.items)
    ensure(snapshot(e, m.path).token === m.post, 'STALE', '项目内容已改变，返工尚未派遣。');
}
