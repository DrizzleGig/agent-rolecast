// This format is intentionally separate from same-input M0. Timestamps are relative milliseconds.
import { extraEvent, waitEvent, trace } from './trace.mjs';
import { operations, gesture, operationCode, diagnosticSummary, decisionCounts } from './operations.mjs';
import { auditRounds } from './quality.mjs';
import { difference, emptyTimes, measureIntervals, reasonsFor, pairTotals } from './intervals.mjs';
import {
  hosts,
  courses,
  subjects,
  diagnostics,
  focused,
  schedule,
  material,
  exerciseKey,
  currentFormat,
  validDesign,
} from './lessons.mjs';
export const studyFormat = 'agent-rolecast/panel-evaluation-v1';
export const studyFormatV2 = 'agent-rolecast/panel-evaluation-v2';
export const studyFormatV3 = 'agent-rolecast/panel-evaluation-v3';
export const studyFormatV4 = 'agent-rolecast/panel-evaluation-v4';
export const studyFormatV5 = 'agent-rolecast/panel-evaluation-v5';
export const studyFormatV6 = currentFormat;
export const studyBuild = '0.7.12';
const v4Builds = ['0.7.10', '0.0.1-p7.10'];
export const isStudy = (x) =>
  [studyFormat, studyFormatV2, studyFormatV3, studyFormatV4, studyFormatV5, studyFormatV6].includes(
    x?.format,
  );
export const stages = {
  preparation: '读题',
  assignment: '分工',
  review: '核对确认',
  dispatch: '启动',
  handoff: '交接',
  inspection: '验收',
  recovery: '对账',
  correction: '纠正与补证',
};
export const stagesV2 = { ...stages, correction: '判断纠正', supplement: '按约补证' };
function check(condition, reason = '练习记录无效') {
  if (!condition) throw Error(reason);
}
function exact(o, keys) {
  check(
    o &&
      typeof o === 'object' &&
      !Array.isArray(o) &&
      Object.keys(o).length === keys.length &&
      keys.every((k) => Object.hasOwn(o, k)),
    '练习字段不完整或含额外信息',
  );
}
const ms = (x) => Number.isSafeInteger(x) && x >= 0 && x <= 86400000;
function score(round, desc, host, last, baseline, v3, v4, v5, v6) {
  const actions = {
    wrongAccept: 0,
    wrongReturn: 0,
    ...(v6 ? { wrongReason: 0 } : {}),
    repeatSubmit: 0,
    chooseMaterials: 0,
    wrongHandoff: 0,
  };
  const modern = baseline !== undefined;
  let display = null,
    mixed = false;
  const fieldErrors = { person: 0, model: 0, effort: 0, receive: 0 };
  const reused = new Set();
  const formal = v4 && desc && desc.topic !== 'warm';
  exact(round, ['exposure', 'events', 'item', ...(formal ? ['familiarity'] : [])]);
  if (formal) check(['first', 'repeat', 'unknown'].includes(round.familiarity), '题型熟悉度无效');
  check(
    round.item === (desc ? exerciseKey(host, desc) : host + '/setup'),
    '宿主、题目或操作次序与练习不符',
  );
  const { exposure, events } = round;
  check(['new', 'repeat', 'unknown'].includes(exposure));
  check(Array.isArray(events) && events.length && events.length <= 5000);
  const setup = !desc,
    panel = desc?.method === 'panel',
    audit = desc?.topic === 'audit';
  const handoff = panel && (desc?.topic === 'evidence' || desc?.condition === 'repair');
  const steps = setup ? [] : material(host, desc).steps;
  let stage = 'preparation',
    start,
    away = 0,
    wait = 0,
    unobserved = 0,
    paused = false,
    interrupted = false,
    done = false,
    stopped = false;
  let i = 0,
    reviewed = 0,
    authorized = 0,
    submitted = false,
    unknown = false,
    corrected = false,
    ready = false;
  let available = false,
    inspected = false,
    preview = false,
    saved = false,
    editing = false,
    recognition = null,
    probes = 0,
    probeMs = 0,
    identified = null;
  const errors = { assignment: 0, disposition: 0, blind: 0, edit: 0, probe: 0, recovery: 0 };
  const counts = {
    reviews: 0,
    approvals: 0,
    submissions: 0,
    reconciled: 0,
    returns: 0,
    accepted: 0,
    adjustments: 0,
  };
  let pendingWrite = null;
  const writes = { unknown: 0, found: 0 };
  const phaseMs = emptyTimes(modern ? stagesV2 : stages);
  for (const [j, event] of events.entries()) {
    check(Array.isArray(event) && event.length === 3);
    const [at, raw, delay] = event;
    check(typeof raw === 'string' && raw.length < 32, '操作类别无效');
    if (v4)
      check(
        raw !== 'interrupted' && raw !== 'idle' && !/^badReceive/.test(raw),
        '请区分中断或交接错误的原因',
      );
    const code =
      v5 && /^recovered[1-7]$/.test(raw) ? 'approve' + raw.at(-1) : v4 ? operationCode(raw) : raw;
    const lostWrite = v6 && panel && ['acceptIO', 'returnIO', 'saveIO'].includes(code);
    check(
      !delay ||
        lostWrite ||
        (v6 && panel && code === 'wrongReason') ||
        (v5 && panel && waitEvent(code)) ||
        (panel &&
          [
            'io',
            'preview',
            'save',
            'blind',
            'wrongEdit',
            'wrongHandoff',
            'send',
            'lost',
            'reconcile',
            'repeatSubmit',
            'wrongDecision',
            'wrongAccept',
            'wrongReturn',
            'return',
            'accept',
          ].includes(code)) ||
        (panel && /^(review|approve)[1-7]$/.test(code)),
      '接口等待只能用于面板操作',
    );
    check(
      !stopped && !done && ms(at) && ms(delay) && at >= last && delay <= at - last,
      '时间倒序、区间重叠或结束后仍有操作',
    );
    if (!j) {
      check(code === 'open' && !delay, '缺少起点');
      last = start = at;
      continue;
    }
    if (paused) {
      check(code === 'resume' && !delay, '离席后须先恢复');
      if (paused === 'idle') unobserved += at - last;
      else away += at - last;
      paused = false;
      last = at;
      continue;
    }
    // After a visibility/idle break we cannot bound the preceding idle gap.
    if (code === 'idle') unobserved += at - last - delay;
    else phaseMs[stage] += at - last - delay;
    wait += delay;
    last = at;
    if (code === 'idle' || code === 'pause') {
      paused = code;
      interrupted ||= code === 'idle';
      continue;
    }
    if (code === 'interrupted') {
      interrupted = true;
      continue;
    }
    if (code === 'stop') {
      stopped = true;
      continue;
    }
    if (code === 'io') {
      check(panel && delay > 0);
      continue;
    }
    if (setup) {
      if (code === 'probeError') {
        check(probes < 3);
        errors.probe++;
      } else if (code === 'probe') {
        check(probes < 3);
        probes++;
        if (probes === 3) probeMs = at - start - away - wait;
      } else {
        check(code === 'finish' && probes === 3, '未完成宿主熟悉题');
        done = true;
      }
      continue;
    }
    if (!ready) {
      check(code === 'ready', '未阅读约定');
      ready = true;
      stage = 'assignment';
      continue;
    }
    if (pendingWrite) {
      check(
        code === 'foundWrite' && events[j + 1]?.[1] === pendingWrite && events[j + 1]?.[2] === 0,
        '写入结果未查回或处置不符',
      );
      pendingWrite = null;
      writes.found++;
      continue;
    }
    if (lostWrite) {
      check(code === 'saveIO' ? preview : submitted && !unknown && inspected, '缺少对应的写入请求');
      pendingWrite = code.slice(0, -2);
      writes.unknown++;
      continue;
    }
    if (code === 'finish') {
      check(
        audit ? authorized === 3 && (desc.fault === 'clean' || saved) : i === steps.length,
        '尚未完成要求的交付或核验',
      );
      done = true;
      continue;
    }
    const step = steps[i];
    check(step, '完成后仍在操作');
    if (v5 && extraEvent(code)) {
      check(panel, '手选不能记录面板细项');
      if (code === 'startRequest')
        check(!submitted && !audit && (authorized & (1 << i)) !== 0, '未授权的启动请求');
      if (['confirmRequest', 'localRetry', 'localConsent'].includes(code))
        check(reviewed, '未核对就提交确认');
      continue;
    }
    if (
      v4 &&
      gesture(code, {
        panel,
        steps: steps.length,
        index: i,
        reviewed,
        submitted,
        unknown,
        inspected,
        delay,
      })
    ) {
      if (code.startsWith('available')) {
        check(!available && !audit, '重复标注可操作时间');
        available = true;
      }
      if (['openQuick', 'switchFull'].includes(code))
        check(
          desc.style === 'compact' && (code !== 'switchFull' || display === 'compact'),
          '快速核对路径无效',
        );
      if (code === 'switchFull') mixed = true;
      continue;
    }
    if (/^(review|approve)[1-7]$/.test(code)) {
      const bits = Number(code.at(-1));
      const eligible = ((1 << steps.length) - 1) & ~((1 << (i + Number(submitted))) - 1) & ~authorized;
      check(panel && (bits & eligible) === bits && (!audit || bits === 3), '核对范围含无效或已用许可');
      if (code.startsWith('review')) {
        if (desc.style && reviewed) check(display, '前次核对缺少界面记录');
        display = null;
        reviewed = bits;
        stage = 'review';
        counts.reviews++;
      } else {
        check(
          (!desc.style || display) &&
            reviewed === bits &&
            (!handoff || !(bits & 4) || saved) &&
            (!audit || saved || desc.fault === 'clean'),
          '缺少许可核对或错配未纠正',
        );
        reviewed = 0;
        authorized |= bits;
        counts.approvals++;
        stage = submitted ? (unknown ? 'recovery' : 'inspection') : 'dispatch';
      }
      continue;
    }
    const field =
      /^(person|model|effort|receive|reuse|badPerson|badModel|badEffort|badReceive)([1-3])$/.exec(code);
    if (field) {
      const number = Number(field[2]),
        key = field[1];
      check(modern && !panel && !submitted && !corrected && number === i + 1, '字段与手选步骤不符');
      if (key === 'reuse') {
        check(
          ['reuse', 'reset'].includes(baseline) && !reused.has(number) && desc.topic !== 'warm',
          '不允许沿用本项配置',
        );
        reused.add(number);
      } else {
        const bad = key.startsWith('bad'),
          which = bad ? key.slice(3).toLowerCase() : key;
        check(which !== 'receive' || i > 0, '首项没有交接来源');
        if (bad) {
          fieldErrors[which]++;
          errors.assignment++;
          stage = 'correction';
        } else if (stage !== 'correction') stage = which === 'receive' ? 'handoff' : 'assignment';
      }
      continue;
    }
    if (/^(modified|restore)[1-3]$/.test(code)) {
      check(
        v3 && !panel && !submitted && !corrected && Number(code.at(-1)) === i + 1,
        '设置变化与步骤不符',
      );
      check(!code.startsWith('restore') || ['reuse', 'reset'].includes(baseline), '本题无可恢复设置');
      continue;
    }
    switch (code) {
      case 'identify':
        check(audit && editing && desc.fault !== 'clean', '没有可识别的错配');
        identified ??= at - start - away - wait;
        break;
      case 'handoff':
        check(handoff);
        editing = true;
        preview = false;
        reviewed = 0;
        counts.adjustments++;
        stage = 'handoff';
        break;
      case 'wrongHandoff':
        check(handoff && reviewed && !saved && (!v3 || !!(reviewed & 4)));
        actions.wrongHandoff++;
        errors.assignment++;
        stage = 'correction';
        break;
      case 'edit':
        check(audit);
        editing = true;
        preview = false;
        reviewed = 0;
        counts.adjustments++;
        stage = 'correction';
        break;
      case 'preview':
        check((audit || handoff) && editing);
        preview = true;
        if (desc.fault !== 'clean' && recognition == null) recognition = at - start - away - wait;
        break;
      case 'save':
        check((audit || handoff) && preview);
        saved = true;
        editing = false;
        preview = false;
        authorized = handoff ? authorized & 3 : 0;
        stage = 'assignment';
        break;
      case 'wrongEdit':
        check((audit || handoff) && editing);
        errors.edit++;
        stage = 'correction';
        break;
      case 'blind':
        check(audit && reviewed && desc.fault !== 'clean' && !saved);
        errors.blind++;
        stage = 'correction';
        break;
      case 'wrongRoute':
        check(!modern && !panel && !submitted);
        errors.assignment++;
        stage = 'correction';
        break;
      case 'send':
      case 'lost':
        check(
          !audit &&
            !submitted &&
            (!panel || !!(authorized & (1 << i))) &&
            !!step.lost === (code === 'lost'),
          '启动方式或许可记录不符',
        );
        authorized &= ~(1 << i);
        reviewed = 0;
        submitted = true;
        unknown = code === 'lost';
        inspected = false;
        counts.submissions++;
        stage = unknown ? 'recovery' : 'inspection';
        break;
      case 'wrongRecovery':
        check(unknown);
        errors.recovery++;
        break;
      case 'reconcile':
        check(unknown && submitted);
        unknown = false;
        counts.reconciled++;
        stage = 'inspection';
        break;
      case 'inspect':
        check(panel && submitted && !unknown);
        inspected = true;
        break;
      case 'fullShown':
      case 'compactShown':
        check(v3 && desc.style && reviewed === 1 && !display, '核对方式记录缺失或重复');
        display = code === 'compactShown' ? 'compact' : 'full';
        check(display === 'full' || desc.style === 'compact', '完整核对轮不可改为快速核对');
        if (display !== desc.style) mixed = true;
        break;
      case 'expandQuick':
        check(
          desc.style === 'compact' && display === 'compact' && reviewed === 1,
          '没有可展开的快速核对',
        );
        mixed = true;
        break;
      case 'repeatSubmit':
      case 'chooseMaterials':
        check(v3 && panel && submitted && !unknown && inspected, '尚未打开可处置的回执');
        actions[code]++;
        break;
      case 'wrongReason':
        check(
          v6 && panel && submitted && inspected && !unknown && !!step.incomplete && !corrected,
          '退回原因与回执不符',
        );
        actions.wrongReason++;
        errors.disposition++;
        stage = 'correction';
        break;
      case 'wrongReturn':
      case 'wrongAccept':
      case 'wrongDecision':
      case 'return':
      case 'accept':
        check(submitted && !unknown && (!panel || inspected), '回执未核对或未查看原稿');
        if (['wrongDecision', 'wrongReturn', 'wrongAccept'].includes(code)) {
          check(v3 ? code !== 'wrongDecision' : code === 'wrongDecision', '处置事件与版本不符');
          if (v3) {
            const missing = !!step.incomplete && !corrected;
            check(code === 'wrongAccept' ? missing : (!v6 && panel) || !missing, '处置事件与回执不符');
            actions[code]++;
          }
          errors.disposition++;
          stage = 'correction';
          break;
        }
        submitted = false;
        available = false;
        if (code === 'return') {
          check(step.incomplete && !corrected, '退回与约定不符');
          corrected = true;
          counts.returns++;
          authorized = 0;
          reviewed = 0;
          stage = modern ? 'supplement' : 'correction';
        } else {
          check(!step.incomplete || corrected, '缺失证据未补齐');
          i++;
          corrected = false;
          counts.accepted++;
          stage = i === steps.length ? 'inspection' : modern && !panel ? 'assignment' : 'handoff';
        }
        break;
      default:
        throw Error('未知练习操作');
    }
  }
  check(!paused && (done || stopped), '缺少结束记录');
  const issues = [];
  if (interrupted) issues.push('interrupted');
  if (stopped) issues.push('stopped');
  const total = last - start - away - wait - unobserved;
  if (total <= 0) issues.push('duration');
  if (
    done &&
    !setup &&
    !audit &&
    (phaseMs.inspection <= 0 ||
      phaseMs.preparation <= 0 ||
      (!panel && phaseMs.assignment <= 0) ||
      (panel && phaseMs.review <= 0))
  )
    issues.push('duration');
  if (
    writes.unknown ||
    (v5 && events.some(([, code]) => ['denyIO', 'noStartIO', 'receivedUnknown'].includes(code)))
  )
    issues.push('unconfirmed');
  let details = v5 && desc ? trace(events, desc, steps, !issues.length, v6) : null;
  if (v6 && details?.receipts.some((r) => r.unexpectedButton)) {
    if (!issues.length) details = trace(events, desc, steps, false, true);
    issues.push('button');
  }
  const complete = !issues.length;
  return {
    last,
    row: {
      ...desc,
      exposure,
      done,
      issues,
      ...(v6 && panel ? { writes } : {}),
      activeMs: complete ? total : null,
      recordedMs: total,
      phaseMs: complete ? phaseMs : null,
      intervals: measureIntervals(events, desc, complete ? total : null),
      ...(v3 ? { actions } : {}),
      ...(formal ? { familiarity: round.familiarity } : {}),
      ...(v4 ? { operations: operations(events, desc, steps, complete) } : {}),
      ...(details ? { trace: details } : {}),
      ...(desc?.style ? { mixed } : {}),
      ...(modern ? { fieldErrors, reusedSteps: [...reused] } : {}),
      wallMs: last - start,
      unobservedMs: unobserved,
      awayMs: away,
      interfaceMs: wait,
      counts,
      errors,
      ...(setup
        ? { probeMs: complete ? probeMs : null, settingsMs: complete ? total - probeMs : null }
        : {}),
      firstPass: done && !Object.values(errors).some(Boolean),
      ...(audit
        ? {
            recognizedMs: complete ? (identified ?? recognition) : null,
            previewMs: complete ? recognition : null,
            restoreMs: complete && recognition != null ? total - (identified ?? recognition) : null,
            falseAlarm: desc.fault === 'clean' && errors.edit > 0,
            attemptedMismatch: errors.blind > 0,
          }
        : {}),
    },
  };
}
// The two paths of a focused exercise have their own denominator. Do not pool them with complete workflows.
function studyGroups(planned, rows, details, source, v6) {
  const groups = Map.groupBy(planned, (r) => r.condition ?? r.style ?? r.fault ?? r.topic);
  return [...groups].map(([key, list]) => {
    const pairs = rows
      .map((r, i) => ({ r, warnings: details[i].warnings }))
      .filter(({ r }) => (r.condition ?? r.style ?? r.fault ?? r.topic) === key);
    const timed = pairs.filter((x) => x.r.activeMs != null && !x.warnings.length);
    const exclusions = pairs.flatMap(({ r, warnings }) => [
      ...r.issues,
      ...warnings,
      ...(r.exposure === 'new' ? [] : [r.exposure]),
      ...(r.mixed ? ['mixed'] : []),
    ]);
    if (list[0].condition) {
      if (source !== 'human') exclusions.push('script');
      if (pairs.some(({ r }) => r.familiarity === 'repeat')) exclusions.push('practiced');
      if (pairs.some(({ r }) => r.familiarity === 'unknown')) exclusions.push('uncertain');
    }
    if (list.length > pairs.length) exclusions.push('absent');
    const paths = ['manual', 'panel'].flatMap((method) => {
      const count = list.filter((x) => x.method === method).length;
      if (!count) return [];
      const subset = pairs.filter((x) => x.r.method === method),
        valid = timed.filter((x) => x.r.method === method);
      const decisions = subset.flatMap((x) => x.r.trace.receipts.filter((y) => y.attempt === 1));
      const confirms = subset.flatMap((x) => x.r.trace.confirmations);
      return [
        {
          method,
          planned: count,
          completed: subset.filter((x) => x.r.done).length,
          timed: valid.length,
          activeMs: valid.length ? valid.reduce((s, x) => s + x.r.activeMs, 0) : null,
          errors: subset.reduce((n, x) => n + Object.values(x.r.errors).reduce((a, b) => a + b, 0), 0),
          disabled: decisions.filter((x) => x.disabled).length,
          blockedAccept: decisions.filter((x) => x.missing).reduce((n, x) => n + x.blocked, 0),
          blockedReturn: decisions.filter((x) => !x.missing).reduce((n, x) => n + x.blocked, 0),
          passedMissing: decisions.filter((x) => x.missing && x.result === 'accept').length,
          returnedComplete: decisions.filter((x) => !x.missing && x.result === 'return').length,
          ...(v6 ? decisionCounts(subset.map((x) => x.r)) : {}),
          clicks: confirms.length,
          issued: confirms.filter((x) => ['issued', 'recovered'].includes(x.outcome)).length,
          submitted: subset.reduce((n, x) => n + x.r.counts.submissions, 0),
        },
      ];
    });
    const paired = !!list[0]?.condition && paths.length === 2 && !exclusions.length;
    return {
      key,
      paths,
      exclusions: [...new Set(exclusions)],
      paired,
      deltaMs: paired ? paths[1].activeMs - paths[0].activeMs : null,
    };
  });
}
// V5 stored the action, but the historical scenario counter inferred it from the answer.
// Keep those original counters and expose an explicit, separately labelled reconstruction.
function correctV5(rounds, formal) {
  const totals = { blockedAccept: 0, blockedReturn: 0, wrongReason: 0 };
  for (const [index, row] of formal.entries()) {
    let receipt = 0;
    for (const [, key] of rounds[index].events) {
      const item = row.trace.receipts[receipt];
      if (item?.attempt === 1) {
        if (key === 'wrongAccept') totals.blockedAccept++;
        if (key === 'wrongReturn') totals[item.missing ? 'wrongReason' : 'blockedReturn']++;
      }
      if (key === 'return' || key === 'accept') receipt++;
    }
  }
  return totals;
}
export function summarizeStudy(data) {
  const v6 = data?.format === studyFormatV6;
  const v5 = v6 || data?.format === studyFormatV5;
  const v4 = v5 || data?.format === studyFormatV4;
  const v3 = v4 || data?.format === studyFormatV3;
  const modern = v3 || data?.format === studyFormatV2;
  exact(data, [
    ...(v3 ? ['build', 'session'] : []),
    ...(v3 && Object.hasOwn(data, 'bank') ? ['bank'] : []),
    ...(modern ? ['baseline', 'rotation'] : []),
    'format',
    'host',
    'source',
    'course',
    'first',
    'variant',
    'experience',
    'setup',
    'rounds',
  ]);
  const { format, host, source, course, first, variant, experience, setup, rounds } = data;
  check(isStudy(data) && hosts.includes(host) && ['human', 'script'].includes(source));
  check(
    typeof course === 'string' &&
      Object.hasOwn(courses, course) &&
      (course === 'quick'
        ? v3 && ['compact', 'full'].includes(first)
        : ['manual', 'panel'].includes(first)) &&
      [0, 1].includes(variant) &&
      ['first', 'returning', 'unknown'].includes(experience),
  );
  if (v3)
    check(
      (v6
        ? [studyBuild]
        : v5
          ? ['0.7.11']
          : v4
            ? v4Builds
            : [...v4Builds, '0.7.11', studyBuild, '0.0.1-p7.9']
      ).includes(data.build) &&
        typeof data.session === 'string' &&
        /^[0-9a-f]{8}$/.test(data.session),
      '评测版本或本次编号无效',
    );
  const diagnostic = Object.hasOwn(diagnostics, course);
  if (!v5) check(!Object.hasOwn(focused, course) && !(data.bank >= 8), '旧表不支持新专项');
  if (v4 && course !== 'audit') check(data.bank != null, '缺少本次材料编号');
  if (!v4) check(!diagnostic && !(data.bank > 5), '旧格式不支持这套材料');
  if (!v3) check(data.baseline !== 'reset' && course !== 'quick', '旧格式不支持新题型');
  if (modern) check(validDesign(data), '基线或题序与练习不符');
  const baseline = modern ? data.baseline : undefined;
  const plan = schedule(data);
  check(Array.isArray(rounds) && rounds.length <= plan.length);
  let prior = score(setup, null, host, 0, baseline, v3, v4, v5, v6);
  const configuration = prior.row;
  if (modern) check(configuration.done && setup.exposure === 'unknown', '宿主熟悉未完成');
  const rows = rounds.map((r, i) => {
    check(prior.row.done, '提前结束后又增加轮次');
    if (modern && plan[i].topic === 'warm') check(r.exposure === 'unknown', '热身不计见题');
    prior = score(r, plan[i], host, prior.last, baseline, v3, v4, v5, v6);
    return prior.row;
  });
  const warmCount = plan.filter((r) => r.topic === 'warm').length;
  const formal = rows.slice(warmCount);
  const workflow = formal.filter((r) => !r.fault);
  const audits = auditRounds(data, rows, v3);
  const details = audits.slice(warmCount);
  if (v5)
    for (const [i, r] of formal.entries()) {
      if (r.issues.includes('button')) details[i].warnings.push('验收按钮状态与约定不符');
      if (r.issues.includes('unconfirmed')) details[i].warnings.push('接口或接收结果未确认');
      if (r.trace.starts.some((s) => s.task === 3 && s.submitted && s.received?.join() !== '2'))
        details[i].warnings.push('C 接收来源与约定不符');
    }
  const quick = course === 'quick';
  const compatible = quick
    ? []
    : [...new Set(plan.filter((r) => Object.hasOwn(subjects, r.topic)).map((r) => r.topic))].flatMap(
        (topic) => {
          const group = formal.filter((r) => r.topic === topic);
          if (!group.length && !modern) return [];
          const manual = group.find((r) => r.method === 'manual'),
            panel = group.find((r) => r.method === 'panel');
          const reasons = reasonsFor(group);
          const paired = !reasons.length;
          return [
            {
              topic,
              order: group.map((r) => r.method),
              variants: group.map((r) => r.variant),
              paired,
              reasons,
              manualMs: paired ? manual.activeMs : null,
              panelMs: paired ? panel.activeMs : null,
              stageDeltaMs: paired ? difference(panel.phaseMs, manual.phaseMs) : null,
              intervalDeltaMs: paired ? difference(panel.intervals.ms, manual.intervals.ms) : null,
              panelMinusManualMs: paired ? panel.activeMs - manual.activeMs : null,
              identicalInput: false,
            },
          ];
        },
      );
  function participation(group) {
    return [
      ...(source !== 'human' ? ['脚本回归，不计真人用时'] : []),
      ...(group.some((r) => r.familiarity === 'repeat') ? ['已练过该题型'] : []),
      ...(group.some((r) => r.familiarity === 'unknown') ? ['题型熟悉度未知'] : []),
    ];
  }
  const strictComparisons = compatible.map((c) => {
    const extra = details
      .filter((x) => x.topic === c.topic)
      .flatMap((x) => x.warnings.map((w) => (x.method === 'manual' ? '手选' : '面板') + ' · ' + w));
    if (v6) extra.push(...participation(formal.filter((r) => r.topic === c.topic)));
    if (!extra.length) return c;
    return {
      ...c,
      paired: false,
      reasons: [...c.reasons, ...extra],
      manualMs: null,
      panelMs: null,
      panelMinusManualMs: null,
      stageDeltaMs: null,
      intervalDeltaMs: null,
    };
  });
  const comparisons = v3 ? strictComparisons : compatible;
  const scenarios = v5 ? studyGroups(plan.slice(warmCount), formal, details, source, v6) : undefined;
  let quickComparison;
  if (quick) {
    const reasons = [...reasonsFor(formal), ...details.flatMap((x) => x.warnings)];
    if (v6) reasons.push(...participation(formal));
    if (formal.some((r) => r.mixed)) reasons.push('快速轮展开或改用完整核对');
    const full = formal.find((r) => r.style === 'full'),
      compact = formal.find((r) => r.style === 'compact');
    const paired = !reasons.length;
    quickComparison = {
      paired,
      reasons,
      fullMs: paired ? full.activeMs : null,
      compactMs: paired ? compact.activeMs : null,
      compactMinusFullMs: paired ? compact.activeMs - full.activeMs : null,
      intervalDeltaMs: paired ? difference(compact.intervals.ms, full.intervals.ms) : null,
      warmup: rows
        .slice(0, warmCount)
        .map((r) => ({ style: r.style, activeMs: r.activeMs, mixed: r.mixed })),
    };
  }
  return {
    ...(v3
      ? { build: data.build, session: data.session, compatibilityTotals: pairTotals(compatible) }
      : {}),
    ...(quick ? { quickComparison } : {}),
    ...(v5 ? { scenarios } : {}),
    ...(diagnostic ? { diagnostic: diagnosticSummary(formal, v6) } : {}),
    ...(v3 && data.bank ? { bank: data.bank } : {}),
    quality: { rounds: details, strictComparisons, strictTotals: pairTotals(strictComparisons) },
    ...(v5 && !v6 ? { legacyCorrection: correctV5(rounds.slice(warmCount), formal) } : {}),
    ...(v6 ? { observation: decisionCounts(formal), processComparisons: compatible } : {}),
    format: v6
      ? 'agent-rolecast/panel-summary-v6'
      : v5
        ? 'agent-rolecast/panel-summary-v5'
        : v4
          ? 'agent-rolecast/panel-summary-v4'
          : v3
            ? 'agent-rolecast/panel-summary-v3'
            : modern
              ? 'agent-rolecast/panel-summary-v2'
              : 'agent-rolecast/panel-summary-v1',
    inputFormat: format,
    baseline: baseline ?? 'legacy',
    rotation: data.rotation ?? 0,
    host,
    source,
    course,
    first,
    variant,
    experience,
    configuration,
    warmup: quick ? null : (rows.find((r) => r.topic === 'warm' && r.method === 'panel') ?? null),
    manualWarmup: rows.find((r) => r.topic === 'warm' && r.method === 'manual') ?? null,
    rounds: formal,
    comparisons,
    totals: pairTotals(comparisons),
    planned: plan.length - warmCount,
    humanOperations:
      source === 'human'
        ? workflow.map((r) => ({
            topic: r.topic,
            variant: r.variant,
            method: r.method,
            activeMs: r.activeMs,
          }))
        : null,
    completed: formal.filter((x) => x.done).length,
    unfinished: plan.length - warmCount - formal.filter((x) => x.done).length,
    conclusion: '不同材料的描述性对照，存在顺序与难度差异。脚本仅用于回归，不能证明真实节省。',
  };
}
export function mergeStudies(inputs, distinct = false) {
  check(inputs.length >= 2 && inputs.length <= 32);
  const reports = inputs.map(summarizeStudy);
  const seen = new Map(),
    sessions = new Map(),
    groups = new Map();
  for (const [i, report] of reports.entries()) {
    const key = JSON.stringify([
      report.host,
      report.baseline,
      report.bank ?? null,
      report.rotation,
      report.course,
      report.first,
      report.variant,
      inputs[i].setup.events,
      ...inputs[i].rounds.map((r) => r.events.filter(([, code]) => !extraEvent(code))),
    ]);
    const session = report.host + '/' + report.session;
    if (report.session) {
      check(
        !sessions.has(session) || sessions.get(session) === report.inputFormat,
        '同一会话不能跨版本重复汇总',
      );
      sessions.set(session, report.inputFormat);
    }
    check(!seen.has(key) || (distinct && seen.get(key) === report.inputFormat), '同一份练习不能重复汇总');
    seen.set(key, report.inputFormat);
    for (const r of report.rounds) {
      const dims = {
        host: report.host,
        source: report.source,
        inputFormat: report.inputFormat,
        baseline: report.baseline,
        rotation: report.rotation,
        course: report.course,
        first: report.first,
        experience: report.experience,
        topic: r.topic,
        method: r.method,
        variant: r.variant,
        order: r.order,
        exposure: r.exposure,
        ...(r.familiarity ? { familiarity: r.familiarity } : {}),
        ...(r.condition ? { condition: r.condition } : {}),
        ...(r.example != null ? { example: r.example } : {}),
        fault: r.fault ?? null,
        ...(r.style ? { style: r.style, mixed: r.mixed } : {}),
        ...(report.bank ? { bank: report.bank } : {}),
      };
      const k = JSON.stringify(dims);
      if (!groups.has(k))
        groups.set(k, {
          ...dims,
          samples: 0,
          finished: 0,
          firstPass: 0,
          timed: 0,
          activeMs: 0,
          errors: 0,
          blind: 0,
        });
      const g = groups.get(k);
      if (report.observation) {
        const counts = decisionCounts([r]);
        g.decisions ??= {
          blockedAccept: 0,
          blockedReturn: 0,
          wrongReason: 0,
          freeDecisions: 0,
          unexpectedButton: 0,
          missingEligible: 0,
          completeEligible: 0,
          firstAcceptErrors: 0,
          firstReturnErrors: 0,
        };
        for (const field of [
          'blockedAccept',
          'blockedReturn',
          'wrongReason',
          'freeDecisions',
          'unexpectedButton',
        ])
          g.decisions[field] += counts[field];
        g.decisions.missingEligible += counts.firstAcceptError.eligible;
        g.decisions.completeEligible += counts.firstReturnError.eligible;
        g.decisions.firstAcceptErrors += counts.firstAcceptError.errors;
        g.decisions.firstReturnErrors += counts.firstReturnError.errors;
      }
      g.samples++;
      g.finished += Number(r.done);
      g.firstPass += Number(r.firstPass);
      g.errors += Object.values(r.errors).reduce((a, b) => a + b, 0);
      g.blind += r.errors.blind;
      if (r.activeMs != null) {
        g.timed++;
        g.activeMs += r.activeMs;
      }
    }
  }
  return {
    format: inputs.some((x) => x.format === studyFormatV6)
      ? 'agent-rolecast/panel-groups-v6'
      : inputs.some((x) => x.format === studyFormatV5)
        ? 'agent-rolecast/panel-groups-v5'
        : inputs.some((x) => x.format === studyFormatV4)
          ? 'agent-rolecast/panel-groups-v4'
          : inputs.some((x) => x.format === studyFormatV3)
            ? 'agent-rolecast/panel-groups-v3'
            : inputs.some((x) => x.format === studyFormatV2)
              ? 'agent-rolecast/panel-groups-v2'
              : 'agent-rolecast/panel-groups-v1',
    reports,
    groups: [...groups.values()].map((g) => ({ ...g, activeMs: g.timed ? g.activeMs : null })),
  };
}
