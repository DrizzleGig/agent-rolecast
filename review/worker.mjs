import { requireScope, selectedText, transferStats } from './context.mjs';
import { normalizeUsage, price } from './pricing.mjs';
import { refusal, checkReservation } from './budget.mjs';
import { join, resolve } from 'node:path';
import { inspectDelivery } from './delivery.mjs';
import { autoStatus } from './autopilot.mjs';
import { Engine } from '../review/engine.mjs';
import { digest, ensure, validateFacts } from '../review/contract.mjs';
import { connect, transact } from '../review/storage.mjs';
import { snapshot, parsePlan } from '../dist/planner/index.js';
import { describeWork, materials, packageReport, workOrder } from './work.mjs';
import { extensionIssues } from './capabilities.mjs';

class Receipts {
  constructor(dir, scope, host) {
    this.db = connect(
      join(dir, host + '.sqlite'),
      scope,
      'CREATE TABLE IF NOT EXISTS receipts(id TEXT PRIMARY KEY,body TEXT NOT NULL,seal TEXT NOT NULL) STRICT;',
    );
  }
  check(scope) {
    ensure(
      this.db.prepare('SELECT scope FROM binding WHERE slot=1').get()?.scope === scope &&
        !this.db.prepare('PRAGMA query_only').get().query_only,
      'STORAGE',
      '宿主回执库不可用',
    );
  }
  lookup(id) {
    const saved = this.db.prepare('SELECT * FROM receipts WHERE id=?').get(id);
    if (!saved) return null;
    const r = JSON.parse(saved.body);
    ensure(r.id === id && digest(r) === saved.seal, 'STORAGE', '宿主回执损坏');
    return r;
  }
  put(receipt) {
    transact(this.db, () => {
      const seal = digest(receipt);
      this.db
        .prepare('INSERT OR IGNORE INTO receipts VALUES(?,?,?)')
        .run(receipt.id, JSON.stringify(receipt), seal);
      ensure(digest(this.lookup(receipt.id)) === seal, 'STORAGE', '同一工作返回了矛盾的回执');
    });
  }
  close() {
    this.db.close();
  }
}
export class WorkerEngine extends Engine {
  constructor(options, profile, spec) {
    const project = resolve(options.project ?? process.cwd());
    const runtime = {
      ...spec,
      describe: (task, blocked) => describeWork(project, task, blocked),
      store: (dir, scope) => new Receipts(dir, scope, spec.host),
    };
    super({
      ...options,
      project,
      profile: spec.host + '-v1-' + (profile.scope ?? profile.account),
      capabilityOptions: {
        ...options.capabilityOptions,
        executable: options.executable,
        fixture: options.fixture,
      },
      lease: options.lease ?? 45000,
      runtime,
    });
    this.profile = profile;
    this.options = options;
    this.active = new Map();
    this.closing = false;
  }
  checkHost(doc, c) {
    requireScope(c);
    if (c.extensions) this.capabilities.materialize(c);
    this.host.check(this.who.scope);
    const cap = this.runtime.snapshot(
      snapshot(this.runtime.host, parsePlan(doc.source.draft).hostOptions[this.runtime.host]),
    );
    ensure(
      c.host === this.runtime.host &&
        c.mode === this.runtime.host + '-worker' &&
        digest(cap) === c.capability &&
        doc.host.binding === this.profile.binding &&
        c.entry === this.runtime.entry &&
        c.speed === 'standard' &&
        !c.blocked.length &&
        c.limits.delegationsPerTask === 1 &&
        !c.limits.externalActions &&
        !c.limits.autoFallback &&
        !c.limits.allowSubdelegation,
      'PLAN_STALE',
      '实际入口、账号或模型目录与批准时不同，请重新生成分工',
    );
  }
  eligible(doc, ids) {
    const rows = super.eligible(doc, ids);
    for (const row of rows) this.checkHost(doc, row.contract);
    return rows;
  }
  verifyResult(r, hash) {
    const receipt = this.host.lookup(r.id);
    ensure(
      receipt &&
        receipt.signature === r.signature &&
        receipt.stamp === r.stamp &&
        receipt.terminal === 'completed' &&
        digest(receipt) === r.receiptHash &&
        digest(receipt.artifacts ?? []) === digest(r.artifacts ?? []) &&
        digest(receipt.extensions ?? null) === digest(r.extensions ?? null) &&
        validateFacts(receipt.result) === hash &&
        hash === r.resultHash,
      'INPUT_CHANGED',
      '已验收的宿主回执或摘要发生变化',
    );
  }
  start(id, rev, permitId, scenario = 'normal', gate) {
    ensure(scenario === 'normal' && !this.closing, 'SCOPE', '真实入口不支持模拟或自动重试');
    const claim = this.claim(id, rev, permitId, scenario, gate);
    if (claim.fresh) this.dispatch(claim.id, claim.key);
    return this.publicRun(this.run(claim.id));
  }
  resume(id, rev, runId) {
    ensure(!this.closing, 'STOPPED', '面板正在关闭');
    const key = this.recoverLease(id, rev, runId);
    this.dispatch(runId, key);
    return this.publicRun(this.run(runId));
  }
  dispatch(id, key) {
    const work = this.execute(id, key)
      .catch(() => {
        // Lost storage is fail closed. Recovery uses only a durable receipt or the pre-send lease.
      })
      .finally(() => {
        if (this.active.get(id) === work) this.active.delete(id);
      });
    this.active.set(id, work);
  }
  async idle() {
    await Promise.all([...this.active.values()]);
  }
  async shutdown() {
    this.closing = true;
    await this.idle();
    this.close();
  }
  validateClaim(id, key) {
    const r = this.run(id);
    if (r.autoGrant)
      ensure(
        autoStatus(this, r.plan)?.grant === r.autoGrant &&
          this.current(r.plan).doc.revision === r.revision,
        'AUTO',
        '自动授权已停止或失效',
      );
    ensure(
      !this.closing &&
        r.state === 'claimed' &&
        !r.possiblySent &&
        r.leaseKey === digest(key) &&
        r.leaseUntil > this.now(),
      'LEASE',
      '未发送的领取已失效',
    );
    const { doc } = this.current(r.plan);
    const { grant, row, contract, estimate } = this.approved(doc, r.permit);
    this.checkHost(doc, contract);
    ensure(
      grant.state === 'used' && grant.expires > this.now() && r.stamp === row.stamp,
      'NO_PERMISSION',
      '许可失效',
    );
    checkReservation(this, doc, row, estimate, r.reservation);
    const over = refusal(this, doc, contract, r.reservation, { id });
    ensure(!over, 'BUDGET', over);
    const refs = this.inputs(doc, row);
    ensure(digest(r.inputs) === digest(refs), 'INPUT_CHANGED', '前序交付已改变');
    const facts = refs.map((ref) => {
      const source = this.status(doc, this.item(doc, ref.from));
      const result = source.manual?.result ?? source.run.result;
      ensure(validateFacts(result) === ref.hash, 'INPUT_CHANGED', '前序验收摘要被替换');
      return { from: ref.from, text: selectedText(contract, ref.from, result.text) };
    });
    return {
      r,
      contract,
      facts,
      files: materials(this.who.actual, contract),
      extensions: this.capabilities.materialize(contract),
    };
  }
  fence(id, key, state, params) {
    return this.tx(() => {
      const { r, contract, facts, files, extensions } = this.validateClaim(id, key);
      if (state) {
        const expected = workOrder(contract, facts, files, extensions);
        ensure(
          params.input[0].text === expected.text &&
            contract.persona.instructionsDigest === digest(contract.brief),
          'INPUT_CHANGED',
          '实际发送材料不一致',
        );
      }
      if (contract.context?.reuse)
        ensure(state.threadId === contract.context.reuse.threadId, 'CONTEXT', '原线程已改变');
      r.transfer = transferStats(contract, facts);
      r.signature = digest({
        run: r.id,
        stamp: r.stamp,
        inputs: r.inputs,
        thread: state?.threadId ?? null,
        params: params ?? null,
      });
      r[this.runtime.host] = state;
      r.possiblySent = true;
      r.state = 'sending';
      r.sentAt = this.now();
      r.leaseKey = null;
      r.leaseUntil = this.now() + this.lease;
      this.persist(r, 'send-boundary');
      return r;
    });
  }
  checkpoint(id, state, requireActive = false, nextRequest = false) {
    return this.tx(() => {
      const r = this.run(id);
      ensure(
        r[this.runtime.host]?.threadId === state.threadId &&
          (!r[this.runtime.host].turnId || r[this.runtime.host].turnId === state.turnId),
        'UNBOUND',
        '通知无法绑定原线程',
      );
      if (requireActive)
        ensure(
          !this.closing && ['sending', 'running'].includes(r.state) && r.leaseUntil > this.now(),
          'STOPPED',
          '派遣已停止',
        );
      if (nextRequest) {
        const { doc } = this.current(r.plan);
        const { contract, row, estimate } = this.approved(doc, r.permit);
        this.checkHost(doc, contract);
        checkReservation(this, doc, row, estimate, r.reservation);
        ensure(
          requireActive && contract.mode === 'dsh-worker' && state.allowed === r.dsh.allowed + 1,
          'UNBOUND',
          '请求计数不连续',
        );
        const over = refusal(this, doc, contract, r.reservation, { id, continuation: true });
        if (over) return over;
      }
      if (!['sending', 'running', 'stopping', 'unknown'].includes(r.state)) return;
      let stopReason;
      if (
        this.runtime.host === 'codex' &&
        state.usage &&
        !state.interruptRequested &&
        !state.deviation &&
        r.state !== 'stopping'
      ) {
        const { doc } = this.current(r.plan);
        const c = this.item(doc, r.task).contract;
        if (c.budget?.action === 'pause') {
          const usage = normalizeUsage(state.usage, 'codex');
          stopReason = refusal(
            this,
            doc,
            c,
            { tokens: usage?.totalTokens, cost: price(usage, c.budget.rates?.[c.route.model]) },
            { id },
          );
          if (stopReason) {
            r.state = 'stopping';
            r.reason = stopReason + '。已请求中断，可能已有额外消耗';
            state.budgetStop = r.reason;
          }
        }
      }
      if (r.state !== 'stopping')
        r.state = state.deviation || state.interruptRequested ? 'stopping' : 'running';
      r[this.runtime.host] = state;
      r.lastEvidenceAt = this.now();
      r.leaseUntil = this.now() + this.lease;
      if (state.deviation) r.reason = state.deviation;
      if (state.interruptRequested && !r.reason) r.reason = '已请求中断，等待宿主回执';
      this.persist(r, this.runtime.host + '-observed');
      if (state.deviation || stopReason) this.cascade(this.current(r.plan).doc, r.task);
      return stopReason;
    });
  }
  stopped(id) {
    if (this.closing) return true;
    const run = this.tx(() => this.run(id), false);
    if (!['claimed', 'sending', 'running'].includes(run.state)) return true;
    if (run.possiblySent && run.leaseUntil - this.now() < this.lease / 2) {
      return this.tx(() => {
        const r = this.run(id);
        if (!['sending', 'running'].includes(r.state)) return true;
        r.leaseUntil = this.now() + this.lease;
        this.persist(r, this.runtime.host + '-lease');
        return false;
      });
    }
    return false;
  }
  async execute(id, key) {
    let session;
    try {
      const first = this.tx(() => this.validateClaim(id, key));
      if (first.contract.extensions) await this.capabilities.refresh(first.contract.host);
      const { contract, facts, files, r, extensions } = first.contract.extensions
        ? this.tx(() => this.validateClaim(id, key))
        : first;
      let evidence;
      let terminal,
        reply,
        state,
        artifacts = [],
        fenced;
      if (contract.method === 'script') {
        reply = packageReport(files, r.inputs);
        fenced = this.fence(id, key, null, null);
        terminal = 'completed';
        state = null;
      } else {
        const order = workOrder(contract, facts, files, extensions);
        evidence = order.trace;
        const result = await this.runHost({
          order,
          contract,
          id,
          key,
          onSession: (v) => (session = v),
          beforeSend: (v, p) => {
            fenced = this.fence(id, key, v, p);
          },
        });
        ({ terminal, reply, state } = result);
        artifacts = [...order.artifacts.values()];
      }
      ensure(terminal && fenced, 'UNKNOWN', '没有完整终态回执');
      const receipt = {
        id,
        stamp: r.stamp,
        signature: fenced.signature,
        state,
        terminal,
        artifacts,
        ...(evidence ? { extensions: evidence } : {}),
        result: { type: 'accepted-facts', text: reply },
        at: this.now(),
      };
      this.host.put(receipt);
      const final = this.finish(id);
      if (
        session &&
        contract.context?.mode === 'keep' &&
        final.state === 'completed' &&
        final.check?.ok !== false &&
        this.park?.(session, final)
      )
        session = null;
    } catch (err) {
      this.tx(() => {
        const r = this.run(id);
        if (!r.possiblySent && r.state === 'claimed' && r.leaseKey === digest(key)) {
          r.state = 'failed';
          r.leaseKey = null;
          r.reason =
            '发送前已阻止。' +
            (err.code && err.code !== 'ERR_SQLITE_ERROR'
              ? err.message
              : '无法确认宿主状态或材料，请检查后重新确认');
          if (err.details?.dsh) r.dsh = err.details.dsh;
          if (err.details?.ack) r.rejectedThread = err.details.ack;
          this.persist(r, 'preflight-denied');
        } else if (r.possiblySent && !r.terminal && r.state !== 'abandoned') {
          r.state = r.state === 'stopping' ? 'stopping' : 'unknown';
          r.reason = '已跨过发送边界，可能消耗额度。仅可按原运行号查回执，禁止自动重发。';
          this.persist(r, 'uncertain');
        }
      });
    } finally {
      await session?.close();
    }
  }
  finish(id) {
    return this.tx(() => {
      const r = this.run(id);
      const receipt = this.host.lookup(id);
      if (!receipt) {
        if (
          !this.active.has(id) &&
          ['sending', 'running'].includes(r.state) &&
          r.leaseUntil <= this.now()
        ) {
          r.state = 'unknown';
          r.reason = '未找到可靠终态回执。未重发，请保留现场。';
          this.persist(r, 'uncertain');
        }
        return this.publicRun(r);
      }
      ensure(
        receipt.signature === r.signature &&
          receipt.stamp === r.stamp &&
          (r.worker === 'script' ||
            (r[this.runtime.host]?.threadId === receipt.state?.threadId &&
              receipt.state?.turnId &&
              (!r[this.runtime.host]?.turnId || r[this.runtime.host].turnId === receipt.state.turnId))),
        'UNBOUND',
        '原回执与任务不匹配',
      );
      const seal = digest(receipt);
      if (r.receiptHash) {
        ensure(r.receiptHash === seal, 'STORAGE', '回执不一致');
        return this.publicRun(r);
      }
      const abandoned = r.state === 'abandoned';
      let problem = r[this.runtime.host]?.deviation ?? receipt.state?.deviation;
      if (
        receipt.terminal === 'completed' &&
        (abandoned || r.state === 'stopping' || receipt.state?.interruptRequested)
      )
        problem ??= '停止请求之后收到成功，已隔离';
      r.receiptHash = seal;
      r.terminal = receipt.terminal;
      r[this.runtime.host] = receipt.state;
      r.lastEvidenceAt = receipt.at;
      if (receipt.terminal === 'completed') {
        try {
          r.resultHash = validateFacts(receipt.result);
          r.result = receipt.result;
          r.artifacts = receipt.artifacts;
          if (receipt.extensions) r.extensions = receipt.extensions;
          const c = this.item(this.doc(r.plan, r.revision), r.task).contract;
          if (c.checks || c.work?.targets.length) r.check = inspectDelivery(c, r.result, r.artifacts);
          if (c.extensions) r.extensionIssues = extensionIssues(c, r);
        } catch {
          problem ??= '没有可验收的文本，或结果超过 8 KiB';
        }
      }
      r.state = problem
        ? 'quarantined'
        : receipt.terminal === 'interrupted'
          ? 'cancelled'
          : receipt.terminal;
      r.reason =
        problem ??
        receipt.state?.budgetStop ??
        (r.state === 'cancelled'
          ? '宿主已确认中断'
          : r.state === 'failed'
            ? '宿主报告执行失败，消耗可能已发生'
            : null);
      this.persist(r, this.runtime.host + '-final');
      const { doc } = this.current(r.plan);
      if (
        !abandoned &&
        r.state !== 'completed' &&
        doc.rows.some((x) => x.stamp === r.stamp && this.last(doc, x)?.id === r.permit)
      )
        this.cascade(doc, r.task);
      return this.publicRun(r);
    });
  }
  reconcile(id, rev, runId) {
    this.tx(() => {
      this.current(id, rev);
      const r = this.run(runId);
      ensure(r.plan === id && r.possiblySent, 'UNBOUND', '没有可核对的派遣');
    }, false);
    return this.finish(runId);
  }
  abandon(id, rev, runId, ack) {
    ensure(!this.active.has(runId), 'WAITING', '工作进程仍在执行，请先请求停止');
    return super.abandon(id, rev, runId, ack);
  }
  view(id) {
    const v = super.view(id),
      sent = v.runs.filter((r) => r.possiblySent && r.worker === 'agent');
    const measured = sent.filter((r) => r[this.runtime.host]?.usage);
    v.totals = {
      ...v.totals,
      requests: sent.length ? null : 0,
      units: null,
      modelTurns: sent.length,
      missingUsage: sent.length - measured.length,
      totalTokens: measured.length
        ? measured.reduce((n, r) => n + r[this.runtime.host].usage.totalTokens, 0)
        : sent.length
          ? null
          : 0,
    };
    return v;
  }
}
