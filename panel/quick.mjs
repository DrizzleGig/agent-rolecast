// Presentation only. Keep the server's sealed order and all acknowledgements intact.
export function reviewOrder(rows, current, summary, approvals = []) {
  const states = new Map(current.map((r) => [r.id, r]));
  return rows
    .map((row) => {
      const c = row.contract,
        state = states.get(row.id);
      const flags = [];
      const locks = c.task.policy?.routes?.[c.host];
      const prior = approvals
        .find((a) => a.snapshot?.rows?.some((r) => r.id === row.id))
        ?.snapshot.rows.find((r) => r.id === row.id);
      const previous = prior?.estimate;
      const ceilingChanged =
        !!previous &&
        !!row.estimate &&
        ['high', 'highCost', 'unit', 'requestLimit'].some((k) => previous[k] !== row.estimate[k]);
      if (ceilingChanged) flags.push('预留上沿变化');
      if (row.change) flags.push('分工有变');
      if (row.retry) flags.push('再次派遣');
      if (
        c.blocked.length ||
        state?.scopeIssue ||
        state?.gaps?.length ||
        state?.workSummary?.clarify ||
        c.task.verification
      )
        flags.push('核对能力与范围');
      if (c.context || (c.receiveFrom ?? c.deps).length) flags.push('交接内容');
      if (
        c.work?.files?.length ||
        c.work?.targets?.length ||
        c.reads.length ||
        c.writes.length ||
        c.materials.length
      )
        flags.push('材料与权限');
      if (row.budgetPauses?.length) flags.push('启动将暂停');
      else if (
        row.budgetWarnings?.length ||
        (row.estimate?.route && (summary.warnings.length || summary.stops.length))
      )
        flags.push('核对预算上沿');
      if (locks?.model || locks?.effort) flags.push('本项手动指定');
      if (c.extensions) flags.push('插件与 Skill');
      if (c.checks?.length) flags.push('交付规范');
      if (c.task.impact === 'high') flags.push('高影响');
      if (row.warnings.length && !flags.length) flags.push('核对提示');
      return { row, flags, ...(ceilingChanged ? { previous } : {}) };
    })
    .toSorted((a, b) => Number(!!b.flags.length) - Number(!!a.flags.length));
}

// An optional display for an unchanged first, fixed-scope text task. Never creates its own permission.
export function compactCandidate(plan) {
  const r = plan.rows[0],
    c = r?.contract,
    t = c?.task,
    b = plan.budgetSummary;
  return !!(
    plan.rows.length === 1 &&
    plan.revision === 1 &&
    !c?.extensions &&
    !plan.bindingStatus?.changed &&
    r.state === 'pending' &&
    !r.attempts &&
    !r.change &&
    !r.lastApproved &&
    !r.permit &&
    !r.run &&
    !r.workSummary?.clarify &&
    !r.workSummary?.migration &&
    !r.workSummary?.evidence &&
    !r.waiting.length &&
    !plan.approvals.length &&
    !r.scopeIssue &&
    !r.gaps.length &&
    !r.warnings.length &&
    !r.budgetWarnings?.length &&
    !r.budgetPauses?.length &&
    c.method === 'agent' &&
    c.route &&
    c.control &&
    c.control.available !== 'advice' &&
    ['document', 'outreach'].includes(t.kind) &&
    t.impact === 'normal' &&
    t.judgment === 'fixed' &&
    !t.external &&
    !t.reviewScope &&
    !/须附编号|迁移后|兼容裁定|回退策略/u.test(
      [c.acceptance, c.deliverable, c.title, t.acceptance].join(' '),
    ) &&
    !t.verification &&
    !t.contextTokens &&
    !t.policy?.routes?.[c.host] &&
    !c.deps.length &&
    !c.receiveFrom?.length &&
    !c.context &&
    !c.checks?.length &&
    !c.blocked.length &&
    !c.materials.length &&
    !c.reads.length &&
    !c.writes.length &&
    c.tools.every((x) => x === 'read') &&
    !c.work?.files?.length &&
    !c.work?.targets?.length &&
    !c.work?.tools?.length &&
    !b.stops.length &&
    !b.warnings.length &&
    !b.paused.length &&
    Number.isFinite(r.estimate?.high)
  );
}
export function compactTicket(plan, body, ordered) {
  if (
    !compactCandidate(plan) ||
    body.rows.length !== 1 ||
    ordered.length !== 1 ||
    ordered[0].flags.length
  )
    return false;
  const r = plan.rows[0],
    ticket = body.rows[0],
    b = body.budgetSummary;
  return (
    body.plan === plan.id &&
    body.revision === plan.revision &&
    body.tick === plan.tick &&
    body.host.binding === plan.host.binding &&
    body.host.host === plan.host.host &&
    r.id === ticket.id &&
    r.stamp === ticket.stamp &&
    !ticket.change &&
    !ticket.lastApproved &&
    !ticket.retry &&
    !!ticket.contract &&
    !ticket.contract.checks?.length &&
    !ticket.contract.materials?.length &&
    !ticket.contract.reads?.length &&
    !ticket.contract.writes?.length &&
    !ticket.contract.receiveFrom?.length &&
    !ticket.contract.deps?.length &&
    !ticket.contract.context &&
    !b.stops.length &&
    !b.warnings.length &&
    !b.paused.length &&
    ['high', 'highCost', 'unit', 'requestLimit'].every((k) => ticket.estimate?.[k] === r.estimate[k]) &&
    b.unit === plan.budgetSummary.unit
  );
}

// Only task-level overrides for the current host can be removed through this editor.
export function setTaskRoute(task, host, model, effort) {
  const lock = { ...task.policy?.routes?.[host] };
  for (const [key, value] of Object.entries({ model, effort })) {
    if (value) lock[key] = value;
    else delete lock[key];
  }
  if (Object.keys(lock).length) {
    task.policy ??= {};
    task.policy.routes ??= {};
    task.policy.routes[host] = lock;
  } else if (task.policy?.routes?.[host]) {
    delete task.policy.routes[host];
    if (!Object.keys(task.policy.routes).length) delete task.policy.routes;
    if (!Object.keys(task.policy).length) delete task.policy;
  }
}

// Render only recorded meter values. Nothing here can change a reservation or request permission.
export function recoveryMeter(run, contract) {
  if (!run || run.worker === 'script') return '';
  if (run.mode === 'codex-worker') {
    const meter = run.codex,
      base = contract?.context?.reuse;
    const valid = (x) => Number.isSafeInteger(x) && x >= 0;
    if (base && (!meter?.threadId || meter.threadId !== base.threadId))
      return (
        '线程不同或无法核实。原线程累计 ' +
        (valid(base.usage?.totalTokens) ? base.usage.totalTokens + ' Token' : '未知') +
        '，当前线程累计 ' +
        (meter?.threadId && !meter.invalidMeter && valid(meter.cumulative?.totalTokens)
          ? meter.cumulative.totalTokens + ' Token'
          : '未知') +
        '。原轮用量待核对，不能跨线程相减。'
      );
    const delta = meter?.usage?.totalTokens;
    if (!meter?.threadId || meter?.invalidMeter || !valid(delta))
      return '本轮 Token 计量待核对。只按同一线程的累计差计入，换线程后分开记录。';
    if (base || meter.cumulative) {
      const total = meter.cumulative?.totalTokens,
        prior = base?.usage?.totalTokens;
      if (!valid(total) || !valid(prior) || !base?.threadId || total - prior !== delta)
        return '原线程累计值与本轮增量无法核实，请按原运行号对账。';
      return (
        '同一线程累计 ' +
        prior +
        ' → ' +
        total +
        ' Token。本轮增量 ' +
        delta +
        ' Token，不能重复计入首轮。'
      );
    }
    return '独立线程本轮已记录 ' + delta + ' Token。更换线程时单独计量，不抵扣其他线程的累计值。';
  }
  if (run.mode !== 'dsh-worker') return '';
  const dsh = run.dsh,
    limit = contract?.requestLimit;
  const sent = Array.isArray(dsh?.attempts) ? dsh.attempts.filter((a) => a?.sent === true) : null;
  if (
    !sent ||
    dsh.attempts.some((a) => typeof a?.sent !== 'boolean') ||
    (sent.length > 0 && (sent[0].kind !== 'first' || sent.slice(1).some((a) => a.kind === 'first'))) ||
    !Number.isInteger(dsh?.allowed) ||
    dsh.allowed !== sent.length ||
    sent.some((a) => !['first', 'tool', 'retry'].includes(a.kind))
  ) {
    return '首次请求、工具续步和自动重试分别占用名额。放行记录待核，剩余次数未知，先按原号对账。';
  }
  const count = (k) => sent.filter((a) => a.kind === k).length;
  const left = Number.isInteger(limit) && limit > 0 && limit >= sent.length ? limit - sent.length : null;
  return (
    '已放行 ' +
    sent.length +
    ' 次（首次 ' +
    count('first') +
    '、工具续步 ' +
    count('tool') +
    '、重试 ' +
    count('retry') +
    '）。' +
    (left === null
      ? '本项剩余次数未知。'
      : left === 0
        ? ['first', 'tool', 'retry']
            .filter((k) => count(k))
            .map((k) => ({ first: '首次', tool: '工具续步', retry: '重试' })[k] + ' ' + count(k) + ' 次')
            .join(' + ') +
          '，已达上限 ' +
          limit +
          ' 次，不能追加请求。'
        : '本项上限 ' + limit + ' 次，名额剩余 ' + left + ' 次，仍受预算及重试上限约束。') +
    (Number.isSafeInteger(contract?.retryLimit)
      ? '自动重试上限 ' + contract.retryLimit + ' 次，已放行 ' + count('retry') + ' 次。'
      : '自动重试上限待核。') +
    '对账不新增派遣，也不重置名额。另行派遣须重新核对并授权。'
  );
}

export function recoveryDecision(run, contract) {
  const state = {
    unknown: '尚无确定的终态回执',
    sending: '提交状态待核对',
    stopping: '尚未收到停止回执',
    running: '等待工作轮完成',
  }[run?.state];
  if (!state) return null;
  const host = run.mode === 'codex-worker' ? 'Codex' : run.mode === 'dsh-worker' ? 'DSH' : '本机模拟';
  const meter = recoveryMeter(run, contract);
  return {
    host,
    state,
    run: run.id,
    action: '请按原运行号对账。对账不会新增派遣，未决前请勿重发。',
    meter,
    detail:
      host === 'Codex'
        ? '同线程只核对累计差，换线程单列。原轮未核实用量保持未知。'
        : host === 'DSH'
          ? '对账不占新名额。首次、工具续步和重试均占名额，耗尽后不能追加。'
          : '仅核对本次模拟回执。',
  };
}
export function recoveryHint(run) {
  if (['unknown', 'sending', 'stopping', 'running'].includes(run?.state))
    return '尚无确定的终态回执。请按原运行号核对，避免重复发起或计费。';
  return '';
}
