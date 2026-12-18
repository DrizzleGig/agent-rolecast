import { compile, digest, ensure } from './contract.mjs';
import { shape, choose, array, slug, str, flag } from '../dist/planner/schema.js';
import { preferences, parseRef, modelId } from '../dist/planner/index.js';
import { financialView } from './budget.mjs';
import { observations } from './usage.mjs';
import { sum } from './pricing.mjs';

const fixed = new Set(['accepted', 'completed', 'claimed', 'sending', 'unknown', 'running', 'stopping']);
export function savedBaseline(engine, doc) {
  const previous = engine.one(
    'SELECT hash,body FROM baselines WHERE plan=? AND host=?',
    doc.id,
    doc.source.host,
  );
  if (!previous) return null;
  const spec = JSON.parse(previous.body);
  ensure(digest(spec) === previous.hash, 'STORAGE', '自定义方案校验失败');
  return spec;
}
function normalize(raw, ids) {
  const p = shape(raw, ['name', 'preference', 'assignments', 'releaseTaskLocks'], '自定义对照');
  const assignments = array(p.assignments, '分工明细', (v) => {
    const x = shape(v, ['id', 'role', 'model', 'effort'], '分工项');
    const id = slug(x.id, '工作项'),
      ref = parseRef(x.role);
    ensure(ref.revision, 'INPUT', '请固定人设版本');
    return { id, role: ref.id + '@' + ref.revision, model: modelId(x.model), effort: modelId(x.effort) };
  });
  ensure(
    ids.size && ids.size === assignments.length && assignments.every((x) => ids.delete(x.id)),
    'PLAN_STALE',
    '请刷新后逐项为尚未开始的智能体任务选择分工',
  );
  return {
    ...(flag(p.releaseTaskLocks, '解除任务锁试算') ? { releaseTaskLocks: true } : {}),
    name: str(p.name, '方案名', 60),
    preference: choose(p.preference, preferences, '对比偏好'),
    assignments,
  };
}

function summarize(row) {
  const e = row.estimate,
    h = e.history;
  const warnings = [...row.contract.blocked, ...(row.budgetPauses ?? [])];
  return {
    id: row.id,
    title: row.title,
    role: row.ref,
    standard: digest([row.ref, row.role.card, row.acceptance, row.deliverable, row.contract.checks]),
    speed: row.contract.speed,
    locks: row.contract.task.policy.routes?.[row.contract.host] ?? {},
    basisHash: digest(e),
    name: row.role.card.name,
    route: row.route,
    basis: e.basis,
    unit: e.unit,
    tokens: e.tokens ?? null,
    cost: e.cost ?? null,
    high: e.high ?? null,
    highCost: e.highCost ?? null,
    wait: e.wait ?? null,
    seconds: e.wait?.samples >= 3 && h.reliable ? e.wait.median : null,
    samples: h?.samples ?? 0,
    first: h?.firstPassed ?? 0,
    goals: h?.goals ?? 0,
    accepted: h?.accepted ?? 0,
    severe: h?.severe ?? 0,
    requestLimit: e.requestLimit ?? null,
    requests: e.requests ?? null,
    control: row.control?.available,
    suggestion: e.suggestion ? { route: e.suggestion.route, reason: e.suggestion.reason } : null,
    issues: warnings,
    notes: [...row.warnings, ...(row.budgetWarnings ?? [])],
    reasons: row.reasons,
  };
}
export function difference(manual, recommended) {
  const values = {};
  for (const key of ['tokens', 'cost', 'seconds']) {
    const a = manual[key],
      b = recommended[key];
    const delta = Number.isFinite(a) && Number.isFinite(b) ? sum([a, -b]) : null;
    values[key] = { delta, percent: delta !== null && a > 0 ? (100 * delta) / a : null };
  }
  return values;
}
// No model, ticket, permit, claim or revision is created here. Both sides use one
// transaction, identical open tasks, current prices and identical metering history.
export function compareAssignments(engine, id, revision, raw, saveHash) {
  return engine.tx(() => buildComparison(engine, id, revision, raw, saveHash), saveHash !== undefined);
}
function buildComparison(engine, id, revision, raw, saveHash) {
  const { doc, tick } = engine.editable(id, revision);
  const states = new Map(doc.rows.map((r) => [r.id, engine.status(doc, r).state]));
  const done = new Set(
    doc.rows.filter((r) => ['accepted', 'completed'].includes(states.get(r.id))).map((r) => r.id),
  );
  const open = doc.rows.filter((r) => r.method === 'agent' && !fixed.has(states.get(r.id)));
  const selected = new Set(open.map((r) => r.id));
  const spec = normalize(raw, new Set(selected));
  const all = observations(engine);
  const materialize = (input) => {
    const result = compile(
      engine.who.scope,
      id,
      revision + 1,
      input,
      doc,
      engine.roles,
      engine.runtime,
      done,
      engine,
    );
    const items = result.doc.rows
      .filter((r) => selected.has(r.id))
      .map((r) => engine.forecastRow(result.doc, r));
    const view = financialView(engine, result.doc, items, all);
    const rows = view.rows.map(summarize);
    const s = view.summary;
    const locked = result.changes.filter((x) => fixed.has(states.get(x.id))).map((x) => x.id);
    const issues = [
      ...s.stops,
      ...result.doc.rows
        .filter((x) => !selected.has(x.id) && !fixed.has(states.get(x.id)) && !x.contract.manual)
        .flatMap((x) => x.contract.blocked.map((t) => x.id + ' ' + t)),
      ...(s.policy.action === 'pause' ? s.warnings : []),
      ...rows.flatMap((r) => r.issues.map((t) => r.id + ' ' + t)),
    ];
    if (locked.length) issues.push('影响在途或已完成任务 ' + locked.join('、'));
    const total = (k) => (rows.every((r) => r.route) ? sum(rows.map((r) => r[k])) : null);
    const totals = {
      tokens: total('tokens'),
      high: total('high'),
      highCost: total('highCost'),
      cost: total('cost'),
      seconds: total('seconds'),
      timed: rows.filter((r) => r.seconds !== null).length,
      starts: s.forecast.starts,
      requests: total('requests'),
    };
    return {
      rows,
      totals,
      unit: s.unit,
      issues,
      warnings: s.warnings,
      budget: s,
      compiledHash: result.hash,
      changes: result.changes.map((x) => x.id),
      input: result.doc.source,
    };
  };
  const unchanged = (a) => {
    const x = engine.item(doc, a.id);
    return a.role === x.ref && a.model === x.route?.model && a.effort === x.route?.effort;
  };
  const custom = structuredClone(doc.source);
  for (const a of spec.assignments) {
    if (unchanged(a)) continue;
    const t = custom.draft.tasks.find((x) => x.id === a.id);
    t.role = a.role;
    t.policy ??= {};
    t.policy.routes ??= {};
    const lock = (t.policy.routes[custom.host] ??= {});
    for (const k of ['model', 'effort']) {
      ensure(
        !lock[k] || lock[k] === a[k],
        'LOCKED',
        a.id + ' 的任务已锁定 ' + lock[k] + '，请先在调整页预览并解除冲突',
      );
      lock[k] = a[k];
    }
  }
  const automatic = structuredClone(doc.source);
  automatic.draft.preference = spec.preference;
  // Optional what-if, selected explicitly each time. The preview keeps plan, project and role policies.
  if (spec.releaseTaskLocks)
    for (const task of automatic.draft.tasks) {
      const lock = task.policy?.routes?.[automatic.host];
      if (!lock || !selected.has(task.id)) continue;
      delete lock.model;
      delete lock.effort;
    }
  const manual = materialize(custom),
    initial = materialize(automatic);
  const historical = initial.rows.filter((x) => x.suggestion);
  for (const row of historical) {
    const t = automatic.draft.tasks.find((t) => t.id === row.id);
    t.policy ??= {};
    t.policy.routes ??= {};
    const { model, effort } = row.suggestion.route;
    t.policy.routes[automatic.host] = { ...t.policy.routes[automatic.host], model, effort };
  }
  // Rerun contract, role, coverage and combined budget checks for the whole proposed set.
  // A user can only adopt this proposal via the standard change preview and approval.
  const recommended = historical.length ? materialize(automatic) : initial;
  for (const row of historical) {
    const next = recommended.rows.find((x) => x.id === row.id);
    next.reasons = [
      '同类历史建议从 ' +
        row.route.model +
        ' / ' +
        row.route.effort +
        ' 调整。依据为' +
        { quality: '首次通过率', speed: '每份合格交付的等待', usage: '每份合格交付的消耗' }[
          row.suggestion.reason
        ] +
        '。采纳后锁定该组合，需重新确认。',
    ];
  }
  const rows = manual.rows.map((m, i) => {
    const r = recommended.rows[i];
    const current = engine.item(doc, m.id);
    const standardChange = m.standard !== r.standard;
    const reasons = [...new Set([...manual.issues, ...recommended.issues])];
    const blocked = !!reasons.length;
    if (standardChange) reasons.push('交付标准已变化，请重新核对人设与验收条件');
    if (
      [m, r].some((x) => x.notes.some((t) => t.includes('请求上限'))) ||
      [manual, recommended].some((x) => x.warnings.some((t) => t.includes('请求数')))
    )
      reasons.push('预计请求可能超过上限');
    const same =
      !standardChange && digest([m.route, m.locks, m.speed]) === digest([r.route, r.locks, r.speed]);
    const grade = blocked ? '受阻' : reasons.length ? '仅供试算' : same ? '相同' : '可比较';
    if (!reasons.length) reasons.push(same ? '人设、组合与任务锁相同' : '按相同交付标准和当前价格比较');
    return {
      id: m.id,
      roleChange: m.role !== r.role,
      standardChange,
      grade,
      reasons,
      current: {
        role: current.ref,
        route: current.route,
        speed: current.contract.speed,
        locks: current.contract.task.policy.routes?.[doc.source.host] ?? {},
      },
      difference: difference(m, r),
    };
  });
  const old = savedBaseline(engine, doc);
  const comparison = {
    spec,
    baseline:
      old && digest(old.assignments) === digest(spec.assignments)
        ? '我的方案'
        : spec.assignments.every(unchanged)
          ? '当前方案'
          : '自选试算',
    comparable: rows.every((x) => ['相同', '可比较'].includes(x.grade)),
    currentPreference: doc.source.draft.preference ?? 'balanced',
    manual,
    recommended,
    rows,
    difference: difference(manual.totals, recommended.totals),
    excluded: doc.rows.filter((r) => !selected.has(r.id)).map((r) => r.id),
    control: doc.host.controlLabel,
    limit: doc.host.limit,
  };
  const hash = digest({ id, revision, tick, states: [...states], comparison, old });
  if (saveHash !== undefined) {
    ensure(hash === saveHash, 'PLAN_STALE', '比较所用的方案或样本已变化，请重新比较');
    ensure(!manual.issues.length, 'BLOCKED', '自定义方案有阻塞项，请核对组合及预算');
    engine.sql(
      'INSERT INTO baselines(plan,host,body,hash) VALUES(?,?,?,?) ON CONFLICT(plan,host) DO UPDATE SET body=excluded.body,hash=excluded.hash',
      id,
      doc.source.host,
      JSON.stringify(spec),
      digest(spec),
    );
    return spec;
  }
  return { ...comparison, hash };
}

// Reproduce both candidates and the mixed plan under one snapshot. A client can only name
// candidates, never provide replacement contracts, budget figures, model settings or locks.
export function adoptAssignments(engine, id, revision, spec, hash, raw, expected) {
  return engine.tx(() => {
    const comparison = buildComparison(engine, id, revision, spec);
    ensure(hash === comparison.hash, 'PLAN_STALE', '对照、样本或许可已变化，请重新比较');
    const { doc } = engine.editable(id, revision);
    const selection = shape(raw, ['picks', 'globalPreference'], '采纳选择');
    const global = flag(selection.globalPreference, '整单更新偏好');
    const targets = new Map();
    const picks = array(selection.picks, '选择的分工', (value) => {
      const a = shape(value, ['id', 'side'], '选择项'),
        task = slug(a.id, '工作项'),
        side = choose(a.side, ['manual', 'recommended'], '候选');
      const candidate = comparison[side].rows.find((r) => r.id === task);
      ensure(candidate && !targets.has(task), 'SELECTION', '仅可选择不重复的待办智能体任务');
      ensure(!global || side === 'recommended', 'SELECTION', '变更偏好须明确采用全部推荐');
      ensure(candidate.route, 'BLOCKED', task + ' 没有可采纳路线');
      targets.set(task, candidate);
      return { id: task, side };
    });
    ensure(
      picks.length && (!global || picks.length === comparison.rows.length),
      'SELECTION',
      '逐项选择或明确采用全部推荐',
    );
    const input = structuredClone(doc.source);
    if (global && comparison.currentPreference !== comparison.spec.preference)
      input.draft.preference = comparison.spec.preference;
    for (const pick of picks) {
      const target = targets.get(pick.id);
      const task = input.draft.tasks.find((x) => x.id === pick.id),
        current = engine.item(doc, pick.id);
      const host = input.host;
      const release = pick.side === 'recommended' && comparison.spec.releaseTaskLocks;
      const old = task.policy?.routes?.[host];
      if (release && old) {
        delete old.model;
        delete old.effort;
      }
      const roleChanged = current.ref !== target.role;
      if (roleChanged) task.role = target.role;
      const changed = roleChanged || digest(current.route) !== digest(target.route);
      if (global || release || changed) {
        const lock = { ...task.policy?.routes?.[host] };
        for (const key of ['model', 'effort']) {
          if (target.locks[key]) lock[key] = target.locks[key];
          else if (
            !global &&
            comparison.currentPreference !== comparison.spec.preference &&
            (changed || release)
          )
            lock[key] = target.route[key];
        }
        if (Object.keys(lock).length) {
          task.policy ??= {};
          task.policy.routes ??= {};
          task.policy.routes[host] = lock;
        }
      }
    }
    return engine.reviseCurrent(id, revision, input, expected, {
      seal: digest({ hash, picks, global }),
      validate(prior, proposal, next, locked) {
        const s = next.summary;
        const reasons = [...s.stops, ...(s.policy.action === 'pause' ? s.warnings : [])];
        if (locked.length) reasons.push('影响在途或已完成任务 ' + locked.join('、'));
        if (
          !proposal.changes.length &&
          (!global || comparison.currentPreference === comparison.spec.preference)
        )
          reasons.push('分工没有变化，无需新版本');
        for (const row of next.rows) {
          const x = targets.get(row.id);
          const before = engine.item(prior, row.id);
          if (!x && row.own !== before.own)
            reasons.push(row.id + ' 未选项目的执行条件有变化，请先单独核对');
          if (
            x &&
            (x.role !== row.ref ||
              digest(x.route) !== digest(row.route) ||
              x.standard !== summarize(row).standard)
          )
            reasons.push(row.id + ' 混合后的路线或交付标准与候选不一致');
          if (!fixed.has(row.state) && !row.contract.manual)
            reasons.push(
              ...[...row.contract.blocked, ...(row.budgetPauses ?? [])].map((t) => row.id + ' ' + t),
            );
        }
        return [...new Set(reasons)];
      },
    });
  }, expected !== undefined);
}
