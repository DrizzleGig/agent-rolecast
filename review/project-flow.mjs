import { randomUUID } from 'node:crypto';
import { shape, choose, str, integer } from '../dist/planner/schema.js';
import { ensure, digest, compile, validateFacts } from './contract.mjs';
import { outputStore, selectOutputs, sources } from './outputs.mjs';
import { bases, recipe, bindSteps, compileWorkflow } from './workflow.mjs';
import { studioItems } from './studio.mjs';
import { risks } from '../panel/output-text.mjs';
import { snapshot, hashText, validateContent, replaceChecked } from './project-files.mjs';
import { backup, unpack, merge, journal, put } from './output-archive.mjs';

export { offer, consume, discard, selected, check };
const tickets = new WeakMap();
function discard(e) {
  const entry = tickets.get(e);
  if (entry) clearTimeout(entry.timer);
  tickets.delete(e);
}
const stale = '预览已过期或数据有变化，请重新核对。';
function offer(e, session, host, op, data) {
  const key = randomUUID();
  discard(e);
  const timer = setTimeout(() => {
    if (tickets.get(e)?.key === key) tickets.delete(e);
  }, 300000);
  timer.unref();
  tickets.set(e, { key, session, host, op, data, timer, until: e.now() + 300000 });
  return key;
}
function consume(e, session, s) {
  const q = tickets.get(e);
  ensure(
    q &&
      q.key === s.key &&
      q.session === session &&
      q.host === s.host &&
      q.op === s.op &&
      e.now() < q.until,
    'STALE',
    stale,
  );
  discard(e);
  return q.data;
}
function selected(e, db, host, pin) {
  return selectOutputs(e, db, {
    host,
    plan: pin.plan,
    picks: [{ id: pin.id, ref: pin.ref }],
    riskAck: pin.riskAck,
  }).items[0];
}
function check(ok) {
  ensure(ok === true, 'CONSENT', '请单独确认本次操作及其范围。');
}
const actors = (e) => [
  ...bases.map((x) => ({ id: x.id, name: x.card.name })),
  ...studioItems(e.roles).map((x) => ({ id: x.id, name: x.name })),
];
function transfer(e, db, host, q) {
  const item = selected(e, db, host, q.pin);
  const text = q.excerpt;
  ensure(
    typeof text === 'string' && item.text.includes(text),
    'INPUT',
    '只能交接所选版本的完整内容或连续摘录。',
  );
  const result = { type: 'accepted-facts', text };
  validateFacts(result);
  const actor = choose(
    q.actor,
    actors(e).map((m) => m.id),
    '接收身份',
  );
  const instruction = str(q.instruction, '交接要求', 600);
  const { steps } = recipe(
    {
      template: 'editor',
      keywords: [],
      steps: [{ actor, name: '接收交付成果', instruction, carry: false }],
    },
    false,
    true,
  );
  bindSteps(e, steps, [], [host]);
  const origin = item.task + ' · ' + item.actor + ' · V' + item.version;
  const draft = compileWorkflow(
    e.roles,
    { id: 'planning' },
    steps,
    '重新交接 ' + origin + ' · ' + q.nonce,
  );
  draft.tasks[0].dependsOn = ['T0'];
  draft.tasks[0].receiveFrom = ['T0'];
  draft.tasks.unshift({
    id: 'T0',
    title: '已核对交接内容 ' + origin,
    kind: 'document',
    method: 'continue',
  });
  const input = {
    host,
    draft,
    budget: { action: 'pause', startLimit: 1, tokenLine: integer(q.line, 'Token 暂停线', 1, 10000000) },
    ...(e.runtime?.host === 'dsh' ? { requestLimit: 1, retryLimit: 0 } : {}),
  };
  const { doc } = compile(e.who.scope, q.nonce, 1, input, null, e.roles, e.runtime, new Set(), e);
  const c = doc.rows[1].contract;
  ensure(
    !c.manual && ![...c.reads, ...c.writes].length && !c.blocked.length,
    'SCOPE',
    '接收身份存在不可用能力或额外文件范围，请重新选择。',
  );
  const info = {
    name: c.persona.card.name,
    model: c.route.model,
    effort: c.route.effort,
    extensions: c.extensions?.items.map((x) => x.name ?? x.id) ?? [],
    instruction,
    line: q.line,
    origin,
    text,
    acceptance: c.acceptance,
    risk: risks(text + '\n' + instruction),
  };
  return { input, result, info, seal: digest([input, result, info, doc.host.binding ?? null]) };
}
function summaries(e, db, host) {
  const allowed = new Set([...sources(e, host)].map((x) => x.meta.id));
  return journal(db)
    .filter((v) => allowed.has(v.source))
    .map((v) => ({
      id: v.id,
      path: v.path,
      status: v.status,
      seq: v.seq,
      at: v.at,
      created: v.before.text === null,
    }));
}
const routeFields = {
  compare: ['pin', 'path', 'readAck'],
  apply: ['key', 'writeAck', 'riskAck'],
  history: [],
  forget: ['id', 'forgetAck'],
  inspect: ['id', 'readAck'],
  rollback: ['key', 'rollbackAck', 'riskAck'],
  members: [],
  route: ['pin', 'actor', 'instruction', 'excerpt', 'line'],
  handoff: ['key', 'handoffAck', 'riskAck'],
  backup: ['pass', 'backupAck'],
  previewRestore: ['archive', 'pass'],
  restore: ['key', 'restoreAck'],
};
export async function projectFlow(e, session, raw) {
  const op = choose(raw?.op, Object.keys(routeFields), '交付操作');
  const s = shape(raw, ['op', 'host', ...routeFields[op]], '交付操作');
  const host = choose(s.host, ['codex', 'dsh'], '宿主');
  ensure(
    session && e.dir && !e.closing && (!e.runtime || e.runtime.host === host),
    'SCOPE',
    '请核对项目与宿主。',
  );
  if (['compare', 'route'].includes(op)) {
    shape(s.pin, ['plan', 'id', 'ref', 'riskAck'], '成果版本');
    str(s.pin.plan, '任务', 64);
    str(s.pin.ref, '版本', 64);
  }
  // Every preview replaces the previous ticket. No request may change a confirmed path, body or actor.
  if (['compare', 'route', 'previewRestore', 'inspect'].includes(op)) discard(e);
  if (op === 'handoff') check(s.handoffAck);
  if (op === 'route' || op === 'handoff') await e.capabilities.scan(host);
  if (op === 'members') return { items: actors(e) };
  const store = (write, fn) => outputStore(e, host, write, fn);
  const atomic = (write, fn) => e.tx(() => store(write, fn), write);
  const offerFor = (action, data) => offer(e, session, host, action, data);
  const take = () => consume(e, session, s);
  if (op === 'backup') {
    check(s.backupAck);
    return atomic(false, (db) => backup(e, host, db, s.pass));
  }
  if (op === 'previewRestore') {
    const data = unpack(e, host, s.archive, s.pass);
    const { seal, ...counts } = atomic(false, (db) => merge(e, host, db, data));
    return { ...counts, key: offerFor('restore', { seal, data }) };
  }
  if (op === 'restore') {
    check(s.restoreAck);
    const q = take();
    return atomic(true, (db) => {
      const { seal, ...counts } = merge(e, host, db, q.data, true);
      ensure(seal === q.seal, 'STALE', stale);
      return counts;
    });
  }
  if (op === 'route') {
    const q = { ...s, nonce: randomUUID().slice(0, 12) };
    const { info, seal } = atomic(false, (db) => transfer(e, db, host, q));
    return { ...info, key: offerFor('handoff', { q, seal }) };
  }
  if (op === 'handoff') {
    const { q, seal } = take();
    return e.tx(() => {
      const next = store(false, (db) => transfer(e, db, host, q));
      ensure(next.seal === seal, 'STALE', stale);
      if (next.info.risk.length) check(s.riskAck);
      const id = e.createInTransaction(next.input, true);
      const row = e.item(e.doc(id, 1), 'T0');
      e.acceptManualInTransaction(id, 1, 'T0', row.stamp, next.result, true);
      e.audit(id, 'output-transfer', {
        from: q.pin.plan,
        source: q.pin.id,
        ref: q.pin.ref,
        actor: q.actor,
        hash: digest(next.result),
      });
      return { id };
    });
  }
  if (op === 'forget') {
    check(s.forgetAck);
    return atomic(true, (db) => {
      ensure(
        summaries(e, db, host).some((x) => x.id === s.id),
        'MISSING',
        '找不到当前项目的记录。',
      );
      db.prepare('DELETE FROM changes WHERE id=?').run(s.id);
      discard(e);
      return { forgotten: true };
    });
  }
  if (op === 'history') return atomic(false, (db) => ({ items: summaries(e, db, host) }));
  if (op === 'compare') {
    check(s.readAck);
    return atomic(false, (db) => {
      const item = selected(e, db, host, s.pin);
      const before = snapshot(e, s.path),
        after = item.text;
      validateContent(after, s.path);
      const risk = [...new Set([...risks(before.text ?? ''), ...risks(after)])];
      const key =
        before.text === after
          ? null
          : offerFor('apply', { path: s.path, pin: s.pin, token: before.token, risk });
      return { key, before: before.text, after, path: s.path, risk, version: item.version };
    });
  }
  if (op === 'inspect') {
    check(s.readAck);
    return atomic(false, (db) => {
      ensure(
        summaries(e, db, host).some((x) => x.id === s.id),
        'MISSING',
        '找不到当前项目的记录。',
      );
      const row = journal(db).find((c) => c.id === s.id);
      const now = snapshot(e, row.path);
      const exact = now.sha === row.want && (!row.appliedToken || now.token === row.appliedToken);
      const recoverMissing = row.status === 'prepared' && now.text === null && row.before.text !== null;
      const permitted = recoverMissing || (exact && ['verified', 'prepared'].includes(row.status));
      const risk = [...new Set([...risks(now.text ?? ''), ...risks(row.before.text ?? '')])];
      return {
        key: permitted ? offerFor('rollback', { row, token: now.token, risk, recoverMissing }) : null,
        path: row.path,
        before: now.text,
        after: row.before.text,
        exact,
        recoverMissing,
        risk,
        status: row.status,
      };
    });
  }
  const undo = op === 'rollback';
  check(undo ? s.rollbackAck : s.writeAck);
  const q = take();
  if (q.risk.length) check(s.riskAck);
  // The receipt ledger serializes competing panel writes. The separate recovery journal
  // commits the old bytes before touching the project, including for an interrupted run.
  return e.tx(() => {
    let row, expected, next;
    if (undo) {
      row = q.row;
      const stored = store(false, (db) => journal(db).find((v) => v.id === row.id));
      ensure(stored && digest(stored) === digest(row), 'STALE', stale);
      expected = snapshot(e, row.path);
      next = row.before.text;
      ensure(
        expected.token === q.token &&
          (q.recoverMissing ? expected.text === null : expected.sha === row.want),
        'STALE',
        '文件已变化，未回滚。',
      );
    } else {
      const item = store(false, (db) => selected(e, db, host, q.pin));
      expected = snapshot(e, q.path);
      next = item.text;
      ensure(expected.token === q.token, 'STALE', '文件已变化，未覆盖新内容。请重新对比。');
      row = {
        id: randomUUID(),
        source: q.pin.id,
        path: q.path,
        seq: item.version,
        at: e.now(),
        before: expected,
        want: hashText(next),
        status: 'prepared',
      };
      store(true, (db) => put(db, row));
    }
    let result;
    try {
      result = replaceChecked(e, row.path, expected, next, row.before.mode, undo);
    } catch (err) {
      if (!undo && err.code === 'STALE') store(true, (db) => put(db, { ...row, status: 'failed' }));
      throw err;
    }
    const final = undo
      ? { ...row, status: 'rolled', rolledAt: e.now() }
      : { ...row, status: 'verified', appliedToken: result.token };
    store(true, (db) => put(db, final));
    return {
      id: row.id,
      path: row.path,
      verified: true,
      status: final.status,
      sha: result.sha,
      size: Buffer.byteLength(next ?? ''),
    };
  });
}
