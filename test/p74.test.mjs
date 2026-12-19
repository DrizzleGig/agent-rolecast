import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fixture, authorize } from './review-helpers.mjs';
import { manual, offline, seed } from './p71-helpers.mjs';
import { summarizeTrials } from '../review/trials.mjs';
import { trialClock, unionSeconds } from '../review/time.mjs';
import { trialSheet } from '../panel/budget.mjs';

const sample = () =>
  JSON.parse(readFileSync(new URL('../examples/trials-v2.json', import.meta.url), 'utf8'));
function single() {
  const s = sample();
  s.goals.length = 1;
  s.steps.length = 2;
  return s;
}
const report = (s) => summarizeTrials(s).groups[0];
const first = (s) => s.steps[0].attempts[0];
const more = (s, i) => {
  const g = structuredClone(s.goals[0]);
  g.id = g.sample = 'G' + i;
  g.steps = ['S' + i];
  s.goals.push(g);
  const step = structuredClone(s.steps[0]);
  step.id = 'S' + i;
  step.attempts[0].id = 'A' + i;
  s.steps.push(step);
  return step;
};
test('P7.4 五步交付只计一份，核包未决与失败不能计入分母', () => {
  const s = single(),
    g = s.goals[0];
  for (let i = 3; i <= 5; i++) {
    more(s, i);
    s.goals.pop();
    g.steps.push('S' + i);
  }
  g.package = 'pending';
  assert.equal(report(s).pending, 1);
  g.package = 'failed';
  assert.equal(report(s).failed, 1);
  g.package = 'accepted';
  const t = report(s);
  assert.deepEqual(
    [t.starts, t.goals, t.steps, t.accepted, t.first, t.costPerAccepted],
    [5, 1, 5, 1, 1, 0.5],
  );
  assert.equal(t.requests, null);
});
test('P7.4 部分失败的组在合格分母中承担全部费用，返工和自动重试分开', () => {
  const s = single(),
    failed = more(s, 3).attempts[0];
  Object.assign(failed, {
    status: 'failed',
    firstPass: false,
    severe: true,
    reason: 'format',
    retries: 1,
  });
  const t = report(s);
  assert.deepEqual(
    [t.accepted, t.failed, t.failedStarts, t.severe, t.costPerAccepted, t.tokensPerAccepted],
    [1, 1, 1, 1, 0.3, 300],
  );
  assert.equal(t.reasons.format, 1);
  assert.equal(t.failureCost, 0.1);
  const retry = { ...first(s), id: 'A4', firstPass: false, retries: 0 };
  s.steps[2].attempts.push(retry);
  assert.equal(report(s).revised, 1);
  assert.equal(report(s).costPerAccepted, 0.2);
  assert.equal(report(s).repeatedStarts, 1);
  assert.equal(report(s).repeatTokens, 100);
});
test('P7.4 零合格保留已见失败消耗，未发送不产生用量，未开始单列', () => {
  const s = single();
  Object.assign(first(s), { status: 'failed', firstPass: false, reason: 'coverage' });
  const g = report(s);
  assert.equal(g.costPerAccepted, null);
  assert.equal(g.failedTokens, 100);
  assert.equal(g.knownTokens, 200);
  assert.equal(g.time.perAccepted.wait, null);
  s.steps.forEach((x) => (x.attempts = []));
  delete s.goals[0].timing;
  s.goals[0].stop = 'open';
  assert.equal(report(s).unstarted, 1);
  s.steps[0].attempts.push({
    id: 'X',
    sent: false,
    status: 'pending',
    steps: 0,
    measured: 0,
    unit: 'credits',
  });
  assert.equal(report(s).starts, 0);
  assert.equal(report(s).pending, 1);
  assert.equal(report(s).tokens, null);
});
test('P7.4 两笔部分计量保留下界，混合单位不相加，未决阻断单价', () => {
  const s = single();
  first(s).steps = 2;
  let g = report(s);
  assert.deepEqual(
    [g.knownTokens, g.tokens, g.coverage.measured, g.coverage.records, g.costPerAccepted],
    [200, null, 2, 3, null],
  );
  assert.equal(g.coverage.costs[0].known, 0.2);
  first(s).steps = 1;
  first(s).unit = 'API-CNY';
  g = report(s);
  assert.equal(g.cost, null);
  assert.equal(g.coverage.costs.length, 2);
  assert.equal(g.tokensPerAccepted, 200);
  const extra = more(s, 3);
  Object.assign(extra.attempts[0], { status: 'unknown', firstPass: null });
  assert.equal(report(s).pending, 1);
  assert.equal(report(s).tokensPerAccepted, null);
});
test('P7.4 多目标共用前序与另计仅记一次，分摊不清或跨组停止折算', () => {
  const s = single();
  more(s, 3);
  s.goals[1].steps.push('S1');
  s.overhead = [{ id: 'E1', allocation: 'additional', tokens: 20, cost: 1, unit: 'credits' }];
  for (const g of s.goals) g.overhead = ['E1'];
  let g = report(s);
  assert.deepEqual([g.starts, g.accepted, g.tokens, g.cost, g.tokensPerAccepted], [3, 2, 320, 1.3, 160]);
  s.overhead[0].allocation = 'included';
  assert.equal(report(s).cost, 0.3);
  s.overhead[0].allocation = 'unknown';
  assert.equal(report(s).costPerAccepted, null);
  s.overhead[0].allocation = 'additional';
  s.goals[1].method = 'plugin';
  for (const row of summarizeTrials(s).groups) {
    assert.ok(row.missing.includes('allocation'));
    assert.equal(row.cost, null);
  }
});
test('P7.4 等待分轮与并集，人工跨类别合并，离席只从端到端扣除', () => {
  const s = single(),
    t = s.goals[0].timing;
  t.periods.push({ phase: 'rework', span: [3, 10] }, { phase: 'away', span: [20, 23] });
  const g = report(s);
  assert.equal(g.revised, 1);
  assert.deepEqual(
    [g.time.waitSeconds, g.time.waitUnionSeconds, g.time.activeSeconds, g.time.elapsedSeconds],
    [20, 15, 15, 25],
  );
  assert.equal(g.time.phases.rework, 7);
  assert.equal(
    unionSeconds([
      [5, 15],
      [0, 10],
      [12, 13],
      [15, 15],
    ]),
    15,
  );
  assert.equal(g.time.perAccepted.active, 15);
});
test('P7.4 补录、中断、时间缺失与越界不伪造人工或等待区间', () => {
  const s = single(),
    t = s.goals[0].timing;
  t.periods.push({ phase: 'rework', seconds: 8 });
  delete first(s).wait;
  first(s).waitSeconds = 10;
  let g = report(s);
  assert.equal(g.time.manualSeconds, 8);
  assert.equal(g.time.activeSeconds, null);
  assert.equal(g.time.knownActiveSeconds, 13);
  assert.equal(g.time.waitSeconds, 20);
  assert.equal(g.time.waitUnionSeconds, null);
  t.periods.pop();
  t.periods[0].interrupted = true;
  t.ended = 16;
  g = report(s);
  assert.equal(g.time.activeSeconds, null);
  assert.equal(g.time.elapsedSeconds, null);
  assert.equal(g.time.interrupted, 1);
  delete first(s).waitSeconds;
  assert.equal(report(s).time.waitSeconds, null);
  assert.equal(report(s).time.knownWaitSeconds, 10);
});
test('P7.4 错表拒绝重复、悬空、越界、非法计量和可执行字段', () => {
  for (const change of [
    (s) => s.steps.push(s.steps[0]),
    (s) => s.goals.push(s.goals[0]),
    (s) => s.goals[0].steps.pop(),
    (s) => s.goals[0].steps.push('Z'),
    (s) => s.goals[0].steps.push('S1'),
    (s) => (first(s).id = 'A2'),
    (s) => (first(s).measured = 2),
    (s) => (first(s).tokens = -1),
    (s) => (first(s).cost = NaN),
    (s) => (first(s).unit = 'tokens'),
    (s) => (first(s).sent = false),
    (s) => (first(s).status = 'unknown'),
    (s) => (first(s).score = 101),
    (s) => (first(s).wait = [5, 3]),
    (s) => (first(s).waitSeconds = 12),
    (s) => (first(s).command = 'npm run panel'),
    (s) => s.goals[0].timing.periods.push({ phase: 'away', seconds: 9 }),
    (s) => (s.goals[0].conditions.command = 'run'),
    (s) => (s.host = 'codex'),
    (s) => (s.goals[0].sample = '../../outside'),
    (s) => (s.goals[0].method = 'constructor'),
  ]) {
    const s = single();
    change(s);
    assert.throws(() => report(s), String(change));
  }
});
test('P7.4 练习、保留、脚本、历史和不同宿主分组，结果不携带条件指纹或本地编号', () => {
  const s = sample();
  s.goals[0].conditions.materials = 'private-snapshot';
  const x = summarizeTrials(s);
  assert.equal(x.pairs[0].comparable, false);
  assert.deepEqual(x.pairs[0].changed, ['materials']);
  assert.doesNotMatch(JSON.stringify(x), /private-snapshot|sample-v1/);
  for (const [field, value] of [
    ['source', 'historical'],
    ['phase', 'holdout'],
    ['host', 'dsh'],
  ]) {
    const pair = sample();
    pair.goals[1][field] = value;
    const r = summarizeTrials(pair);
    assert.equal(r.groups.length, 2);
    assert.equal(r.pairs.length, 2);
    assert.equal(
      r.pairs.some((p) => p.comparable),
      false,
    );
  }
});
test('P7.4 M0 至 M4 核对固定条件，模型和档位同时变化不能视为单变量，DSH 不支持续用', () => {
  for (const [mode, axis] of [
    ['M0', null],
    ['M1', 'model'],
    ['M1', 'effort'],
    ['M2', 'role'],
    ['M3', 'thread'],
    ['M4', 'handoff'],
  ]) {
    const s = sample();
    for (const [i, g] of s.goals.entries()) {
      g.experiment = mode;
      if (mode !== 'M0') {
        g.method = 'plugin';
        g.variant = i === 0 ? 'baseline' : 'candidate';
      }
    }
    if (axis) s.goals[1].conditions[axis] = 'changed';
    assert.equal(summarizeTrials(s).pairs[0].comparable, true);
    if (mode === 'M3') s.goals.forEach((g) => (g.host = 'dsh'));
    else s.goals[1].conditions[axis === 'model' ? 'effort' : 'upstream'] = 'changed';
    assert.equal(summarizeTrials(s).pairs[0].comparable, false);
  }
});
test('P7.4 CLI 旧模板、旧汇总和离线 v2 同时可用', () => {
  const run = (arg) =>
    JSON.parse(
      execFileSync(process.execPath, ['bin/agent-rolecast.mjs', 'compare', arg], { encoding: 'utf8' }),
    );
  assert.equal(run('--template').format, 'agent-rolecast/trials-v1');
  assert.deepEqual(run('--template-v2'), sample());
  assert.deepEqual(run('examples/trials-v2.json'), summarizeTrials(sample()));
});

for (const host of ['codex', 'dsh'])
  test('P7.4 ' + host + ' 从已封存的回执导出仅临时标识，启动和请求分列', (t) => {
    const e = offline(t, host);
    const id = e.create({
      host,
      draft: { goal: 'private-goal', tasks: [{ id: 'X', title: 'private-work', kind: 'document' }] },
    });
    seed(e, id);
    const before = e.view(id);
    const sheet = trialSheet(before, trialClock(e, before));
    const g = report(sheet);
    assert.equal(g.accepted, 1);
    assert.equal(g.tokens, 110);
    assert.equal(g.requests, host === 'codex' ? null : 1);
    assert.equal(g.time.waitSeconds, 1);
    assert.equal(g.time.activeSeconds, null);
    assert.equal(g.time.elapsedSeconds, null);
    const text = JSON.stringify(sheet);
    for (const field of [
      id,
      before.usage[0].id,
      before.approvals[0].id,
      'private',
      'fixture',
      'credential',
      'binding',
      'thread',
      'principal',
      'approval',
      'failureNote',
      'testRecord',
      'digest',
      'sha256',
    ])
      assert.ok(!text.includes(field), field);
    const after = e.view(id);
    assert.deepEqual(after.approvals, before.approvals);
    assert.deepEqual(after.usage, before.usage);
    assert.equal(after.tick, before.tick);
  });
test('P7.4 目标标记不改变许可，重复请求幂等，未验收不能填完成，显式停止不停止执行器', (t) => {
  let now = 1000;
  const { e, id } = fixture(t, { now: () => now });
  const [permit] = authorize(e, id);
  const before = e.view(id);
  const mark = (phase, key = phase) => e.clock(id, 1, { action: 'mark', key, phase });
  mark('received');
  mark('received');
  assert.throws(() => mark('received', 'twice'));
  assert.throws(() => mark('back'));
  assert.throws(() => mark('finished'));
  now += 1200;
  mark('away');
  assert.throws(() => mark('stopped'));
  assert.throws(() => e.clock(id, 1, { action: 'begin', phase: 'operation', key: 'wrong' }));
  now += 5000;
  mark('back');
  now += 3000;
  mark('stopped');
  const v = e.view(id);
  assert.equal(v.tick, before.tick);
  assert.equal(v.rows[0].permit.id, permit);
  assert.deepEqual(v.approvals, before.approvals);
  const g = report(trialSheet(v, trialClock(e, v)));
  assert.equal(g.time.elapsedSeconds, 4.2);
  assert.equal(g.time.activeSeconds, null);
  assert.equal(g.failed, 1);
  assert.equal(v.timing.summary.segments, 0);
  assert.equal(v.timing.summary.loggedSeconds, null);
});
test('P7.4 密封计时全量读取，不用面板最近 30 条算人工并集，只有显式完整才报整段', (t) => {
  let now = 2000;
  const { e } = fixture(t, { now: () => now });
  const id = e.create({
    host: 'codex',
    draft: { goal: 'secret', tasks: [{ id: 'X', title: '核对', method: 'manual' }] },
  });
  e.clock(id, 1, { action: 'mark', phase: 'received', key: 'start' });
  for (let i = 0; i < 32; i++) {
    const key = 'H' + i;
    e.clock(id, 1, { action: 'begin', phase: 'operation', key });
    now += 1000;
    e.clock(id, 1, { action: 'pause', key });
  }
  manual(e, id, 'X', 'private input');
  now += 500;
  e.clock(id, 1, { action: 'mark', phase: 'finished', key: 'end', complete: true });
  const v = e.view(id);
  assert.equal(v.timing.latest.length, 30);
  const g = report(trialSheet(v, trialClock(e, v)));
  assert.deepEqual([g.accepted, g.time.activeSeconds, g.time.elapsedSeconds], [1, 32, 32.5]);
});

test('P7.4 合格数为零时失败目标包括已过前序的消耗，失败尝试和整单失败不混淆', () => {
  const s = single();
  s.goals[0].package = 'failed';
  assert.deepEqual(report(s).failureSpend, { tokens: 200, cost: 0.2, unit: 'credits' });
  assert.equal(report(s).failedStarts, 0);
  s.steps[1].attempts[0].steps = 2;
  assert.equal(report(s).failureSpend.tokens, null);
  assert.equal(report(s).failureSpend.cost, null);
  assert.equal(report(s).knownTokens, 200);
});
test('P7.4 放弃追踪后经授权的新回执不能覆盖旧未决或产生单价', (t) => {
  let now = 2000;
  const { e, id } = fixture(t, { now: () => now });
  const [p] = authorize(e, id);
  const x = e.start(id, 1, p, 'noReceipt');
  now += 60000;
  e.abandon(id, 1, x.id, true);
  const [again] = authorize(e, id, ['T1'], true);
  const fresh = e.start(id, 1, again);
  e.accept(id, 1, fresh.id, fresh.resultHash);
  const v = e.view(id);
  const g = report(trialSheet(v, trialClock(e, v)));
  assert.equal(g.unknownReceipts, 1);
  assert.equal(g.starts, 2);
  assert.equal(g.accepted, 0);
  assert.equal(g.pending, 1);
  assert.equal(g.costPerAccepted, null);
  assert.equal(e.host.count(), 2);
});
test('P7.4 计时停止后又完成验收时旧终点失效', (t) => {
  let now = 2000;
  const { e } = fixture(t, { now: () => now });
  const id = e.create({
    host: 'dsh',
    draft: { goal: '测试', tasks: [{ id: 'X', method: 'manual', title: '核对' }] },
  });
  e.clock(id, 1, { action: 'mark', phase: 'received', key: 'start' });
  now += 800;
  e.clock(id, 1, { action: 'mark', phase: 'stopped', key: 'stop' });
  now += 500;
  manual(e, id, 'X', '已核对');
  const v = e.view(id);
  const g = report(trialSheet(v, trialClock(e, v)));
  assert.equal(g.accepted, 1);
  assert.equal(g.time.elapsedSeconds, null);
});
test('P7.4 旧时间摘要无准备记录时保留原字段，明示补录后不提升为完整时间', (t) => {
  const { e, id } = fixture(t);
  assert.deepEqual(e.view(id).timing.summary.human, { operation: null, rework: null, acceptance: null });
  e.clock(id, 1, { action: 'log', key: 'prep', phase: 'preparation', seconds: 45 });
  const v = e.view(id),
    g = report(trialSheet(v, trialClock(e, v)));
  assert.equal(v.timing.summary.human.preparation, 45);
  assert.equal(g.time.activeSeconds, null);
  assert.equal(g.time.manualSeconds, 45);
});
