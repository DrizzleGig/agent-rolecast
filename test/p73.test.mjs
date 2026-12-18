import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { offline, manual, permit, seed } from './p71-helpers.mjs';
import { session, fixture, authorize } from './review-helpers.mjs';
import { workOrder } from '../review/work.mjs';
import { requireDelivery } from '../review/delivery.mjs';
import { inbox } from '../review/inbox.mjs';
import { workOrder as legacyWork } from '../codex/work.mjs';
import { inbox as legacyInbox } from '../codex/inbox.mjs';
import { plan, workNeeds } from '../dist/planner/index.js';
function reopen(t, host) {
  let second;
  t.after(() => second?.close());
  const first = offline(t, host);
  second = new first.constructor(first.options, { ...first.profile, binding: 'different-binding' });
  second.dispatch = second.runHost = () => assert.fail('禁止派遣');

  return { first, second };
}
const draft = (host, tasks, extra = {}) => ({ host, draft: { goal: '只核对待办', tasks }, ...extra });
const item = { id: 'X', title: '执行回归测试', kind: 'build', tools: ['test'] };
for (const host of ['codex', 'dsh']) {
  test('P7.3 ' + host + ' 旧 test 提示澄清，明确实测阻断，草稿和独立验证不开放工具', (t) => {
    const e = offline(t, host);
    const create = (x) => e.create(draft(host, [{ ...item, ...x }]));
    const ambiguous = create({ title: '编写测试用例' });
    const legacy = e.view(ambiguous).rows[0];
    assert.ok(legacy.workSummary.clarify);
    assert.ok(legacy.warnings.some((x) => x.includes('澄清')));
    assert.deepEqual(legacy.contract.work.tools, []);
    const id = create({});
    assert.match(e.view(id).rows[0].contract.blocked.join(''), /执行回归/);
    assert.throws(() => permit(e, id));
    assert.throws(() => permit(e, create({ title: '回归', verification: 'execute' })));
    assert.equal(e.view(id).runs.length, 0);
    for (const verification of ['draft', 'independent']) {
      const input = e.view(id).source;
      input.draft.tasks[0].verification = verification;
      const p = e.revise(id, 1, input),
        c = p.doc.rows[0].contract;
      assert.equal(c.format, 6);
      assert.deepEqual(c.blocked, []);
      assert.equal(!!c.checks?.some((x) => x.testProof), verification === 'independent');
      const order = workOrder(c, [], []);
      assert.deepEqual(order.tools, []);
      assert.match(order.text, /测试草稿/);
      assert.throws(() => workOrder(c, [{ from: 'P', text: '不可交接' }], []));
      assert.throws(() => order.onTool({ tool: 'shell', arguments: { command: 'fake' } }), {
        code: 'SCOPE',
      });
    }
    const files = create({ verification: 'draft', writes: ['tests/example.ts'] });
    assert.deepEqual(e.view(files).rows[0].workSummary.tools, ['stage_file']);
    assert.equal(e.view(files).rows[0].workSummary.proof, false);
    const c = e.view(files).rows[0].contract;
    assert.throws(() => requireDelivery(c, { text: '已提交文件' }, []), { code: 'DELIVERY' });
    assert.equal(
      requireDelivery(c, { text: '草稿' }, [{ path: 'tests/example.ts', content: '真实文件内容' }]).ok,
      true,
    );
    assert.equal(
      e.view(create({ verification: 'draft', delivery: { testProof: true } })).rows[0].workSummary.proof,
      true,
    );
  });
  test('P7.3 ' + host + ' 绑定变化只重建选中定义，原支出和旧回执不迁入，空上游重新验收', (t) => {
    const { first: a, second: b } = reopen(t, host);
    const input = draft(
      host,
      [
        { id: 'X', title: '文档', kind: 'document' },
        { id: 'P', title: '人工核对', method: 'manual' },
        { id: 'D', title: '编写说明', dependsOn: ['P', 'X'], receiveFrom: ['P'] },
        { id: 'U', title: '其他工作' },
      ],
      {
        budget: {
          action: 'pause',
          unit: 'credits',
          startLimit: 5,
          overhead: { main: { tokens: 13, cost: 1 } },
          rates: { [a.profile.models[0].model]: { input: 1, output: 2 } },
          tasks: { D: { estimate: { input: 500, output: 100 } } },
        },
      },
    );
    const id = a.create(input);
    manual(a, id, 'P', 'PRIVATE_OLD_RESULT\nPRIVATE_NOT_SELECTED');
    seed(a, id);
    const source = a.view(id).source;
    source.context = { D: { mode: 'excerpt', excerpts: [{ from: 'P', lines: [1] }] } };
    const v = a.revise(id, 1, source);
    a.revise(id, 1, source, v.hash);
    const approved = permit(a, id, 'D'),
      ticket = a.review(session, id, 2, ['U']);
    const initial = a.view(id);
    assert.equal(b.create(input), id);
    const old = b.view(id);
    assert.ok(old.bindingStatus.changed);
    assert.deepEqual(old.bindingStatus.pending, ['D', 'U']);
    for (const fn of [
      () => b.claim(id, 2, approved),
      () => b.review(session, id, 2, ['U']),
      () => b.confirm(session, ticket.key, ticket.seal, false, true),
      () => b.revise(id, 2, input),
      () => b.comparison(id, 2, {}),
      () => manual(b, id, 'P', 'overwrite'),
    ])
      assert.throws(fn, { code: 'PLAN_STALE' });
    for (const ids of [[], ['X'], ['D', 'D'], ['P'], ['bad']])
      assert.throws(() => b.recoverDraft(id, 2, ids), { code: 'SELECTION' });
    const preview = b.recoverDraft(id, 2, ['D']);
    assert.deepEqual(preview.revoked, ['D']);
    assert.deepEqual(preview.upstream, ['P', 'X']);
    assert.doesNotMatch(JSON.stringify(preview), /PRIVATE_|PRIVATE_NOT_SELECTED/);
    assert.equal(preview.prior.totals.tokens, 110);
    assert.equal(preview.summary.used.starts, 0);
    assert.equal(preview.summary.used.tokens, 0);
    assert.equal(b.list().length, 1);
    assert.throws(() => b.recoverDraft(id, 2, ['U'], preview.hash), { code: 'PLAN_STALE' });
    const target = b.recoverDraft(id, 2, ['D'], preview.hash);
    assert.notEqual(target, id);
    const next = b.view(target);
    assert.deepEqual(
      next.rows.map((x) => x.id),
      ['P', 'X', 'D'],
    );
    assert.equal(next.bindingStatus.changed, false);
    assert.equal(next.host.binding, b.profile.binding);
    assert.equal(next.source.context, undefined);
    assert.equal(next.source.budget.rates, undefined);
    assert.equal(next.source.budget.overhead, undefined);
    assert.equal(next.source.budget.tasks.D.estimate, undefined);
    assert.equal(next.source.budget.action, 'pause');
    assert.equal(next.approvals.length + next.runs.length + next.usage.length, 0);
    assert.deepEqual(next.rows[2].waiting, ['P', 'X']);
    assert.deepEqual(next.rows[2].contract.receiveFrom, ['P']);
    assert.ok(next.rows.every((x) => x.state === 'pending'));
    assert.doesNotMatch(JSON.stringify(next), /PRIVATE_|PRIVATE_NOT_SELECTED/);
    assert.equal(b.create(next.source), target);
    assert.throws(() => b.recoverDraft(id, 2, ['D']), { code: 'ALREADY_ACTIVE' });
    assert.throws(() => b.recoverDraft(id, 2, ['U', 'D']), { code: 'ALREADY_ACTIVE' });
    assert.deepEqual(b.view(id).bindingStatus.pending, ['U']);
    assert.equal(b.view(id).bindingStatus.transfers[0].target, target);
    assert.equal(b.list().length, 2);
    assert.deepEqual(b.view(id).usage, initial.usage);
    assert.deepEqual(b.view(id).approvals, initial.approvals);
    assert.deepEqual(b.view(id).rows[1].manual, initial.rows[1].manual);
    assert.throws(() => a.claim(id, 2, approved), { code: 'NO_PERMISSION' });
    const fresh = permit(b, target, 'D');
    assert.throws(() => b.claim(target, 1, fresh), { code: 'WAITING' });
    manual(b, target, 'P', 'NEW_ONLY');
    manual(b, target, 'X', 'WAIT_ONLY');
    const claim = b.claim(target, 1, fresh),
      order = b.validateClaim(claim.id, claim.key);
    assert.equal(order.facts.length, 1);
    assert.equal(order.facts[0].text, 'NEW_ONLY');
    assert.equal(b.view(target).runs[0].possiblySent, false);
  });
  test('P7.3 ' + host + ' 原号在途、未知、放弃追踪仍未结算都不能复制，查回终态后恢复', (t) => {
    const { first: a, second: b } = reopen(t, host);
    const id = a.create(
      draft(host, [
        { id: 'X', title: '文档' },
        { id: 'Y', title: '另一项' },
      ]),
    );
    const block = () => {
      assert.deepEqual(b.view(id).bindingStatus.pending, []);
      assert.throws(() => b.recoverDraft(id, 1, ['Y']), { code: 'WAITING' });
    };
    const claim = a.claim(id, 1, permit(a, id));
    block();
    const state = {
      threadId: claim.id,
      turnId: claim.id,
      ...(host === 'dsh' ? { attempts: [{ sent: true, kind: 'first' }], allowed: 1 } : {}),
    };
    const { contract, facts, files } = a.validateClaim(claim.id, claim.key);
    const r = a.fence(claim.id, claim.key, state, {
      input: [{ text: workOrder(contract, facts, files).text }],
    });
    block();
    b.now = () => r.leaseUntil + 100;
    assert.equal(b.reconcile(id, 1, r.id).state, 'unknown');
    block();
    assert.throws(() => b.abandon(id, 1, r.id, true), { code: 'PLAN_STALE' });
    a.now = b.now;
    a.abandon(id, 1, r.id, true);
    block();
    a.host.put({
      id: r.id,
      signature: r.signature,
      stamp: r.stamp,
      terminal: 'failed',
      state,
      at: r.sentAt + 10,
    });
    assert.equal(b.reconcile(id, 1, r.id).state, 'failed');
    assert.equal(b.recoverDraft(id, 1, ['Y']).doc.rows.length, 1);
    assert.equal(b.view(id).runs.length, 1);
  });
  test('P7.3 ' + host + ' 未完成的前序须一并选择，入口或材料变化要求重新预览', (t) => {
    const { first: a, second: b } = reopen(t, host);
    const path = join(a.options.project, 'source.md');
    writeFileSync(path, 'one');
    const id = a.create(
      draft(host, [
        { id: 'P', title: '文档' },
        { id: 'X', title: '文档', dependsOn: ['P'], reads: ['source.md'] },
      ]),
    );
    assert.throws(() => a.recoverDraft(id, 1, ['X']), { code: 'SCOPE' });
    assert.throws(() => b.recoverDraft(id, 1, ['X']), { code: 'WAITING' });
    const ids = ['P', 'X'],
      p = b.recoverDraft(id, 1, ids);
    writeFileSync(path, 'two');
    assert.throws(() => b.recoverDraft(id, 1, ids, p.hash), { code: 'PLAN_STALE' });
    const next = b.recoverDraft(id, 1, ids);
    permit(a, id, 'P');
    assert.throws(() => b.recoverDraft(id, 1, ids, next.hash), { code: 'PLAN_STALE' });
    assert.equal(a.list().length, 1);
  });
}
test('P7.3 材料等长改写后旧对照失效，不带入新文件指纹', (t) => {
  const e = offline(t, 'dsh'),
    path = join(e.options.project, 'README.md');
  writeFileSync(path, 'ABC');
  const id = e.create(draft('dsh', [{ id: 'X', title: '编写说明', reads: ['README.md'] }]));
  const row = e.view(id).rows[0];
  const s = {
    name: '文件试算',
    preference: 'balanced',
    assignments: [{ id: 'X', role: row.ref, model: row.route.model, effort: 'high' }],
  };
  const c = e.comparison(id, 1, s);
  writeFileSync(path, 'DEF');
  assert.throws(() => e.adopt(id, 1, s, c.hash, { picks: [{ id: 'X', side: 'manual' }] }), {
    code: 'PLAN_STALE',
  });
  assert.equal(e.view(id).revision, 1);
});
test('P7.3 独立实测记录和文件目标不能由摘要代替，退回不派遣', (t) => {
  const { e } = fixture(t);
  const id = e.create(draft('codex', [{ ...item, verification: 'independent' }]));
  const r = e.start(id, 1, authorize(e, id, ['X'])[0]);
  assert.throws(() => e.accept(id, 1, r.id, r.resultHash), { code: 'TEST_PROOF' });
  assert.throws(() => e.accept(id, 1, r.id, r.resultHash, { reason: 'pass', severe: false, ok: true }));
  assert.equal(
    e.accept(id, 1, r.id, r.resultHash, { reason: 'coverage', severe: false }).state,
    'failed',
  );
  assert.equal(e.view(id).runs.length, 1);
  for (const delivery of [{ testProof: true }, { target: 'test.ts' }]) {
    const x = e.create(
      draft('codex', [
        { ...item, verification: 'draft', writes: ['test.ts'], method: 'manual', delivery },
      ]),
    );
    assert.throws(() => manual(e, x, 'X', '已经通过'));
  }
});
test('P7.3 独立入口保持旧导入和工作单能力，不借用另一宿主的档位或权限', () => {
  assert.equal(legacyWork, workOrder);
  assert.equal(legacyInbox, inbox);
  for (const file of ['review/work', 'review/inbox', 'review/worker', 'dsh/index']) {
    assert.doesNotMatch(
      readFileSync(new URL('../' + file + '.mjs', import.meta.url), 'utf8'),
      /from ['"][^'"]*codex\//,
    );
  }
  assert.ok(workNeeds({ ...item, title: '测试用例', acceptance: '运行全部回归测试' }).execute);
  assert.equal(workNeeds({ ...item, title: '只交草稿，不运行测试' }).execute, false);
  const planned = plan(
    {
      goal: '仅建议',
      tasks: [{ ...item, verification: 'draft', policy: { routes: { dsh: { effort: 'medium' } } } }],
    },
    'dsh',
  );
  assert.equal(planned.rows[0].route, null);
  assert.equal(planned.canExecute, false);
});
