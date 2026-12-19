import { digest, ensure } from './contract.mjs';
import { choose, integer, shape, slug } from '../dist/planner/schema.js';
import { sum } from './pricing.mjs';

export const maxGap = 20000;
const phases = ['operation', 'rework', 'acceptance', 'preparation'];
const transitions = {
  idle: ['received'],
  received: ['away', 'finished', 'stopped'],
  away: ['back'],
  back: ['away', 'finished', 'stopped'],
  finished: [],
  stopped: [],
};
export function unpack(row) {
  const x = JSON.parse(row.body);
  ensure(
    x.id === row.id &&
      x.plan === row.plan &&
      x.end === row.last &&
      Number(x.active) === row.active &&
      digest(x) === row.seal,
    'STORAGE',
    '计时记录校验失败',
  );
  return x;
}
function write(engine, x) {
  engine.sql(
    'INSERT INTO activity VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET last=excluded.last, active=excluded.active,body=excluded.body,seal=excluded.seal',
    x.id,
    x.plan,
    x.end,
    Number(x.active),
    JSON.stringify(x),
    digest(x),
  );
  return x;
}
// A heartbeat confirms only the preceding short interval. A lost tab cannot charge hours.
// Timing is separate from approval ticks. Editing time never changes a permit.
export function clockAction(engine, plan, rev, raw) {
  return engine.tx(() => {
    const cmd = choose(raw?.action, ['begin', 'pause', 'pulse', 'log', 'mark'], '计时操作'),
      begin = ['begin', 'log'].includes(cmd);
    const mark = cmd === 'mark';
    const p = shape(
      raw,
      [
        'action',
        'key',
        ...(mark ? ['phase', 'complete'] : []),
        ...(begin ? ['phase', 'task'] : []),
        ...(cmd === 'log' ? ['seconds'] : []),
      ],
      '计时',
    );
    const key = slug(p.key, '计时编号');
    const now = engine.now();
    const prior = engine.one('SELECT * FROM activity WHERE id=?', key);
    if (prior) {
      const x = unpack(prior);
      ensure(x.plan === plan && x.revision === rev, 'PLAN_STALE', '请核对当前计时任务');
      if (begin || mark) {
        ensure(x.intent === digest(p), 'CONFLICT', '计时编号已使用');
        return x;
      }
      if (!x.active) return x;
      const gap = now - x.end;
      if (gap < 0 || gap > maxGap) {
        x.active = false;
        x.interrupted = true;
      } else {
        x.ms += gap;
        x.end = now;
        if (cmd === 'pause') x.active = false;
      }
      return write(engine, x);
    }
    if (mark) {
      const { doc, tick } = engine.editable(plan, rev);
      const { marker, last, active } = activity(engine, plan);
      ensure(!active, 'BUSY', '请先暂停人工计时');
      ensure(transitions[marker]?.includes(p.phase) && now >= last, 'CONFLICT', '请刷新目标计时记录');
      const ending = ['finished', 'stopped'].includes(p.phase);
      ensure(
        p.complete === undefined || (ending && typeof p.complete === 'boolean'),
        'INPUT',
        '只能在结束时核对人工时间',
      );
      if (p.phase === 'finished')
        ensure(
          doc.rows.every((row) => engine.status(doc, row).state === 'accepted'),
          'NOT_READY',
          '还有必要步骤未验收',
        );
      return write(engine, {
        id: key,
        plan,
        revision: rev,
        tick,
        mark: true,
        phase: p.phase,
        complete: p.complete === true,
        intent: digest(p),
        start: now,
        end: now,
        ms: 0,
        active: false,
      });
    }
    ensure(begin, 'MISSING', '计时不存在');
    const { doc } = engine.editable(plan, rev);
    if (cmd === 'begin') ensure(activity(engine, plan).marker !== 'away', 'BUSY', '请先记录返回');
    const phase = choose(p.phase, phases, '计时类别');
    if (p.task != null) engine.item(doc, slug(p.task, '任务'));
    const open = engine.one('SELECT * FROM activity WHERE active=1');
    if (open) {
      const x = unpack(open);
      ensure(now - x.end > maxGap || now < x.end, 'BUSY', '本项目已有计时，请先停止计时或等待旧窗口超时');
      x.active = false;
      x.interrupted = true;
      write(engine, x);
    }
    const manual = cmd === 'log';
    return write(engine, {
      id: key,
      plan,
      revision: rev,
      task: p.task ?? null,
      phase,
      manual,
      intent: digest(p),
      start: now,
      end: now,
      ms: manual ? integer(p.seconds, '补录秒数', 1, 86400) * 1000 : 0,
      active: !manual,
    });
  });
}
const duration = (entries) => (entries.length ? sum(entries.map((x) => x.ms)) / 1000 : null);
export function summarizeTime(entries, usage) {
  const human = Object.fromEntries(
    phases
      .filter((k) => k !== 'preparation' || entries.some((x) => x.phase === k))
      .map((k) => [k, duration(entries.filter((x) => x.phase === k))]),
  );
  const sent = usage.filter((x) => x.started),
    known = sent.filter((x) => Number.isFinite(x.waitSeconds)),
    repeat = sent.filter((x) => !x.first);
  const seconds = (xs) => (xs.length ? sum(xs.map((x) => x.waitSeconds)) : null);
  const lines = sent.filter((x) => x.transfer);
  return {
    human,
    loggedSeconds: duration(entries),
    segments: entries.length,
    manualSeconds: duration(entries.filter((x) => x.manual)),
    interrupted: entries.filter((x) => x.interrupted).length,
    model: {
      attempts: sent.length,
      timed: known.length,
      knownSeconds: seconds(known),
      seconds: seconds(sent),
      retries: repeat.length,
      retrySeconds: seconds(repeat),
    },
    handoff: {
      measured: lines.length,
      sourceBytes: sum(lines.map((x) => x.transfer.sourceBytes)),
      submittedBytes: sum(lines.map((x) => x.transfer.submittedBytes)),
      excerptReduction: sum(lines.map((x) => x.transfer.excerptReduction)),
      reused: lines.filter((x) => x.transfer.mode === 'reuse').length,
    },
  };
}
function activity(engine, id) {
  const now = engine.now();
  const entries = engine.all('SELECT * FROM activity WHERE plan=? ORDER BY rowid DESC', id).map((row) => {
    const x = unpack(row);
    if (x.active && (now < x.end || now - x.end > maxGap)) {
      x.active = false;
      x.interrupted = true;
    }
    return x;
  });
  const marks = entries.filter((x) => x.mark).reverse();
  const marker = marks.at(-1)?.phase ?? 'idle';
  return {
    entries: entries.filter((x) => !x.mark),
    marks,
    marker,
    last: marks.at(-1)?.end ?? 0,
    active: entries.find((x) => x.active) ?? null,
  };
}
export function timeView(engine, id, usage) {
  const { entries, marker } = activity(engine, id);
  const tasks = new Set([...usage.map((x) => x.task), ...entries.map((x) => x.task)]);
  return {
    marker,
    summary: summarizeTime(entries, usage),
    byTask: [...tasks].map((task) => ({
      task,
      ...summarizeTime(
        entries.filter((x) => x.task === task),
        usage.filter((x) => x.task === task),
      ),
    })),
    active: entries.find((x) => x.active) ?? null,
    latest: entries.slice(0, 30),
  };
}

// A separate read of the sealed segments is used only when a worksheet is requested.
// Keep relative offsets in the sheet. The recent-activity list is deliberately truncated.
export function trialClock(engine, plan) {
  const { entries, marks, marker } = activity(engine, plan.id);
  const first = marks[0],
    last = marks.at(-1);
  const ended = ['finished', 'stopped'].includes(marker);
  const starts = [
    ...entries.map((x) => x.start),
    ...marks.map((x) => x.start),
    ...plan.usage.map((x) => x.at),
  ].filter(Number.isFinite);
  const zero = starts.reduce((a, b) => Math.min(a, b), Infinity);
  const offset = (ms) => (Number.isFinite(ms) ? (ms - zero) / 1000 : null);
  const periods = entries.map((x) =>
    x.manual
      ? { phase: x.phase, seconds: x.ms / 1000 }
      : {
          phase: x.phase,
          span: [offset(x.start), offset(x.end)],
          interrupted: !!(x.interrupted || x.active),
        },
  );
  for (const [i, m] of marks.entries()) {
    if (m.phase === 'back')
      periods.push({ phase: 'away', span: [offset(marks[i - 1].start), offset(m.start)] });
  }
  const current =
    ended &&
    last.revision === plan.revision &&
    last.tick === plan.tick &&
    !entries.some((x) => x.end > last.start) &&
    !plan.usage.some(
      (x) => x.started && (x.at < first.start || x.at + (x.waitSeconds ?? 0) * 1000 > last.start),
    ) &&
    (marker === 'stopped' || plan.rows.every((r) => r.state === 'accepted'));
  return {
    offset,
    origin: Number.isFinite(zero) ? zero : null,
    stopped: current && marker === 'stopped',
    timing: {
      received: offset(first?.start),
      ended: current ? offset(last.start) : null,
      complete: current && last.complete,
      periods,
    },
  };
}

export function unionSeconds(intervals) {
  let end = -Infinity,
    seconds = 0;
  for (const [a, b] of [...intervals].sort((x, y) => x[0] - y[0])) {
    seconds += Math.max(0, b - Math.max(a, end));
    end = Math.max(end, b);
  }
  return Number(seconds.toFixed(9));
}

export function trialTime(goals, attempts) {
  const periods = goals.flatMap((g) => g.timing.periods);
  const human = periods.filter((x) => x.phase !== 'away');
  const known = human.filter((x) => x.span);
  const seconds = (xs) => (xs.length ? unionSeconds(xs.map((x) => x.span)) : null);
  const recorded = seconds(known);
  const logged = human.filter((x) => !x.span);
  const interrupted = human.filter((x) => x.interrupted).length;
  const spans = attempts.filter((x) => x.wait).map((x) => x.wait);
  const waits = attempts.map(
    (x) => x.waitSeconds ?? (x.wait ? Number((x.wait[1] - x.wait[0]).toFixed(9)) : null),
  );
  const measured = waits.filter(Number.isFinite);
  const windows = goals.map((g) => {
    const t = g.timing;
    if (
      t.received == null ||
      t.ended == null ||
      g.result === 'pending' ||
      t.periods.some((x) => x.span && (x.span[0] < t.received || x.span[1] > t.ended)) ||
      g.attempts.some((x) => x.wait && (x.wait[0] < t.received || x.wait[1] > t.ended))
    )
      return null;
    const away = t.periods.filter((p) => p.phase === 'away').map((p) => p.span);
    const active = t.periods.filter((p) => p.phase !== 'away' && p.span).map((p) => p.span);
    if (unionSeconds(active) + unionSeconds(away) - unionSeconds([...active, ...away]) > 1e-8)
      return null;
    return Number((t.ended - t.received - unionSeconds(away)).toFixed(9));
  });
  const complete =
    goals.every(
      (g, i) =>
        g.timing.complete &&
        windows[i] != null &&
        g.timing.periods.some((x) => x.phase !== 'away' && x.span),
    ) &&
    !logged.length &&
    !interrupted;
  return {
    knownActiveSeconds: recorded,
    activeSeconds: complete ? recorded : null,
    phases: Object.fromEntries(phases.map((k) => [k, seconds(known.filter((x) => x.phase === k))])),
    manualSeconds: logged.length ? sum(logged.map((x) => x.seconds)) : null,
    interrupted,
    waits: attempts.length,
    timed: measured.length,
    intervals: spans.length,
    knownWaitSeconds: measured.length ? sum(measured) : null,
    waitSeconds: waits.length ? sum(waits) : null,
    knownWaitUnionSeconds: spans.length ? unionSeconds(spans) : null,
    waitUnionSeconds: spans.length && spans.length === attempts.length ? unionSeconds(spans) : null,
    elapsedGoals: windows.filter(Number.isFinite).length,
    elapsedSeconds: sum(windows),
  };
}
