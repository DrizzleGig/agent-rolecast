import { allowRepair } from './repair-cycles.mjs';
import { passIssue } from './proof.mjs';
import { extensionIssues } from './capabilities.mjs';
import { requireScope, sources, verifyTransfer } from './context.mjs';
import { inspectDelivery, requireDelivery } from './delivery.mjs';
import { refusal, reservationFor, checkReservation } from './budget.mjs';
import { randomUUID } from 'node:crypto';
import { shape, choose, integer, str } from '../dist/planner/schema.js';
import { Ledger, inFlight } from './ledger.mjs';
import { occupied, dispatchIssue } from './dispatch.mjs';
import { scenarios } from './mock.mjs';
import { digest, ensure, fail, token, validateFacts } from './contract.mjs';
import { compare, summarize } from '../dist/index.js';
import { snapshot, parsePlan } from '../dist/planner/index.js';

function checkRecordReview(row, rev, text, ack, run) {
  if (!row.contract.checks?.some((d) => d.recordReview)) return {};
  const hash = digest([
    row.contract.id,
    rev,
    row.id,
    row.stamp,
    run?.id ?? null,
    text,
    (run?.artifacts ?? []).map((a) => [a.path, a.sha256]),
  ]);
  ensure(ack === hash, 'RECORD_REVIEW', '请逐条复核本次原稿与证据，内容变化后需要重新确认');
  return { recordAck: hash };
}
export function proofBinding(row, rev, r) {
  return digest([
    r.plan,
    rev,
    row.id,
    row.stamp,
    r.id,
    r.resultHash,
    (r.artifacts ?? []).map((a) => [a.path, a.sha256]),
  ]);
}
function declaration(value, row, rev, r, pass) {
  const total = row.contract.checks.find((d) => d.testTotal)?.testTotal;
  const fields = total ? ['executed', 'failed', 'skipped'] : [];
  const p = shape(value, ['binding', 'status', 'scope', 'basis', 'inputs', ...fields], '实测声明');
  const counts = {};
  for (const key of fields)
    if (p[key] !== undefined) counts[key] = integer(p[key], '实测项数', 0, 1000000);
  const binding = proofBinding(row, rev, r);
  ensure(p.binding === binding, 'TEST_PROOF', '实测声明与当前修订或交付不符，请重新核实');
  const status = choose(p.status, ['notRun', 'unknown', 'failed', 'passed'], '执行结论');
  const inputs = choose(p.inputs, ['unchanged', 'changed', 'unknown'], '入参检查');
  const read = (raw, label, max) =>
    !pass && (raw === undefined || raw === '') ? '' : str(raw, label, max);
  const scope = read(p.scope, '实测范围', 256),
    basis = read(p.basis, '实测依据', 512);
  if (pass) {
    const issue = passIssue({ scope, basis, inputs, status, ...counts }, total);
    ensure(!issue, 'TEST_PROOF', issue);
  }
  return { binding, status, inputs, scope, basis, ...counts, source: 'manual' };
}
export class Engine extends Ledger {
  // Dispatch accepts only a permit handle. All route and instruction fields come from the approved version.
  approved(doc, permitId) {
    const grant = this.one('SELECT * FROM permits WHERE plan=? AND id=?', doc.id, permitId);
    ensure(grant, 'MISSING', '找不到当前项目和方案的许可');
    const row = this.item(doc, grant.task);
    const receipt = this.one(
      'SELECT a.rev,a.body AS receipt,t.body,t.seal FROM approvals a JOIN tickets t ON t.key=a.ticket WHERE a.id=? AND a.plan=?',
      grant.approval,
      doc.id,
    );
    ensure(receipt, 'MISSING', '许可缺少确认记录');
    const view = JSON.parse(receipt.body),
      approval = JSON.parse(receipt.receipt);
    const approved = view.rows.find((r) => r.id === row.id);
    ensure(
      view.scope === this.who.scope &&
        view.plan === doc.id &&
        digest(view) === receipt.seal &&
        approval.seal === receipt.seal &&
        approval.permits.some(
          (p) => p.id === grant.id && p.task === grant.task && p.stamp === grant.stamp,
        ) &&
        approval.expires === grant.expires &&
        (!approved?.contract.context || approval.ackContext === true) &&
        approved?.stamp === row.stamp &&
        grant.stamp === row.stamp &&
        digest(approved.contract) === digest(row.contract),
      'PLAN_STALE',
      '原许可与当前任务不符，已阻止启动',
    );
    return {
      grant,
      row,
      contract: approved.contract,
      estimate: approved.estimate,
      reservation: reservationFor(approved.estimate),
    };
  }
  checkHost(doc, contract) {
    requireScope(contract);
    const host = doc.source.host;
    ensure(
      contract.mode === 'mock-only' &&
        contract.host === host &&
        contract.capability === digest(snapshot(host, parsePlan(doc.source.draft).hostOptions[host])),
      'PLAN_STALE',
      '宿主能力发生变化，需重新审阅',
    );
    this.host.check(this.who.scope);
  }
  verifyResult(r, hash) {
    const result = this.host.lookup(r.id);
    ensure(
      result?.state === 'completed' &&
        result.signature === r.signature &&
        result.stamp === r.stamp &&
        result.id === r.id &&
        validateFacts(result.result) === hash &&
        hash === r.resultHash &&
        result.total === r.events.length &&
        digest(result.events) === digest(r.events),
      'INPUT_CHANGED',
      r.task + ' 的证据或摘要已改变，请先对账',
    );
  }
  inputs(doc, row) {
    const c = row.contract;
    requireScope(c);
    const allowed = new Set(sources(c));
    const refs = [];
    for (const ref of c.upstream) {
      const parent = this.item(doc, ref.id);
      const s = this.status(doc, parent);
      ensure(s.state === 'accepted' && ref.stamp === parent.stamp, 'WAITING', '等待 ' + ref.id + ' 验收');
      if (s.manual) {
        ensure(validateFacts(s.manual.result) === s.manual.hash, 'INPUT_CHANGED', '人工交付已被修改');
        if (allowed.has(parent.id))
          refs.push({
            from: parent.id,
            handoff: s.manual.id,
            hash: s.manual.hash,
            type: 'accepted-facts',
          });
      } else {
        const r = s.run;
        this.verifyResult(r, r.accepted);
        if (allowed.has(parent.id))
          refs.push({ from: parent.id, run: r.id, hash: r.accepted, type: 'accepted-facts' });
      }
    }
    verifyTransfer(c, refs);
    return refs;
  }
  acceptManual(id, rev, task, stamp, result, ack, recordAck) {
    return this.tx(() => this.acceptManualInTransaction(id, rev, task, stamp, result, ack, recordAck));
  }
  acceptManualInTransaction(id, rev, task, stamp, result, ack, recordAck) {
    ensure(this.db.isTransaction, 'STORAGE', '需要事务保护');
    const { doc } = this.editable(id, rev);
    const row = this.item(doc, task);
    ensure(
      row.contract.manual && stamp === row.stamp && ack === true,
      'SCOPE',
      '只可验收当前版本自行处理的工作项',
    );
    const hash = validateFacts(result);
    const check = requireDelivery(row.contract, result);
    const reviewed = checkRecordReview(row, rev, result.text, recordAck);
    const existing = this.status(doc, row).manual;
    if (existing) {
      ensure(existing.hash === hash, 'LOCKED', '已验收的交付不能直接覆盖');
      return existing;
    }
    const manual = {
      ...reviewed,
      id: randomUUID(),
      plan: id,
      task,
      stamp,
      revision: rev,
      hash,
      result,
      at: this.now(),
      ...(check ? { check } : {}),
      actor: this.who.principal,
      inputs: this.inputs(doc, row),
    };
    this.sql(
      'INSERT INTO handoffs VALUES(?,?,?,?,1,?,?)',
      manual.id,
      id,
      task,
      stamp,
      JSON.stringify(manual),
      digest(manual),
    );
    this.audit(id, 'manual-accepted', { id: manual.id, task, hash });
    return manual;
  }
  claim(id, rev, permitId, scenario = 'normal', gate) {
    ensure(scenarios.includes(scenario), 'INPUT', '不支持的模拟情形');
    return this.tx(() => {
      const { doc } = this.editable(id, rev);
      const { grant, row, contract, estimate, reservation } = this.approved(doc, permitId);
      const prior = this.one('SELECT id FROM attempts WHERE permit=?', grant.id);
      if (prior) return { id: prior.id, fresh: false };
      allowRepair(this, doc);
      ensure(
        grant.state === 'approved' && grant.expires > this.now(),
        'NO_PERMISSION',
        '许可已过期、撤回或被替换',
      );
      this.checkHost(doc, contract);
      const inputs = this.inputs(doc, row);
      if (contract.context?.reuse && this.runtime)
        ensure(
          this.retainedUntil?.(contract.context.reuse.source),
          'CONTEXT',
          '没有可用的原线程。请改选独立交接并重新确认',
        );
      checkReservation(this, doc, row, estimate, reservation);
      const over = refusal(this, doc, contract, reservation);
      ensure(!over, 'BUDGET', over);
      const busy = dispatchIssue(contract, occupied(this));
      if (busy) fail(busy.code, busy.message);
      const consumed = this.sql(
        "UPDATE permits SET state='used' WHERE id=? AND state='approved' AND expires>?",
        grant.id,
        this.now(),
      );
      ensure(consumed.changes === 1, 'NO_PERMISSION', '启动许可不可用');
      const key = token();
      const run = {
        ...(this.runtime ? { mode: contract.mode, worker: contract.method } : {}),
        id: randomUUID(),
        plan: id,
        task: row.id,
        revision: doc.revision,
        stamp: row.stamp,
        permit: grant.id,
        approval: grant.approval,
        state: 'claimed',
        created: this.now(),
        leaseUntil: this.now() + this.lease,
        leaseKey: digest(key),
        inputs,
        ...(reservation ? { reservation } : {}),
        scenario,
        events: [],
        possiblySent: false,
        terminal: null,
        signature: null,
        accepted: null,
        resultHash: null,
        reason: null,
      };
      gate?.(doc, row, run);
      this.persist(run, 'claimed');
      return { id: run.id, fresh: true, key };
    });
  }
  reserveSend(id, key) {
    return this.tx(() => {
      const run = this.run(id);
      ensure(
        run.state === 'claimed' && run.leaseKey === digest(key) && run.leaseUntil > this.now(),
        'LEASE',
        '领取已失效或已发送',
      );
      const { doc } = this.current(run.plan);
      allowRepair(this, doc, run.id);
      const { grant, row, contract, estimate } = this.approved(doc, run.permit);
      this.checkHost(doc, contract);
      ensure(
        grant.state === 'used' && grant.expires > this.now() && row.stamp === run.stamp,
        'NO_PERMISSION',
        '派遣前许可校验失败',
      );
      const inputs = this.inputs(doc, row);
      ensure(digest(inputs) === digest(run.inputs), 'INPUT_CHANGED', '交接材料已被替换');
      const expected = {
        mode: contract.mode,
        id: run.id,
        stamp: run.stamp,
        task: run.task,
        route: contract.route,
        method: contract.method,
        speed: contract.speed,
        inputs,
        briefHash: contract.persona.instructionsDigest,
      };
      checkReservation(this, doc, row, estimate, run.reservation);
      const over = refusal(this, doc, contract, run.reservation, { id: run.id });
      if (over) {
        run.state = 'failed';
        run.reason = over;
        run.leaseKey = null;
        this.persist(run, 'budget-stop');
        return { denied: this.publicRun(run) };
      }
      const envelope = this.host.prepare(structuredClone(expected), run.scenario);
      // Compare the actual adapter payload to the immutable approval before committing the send boundary.
      if (!envelope || digest(envelope) !== digest(expected)) {
        run.state = 'failed';
        run.leaseKey = null;
        run.preflight = { offered: envelope?.route ?? null, expected: contract.route };
        run.reason =
          (envelope ? '入口改写了已确认的派遣参数' : '已确认的模型暂不可用') +
          '，发送前已阻止。可以等待、改选或重新确认。';
        this.persist(run, 'preflight-denied');
        return { denied: this.publicRun(run) };
      }
      ensure(
        contract.limits.delegationsPerTask === 1 &&
          !contract.limits.allowSubdelegation &&
          !contract.limits.autoFallback &&
          !contract.limits.externalActions &&
          contract.speed === 'standard' &&
          !contract.blocked.length &&
          (contract.method === 'script' || compare(row.route, envelope.route).decision === 'allow'),
        'SCOPE',
        '派遣参数超出批准范围',
      );
      // This mark must commit BEFORE the host call. After this boundary recovery is lookup-only.
      run.signature = digest(envelope);
      run.state = 'sending';
      run.possiblySent = true;
      run.sentAt = this.now();
      run.leaseUntil = this.now() + this.lease;
      run.leaseKey = null;
      this.persist(run, 'send-boundary');
      return { envelope, scenario: run.scenario };
    });
  }
  deliver(id, key, resumed = false) {
    const { envelope, scenario, denied } = this.reserveSend(id, key);
    if (denied) return denied;
    if (!resumed && scenario === 'beforeSend') return this.publicRun(this.run(id));
    const receipt = this.host.send(envelope, scenario);
    if (scenario === 'lostReceipt') return this.publicRun(this.run(id));
    return this.ingest(id, receipt);
  }
  start(id, rev, permit, scenario = 'normal', gate) {
    const claim = this.claim(id, rev, permit, scenario, gate);
    if (!claim.fresh || scenario === 'afterClaim') return this.publicRun(this.run(claim.id));
    return this.deliver(claim.id, claim.key);
  }
  // Only a proven pre-send claim can change workers. Never claim a second permit during recovery.
  resume(id, rev, runId) {
    const key = this.recoverLease(id, rev, runId);
    return this.deliver(runId, key, true);
  }
  recoverLease(id, rev, runId) {
    return this.tx(() => {
      const { doc } = this.editable(id, rev);
      const r = this.run(runId);
      ensure(
        r.plan === id && r.state === 'claimed' && !r.possiblySent && r.leaseUntil <= this.now(),
        'LEASE',
        '仍有工作进程持有领取，或已经跨过发送边界',
      );
      const { grant } = this.approved(doc, r.permit);
      ensure(
        grant.state === 'used' && grant.expires > this.now(),
        'EXPIRED',
        '原许可过期，请撤回后重新确认',
      );
      const key = token();
      r.leaseKey = digest(key);
      r.leaseUntil = this.now() + this.lease;
      this.persist(r, 'lease-recovered');
      return key;
    });
  }
  cascade(doc, root) {
    const affected = new Set([root]);
    const invalidated = [];
    for (const row of doc.rows) {
      if (!row.contract.deps.some((dep) => affected.has(dep))) continue;
      affected.add(row.id);
      const s = this.status(doc, row);
      if (s.manual) {
        this.sql('UPDATE handoffs SET active=0 WHERE id=?', s.manual.id);
        this.audit(doc.id, 'upstream-invalidated', { id: s.manual.id, task: row.id });
      }
      if (s.state === 'approved') {
        this.sql("UPDATE permits SET state='invalidated' WHERE id=?", s.permit.id);
        invalidated.push(row.id);
      }
      if (!s.run) continue;
      const child = s.run;
      if (!['cancelled', 'failed', 'quarantined', 'abandoned'].includes(child.state)) {
        child.state =
          child.state === 'claimed'
            ? 'cancelled'
            : inFlight.includes(child.state)
              ? 'stopping'
              : 'quarantined';
        child.reason = '上游许可或已验收结果失效';
        child.accepted = null;
        this.persist(child, 'upstream-invalidated');
      }
    }
    return invalidated;
  }
  ingest(runId, receipt) {
    return this.tx(() => {
      const r = this.run(runId);
      ensure(r.possiblySent, 'NO_SEND', '任务没有发送记录');
      if (!receipt) {
        if (r.state === 'sending') {
          r.state = 'unknown';
          r.reason = '接收端暂无回执，可能已产生消耗';
          this.persist(r, 'uncertain');
        }
        return this.publicRun(r);
      }
      ensure(
        receipt.id === r.id && receipt.stamp === r.stamp && receipt.signature === r.signature,
        'UNBOUND',
        '回执无法与原运行关联',
      );
      ensure(['completed', 'stopped', 'running'].includes(receipt.state), 'UNBOUND', '未知回执状态');
      const original = this.item(this.doc(r.plan, r.revision), r.task);
      const before = digest(r);
      let bad = null;
      for (const e of receipt.events) {
        ensure(
          e.host === 'mock' &&
            e.session === r.id &&
            typeof e.sourceId === 'string' &&
            e.sourceId &&
            Number.isSafeInteger(e.units) &&
            e.units >= 0 &&
            Number.isSafeInteger(e.sequence) &&
            e.sequence > 0,
          'UNBOUND',
          '事件缺少有效关联信息',
        );
        const key = digest([e.host, e.session, e.sourceId]);
        const prior = this.one('SELECT * FROM observations WHERE key=?', key);
        if (prior) {
          if (digest(JSON.parse(prior.body)) !== digest(e)) bad = '同一请求出现矛盾回执';
          continue;
        }
        if (r.events.some((a) => a.sequence === e.sequence)) {
          bad = '请求序号重复，需核对';
          continue;
        }
        const event = {
          host: e.host,
          session: e.session,
          sourceId: e.sourceId,
          sequence: e.sequence,
          kind: e.kind,
          provider: e.provider ?? null,
          model: e.model ?? null,
          effort: e.effort ?? null,
          speed: e.speed ?? null,
          units: e.units,
        };
        this.sql('INSERT INTO observations VALUES(?,?,?)', key, r.id, JSON.stringify(event));
        r.events.push(event);
      }
      r.events.sort((a, b) => a.sequence - b.sequence);
      if (receipt.state !== 'running' && receipt.total !== r.events.length)
        bad = '回执总数与可见请求不符';
      if (original.route) {
        const complete = r.events.every((e, i) => e.sequence === i + 1);
        r.evidence = summarize(
          original.route,
          r.events,
          complete && receipt.state !== 'running' && receipt.total === r.events.length
            ? r.events.length
            : null,
        );
        if (
          r.events.some(
            (e) => compare(original.route, e).decision !== 'allow' || e.speed !== original.contract.speed,
          ) ||
          !complete
        )
          bad = '模型、档位或速度不一致，或证据不完整';
        if (receipt.state === 'completed' && !r.events.length) bad = '没有可核对的执行证据';
      } else if (r.events.length) bad = '清单任务产生了意外模型请求';
      const previousTerminal = r.terminal;
      if (receipt.state !== 'running') {
        if (previousTerminal && previousTerminal !== receipt.state) bad = '终态相互矛盾';
        r.terminal = receipt.state;
        if (receipt.state === 'completed') {
          try {
            const hash = validateFacts(receipt.result);
            if (r.resultHash && r.resultHash !== hash) bad = '交付物已被替换';
            else {
              r.resultHash = hash;
              r.result = receipt.result;
              if (original.contract.checks) r.check = inspectDelivery(original.contract, r.result);
            }
          } catch {
            bad = '交付物不符合批准的范围';
          }
        }
      }
      if (!['abandoned', 'quarantined'].includes(r.state)) {
        if (bad || (r.state === 'stopping' && r.terminal === 'completed')) {
          r.reason = bad ?? '撤回后的迟到结果，保留已观察用量';
          r.state = r.terminal ? 'quarantined' : 'stopping';
          r.accepted = null;
        } else if (receipt.state === 'stopped') {
          r.state = 'cancelled';
          r.reason = '模拟接收端已确认停止';
        } else if (!previousTerminal && r.state !== 'stopping') {
          r.state = receipt.state === 'completed' ? 'completed' : 'running';
          r.reason = null;
        }
      }
      if (digest(r) !== before) {
        r.lastEvidenceAt = this.now();
        this.persist(r, 'observed');
        const { doc } = this.current(r.plan);
        if (
          ['quarantined', 'stopping'].includes(r.state) &&
          doc.rows.some((x) => x.stamp === r.stamp && this.last(doc, x)?.id === r.permit)
        )
          this.cascade(doc, r.task);
      }
      return this.publicRun(r);
    });
  }
  reconcile(id, rev, runId) {
    const r = this.tx(() => {
      this.current(id, rev);
      const run = this.run(runId);
      ensure(run.plan === id && run.possiblySent, 'UNBOUND', '不属于该方案或尚未发出');
      return run;
    }, false);
    return this.ingest(runId, this.host.reconcile(runId, r.state === 'stopping'));
  }
  recordTest(id, rev, runId, resultHash, proof) {
    return this.tx(() => {
      const { doc } = this.editable(id, rev);
      const r = this.run(runId);
      const row = this.item(doc, r.task);
      ensure(
        r.plan === id && r.stamp === row.stamp && r.state === 'completed' && resultHash === r.resultHash,
        'NOT_READY',
        '只能记录当前待验收稿件的实测',
      );
      ensure(
        row.contract.checks?.some((rule) => rule.requirePass),
        'TEST_PROOF',
        '此任务未要求独立实测通过',
      );
      this.verifyResult(r, resultHash);
      const note = declaration(proof, row, rev, r, false);
      ensure(
        note.status !== 'passed' && note.basis,
        'TEST_PROOF',
        '请如实选择未执行、无法判定或失败，并记录依据。通过时请直接验收。',
      );
      const history = (r.testHistory ??= []);
      const key = digest(note);
      if (history.at(-1)?.key === key) return history.length;
      ensure(history.length < 100, 'TEST_PROOF', '本次运行已记录 100 轮，须先处理已有结果');
      history.push({ ...note, key, at: this.now(), actor: this.who.principal });
      this.persist(r, 'test-recorded');
      return history.length;
    });
  }
  accept(id, rev, runId, resultHash, feedback, recordAck, gate) {
    return this.tx(() => {
      const { doc } = this.editable(id, rev);
      const r = this.run(runId);
      ensure(
        r.plan === id &&
          r.stamp === this.item(doc, r.task).stamp &&
          r.state === 'completed' &&
          r.resultHash === resultHash,
        'NOT_READY',
        '只能验收当前版本的完整结果',
      );
      this.verifyResult(r, resultHash);
      const row = this.item(doc, r.task);
      const strict = row.contract.checks?.some((d) => d.requirePass);
      if (feedback !== undefined) {
        const f = shape(
          feedback,
          ['reason', 'minutes', 'severe', 'testRecord', 'finding', 'proof'],
          '验收记录',
        );
        choose(
          f.reason,
          ['pass', 'reasoning', 'implementation', 'format', 'coverage', 'materials', 'tool', 'other'],
          '验收结论',
        );
        if (f.minutes !== undefined) integer(f.minutes, '人工修改分钟', 0, 1000000);
        ensure(typeof f.severe === 'boolean', 'INPUT', '请标记是否有严重错误');
        ensure(!f.severe || f.reason !== 'pass', 'INPUT', '严重错误不能直接验收，请先退回');
        const { testRecord, finding, proof, ...summary } = f;
        if (proof !== undefined) {
          ensure(strict && testRecord === undefined, 'INPUT', '仅加强实测使用结构化声明');
          r.testRecord = {
            ...declaration(proof, row, rev, r, f.reason === 'pass'),
            hash: digest([r.result, r.artifacts ?? []]),
            actor: this.who.principal,
            at: this.now(),
          };
        }
        if (finding !== undefined) {
          ensure(f.reason !== 'pass', 'INPUT', '仅退回时可以附失败证据');
          r.failureNote = str(finding, '退回证据', 512);
        }
        r.feedback = summary;
        if (testRecord !== undefined) {
          ensure(f.reason === 'pass', 'INPUT', '退回时不能填写通过证明');
          r.testRecord = {
            note: str(testRecord, '独立测试记录', 512),
            hash: digest([r.result, r.artifacts ?? []]),
            actor: this.who.principal,
            at: this.now(),
          };
        }
        if (f.reason !== 'pass') {
          r.state = 'failed';
          r.reason =
            '人工退回，未自动重发。' +
            {
              reasoning: '判断未达标，可比较其他组合后重审。',
              implementation: '实现未达标，请核对反例与测试记录。',
              coverage: '补齐覆盖后再核验。',
              format: '先按规范本地修订。',
              materials: '先补充资料。',
              tool: '先检查工具或权限。',
              other: '请核实原因。',
            }[f.reason];
          r.returnedAt = this.now();
          this.persist(r, 'returned');
          const invalidated = this.cascade(doc, r.task);
          return { ...this.publicRun(r), invalidated };
        }
      }
      requireDelivery(this.item(doc, r.task).contract, r.result, r.artifacts);
      const issues = extensionIssues(row.contract, r);
      ensure(!issues.length, 'EXTENSION_PROOF', issues.join('。'));
      if (strict)
        ensure(
          r.testRecord?.binding === proofBinding(row, rev, r) &&
            r.testRecord?.status === 'passed' &&
            r.testRecord?.inputs === 'unchanged',
          'TEST_PROOF',
          '请独立实测并记录结论、入参检查、范围与依据',
        );
      if (row.contract.checks?.some((x) => x.testProof))
        ensure(
          r.testRecord?.hash === digest([r.result, r.artifacts ?? []]),
          'TEST_PROOF',
          '请附独立实测的范围、结果及入参不变性检查记录。格式通过不代表代码正确',
        );
      Object.assign(r, checkRecordReview(this.item(doc, r.task), rev, r.result.text, recordAck, r));
      gate?.(doc, row, r);
      r.acceptedAt = this.now();
      r.accepted = resultHash;
      r.state = 'accepted';
      this.persist(r, 'accepted');
      return this.publicRun(r);
    });
  }
  revoke(id, rev, permitId) {
    return this.tx(() => {
      const { doc } = this.current(id, rev);
      const { grant, row } = this.approved(doc, permitId);
      const s = this.status(doc, row);
      ensure(s.permit?.id === grant.id, 'PLAN_STALE', '许可已变更');
      if (!s.run && ['approved', 'expired'].includes(s.state)) {
        this.sql("UPDATE permits SET state='revoked' WHERE id=?", grant.id);
        this.audit(id, 'revoked', { task: row.id, permit: grant.id });
      } else if (s.run && inFlight.includes(s.state)) {
        s.run.state = s.run.possiblySent ? 'stopping' : 'cancelled';
        s.run.reason = s.run.possiblySent ? '已请求停止，尚未确认，可能已产生消耗' : '发送前已取消';
        this.persist(s.run, 'stop-requested');
      } else fail('NOT_ACTIVE', '该项已经结束或没有可撤回的许可');
      this.cascade(doc, row.id);
      return true;
    });
  }
  abandon(id, rev, runId, ack) {
    return this.tx(() => {
      const { doc } = this.editable(id, rev);
      const r = this.run(runId);
      ensure(
        ack === true &&
          r.plan === id &&
          ['unknown', 'stopping'].includes(r.state) &&
          r.leaseUntil <= this.now() &&
          !this.host.lookup(runId),
        'UNSAFE_RETRY',
        '需要等待在途租约结束并核对接收端。存在回执时应先对账',
      );
      r.state = 'abandoned';
      r.reason = '人工放弃追踪，原发起情况仍未知，可能存在费用';
      this.persist(r, 'abandoned');
      this.cascade(doc, r.task);
      return true;
    });
  }
}
