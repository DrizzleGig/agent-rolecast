import { choices } from './judgment.mjs';
import { reasons } from './trace.mjs';
import { readJSON, canonical } from '../review/json.mjs';
import { courses, subjects, baselines, materialBanks, materialLabel } from './lessons.mjs';
import { intervals } from './intervals.mjs';
import { summarizeStudy, mergeStudies, stages, stagesV2, isStudy } from './study.mjs';

export function parseSheet(raw) {
  const data = readJSON(raw);
  if (!isStudy(data)) throw Error('请选择完整面板评测原表 v1 至 v7');
  summarizeStudy(data);
  return data;
}
export function verifySheets(raws, current, keep) {
  if (![1, 2].includes(raws.length)) throw Error('一次请选择一至两份原表');
  const tables = raws.map(parseSheet);
  const merged = tables.length === 2 ? mergeStudies(tables, false, keep) : null;
  const reports = merged?.reports ?? [summarizeStudy(tables[0])];
  return reports.map((report, i) => ({
    report,
    ...(merged?.selection ? { selection: merged.selection } : {}),
    matched: !!current && canonical(tables[keep ? keep - 1 : i]) === canonical(current),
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
const conditions = {
  repeated: '连续缺少同一编号',
  changed: '补交后缺少另一编号',
  complete: '完整稿',
  missing: '缺项',
  negative: '否定句',
  checklist: '复述清单',
  retry: '补交再确认',
  configured: '交接已配置',
  repair: '交接需修正',
  full: '完整核对',
  compact: '快速核对',
};
const why = {
  button: '验收按钮状态异常',
  unconfirmed: '接口结果未知',
  refresh: '写入已确认，之后读取中断',
  duration: '关键时长不足',
  interrupted: '计时中断',
  stopped: '提前结束',
  repeat: '已见材料',
  unknown: '见题不确定',
  mixed: '混合核对',
  absent: '缺轮',
  script: '脚本回归',
  practiced: '已练过该题型',
  uncertain: '题型熟悉度未知',
};
function traceLines(r) {
  const t = r.trace;
  if (!t) return [];
  const list = (xs) => xs?.map((n) => String.fromCharCode(64 + n)).join('、') ?? '未知';
  return [
    ...t.confirmations.map(
      (c, i) =>
        '确认 ' +
        (i + 1) +
        ' · ' +
        list(c.tasks) +
        ' · ' +
        ({
          local: '本地阻止',
          refused: '服务端拒绝',
          issued: '已签发',
          recovered: '回包丢失后查到已有许可',
        }[c.outcome] ?? '结果未知') +
        (c.reason && c.outcome !== 'recovered' ? ' · ' + reasons[c.reason] : '') +
        (c.afterReturnMs != null ? ' · 退回至签发 ' + seconds(c.afterReturnMs) : ''),
    ),
    ...t.starts.map(
      (s) =>
        '第 ' +
        s.task +
        ' 项 · 请求启动 · ' +
        (s.submitted == null ? '结果未知' : s.submitted ? '已提交' : '未提交') +
        (s.recovered ? ' · 接口异常后按原许可查回' : s.reason ? ' · ' + reasons[s.reason] : '') +
        (s.attempt > 1 ? ' · 退回至补交 ' + seconds(s.afterReturnMs) : '') +
        (s.task === 3
          ? ' · 实际来源 ' + (list(s.received) || '无') + ' · 验收 B 至提交 C ' + seconds(s.afterBMs)
          : ''),
    ),
    ...t.edits.map(
      (e) =>
        '编辑前 ' +
        (list(e.before) || '未选') +
        ' · ' +
        (e.saved
          ? (e.conflict ? '保存后冲突' : '保存后恢复') +
            ' ' +
            (list(e.after) || '无') +
            ' · 保存至核对 ' +
            seconds(e.toReviewMs) +
            ' · 再次勾选 C ' +
            e.reselected +
            ' 次'
          : '未保存'),
    ),
    ...t.receipts
      .filter((x) => r.condition || x.disabled || x.previews || x.blocked)
      .map(
        (x) =>
          '第 ' +
          x.task +
          ' 项 · ' +
          (x.attempt > 1 ? '补交稿' : x.missing ? '缺件稿' : '完整稿') +
          (x.disabled ? ' · 验收禁用，未推断点击意图' : '') +
          ' · 首次处置 ' +
          ({
            listMaterials: '菜单补证',
            chooseMaterials: '快捷补证',
            accept: '验收',
            return: '退回',
            wrongAccept: '误验被拦',
            wrongReturn: '误退被拦',
            wrongReason: '退回方向正确，理由不符',
          }[x.firstChoice] ?? '未知') +
          (x.firstDecision
            ? ' · 首次提交处置 ' +
              (x.firstDecision === 'accept' ? '验收' : '退回') +
              ' · ' +
              seconds(x.firstDecisionMs)
            : '') +
          ' · 最终 ' +
          ({ accept: '验收', return: '退回' }[x.result] ?? '未确认') +
          ' · 补证预览 ' +
          x.previews +
          ' 次 · 取消 ' +
          x.cancels +
          ' 次 · 回包至首选 ' +
          seconds(x.firstChoiceMs),
      ),
    ...(r.style ? ['展开 ' + t.expanded + ' 次 · 切回完整 ' + t.switched + ' 次'] : []),
  ];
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
    `${i + 1}. ${names[r.fault] ?? conditions[r.condition] ?? courses[r.topic]} · ${method[r.style ?? r.method]} · 材料${r.example != null ? '甲乙丙丁戊己庚辛'[r.example] : r.variant ? '乙' : '甲'} · ${exposure[r.exposure]} · ${!r.done ? '提前结束' : r.issues.length ? '计时无效' : '完成'} ${seconds(r.activeMs)}`,
    timing(r),
    ...operationLines(r),
    ...traceLines(r),
    r.refresh?.failed
      ? '写入已确认，读取中断 ' +
        r.refresh.failed +
        ' 次 · 重新读取成功 ' +
        r.refresh.restored +
        ' 次 · 本轮不计时'
      : '',
    r.writes?.unknown
      ? '写入回包未知 ' + r.writes.unknown + ' 次 · 按原记录查回 ' + r.writes.found + ' 次 · 本轮不计时'
      : '',
    `核对 ${c.reviews} · 确认 ${c.approvals} · 提交 ${c.submissions} · 原号对账 ${c.reconciled} · 按约退回 ${c.returns} · 验收 ${c.accepted}`,
    `错误次数　分工 ${e.assignment} · 处置 ${e.disposition} · 恢复 ${e.recovery} · 调整 ${e.edit} · 误确认尝试 ${e.blind}`,
    r.actions &&
      `受阻明细　误点验收 ${r.actions.wrongAccept} · 退回不符 ${r.actions.wrongReturn} ${r.actions.wrongReason != null ? '· 理由不符 ' + r.actions.wrongReason : ''} · 提交中重复点击 ${r.actions.repeatSubmit} · 交接不符 ${r.actions.wrongHandoff} · 选择补证入口 ${r.actions.chooseMaterials}`,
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
  if (r.independent) {
    const title = '独立首判 · 完成 ' + r.completed + ' / ' + r.planned + ' 轮';
    const show = (n) => (n.eligible ? n.errors + '/' + n.eligible : '不可观测');
    const describe = (q) =>
      '首次正确 ' +
      q.firstCorrect +
      '/' +
      q.decided +
      ' · 缺件误验 ' +
      show(q.firstAcceptError) +
      ' · 完整误退 ' +
      show(q.firstReturnError) +
      ' · 需核实范围 ' +
      q.needsScope +
      ' · 最终正确 ' +
      q.finalCorrect +
      ' · 未选择 ' +
      q.undecided;
    const context =
      '全部记录 · ' +
      describe(r.independent) +
      '\n真人首见且未练习、计时有效 · ' +
      describe(r.firstExposure);
    const timingIssue = '计时异常 ' + r.rounds.filter((row) => row.activeMs == null).length + ' 轮';
    const rows = r.rounds.map((row, i) => {
      const q = row.judgment;
      return (
        i +
        1 +
        '. ' +
        materialLabel(r.host, row) +
        ' · ' +
        exposure[row.exposure] +
        ' · 首判 ' +
        (choices[q.first] ?? '未选择') +
        ' · ' +
        seconds(q.firstMs) +
        ' · 最终 ' +
        (choices[q.final] ?? '未选择') +
        ' · 预期 ' +
        choices[q.expected]
      );
    });
    return {
      meta,
      title,
      headline: title + ' · ' + timingIssue,
      timingIssue,
      context,
      overview: context,
      rows,
      pairs: [],
      notes:
        '缺件与完整稿各按对应初稿的独立选择计算。其他条件单列。首次选择后展示反馈，不代表普通任务放行率。',
    };
  }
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
      ? r.observation
        ? `真人新材料且此前未练过该题型 ${pairCheck(strict)} · 仅流程对照 ${pairCheck(compatible)}`
        : `严格核对 ${pairCheck(strict)} · 兼容口径 ${pairCheck(compatible)}`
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
      ...(row.condition
        ? [
            '材料代号 ' +
              materialLabel(r.host, row) +
              ' · ' +
              (row.stable ? '' : '旧代号，按原表区分 · ') +
              (conditions[row.condition] ?? '条件未知'),
          ]
        : []),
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
  const rate = (x) => (x.eligible ? x.errors + '/' + x.eligible : '不可观测（0 份可自由判断的初稿）');
  const decisions = (x) =>
    '误验被拦 ' + x.blockedAccept + ' · 误退被拦 ' + x.blockedReturn + ' · 退回理由不符 ' + x.wrongReason;
  const free = (x) =>
    '自由首判误验 ' +
    rate(x.firstAcceptError) +
    ' · 自由首判误退 ' +
    rate(x.firstReturnError) +
    ' · 按钮异常 ' +
    x.unexpectedButton;
  const context = [
    audit,
    ...(r.taskB ?? []).map(
      (x) =>
        method[x.method] +
        ' · 仅 B 初稿 · ' +
        free(x) +
        ' · ' +
        decisions(x) +
        ' · B 补交 ' +
        x.followups +
        ' 份，其中仍缺件 ' +
        x.attempts.filter((t) => t.attempt > 1 && t.missing).length +
        ' 份',
    ),
    ...(r.observation
      ? [
          '初稿 · ' + decisions(r.observation),
          free(r.observation),
          '练习判题会阻止误放和误退，普通任务实际误放率与误退率不可观测。补交稿另计 ' +
            r.observation.followups +
            ' 份。',
        ]
      : []),
    ...(r.legacyCorrection
      ? [
          'v5 初稿按操作校正 · ' +
            decisions(r.legacyCorrection) +
            '。下方保留旧版按缺件状态分类的原读数，不能据此推断普通任务误放。',
        ]
      : []),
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
        (x.disabled
          ? ' · 其中验收禁用 ' + x.disabled + '，自由首判 ' + x.freeDecisions + ' · 首次处置符合约定 '
          : ' · 首判正确 ') +
        x.firstCorrect +
        '/' +
        x.decisions +
        ' · 误验受阻 ' +
        x.blockedAccept +
        ' · 退回受阻 ' +
        x.blockedReturn +
        (r.observation
          ? ' · 理由不符 ' + x.wrongReason + ' · ' + free(x)
          : ' · 练习实际误放 ' + x.passedMissing + ' · 练习实际误退 ' + x.returnedComplete) +
        ' · 尝试重发 ' +
        x.resendAttempts +
        ' · 提交 ' +
        x.submitted +
        ' · 原号对账 ' +
        x.reconciled,
    ),
    ...(r.scenarios ?? []).flatMap((g) => [
      (conditions[g.key] ?? names[g.key] ?? courses[g.key]) +
        ' · ' +
        g.paths
          .map(
            (p) =>
              method[p.method] +
              ' 计时有效 ' +
              p.timed +
              '/' +
              p.planned +
              ' 轮 · ' +
              seconds(p.activeMs) +
              ' · 操作错误 ' +
              p.errors +
              ' · 禁用 ' +
              p.disabled +
              ' · 判题拦下误验 / 误退 ' +
              p.blockedAccept +
              '/' +
              p.blockedReturn +
              (r.observation
                ? ' · 理由不符 ' + p.wrongReason + ' · ' + free(p)
                : ' · 误放 ' + p.passedMissing + ' · 误退 ' + p.returnedComplete) +
              ' · 确认点击 / 签发 / 提交 ' +
              p.clicks +
              '/' +
              p.issued +
              '/' +
              p.submitted,
          )
          .join('，'),
      ...(g.exclusions.length
        ? ['排除原因 · ' + g.exclusions.map((x) => why[x] ?? x).join('、')]
        : g.paired
          ? ['专项配对 · 面板减手选 ' + seconds(g.deltaMs, true)]
          : []),
    ]),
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
