import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixture, authorize, sandbox } from './review-helpers.mjs';
import { offline, seed, permit } from './p71-helpers.mjs';
import { portfolio, portfolioList, combineTrials } from '../review/portfolio.mjs';
import { summarizeTrials } from '../review/trials.mjs';

const sample = () =>
  JSON.parse(readFileSync(new URL('../examples/trials-v2.json', import.meta.url), 'utf8'));
function single() {
  const s = sample();
  s.goals.length = 1;
  s.steps.length = 2;
  return s;
}
const draft = (host, goal, main) => ({
  host,
  draft: { goal, tasks: [{ id: 'X', title: '编写文档' }] },
  ...(main ? { budget: { unit: 'tokens', action: 'pause', overhead: { main: { tokens: main } } } } : {}),
});
const selection = (e, recovery = 'together') => ({
  plans: portfolioList(e).map(({ id, rev, tick }) => ({ id, rev, tick })),
  recovery,
});

test('P7.5 旧导出各自从零计时。只有给定共同起点才合并等待与人工区间', () => {
  const a = single(),
    b = single();
  b.goals[0].sample = 'private';
  const before = JSON.stringify([a, b]);
  const result = combineTrials([a, b]);
  const g = result.groups[0];
  assert.equal(g.goals, 2);
  assert.equal(g.time.waitSeconds, 40);
  assert.equal(g.time.waitUnionSeconds, null);
  assert.equal(g.time.activeSeconds, null);
  assert.equal(g.time.perAccepted.active, null);
  assert.ok(g.missing.includes('timeline'));
  assert.equal(g.time.elapsedSeconds, 52);
  assert.equal(result.pairs.length, 2);
  assert.ok(result.pairs.every((r) => !r.comparable));
  for (const [offset, seconds] of [
    [0, 15],
    [5, 20],
    [100, 30],
  ]) {
    const f = combineTrials([a, b], { offsets: [0, offset] }).groups[0];
    assert.equal(f.time.waitUnionSeconds, seconds);
    assert.ok(f.time.activeSeconds > 0);
  }
  assert.equal(JSON.stringify([a, b]), before);
  assert.doesNotMatch(JSON.stringify(result), /private|sample-v1/);
});
test('P7.5 旧表重复、偏移缺项、混入旧协议和无归属费用均拒绝', () => {
  const s = sample();
  assert.throws(() => combineTrials([s, s]), /相同/);
  assert.equal(combineTrials([s, s], { distinct: true }).goals, 4);
  for (const offsets of [[0], [0, -1], [0, NaN], [0, Infinity]])
    assert.throws(() => combineTrials([s, s], { distinct: true, offsets }));
  assert.throws(() => combineTrials([s, { format: 'agent-rolecast/trials-v1' }]));
  assert.throws(() =>
    combineTrials([
      s,
      { ...s, overhead: [{ id: 'E0', allocation: 'included', unit: 'tokens', tokens: 1 }] },
    ]),
  );
});
test('P7.5 合并 M0 配对复用编号互不串组，区分脚本和真人', () => {
  const a = sample(),
    b = sample();
  b.goals.forEach((g) => (g.source = 'human'));
  const result = combineTrials([a, b]);
  assert.equal(result.pairs.length, 2);
  assert.equal(result.groups.length, 4);
  for (const pair of result.pairs) {
    assert.ok(pair.comparable);
    assert.deepEqual(pair.operations.map((x) => x.order).sort(), [1, 2]);
    assert.ok(pair.operations.every((x) => Number.isFinite(x.activeSeconds)));
  }
});
test('P7.5 跨文件另计默认待分摊，明确分开才恢复单价', () => {
  const s = single();
  s.overhead = [{ id: 'E1', allocation: 'additional', tokens: 10, unit: 'tokens', cost: null }];
  s.goals[0].overhead = ['E1'];
  const total = combineTrials([s, s], { distinct: true }).groups[0];
  assert.ok(total.missing.includes('allocation'));
  assert.equal(total.tokensPerAccepted, null);
  assert.equal(
    combineTrials([s, s], { distinct: true, separateExtras: true }).groups[0].tokensPerAccepted,
    summarizeTrials(s).groups[0].tokens,
  );
});
test('P7.5 命令行同一路径不可重计，合并不会写文件或泄露路径', (t) => {
  const box = sandbox();
  t.after(box.remove);
  const a = join(box.root, 'a.json'),
    b = join(box.root, 'b.json');
  const raw = JSON.stringify(sample());
  for (const x of [a, b]) writeFileSync(x, raw);
  const run = (...args) =>
    JSON.parse(
      execFileSync(process.execPath, ['bin/agent-rolecast.mjs', 'compare', '--merge', ...args], {
        windowsHide: true,
        stdio: 'pipe',
      }),
    );
  assert.throws(() => run('--distinct', a, a));
  assert.throws(() => run(a, b));
  assert.throws(() => run('--distinct', '--offsets', '0,', a, b));
  const result = run('--distinct', '--offsets', '0,10', a, b);
  assert.equal(result.timeline, 'aligned');
  assert.equal(result.pairs.length, 2);
  assert.equal(readFileSync(a, 'utf8'), raw);
  assert.doesNotMatch(JSON.stringify(result), /rolecast-p2/);
});
test('P7.5 本地方案选择冻结修订与运行序号，拒绝重复和已变化记录', (t) => {
  const { e, id } = fixture(t);
  e.create(draft('dsh', '其他'));
  const spec = selection(e);
  assert.equal(portfolio(e, spec).summary.groups.length, 2);
  assert.throws(() => portfolio(e, { ...spec, plans: [spec.plans[0], spec.plans[0]] }));
  assert.throws(() => portfolio(e, { ...spec, plans: [] }));
  authorize(e, id);
  assert.throws(() => portfolio(e, spec), { code: 'PLAN_STALE' });
  assert.equal(e.host.count(), 0);
});
for (const host of ['codex', 'dsh']) {
  test('P7.5 ' + host + ' 一次快照去重共用开销，匿名导出可重算', (t) => {
    const e = offline(t, host);
    const a = e.create(draft(host, 'PRIVATE_A', 13)),
      b = e.create(draft(host, 'PRIVATE_B', 13));
    let now = Date.now();
    e.now = () => now;
    seed(e, a, 110);
    now += 500;
    seed(e, b, 210);
    const before = e.view(a),
      spec = selection(e);
    const get = (main) => portfolio(e, { ...spec, expenses: { main } });
    const unknown = portfolio(e, spec);
    assert.equal(unknown.summary.groups[0].tokensPerAccepted, null);
    assert.deepEqual(unknown.repeated, [{ category: 'main', count: 2, mode: 'unknown' }]);
    const shared = get('shared');
    const g = shared.summary.groups[0];
    assert.deepEqual(
      [g.goals, g.starts, g.accepted, g.tokens, g.tokensPerAccepted],
      [2, 2, 2, 333, 166.5],
    );
    assert.equal(g.time.waitUnionSeconds, 1.5);
    assert.equal(shared.sheet.overhead.length, 1);
    assert.equal(get('included').summary.groups[0].tokens, 320);
    assert.equal(get('additional').summary.groups[0].tokens, 346);
    assert.deepEqual(summarizeTrials(shared.sheet), shared.summary);
    for (const key of [a, b, 'PRIVATE_', 'fixture', 'offline', before.runs[0].id])
      assert.ok(!JSON.stringify(shared).includes(key));
    assert.deepEqual(e.view(a).journal, before.journal);
    e.create(draft(host, 'PRIVATE_C', 14));
    assert.throws(() => portfolio(e, { ...selection(e), expenses: { main: 'shared' } }), /金额/);
  });
  test('P7.5 ' + host + ' 重建成对校验，原许可撤回，合并只算一次交付', (t) => {
    let b;
    t.after(() => b?.close());
    const a = offline(t, host);
    const id = a.create(draft(host, 'PRIVATE_OLD'));
    permit(a, id);
    b = new a.constructor(a.options, { ...a.profile, binding: 'other-binding' });
    b.dispatch = b.runHost = () => assert.fail('禁止派遣');
    const preview = b.recoverDraft(id, 1, ['X']);
    const target = b.recoverDraft(id, 1, ['X'], preview.hash);
    seed(b, target);
    const spec = selection(b);
    const combined = portfolio(b, spec);
    assert.equal(combined.links, 1);
    const g = combined.summary.groups[0];
    assert.deepEqual([g.goals, g.accepted, g.starts, g.tokens, g.steps], [1, 1, 1, 110, 1]);
    assert.equal(g.time.elapsedSeconds, null);
    assert.equal(portfolio(b, selection(b, 'separate')).summary.goals, 2);
    b.create(draft(host, '无关'));
    assert.throws(
      () => portfolio(b, { ...spec, plans: selection(b).plans.filter((p) => p.id !== id) }),
      /原方案/,
    );
    b.sql("DELETE FROM journal WHERE plan=? AND action='recovery-created'", id);
    assert.throws(() => portfolio(b, spec), { code: 'PLAN_STALE' });
  });
}

test('P7.5 重建后继续退回项，按原顺序统计两次派遣与返工', (t) => {
  let b;
  t.after(() => b?.close());
  const a = offline(t, 'codex');
  const id = a.create(draft('codex', '退回后更换绑定'));
  const accept = a.accept.bind(a);
  a.accept = (id, rev, run, hash) => accept(id, rev, run, hash, { reason: 'format', severe: false });
  seed(a, id, 70);
  b = new a.constructor(a.options, { ...a.profile, binding: 'other-binding' });
  b.dispatch = b.runHost = () => assert.fail('禁止派遣');
  const pre = b.recoverDraft(id, 1, ['X']);
  const target = b.recoverDraft(id, 1, ['X'], pre.hash);
  seed(b, target, 195);
  const spec = selection(b);
  for (const plans of [spec.plans, spec.plans.toReversed()]) {
    const result = portfolio(b, { ...spec, plans });
    const g = result.summary.groups[0];
    assert.deepEqual(
      [g.starts, g.repeatedStarts, g.failedStarts, g.revised, g.tokens, g.repeatTokens],
      [2, 1, 1, 1, 265, 195],
    );
    assert.equal(result.sheet.steps.length, 1);
    assert.deepEqual(
      result.sheet.steps[0].attempts.map((a) => a.tokens),
      [70, 195],
    );
  }
  b.sql("DELETE FROM journal WHERE action='recovery-source' AND plan=?", target);
  assert.throws(() => portfolio(b, spec), { code: 'PLAN_STALE' });
});
test('P7.5 M0 独立标记工时可比性，中断、提前结束或条件变更不输出用时差', () => {
  const check = (s) => summarizeTrials(s).pairs[0];
  const s = sample(),
    pair = check(s);
  assert.equal(pair.timingComparable, true);
  assert.equal(
    pair.pluginMinusManualSeconds,
    pair.operations[1].activeSeconds - pair.operations[0].activeSeconds,
  );
  for (const change of [
    (g) => (g.timing.complete = false),
    (g) => (g.timing.periods[0].interrupted = true),
    (g) => (g.stop = 'stopped'),
    (g) => (g.conditions.instructions = 'incompatible'),
  ]) {
    const x = sample();
    change(x.goals[1]);
    assert.equal(check(x).timingComparable, false);
    assert.equal(check(x).pluginMinusManualSeconds, null);
  }
});
