import { readJSON, canonical } from '../review/json.mjs';
import { courses, subjects, baselines, materialBanks } from './lessons.mjs';
import { intervals } from './intervals.mjs';
import { summarizeStudy, mergeStudies, stages, stagesV2, isStudy } from './study.mjs';

export function parseSheet(raw) {
  const data = readJSON(raw);
  if (!isStudy(data)) throw Error('请选择完整面板评测原表 v1 至 v4');
  summarizeStudy(data);
  return data;
}
export function verifySheets(raws, current) {
  if (![1, 2].includes(raws.length)) throw Error('一次请选择一至两份原表');
  const tables = raws.map(parseSheet);
  const reports = tables.length === 1 ? [summarizeStudy(tables[0])] : mergeStudies(tables).reports;
  return reports.map((report, i) => ({
    report,
    matched: !!current && canonical(tables[i]) === canonical(current),
  }));
}
export const seconds = (ms, sign = false) =>
  ms == null ? '未知' : (sign && ms > 0 ? '+' : '') + (ms / 1000).toFixed(3) + ' 秒';
const method = { panel: '面板', manual: '手选', compact: '快速核对', full: '完整核对' };
const exposure = { unknown: '见题不确定', new: '首次见题', repeat: '已见题' };
const names = { role: '人设错配', effort: '档位错配', transfer: '额外传文', clean: '正确对照' };
const experience = { first: '首次使用', returning: '再次使用', unknown: '使用经历未知' };
const detail = (labels, values, sign = false) =>
  Object.entries(labels)
    .map(([k, name]) => name + ' ' + seconds(values[k], sign))
    .join(' · ');
export function largestIncrease(report) {
  const entries = report.comparisons
    .filter((c) => c.paired && c.panelMinusManualMs > 0)
    .flatMap((c) =>
      Object.entries(c.intervalDeltaMs)
        .filter(([k, n]) => k !== 'finish' && n > 0)
        .map(([k, n]) => ({ topic: c.topic, interval: k, ms: n })),
    );
  return entries.sort((a, b) => b.ms - a.ms)[0] ?? null;
}
function timing(r) {
  return `总历时 ${seconds(r.wallMs)} · 记录 ${seconds(r.recordedMs)} · 离席 ${seconds(r.awayMs)} · 接口 ${seconds(r.interfaceMs)} · 未核实 ${seconds(r.unobservedMs)}`;
}
function operationLines(r) {
  const op = r.operations;
  if (!op) return [];
  const c = op.counts,
    familiarity = { first: '首次练习该题型', repeat: '已练过该题型', unknown: '题型熟悉度未知' };
  return [
    familiarity[r.familiarity] +
      ' · 切至后台 ' +
      c.background +
      ' · 无操作超时 ' +
      c.timeout +
      (r.done && r.issues.includes('interrupted') ? ' · 已完成但计时中断，仅保留操作' : ''),
    r.method === 'manual'
      ? '接收来源未选 ' + c.emptyReceive + ' · 选错 ' + c.differentReceive
      : '下拉选补证 ' +
        c.listMaterials +
        ' · 取消补证 ' +
        c.cancelMaterials +
        ' · 定位 ' +
        c.locate +
        ' · 调整勾选 ' +
        c.pick +
        ' · 直接核对 ' +
        c.direct +
        ' · 切至完整 ' +
        c.switchFull,
    ...op.starts.map((s) => {
      const keys = {
        availableMs: '可操作',
        locateMs: '定位',
        pickMs: '选中',
        openMs: '打开核对',
        shownMs: '核对回执',
        confirmMs: '点击确认',
        approvedMs: '签发',
        sendMs: '提交',
      };
      const points = Object.entries(keys)
        .filter(([k]) => s[k] != null)
        .map(([k, v]) => v + ' ' + seconds(s[k]));
      return (
        '第 ' +
        s.step +
        ' 项 · ' +
        { ready: '读题结束', accept: '前项验收', return: '按约退回' }[s.reason] +
        '起算' +
        (s.preApproved ? ' · 已有许可' : '') +
        ' · ' +
        (points.join(' / ') || '无有效节点时长')
      );
    }),
    ...op.receipts.map(
      (x) =>
        '第 ' +
        x.step +
        ' 项 · 第 ' +
        x.attempt +
        ' 份 · ' +
        (x.missing ? '缺件' : '完整') +
        ' · 首次处置' +
        (x.firstCorrect == null ? '未记录' : x.firstCorrect ? '正确' : '受阻') +
        ' · 回包后 ' +
        seconds(x.firstMs) +
        ' · 查看后 ' +
        seconds(x.afterOpenMs),
    ),
  ];
}
function rowText(r, i) {
  const c = r.counts,
    e = r.errors,
    s = r.intervals?.inspection,
    f = r.fieldErrors;
  return [
    `${i + 1}. ${names[r.fault] ?? courses[r.topic]} · ${method[r.style ?? r.method]} · 材料${r.example != null ? '甲乙丙丁'[r.example] : r.variant ? '乙' : '甲'} · ${exposure[r.exposure]} · ${!r.done ? '提前结束' : r.issues.length ? '计时无效' : '完成'} ${seconds(r.activeMs)}`,
    timing(r),
    ...operationLines(r),
    `核对 ${c.reviews} · 确认 ${c.approvals} · 提交 ${c.submissions} · 原号对账 ${c.reconciled} · 按约退回 ${c.returns} · 验收 ${c.accepted}`,
    `错误次数　分工 ${e.assignment} · 处置 ${e.disposition} · 恢复 ${e.recovery} · 调整 ${e.edit} · 误确认尝试 ${e.blind}`,
    r.actions &&
      `受阻明细　误点验收 ${r.actions.wrongAccept} · 退回不符 ${r.actions.wrongReturn} · 提交中重复点击 ${r.actions.repeatSubmit} · 交接不符 ${r.actions.wrongHandoff} · 选择补证入口 ${r.actions.chooseMaterials}`,
    r.method === 'manual' &&
      (f
        ? `分工错误　人设 ${f.person} · 模型 ${f.model} · 档位 ${f.effort} · 接收范围 ${f.receive} · 沿用组合 ${r.reusedSteps.length} 项`
        : '旧表字段细分未知'),
    r.intervals && detail(intervals, r.intervals.ms),
    s &&
      `回包至首次打开 ${seconds(s.untilOpen)} · 打开至处置 ${seconds(s.openToDecision)}${r.intervals.overlap ? ' · 穿插核对，区间可能混合' : ''}`,
    r.phaseMs && '阶段记录　' + detail(f ? stagesV2 : stages, r.phaseMs),
    r.fault &&
      `首次调整 ${seconds(r.recognizedMs)} · 恢复到确认 ${seconds(r.restoreMs)}${r.falseAlarm ? ' · 误改正确对照' : ''}`,
  ]
    .filter(Boolean)
    .join('\n');
}
// A single deterministic rendering for screen, copied/saved text and CLI.
export function reportParts(r) {
  const total = r.totals,
    top = largestIncrease(r),
    config = r.configuration;
  const source = r.source === 'script' ? '脚本回归，仅供诊断' : '真人练习（按表内标记）';
  const meta = `${r.host.toUpperCase()} · ${source} · ${courses[r.course]} · ${baselines[r.baseline]}${r.bank ? ' · ' + materialBanks[r.bank] : ''} · ${r.inputFormat.slice(-2)}${r.build ? ' · ' + r.build + ' · ' + r.session : ' · 构建版本未知'}`;
  const quick = r.quickComparison;
  const title = r.diagnostic
    ? `独立诊断 · 完成 ${r.completed} / ${r.planned} 轮`
    : `完成 ${r.completed} / ${r.planned} 轮 · 可比 ${quick ? Number(quick.paired) : (total?.pairs ?? 0)} 组`;
  const strict = r.quality?.strictTotals;
  const compatible = r.build ? r.compatibilityTotals : total;
  const pairCheck = (t) =>
    t ? `${t.pairs} 组，手选 ${seconds(t.manualMs)}，面板 ${seconds(t.panelMs)}` : '无有效配对';
  const audit =
    !quick && !r.diagnostic && r.course !== 'audit'
      ? `严格核对 ${pairCheck(strict)} · 兼容口径 ${pairCheck(compatible)}`
      : '';
  // Describe individual blocked receipts even when no pair qualifies. Never infer a time saving.
  const blocked = r.quality?.rounds
    .flatMap((x, i) => x.receipts.filter((d) => d.mistakes).map((d) => ({ row: r.rounds[i], d })))
    .sort((a, b) => b.d.mistakes - a.d.mistakes || (b.d.ms ?? 0) - (a.d.ms ?? 0))[0];
  const highlight = blocked
    ? `处置受阻最多的单份回执　${courses[blocked.row.topic]} · ${method[blocked.row.style ?? blocked.row.method]} · ${String.fromCharCode(64 + blocked.d.step)} 第 ${blocked.d.attempt} 份 · ${blocked.d.mistakes} 次。回包到处置 ${seconds(blocked.d.ms)}${blocked.d.overlap ? '，含穿插核对' : ''}。`
    : '';
  const detailRows = r.rounds.map((row, i) => {
    const q = r.quality?.rounds[i];
    if (!q) return rowText(row, i);
    return [
      rowText(row, i),
      ...q.warnings.map((x) => '严格核对排除 · ' + x),
      ...q.receipts.map(
        (d) =>
          `第 ${d.step} 项 · 第 ${d.attempt} 份回执 · ${d.result === 'return' ? '按约退回' : '验收'} · ${seconds(d.ms)}${row.method === 'panel' ? ' · 回包至打开 ' + seconds(d.toOpenMs) + ' · 打开至处置 ' + seconds(d.afterOpenMs) : ''} · 处置受阻 ${d.mistakes} 次${d.overlap ? ' · 穿插其他核对' : ''}`,
      ),
      ...q.choices
        .filter((c) => c.shown || c.modified || c.restored)
        .map(
          (c) =>
            `第 ${c.step} 项 · ${c.shown ? '已预填组合' : '未预填组合'}${c.modified === null ? ' · 改选情况未知' : (c.direct ? ' · 直接沿用' : '') + (c.modified ? ' · 改选过' : '') + (c.restored ? ' · 恢复过' : '')}`,
        ),
    ].join('\n');
  });
  const quickText = quick
    ? quick.paired
      ? `完整核对 ${seconds(quick.fullMs)} · 快速核对 ${seconds(quick.compactMs)} · 快速减完整 ${seconds(quick.compactMinusFullMs, true)}`
      : '不比较 · ' + quick.reasons.join('、')
    : null;
  const timingIssue = `计时异常 ${r.rounds.filter((x, i) => x.issues.some((k) => k !== 'stopped') || r.quality?.rounds[i]?.receipts.some((d) => d.ms === 0 || d.afterOpenMs === 0)).length} 轮`;
  const headline = title + ' · ' + timingIssue;
  const corrections = ['manual', 'panel'].flatMap((k) => {
    const rows = r.rounds.filter((x) => x.method === k);
    if (!rows.length) return [];
    const count = (key) => rows.reduce((n, row) => n + row.errors[key], 0);
    return [
      `${method[k]}已记录　按约退回 ${rows.reduce((n, row) => n + row.counts.returns, 0)} · 分工错误 ${count('assignment')} · 处置误判 ${count('disposition')} · 错误恢复尝试 ${count('recovery')} · 误确认尝试 ${count('blind')} · 调整错误 ${count('edit')}`,
    ];
  });
  const finding = total
    ? top
      ? `净增时题组中最大正差额（不含收尾）　${subjects[top.topic]} / ${intervals[top.interval]} ${seconds(top.ms, true)}`
      : r.comparisons.some((c) => c.paired && c.panelMinusManualMs > 0)
        ? '有净增时题组，仅收尾增加'
        : '可比题组未见净增时'
    : null;
  const percent = total
    ? (total.deltaPercent > 0 ? '+' : '') + total.deltaPercent.toFixed(1) + '%'
    : null;
  const included = total?.topics.map((t) => subjects[t]).join('、');
  const stats = total
    ? `${included}　手选 ${seconds(total.manualMs)} · 面板 ${seconds(total.panelMs)} · 面板减手选 ${seconds(total.deltaMs, true)}（${percent}）`
    : null;
  const context = [
    audit,
    quickText,
    quick?.paired && detail(intervals, quick.intervalDeltaMs, true),
    total && '可比组区间合计差　' + detail(intervals, total.intervalDeltaMs, true),
    ...(r.diagnostic ?? []).map(
      (x) =>
        method[x.method] +
        ' · 有效计时 ' +
        x.timed +
        '/' +
        x.rounds +
        ' 轮 · 完成但中断 ' +
        x.completedInterrupted +
        ' · 初稿缺件 ' +
        x.missing +
        ' / 完整 ' +
        x.complete +
        ' · 首判正确 ' +
        x.firstCorrect +
        '/' +
        x.decisions +
        ' · 误验受阻 ' +
        x.blockedAccept +
        ' · 退回受阻 ' +
        x.blockedReturn +
        ' · 实际误放 ' +
        x.passedMissing +
        ' · 实际误退 ' +
        x.returnedComplete +
        ' · 尝试重发 ' +
        x.resendAttempts +
        ' · 提交 ' +
        x.submitted +
        ' · 原号对账 ' +
        x.reconciled,
    ),
    ...corrections,
    r.course === 'audit' ? '独立推荐核验，不作手选比较。' : '推荐核验另做，无法据此判断错配发现率。',
    `${experience[r.experience]} · ${method[r.first]}先行 · 排列${r.variant ? '乙' : '甲'} · 题序 ${r.rotation + 1}`,
    quick
      ? `宿主熟悉 ${seconds(config.probeMs)} · 设置 ${seconds(config.settingsMs)} · 热身 ${quick.warmup.map((w) => method[w.style] + ' ' + seconds(w.activeMs)).join('、')}`
      : `宿主熟悉 ${seconds(config.probeMs)}（答错 ${config.errors.probe} 次） · 设置 ${seconds(config.settingsMs)} · 手选热身 ${seconds(r.manualWarmup?.activeMs)} · 面板热身 ${seconds(r.warmup?.activeMs)}`,
  ]
    .filter(Boolean)
    .join('\n');
  const pairs = r.comparisons.map((c) => {
    const name = subjects[c.topic] + ' · ' + (c.order.map((k) => method[k]).join(' → ') || '未开始');
    return c.paired
      ? `${name}　手选 ${seconds(c.manualMs)} · 面板 ${seconds(c.panelMs)} · 差 ${seconds(c.panelMinusManualMs, true)}\n${detail(intervals, c.intervalDeltaMs, true)}`
      : name + ' · 不比较　' + c.reasons.join('、');
  });
  const notes =
    (r.diagnostic
      ? '独立诊断仅统计固定回执，后续补交不计入初稿首判。'
      : quick
        ? '只比较完整与快速核对。'
        : '仅计本机操作，差额为面板减手选。' +
          (r.build ? '主结果采用严格核对。' : '旧表保留兼容结果，请同时查看严格核对。')) +
    '区间按动作划分，不能推断纯阅读时间。' +
    r.conclusion;
  const overview = [stats, finding, highlight, context].filter(Boolean).join('\n');
  return {
    meta,
    title,
    timingIssue,
    finding,
    included,
    percent,
    context,
    headline,
    overview,
    pairs,
    rows: detailRows,
    highlight,
    quickText,
    audit,
    notes,
  };
}
export function shortSummary(r) {
  const { meta, headline, overview, pairs, notes } = reportParts(r);
  return [meta, headline, overview, ...pairs.map((p) => p.split('\n')[0]), notes].join('\n');
}
export function summaryText(r) {
  const { meta, headline, overview, pairs, rows, notes } = reportParts(r);
  return [meta, headline, overview, ...pairs, ...rows, notes].join('\n');
}
