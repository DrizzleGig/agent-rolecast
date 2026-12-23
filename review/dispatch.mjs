// Build a read-only preview inside a ledger snapshot. Only claim() reserves a slot.
export const inFlight = ['claimed', 'sending', 'unknown', 'running', 'stopping'];
const overlaps = (left, right) =>
  left.some((a) =>
    right.some((b) => {
      const x = a.toLowerCase() + '/',
        y = b.toLowerCase() + '/';
      return x.startsWith(y) || y.startsWith(x);
    }),
  );

export function occupied(engine) {
  const docs = new Map();
  return engine
    .all(
      'SELECT id FROM attempts WHERE state IN (' + inFlight.map(() => '?').join(',') + ')',
      ...inFlight,
    )
    .map(({ id }) => {
      const run = engine.run(id);
      const key = run.plan + '/' + run.revision;
      if (!docs.has(key)) docs.set(key, engine.doc(run.plan, run.revision));
      return engine.item(docs.get(key), run.task).contract;
    });
}
export function dispatchIssue(c, active) {
  if (active.length >= c.parallel)
    return { code: 'CAPACITY', message: '并发名额已满，待核对或取消中的任务仍占用名额' };
  for (const other of active) {
    if (active.length >= other.parallel)
      return { code: 'CAPACITY', message: '其他在途方案的并发限制已满' };
    if (overlaps(c.writes, [...other.reads, ...other.writes]) || overlaps(other.writes, c.reads))
      return { code: 'OVERLAP', message: '其他在途任务占用了相同文件范围' };
  }
  return null;
}
export function dispatchPreview(rows, active) {
  const reserved = [...active],
    ids = [],
    deferred = [];
  for (const row of rows) {
    const wait = row.waiting?.length ? '等待 ' + row.waiting.join('、') + ' 验收' : null;
    const issue =
      wait || row.scopeIssue || row.budgetPauses?.[0] || dispatchIssue(row.contract, reserved)?.message;
    if (issue) deferred.push({ id: row.id, reason: issue });
    else {
      ids.push(row.id);
      reserved.push(row.contract);
    }
  }
  return { occupied: active.length, ids, deferred };
}
