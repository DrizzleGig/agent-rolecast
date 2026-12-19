import test from 'node:test';
import assert from 'node:assert/strict';
import { scopeOptions } from '../studio/scopes.mjs';
import { plan } from '../dist/planner/index.js';
import { compactCandidate, compactTicket, reviewOrder } from '../panel/quick.mjs';
import { fixture, session } from './review-helpers.mjs';
const draft = (extra = {}) => ({
  goal: '核对证据',
  tasks: [{ id: 'A', title: '评估迁移兼容证据', ...extra }],
});
const standalone = (host) => ({ host, draft: draft({ kind: 'document', title: '写一句访客提示' }) });
for (const host of ['codex', 'dsh']) {
  test('P7.8 ' + host + ' 只对适用目标预览，实际迁移与受保护范围均不缩小', () => {
    for (const [key, value] of Object.entries({
      judgment: 'open',
      impact: 'high',
      missing: ['原件'],
      conflicts: ['版本冲突'],
    })) {
      const data = draft({ [key]: value }),
        before = structuredClone(data);
      const result = scopeOptions(data, 'A', host);
      assert.ok(!result.options.find((x) => x.key === 'facts'));
      assert.match(result.note, /事实整理/);
      assert.deepEqual(data, before);
    }
    for (const title of ['写一句提示', '执行数据迁移']) {
      assert.deepEqual(scopeOptions(draft({ title }), 'A', host).options, []);
    }
    const data = draft({ policy: { routes: { [host]: { effort: 'high' } } } });
    const opts = scopeOptions(data, 'A', host).options;
    assert.deepEqual(
      opts.map((x) => x.key),
      ['', 'facts', 'risk'],
    );
    for (const opt of opts) {
      assert.deepEqual(
        opt.route,
        plan(draft({ ...data.tasks[0], ...(opt.key ? { reviewScope: opt.key } : {}) }), host).rows[0]
          .route,
      );
      assert.equal(opt.route.effort, 'high');
    }
  });
  test(
    'P7.8 ' + host + ' 紧凑显示必须是单项首次核对，预留、绑定、工具、风险或许可状态变化均回到完整核对',
    (t) => {
      const { e } = fixture(t);
      const id = e.create(standalone(host)),
        view = e.view(id);
      const q = e.review(session, id, 1, ['A']);
      const allowed = (v, b) =>
        compactTicket(v, b, reviewOrder(b.rows, v.rows, b.budgetSummary, v.approvals));
      assert.equal(compactCandidate(view), true);
      assert.equal(allowed(view, q.body), true);
      for (const change of [
        (v) => v.rows.push(v.rows[0]),
        (v) => v.revision++,
        (v) => (v.rows[0].contract.task.impact = 'high'),
        (v) => (v.rows[0].contract.task.external = true),
        (v) => (v.rows[0].contract.acceptance = '须附编号 001、002'),
        (v) => (v.rows[0].contract.title = '兼容裁定'),
        (v) => (v.rows[0].contract.task.judgment = 'open'),
        (v) => (v.rows[0].contract.receiveFrom = ['B']),
        (v) => (v.rows[0].contract.context = { mode: 'keep' }),
        (v) => v.rows[0].contract.reads.push('x'),
        (v) => (v.rows[0].contract.work = { files: [], targets: [], tools: ['stage_file'] }),
        (v) => v.rows[0].contract.tools.push('test'),
        (v) => (v.rows[0].contract.control = null),
        (v) => (v.rows[0].state = 'unknown'),
        (v) => (v.rows[0].state = 'expired'),
        (v) => v.rows[0].attempts++,
        (v) => (v.bindingStatus = { changed: true }),
        (v) => v.budgetSummary.warnings.push('核对'),
      ]) {
        const v = structuredClone(view);
        change(v);
        assert.equal(compactCandidate(v), false, String(change));
      }
      for (const change of [
        (b) => (b.host.binding = 'changed'),
        (b) => b.rows[0].estimate.high++,
        (b) => (b.rows[0].estimate.highCost = 12),
        (b) => (b.rows[0].retry = true),
        (b) => b.budgetSummary.stops.push('暂停'),
        (b) => b.tick++,
        (b) => (b.rows[0].stamp = 'new'),
      ]) {
        const b = structuredClone(q.body);
        change(b);
        assert.equal(allowed(view, b), false);
      }
      const x = structuredClone(q.body.rows[0]);
      x.estimate.high++;
      const [priority] = reviewOrder([x], view.rows, q.body.budgetSummary, [{ snapshot: q.body }]);
      assert.ok(priority.flags.includes('预留上沿变化'));
      assert.equal(priority.previous.high, x.estimate.high - 1);
      assert.equal(e.host.count(), 0);
    },
  );
}
test('P7.8 单项快速核对使用同一过期时间，过期票据不能确认或启动', (t) => {
  let now = 100;
  const { e } = fixture(t, { now: () => now }),
    id = e.create(standalone('codex'));
  const q = e.review(session, id, 1, ['A']);
  now = q.body.expires + 1;
  assert.throws(() => e.confirm(session, q.key, q.seal));
  assert.equal(e.view(id).rows[0].state, 'pending');
  assert.equal(e.host.count(), 0);
});
