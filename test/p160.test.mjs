import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, sandbox, session } from './review-helpers.mjs';
import { DSHEngine } from '../dsh/engine.mjs';
import { questions, clarify, adjust, differences } from '../panel/dialogue.mjs';
import { previewPlan, savePlanned } from '../review/planning.mjs';
import { quoteAdvice, askAdvice, adviceHistory, parseAdvice } from '../review/adviser.mjs';

const preview = (e, goal) =>
  previewPlan(e, session, typeof goal === 'string' ? { host: 'dsh', goal } : goal);
test('clarification and worker brief keep the target sentence intact', async (t) => {
  const { e } = fixture(t);
  const p = await preview(e, '为虚构工具写一句文案。');
  const s = clarify(p, { key: 'channel', label: '渠道' }, '官网首页');
  assert.equal(s.goal, '为虚构工具写一句文案。渠道为官网首页');
  s.steps[0].instruction = '为虚构工具准备一句。墨页，陪你写下第一行。';
  const result = await preview(e, s);
  const c = e.view(await savePlanned(e, session, result.key, true)).rows[0].contract;
  assert.match(c.brief, /墨页，陪你写下第一行。\n/);
  assert.doesNotMatch(c.brief, /。。|要求为为/);
});
const sample = '并行写文案和公告，最后统一审核';
test('local clarification fills gaps without consuming permits, replacing other steps or changing limits', async (t) => {
  const { e } = fixture(t),
    p = await preview(e, '我想给产品做一次推广');
  assert.equal(questions(p)[0].key, 'delivery');
  const spec = clarify(p, questions(p)[0], '产品文案');
  assert.equal(spec.steps[0].actor, 'writer');
  assert.ok(spec.goal.includes('产品文案'));
  assert.deepEqual(spec.budget, p.spec.budget);
  const next = await preview(e, spec);
  assert.equal(questions(next)[0].key, 'audience');
  const other = clarify(next, questions(next)[0], '独立开发者');
  assert.deepEqual(other.steps, next.spec.steps);
  const b = questions(next).find((x) => x.key === 'budget');
  assert.equal(clarify(next, b, '10,000').budget.tokenLine, 10000);
  assert.equal(clarify(next, b, '一万 Token').budget.tokenLine, 10000);
  for (const invalid of ['不限', '0', '1,2', '10,00', '1.5', '10000000001'])
    assert.throws(() => clarify(next, b, invalid));
  assert.equal(e.all('select * from plans').length, 1);
  assert.equal(e.all('select * from tickets').length, 0);
  assert.throws(() => quoteAdvice(e, session, { revision: p.revision, tokenLine: 10000 }), {
    code: 'SCOPE',
  });
});
test('dialogue removes one member and requests variants atomically without rerouting, granting or rewriting the goal', async (t) => {
  const { e } = fixture(t),
    p = await preview(e, sample);
  assert.equal(adjust(p, '把预算控制在一万 Token 以内，最多同时跑两步').budget.tokenLine, 10000);
  const s = adjust(p, '去掉运营，让文案作者多写两个版本，预算改为 1 万，并发改为 1');
  assert.equal(s.steps.length, 2);
  assert.equal(s.goal, p.spec.goal);
  assert.deepEqual(s.steps[1].deps, ['T1']);
  assert.deepEqual(s.steps[1].receiveFrom, ['T1']);
  assert.equal(p.spec.steps.length, 3);
  assert.match(s.steps[0].acceptance, /额外提供2 个/);
  assert.equal(s.maxParallel, 1);
  assert.equal(s.budget.tokenLine, 10000);
  assert.equal(s.budget.startLimit, 3);
  const applied = await preview(e, s);
  assert.ok(differences(p, applied).join(' ').includes('10,000'));
  assert.ok(differences(p, applied).some((line) => line.includes('移除 T2 运营')));
  assert.ok(!differences(p, applied).some((line) => line.includes('移除 T3')));
  const view = e.view(await savePlanned(e, session, applied.key, true));
  assert.equal(view.approvals.length, 0);
  assert.equal(view.runs.length, 0);
  assert.equal(view.automation, null);
  assert.equal(view.source.budget.tokenLine, 10000);
  assert.match(view.rows[0].contract.acceptance, /额外提供2 个/);
});
test('adjustments preserve order, never open a transitive handoff, allow explicit changes', async (t) => {
  const { e } = fixture(t),
    p = await preview(e, '先写文案，再起草公告，最后复核');
  const s = adjust(p, '去掉 T2');
  assert.deepEqual(s.steps[1].deps, ['T1']);
  assert.deepEqual(s.steps[1].receiveFrom, []);
  assert.deepEqual(adjust(p, 'T2 只等待 T1').steps[1].receiveFrom, []);
  assert.deepEqual(adjust(p, 'T1 和 T2 并行').steps[1].deps, []);
  assert.equal(adjust(p, 'T2 换成文档编辑').steps[1].actor, 'editor');
  assert.equal(adjust(p, '增加审阅员').steps.at(-1).actor, 'reviewer');
  const ambiguous = {
    ...p,
    members: [...p.members, { id: 'local-editor', name: '文档编辑', custom: true }],
  };
  assert.throws(() => adjust(ambiguous, 'T2 换成文档编辑'), /多个身份/);
  assert.throws(() => adjust(ambiguous, '增加文档编辑'), /多个身份/);
  const constrained = adjust(
    { ...p, spec: { ...p.spec, requestLimit: 4 } },
    '每步请求改为2，总请求上限6，启动次数3',
  );
  assert.equal(constrained.requestLimit, 2);
  assert.equal(constrained.budget.requestLimit, 6);
  for (const text of [
    '删除 T1，T2 换成文档编辑',
    '预算改为0',
    '预算改为 -1',
    'T1 等待 T2',
    '预算改为 3，自动推进',
    '去掉运营，直接执行',
    '取消预算',
    '每步请求改为 5',
    '删除 T7',
    '去掉运营，未知指令',
  ])
    assert.throws(() => adjust(p, text), text);
});
test('untrusted model can only arrange enumerated tasks with backward references and no shared text', () => {
  const valid = {
    steps: [
      { action: 'copy', after: [] },
      { action: 'review', after: [1] },
    ],
    question: '用户是谁？',
  };
  const parse = (x) => parseAdvice(JSON.stringify(x));
  const s = parse(valid);
  assert.deepEqual(s.steps[1].deps, ['T1']);
  assert.deepEqual(s.steps[1].receiveFrom, []);
  assert.ok(s.steps.every((x) => !x.extra.length));
  for (const item of [
    { ...valid, auto: true },
    { ...valid, budget: 1000 },
    { ...valid, steps: [] },
    { ...valid, steps: [{ action: 'publish', after: [] }] },
    { ...valid, steps: [{ action: 'copy', after: [1] }] },
    { ...valid, steps: [{ action: 'docs', after: [], tools: ['read'] }] },
    { ...valid, steps: [...valid.steps, valid.steps[0]] },
  ]) {
    assert.throws(() => parse(item));
  }
  assert.throws(() => parseAdvice('plain text'));
});
function hostFixture(t) {
  const temp = sandbox();
  const profile = {
    provider: 'deepseek-account',
    version: '0.3.0-rc.4',
    models: [{ model: 'deepseek-flash', efforts: ['low', 'high'], context: 65536 }],
    account: 'fixture',
    binding: 'test',
  };
  const starts = [];
  class LocalOnly extends DSHEngine {
    start(id, rev, permit) {
      const doc = this.doc(id, rev),
        c = this.approved(doc, permit).contract;
      starts.push(c);
      throw Error('intentional stop before transport');
    }
  }
  const e = new LocalOnly(temp, profile);
  t.after(() => {
    e.close();
    temp.remove();
  });
  return { e, starts };
}
test('separate planning ticket requires explicit acknowledgment, seal, active preview and sufficient headroom', async (t) => {
  const { e, starts } = hostFixture(t),
    p = await preview(e, sample);
  const quote = (n) => quoteAdvice(e, session, { revision: p.revision, tokenLine: n });
  const small = quote(1);
  assert.ok(small.blocked);
  assert.equal(small.key, null);
  const q = quote(12000);
  assert.equal(q.requests, 1);
  assert.equal(q.starts, 1);
  assert.ok(q.content.includes(sample));
  assert.doesNotMatch(q.content, /SKILL.md|rolecast_check/);
  assert.deepEqual(adviceHistory(e), []);
  const ask = (ticket, ack = true, s = session) => askAdvice(e, s, ticket.key, ticket.seal, ack);
  await assert.rejects(ask(q, false));
  await assert.rejects(ask({ ...q, seal: 'other' }));
  await assert.rejects(ask(q, true, 'b'.repeat(48)));
  const later = quote(9000);
  await assert.rejects(ask(q));
  assert.equal(starts.length, 0);
  await assert.rejects(ask(later), /intentional stop/);
  await assert.rejects(ask(later), { code: 'CONSENT' });
  assert.equal(starts.length, 1);
  const c = starts[0];
  assert.equal(c.requestLimit, 1);
  assert.equal(c.retryLimit, 0);
  assert.equal(c.budget.startLimit, 1);
  assert.deepEqual(c.work.files, []);
  assert.deepEqual(c.work.tools, []);
  assert.deepEqual(c.work.targets, []);
  for (const table of ['plans', 'tickets', 'attempts', 'permits', 'approvals'])
    assert.equal(e.all('select * from ' + table).length, 0);
});
test('supersession and expiry prevent stale model charges, free plan remains independently saveable', async (t) => {
  const { e, starts } = hostFixture(t),
    p = await preview(e, sample);
  const q = quoteAdvice(e, session, { revision: p.revision, tokenLine: 12000 });
  const fresh = await preview(e, '写一句文案');
  await assert.rejects(askAdvice(e, session, q.key, q.seal, true), { code: 'STALE' });
  const current = quoteAdvice(e, session, { revision: fresh.revision, tokenLine: 12000 });
  e.now = () => current.expires + 1;
  await assert.rejects(askAdvice(e, session, current.key, current.seal, true), { code: 'CONSENT' });
  assert.equal(starts.length, 0);
  const id = await savePlanned(e, session, fresh.key, true);
  assert.equal(e.view(id).approvals.length, 0);
});
