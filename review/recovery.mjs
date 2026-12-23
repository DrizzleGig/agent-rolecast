import { compile, digest, ensure } from './contract.mjs';
import { financialView } from './budget.mjs';
import { array, slug } from '../dist/planner/schema.js';
import { parseRef } from '../dist/planner/index.js';

const closed = ['accepted', 'completed'];
const describe = (host) => ({
  version: host.version,
  provider: host.provider,
  fingerprint: host.binding?.slice(0, 12),
});
export function bindingStatus(engine, doc, rows, runs) {
  if (!engine.runtime) return null;
  const changed = doc.host.binding !== engine.profile.binding;
  const unresolved = runs
    .filter(
      (r) =>
        ['claimed', 'sending', 'running', 'stopping', 'unknown'].includes(r.state) ||
        (r.possiblySent && !r.terminal),
    )
    .map((r) => ({ id: r.id, task: r.task, state: r.state }));
  const transfers = changed
    ? engine
        .all(
          "SELECT detail FROM journal WHERE plan=? AND action='recovery-created' ORDER BY seq DESC",
          doc.id,
        )
        .map((x) => JSON.parse(x.detail))
        .map((x) => ({
          target: x.target,
          ids: rows.filter((r) => x.stamps?.[r.id] === r.stamp).map((r) => r.id),
        }))
        .filter((x) => x.ids.length)
    : [];
  const moved = new Set(transfers.flatMap((x) => x.ids));
  return {
    changed,
    transfers,
    original: describe(doc.host),
    current: describe(engine.profile),
    unresolved,
    pending:
      changed && !unresolved.length
        ? rows.filter((x) => !closed.includes(x.state) && !moved.has(x.id)).map((x) => x.id)
        : [],
  };
}

// Only task definitions are portable. No previous context, receipts, thread handles,
// rates, measured usage, saved estimates or retry permissions cross the binding.
function subset(doc, rows, selected) {
  const input = structuredClone(doc.source),
    draft = input.draft;
  const dependencies = new Set();
  for (const row of rows.filter((x) => selected.has(x.id))) {
    for (const id of row.contract.task.dependsOn) {
      if (selected.has(id)) continue;
      const parent = rows.find((x) => x.id === id);
      ensure(
        parent.state === 'accepted',
        'WAITING',
        parent.state === 'completed'
          ? id + ' 尚未验收，请先在原绑定核对结果'
          : '请同时选择未完成的上游 ' + id,
      );
      dependencies.add(id);
    }
  }
  const upstream = [...dependencies];
  draft.tasks = [
    ...upstream.map((id) => ({
      id,
      title: '重新选择并人工核实 ' + id + ' 的事实摘要',
      method: 'manual',
      tools: [],
      acceptance: '仅提交允许交给当前绑定的内容，不自动引用原方案',
    })),
    ...draft.tasks
      .filter((x) => selected.has(x.id))
      .map((x) => {
        const row = rows.find((r) => r.id === x.id);
        // Never resolve an old task to a newly selected default version.
        return { ...x, role: row.ref };
      }),
  ];
  if (draft.roles) {
    const refs = new Set(draft.tasks.filter((x) => x.role).map((x) => parseRef(x.role).id));
    for (const key of Object.keys(draft.roles)) if (!refs.has(key)) delete draft.roles[key];
  }
  delete input.context;
  if (input.speeds)
    for (const key of Object.keys(input.speeds)) if (!selected.has(key)) delete input.speeds[key];
  if (input.host === 'dsh') input.retryLimit = 0;
  if (input.budget) {
    delete input.budget.rates;
    delete input.budget.overhead;
    for (const [key, v] of Object.entries(input.budget.tasks ?? {})) {
      if (!selected.has(key)) delete input.budget.tasks[key];
      else {
        delete v.estimate;
        delete v.retryLimit;
      }
    }
  }
  return { input, upstream };
}

export function recoveryIdentity(scope, id, rev, binding, picks) {
  const key = digest([scope, id, rev, binding, picks.toSorted()]);
  const target = [
    key.slice(0, 8),
    key.slice(8, 12),
    '8' + key.slice(13, 16),
    'a' + key.slice(17, 20),
    key.slice(20, 32),
  ].join('-');
  return { key, target };
}
export function recoverDraft(engine, id, rev, ids, expected) {
  return engine.tx(() => {
    const { doc, tick } = engine.current(id, rev);
    const rows = doc.rows.map((r) => ({ ...r, state: engine.status(doc, r).state }));
    const runs = engine.all('SELECT id FROM attempts WHERE plan=?', id).map((x) => engine.run(x.id));
    const binding = bindingStatus(engine, doc, rows, runs);
    ensure(binding?.changed, 'SCOPE', '仅在同一本机账本的宿主绑定变化后可重建待办');
    ensure(
      !binding.unresolved.length,
      'WAITING',
      '仍有在途或未知尝试，请按原运行号对账',
      binding.unresolved,
    );
    const picks = array(ids, '待办清单', (x) => slug(x, '待办项'));
    const selected = new Set(picks);
    const priorTransfer = binding.transfers.find((x) => x.ids.some((task) => selected.has(task)));
    ensure(!priorTransfer, 'ALREADY_ACTIVE', '所选待办已有独立草稿，请切换到 ' + priorTransfer?.target);
    ensure(
      selected.size && picks.length === selected.size && picks.every((x) => binding.pending.includes(x)),
      'SELECTION',
      '请选择不重复的未完成任务',
    );
    const { input, upstream } = subset(doc, rows, selected);
    const { key, target } = recoveryIdentity(doc.scope, id, rev, engine.profile.binding, picks);
    const version = compile(
      engine.who.scope,
      target,
      1,
      input,
      null,
      engine.roles,
      engine.runtime,
      new Set(),
      engine,
    );
    for (const r of version.doc.rows)
      if (selected.has(r.id)) {
        const old = engine.item(doc, r.id);
        ensure(
          digest(r.role.card) === digest(old.role.card),
          'PLAN_STALE',
          r.id + ' 人设内容已变化，请重新核对原人设版本',
        );
      }
    const existing = engine.findDraft(version.doc, true);
    ensure(
      !existing && !engine.one('SELECT id FROM plans WHERE id=?', target),
      'ALREADY_ACTIVE',
      '本绑定已有对应草稿，请切换到 ' + (existing ?? target),
    );
    const prior = financialView(engine, doc, rows).summary;
    const summary = financialView(engine, version.doc, version.doc.rows).summary;
    const revoked = rows.filter((r) => selected.has(r.id) && r.state === 'approved').map((r) => r.id);
    const hash = digest({
      key,
      tick,
      original: digest(doc),
      next: version.hash,
      prior,
      summary,
      revoked,
    });
    if (expected === undefined)
      return { hash, binding, prior, summary, upstream, revoked, doc: version.doc };
    ensure(hash === expected, 'PLAN_STALE', '待办、入口、材料或原许可已变化，请重新预览');
    for (const task of revoked)
      engine.sql(
        "UPDATE permits SET state='revoked' WHERE plan=? AND task=? AND state='approved'",
        id,
        task,
      );
    engine.audit(id, 'recovery-created', {
      target,
      revoked,
      stamps: Object.fromEntries(picks.map((x) => [x, engine.item(doc, x).stamp])),
    });
    engine.sql('INSERT INTO plans VALUES(?,1,0,?)', target, engine.now());
    engine.write(version);
    engine.audit(target, 'recovery-source', { original: id, rev, upstream });
    return target;
  }, expected !== undefined);
}
