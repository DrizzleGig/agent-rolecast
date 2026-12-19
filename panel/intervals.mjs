// The action boundaries exist in both versions. A span may include work on another task.
export const intervals = {
  reading: '读题',
  firstSubmit: '首次提交前',
  reconcile: '未决到对账',
  decision: '回包到处置',
  nextSubmit: '后续提交前',
  retry: '退回到补交',
  finish: '收尾',
};
export function emptyTimes(labels) {
  return Object.fromEntries(Object.keys(labels).map((k) => [k, 0]));
}
export function difference(left, right) {
  return Object.fromEntries(Object.keys(left).map((k) => [k, left[k] - right[k]]));
}

// Only called after validating the sequence. Never estimate missing time.
export function measureIntervals(events, desc, expected) {
  if (expected == null || !desc || desc.fault) return null;
  const ms = emptyTimes(intervals);
  const split = desc.method === 'panel' ? { untilOpen: 0, openToDecision: 0 } : null;
  const totalAccepts = events.filter((e) => e[1] === 'accept').length;
  let phase = 'reading',
    opened = false,
    accepted = 0,
    overlap = false;
  for (let i = 1; i < events.length; i++) {
    const [at, code, delay] = events[i],
      [prev, before] = events[i - 1];
    if (before === 'pause') continue;
    const dt = at - prev - delay;
    ms[phase] += dt;
    if (phase === 'decision' && split) split[opened ? 'openToDecision' : 'untilOpen'] += dt;
    if (
      ['decision', 'reconcile'].includes(phase) &&
      (/^(review|approve)/.test(code) || code === 'handoff')
    )
      overlap = true;
    switch (code) {
      case 'ready':
        phase = 'firstSubmit';
        break;
      case 'lost':
        phase = 'reconcile';
        break;
      case 'reconcile':
      case 'send':
        phase = 'decision';
        opened = false;
        break;
      case 'inspect':
        opened = true;
        break;
      case 'return':
        phase = 'retry';
        break;
      case 'accept':
        phase = ++accepted === totalAccepts ? 'finish' : 'nextSubmit';
        break;
    }
  }
  if (
    Object.values(ms).reduce((s, v) => s + v, 0) !== expected ||
    (split && split.untilOpen + split.openToDecision !== ms.decision)
  )
    throw Error('操作区间与总时长不符');
  return { ms, inspection: split, overlap };
}
export function reasonsFor(group) {
  const reasons = [];
  if (group.length !== 2) reasons.push('缺少一轮');
  if (group.some((r) => !r.done)) reasons.push('提前结束');
  if (group.some((r) => r.issues.includes('interrupted'))) reasons.push('计时中断');
  if (group.some((r) => r.issues.includes('unconfirmed'))) reasons.push('接口或接收结果未确认');
  if (group.some((r) => r.issues.includes('duration'))) reasons.push('关键时长不足');
  if (group.some((r) => r.exposure === 'repeat')) reasons.push('已见材料');
  if (group.some((r) => r.exposure === 'unknown')) reasons.push('见题情况不确定');
  return reasons;
}
export function pairTotals(comparisons) {
  const valid = comparisons.filter((c) => c.paired);
  if (!valid.length) return null;
  const sum = (key) => valid.reduce((s, r) => s + r[key], 0);
  const manualMs = sum('manualMs'),
    panelMs = sum('panelMs'),
    deltaMs = panelMs - manualMs;
  const intervalDeltaMs = emptyTimes(intervals);
  for (const c of valid)
    for (const k of Object.keys(intervalDeltaMs)) intervalDeltaMs[k] += c.intervalDeltaMs[k];
  return {
    pairs: valid.length,
    topics: valid.map((c) => c.topic),
    manualMs,
    panelMs,
    deltaMs,
    deltaPercent: (100 * deltaMs) / manualMs,
    intervalDeltaMs,
  };
}
