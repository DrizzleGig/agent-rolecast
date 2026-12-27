import { normalizeUsage, price, sum, monetary } from './pricing.mjs';

const sameRoute = (a, b) =>
  a?.model === b?.model && a?.effort === b?.effort && a?.provider === b?.provider;
import { digest, HANDOFF } from './contract.mjs';
import { sources } from './context.mjs';
// Byte bands keep similar inputs comparable without persisting paths or source text.
function band(bytes) {
  return bytes ? Math.max(9, Math.ceil(Math.log2(bytes))) : 0;
}
function workSize(c, transferred) {
  const files = (c.work?.files ?? []).reduce((n, f) => n + f.size, 0) + (c.extensions?.bytes ?? 0);
  const size = Math.max(c.task.contextTokens ?? 0, Math.ceil(files / 3));
  const count = sources(c).length;
  if (count && !Number.isFinite(transferred)) return null;
  return digest([
    c.persona.card,
    c.acceptance,
    c.deliverable,
    c.task.judgment,
    c.task.impact,
    c.context?.mode ?? 'full',
    band(c.context?.reuse?.priorTokens ?? 0),
    count,
    band(transferred),
    size <= 2048 ? 0 : size <= 8192 ? 1 : 2,
    band(files),
    c.writes.length,
    c.tools.filter((x) => ['write', 'patch'].includes(x)).sort(),
  ]);
}
const sumKnown = (vs) => (vs.some(Number.isFinite) ? sum(vs.filter(Number.isFinite)) : null);
function median(v) {
  const n = v.length,
    a = v.slice().sort((a, b) => a - b);
  return n ? (a[(n - 1) >> 1] + a[n >> 1]) / 2 : null;
}
export function observation(run, row, host, first = true) {
  const c = row.contract,
    route = c.route,
    p = c.budget ?? {};
  const active = ['claimed', 'sending', 'running', 'stopping', 'unknown'].includes(run.state);
  const dsh = run.mode === 'dsh-worker',
    mock = !run.mode;
  let records = [];
  if (run.possiblySent) {
    if (dsh)
      records = (run.dsh?.attempts ?? [])
        .filter((x) => x.sent)
        .map((x) => ({
          kind: x.kind,
          status: x.status,
          usage: normalizeUsage(x.usage, 'dsh'),
          drift: !!x.reported && x.reported !== route.model,
        }));
    else if (mock) records = run.events.map((x) => ({ kind: x.kind, usage: null, units: x.units }));
    else
      records = [
        { kind: 'turn', usage: normalizeUsage(run.codex?.usage, 'codex'), drift: !!run.codex?.deviation },
      ];
    if (!records.length) records = [{ kind: 'unknown', usage: null }];
  }
  const drift = records.some((x) => x.drift);
  const known = records.filter((x) => x.usage);
  const coverage = records.length > 0 && known.length === records.length;
  const tokens = sumKnown(records.map((x) => x.usage?.totalTokens));
  const rate = p.rates?.[route?.model];
  const costs = records.map((x) => (x.drift ? null : price(x.usage, rate)));
  records.forEach((x, i) => {
    x.cost = costs[i];
  });
  const values = (key) => sumKnown(known.map((x) => x.usage[key]));
  const retries = records.filter((x) => x.kind === 'retry');
  return {
    id: run.id,
    plan: run.plan,
    task: run.task,
    at: run.sentAt ?? run.created,
    state: run.state,
    kind: row.kind,
    demand: row.demand,
    host: host.host,
    binding: host.binding,
    version: host.version,
    entry: host.entry,
    workSize: workSize(c, run.transfer?.submittedBytes),
    speed: c.speed,
    role: c.persona.ref,
    checks: c.checks ? digest(c.checks) : null,
    // The receipt timestamp is persisted at the host boundary, before reconciliation and human review.
    waitSeconds:
      !mock &&
      run.terminal &&
      Number.isFinite(run.sentAt) &&
      Number.isFinite(run.lastEvidenceAt) &&
      run.lastEvidenceAt >= run.sentAt
        ? (run.lastEvidenceAt - run.sentAt) / 1000
        : null,
    route,
    first,
    transfer: run.transfer ?? null,
    active,
    started: run.possiblySent,
    unknown: run.possiblySent && !run.terminal,
    accepted: run.state === 'accepted',
    failed: run.possiblySent && ['failed', 'cancelled', 'quarantined', 'abandoned'].includes(run.state),
    feedback: run.feedback ?? null,
    drift,
    steps: records.length,
    measured: known.length,
    tokens,
    coverage,
    input: values('input'),
    output: values('output'),
    cacheRead: values('cacheRead'),
    cacheWrite: values('cacheWrite'),
    reasoning: values('reasoning'),
    requests: dsh ? (run.dsh?.allowed ?? 0) : mock ? run.events.length : null,
    retries: dsh || mock ? retries.length : null,
    retrySignals: run.codex?.retriesObserved ?? null,
    retryTokens: retries.length ? sumKnown(retries.map((x) => x.usage?.totalTokens)) : dsh ? 0 : null,
    unit: p.unit ?? 'tokens',
    cost: costs.length ? sum(costs) : null,
    knownCost: sumKnown(costs),
    reservation: run.reservation ?? null,
    records,
  };
}
// Derive once from sealed attempts. Never add a notification to its own cumulative snapshot.
export function observations(engine, planId) {
  const runs = planId
    ? engine.all('SELECT id FROM attempts WHERE plan=? ORDER BY rowid', planId)
    : engine.all('SELECT id FROM attempts ORDER BY rowid');
  const docs = new Map(),
    seen = new Set(),
    rows = [];
  for (const { id } of runs) {
    const r = engine.run(id),
      key = r.plan + '-' + r.revision;
    if (!docs.has(key)) docs.set(key, engine.doc(r.plan, r.revision));
    const doc = docs.get(key),
      row = engine.item(doc, r.task);
    if (row.contract.method !== 'agent' || (!r.possiblySent && r.state !== 'claimed')) continue;
    const task = r.plan + '/' + r.task;
    rows.push(observation(r, row, doc.host, !seen.has(task)));
    if (r.possiblySent) seen.add(task);
  }
  return rows;
}
export function totals(rows) {
  const sent = rows.filter((x) => x.started),
    accepted = sent.filter((x) => x.accepted);
  const n = (key) => sent.reduce((a, r) => a + r[key], 0);
  const measured = n('measured'),
    steps = n('steps'),
    known = sumKnown(sent.map((x) => x.tokens));
  const groups = [];
  for (const unit of new Set(sent.map((x) => x.unit).filter(monetary))) {
    const bucket = sent.filter((x) => x.unit === unit);
    groups.push({
      unit,
      known: sumKnown(bucket.map((x) => x.knownCost)),
      missing: bucket.filter((x) => x.cost === null).length,
    });
  }
  const complete = sent.every((x) => x.coverage && !x.unknown);
  const comparableCost =
    groups.length === 1 && sent.every((x) => x.unit === groups[0].unit) && !groups[0].missing && complete;
  const count = accepted.length;
  return {
    starts: sent.length,
    claimed: rows.filter((x) => !x.started && x.active).length,
    steps,
    measured,
    tokens: sent.length ? known : 0,
    requests: sum(sent.map((x) => x.requests)),
    retries: sum(sent.map((x) => x.retries)),
    retrySignals: sumKnown(sent.map((x) => x.retrySignals)),
    retryTokens: sumKnown(sent.map((x) => x.retryTokens)),
    failed: sent.filter((x) => x.failed).length,
    failedTokens: sumKnown(sent.filter((x) => x.failed).map((x) => x.tokens)),
    unknown: sent.filter((x) => x.unknown).length,
    groups,
    accepted: count,
    complete,
    firstPassed: accepted.filter((x) => x.first).length,
    goals: new Set(sent.map((x) => x.plan + '/' + x.task)).size,
    tokensPerAccepted: count && complete ? Math.ceil(known / count) : null,
    costPerAccepted: count && comparableCost ? groups[0].known / count : null,
    severe: sent.filter((x) => x.feedback?.severe).length,
    reviewMinutes: sumKnown(sent.map((x) => x.feedback?.minutes)),
    timed: sent.filter((x) => x.feedback?.minutes != null).length,
    input: sumKnown(sent.map((x) => x.input)),
    output: sumKnown(sent.map((x) => x.output)),
    cacheRead: sumKnown(sent.map((x) => x.cacheRead)),
    cacheWrite: sumKnown(sent.map((x) => x.cacheWrite)),
    reasoning: sumKnown(sent.map((x) => x.reasoning)),
  };
}

function historyFor(records, route, rate) {
  const runs = records.filter((x) => sameRoute(x.route, route));
  const accepted = runs.filter((x) => x.accepted && x.coverage && !x.drift && !x.unknown);
  const values = accepted.map((x) => x.tokens);
  const waits = accepted.map((x) => x.waitSeconds).filter(Number.isFinite);
  const totalWait = sum(runs.map((x) => x.waitSeconds));
  const summary = totals(runs);
  // Re-price comparable observations for an estimate only. The original invoice basis is immutable.
  const reprice = (x) => sum(x.records.map((r) => (r.drift ? null : price(r.usage, rate))));
  const costs = accepted.map(reprice);
  const entire = sum(runs.map(reprice));
  const reliable =
    accepted.length >= 3 &&
    summary.complete &&
    runs.every((x) => x.accepted || x.failed) &&
    !runs.some((x) => x.drift || x.state === 'quarantined');
  return {
    ...summary,
    samples: values.length,
    wait: {
      samples: waits.length,
      median: median(waits),
      low: waits.length ? Math.min(...waits) : null,
      high: waits.length ? Math.max(...waits) : null,
      perAccepted: accepted.length && totalWait !== null ? totalWait / accepted.length : null,
    },
    median: median(values),
    low: values.length ? Math.min(...values) : null,
    high: values.length ? Math.max(...values) : null,
    estimatedCost: costs.length && costs.every(Number.isFinite) ? median(costs) : null,
    highCost: costs.length && costs.every(Number.isFinite) ? Math.max(...costs) : null,
    requestMedian: accepted.every((x) => x.requests !== null)
      ? median(accepted.map((x) => x.requests))
      : null,
    perAccepted: accepted.length && entire !== null ? entire / accepted.length : null,
    reliable,
    reasoningErrors: runs.filter((x) => ['reasoning', 'implementation'].includes(x.feedback?.reason))
      .length,
    externalErrors: runs.filter((x) =>
      ['materials', 'tool', 'other', 'format', 'coverage'].includes(x.feedback?.reason),
    ).length,
  };
}

export function materialSize(row) {
  const c = row.contract,
    reuse = c.context?.reuse;
  const files = (c.work?.files ?? []).reduce((n, f) => n + f.size, 0) + (c.extensions?.bytes ?? 0);
  const bytes = reuse
    ? Buffer.byteLength([c.brief, c.scopeText].join('\n'))
    : Buffer.byteLength([c.goal, c.brief, c.scopeText, c.work?.instructions].join('\n')) + files;
  let handoffBytes = 0,
    pending = 0;
  if (!reuse)
    for (const id of sources(c)) {
      const size = c.context?.excerpts?.find((x) => x.from === id)?.bytes ?? row.acceptedBytes?.[id];
      if (Number.isFinite(size)) handoffBytes += size;
      else pending++;
    }
  return {
    bytes,
    files,
    handoffBytes,
    pending,
    inherited: reuse ? (reuse.priorTokens ?? Math.ceil(reuse.priorBytes / 3)) : 0,
  };
}

// No history in this calculation. The upper estimate also covers full-sized
// unaccepted inputs on a later DSH step. This is not a tokenizer or a hard cap.
function envelope(row, materials, rate, steps, needsCheck) {
  const c = row.contract;
  const { bytes, handoffBytes, pending, inherited } = materials;
  const requests =
    c.mode === 'dsh-worker' ? Math.max(c.work?.targets.length || needsCheck ? 2 : 1, steps ?? 1) : null;
  const size = bytes + handoffBytes;
  const largest = size + pending * HANDOFF.maxBytes;
  const output =
    ({ routine: 400, standard: 1000, complex: 1800 }[row.demand] ?? 800) + c.writes.length * 900;
  const projection = (length, unknown) =>
    Math.max(c.task.contextTokens, Math.ceil(length / 3) + 256 + unknown * 512 + inherited) *
      (requests ?? 1) +
    (requests > 1 ? output : 0);
  const input = projection(size, pending);
  const upperInput = Math.max(projection(largest, 0) * 2, largest + inherited + 512);
  const calc = (i, o) => price({ input: i, output: o, cacheRead: 0, cacheWrite: 0 }, rate);
  return {
    requests,
    input,
    output,
    tokens: input + output,
    low: Math.ceil((input + output) / 2),
    high: upperInput + 2 * output,
    cost: calc(input, output),
    highCost: calc(upperInput, 2 * output),
  };
}
export function estimate(row, materials, h, rate, priorRule) {
  // A required check needs a tool turn and a continuation. Legacy permits
  // keep their signed estimate and are still bound by the original request cap.
  const needsCheck =
    priorRule !== 'p7.1' &&
    row.contract.mode === 'dsh-worker' &&
    row.contract.extensions?.items.some((x) => x.kind === 'tool' && x.required && !x.skipped);
  const fixed = row.contract.budget?.task?.estimate;
  const useHistory = !fixed && h.reliable;
  const planning = envelope(
    row,
    materials,
    rate,
    useHistory ? Math.ceil(h.requestMedian ?? 0) : null,
    needsCheck,
  );
  const meta = { rule: needsCheck ? 'p15' : 'p7.1', materials, planning, requests: planning.requests };
  if (fixed) {
    const tokens = fixed.input + fixed.output;
    const cost = price({ ...fixed, cacheRead: 0, cacheWrite: 0 }, rate);
    return {
      ...meta,
      ...fixed,
      basis: 'manual',
      low: tokens,
      tokens,
      high: tokens,
      cost,
      highCost: cost,
    };
  }
  if (!useHistory) return { ...meta, ...planning, basis: 'planning' };
  // History describes typical usage. It can raise but never lower an automatic reservation.
  return {
    ...meta,
    basis: 'history',
    low: h.low,
    tokens: Math.ceil(h.median),
    high: Math.max(h.high, planning.high),
    cost: h.estimatedCost,
    highCost:
      h.highCost === null || planning.highCost === null ? null : Math.max(h.highCost, planning.highCost),
  };
}
export function forecast(doc, row, all, fits = () => true) {
  const c = row.contract;
  if (c.method !== 'agent' || !c.route)
    return {
      basis: c.method === 'script' ? 'local' : 'outside',
      tokens: c.method === 'script' ? 0 : null,
    };
  const materials = materialSize(row);
  const size = workSize(c, materials.pending ? null : materials.handoffBytes);
  const checks = c.checks ? digest(c.checks) : null;
  const records = all.filter(
    (x) =>
      x.started &&
      size !== null &&
      x.workSize === size &&
      x.speed === c.speed &&
      x.role === c.persona.ref &&
      x.checks === checks &&
      x.kind === row.kind &&
      x.demand === row.demand &&
      x.host === doc.host.host &&
      x.binding === doc.host.binding &&
      x.entry === doc.host.entry &&
      x.version === doc.host.version,
  );
  const info = (route) => {
    const rate = sameRoute(route, c.route)
      ? c.budget?.rates?.[route.model]
      : doc.source.budget?.rates?.[route.model];
    const history = historyFor(records, route, rate);
    return { route, history, ...estimate(row, materials, history, rate) };
  };
  const base = info(c.route),
    old = base.history;
  const priced = monetary(c.budget?.unit);
  const metric = (h) => (priced ? h.perAccepted : h.tokensPerAccepted);
  const quality = (h) => h.firstPassed / h.goals;
  const options = (row.candidates ?? []).filter((r) => !sameRoute(r, c.route)).map(info);
  const preference = doc.source.draft.preference ?? 'balanced';
  const eligible = options.filter(
    (x) =>
      x.history.reliable &&
      x.history.severe === 0 &&
      !x.history.externalErrors &&
      metric(x.history) !== null &&
      fits(x) &&
      !c.context?.reuse &&
      !(
        (row.kind === 'diagnose' || c.checks?.some((x) => x.suite)) &&
        ['low', 'off'].includes(x.route.effort)
      ) &&
      !(row.demand === 'complex' && ['low', 'off'].includes(x.route.effort)),
  );
  let suggestion = null;
  if (!c.blocked.length && old.reliable && metric(old) !== null && !c.budget?.task?.estimate) {
    const better = eligible.filter(
      (x) =>
        quality(x.history) >= quality(old) &&
        x.history.accepted / x.history.goals >= old.accepted / old.goals,
    );
    const repair =
      !old.externalErrors &&
      old.reasoningErrors > 0 &&
      better
        .filter((x) => quality(x.history) > quality(old))
        .sort((a, b) => quality(b.history) - quality(a.history))[0];
    const time = (h) => h.wait.perAccepted;
    const paired = (x) => time(old) > 0 && time(x.history) > 0;
    const lower = (a, b) => b < a;
    const saves = (a, b) => lower(a, b) && b <= a * 0.9;
    const usageWins = (x) => saves(metric(old), metric(x.history));
    const speedWins = (x) => paired(x) && saves(time(old), time(x.history));
    // Keep the measured alternatives, including regressions. Never treat missing times as zero.
    const balanced = (x) =>
      paired(x) &&
      ((usageWins(x) && time(x.history) <= time(old) * 1.05) ||
        (speedWins(x) && metric(x.history) <= metric(old) * 1.05));
    const choose = better
      .filter((x) => {
        if (preference === 'quality') return quality(x.history) > quality(old);
        if (preference === 'economy') return lower(metric(old), metric(x.history));
        if (preference === 'speed') return speedWins(x);
        return balanced(x);
      })
      .sort((a, b) =>
        preference === 'quality'
          ? quality(b.history) - quality(a.history)
          : preference === 'speed'
            ? time(a.history) - time(b.history) || metric(a.history) - metric(b.history)
            : metric(a.history) - metric(b.history) || time(a.history) - time(b.history),
      )[0];
    const chosen = repair || (!old.reasoningErrors && !old.externalErrors && choose);
    if (chosen) {
      const goal =
        repair || preference === 'quality'
          ? 'quality'
          : preference === 'speed' || (!usageWins(chosen) && preference === 'balanced')
            ? 'speed'
            : 'usage';
      suggestion = {
        route: chosen.route,
        history: chosen.history,
        reason: goal,
        metric: priced ? 'cost' : 'tokens',
        before: metric(old),
        after: metric(chosen.history),
        delta: sum([metric(chosen.history), -metric(old)]),
        waitBefore: time(old),
        waitAfter: time(chosen.history),
        waitDelta: paired(chosen) ? sum([time(chosen.history), -time(old)]) : null,
        tokens: chosen.tokens,
        cost: chosen.cost,
      };
    }
  }
  return {
    ...base,
    preference,
    wait: base.history.wait,
    unit: c.budget?.unit ?? 'tokens',
    requestLimit: c.mode === 'dsh-worker' ? c.requestLimit : null,
    retryLimit: c.retryLimit ?? null,
    suggestion,
    alternative: options.length
      ? {
          route: options[0].route,
          tokens: options[0].tokens,
          cost: options[0].cost,
          samples: options[0].history.samples,
          wait: options[0].history.wait,
          firstPassed: options[0].history.firstPassed,
          goals: options[0].history.goals,
        }
      : null,
  };
}
