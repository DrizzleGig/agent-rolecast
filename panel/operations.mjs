// v4 observes only relative milestones. Never infer a click from a later response.
export function operationCode(raw) {
  if (raw === 'background' || raw === 'timeout') return 'idle';
  return raw.replace(/^(emptyReceive|differentReceive)([23])$/, 'badReceive$2');
}
export function gesture(code, { panel, steps, index, reviewed, submitted, unknown, inspected, delay }) {
  const scoped = /^(available|locate|direct)([1-3])$/.exec(code);
  const pick = /^pick([0-7])$/.exec(code);
  const materials = ['listMaterials', 'cancelMaterials'].includes(code);
  if (
    !scoped &&
    !pick &&
    !materials &&
    !['openCheck', 'openQuick', 'confirmClick', 'switchFull'].includes(code)
  )
    return false;
  if (
    !panel ||
    delay ||
    (scoped &&
      (+scoped[2] > steps || (scoped[1] === 'available' && (+scoped[2] !== index + 1 || submitted)))) ||
    (pick && +pick[1] >= 1 << steps) ||
    (materials && (!submitted || unknown || !inspected)) ||
    (['confirmClick', 'switchFull'].includes(code) && !reviewed)
  )
    throw Error('操作类别与当前面板步骤不符');
  return true;
}

export function operations(events, desc, steps, timed) {
  const panel = desc?.method === 'panel';
  const counts = {
    background: 0,
    timeout: 0,
    emptyReceive: 0,
    differentReceive: 0,
    listMaterials: 0,
    cancelMaterials: 0,
    pick: 0,
    locate: 0,
    direct: 0,
    confirmClick: 0,
    switchFull: 0,
  };
  const starts = [],
    receipts = [];
  let time = 0,
    index = 0,
    attempt = 1,
    pending,
    receipt,
    authorized = 0,
    checked = 0;
  const elapsed = (start) => (timed && start != null ? time - start : null);
  const segment = (reason) => {
    pending = {
      step: index + 1,
      reason,
      preApproved: !!(authorized & (1 << index)),
      availableMs: null,
      locateMs: null,
      pickMs: null,
      openMs: null,
      shownMs: null,
      confirmMs: null,
      approvedMs: null,
      sendMs: null,
    };
    starts.push(pending);
  };
  let start = 0,
    arrived,
    opened;
  for (let i = 1; i < events.length; i++) {
    const [at, key, wait] = events[i],
      [prev, last] = events[i - 1];
    if (last !== 'pause' && last !== 'background' && last !== 'timeout') time += at - prev - wait;
    const action = key.replace(/\d$/, '');
    if (Object.hasOwn(counts, action)) counts[action]++;
    const n = Number(key.at(-1)),
      bit = 1 << index;
    if (action === 'review') checked = n;
    if (action === 'approve' || action === 'recovered') authorized |= n;
    if (key === 'save') authorized &= desc?.topic === 'evidence' || desc?.topic === 'relay' ? 3 : 0;
    if (key === 'send' || key === 'lost') authorized &= ~bit;
    if (key === 'return') authorized = 0;
    if (pending) {
      const stamp = (k) => {
        pending[k] ??= elapsed(start);
      };
      if (key === 'available' + (index + 1)) stamp('availableMs');
      if (key === 'locate' + (index + 1)) stamp('locateMs');
      if (action === 'pick' && n & bit) stamp('pickMs');
      if (key === 'direct' + (index + 1) || key === 'openCheck' || key === 'openQuick') stamp('openMs');
      if (action === 'review' && n & bit) stamp('shownMs');
      if (key === 'confirmClick' && checked & bit) stamp('confirmMs');
      if (action === 'approve' && n & bit) stamp('approvedMs');
      if (key === 'send' || key === 'lost') {
        stamp('sendMs');
        pending = null;
      }
    }
    if (key === 'send' || key === 'reconcile') {
      arrived = time;
      opened = panel ? null : time;
      receipt = {
        step: index + 1,
        attempt,
        missing: !![steps[index].incomplete, steps[index].again][attempt - 1],
        first: null,
        firstCorrect: null,
        firstMs: null,
        afterOpenMs: null,
        blocked: 0,
        result: null,
      };
      receipts.push(receipt);
    }
    if (key === 'inspect') opened ??= time;
    if (receipt && ['wrongAccept', 'wrongReturn', 'wrongReason', 'accept', 'return'].includes(key)) {
      if (!receipt.first) {
        receipt.first = key;
        receipt.firstCorrect = !key.startsWith('wrong');
        receipt.firstMs = elapsed(arrived);
        receipt.afterOpenMs = elapsed(opened);
      }
      if (key.startsWith('wrong')) receipt.blocked++;
      else {
        receipt.result = key;
        receipt = null;
      }
    }
    if (key === 'accept') {
      index++;
      attempt = 1;
    }
    if (key === 'return') attempt++;
    if (panel && !desc.fault && index < steps.length && ['ready', 'accept', 'return'].includes(key)) {
      start = time;
      segment(key);
    }
  }
  return { counts, starts, receipts };
}
export function decisionCounts(rows, task) {
  const all = rows
    .flatMap((r) => r.trace?.receipts ?? [])
    .filter((r) => task === undefined || r.task === task);
  const first = all.filter((r) => r.attempt === 1);
  const free = first.filter((r) => !r.disabled && !r.unexpectedButton && r.firstDecision);
  const rate = (missing) => {
    const samples = free.filter((r) => r.missing === missing);
    const errors = samples.filter((r) => r.firstDecision === (missing ? 'accept' : 'return')).length;
    return { eligible: samples.length, errors, rate: samples.length ? errors / samples.length : null };
  };
  const sum = (k) => first.reduce((n, r) => n + r[k], 0);
  return {
    blockedAccept: sum('wrongAccept'),
    blockedReturn: sum('wrongReturn'),
    wrongReason: sum('wrongReason'),
    firstAcceptError: rate(true),
    firstReturnError: rate(false),
    freeDecisions: free.length,
    unexpectedButton: first.filter((r) => r.unexpectedButton).length,
    followups: all.length - first.length,
    ordinaryFalseAccept: null,
    ordinaryFalseReturn: null,
  };
}
export function diagnosticSummary(formal, v6 = false) {
  return ['manual', 'panel'].map((method) => {
    const rows = formal.filter((r) => r.method === method),
      first = rows.flatMap((r) => r.operations.receipts.filter((x) => x.attempt === 1));
    return {
      method,
      rounds: rows.length,
      timed: rows.filter((r) => r.activeMs != null).length,
      completedInterrupted: rows.filter((r) => r.done && r.issues.includes('interrupted')).length,
      decisions: first.filter((x) => x.first).length,
      missing: first.filter((x) => x.missing).length,
      complete: first.filter((x) => !x.missing).length,
      firstCorrect: first.filter((x) => x.firstCorrect).length,
      ...(rows.some((r) => r.trace)
        ? {
            disabled: rows.flatMap((r) => r.trace.receipts).filter((x) => x.attempt === 1 && x.disabled)
              .length,
            freeDecisions: rows
              .flatMap((r) => r.trace.receipts)
              .filter((x) => x.attempt === 1 && !x.disabled && x.firstChoice).length,
          }
        : {}),
      blockedAccept: rows.reduce((a, r) => a + r.actions.wrongAccept, 0),
      blockedReturn: rows.reduce((a, r) => a + r.actions.wrongReturn, 0),
      passedMissing: first.filter((x) => x.missing && x.result === 'accept').length,
      returnedComplete: first.filter((x) => !x.missing && x.result === 'return').length,
      ...(v6 ? decisionCounts(rows) : {}),
      resendAttempts: rows.reduce((a, r) => a + r.errors.recovery, 0),
      submitted: rows.reduce((a, r) => a + r.counts.submissions, 0),
      reconciled: rows.reduce((a, r) => a + r.counts.reconciled, 0),
    };
  });
}
