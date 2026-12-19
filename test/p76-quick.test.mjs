import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, session, authorize } from './review-helpers.mjs';
import { reviewOrder, setTaskRoute, recoveryHint } from '../panel/quick.mjs';

test('核对顺序只改变展示，保持原快照、许可顺序和等待范围', (t) => {
  const { e, id } = fixture(t);
  const v = e.view(id);
  const review = e.review(session, id, 1, ['T1', 'T2', 'T3']);
  const before = structuredClone(review.body);
  const screen = reviewOrder(review.body.rows, v.rows, review.body.budgetSummary);
  assert.ok(screen.find((x) => x.row.id === 'T3').flags.includes('交接内容'));
  assert.deepEqual(review.body, before);
  const receipt = e.confirm(session, review.key, review.seal, false);
  assert.deepEqual(
    receipt.permits.map((p) => p.task),
    before.rows.map((x) => x.id),
  );
  assert.equal(e.host.count(), 0);
});

test('仅等待、明确接收、旧交接、附加材料及预算和能力提示分开处理', (t) => {
  const { e, id } = fixture(t);
  const { rows, budgetSummary } = e.review(session, id, 1, ['T1']).body;
  const plain = rows[0];
  plain.contract.task.impact = 'low';
  plain.contract.deps = ['A'];
  plain.contract.receiveFrom = [];
  const priority = (r, summary = budgetSummary, info = {}) =>
    reviewOrder([r], [{ id: r.id, ...info }], summary)[0].flags;
  assert.deepEqual(priority(plain), []);
  const variant = (patch) => ({ ...plain, contract: { ...plain.contract, ...patch } });
  assert.deepEqual(priority(variant({ receiveFrom: undefined })), ['交接内容']);
  assert.deepEqual(priority(variant({ context: { mode: 'keep' } })), ['交接内容']);
  assert.deepEqual(priority(variant({ work: { files: [{ path: 'A' }] } })), ['材料与权限']);
  assert.deepEqual(priority({ ...plain, retry: true, change: {} }), ['分工有变', '再次派遣']);
  assert.deepEqual(priority({ ...plain, budgetWarnings: ['估算'] }), ['核对预算上沿']);
  assert.deepEqual(priority(plain, { ...budgetSummary, warnings: ['合计超出'] }), ['核对预算上沿']);
  assert.deepEqual(priority({ ...plain, budgetPauses: ['暂停'] }), ['启动将暂停']);
  assert.deepEqual(priority(plain, budgetSummary, { scopeIssue: '限制' }), ['核对能力与范围']);
  assert.deepEqual(priority(variant({ checks: [{}] })), ['交付规范']);
  assert.deepEqual(priority(variant({ blocked: ['不可用'] })), ['核对能力与范围']);
  assert.deepEqual(priority({ ...plain, warnings: ['核实'] }), ['核对提示']);
});

test('清除指定时仅清除本层的模型与档位，保留软偏好及另一宿主', () => {
  for (const host of ['codex', 'dsh']) {
    const other = host === 'codex' ? 'dsh' : 'codex';
    const task = {
      policy: {
        control: 'dispatch',
        routes: { [other]: { effort: 'high' }, [host]: { preferModel: 'fallback', preferEffort: 'low' } },
      },
    };
    const before = structuredClone(task);
    setTaskRoute(task, host, 'model', 'high');
    assert.equal(task.policy.routes[host].model, 'model');
    setTaskRoute(task, host, '', '');
    assert.deepEqual(task, before);
    const fresh = {};
    setTaskRoute(fresh, host, '', 'low');
    setTaskRoute(fresh, host, '', '');
    assert.deepEqual(fresh, {});
  }
});

for (const host of ['codex', 'dsh'])
  test(host + ' · 恢复后的实际路线仍受上层约束，旧许可失效，已领取时拒绝旧预览', (t) => {
    const { e } = fixture(t);
    const lock = { effort: 'high' };
    const policy = { routes: { [host]: lock } };
    const id = e.create({
      host,
      draft: { goal: '任务核对', policy, tasks: [{ id: 'X', title: '说明', kind: 'document', policy }] },
    });
    const [permit] = authorize(e, id, ['X']);
    const input = structuredClone(e.view(id).source);
    setTaskRoute(input.draft.tasks[0], host, '', '');
    const next = e.revise(id, 1, input);
    assert.equal(next.doc.rows[0].route.effort, 'high');
    assert.deepEqual(next.doc.source.draft.policy, policy);
    assert.equal(e.view(id).rows[0].state, 'approved');
    assert.equal(e.host.count(), 0);
    e.revise(id, 1, input, next.hash);
    assert.equal(e.view(id).rows[0].state, 'invalidated');
    assert.throws(() => e.start(id, 2, permit));
    const [fresh] = authorize(e, id, ['X']);
    const second = structuredClone(e.view(id).source);
    setTaskRoute(second.draft.tasks[0], host, '', 'high');
    const proposal = e.revise(id, 2, second);
    e.start(id, 2, fresh, 'afterClaim');
    assert.throws(() => e.revise(id, 2, second, proposal.hash), { code: 'PLAN_STALE' });
    assert.deepEqual(e.revise(id, 2, second).locked, ['X']);
    assert.equal(e.host.count(), 0);
  });

test('未决回执只引导按原号对账，已返回与尚未发送不显示误报', () => {
  for (const state of ['unknown', 'stopping', 'sending'])
    assert.match(recoveryHint({ state }), /按原运行号核对/);
  for (const state of ['claimed', 'completed', 'failed', 'accepted', 'abandoned'])
    assert.equal(recoveryHint({ state }), '');
  assert.equal(recoveryHint(null), '');
});
