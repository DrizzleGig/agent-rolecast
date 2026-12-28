import { randomUUID } from 'node:crypto';
import { shape, choose, integer, str } from '../dist/planner/schema.js';
import { ensure, digest, compile, validateFacts } from './contract.mjs';
import { outputStore, sources } from './outputs.mjs';
import { selected, consume, offer, discard, check } from './project-flow.mjs';
import { snapshot, hashText, replaceChecked, validateContent, validPath } from './project-files.mjs';
import { batches, putBatch } from './output-archive.mjs';
import { risks } from '../panel/output-text.mjs';
import { hunks, compose } from './hunks.mjs';
import { kinds, manifest, runCheck, running, stopChecks } from './project-checks.mjs';

import {
  repairCard,
  nextRound,
  candidate,
  edition,
  checkState,
  historyOf,
  lastCheck,
} from './repair-cycles.mjs';
const conflict = '变更集或文件已变化，请重新核对整组。';
const read = (e, host, fn) => outputStore(e, host, false, fn);
const write = (e, host, b) => outputStore(e, host, true, (db) => putBatch(db, b));
function history(e, db, host) {
  const known = new Set([...sources(e, host)].map((x) => x.meta.id));
  return batches(db).filter((b) => b.items.every((m) => known.has(m.source)));
}
function get(e, host, id) {
  const b = read(e, host, (db) => history(e, db, host).find((x) => x.id === id));
  ensure(b, 'MISSING', '当前项目和宿主下没有该变更集。');
  return b;
}
function event(e, b, action) {
  b.events.push({ at: e.now(), action });
}
function report(b) {
  const { id, at, plan, state, runs, events, decision } = b;
  const items = b.items.map(({ path, actor, task, seq, kept, total, before, want }) => ({
    path,
    actor,
    task,
    seq,
    kept,
    total,
    previous: before.sha,
    expected: want,
  }));
  return { format: 'rolecast-project-report-1', id, at, plan, state, items, events, runs, decision };
}
function progress(b) {
  const checks = checkState(b);
  const manual = b.decision === 'accepted' ? (b.manual ?? checks.missing) : [];
  const latest = kinds.map((kind) => {
    const r = lastCheck(b, kind),
      prior = b.runs.findLast((x) => x.kind === kind);
    return {
      kind,
      status: r?.status ?? (prior ? 'stale' : 'missing'),
      lastResult: prior?.status ?? null,
      lastEdition: prior ? (prior.edition ?? 0) : null,
    };
  });
  const outcome =
    b.state !== 'applied' ? b.state : b.decision === 'accepted' && manual.length ? 'manual' : b.decision;
  return { manual, outcome, checks, latest };
}
function detail(e, host, b) {
  const { rounds, budget } = historyOf(e, b);
  const latest = rounds.at(-1);
  const versions = candidate(e, host, b, latest);
  const result = progress(b);
  const issues = b.runs.flatMap((r, i) => {
    if (r.status === 'passed') return [];
    const next = b.runs.findIndex((v, j) => j > i && v.kind === r.kind && v.status === 'passed');
    return [
      {
        check: r.kind,
        run: i + 1,
        edition: r.edition ?? 0,
        location: r.location,
        clearedAtRun: next < 0 ? null : next + 1,
      },
    ];
  });
  const base = report(b);
  const reportData = {
    format: 'rolecast-project-report-2',
    host,
    id: b.id,
    plan: b.plan,
    at: b.at,
    state: b.state,
    decision: b.decision,
    edition: edition(b),
    ...result,
    issues,
    rounds,
    budget,
    items: base.items.map((m, i) => ({
      ...m,
      initialExpected: b.patches?.find((p) => p.file === i)?.previous ?? m.expected,
    })),
    patches: (b.patches ?? []).map(
      ({ plan, edition, file, seq, previous, expected, kept, total, at }) => ({
        plan,
        edition,
        file,
        seq,
        previous,
        expected,
        kept,
        total,
        at,
      }),
    ),
    runs: base.runs,
    events: b.events,
  };
  return { report: reportData, versions, seal: digest([b, rounds]) };
}
function verifyRound(e, host, q) {
  const b = get(e, host, q.id);
  const { rounds } = historyOf(e, b);
  const latest = rounds.at(-1);
  ensure(
    latest?.plan === q.plan &&
      candidate(e, host, b, latest).some((v) => v.id === q.source && v.ref === q.ref),
    'STALE',
    '请使用最新一轮、已验收的原身份交付版本。',
  );
  const seal = digest([b, rounds]);
  ensure(!q.seal || q.seal === seal, 'STALE', conflict);
  baseline(e, b);
  return { b, latest, seal };
}
// Save the round's exact preimage before replacing one target. The group's first
// preimages are immutable: a group rollback always returns to the pre-project state.
function revise(e, host, q) {
  const { b, latest } = verifyRound(e, host, q.round);
  const [row] = q.chosen;
  const m = b.items[latest.file];
  ensure(q.chosen.length === 1 && m.path === row.path && m.post === row.before.token, 'STALE', conflict);
  preflight(e, host, q.chosen);
  const patch = {
    edition: edition(b) + 1,
    file: latest.file,
    plan: latest.plan,
    seq: row.seq,
    source: row.pin.id,
    ref: row.pin.ref,
    at: e.now(),
    before: row.before,
    previous: m.want,
    expected: hashText(row.after),
    kept: row.kept,
    total: row.total,
  };
  b.pendingPatch = patch;
  b.state = 'patching';
  event(e, b, 'patching');
  write(e, host, b);
  try {
    const saved = replaceChecked(e, m.path, row.before, row.after, row.mode);
    m.want = patch.expected;
    m.post = saved.token;
    baseline(e, b);
  } catch {
    // External edits and interrupted writes must never be silently overwritten.
    ensure(false, 'VERIFY', '本轮写入未能验证，请核对项目现场及整组备份。');
  }
  (b.patches ??= []).push(patch);
  delete b.pendingPatch;
  b.state = 'applied';
  b.decision = 'pending';
  b.manual = [];
  event(e, b, 'patched');
  write(e, host, b);
  return report(b);
}
function source(e, db, host, row) {
  const pin = shape(row.pin, ['id', 'ref', 'plan', 'riskAck'], '成果选择');
  str(pin.plan, '任务', 64);
  str(pin.id, '成果', 64);
  str(pin.ref, '版本', 64);
  const item = selected(e, db, host, pin);
  const src = [...sources(e, host, pin.plan)].find((x) => x.meta.id === pin.id);
  return { item, meta: src.meta };
}
function compare(e, db, host, rows) {
  ensure(
    Array.isArray(rows) && rows.length > 0 && rows.length <= 12,
    'INPUT',
    '每组选择 1 至 12 个文件。',
  );
  const paths = new Set();
  let size = 0;
  return rows.map((r) => {
    shape(r, ['pin', 'path'], '变更目标');
    const path = validPath(r.path),
      key = path.normalize('NFKC').toLowerCase();
    ensure(
      !paths.has(key) && r.pin.plan === rows[0].pin.plan,
      'SCOPE',
      '同一组只能选同一任务的成果，目标路径不可重复。',
    );
    paths.add(key);
    const { item, meta } = source(e, db, host, r);
    const before = snapshot(e, path);
    size += Buffer.byteLength(item.text) + Buffer.byteLength(before.text ?? '');
    ensure(size <= 1024 * 1024, 'INPUT', '原文和成果总量超过 1 MiB，请分组处理。');
    return {
      path,
      pin: r.pin,
      actor: item.actor,
      seq: item.version,
      task: item.task,
      revision: meta.revision,
      before,
      parts: hunks(before.text, item.text),
      sensitive: !!(risks(item.text).length || risks(before.text ?? '').length),
    };
  });
}
function preflight(e, host, chosen) {
  read(e, host, (db) => {
    for (const x of chosen) {
      selected(e, db, host, x.pin);
      ensure(snapshot(e, x.path).token === x.before.token, 'STALE', x.path + ' · ' + conflict);
    }
  });
}
function baseline(e, b) {
  return b.items.map((m) => {
    const now = snapshot(e, m.path);
    ensure(now.sha === m.want && now.token === m.post, 'STALE', m.path + ' · ' + conflict);
    return now;
  });
}
function undoTargets(e, b) {
  ensure(
    ['applied', 'partial', 'applying', 'undoing', 'patching'].includes(b.state),
    'SCOPE',
    '该组不需要再次回滚。',
  );
  const rows = [];
  for (const m of b.items) {
    const now = snapshot(e, m.path);
    if (b.state !== 'applied' && now.sha === m.before.sha) continue;
    const patch = b.pendingPatch;
    const patched = patch && b.items[patch.file] === m && now.sha === patch.expected;
    const interrupted = b.state !== 'applied' && now.text === null && m.before.text !== null;
    ensure(
      patched || interrupted || (now.sha === m.want && (!m.post || m.post === now.token)),
      'STALE',
      m.path + ' · ' + conflict,
    );
    rows.push({ path: m.path, before: now, after: m.before.text, mode: m.before.mode });
  }
  return rows;
}
// Commit every before-image together. If a later write fails, compensate in reverse,
// but never touch a file modified by someone else since our own verified write.
function perform(e, host, b, rows, undo) {
  const done = [];
  b.state = undo ? 'undoing' : 'applying';
  event(e, b, b.state);
  write(e, host, b);
  try {
    for (const row of rows) {
      const saved = replaceChecked(e, row.path, row.before, row.after, row.mode, undo);
      done.push({ row, saved });
      if (!undo) b.items.find((x) => x.path === row.path).post = saved.token;
    }
    for (const { row, saved } of done)
      ensure(snapshot(e, row.path).token === saved.token, 'STALE', conflict);
    b.state = undo ? 'rolled' : 'applied';
    event(e, b, b.state);
    write(e, host, b);
    return report(b);
  } catch {
    for (const { row, saved } of done.reverse()) {
      try {
        const old = replaceChecked(e, row.path, saved, row.before.text, row.before.mode, true);
        if (undo) b.items.find((x) => x.path === row.path).post = old.token;
      } catch {
        /* Preserve the external change for manual reconciliation. */
      }
    }
    const restored = rows.every((r) => {
      try {
        return snapshot(e, r.path).sha === r.before.sha;
      } catch {
        return false;
      }
    });
    b.state = restored ? (undo ? 'applied' : 'aborted') : 'partial';
    event(e, b, restored ? 'compensated' : 'needs-review');
    write(e, host, b);
    ensure(
      false,
      'VERIFY',
      restored
        ? '整组操作中止，已核对原内容。'
        : '组内出现并发修改或文件异常，已停止。请核对变更记录与备份。',
    );
  }
}
function start(e, host, q) {
  preflight(e, host, q.chosen);
  const b = {
    id: randomUUID(),
    plan: q.chosen[0].pin.plan,
    at: e.now(),
    events: [],
    runs: [],
    decision: 'pending',
    items: q.chosen.map((m) => ({
      source: m.pin.id,
      ref: m.pin.ref,
      revision: m.revision,
      actor: m.actor,
      task: m.task,
      seq: m.seq,
      path: m.path,
      before: m.before,
      want: hashText(m.after),
      kept: m.kept,
      total: m.total,
    })),
  };
  return perform(e, host, b, q.chosen, false);
}
function repair(e, db, host, b, q) {
  const m = b.items[integer(q.index, '文件', 0, b.items.length - 1)];
  const failure = b.runs.findLast(
    (r) =>
      r.status === 'failed' &&
      lastCheck(b, r.kind) === r &&
      (!r.location || r.location.index === q.index),
  );
  ensure(
    failure && b.state === 'applied' && b.decision !== 'accepted',
    'SCOPE',
    '此文件没有匹配的检查失败记录。',
  );
  const src = source(e, db, host, { pin: { plan: b.plan, id: m.source, ref: m.ref, riskAck: true } });
  const original = e.item(e.doc(b.plan, src.meta.revision), src.meta.task).contract;
  ensure(
    original.method === 'agent' && original.persona?.card && original.route,
    'SCOPE',
    '人工或脚本任务没有可返工的模型身份。',
  );
  const link = nextRound(e, b, q);
  const note = str(q.note, '返工要求', 500);
  const facts = {
    type: 'accepted-facts',
    text: [
      m.path +
        ' · ' +
        failure.kind +
        ' 检查失败' +
        (failure.location ? ' · 第 ' + failure.location.line + ' 行' : ''),
      note,
      q.excerpt ?? '',
    ]
      .filter(Boolean)
      .join('\n'),
  };
  if (q.excerpt)
    ensure(
      typeof q.excerpt === 'string' && snapshot(e, m.path).text.includes(q.excerpt),
      'INPUT',
      '只能引用应用后文件的连续摘录。',
    );
  validateFacts(facts);
  const goal = '返工 ' + src.meta.task + ' · ' + src.meta.actor + ' · ' + q.nonce;
  const draft = {
    goal,
    roles: { 'draft/repair': repairCard(original.persona, e.roles) },
    tasks: [
      { id: 'T0', title: '确认返工范围', kind: 'document', method: 'continue' },
      {
        id: 'T1',
        title: '按交接中的返工要求提交完整修订稿，只输出修订正文，保留换行，不加说明或代码围栏',
        role: 'draft/repair@1',
        method: 'agent',
        kind: original.task.kind ?? 'document',
        dependsOn: ['T0'],
        receiveFrom: ['T0'],
      },
    ],
  };
  if (host === 'dsh' && original.route.model === 'deepseek-v4-pro')
    draft.hostOptions = { dsh: { proPreset: true } };
  const input = {
    host,
    draft,
    budget: { action: 'pause', startLimit: 1, tokenLine: integer(q.limit, 'Token 暂停线', 1, 10000000) },
    ...(e.runtime?.host === 'dsh' ? { requestLimit: 1, retryLimit: 0 } : {}),
  };
  const { doc } = compile(e.who.scope, q.nonce, 1, input, null, e.roles, e.runtime, new Set(), e);
  const c = doc.rows[1].contract;
  ensure(
    c.route?.model === original.route.model &&
      c.route.effort === original.route.effort &&
      !c.blocked.length &&
      !c.reads.length &&
      !c.writes.length,
    'SCOPE',
    '原身份配置或能力已不可用，请回到工作台重新核对。',
  );
  const info = {
    link,
    actor: src.meta.actor,
    model: c.route.model,
    effort: c.route.effort,
    limit: q.limit,
    brief: c.brief,
    acceptance: c.acceptance,
    text: facts.text,
    extensions: c.extensions?.items.map((x) => x.name ?? x.id) ?? [],
    risk: risks(c.brief + '\n' + facts.text),
  };
  return { info, input, facts, seal: digest([input, info, b]) };
}
const fields = {
  stop: [],
  list: [],
  details: ['id'],
  compare: ['rows', 'readAck'],
  recompare: ['id', 'plan', 'source', 'ref', 'readAck'],
  prepare: ['key', 'choices'],
  apply: ['key', 'writeAck', 'riskAck'],
  inspect: ['id', 'readAck'],
  undo: ['key', 'undoAck', 'riskAck'],
  script: ['id', 'kind', 'readAck'],
  execute: ['key', 'runAck', 'riskAck'],
  review: ['id', 'decision', 'reviewAck', 'skipAck', 'seal'],
  fix: ['id', 'index', 'note', 'limit', 'excerpt', 'total', 'max'],
  draft: ['key', 'draftAck', 'riskAck'],
  forget: ['id', 'forgetAck'],
};
export async function changeSet(e, session, raw) {
  const op = choose(raw?.op, Object.keys(fields), '变更集操作');
  const s = shape(raw, ['op', 'host', ...fields[op]], '变更集');
  const host = choose(s.host, ['codex', 'dsh'], '宿主');
  ensure(
    e.dir && session && !e.closing && (!e.runtime || e.runtime.host === host),
    'SCOPE',
    '宿主或项目不匹配。',
  );
  const ticket = (action, data) => offer(e, session, host, action, data);
  const take = () => consume(e, session, s);
  const safe = (q) => {
    if (q.sensitive) check(s.riskAck);
  };
  if (op === 'stop') {
    stopChecks(e, session, host);
    return { stopping: true };
  }
  if (op === 'list')
    return e.tx(
      () =>
        read(e, host, (db) => ({
          items: history(e, db, host).map((b) => ({
            id: b.id,
            at: b.at,
            state: b.state,
            count: b.items.length,
            decision: b.decision,
            ...progress(b),
            edition: edition(b),
            roundCount: historyOf(e, b).rounds.length,
          })),
        })),
      false,
    );
  if (op === 'details')
    return e.tx(() => {
      const b = get(e, host, s.id);
      return detail(e, host, b);
    }, false);
  ensure(!running(e), 'BUSY', '请等当前命令结束。');
  if (['compare', 'recompare', 'script', 'inspect', 'fix'].includes(op)) discard(e);
  if (op === 'compare' || op === 'recompare') {
    check(s.readAck);
    let round = null;
    const rows = e.tx(() => {
      let inputs = s.rows;
      if (op === 'recompare') {
        const { b, latest, seal } = verifyRound(e, host, s);
        round = { id: b.id, plan: latest.plan, source: s.source, ref: s.ref, seal };
        inputs = [
          {
            path: b.items[latest.file].path,
            pin: { id: s.source, ref: s.ref, plan: latest.plan, riskAck: true },
          },
        ];
      }
      return read(e, host, (db) => compare(e, db, host, inputs));
    }, false);
    return {
      key: ticket('prepare', { rows, round }),
      rows: rows.map(({ path, actor, task, seq, parts, sensitive, before }) => ({
        path,
        actor,
        task,
        seq,
        parts,
        sensitive,
        created: before.text === null,
      })),
    };
  }
  if (op === 'prepare') {
    const { rows, round } = take();
    ensure(Array.isArray(s.choices) && s.choices.length === rows.length, 'INPUT', '请逐项核对选择。');
    const chosen = [];
    for (const [i, r] of rows.entries()) {
      const after = compose(r.before.text, r.parts, s.choices[i]);
      if (r.before.text === after) continue;
      validateContent(after, r.path);
      chosen.push({ ...r, after, kept: s.choices[i].length, total: r.parts.length, mode: r.before.mode });
    }
    ensure(chosen.length, 'INPUT', '至少采纳一个有效差异块。');
    e.tx(() => {
      if (round) verifyRound(e, host, round);
      preflight(e, host, chosen);
    }, false);
    const sensitive = chosen.some((x) => x.sensitive || risks(x.after).length);
    return {
      key: ticket('apply', { chosen, sensitive, round }),
      sensitive,
      rows: chosen.map((m) => ({
        path: m.path,
        kept: m.kept,
        total: m.total,
        before: m.before.text,
        after: m.after,
      })),
    };
  }
  if (op === 'apply') {
    check(s.writeAck);
    const q = take();
    safe(q);
    return e.tx(() => (q.round ? revise(e, host, q) : start(e, host, q)));
  }
  if (op === 'inspect') {
    check(s.readAck);
    return e.tx(() => {
      const b = get(e, host, s.id),
        rows = undoTargets(e, b);
      const sensitive = rows.some((r) => risks((r.before.text ?? '') + '\n' + (r.after ?? '')).length);
      return {
        key: ticket('undo', { id: b.id, seal: digest([b, rows]), sensitive }),
        sensitive,
        rows: rows.map((r) => ({ path: r.path, before: r.before.text, after: r.after })),
      };
    }, false);
  }
  if (op === 'undo') {
    check(s.undoAck);
    const q = take();
    safe(q);
    return e.tx(() => {
      const b = get(e, host, q.id),
        rows = undoTargets(e, b);
      ensure(digest([b, rows]) === q.seal, 'STALE', conflict);
      return perform(e, host, b, rows, true);
    });
  }
  if (op === 'forget') {
    check(s.forgetAck);
    return e.tx(() => {
      get(e, host, s.id);
      outputStore(e, host, true, (db) => db.prepare('DELETE FROM change_sets WHERE id=?').run(s.id));
      discard(e);
      return { removed: true };
    });
  }
  if (op === 'script') {
    check(s.readAck);
    return e.tx(() => {
      const b = get(e, host, s.id);
      ensure(b.state === 'applied', 'SCOPE', '仅已应用的变更集可执行检查。');
      baseline(e, b);
      const job = manifest(e, s.kind);
      return {
        key: ticket('execute', {
          id: b.id,
          kind: s.kind,
          seal: digest([b, job]),
          sensitive: job.risk.length > 0,
        }),
        kind: s.kind,
        command: job.command,
        risk: job.risk,
      };
    }, false);
  }
  if (op === 'execute') {
    check(s.runAck);
    const q = take();
    safe(q);
    const { b, job } = e.tx(() => {
      const b = get(e, host, q.id),
        job = manifest(e, q.kind);
      ensure(digest([b, job]) === q.seal, 'STALE', conflict);
      baseline(e, b);
      b.decision = 'pending';
      b.manual = [];
      event(e, b, 'start-' + job.kind);
      b.runs.push({
        kind: job.kind,
        status: 'unknown',
        edition: edition(b),
        at: e.now(),
        manifestHash: job.token,
        location: null,
      });
      write(e, host, b);
      return { b, job };
    });
    const run = await runCheck(e, job, b.items, session, host);
    return e.tx(() => {
      const now = get(e, host, q.id);
      ensure(digest(now) === digest(b), 'STALE', conflict);
      try {
        baseline(e, b);
        ensure(manifest(e, q.kind).token === job.token, 'STALE', conflict);
      } catch {
        run.status = 'changed';
      }
      run.edition = edition(b);
      b.runs[b.runs.length - 1] = run;
      event(e, b, run.status + '-' + run.kind);
      write(e, host, b);
      return report(b);
    });
  }
  if (op === 'review') {
    check(s.reviewAck);
    return e.tx(() => {
      const b = get(e, host, s.id);
      ensure(s.seal === digest([b, historyOf(e, b).rounds]) && b.state === 'applied', 'STALE', conflict);
      const decision = choose(s.decision, ['accepted', 'rejected'], '验收');
      if (decision === 'accepted') {
        baseline(e, b);
        for (const kind of kinds) {
          const last = lastCheck(b, kind);
          ensure(
            last || !b.runs.some((r) => r.kind === kind),
            'VERIFY',
            '文件已修订，请重新核对先前执行过的检查。',
          );
          if (!last) {
            check(s.skipAck);
            continue;
          }
          ensure(
            last.status === 'passed' && manifest(e, kind).token === last.manifestHash,
            'VERIFY',
            '检查失败、过期或未完成，不能标记为验收通过。',
          );
        }
      }
      b.manual = decision === 'accepted' ? checkState(b).missing : [];
      b.decision = decision;
      event(e, b, decision);
      write(e, host, b);
      return report(b);
    });
  }
  if (op === 'draft') check(s.draftAck);
  await e.capabilities.scan(host);
  ensure(!running(e), 'BUSY', '请等待当前检查结束。');
  if (op === 'fix') {
    const q = { ...s, nonce: randomUUID().slice(0, 12) };
    const { info, seal } = e.tx(() => {
      const b = get(e, host, s.id);
      baseline(e, b);
      return read(e, host, (db) => repair(e, db, host, b, q));
    }, false);
    return { ...info, key: ticket('draft', { q, seal, sensitive: !!info.risk.length }) };
  }
  const t = take();
  safe(t);
  return e.tx(() => {
    const b = get(e, host, t.q.id);
    baseline(e, b);
    const next = read(e, host, (db) => repair(e, db, host, b, t.q));
    ensure(t.seal === next.seal, 'STALE', conflict);
    const id = e.createInTransaction(next.input, true);
    e.acceptManualInTransaction(id, 1, 'T0', e.item(e.doc(id, 1), 'T0').stamp, next.facts, true);
    e.audit(id, 'project-repair', next.info.link);
    event(e, b, 'repair-draft');
    write(e, host, b);
    return { id };
  });
}
