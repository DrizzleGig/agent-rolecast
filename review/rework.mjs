import { shape, str } from '../dist/planner/schema.js';
import { ensure } from './json.mjs';

// Only the engine can build this revision. Never accept a modified plan from the client.
export function rework(engine, id, rev, spec, expected) {
  const { run, target, note } = shape(spec, ['run', 'target', 'note'], '定向返工');
  const message = str(note, '返工要求', 512);
  const { doc } = engine.editable(id, rev);
  const returned = engine.run(str(run, '退回记录', 128));
  ensure(
    returned.plan === id &&
      returned.state === 'failed' &&
      returned.returnedAt !== undefined &&
      engine.status(doc, engine.item(doc, returned.task)).run?.id === run,
    'NOT_READY',
    '请选择当前版本已退回且尚未重试的交付',
  );
  const focus = engine.item(doc, str(target, '返工成员', 80));
  ensure(
    !focus.contract.manual &&
      (target === returned.task || engine.status(doc, focus).state === 'accepted'),
    'NOT_READY',
    '请选择本项或已验收的上游成员',
  );
  const affected = new Set([target]);
  // Rows are topologically sorted. Include waits without a text handoff, too.
  for (const row of doc.rows) if (row.contract.deps.some((x) => affected.has(x))) affected.add(row.id);
  ensure(affected.has(returned.task), 'INPUT', '返工成员必须是当前退回项或它的上游');
  const input = structuredClone(doc.source);
  const task = input.draft.tasks.find((t) => t.id === target);
  ensure(task, 'INPUT', '找不到原任务');
  task.rework = '第 ' + (rev + 1) + ' 版 · ' + message;
  const result = engine.reviseCurrent(id, rev, input, expected, undefined, { affected, run });
  const summary = {
    run,
    target,
    affected: [...affected],
    preserved: doc.rows.filter((r) => !affected.has(r.id)).map((r) => r.id),
  };
  if (expected === undefined)
    return {
      ...summary,
      hash: result.hash,
      message,
      estimates: result.estimates.filter((t) => affected.has(t.id)),
    };
  engine.audit(id, 'rework', { ...summary, revision: result.revision });
  return { ...summary, revision: result.revision };
}
