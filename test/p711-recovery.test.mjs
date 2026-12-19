import test from 'node:test';
import assert from 'node:assert/strict';
import { offline, permit } from './p71-helpers.mjs';
import { workOrder } from '../review/work.mjs';
import { recoveryDecision } from '../panel/quick.mjs';
for (const host of ['codex', 'dsh'])
  for (const abandoned of [false, true]) {
    test(
      host + ' 格式 8 中断、换绑定、晚到回执' + (abandoned ? '放弃后隔离' : '原号核对') + '，无新派遣',
      (t) => {
        let other;
        t.after(() => other?.close());
        const e = offline(t, host);
        const id = e.create({
          host,
          draft: {
            goal: '晚到核验',
            tasks: [
              {
                id: 'X',
                title: '核对记录',
                delivery: { evidenceRecords: [{ id: 'V4', mode: 'provide' }] },
              },
            ],
          },
          ...(host === 'dsh' ? { requestLimit: 2 } : {}),
        });
        const p = permit(e, id);
        const claim = e.claim(id, 1, p);
        const { contract, facts, files } = e.validateClaim(claim.id, claim.key);
        const order = workOrder(contract, facts, files);
        assert.match(order.brief, /必须提供记录 V4/);
        const state = {
          threadId: claim.id,
          turnId: claim.id,
          ...(host === 'dsh' ? { allowed: 1, attempts: [{ sent: true, kind: 'first' }] } : {}),
        };
        const r = e.fence(claim.id, claim.key, state, { input: [{ text: order.text }] });
        if (host === 'dsh') {
          state.allowed = 2;
          state.attempts.push({ sent: true, kind: 'tool' });
          e.checkpoint(r.id, state, true, true);
        }
        other = new e.constructor(e.options, { ...e.profile, binding: 'other' });
        other.dispatch = () => assert.fail('禁止重发');
        // A DSH tool checkpoint renews the lease. Exercise both sides of that actual deadline.
        const persisted = e.run(r.id);
        other.now = e.now = () => persisted.leaseUntil - 1;
        assert.equal(other.reconcile(id, 1, r.id).state, persisted.state);
        other.now = e.now = () => persisted.leaseUntil;
        const unknown = other.reconcile(id, 1, r.id);
        assert.equal(unknown.state, 'unknown');
        const decision = recoveryDecision(unknown, contract);
        assert.match(decision.action, /原运行号/);
        assert.match(decision.meter, host === 'dsh' ? /已达上限 2 次/ : /待核对/);
        assert.throws(() => other.resume(id, 1, r.id));
        assert.throws(() => permit(other, id), { code: 'PLAN_STALE' });
        assert.throws(() => permit(e, id));
        if (abandoned) e.abandon(id, 1, r.id, true);
        e.host.put({
          id: r.id,
          signature: r.signature,
          stamp: r.stamp,
          terminal: 'completed',
          state,
          at: r.sentAt + 5,
          artifacts: [],
          result: { type: 'accepted-facts', text: '未附 V4' },
        });
        const late = other.reconcile(id, 1, r.id);
        assert.equal(late.state, abandoned ? 'quarantined' : 'completed');
        assert.equal(late.check.ok, false);
        assert.throws(() => other.accept(id, 1, r.id, late.resultHash), { code: 'PLAN_STALE' });
        assert.throws(() => e.accept(id, 1, r.id, late.resultHash), {
          code: abandoned ? 'NOT_READY' : 'DELIVERY',
        });
        assert.equal(other.reconcile(id, 1, r.id).state, late.state);
        assert.equal(e.view(id).runs.length, 1);
        assert.equal(e.view(id).approvals.length, 1);
      },
    );
  }
