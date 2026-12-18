import { compare } from '../dist/index.js';
import { ensure } from '../review/contract.mjs';
import { checkTurn, turnParams } from './session.mjs';

const numeric = [
  'totalTokens',
  'inputTokens',
  'outputTokens',
  'cachedInputTokens',
  'cacheWriteInputTokens',
  'reasoningOutputTokens',
];
function tokens(total) {
  if (!total || !Number.isSafeInteger(total.totalTokens) || total.totalTokens < 0) return null;
  return Object.fromEntries(
    numeric.map((k) => [k, Number.isSafeInteger(total[k]) && total[k] >= 0 ? total[k] : null]),
  );
}
// Codex reports cumulative counters for a thread. Only the increment belongs to this permit.
export function usageDelta(total, baseline) {
  const a = tokens(total),
    b = tokens(baseline);
  if (!a || !b) return null;
  const diff = {};
  for (const key of numeric) {
    if (a[key] === null && b[key] === null) {
      diff[key] = null;
      continue;
    }
    if (a[key] === null || b[key] === null || a[key] < b[key]) return null;
    diff[key] = a[key] - b[key];
  }
  if (
    diff.inputTokens == null ||
    diff.outputTokens == null ||
    diff.inputTokens + diff.outputTokens !== diff.totalTokens ||
    (diff.cachedInputTokens ?? 0) + (diff.cacheWriteInputTokens ?? 0) > diff.inputTokens ||
    (diff.reasoningOutputTokens ?? 0) > diff.outputTokens
  )
    return null;
  return diff;
}
export function evidence(thread, route) {
  return {
    threadId: thread.threadId,
    turnId: null,
    thread: thread.ack,
    submitted: { ...route, speed: 'standard' },
    settings: [],
    reroutes: [],
    usage: null,
    retriesObserved: 0,
    interruptRequested: false,
    deviation: null,
    // These two layers require independent evidence. A turn receipt cannot populate either.
    request: { model: null, effort: null, count: null },
    service: { model: null, effort: null },
  };
}
// One invocation, including when the RPC reply is lost. The caller commits its send fence in beforeSend.
export async function runTurn({
  session,
  thread,
  prior,
  route,
  text,
  beforeSend,
  save = () => {},
  onTool,
  stop = () => false,
  timeoutMs = 180000,
  params = turnParams(thread.threadId, route, text),
}) {
  const { rpc } = session;
  const state = evidence(thread, route),
    finished = Promise.withResolvers();
  let reply = '',
    terminal = null,
    timer,
    abortTimer,
    interval,
    done = false,
    stopSent = false;
  const interrupt = () => {
    state.interruptRequested = true;
    if (stopSent || !state.turnId || done) return;
    stopSent = true;
    void rpc
      .request('turn/interrupt', { threadId: state.threadId, turnId: state.turnId }, 5000)
      .catch(() => {});
    abortTimer = setTimeout(() => finished.resolve(null), 8000);
  };
  const drift = (reason) => {
    state.deviation ??= reason;
    interrupt();
  };
  const checkpoint = () => {
    try {
      const paused = save(structuredClone(state));
      if (typeof paused === 'string' && paused && !state.interruptRequested) {
        state.budgetStop = paused;
        interrupt();
      }
    } catch {
      drift('证据写入失败');
    }
  };
  const owns = (p) => p.threadId === state.threadId && !!state.turnId && p.turnId === state.turnId;
  function bind(id) {
    if (!id || (prior && id === prior.turnId) || (state.turnId && state.turnId !== id)) {
      drift('工作轮编号不符');
      return false;
    }
    state.turnId = id;
    if (state.interruptRequested) interrupt();
    return true;
  }
  rpc.listen(
    (method, p) => {
      if (done) return;
      if (method === 'account/updated') {
        drift('账号发生变化');
        checkpoint();
        return;
      }
      if (p.threadId !== state.threadId) return;
      if (method === 'thread/settings/updated') {
        const s = p.threadSettings ?? {};
        const current = {
          provider: s.modelProvider ?? null,
          model: s.model ?? null,
          effort: s.effort ?? null,
          speed: s.serviceTier === 'default' ? 'standard' : (s.serviceTier ?? null),
        };
        state.settings.push(current);
        if (compare(route, current).decision !== 'allow' || current.speed !== 'standard')
          drift('Codex 报告配置发生变化或字段缺失');
        checkpoint();
        return;
      }
      if (method === 'turn/started') {
        bind(p.turn?.id);
        checkpoint();
        return;
      }
      if (method === 'turn/completed') {
        if (!p.turn?.id || p.turn.id !== state.turnId) return;
        if (!['completed', 'interrupted', 'failed'].includes(p.turn.status)) return;
        if (terminal && terminal !== p.turn.status) drift('终态不一致');
        terminal = p.turn.status;
        for (const item of p.turn.items ?? [])
          if (item.type === 'agentMessage' && typeof item.text === 'string') reply = item.text;
        finished.resolve(terminal);
        return;
      }
      if (!owns(p)) return;
      if (method === 'item/completed' && p.item?.type === 'agentMessage') {
        reply = p.item.text;
        return;
      }
      if (method === 'model/rerouted') {
        state.reroutes.push({
          from: p.fromModel ?? null,
          to: p.toModel ?? null,
          reason: p.reason ?? null,
        });
        drift('Codex 报告模型重路由');
        checkpoint();
      }
      if (method === 'thread/tokenUsage/updated') {
        const total = tokens(p.tokenUsage?.total);
        if (prior) {
          const delta = usageDelta(total, prior.usage);
          if (!delta || (state.cumulative && !usageDelta(total, state.cumulative))) {
            state.usage = null;
            state.invalidMeter = true;
            drift('复用线程累计计量缺失或倒退，停止并隔离');
          } else if (delta.totalTokens > 0 && !state.invalidMeter) {
            state.cumulative = total;
            state.usage = delta;
          }
          checkpoint();
        } else if (total && (!state.usage || total.totalTokens >= state.usage.totalTokens)) {
          state.usage = total;
          checkpoint();
        }
      }
      if (method === 'error' && p.willRetry) {
        state.retriesObserved++;
        checkpoint();
      }
    },
    (p) => {
      if (!owns(p) || state.interruptRequested || !onTool || stop()) {
        drift('工具请求超出授权范围');
        checkpoint();
        return null;
      }
      try {
        return onTool(p);
      } catch {
        drift('工具请求未通过范围检查');
        checkpoint();
        return null;
      }
    },
  );
  try {
    await session.recheck(!!prior);
    checkTurn(thread, route, text, params);
    ensure(!state.deviation && !stop(), 'STOPPED', '工作已取消或配置失效');
    beforeSend(structuredClone(state), params);
    // Nothing asynchronous may intervene between the durable fence and this sole turn/start.
    const started = rpc.request('turn/start', params);
    timer = setTimeout(() => {
      interrupt();
      checkpoint();
      if (!state.turnId) finished.resolve(null);
    }, timeoutMs);
    interval = setInterval(() => {
      try {
        if (stop() && !state.interruptRequested) {
          interrupt();
          checkpoint();
        }
      } catch {
        drift('许可状态不可用');
      }
    }, 350);
    const result = await started;
    if (!bind(result?.turn?.id)) return { state, terminal: null, reply: '' };
    checkpoint();
    await Promise.race([finished.promise, rpc.closed]);
    if (prior && terminal === 'completed' && !state.usage) {
      state.deviation ??= '复用线程缺少可靠的增量计量，结果隔离';
      checkpoint();
    }
    return { state, terminal, reply: typeof reply === 'string' ? reply : '' };
  } finally {
    done = true;
    clearInterval(interval);
    clearTimeout(timer);
    clearTimeout(abortTimer);
    rpc.listen(() => {});
  }
}
