// Timing audit is separate from the original v1/v2 scores. No user text or credentials are read.
import { reuseChoice } from './lessons.mjs';

export function inspectReceipts(events, timed) {
  const receipts = [];
  let time = 0,
    opened,
    start,
    mistakes,
    attempt = 1,
    step = 1,
    overlap;
  for (let i = 1; i < events.length; i++) {
    const [at, key, wait] = events[i],
      [prior, previous] = events[i - 1];
    if (previous !== 'pause' && previous !== 'idle' && key !== 'idle') time += at - prior - wait;
    if (key === 'send' || key === 'reconcile') {
      start = time;
      opened = null;
      mistakes = 0;
      overlap = false;
    }
    if (start == null) continue;
    if (key === 'inspect' && opened === null) opened = time;
    if (['wrongDecision', 'wrongReturn', 'wrongReason', 'wrongAccept'].includes(key)) mistakes++;
    if (/^(review|approve|handoff)/.test(key)) overlap = true;
    if (key === 'accept' || key === 'return') {
      receipts.push({
        step,
        attempt,
        result: key,
        ms: timed ? time - start : null,
        toOpenMs: timed && opened !== null ? opened - start : null,
        afterOpenMs: timed && opened !== null ? time - opened : null,
        mistakes,
        overlap,
      });
      start = null;
      if (key === 'accept') {
        step++;
        attempt = 1;
      } else attempt++;
    }
  }
  return receipts;
}

// P7.8/P7.9 fixed reference cards for the offline bank, cross-checked against plan() in tests.
// Match by card, provider, model and effort, never by the presence of a reuse event.
export function referenceCard(host, topic, step) {
  const engineer =
    topic === 'engineering' || (['evidence', 'relay', 'retry', 'resubmit'].includes(topic) && step === 2);
  const diagnosis = topic === 'engineering' && step === 1;
  const dsh = host === 'dsh';
  return {
    person: engineer ? '工程师' : '文档编辑',
    provider: dsh ? 'deepseek-official' : 'rolecast-local',
    model: dsh ? 'deepseek-flash' : diagnosis ? 'gpt-6.3-astra' : 'gpt-6.2-sol',
    effort: !engineer ? 'low' : dsh || diagnosis ? 'high' : 'medium',
  };
}
export function auditRounds(input, rows, v3) {
  const history = new Map();
  let warm;
  return rows.map((row, index) => {
    const { events } = input.rounds[index],
      warnings = [];
    const timed = row.activeMs != null;
    const receipts = inspectReceipts(events, timed);
    for (const d of receipts) {
      if (d.ms === 0 || d.afterOpenMs === 0)
        warnings.push('第 ' + d.step + ' 项第 ' + d.attempt + ' 份回执缺少有效处置时间');
    }
    const choices = [];
    if (row.method === 'manual' && row.fieldErrors) {
      if (input.baseline === 'reset' && row.topic !== 'warm') {
        history.clear();
        if (warm) history.set(warm.person, warm);
      }
      let step = 1,
        shown = false,
        modified = false,
        restored = false,
        retried = false;
      const choice = () => {
        const r = referenceCard(input.host, row.topic, step);
        return reuseChoice(input.host, r, history.get(r.person));
      };
      for (const [, code] of events) {
        if (code === 'reuse' + step) shown = true;
        if (code === 'modified' + step) modified = true;
        if (code === 'restore' + step) restored = true;
        if ((code === 'send' || code === 'lost') && !retried) {
          const can = ['reuse', 'reset'].includes(input.baseline) && choice().match;
          if (shown && !can) warnings.push('第 ' + step + ' 项缺少可沿用的同一组合');
          if (v3 && can && !shown) warnings.push('第 ' + step + ' 项缺少预填记录');
          if (restored && !can && !(input.host === 'dsh' && input.baseline !== 'blank'))
            warnings.push('第 ' + step + ' 项无可恢复的初始设置');
          choices.push({
            step,
            expected: can,
            shown,
            modified: v3 ? modified : null,
            restored: v3 ? restored : null,
            direct: v3 && shown && can ? !modified && !restored : null,
          });
        }
        if (code === 'return') retried = true;
        if (code === 'accept') {
          const r = referenceCard(input.host, row.topic, step);
          history.set(r.person, r);
          if (row.topic === 'warm') warm = r;
          step++;
          shown = modified = restored = retried = false;
        }
      }
    }
    return { topic: row.topic, method: row.method, warnings, receipts, choices };
  });
}
