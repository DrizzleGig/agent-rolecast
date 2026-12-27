import { escalation } from './escalation.mjs';
import { observations, forecast, totals, estimate, materialSize } from './usage.mjs';
import { sources } from './context.mjs';
import { ensure } from './contract.mjs';
import { parts, sum, monetary } from './pricing.mjs';

const ceiling = (f) => ({ tokens: f.high, cost: f.highCost });
export const reservationFor = (f) => (f?.route ? ceiling(f) : null);

// Re-evaluate material size and sealed prices only. Never consult newer history
// to change an already granted allowance.
function reserveIssue(row, approved) {
  const c = row.contract;
  if (c.method !== 'agent' || (!approved && !c.budget)) return null;
  const quote = estimate(
    row,
    materialSize(row),
    ['p7.1', 'p15'].includes(approved?.rule) ? approved.history : {},
    c.budget?.rates?.[c.route.model],
    approved?.rule,
  );
  if (
    !Number.isFinite(approved?.high) ||
    approved.high < quote.high ||
    (quote.highCost != null && (approved.highCost == null || approved.highCost < quote.highCost))
  )
    return '原许可预留不足，请撤回并重新核对当前材料和预留';
  return null;
}
function sourceSizes(item, acceptedSize) {
  return Object.fromEntries(sources(item.contract).map((dep) => [dep, acceptedSize(dep)]));
}
export function checkReservation(engine, doc, row, approved, held) {
  const acceptedBytes = sourceSizes(row, (dep) => {
    const s = engine.status(doc, engine.item(doc, dep));
    const text = (s.manual ?? s.run)?.result?.text;
    return s.state === 'accepted' && text ? Buffer.byteLength(text) : null;
  });
  const issue = reserveIssue({ ...row, acceptedBytes }, approved);
  ensure(!issue, 'BUDGET', issue);
  const recorded = reservationFor(approved);
  ensure(
    held?.tokens === recorded?.tokens && held?.cost === recorded?.cost,
    'BUDGET',
    '领取预留与原批准记录不一致，请重新核对',
  );
}

function resources(records, unit, extra = {}) {
  const result = { starts: 0, requests: 0, tokens: extra.tokens ?? 0, cost: extra.cost ?? 0 };
  if (extra.entries) {
    result.tokens = extra.tokens;
    result.cost = extra.cost;
  }
  for (const r of records) {
    result.starts++;
    result.requests += r.started ? (r.requests ?? 0) : 1;
    for (const k of ['tokens', 'cost']) {
      const actual = r.started
        ? k === 'tokens'
          ? r.coverage
            ? r.tokens
            : null
          : r.unit === unit
            ? r.cost
            : null
        : 0;
      const reserve = r.reservation?.[k];
      const pending = r.active && !['unknown', 'stopping'].includes(r.state);
      // A live DSH continuation has one more request on the wire. Hold that request
      // in addition to the fully measured earlier steps, never in place of them.
      if (
        pending &&
        r.steps > 1 &&
        r.measured === r.steps - 1 &&
        !r.records.at(-1).usage &&
        [null, 200].includes(r.records.at(-1).status)
      ) {
        const previous =
          k === 'tokens'
            ? r.tokens
            : r.unit === unit
              ? sum(r.records.slice(0, -1).map((x) => x.cost))
              : null;
        result[k] = sum([result[k], previous, reserve]);
        continue;
      }
      const hold =
        pending &&
        Number.isFinite(reserve) &&
        (!r.started || !r.steps || r.measured === r.steps || r.measured === r.steps - 1);
      const value =
        hold &&
        (!r.started ||
          actual !== null ||
          (r.measured === 0 && r.steps === 1 && [null, 200, undefined].includes(r.records[0].status)))
          ? Math.max(reserve, actual ?? 0)
          : pending || r.unknown
            ? null
            : actual;
      result[k] = sum([result[k], value]);
    }
  }
  return result;
}

function lines(p, used, predicted, prefix = '') {
  const notes = [];
  for (const [key, line, label] of [
    ['tokens', p.tokenLine, 'Token'],
    ['cost', p.costLine, '费用'],
  ]) {
    if (line == null) continue;
    const total = sum([used[key], predicted[key]]);
    if (total == null) notes.push(prefix + label + ' 缺少计量或费率，无法判断余额');
    else if (total > line || used[key] >= line)
      notes.push(prefix + label + ' 预计达到或超过提示线 ' + line);
  }
  return notes;
}
function caps(p, used, count) {
  const notes = [];
  if (p.startLimit != null && used.starts + count > p.startLimit) notes.push('方案的启动名额不足');
  if (p.requestLimit != null && used.requests + count > p.requestLimit)
    notes.push('方案的剩余请求次数不足');
  return notes;
}
export function financialView(engine, doc, rows, all = observations(engine)) {
  const current = all.filter((x) => x.plan === doc.id);
  const p = doc.source.budget ?? {},
    extra = parts(p),
    unit = p.unit ?? 'tokens';
  const used = resources(current, unit, extra);
  const sizes = new Map();
  function acceptedSize(dep) {
    if (!sizes.has(dep)) {
      const parent = doc.rows.find((x) => x.id === dep);
      const status = engine.status(doc, parent);
      const result = (status.manual ?? status.run)?.result;
      sizes.set(dep, status.state === 'accepted' && result ? Buffer.byteLength(result.text) : null);
    }
    return sizes.get(dep);
  }
  const list = rows.map((row) => {
    const item = doc.rows.find((x) => x.id === row.id);
    const runs = current.filter((x) => x.task === row.id);
    const personal = p.tasks?.[row.id] ?? {};
    const own = resources(runs, unit);
    const fits = (option) => {
      if (caps(p, used, 1).length) return false;
      if (
        option.requests != null &&
        ((item.contract.requestLimit != null && option.requests > item.contract.requestLimit) ||
          (p.requestLimit != null && used.requests + option.requests > p.requestLimit))
      )
        return false;
      return !lines(p, used, ceiling(option)).length && !lines(personal, own, ceiling(option)).length;
    };
    const acceptedBytes = sourceSizes(item, acceptedSize);
    const estimate = row.confirmedEstimate ?? forecast(doc, { ...item, acceptedBytes }, all, fits);
    const task = totals(runs);
    const report = { ...row, estimate, spent: task };
    if (!estimate.route) return report;
    if (row.run?.feedback && row.state === 'failed')
      report.escalation = escalation(doc, { ...report, acceptedBytes }, all);
    const warnings = lines(personal, own, ceiling(estimate), row.id + ' ');
    const awaiting = ![
      'accepted',
      'completed',
      'claimed',
      'running',
      'sending',
      'unknown',
      'stopping',
    ].includes(row.state);
    const pauses = awaiting
      ? [
          ...caps(p, used, 1),
          ...(p.action === 'pause' ? [...warnings, ...lines(p, used, ceiling(estimate))] : []),
        ]
      : [];
    if (row.confirmedEstimate && awaiting) {
      const issue = reserveIssue({ ...item, acceptedBytes }, row.confirmedEstimate);
      if (issue) pauses.push(issue);
    }
    if (
      estimate.basis === 'manual' &&
      (estimate.high < estimate.planning?.high ||
        (estimate.highCost != null && estimate.highCost < estimate.planning?.highCost))
    )
      warnings.push('手填预留低于当前材料的规划上沿，可能超出预计用量，请核对整次输入和输出');
    if (estimate.requestLimit && estimate.requests > estimate.requestLimit)
      warnings.push('预计步骤多于单项请求上限，可能无法完成');
    if (monetary(unit) && estimate.cost === null) warnings.push('缺少适用费率或可计价的用量明细');
    // A warning is a decision for a person. Don't silently acknowledge one during automation.
    const autoPauses = awaiting
      ? [...new Set([...pauses, ...warnings, ...lines(p, used, ceiling(estimate))])]
      : [];
    return { ...report, budgetWarnings: warnings, budgetPauses: pauses, autoPauses };
  });
  const pending = list.filter(
    (r) =>
      r.estimate.route &&
      !['accepted', 'completed', 'claimed', 'running', 'sending', 'unknown', 'stopping'].includes(
        r.state,
      ),
  );
  const entries = pending.map((r) => r.estimate);
  const add = (k) => sum(entries.map((f) => f[k]));
  const forecastTotal = {
    starts: entries.length,
    requests: add('requests'),
    requestLimit: add('requestLimit'),
    tokens: add('tokens'),
    cost: add('cost'),
    high: add('high'),
    highCost: add('highCost'),
  };
  const reasons = entries.length ? caps(p, used, entries.length) : [];
  const warnings = entries.length ? lines(p, used, ceiling(forecastTotal)) : [];
  if (p.requestLimit && used.requests + forecastTotal.requests > p.requestLimit)
    warnings.push('预计请求数超过方案剩余次数，后续步骤可能被拦截');
  const paused = pending.filter((r) => r.budgetPauses.length).map((r) => r.id);
  const data = {
    unit,
    policy: p,
    used,
    extra,
    forecast: forecastTotal,
    totals: totals(current),
    warnings,
    stops: reasons,
    paused,
    remaining: {
      requests: p.requestLimit == null ? null : Math.max(0, p.requestLimit - used.requests),
      starts: p.startLimit == null ? null : Math.max(0, p.startLimit - used.starts),
      tokens: p.tokenLine == null || used.tokens == null ? null : p.tokenLine - used.tokens,
      cost: p.costLine == null || used.cost == null ? null : sum([p.costLine, -used.cost]),
    },
  };
  return { rows: list, summary: data, current };
}

// Called inside the ledger's BEGIN IMMEDIATE transaction. A claimed task
// reserves its first request. Every further DSH send consumes another slot
// in the same transaction as the durable attempt update.
export function refusal(engine, doc, c, reservation, { id, continuation = false } = {}) {
  if (c.method !== 'agent' || !c.budget) return null;
  const p = c.budget,
    unit = p.unit,
    task = p.task;
  const records = observations(engine, doc.id);
  const other = records.filter((x) => x.id !== id);
  const own = records.find((x) => x.id === id);
  const used = resources(other, unit, parts(p));
  if (continuation) {
    if (!own?.started || own.requests === null) return '找不到上一笔请求的预算记录';
    used.requests += own.requests;
  }
  const hard = caps(p, used, 1);
  if (hard.length) return hard.join('。');
  if (p.action !== 'pause') return null;
  const projection = continuation
    ? {
        tokens: own.coverage ? sum([own.tokens, reservation?.tokens]) : null,
        cost: own.cost !== null ? sum([own.cost, reservation?.cost]) : null,
      }
    : (reservation ?? {});
  const notes = [
    ...lines(p, used, projection),
    ...lines(
      task,
      resources(
        other.filter((x) => x.task === c.taskId),
        unit,
      ),
      projection,
      c.taskId + ' ',
    ),
  ];
  return notes.length ? notes.join('。') + '，已暂停，请核对用量和预算' : null;
}
