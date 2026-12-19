// Offline worksheets contain observations only. Never resolve a worksheet ID as a
// file, an account, a command, an approval or a key in the user's database.
import { choose, integer, shape, slug, str } from '../dist/planner/schema.js';
import { monetary, units, sum } from './pricing.mjs';
import { totals } from './usage.mjs';
import { trialTime } from './time.mjs';
import { practicePair, practiceStats, unwrapTrials } from './practice.mjs';

const dimensions = [
  'materials',
  'upstream',
  'role',
  'instructions',
  'model',
  'effort',
  'entry',
  'speed',
  'thread',
  'handoff',
  'unit',
  'rates',
];
const outcomes = ['accepted', 'failed', 'pending', 'unknown'];
const sources = ['human', 'script', 'historical', 'simulation'];
const checked = (v, msg) => {
  if (!v) throw Error(msg);
};
function list(xs, name, max = 5000) {
  checked(Array.isArray(xs) && xs.length <= max, name + ' 必须是有界数组');
  return xs;
}
function id(v) {
  checked(slug(v, '本表编号') === v, '编号两端不能含空格');
  return v;
}
function unique(xs, name) {
  const index = new Map();
  for (const x of list(xs, name)) {
    const key = id(x.id);
    checked(!index.has(key), name + ' 编号重复');
    index.set(key, x);
  }
  return index;
}
function number(v, label, max = 1e12) {
  checked(Number.isFinite(v) && v >= 0 && v <= max, label + ' 请填写非负数，缺失时填 null');
  return v;
}
function bool(v) {
  checked(typeof v === 'boolean', '请使用布尔值');
  return v;
}
function interval(v) {
  checked(
    Array.isArray(v) && v.length === 2 && number(v[0], '起点') <= number(v[1], '终点'),
    '时间区间无效',
  );
}
function clock(t) {
  shape(t, ['received', 'ended', 'complete', 'periods'], '计时');
  for (const k of ['received', 'ended']) if (t[k] != null) number(t[k], k);
  if (t.ended != null) checked(t.received != null && t.ended >= t.received, '结束前须记录收到材料的时间');
  if (t.complete != null) bool(t.complete);
  for (const p of list(t.periods, '计时段', 50000)) {
    shape(p, ['phase', 'span', 'seconds', 'interrupted'], '计时段');
    choose(p.phase, ['preparation', 'operation', 'rework', 'acceptance', 'away'], '计时类别');
    if (p.interrupted != null) bool(p.interrupted);
    if (p.span != null) {
      interval(p.span);
      checked(p.seconds == null, '不能重复填写区间和补录秒数');
    } else number(p.seconds, '补录秒数');
    if (p.phase === 'away') checked(p.span && !p.interrupted, '离席必须有明确的起止区间');
  }
  return t;
}
function billing(x) {
  choose(x.unit, units, '计费单位');
  if (x.tokens != null) integer(x.tokens, 'Token', 0, 1e12);
  if (x.cost != null) {
    checked(monetary(x.unit), '仅 Token 和套餐不折算费用');
    number(x.cost, '费用');
  }
}
function attempt(a, seen, i) {
  shape(
    a,
    [
      'id',
      'sent',
      'status',
      'steps',
      'measured',
      'tokens',
      'requests',
      'unit',
      'cost',
      'costComplete',
      'firstPass',
      'score',
      'reviewScore',
      'severe',
      'reason',
      'wait',
      'waitSeconds',
      'retries',
      'cacheRead',
      'route',
    ],
    '尝试',
  );
  checked(!seen.has(id(a.id)), '尝试编号重复，请共用同一个步骤');
  seen.add(a.id);
  const started = bool(a.sent);
  choose(a.status, outcomes, '尝试状态');
  billing(a);
  integer(a.steps, '可见计量笔数', started ? 1 : 0, 1e7);
  integer(a.measured, '已计量笔数', 0, a.steps);
  if (a.requests != null) integer(a.requests, '请求数', started ? 1 : 0, 1e7);
  if (a.retries != null) integer(a.retries, '自动重试', 0, 1e7);
  if (a.cacheRead != null) integer(a.cacheRead, '缓存读取', 0, a.tokens ?? 1e12);
  for (const key of ['firstPass', 'severe', 'costComplete']) if (a[key] != null) bool(a[key]);
  for (const key of ['score', 'reviewScore']) if (a[key] != null) number(a[key], key, 100);
  if (a.route != null) {
    shape(a.route, ['model', 'effort', 'speed', 'thread', 'handoff', 'entry', 'rates'], '尝试条件');
    for (const v of Object.values(a.route)) if (v != null) str(v, '条件', 128);
  }
  if (a.reason != null)
    choose(
      a.reason,
      ['reasoning', 'implementation', 'format', 'coverage', 'materials', 'tool', 'other', 'transport'],
      '退回原因',
    );
  if (a.wait != null) {
    interval(a.wait);
    checked(
      a.waitSeconds == null || Math.abs(a.wait[1] - a.wait[0] - a.waitSeconds) < 0.02,
      '等待时间和区间不一致',
    );
  }
  if (a.waitSeconds != null) number(a.waitSeconds, '等待秒数');
  if (!started)
    checked(
      a.steps === 0 &&
        !a.requests &&
        !a.retries &&
        a.tokens == null &&
        a.cost == null &&
        a.wait == null &&
        a.waitSeconds == null &&
        ['pending', 'failed'].includes(a.status),
      '未发送不能有用量、回执或等待',
    );
  checked(a.cost == null || a.tokens != null, '尝试缺少用量，不能折算费用');
  checked(a.measured > 0 === (a.tokens != null), '用量与记录覆盖不一致');
  const coverage = started && a.measured === a.steps;
  const accepted = a.status === 'accepted';
  if (accepted) checked(typeof a.firstPass === 'boolean', '已验收尝试需注明首评是否通过');
  checked(!a.firstPass || (accepted && !a.severe && !a.reason), '首过与复核结果冲突');
  checked(
    !accepted || (!a.severe && !a.reason) || a.firstPass === false,
    '含退回或严重错误的原稿需明确修订通过',
  );
  checked(a.costComplete !== true || (coverage && a.cost != null), '费用覆盖不一致');
  return {
    ...a,
    started,
    first: i === 0,
    accepted,
    active: ['pending', 'unknown'].includes(a.status),
    failed: a.status === 'failed',
    unknown: a.status === 'unknown',
    feedback: { severe: a.severe },
    coverage,
    knownCost: a.cost ?? null,
    cost: coverage && a.costComplete !== false ? (a.cost ?? null) : null,
  };
}
function step(s, seen) {
  shape(s, ['id', 'kind', 'status', 'attempts'], '步骤');
  choose(s.kind, ['agent', 'manual', 'package', 'retired'], '步骤类型');
  const attempts = list(s.attempts, '步骤尝试').map((a, i) => attempt(a, seen, i));
  const last = attempts.at(-1);
  if (s.status != null) choose(s.status, [...outcomes, 'unstarted'], '当前验收');
  const status = s.status ?? last?.status ?? 'unstarted';
  // A newer receipt cannot resolve a previously abandoned attempt.
  if (s.kind === 'agent' && status === 'accepted') checked(last?.accepted, '受管步骤必须有已验收回执');
  if (s.kind === 'retired') checked(attempts.length, '历史步骤缺少尝试');
  const sent = attempts.filter((a) => a.started);
  return {
    id: s.id,
    kind: s.kind,
    status,
    attempts,
    sent,
    first:
      status === 'accepted' &&
      (s.kind !== 'agent' ? !attempts.length : attempts.length === 1 && last.firstPass === true),
  };
}
function references(keys, index, used, group) {
  const ids = list(keys, '引用', 5000);
  checked(new Set(ids).size === ids.length, '同一目标不能重复引用步骤或另计项');
  return ids.map((k) => {
    const x = index.get(id(k));
    checked(x, '引用的步骤或另计项不存在');
    if (!used.has(x)) used.set(x, new Set());
    used.get(x).add(group);
    return x;
  });
}
function goal(g, steps, extra, used, n) {
  shape(
    g,
    [
      'id',
      'sample',
      'phase',
      'source',
      'host',
      'method',
      'order',
      'criteria',
      'steps',
      'overhead',
      'package',
      'timing',
      'stop',
      'conditions',
      'experiment',
      'variant',
    ],
    '目标',
  );
  id(g.sample);
  id(g.criteria);
  choose(g.phase, ['practice', 'holdout', 'personal', 'historical'], '阶段');
  choose(g.host, ['codex', 'dsh'], '宿主');
  choose(g.method, ['manual', 'plugin', 'A', 'B', 'C'], '分组');
  choose(g.source, sources, '来源');
  choose(g.package, ['none', 'pending', 'accepted', 'failed'], '核包');
  choose(g.stop, ['open', 'finished', 'stopped', 'budget', 'missing', 'noReceipt'], '停止情况');
  integer(g.order, '顺序', 1);
  const experiment = choose(
    g.experiment ?? 'observed',
    ['observed', 'M0', 'M1', 'M2', 'M3', 'M4'],
    '对照',
  );
  if (g.conditions != null) {
    shape(g.conditions, dimensions, '对照条件');
    for (const value of Object.values(g.conditions)) if (value != null) str(value, '本地条件', 256);
  }
  if (g.variant != null) choose(g.variant, ['baseline', 'candidate'], '同流程对照组');
  const group = [experiment, g.phase, g.source, g.host, g.method, g.variant ?? ''].join('/');
  const work = references(g.steps, steps, used, group);
  const overhead = references(g.overhead ?? [], extra, used, group);
  const required = work.filter((s) => s.kind !== 'retired');
  checked(required.length > 0, '每个目标至少需要一个必要步骤');
  const attempts = work.flatMap((s) => s.attempts);
  const unresolved = attempts.some((a) => a.active) || work.some((s) => s.status === 'unknown');
  const started = attempts.length || required.some((s) => s.status !== 'unstarted');
  const success =
    required.every((s) => s.status === 'accepted') && ['none', 'accepted'].includes(g.package);
  const failed = required.some((s) => s.status === 'failed') || g.package === 'failed';
  const closed = ['stopped', 'budget', 'missing'].includes(g.stop);
  const timing = clock(g.timing ?? { periods: [] });
  let result = 'pending';
  if (!unresolved && g.stop !== 'noReceipt') {
    if (closed || failed) result = 'failed';
    else if (success)
      result =
        work.every((s) => s.first) && !timing.periods.some((p) => p.phase === 'rework')
          ? 'first'
          : 'revised';
    else if (
      !started &&
      timing.received == null &&
      !overhead.length &&
      !timing.periods.length &&
      g.package !== 'accepted'
    )
      result = 'unstarted';
  }
  if (timing.ended != null)
    checked(!['open', 'noReceipt'].includes(g.stop), '目标未结束不能填写结束时间');
  return {
    g,
    group,
    n,
    experiment,
    work,
    overhead,
    result,
    timing,
    attempts: attempts.filter((a) => a.started),
  };
}
function unitOf(entries) {
  return entries.length && entries.every((x) => x.unit === entries[0].unit) ? entries[0].unit : null;
}
function measure(rows, used, clocks) {
  const { host, source, phase, method } = rows[0].g;
  const work = [...new Set(rows.flatMap((r) => r.work))];
  const extra = [...new Set(rows.flatMap((r) => r.overhead))].filter((x) => x.allocation !== 'included');
  const attempts = work.flatMap((s) => s.attempts);
  const sent = attempts.filter((a) => a.started);
  const usage = totals(attempts);
  const time = trialTime(rows, sent);
  // Different files may both start at zero. Durations add, intervals cannot
  // be put on the same axis without a common, explicitly supplied origin.
  const independent = clocks && new Set(rows.map((r) => clocks.get(r.g.id))).size > 1;
  if (independent) {
    time.activeSeconds =
      time.knownActiveSeconds =
      time.waitUnionSeconds =
      time.knownWaitUnionSeconds =
        null;
    for (const key of Object.keys(time.phases)) time.phases[key] = null;
  }
  const counts = Object.fromEntries(
    ['unstarted', 'pending', 'failed', 'first', 'revised'].map((k) => [
      k,
      rows.filter((r) => r.result === k).length,
    ]),
  );
  const accepted = counts.first + counts.revised;
  const shared =
    [...work, ...extra].some((x) => used.get(x).size > 1) ||
    extra.some((x) => x.allocation === 'unknown');
  const missing = [];
  const unknownReceipts = sent.filter((x) => x.unknown).length;
  if (independent) missing.push('timeline');
  if (!accepted) missing.push('noAccepted');
  if (counts.pending) missing.push('pending');
  if (shared) missing.push('allocation');
  if (!usage.complete) missing.push('usage');
  const complete = !shared && !counts.pending && usage.complete;
  const per = (x) =>
    accepted && !shared && !counts.pending && x != null ? Number((x / accepted).toFixed(12)) : null;
  const known = (vs) => (vs.some(Number.isFinite) ? sum(vs.filter(Number.isFinite)) : null);
  const entries = [...sent, ...extra];
  const failedGoals = rows.filter((r) => r.result === 'failed');
  const failedWork = new Set(failedGoals.flatMap((r) => r.work));
  const failedExtra = new Set(failedGoals.flatMap((r) => r.overhead));
  const outcomesOverlap = rows.some(
    (r) =>
      r.result !== 'failed' &&
      (r.work.some((x) => failedWork.has(x)) || r.overhead.some((x) => failedExtra.has(x))),
  );
  const failedItems = [
    ...[...failedWork].flatMap((s) => s.sent),
    ...[...failedExtra].filter((x) => x.allocation !== 'included'),
  ];
  const failureSpend = {
    tokens:
      !shared &&
      !outcomesOverlap &&
      failedItems.length &&
      failedItems.every((x) => !x.started || (x.coverage && !x.unknown))
        ? sum(failedItems.map((x) => x.tokens))
        : null,
    cost:
      !shared && !outcomesOverlap && failedItems.length && monetary(unitOf(failedItems))
        ? sum(failedItems.map((x) => x.cost))
        : null,
    unit: unitOf(failedItems),
  };
  const seen = known(entries.map((x) => x.tokens));
  const tokens = complete && entries.length ? sum(entries.map((x) => x.tokens)) : null;
  const currencies = [...new Set(entries.map((a) => a.unit))];
  const unit = unitOf(entries);
  const costs = currencies.filter(monetary).map((u) => {
    const xs = entries.filter((a) => a.unit === u);
    return {
      unit: u,
      known: known(xs.map((x) => (x.started ? x.knownCost : x.cost))),
      complete: xs.filter((x) => x.cost != null).length,
      entries: xs.length,
    };
  });
  const cost = complete && monetary(unit) ? sum(entries.map((x) => x.cost)) : null;
  if (tokens == null && !missing.includes('usage')) missing.push('usage');
  if (cost == null) missing.push(currencies.length > 1 ? 'mixedUnits' : 'cost');
  if (time.activeSeconds == null) missing.push('active');
  if (time.elapsedSeconds == null) missing.push('elapsed');
  if (time.waitUnionSeconds == null) missing.push('waitUnion');
  const failures = sent.filter((a) => a.failed);
  const repeats = work.flatMap((s) => s.sent.slice(1));
  const reasons = {};
  for (const a of attempts) if (a.reason) reasons[a.reason] = (reasons[a.reason] ?? 0) + 1;
  const timing = {
    ...time,
    perAccepted: {
      active: per(time.activeSeconds),
      elapsed: per(time.elapsedSeconds),
      wait: per(time.waitSeconds),
      waitUnion: per(time.waitUnionSeconds),
    },
  };
  return {
    host,
    source,
    phase,
    method,
    ...(rows[0].g.variant ? { variant: rows[0].g.variant } : {}),
    experiment: rows[0].experiment,
    goals: rows.length,
    steps: work.filter((s) => s.kind !== 'retired').length,
    accepted,
    ...counts,
    starts: usage.starts,
    unknownReceipts,
    requests: host === 'codex' && sent.length ? null : usage.requests,
    cacheRead: known(sent.map((x) => x.cacheRead)),
    cacheMeasured: sent.filter((x) => x.cacheRead != null).length,
    retries: usage.retries,
    repeatedStarts: repeats.length,
    repeatTokens: known(repeats.map((a) => a.tokens)),
    failureSpend,
    failedStarts: usage.failed,
    failedTokens: known(failures.map((a) => a.tokens)),
    failureCost: monetary(unit) ? known(failures.map((a) => a.knownCost)) : null,
    returned: attempts.filter((a) => a.reason).length,
    reasons,
    severe: usage.severe,
    severityKnown: sent.filter((a) => a.severe != null).length,
    coverage: { measured: usage.measured, records: usage.steps, costs },
    unit,
    knownTokens: seen,
    tokens,
    cost,
    tokensPerAccepted: per(tokens),
    costPerAccepted: per(cost),
    missing,
    time: timing,
    results: rows.map((r) => ({
      goal: 'G' + r.n,
      order: r.g.order,
      result: r.result,
      stop: r.g.stop,
      package: r.g.package,
      steps: r.work.length,
      reviews: r.attempts.map((a) => ({
        firstPass: a.firstPass ?? null,
        score: a.score ?? null,
        reviewScore: a.reviewScore ?? null,
      })),
    })),
  };
}
function operationComparison(group, valid, stats) {
  const fixed = group.some((r) => stats.has(r.g.id));
  const operations = group.map((r) => {
    const t = trialTime([r], r.attempts);
    const stat = stats.get(r.g.id);
    return {
      order: r.g.order,
      method: r.g.method,
      activeSeconds: t.activeSeconds,
      elapsedSeconds: t.elapsedSeconds,
      reworkSeconds: t.phases.rework,
      ...(fixed
        ? {
            phaseSeconds: stat && !stat.issues.size ? stat.durations : null,
            exposure: stat?.detail?.exposure ?? null,
            materialVersion: stat?.detail?.materialVersion ?? null,
            corrections: stat?.detail?.corrections ?? null,
          }
        : {}),
      result: r.result,
    };
  });
  const timingComparable =
    valid &&
    operations.every((x) => ['first', 'revised'].includes(x.result) && Number.isFinite(x.activeSeconds));
  if (fixed)
    return {
      host: group[0].g.host,
      source: group[0].g.source,
      operations,
      ...practicePair(
        group.map((r) => r.g),
        stats,
        valid && operations.every((x) => ['first', 'revised'].includes(x.result)),
      ),
    };
  const seconds = (method) => operations.find((x) => x.method === method).activeSeconds;
  return {
    host: group[0].g.host,
    source: group[0].g.source,
    operations,
    timingComparable,
    pluginMinusManualSeconds: timingComparable
      ? Number((seconds('plugin') - seconds('manual')).toFixed(9))
      : null,
  };
}
function pairs(rows, stats) {
  const records = [];
  const axes = { M0: [], M1: ['model', 'effort'], M2: ['role'], M3: ['thread'], M4: ['handoff'] };
  for (const group of Map.groupBy(
    rows.filter((r) => r.experiment !== 'observed'),
    (r) => [r.g.host, r.g.phase, r.g.source, r.experiment, r.g.sample].join('/'),
  ).values()) {
    const [x, y] = group;
    const compatibleMethods =
      group.length === 2 &&
      (x.experiment === 'M0'
        ? [x, y].some((r) => r.g.method === 'manual') && [x, y].some((r) => r.g.method === 'plugin')
        : x.g.method === y.g.method &&
          x.g.variant != null &&
          y.g.variant != null &&
          x.g.variant !== y.g.variant);
    const complete =
      compatibleMethods &&
      x.g.order !== y.g.order &&
      x.g.criteria === y.g.criteria &&
      x.g.steps.length === y.g.steps.length &&
      (x.g.package === 'none') === (y.g.package === 'none') &&
      group.every(
        (r) =>
          ['first', 'revised', 'failed'].includes(r.result) &&
          dimensions.every((k) => r.g.conditions?.[k] != null),
      );
    const changed = complete ? dimensions.filter((k) => x.g.conditions[k] !== y.g.conditions[k]) : [];
    const matches =
      complete &&
      group.every((r) =>
        r.attempts.every(
          (a) =>
            a.unit === r.g.conditions.unit &&
            Object.entries(a.route ?? {}).every(([k, v]) => v === r.g.conditions[k]),
        ),
      );
    const valid =
      matches &&
      (x.experiment !== 'M3' || x.g.host === 'codex') &&
      changed.every((k) => axes[x.experiment].includes(k)) &&
      changed.length === (x.experiment === 'M0' ? 0 : 1);
    records.push({
      experiment: x.experiment,
      goals: group.map((r) => 'G' + r.n),
      complete,
      changed,
      comparable: valid,
      ...(x.experiment === 'M0' ? operationComparison(group, valid, stats) : {}),
    });
  }
  return records;
}
export function summarizeTrials(input, clocks, merged) {
  const { sheet, details } = unwrapTrials(input);
  shape(sheet, ['format', 'goals', 'steps', 'overhead'], '试验表');
  choose(sheet.format, ['agent-rolecast/trials-v2'], '格式');
  const goals = unique(sheet.goals, '目标'),
    steps = unique(sheet.steps, '步骤'),
    extra = unique(sheet.overhead ?? [], '另计项');
  const seen = new Set(),
    used = new Map();
  for (const [k, s] of steps) steps.set(k, step(s, seen));
  for (const x of extra.values()) {
    shape(x, ['id', 'unit', 'tokens', 'cost', 'allocation'], '另计用量');
    billing(x);
    choose(x.allocation, ['additional', 'included', 'unknown'], '分摊方式');
  }
  checked(goals.size > 0, '请填写目标');
  let refs = 0;
  for (const g of goals.values()) {
    for (const ref of list(g.steps, '必要步骤')) {
      refs += 1 + (steps.get(ref)?.attempts.length ?? 0);
      checked(refs <= 100000, '工作表过大，请按独立实验拆分');
    }
  }
  const rows = [...goals.values()].map((g, i) => goal(g, steps, extra, used, i + 1));
  checked(used.size === steps.size + extra.size, '存在未归属的用量或步骤');
  const stats = practiceStats(
    rows.map((r) => r.g),
    merged?.details ?? details,
    merged?.files,
  );
  for (const row of rows)
    if (stats.get(row.g.id)?.issues.size) row.timing = { ...row.timing, complete: false, ended: null };
  const groups = [...Map.groupBy(rows, (r) => r.group).values()].map((xs) => measure(xs, used, clocks));
  return {
    format: 'agent-rolecast/trials-summary-v2',
    goals: rows.length,
    groups,
    pairs: pairs(rows, stats),
    conclusion: '证据不足，未推断真实节省或质量变化',
  };
}
