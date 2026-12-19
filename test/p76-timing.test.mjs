import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { summarizeTrials } from '../review/trials.mjs';
import { combineTrials } from '../review/portfolio.mjs';
import { sandbox } from './review-helpers.mjs';

function sample() {
  const generic = JSON.parse(readFileSync(new URL('../examples/trials-v2.json', import.meta.url)));
  const goals = ['manual', 'plugin'].map((method, i) => {
    const start = i * 25;
    const periods = ['preparation', 'operation', 'rework', 'acceptance', 'rework'].map((phase, j) => {
      const marks = i ? [0, 1, 4, 5, 7, 8] : [0, 3, 10, 12, 18, 20];
      return { phase, span: [start + marks[j], start + marks[j + 1]] };
    });
    return {
      ...generic.goals[0],
      id: 'G' + i,
      sample: 'privateLabel',
      steps: ['S' + i],
      method,
      order: i + 1,
      source: 'script',
      criteria: 'disposition-v1',
      conditions: {
        ...generic.goals[0].conditions,
        entry: 'offline-codex',
        materials: 'practice-0',
        unit: 'tokens',
      },
      timing: { received: start, ended: periods.at(-1).span[1], complete: true, periods },
    };
  });
  return {
    format: generic.format,
    goals,
    steps: goals.map((g) => ({ id: g.steps[0], kind: 'manual', status: 'accepted', attempts: [] })),
  };
}
function extended() {
  const sheet = sample();
  const details = sheet.goals.map((g, i) => ({
    goal: g.id,
    materialVersion: 1,
    exposure: i ? 'repeat' : 'new',
    corrections: {
      checks: 1,
      role: { empty: 0, mismatch: 0 },
      model: { empty: 1, mismatch: 0 },
      effort: { empty: 0, mismatch: 1 },
      disposition: { accept: 1, format: 0, evidence: 0, reconcile: 0 },
    },
  }));
  return { format: 'agent-rolecast/evaluation-v1', sheet, details };
}
const pair = (x) => summarizeTrials(x).pairs[0];
for (const [reason, change] of [
  ['missingStage', (g) => g.timing.periods.splice(3)],
  ['order', (g) => (g.order = 3)],
  ['overlap', (g) => g.timing.periods[1].span[0]--],
  ['gap', (g) => g.timing.periods[1].span[0]++],
  ['coverage', (g) => g.timing.ended++],
  ['stageOrder', (g) => (g.timing.periods[1].phase = 'acceptance')],
  ['interrupted', (g) => (g.timing.periods[0].interrupted = true)],
  ['unlocated', (g) => (g.timing.periods[1] = { phase: 'operation', seconds: 3 })],
  ['incomplete', (g) => (g.timing.complete = false)],
  ['unfinished', (g) => (g.stop = 'stopped')],
  ['away', (g) => (g.timing.periods[2].phase = 'away')],
  [
    'roundOverlap',
    (g) => {
      g.timing.received = 19;
      g.timing.periods[0].span[0] = 19;
    },
  ],
]) {
  test('P7.6 固定回包练习拒绝不完整配对 · ' + reason, () => {
    const s = sample();
    change(s.goals[1]);
    const p = pair(s);
    assert.equal(p.pluginMinusManualSeconds, null);
    assert.equal(p.timingComparable, false);
    assert.equal(p.phaseDeltaSeconds, null);
    assert.ok(p.timingIssues.includes(reason), JSON.stringify(p.timingIssues));
  });
}
test('P7.6 无扩展的 P7.5 练习分段仍可复算，纠正次数和见题情况未知', () => {
  const s = sample(),
    p = pair(s);
  assert.equal(p.timingComparable, true);
  assert.deepEqual(p.timingIssues, []);
  assert.equal(p.pluginMinusManualSeconds, -12);
  assert.deepEqual(p.phaseDeltaSeconds, {
    preparation: -2,
    operation: -4,
    setupCorrection: -1,
    acceptance: -4,
    reviewCorrection: -1,
  });
  assert.equal(p.operations[0].corrections, null);
  assert.equal(p.operations[0].exposure, null);
  assert.equal(p.orderEffectPossible, true);
  assert.doesNotMatch(JSON.stringify(p), /privateLabel/);
});
test('P7.6 主动离席允许恢复同一阶段，返工次数不重复，推荐可先行', () => {
  const s = extended(),
    g = s.sheet.goals[0];
  g.timing.periods.splice(
    2,
    1,
    { phase: 'rework', span: [10, 10.2] },
    { phase: 'away', span: [10.2, 11.4] },
    { phase: 'rework', span: [11.4, 12] },
  );
  g.method = 'plugin';
  s.sheet.goals[1].method = 'manual';
  const p = pair(s);
  assert.equal(p.pluginMinusManualSeconds, 10.8);
  assert.equal(p.operations[0].corrections.checks, 1);
  assert.equal(p.operations[0].phaseSeconds.setupCorrection, 0.8);
});
test('P7.6 扩展记录分开统计字段、空值和处置，拒绝私有字段及错误归属', () => {
  const s = extended();
  const p = pair(s);
  assert.equal(p.operations[1].exposure, 'repeat');
  assert.equal(p.operations[0].materialVersion, 1);
  assert.deepEqual(p.operations[0].corrections, s.details[0].corrections);
  assert.equal(p.timingComparable, true);
  for (const mutate of [
    (x) => x.details.pop(),
    (x) => (x.details[0].goal = 'G1'),
    (x) => (x.details[1].exposure = 'private'),
    (x) => (x.details[0].corrections.model.text = 'private'),
    (x) => (x.details[1].corrections.checks = -1),
    (x) => (x.details[0].corrections.role.mismatch = 2),
    (x) => (x.details[1].corrections.disposition.accept = 1.5),
    (x) => (x.details[0].account = 'private'),
    (x) => (x.details[0].materialVersion = 'custom'),
    (x) => (x.sheet.goals[1].criteria = 'foreign'),
  ]) {
    const x = extended();
    mutate(x);
    assert.throws(() => pair(x));
  }
});
test('P7.6 纠正数量与实际返工段矛盾时隔离差值', () => {
  const x = extended();
  x.details[0].corrections.disposition.accept = 0;
  assert.equal(pair(x).timingComparable, false);
  assert.ok(pair(x).timingIssues.includes('corrections'));
});
test('P7.6 同一批练习跨题重叠拒绝，不将不同文件的独立时间轴串联', () => {
  const a = sample(),
    b = sample();
  b.goals.forEach((g, i) => {
    g.sample = 'other';
    g.id = 'B' + i;
    g.steps = ['T' + i];
    b.steps[i].id = 'T' + i;
  });
  const same = summarizeTrials({
    ...a,
    goals: [...a.goals, ...b.goals],
    steps: [...a.steps, ...b.steps],
  });
  assert.ok(same.pairs.every((p) => !p.timingComparable));
  const separate = combineTrials([a, b], { offsets: [0, 0] });
  assert.ok(separate.pairs.every((p) => p.timingComparable));
});
test('P7.6 旧表和扩展表混合合并不重复计入，同名样本按文件保留纠正统计', () => {
  const a = extended(),
    b = sample();
  assert.throws(() => combineTrials([a, b]), /相同/);
  b.goals[0].timing.periods[1].span[0]--;
  const r = combineTrials([b, a]);
  assert.equal(r.pairs[0].timingComparable, false);
  assert.equal(r.pairs[1].timingComparable, true);
  assert.equal(r.pairs[1].operations[0].corrections.model.empty, 1);
  assert.equal(r.pairs[0].operations[0].corrections, null);
  assert.doesNotMatch(JSON.stringify(r), /privateLabel/);
});
test('P7.6 compare 命令支持扩展与旧 v2，原文件不发生变化', (t) => {
  const box = sandbox();
  t.after(box.remove);
  const file = join(box.root, 'practice.json'),
    x = extended(),
    raw = JSON.stringify(x);
  writeFileSync(file, raw);
  const call = (...args) =>
    JSON.parse(
      execFileSync(process.execPath, ['bin/agent-rolecast.mjs', 'compare', ...args], {
        windowsHide: true,
        stdio: 'pipe',
      }),
    );
  assert.deepEqual(call(file), summarizeTrials(x));
  assert.equal(call('--merge', file, 'examples/trials-v2.json').pairs.length, 2);
  assert.equal(readFileSync(file, 'utf8'), raw);
});
