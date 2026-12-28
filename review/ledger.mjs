import { origin as repairOrigin } from './repair-cycles.mjs';
import { bindingStatus, recoverDraft } from './recovery.mjs';
import { autoStatus } from './autopilot.mjs';
import { identifyTeam } from './outcomes.mjs';
import { workSummary } from './work.mjs';
import { threadGuard, allowedPair, requireScope, scopeIssue } from './context.mjs';
import { clockAction, timeView } from './time.mjs';
import { rework } from './rework.mjs';
import { compareAssignments, savedBaseline, adoptAssignments } from './comparison.mjs';
import { financialView } from './budget.mjs';
import { builtin, builtinIds } from '../dist/planner/index.js';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { library } from '../bin/library.mjs';
import { compile, digest, ensure, fail, token, compareDocs } from './contract.mjs';
import { connect, folder, identity, schema, transact } from './storage.mjs';
import { MockHost } from './mock.mjs';

import { CapabilityRegistry } from './capabilities.mjs';
import { inFlight, occupied, dispatchIssue, dispatchPreview } from './dispatch.mjs';
export { inFlight };
export const finished = ['completed', 'accepted'];
const json = JSON.stringify;
// Internal capability used only by the isolated offline course. Not a CLI or JSON option.
export const practiceStore = Symbol('in-memory exercise');
// Compare against the last send boundary, even if a more recent ticket was never used.
// File fingerprints and approved upstream hashes suffice. Never reopen files or copy local feedback.
function retryComparison(previous, run, current, inputs) {
  const summary = (c, refs) => ({
    任务与目标: [c.goal, c.scopeText, c.method],
    指令与验收条件: [c.brief, c.work?.instructions, c.deliverable, c.acceptance, c.checks],
    文件材料: [c.work?.files ?? c.reads, c.materials],
    交付目标与工具: [c.work?.targets ?? c.writes, c.work?.tools ?? c.tools],
    交接与上下文: [c.receiveFrom ?? c.deps, c.context, refs?.map((x) => [x.from, x.hash])],
  });
  const a = summary(previous, run.inputs),
    b = summary(current, inputs);
  const changed = Object.keys(a).filter((k) => digest(a[k] ?? null) !== digest(b[k] ?? null));
  const unknown = !inputs || !run.inputs || run.state === 'abandoned' || previous.mode !== current.mode;
  const route = (c) => [c.route, c.speed, c.requestLimit, c.retryLimit];
  return {
    run: run.id,
    revision: run.revision,
    changed: unknown ? changed.filter((k) => k !== '交接与上下文') : changed,
    status: unknown ? 'unknown' : changed.length ? 'changed' : 'same',
    routeChanged: digest(route(previous)) !== digest(route(current)),
  };
}
export class Ledger {
  constructor({
    home,
    project,
    now = Date.now,
    profile,
    lease = 12000,
    runtime,
    capabilityOptions,
    [practiceStore]: practice,
  } = {}) {
    if (practice) {
      ensure(!runtime && !home && !project && !profile, 'SCOPE', '离线练习不能绑定项目或宿主');
      this.who = identity(
        fileURLToPath(new URL('../panel/', import.meta.url)),
        'practice-' + randomUUID(),
      );
      this.now = now;
      this.lease = lease;
      this.roles = { list: () => builtinIds.map((id) => builtin(id)), load: (ref) => builtin(ref) };
      this.db = connect(':memory:', this.who.scope, schema);
      try {
        this.host = new MockHost(null, this.who.scope, practice);
      } catch (e) {
        this.db.close();
        throw e;
      }
      return;
    }
    this.runtime = runtime;
    this.who = identity(project, profile);
    this.now = now;
    this.lease = lease;
    this.roles = library({ home, project: this.who.logical });
    this.capabilities = new CapabilityRegistry(
      { ...capabilityOptions, home, project: this.who.actual },
      this.roles.root,
      runtime ? identity(project, 'rolecast-bindings-v1').scope : this.who.scope,
      runtime?.host,
    );
    this.dir = folder(this.roles.root, this.who.scope);
    this.db = connect(join(this.dir, 'review.sqlite'), this.who.scope, schema);
    try {
      this.host = runtime
        ? runtime.store(this.dir, this.who.scope)
        : new MockHost(this.dir, this.who.scope);
    } catch (e) {
      this.db.close();
      throw e;
    }
  }
  close() {
    this.host.close();
    this.db.close();
  }
  one(q, ...args) {
    return this.db.prepare(q).get(...args);
  }
  all(q, ...args) {
    return this.db.prepare(q).all(...args);
  }
  sql(q, ...args) {
    return this.db.prepare(q).run(...args);
  }
  tx(fn, write = true) {
    return transact(
      this.db,
      () => {
        ensure(
          identity(this.who.logical, this.who.profile).scope === this.who.scope,
          'BINDING',
          '工作区或用户已经改变',
        );
        ensure(
          this.one('SELECT scope,version FROM binding WHERE slot=1')?.scope === this.who.scope &&
            this.one('SELECT version FROM binding').version === 1,
          'BINDING',
          '账本与项目不匹配',
        );
        return fn();
      },
      write,
    );
  }
  audit(plan, action, detail) {
    this.sql(
      'INSERT INTO journal(plan,at,action,detail) VALUES(?,?,?,?)',
      plan,
      this.now(),
      action,
      json(detail),
    );
    this.sql('UPDATE plans SET tick=tick+1 WHERE id=?', plan);
  }
  doc(id, rev) {
    const saved = this.one('SELECT doc,hash FROM revisions WHERE plan=? AND rev=?', id, rev);
    ensure(saved, 'MISSING', '未找到指定的分工版本');
    const doc = JSON.parse(saved.doc);
    ensure(
      doc.scope === this.who.scope && doc.revision === rev && doc.id === id && digest(doc) === saved.hash,
      'STORAGE',
      '分工快照校验失败',
    );
    return doc;
  }
  current(id, revision) {
    const saved = this.one('SELECT * FROM plans WHERE id=?', id);
    ensure(saved, 'MISSING', '未找到方案');
    const doc = this.doc(id, saved.rev);
    if (revision !== undefined && revision !== saved.rev) {
      const earlier = this.doc(id, revision);
      fail('PLAN_STALE', '分工已经更新，请核对差异', {
        latest: saved.rev,
        changes: compareDocs(earlier, doc),
      });
    }
    return { doc, tick: saved.tick };
  }
  item(doc, id) {
    const row = doc.rows.find((r) => r.id === id);
    ensure(row, 'MISSING', '任务不存在');
    return row;
  }
  last(doc, row) {
    return this.one(
      'SELECT * FROM permits WHERE plan=? AND task=? AND stamp=? ORDER BY rowid DESC LIMIT 1',
      doc.id,
      row.id,
      row.stamp,
    );
  }
  run(id) {
    const r = this.one('SELECT * FROM attempts WHERE id=?', id);
    ensure(r, 'MISSING', '没有对应的运行记录');
    const data = JSON.parse(r.body);
    ensure(
      digest(data) === r.seal &&
        ['id', 'plan', 'task', 'state', 'stamp', 'permit'].every((k) => data[k] === r[k]),
      'STORAGE',
      '运行记录校验失败',
    );
    return data;
  }
  persist(run, action) {
    const values = [run.id, run.plan, run.task, run.permit, run.stamp, run.state, json(run), digest(run)];
    this.sql(
      `INSERT INTO attempts VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
    state=excluded.state,body=excluded.body,seal=excluded.seal`,
      ...values,
    );
    this.audit(run.plan, action, { id: run.id, task: run.task, state: run.state });
  }
  publicRun(run) {
    if (!run) return null;
    const { leaseKey, ...rest } = run;
    return rest;
  }
  status(doc, row) {
    if (row.contract.manual) {
      const saved = this.one(
        'SELECT * FROM handoffs WHERE plan=? AND task=? AND stamp=? AND active=1',
        doc.id,
        row.id,
        row.stamp,
      );
      if (saved) {
        const manual = JSON.parse(saved.body);
        ensure(
          saved.seal === digest(manual) &&
            manual.id === saved.id &&
            manual.stamp === row.stamp &&
            manual.plan === doc.id &&
            manual.task === row.id,
          'STORAGE',
          '人工交付记录已损坏',
        );
        return { state: 'accepted', permit: null, run: null, manual };
      }
    }
    const permit = this.last(doc, row);
    const existing = permit && this.one('SELECT id FROM attempts WHERE permit=?', permit.id);
    const run = existing ? this.run(existing.id) : null;
    const stale =
      !permit &&
      this.one(
        "SELECT 1 FROM permits WHERE plan=? AND task=? AND state='invalidated' LIMIT 1",
        doc.id,
        row.id,
      );
    const state =
      run?.state ??
      (permit?.state === 'approved' && permit.expires <= this.now()
        ? 'expired'
        : (permit?.state ?? (stale ? 'invalidated' : 'pending')));
    return { permit: permit ?? null, state, run };
  }
  list() {
    return this.tx(
      () =>
        this.all('SELECT * FROM plans ORDER BY rowid DESC').map((p) => {
          const d = this.doc(p.id, p.rev);
          return { id: p.id, revision: p.rev, goal: d.goal, host: d.host.host, created: p.created };
        }),
      false,
    );
  }
  clock(id, rev, spec) {
    return clockAction(this, id, rev, spec);
  }
  editable(id, revision) {
    const current = this.current(id, revision);
    ensure(
      !this.runtime || current.doc.host.binding === this.profile.binding,
      'PLAN_STALE',
      '入口绑定已变化。原方案只读，请按原号对账后预览待办草稿',
      { reason: 'binding' },
    );
    return current;
  }
  adopt(id, rev, spec, comparisonHash, selection, expected) {
    return adoptAssignments(this, id, rev, spec, comparisonHash, selection, expected);
  }
  comparison(id, rev, spec, saveHash) {
    return compareAssignments(this, id, rev, spec, saveHash);
  }
  view(id) {
    return this.tx(() => {
      const { doc, tick } = this.current(id);
      const rows = doc.rows.map((row) => {
        const s = this.status(doc, row);
        const waiting = row.contract.deps.filter(
          (t) => this.status(doc, this.item(doc, t)).state !== 'accepted',
        );
        const history = this.all(
          'SELECT id FROM attempts WHERE plan=? AND task=? ORDER BY rowid',
          id,
          row.id,
        );
        return {
          ...row,
          permit: s.permit,
          state: s.state,
          manual: s.manual ?? null,
          run: this.publicRun(s.run),
          waiting,
          attempts: history.length,
        };
      });
      const runs = this.all('SELECT id FROM attempts WHERE plan=? ORDER BY rowid DESC', id).map((r) =>
        this.publicRun(this.run(r.id)),
      );
      const journal = this.all('SELECT * FROM journal WHERE plan=? ORDER BY seq DESC LIMIT 150', id).map(
        (e) => ({ ...e, detail: JSON.parse(e.detail) }),
      );
      const approvals = this.all(
        'SELECT a.id,a.rev,a.at,a.expires,a.body,t.body snapshot FROM approvals a JOIN tickets t ON t.key=a.ticket WHERE a.plan=? ORDER BY a.rowid DESC',
        id,
      ).map((a) => {
        const snapshot = JSON.parse(a.snapshot),
          body = JSON.parse(a.body);
        ensure(digest(snapshot) === body.seal, 'STORAGE', '批准快照校验失败');
        return { ...a, body, snapshot };
      });
      const snapshots = new Map(approvals.map((a) => [a.id, a.snapshot]));
      for (const row of rows) {
        if (row.state === 'approved') {
          const fixed = snapshots.get(row.permit.approval)?.rows.find((r) => r.id === row.id)?.estimate;
          if (fixed) row.confirmedEstimate = fixed;
        }
      }
      const finance = financialView(this, doc, rows);
      const active = occupied(this);
      for (const r of finance.rows) {
        const c = r.contract;
        if (r.state === 'approved') r.dispatchPause = dispatchIssue(c, active)?.message ?? null;
        r.workSummary = workSummary(r);
        r.scopeIssue = ![...inFlight, ...finished].includes(r.state) ? scopeIssue(c) : null;
        const parent = rows.find((x) => x.id === c.deps[0]);
        r.contextOptions = {
          keep: threadGuard(c) && !c.deps.length,
          reuse: !!(
            parent?.state === 'accepted' &&
            allowedPair(parent.contract, c) &&
            (this.runtime ? this.retainedUntil?.(parent.run?.id) : true) &&
            !rows.some((x) => x.id !== r.id && x.contract.context?.reuse?.source === parent.run?.id)
          ),
        };
      }
      const byPermit = new Map();
      for (const a of approvals)
        for (const permit of a.body.permits) {
          const f = a.snapshot.rows.find((r) => r.id === permit.task)?.estimate;
          if (f)
            byPermit.set(permit.id, {
              tokens: f.tokens,
              high: f.high,
              cost: f.cost,
              unit: f.unit,
              requests: f.requests,
              requestLimit: f.requestLimit,
            });
        }
      const byAttempt = new Map(runs.map((r) => [r.id, byPermit.get(r.permit)]));
      const prior = doc.revision > 1 ? this.doc(id, doc.revision - 1) : null;
      return {
        ...doc,
        tick,
        automation: autoStatus(this, id),
        repairOrigin: repairOrigin(this, id),
        bindingStatus: bindingStatus(this, doc, rows, runs),
        rows: finance.rows,
        launch: dispatchPreview(
          finance.rows.filter((r) => r.state === 'approved'),
          active,
        ),
        budgetSummary: finance.summary,
        timing: timeView(this, id, finance.current),
        baseline: savedBaseline(this, doc),
        retained: runs.flatMap((r) => {
          const expires = this.retainedUntil?.(r.id);
          return expires ? [{ id: r.id, task: r.task, expires }] : [];
        }),
        usage: finance.current.map(({ binding, plan, reservation, ...x }) => ({
          ...x,
          approved: byAttempt.get(x.id) ?? null,
        })),
        runs,
        journal,
        approvals,
        changes: compareDocs(prior, doc),
        time: this.now(),
        totals: {
          runs: runs.length,
          requests: runs.reduce((sum, r) => sum + r.events.length, 0),
          units: runs.reduce((sum, r) => sum + r.events.reduce((n, e) => n + e.units, 0), 0),
          unknown: runs.filter((r) => r.possiblySent && !r.terminal).length,
          actualCost: null,
        },
      };
    }, false);
  }
  write(compiled) {
    const { doc, hash, changes } = compiled;
    this.sql('INSERT INTO revisions VALUES(?,?,?,?)', doc.id, doc.revision, hash, json(doc));
    this.sql('UPDATE plans SET rev=? WHERE id=?', doc.revision, doc.id);
    this.audit(doc.id, 'revision', { revision: doc.revision, changed: changes.map((c) => c.id) });
  }
  recoverDraft(id, revision, ids, expected) {
    return recoverDraft(this, id, revision, ids, expected);
  }
  findDraft(doc, currentOnly = false) {
    const key = digest(doc.source);
    let other;
    for (const p of this.all('SELECT id,rev FROM plans ORDER BY rowid DESC')) {
      const latest = this.doc(p.id, p.rev);
      if (digest(latest.source) !== key && (p.rev === 1 || digest(this.doc(p.id, 1).source) !== key))
        continue;
      if (latest.host.binding === doc.host.binding) return p.id;
      other ??= p.id;
    }
    if (!currentOnly) return other;
  }
  create(input) {
    return this.tx(() => this.createInTransaction(input));
  }
  createInTransaction(input, requireNew = false) {
    ensure(this.db.isTransaction, 'STORAGE', '需要事务保护');
    const teamRef = input?.teamRef;
    if (teamRef !== undefined) {
      ensure(typeof teamRef === 'string' && teamRef.startsWith('team/'), 'INPUT', '无效团队引用');
      input = { ...input };
      delete input.teamRef;
    }
    const id = randomUUID();
    const version = compile(
      this.who.scope,
      id,
      1,
      input,
      null,
      this.roles,
      this.runtime,
      new Set(),
      this,
    );
    if (this.runtime) {
      // Reopening an identical live draft must not create a second set of chargeable permits.
      const match = this.findDraft(version.doc);
      ensure(!requireNew || !match, 'STALE', '已有相同交接，请重新核对。');
      if (match) return match;
    }
    this.sql('INSERT INTO plans VALUES(?,1,0,?)', id, this.now());
    this.write(version);
    const origin = identifyTeam(this, input.draft, teamRef);
    if (origin) this.audit(id, 'team-origin', origin);
    return id;
  }
  // A retained permit keeps the sealed allowance even if estimates have since changed.
  forecastRow(doc, row) {
    const { state, permit } = this.status(doc, row);
    const confirmedEstimate = state === 'approved' ? this.approved(doc, permit.id).estimate : undefined;
    return { ...row, state, confirmedEstimate };
  }
  // The UI previews the server-calculated dependency closure before saving any change.
  rework(id, revision, spec, expected) {
    return this.tx(() => rework(this, id, revision, spec, expected), expected !== undefined);
  }
  revise(id, revision, input, expected) {
    return this.tx(() => this.reviseCurrent(id, revision, input, expected), expected !== undefined);
  }
  // Call only from the transaction which validated the proposed selection.
  reviseCurrent(id, revision, input, expected, adoption, reopening) {
    const { doc, tick } = this.editable(id, revision);
    const completed = new Set(
      doc.rows.filter((r) => finished.includes(this.status(doc, r).state)).map((r) => r.id),
    );
    const proposal = compile(
      this.who.scope,
      id,
      revision + 1,
      input,
      doc,
      this.roles,
      this.runtime,
      completed,
      this,
    );
    const locked = [];
    for (const c of proposal.changes) {
      const old = doc.rows.find((r) => r.id === c.id);
      if (!old) continue;
      const { state } = this.status(doc, old);
      if (inFlight.includes(state) || (finished.includes(state) && !reopening?.affected.has(c.id)))
        locked.push(c.id);
    }
    const next = financialView(
      this,
      proposal.doc,
      proposal.doc.rows.map((r) => this.forecastRow(proposal.doc, r)),
    );
    if (reopening) {
      ensure(
        proposal.changes.length === reopening.affected.size &&
          proposal.changes.every((c) => reopening.affected.has(c.id)),
        'PLAN_STALE',
        '影响范围已变更，不能改动独立分支',
      );
      ensure(!locked.length, 'LOCKED', '受影响的工作仍在运行或待对账，请先核对');
    }
    const issues = adoption ? adoption.validate(doc, proposal, next, locked) : [];
    const previewHash = digest({
      revisionHash: proposal.hash,
      ...(reopening ? { returned: reopening.run } : {}),
      tick,
      ...(adoption
        ? {
            selection: adoption.seal,
            summary: next.summary,
            estimates: next.rows.map((x) => x.estimate),
            issues,
          }
        : {}),
    });
    if (expected === undefined) {
      return {
        ...proposal,
        hash: previewHash,
        tick,
        locked,
        budgetSummary: next.summary,
        ...(adoption ? { issues } : {}),
        estimates: next.rows.map((r) => ({ id: r.id, estimate: r.estimate })),
      };
    }
    ensure(expected === previewHash, 'PLAN_STALE', '预览后内容或许可状态已变化，请重新查看差异');
    ensure(!issues.length, 'BLOCKED', issues.join('。'));
    ensure(
      !locked.length,
      'LOCKED',
      '运行中、待核对或已完成的任务不能被覆盖。请先对账或另建工作项',
      locked,
    );
    ensure(
      proposal.changes.length || digest(doc.source) !== digest(proposal.doc.source),
      'NO_CHANGE',
      '分工没有变化',
    );
    for (const c of proposal.changes) {
      this.sql(
        "UPDATE permits SET state='invalidated' WHERE plan=? AND task=? AND state='approved'",
        id,
        c.id,
      );
    }
    this.write(proposal);
    return { revision: revision + 1, changes: proposal.changes };
  }
  eligible(doc, ids) {
    this.host.check(this.who.scope);
    ensure(
      Array.isArray(ids) &&
        ids.length > 0 &&
        ids.length <= doc.rows.length &&
        new Set(ids).size === ids.length,
      'SELECTION',
      '请选择不重复的工作项',
    );
    return ids.map((id) => {
      const row = this.item(doc, id);
      requireScope(row.contract);
      ensure(!row.contract.blocked.length, 'BLOCKED', id + ' 无法批准', row.contract.blocked);
      const { state } = this.status(doc, row);
      ensure(
        [
          'pending',
          'invalidated',
          'expired',
          'revoked',
          'cancelled',
          'abandoned',
          'quarantined',
          'failed',
        ].includes(state),
        'ALREADY_ACTIVE',
        id + ' 已有有效许可、已开始或已完成',
      );
      // Selecting a dependent task alone never adds its prerequisites to the grant.
      const pending = new Set(row.contract.deps);
      for (const dep of pending) {
        const parent = this.item(doc, dep);
        const status = this.status(doc, parent);
        ensure(
          !['stopping', 'unknown'].includes(status.state),
          'WAITING',
          dep + ' 仍待核对，暂不新增下游许可',
        );
        for (const ancestor of parent.contract.deps) pending.add(ancestor);
      }
      let inputs;
      if (
        row.contract.context?.reuse ||
        row.contract.context?.excerpts ||
        row.contract.deps.every((dep) => this.status(doc, this.item(doc, dep)).state === 'accepted')
      )
        inputs = this.inputs(doc, row);
      if (row.contract.context?.reuse && this.runtime)
        ensure(
          this.retainedUntil?.(row.contract.context.reuse.source),
          'CONTEXT',
          '保留的线程已失效。请预览独立交接并重新确认',
        );
      const prior = this.all(
        'SELECT id FROM attempts WHERE plan=? AND task=? ORDER BY rowid',
        doc.id,
        id,
      ).map((x) => this.run(x.id));
      const sent = prior.findLast((r) => r.possiblySent);
      const previous = this.one(
        'SELECT a.rev FROM permits p JOIN approvals a ON a.id=p.approval WHERE p.plan=? AND p.task=? ORDER BY p.rowid DESC LIMIT 1',
        doc.id,
        id,
      );
      const change =
        previous && previous.rev !== doc.revision
          ? compareDocs(this.doc(doc.id, previous.rev), doc).find((c) => c.id === id)
          : null;
      return {
        id,
        stamp: row.stamp,
        contract: row.contract,
        reasons: row.reasons,
        warnings: row.warnings,
        lastApproved: previous?.rev ?? null,
        change: change ?? null,
        previousAttempts: prior.map((r) => ({
          id: r.id,
          state: r.state,
          possiblySent: r.possiblySent,
          requests: r.dsh?.allowed ?? (r.worker === 'agent' && r.possiblySent ? null : r.events.length),
        })),
        retry: !!sent,
        ...(sent
          ? {
              retryDiff: retryComparison(
                this.item(this.doc(doc.id, sent.revision), id).contract,
                sent,
                row.contract,
                inputs,
              ),
            }
          : {}),
      };
    });
  }
  review(session, id, revision, ids) {
    return this.tx(() => {
      const { doc, tick } = this.editable(id, revision);
      const { rows, summary } = financialView(this, doc, this.eligible(doc, ids));
      ensure(typeof session === 'string' && session.length >= 32, 'AUTH', '缺少面板会话');
      const issued = this.now(),
        key = token();
      const launch = dispatchPreview(
        rows.map((row) => ({
          ...row,
          waiting: row.contract.deps.filter(
            (dep) => this.status(doc, this.item(doc, dep)).state !== 'accepted',
          ),
        })),
        occupied(this),
      );
      const body = {
        plan: id,
        revision,
        tick,
        issued,
        scope: this.who.scope,
        actor: this.who.principal,
        goal: doc.goal,
        main: doc.main,
        host: doc.host,
        rows,
        launch,
        budgetSummary: summary,
        expires: issued + 300000,
        permitUntil: issued + 86400000,
      };
      const seal = digest(body);
      this.sql('DELETE FROM tickets WHERE receipt IS NULL AND expires<?', issued - 86400000);
      this.sql(
        'INSERT INTO tickets VALUES(?,?,?,?,?,?,?,?,NULL)',
        digest(key),
        digest(session),
        id,
        revision,
        tick,
        body.expires,
        json(body),
        seal,
      );
      return { key, seal, body };
    });
  }
  confirm(
    session,
    key,
    seal,
    ackRetry = false,
    ackLive = false,
    ackContext = false,
    ackExtensions = false,
  ) {
    return this.tx(() => {
      const ticket = this.one('SELECT * FROM tickets WHERE key=?', digest(key));
      ensure(
        ticket && ticket.session === digest(session) && ticket.seal === seal,
        'AUTH',
        '确认请求与当前会话或展示快照不符',
      );
      const body = JSON.parse(ticket.body);
      if (this.runtime)
        ensure(
          ackLive === true && body.host.live === true,
          'CONSENT',
          '请明确同意使用真实宿主及可能的额度消耗',
        );
      ensure(body.scope === this.who.scope && digest(body) === seal, 'AUTH', '批准内容不一致');
      ensure(
        !body.rows.some((r) => r.contract.extensions) || ackExtensions === true,
        'EXTENSION_CONSENT',
        '请单独确认本次 Skill 正文发送和插件调用范围',
      );
      if (ticket.receipt) {
        this.editable(ticket.plan);
        return JSON.parse(ticket.receipt);
      }
      const { doc, tick } = this.editable(ticket.plan, ticket.rev);
      ensure(ticket.expires > this.now(), 'EXPIRED', '核对页面已过期，请重新核对');
      ensure(ticket.tick === tick, 'STATE_STALE', '任务状态已经变化，请刷新并重新核对');
      const rows = this.eligible(
        doc,
        body.rows.map((r) => r.id),
      );
      const latest = financialView(this, doc, rows);
      ensure(
        digest(latest.rows) === digest(body.rows) &&
          digest(latest.summary) === digest(body.budgetSummary),
        'PLAN_STALE',
        '任务内容或预算依据已改变，请重新核对',
      );
      ensure(!latest.summary.stops.length, 'BUDGET', latest.summary.stops.join('。'));
      if (rows.some((r) => r.retry))
        ensure(
          !latest.summary.paused.length &&
            !(latest.summary.policy.action === 'pause' && latest.summary.warnings.length),
          'BUDGET',
          '补交预留不足或预算暂停，请先调整预算并重新核对',
        );
      ensure(
        !rows.some((r) => r.retry) || ackRetry === true,
        'RETRY_CONSENT',
        '已有可能计费的尝试，需另行确认新一次启动',
      );
      ensure(
        !rows.some((r) => r.contract.context) || ackContext === true,
        'CONTEXT_CONSENT',
        '请单独确认摘录内容或线程保留与继承范围',
      );
      const id = randomUUID(),
        at = this.now();
      const permits = rows.map((r) => ({ id: randomUUID(), task: r.id, stamp: r.stamp }));
      const receipt = {
        id,
        at,
        plan: doc.id,
        revision: doc.revision,
        seal,
        permits,
        expires: body.permitUntil,
      };
      this.sql(
        'INSERT INTO approvals VALUES(?,?,?,?,?,?,?)',
        id,
        doc.id,
        doc.revision,
        ticket.key,
        at,
        receipt.expires,
        json({
          ...receipt,
          entry: 'local-panel',
          actor: body.actor,
          ackRetry,
          ackLive,
          ackContext,
          ...(ackExtensions ? { ackExtensions: true } : {}),
        }),
      );
      for (const p of permits) {
        this.sql(
          "INSERT INTO permits VALUES(?,?,?,?,?,'approved',?)",
          p.id,
          id,
          doc.id,
          p.task,
          p.stamp,
          receipt.expires,
        );
      }
      this.sql('UPDATE tickets SET receipt=? WHERE key=?', json(receipt), ticket.key);
      this.audit(doc.id, 'approved', { approval: id, tasks: permits.map((r) => r.task) });
      return receipt;
    });
  }
}
