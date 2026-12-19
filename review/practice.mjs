// Shared by the standalone page and the offline reader. Only fixed-reply
// exercises require continuous, sequential phases. Ordinary tasks may overlap.
import { shape, integer, choose } from '../dist/planner/schema.js';

export const evaluationFormat = 'agent-rolecast/evaluation-v1';
export const fields = ['role', 'model', 'effort'];
export const actions = ['accept', 'format', 'evidence', 'reconcile'];
export function emptyCorrections() {
  return {
    checks: 0,
    ...Object.fromEntries(fields.map((k) => [k, { empty: 0, mismatch: 0 }])),
    disposition: Object.fromEntries(actions.map((k) => [k, 0])),
  };
}
export const isPractice = (g) =>
  g.experiment === 'M0' &&
  (g.criteria === 'disposition-v1' || ['offline-codex', 'offline-dsh'].includes(g.conditions?.entry));
export const timingMessages = {
  order: '两轮须分别标记为第一轮和第二轮，并按此顺序操作',
  conditions: '任务、条件或操作方式无法配对',
  incomplete: '没有完整的起止记录',
  unfinished: '本轮未完成验收',
  interrupted: '计时曾中断',
  unlocated: '缺少明确区间',
  overlap: '本轮计时段重叠或倒序',
  gap: '计时段之间有空档',
  coverage: '计时未完整覆盖本轮',
  missingStage: '缺少准备、分工或验收阶段',
  stageOrder: '阶段顺序异常',
  away: '离席后没有回到原阶段',
  roundOverlap: '不同轮次的计时区间重叠',
  corrections: '纠正统计与返工记录不符',
};
function requireValue(ok, label) {
  if (!ok) throw Error(label);
}
function checkDetails(d, g) {
  shape(d, ['goal', 'materialVersion', 'exposure', 'corrections'], '练习记录');
  integer(d.materialVersion, '题目版本', 1, 1);
  choose(d.exposure, ['new', 'repeat', 'unknown'], '见题情况');
  requireValue(
    isPractice(g) &&
      g.criteria === 'disposition-v1' &&
      g.phase === 'practice' &&
      g.conditions?.entry === 'offline-' + g.host,
    '仅支持固定回包练习的扩展记录',
  );
  const c = shape(d.corrections, ['checks', ...fields, 'disposition'], '纠正统计');
  integer(c.checks, '分工纠正次数', 0, 50000);
  let count = 0;
  for (const key of fields) {
    const f = shape(c[key], ['empty', 'mismatch'], '纠正类别');
    const n = integer(f.empty, '漏填', 0) + integer(f.mismatch, '不一致', 0);
    requireValue(n <= c.checks * g.steps.length, '字段纠正次数超出范围');
    count += n;
  }
  requireValue(count >= c.checks, '分工纠正缺少原因');
  const decisions = shape(c.disposition, actions, '处置类别');
  for (const key of actions) integer(decisions[key], '处置纠正次数', 0, 50000);
}
// Keep the embedded v2 object byte-for-byte usable by older readers.
export function unwrapTrials(input) {
  const details = new Map();
  if (input?.format !== evaluationFormat) return { sheet: input, details };
  const { sheet, details: rows } = shape(input, ['format', 'sheet', 'details'], '练习扩展表');
  requireValue(
    sheet?.format === 'agent-rolecast/trials-v2' &&
      Array.isArray(sheet.goals) &&
      Array.isArray(rows) &&
      rows.length === sheet.goals.length &&
      rows.length <= 5000,
    '扩展记录与目标数不符',
  );
  const goals = new Map(sheet.goals.map((g) => [g.id, g]));
  for (const row of rows) {
    const g = goals.get(row?.goal);
    requireValue(g && !details.has(g.id), '纠正记录重复或无对应目标');
    checkDetails(row, g);
    details.set(g.id, row);
  }
  return { sheet, details };
}

const round = (x) => Number(x.toFixed(9));
const phases = ['preparation', 'operation', 'setupCorrection', 'acceptance', 'reviewCorrection'];
function inspect(g, detail) {
  const t = g.timing ?? {},
    issues = new Set(),
    durations = Object.fromEntries(phases.map((k) => [k, 0]));
  const bounded = Number.isFinite(t.received) && Number.isFinite(t.ended);
  if (!bounded || !t.complete) issues.add('incomplete');
  if (g.stop !== 'finished') issues.add('unfinished');
  if (g.order !== 1 && g.order !== 2) issues.add('order');
  if (
    g.criteria !== 'disposition-v1' ||
    g.phase !== 'practice' ||
    g.conditions?.entry !== 'offline-' + g.host
  )
    issues.add('conditions');
  let cursor = t.received,
    prior = null,
    away = false,
    review = false,
    setupErrors = 0,
    reviewErrors = 0;
  const seen = new Set();
  for (const p of t.periods ?? []) {
    if (p.interrupted) issues.add('interrupted');
    if (!p.span) {
      issues.add('unlocated');
      continue;
    }
    const [start, end] = p.span;
    if (prior === null && start !== t.received) issues.add('coverage');
    if (start !== cursor) issues.add(start < cursor ? 'overlap' : 'gap');
    cursor = end;
    if (p.phase === 'away') {
      if (!prior || away) issues.add('away');
      away = true;
      continue;
    }
    if (away) {
      if (p.phase !== prior) issues.add('away');
    } else if (p.phase === 'preparation') {
      if (prior !== null) issues.add('stageOrder');
    } else if (p.phase === 'operation') {
      if (prior !== 'preparation') issues.add('stageOrder');
    } else if (p.phase === 'acceptance') {
      if (review || !['operation', 'rework'].includes(prior)) issues.add('stageOrder');
      review = true;
    } else if (p.phase === 'rework') {
      if (!['operation', 'acceptance', 'rework'].includes(prior)) issues.add('stageOrder');
      if (review) reviewErrors++;
      else setupErrors++;
    }
    const key = p.phase === 'rework' ? (review ? 'reviewCorrection' : 'setupCorrection') : p.phase;
    durations[key] += end - start;
    seen.add(p.phase);
    prior = p.phase;
    away = false;
  }
  if (away) issues.add('away');
  if (cursor !== t.ended) issues.add('coverage');
  if (['preparation', 'operation', 'acceptance'].some((k) => !seen.has(k) || durations[k] <= 0))
    issues.add('missingStage');
  if (detail && g.order === 2 && detail.exposure !== 'repeat') issues.add('order');
  if (detail && !issues.has('interrupted')) {
    const { corrections: c } = detail;
    if (
      c.checks !== setupErrors ||
      Object.values(c.disposition).reduce((a, b) => a + b, 0) !== reviewErrors
    )
      issues.add('corrections');
  }
  for (const key of phases) durations[key] = round(durations[key]);
  return { issues, durations, detail };
}
export function practiceStats(goals, details = new Map(), files = new Map()) {
  const stats = new Map();
  const selected = goals.filter(isPractice);
  for (const g of selected) stats.set(g.id, inspect(g, details.get(g.id)));
  // A single exercise export has one local timeline, including its other
  // questions. Files in a multi-export report have independent histories.
  for (const set of Map.groupBy(selected, (g) => files.get(g.id)).values()) {
    let last;
    for (const g of set
      .filter((x) => Number.isFinite(x.timing?.received) && Number.isFinite(x.timing?.ended))
      .sort((a, b) => a.timing.received - b.timing.received)) {
      if (last && g.timing.received < last.timing.ended) {
        stats.get(last.id).issues.add('roundOverlap');
        stats.get(g.id).issues.add('roundOverlap');
      }
      if (!last || g.timing.ended > last.timing.ended) last = g;
    }
  }
  return stats;
}

export function practicePair(goals, stats, compatible) {
  const issues = new Set(goals.flatMap((g) => [...(stats.get(g.id)?.issues ?? ['conditions'])]));
  const first = goals.find((g) => g.order === 1),
    second = goals.find((g) => g.order === 2);
  const manual = goals.find((g) => g.method === 'manual'),
    plugin = goals.find((g) => g.method === 'plugin');
  if (!first || !second || goals.length !== 2 || first.timing?.received > second.timing?.received)
    issues.add('order');
  if (!compatible || !manual || !plugin) issues.add('conditions');
  const ok = issues.size === 0;
  const diff = ok
    ? Object.fromEntries(
        phases.map((key) => [
          key,
          round(stats.get(plugin.id).durations[key] - stats.get(manual.id).durations[key]),
        ]),
      )
    : null;
  return {
    timingComparable: ok,
    timingIssues: [...issues],
    orderEffectPossible: true,
    phaseDeltaSeconds: diff,
    pluginMinusManualSeconds: ok ? round(Object.values(diff).reduce((a, b) => a + b, 0)) : null,
  };
}
