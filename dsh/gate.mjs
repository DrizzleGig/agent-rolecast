import { digest, ensure } from '../review/contract.mjs';

export function same(a, b) {
  return (
    !!a && !!b && ['provider', 'model', 'effort'].every((k) => typeof a[k] === 'string' && a[k] === b[k])
  );
}

// Called only over the supervised process's private pipes. The browser cannot
// supply observations, grant a network attempt or alter an in-flight job.
export function gate(job, profile, { commit = () => {}, stopped = () => false, onTool } = {}) {
  const state = {
    threadId: null,
    turnId: null,
    parent: null,
    preset: job.preset,
    approved: job.route,
    attempts: [],
    deviation: null,
    interruptRequested: false,
    prevented: 0,
    usage: null,
    service: { model: null, effort: null },
    tools: 0,
    allowed: 0,
    retries: 0,
  };
  let current,
    bound = false,
    halted = false,
    toolStep = false;
  const used = new Set();
  function deny(reason, bypass = false) {
    halted = true;
    state.deviation ??= reason;
    if (current && !current.sent) current.blocked = reason;
    if ((current && !current.sent) || bypass) state.prevented++;
    commit(state, 'deny');
    return false;
  }
  function observe(e) {
    let output;
    if (halted || stopped()) {
      state.interruptRequested = true;
      return false;
    }
    if (e.kind === 'bind') {
      if (
        bound ||
        digest(e.profile) !== digest(profile) ||
        !same(job.route, e.prepared) ||
        !e.local ||
        e.backend !== 'spawn' ||
        e.preset !== job.preset ||
        !e.child ||
        !e.run ||
        !e.parent ||
        e.parent === e.child ||
        e.order !== digest(job.text)
      )
        return deny('绑定、权限目录、预设或准备值与确认不符');
      bound = true;
      Object.assign(state, { threadId: e.child, turnId: e.run, parent: e.parent, prepared: e.prepared });
      return true;
    }
    if (e.kind === 'bypass') return deny('缺少本次调用的流检查记录，已在网络出口拒绝', true);
    if (!bound || state.threadId !== e.child || state.turnId !== e.run)
      return deny('调用无法归属原子会话');
    if (e.kind === 'stream') {
      const previous = current;
      const kind = previous ? (toolStep ? 'tool' : 'retry') : 'first';
      current = {
        index: state.attempts.length + 1,
        kind,
        selected: e.selected,
        header: e.header,
        headerSeq: e.headerSeq,
        inherited: !!previous && previous.headerSeq === e.headerSeq,
        stream: e.route,
        sent: false,
        wire: null,
        status: null,
        reported: null,
        usage: null,
      };
      state.attempts.push(current);
      toolStep = false;
      if (
        !same(e.selected, job.route) ||
        !same(e.header, job.route) ||
        !same(e.route, job.route) ||
        !Number.isInteger(e.headerSeq) ||
        !e.policy
      )
        return deny('转交适配器前发现模型、档位、请求头或授权变化');
      if (kind === 'retry') {
        if (
          !e.retry ||
          !previous.sent ||
          ![429, 500, 502, 503, 504, 529].includes(previous.status) ||
          state.retries >= job.retryLimit
        )
          return deny('重试未获批准或上次发送结果不明');
        state.retries++;
      } else if (e.retry) return deny('重试与步骤不匹配');
      if (state.allowed >= job.requestLimit) return deny('已达到本项批准的请求上限');
      if (e.index !== current.index) return deny('请求顺序不一致');
      commit(state, 'stream');
      return true;
    }
    if (!current || current.index !== e.index) return deny('缺少有效的调用记录');
    if (e.kind === 'wire') {
      current.wire = e.route;
      if (current.sent || !same(e.route, job.route) || !e.valid)
        return deny('出站前发现序列化参数、会话、工具或出口与确认不符');
      current.sent = true;
      state.allowed++;
      const over = commit(state, 'wire');
      if (typeof over === 'string' && over) {
        current.sent = false;
        state.allowed--;
        return deny(over);
      }
      return true;
    }
    if (!current.sent) return deny('尚未批准出站');
    if (e.kind === 'response') {
      if (current.status !== null) return deny('响应重复');
      current.status = e.status;
    } else if (e.kind === 'report') {
      current.reported = e.model;
      state.reportedModel = e.model;
      if (e.model !== job.route.model) return deny('响应声明模型不符，请求可能已计费');
    } else if (e.kind === 'usage') {
      if (current.usage || !Number.isSafeInteger(e.tokens) || e.tokens < 0) return deny('用量记录异常');
      current.usage = { totalTokens: e.tokens };
      for (const k of ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens']) {
        if (e[k] !== undefined) {
          if (!Number.isSafeInteger(e[k]) || e[k] < 0) return deny('用量明细异常');
          current.usage[k] = e[k];
        }
      }
      state.usage = { totalTokens: (state.usage?.totalTokens ?? 0) + e.tokens };
    } else if (e.kind === 'tool') {
      if (
        !current.status ||
        current.status >= 400 ||
        (e.name === 'rolecast_check' ? !job.check : e.name !== undefined || !job.targets?.length) ||
        !onTool ||
        !e.callId ||
        used.has(e.callId)
      )
        return deny('未授权或重复的工具调用');
      try {
        const result = onTool({ tool: e.name ?? 'stage_file', callId: e.callId, arguments: e.args });
        if (e.name === 'rolecast_check') output = { text: result.contentItems[0].text };
      } catch {
        return deny('工具调用超出许可范围');
      }
      used.add(e.callId);
      toolStep = true;
      state.tools++;
    } else return deny('无法验证调用阶段');
    commit(state, e.kind);
    return output ?? true;
  }
  function settle(result) {
    ensure(
      bound && result?.run === state.turnId && result.child === state.threadId,
      'UNBOUND',
      '子会话没有可信的结束记录',
    );
    if (result.stopped || stopped()) state.interruptRequested = true;
    if (result.terminal === 'completed' && (!current?.sent || current.status !== 200 || toolStep))
      deny('结束与出站记录不符');
    return {
      state,
      terminal: state.interruptRequested
        ? 'interrupted'
        : state.deviation
          ? 'failed'
          : result.terminal === 'completed'
            ? 'completed'
            : 'failed',
      reply: result.reply ?? '',
    };
  }
  return { state, observe, settle };
}
