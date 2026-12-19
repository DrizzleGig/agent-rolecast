// A local snapshot uses one SQLite read transaction. Imported v2 sheets never
// touch this ledger and their anonymous IDs have meaning only inside one file.
import { choose, integer, shape, str } from '../dist/planner/schema.js';
import { trialSheet } from '../panel/budget.mjs';
import { digest, ensure } from './contract.mjs';
import { recoveryIdentity } from './recovery.mjs';
import { trialClock } from './time.mjs';
import { observations } from './usage.mjs';
import { summarizeTrials } from './trials.mjs';
import { unwrapTrials } from './practice.mjs';

const maxPlans = 32;
const categories = ['main', 'planning', 'handoff', 'review', 'other'];
function checkCount(xs) {
  ensure(
    Array.isArray(xs) && xs.length >= 2 && xs.length <= maxPlans,
    'INPUT',
    '请选择 2 至 32 份方案或对照表',
  );
}
const shift = (v, delta) => (v == null ? v : Number((v + delta).toFixed(9)));
function assemble(parts) {
  const sheet = { format: 'agent-rolecast/trials-v2', goals: [], steps: [], overhead: [] };
  const clocks = new Map(),
    details = new Map(),
    files = new Map();
  let next = 0,
    sample = 0;
  for (const [i, part] of parts.entries()) {
    const names = new Map(),
      stepIds = new Map(),
      expenseIds = new Map();
    const seconds = part.offset ?? 0;
    const span = (xs) => xs.map((x) => shift(x, seconds));
    for (const x of part.sheet.steps) {
      const id = 'S' + (sheet.steps.length + 1);
      stepIds.set(x.id, id);
      sheet.steps.push({
        ...x,
        id,
        attempts: x.attempts.map((a) => ({
          ...a,
          id: 'A' + ++next,
          ...(a.wait ? { wait: span(a.wait) } : {}),
        })),
      });
    }
    for (const x of part.sheet.overhead ?? []) {
      const id = 'E' + (sheet.overhead.length + 1);
      expenseIds.set(x.id, id);
      sheet.overhead.push({ ...x, id });
    }
    for (const x of part.sheet.goals) {
      const id = 'G' + (sheet.goals.length + 1);
      if (part.details?.has(x.id)) details.set(id, part.details.get(x.id));
      files.set(id, i);
      clocks.set(id, part.offset == null ? 'file' + i : 'aligned');
      if (!names.has(x.sample)) names.set(x.sample, 'T' + ++sample);
      const timing = x.timing ?? { periods: [] };
      sheet.goals.push({
        ...x,
        id,
        sample: names.get(x.sample),
        steps: x.steps.map((k) => stepIds.get(k)),
        overhead: (x.overhead ?? []).map((k) => expenseIds.get(k)),
        timing: {
          ...timing,
          received: shift(timing.received, seconds),
          ended: shift(timing.ended, seconds),
          periods: timing.periods.map((p) => (p.span ? { ...p, span: span(p.span) } : { ...p })),
        },
      });
    }
  }
  return { sheet, clocks, context: { details, files } };
}

// Return an aggregate only. User-supplied conditions, route names and sample
// identifiers may contain private text and must not be forwarded into reports.
export function combineTrials(sheets, { offsets, distinct = false, separateExtras = false } = {}) {
  checkCount(sheets);
  if (offsets !== undefined)
    ensure(
      Array.isArray(offsets) &&
        offsets.length === sheets.length &&
        offsets.every((x) => Number.isFinite(x) && x >= 0 && x <= 1e10),
      'INPUT',
      '每份表需要一个非负的相对秒数',
    );
  const seen = new Set();
  const parts = sheets.map((input, i) => {
    summarizeTrials(input);
    const { sheet, details } = unwrapTrials(input);
    const fingerprint = digest(sheet);
    ensure(
      distinct || !seen.has(fingerprint),
      'INPUT',
      '存在相同的脱敏表。核对确为不同方案后才可使用 --distinct',
    );
    seen.add(fingerprint);
    return { sheet, details, offset: offsets?.[i] };
  });
  const { sheet, clocks, context } = assemble(parts);
  if (
    !separateExtras &&
    parts.filter((p) => p.sheet.overhead?.some((x) => x.allocation !== 'included')).length > 1
  )
    for (const item of sheet.overhead) if (item.allocation === 'additional') item.allocation = 'unknown';
  return {
    ...summarizeTrials(sheet, clocks, context),
    files: parts.length,
    timeline: offsets ? 'aligned' : 'independent',
  };
}

function parent(engine, id) {
  const record = engine.one(
    "SELECT detail FROM journal WHERE plan=? AND action='recovery-source' ORDER BY seq LIMIT 1",
    id,
  );
  return record ? JSON.parse(record.detail) : null;
}
export function portfolioList(engine) {
  return engine.tx(
    () =>
      engine.all('SELECT id,rev,tick FROM plans ORDER BY rowid DESC').map(({ id, rev, tick }) => {
        const doc = engine.doc(id, rev);
        return {
          id,
          rev,
          tick,
          goal: doc.goal,
          host: doc.host.host,
          original: parent(engine, id)?.original ?? null,
          extra: doc.source.budget?.overhead ?? {},
          unit: doc.source.budget?.unit ?? 'tokens',
        };
      }),
    false,
  );
}
function snapshot(engine, input) {
  shape(input, ['id', 'rev', 'tick'], '所选方案');
  const { doc, tick } = engine.current(str(input.id, '方案编号', 128), integer(input.rev, '修订'));
  ensure(input.tick === tick, 'PLAN_STALE', '运行或授权状态已变化，请重新选择方案');
  const rows = doc.rows.map((r) => ({ ...r, state: engine.status(doc, r).state }));
  const policy = doc.source.budget ?? {};
  const plan = {
    ...doc,
    tick,
    rows,
    usage: observations(engine, doc.id),
    budgetSummary: { policy, unit: policy.unit ?? 'tokens' },
  };
  const clock = trialClock(engine, plan);
  return {
    doc,
    rows,
    origin: clock.origin,
    sheet: trialSheet(plan, clock),
    parent: parent(engine, doc.id),
    categories: Object.keys(policy.overhead ?? {}),
  };
}

// Follow only pairs of matching local recovery events. An old pending row can
// be replaced, never a newly claimed row or an unresolved dispatch.
function link(engine, parts, sheet, required) {
  const byId = new Map(parts.map((p, i) => [p.doc.id, i]));
  const roots = new Map(),
    moved = new Map();
  const stepsById = new Map(sheet.steps.map((s) => [s.id, s]));
  if (required)
    for (const part of parts) {
      for (const r of engine.all(
        "SELECT detail FROM journal WHERE plan=? AND action='recovery-created'",
        part.doc.id,
      )) {
        const i = byId.get(JSON.parse(r.detail).target);
        if (i !== undefined)
          ensure(
            parts[i].parent?.original === part.doc.id,
            'PLAN_STALE',
            '缺少对应的重建来源记录，请分开核对',
          );
      }
    }
  let links = 0;
  for (const [index, child] of parts.entries()) {
    if (!child.parent) continue;
    const prior = byId.get(child.parent.original);
    if (prior === undefined) {
      ensure(!required, 'INPUT', '请同时选择重建前的原方案，或选择按独立方案核算');
      continue;
    }
    links++;
    if (!required) continue;
    const original = parts[prior];
    const matches = engine
      .all("SELECT detail FROM journal WHERE plan=? AND action='recovery-created'", original.doc.id)
      .map((r) => JSON.parse(r.detail))
      .filter((x) => x.target === child.doc.id);
    ensure(
      matches.length === 1 &&
        child.parent.rev === original.doc.revision &&
        child.doc.host.host === original.doc.host.host &&
        child.doc.host.live === original.doc.host.live,
      'PLAN_STALE',
      '重建关系或原方案版本已变化，不能自动合并',
    );
    const stamps = Object.entries(matches[0].stamps ?? {});
    ensure(stamps.length, 'INPUT', '缺少重建工作单记录');
    const initial = engine.doc(child.doc.id, 1);
    const source = original.doc;
    ensure(
      child.doc.id ===
        recoveryIdentity(
          source.scope,
          source.id,
          source.revision,
          initial.host.binding,
          stamps.map(([id]) => id),
        ).target &&
        initial.goal === source.goal &&
        child.doc.goal === initial.goal &&
        digest(child.doc.source.draft.tasks) === digest(initial.source.draft.tasks),
      'PLAN_STALE',
      '重建后的工作范围已变化，请按独立方案核算',
    );
    for (const [task, stamp] of stamps) {
      const n = original.rows.findIndex((r) => r.id === task && r.stamp === stamp);
      ensure(
        n !== -1 &&
          child.rows.some((r) => r.id === task) &&
          ['pending', 'failed', 'cancelled', 'quarantined', 'revoked', 'invalidated', 'expired'].includes(
            original.rows[n].state,
          ),
        'PLAN_STALE',
        '已迁工作项发生变化，不能自动合并',
      );
      const sid = sheet.goals[prior].steps[n];
      ensure(!moved.has(sid), 'INPUT', '同一工作项有多个去向');
      const destination = sheet.goals[index].steps[child.rows.findIndex((r) => r.id === task)];
      const s = stepsById.get(sid);
      moved.set(sid, destination);
      ensure(
        !s.attempts.some((a) => ['pending', 'unknown'].includes(a.status)),
        'NOT_READY',
        '仍有未决尝试，请先对账',
      );
    }
    roots.set(index, prior);
  }
  if (!required || !links) return links;
  const groups = Map.groupBy(
    sheet.goals.map((_, i) => i),
    (i) => {
      const visited = new Set();
      while (roots.has(i)) {
        ensure(!visited.has(i), 'INPUT', '重建关系存在循环');
        visited.add(i);
        i = roots.get(i);
      }
      return i;
    },
  );
  // A retry on a new binding is still the next attempt of the same step.
  // Walk chains in original order, independent of the order of selections.
  const targets = new Set(moved.values());
  for (const id of moved.keys()) {
    if (targets.has(id)) continue;
    let current = id;
    const history = [];
    while (moved.has(current)) {
      history.push(...stepsById.get(current).attempts);
      current = moved.get(current);
    }
    const active = stepsById.get(current);
    active.attempts = [...history, ...active.attempts];
  }
  sheet.steps = sheet.steps.filter((s) => !moved.has(s.id));
  sheet.goals = [...groups].map(([root, ids]) => {
    const goal = sheet.goals[root];
    if (ids.length === 1) return goal;
    const entries = ids.map((i) => sheet.goals[i]);
    const steps = entries.flatMap((g) => g.steps).filter((k) => !moved.has(k));
    const active = sheet.steps.filter((s) => steps.includes(s.id) && s.kind !== 'retired');
    const checks = active.filter((s) => s.kind === 'package');
    return {
      ...goal,
      steps,
      overhead: [...new Set(entries.flatMap((g) => g.overhead))],
      package: !checks.length
        ? 'none'
        : checks.every((s) => s.status === 'accepted')
          ? 'accepted'
          : checks.some((s) => s.status === 'failed')
            ? 'failed'
            : 'pending',
      stop: active.every((s) => s.status === 'accepted')
        ? 'finished'
        : entries.some((g) => g.stop === 'stopped')
          ? 'stopped'
          : 'open',
      // Separate plan clocks do not prove a continuous end-to-end observation.
      timing: {
        complete: false,
        received: null,
        ended: null,
        periods: entries.flatMap((g) => g.timing.periods),
      },
    };
  });
  return links;
}
function expenses(parts, sheet, policy) {
  shape(policy, categories, '另计口径');
  const repeated = [];
  for (const category of categories) {
    const refs = parts.flatMap((p, i) => {
      const slot = p.categories.indexOf(category);
      if (slot < 0) return [];
      const g = sheet.goals[i];
      return [{ g, slot, item: sheet.overhead.find((x) => x.id === g.overhead[slot]) }];
    });
    if (!refs.length) continue;
    const mode = choose(
      policy[category] ?? (refs.length > 1 ? 'unknown' : 'additional'),
      ['included', 'shared', 'additional', 'unknown'],
      '另计方式',
    );
    if (refs.length > 1) repeated.push({ category, mode, count: refs.length });
    if (mode !== 'shared') {
      for (const r of refs) r.item.allocation = mode;
      continue;
    }
    const first = refs[0].item;
    for (const r of refs.slice(1)) {
      ensure(
        ['tokens', 'cost', 'unit'].every((k) => first[k] === r.item[k]),
        'INPUT',
        '共用另计项的单位与金额必须相同，请核实分摊',
      );
      r.g.overhead[r.slot] = first.id;
      sheet.overhead = sheet.overhead.filter((x) => x !== r.item);
    }
  }
  return repeated;
}
export function portfolio(engine, spec) {
  shape(spec, ['plans', 'recovery', 'expenses'], '跨方案统计');
  checkCount(spec.plans);
  ensure(
    new Set(spec.plans.map((p) => p.id)).size === spec.plans.length,
    'INPUT',
    '请勿重复选择同一个方案',
  );
  const together = choose(spec.recovery, ['together', 'separate'], '重建统计方式') === 'together';
  return engine.tx(() => {
    const parts = spec.plans.map((p) => snapshot(engine, p));
    const earliest = Math.min(...parts.map((p) => p.origin ?? Infinity));
    for (const part of parts) part.offset = part.origin == null ? 0 : (part.origin - earliest) / 1000;
    const { sheet } = assemble(parts);
    const repeated = expenses(parts, sheet, spec.expenses ?? {});
    const links = link(engine, parts, sheet, together);
    sheet.goals.forEach((g, i) => {
      g.id = 'G' + (i + 1);
      g.sample = 'T' + (i + 1);
    });
    return { sheet, summary: summarizeTrials(sheet), links, repeated, plans: parts.length };
  }, false);
}
