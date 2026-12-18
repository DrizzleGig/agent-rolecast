import { digest, ensure } from './contract.mjs';
import { choose, integer, shape, slug } from '../dist/planner/schema.js';
import { sum } from './pricing.mjs';

const maxGap = 20000;
const phases = ['operation', 'rework', 'acceptance'];
function unpack(row) {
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
    const cmd = choose(raw?.action, ['begin', 'pause', 'pulse', 'log'], '计时操作'),
      begin = ['begin', 'log'].includes(cmd);
    const p = shape(
      raw,
      ['action', 'key', ...(begin ? ['phase', 'task'] : []), ...(cmd === 'log' ? ['seconds'] : [])],
      '计时',
    );
    const key = slug(p.key, '计时编号');
    const now = engine.now();
    const prior = engine.one('SELECT * FROM activity WHERE id=?', key);
    if (prior) {
      const x = unpack(prior);
      ensure(x.plan === plan && x.revision === rev, 'PLAN_STALE', '请核对当前计时任务');
      if (begin) {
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
    ensure(begin, 'MISSING', '计时不存在');
    const { doc } = engine.editable(plan, rev);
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
    phases.map((k) => [k, duration(entries.filter((x) => x.phase === k))]),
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
export function timeView(engine, id, usage) {
  const now = engine.now();
  const entries = engine.all('SELECT * FROM activity WHERE plan=? ORDER BY rowid DESC', id).map((row) => {
    const x = unpack(row);
    if (x.active && (now < x.end || now - x.end > maxGap)) {
      x.active = false;
      x.interrupted = true;
    }
    return x;
  });
  const tasks = new Set([...usage.map((x) => x.task), ...entries.map((x) => x.task)]);
  return {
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
