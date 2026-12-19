// Read the sealed result tables only. Do not execute candidates or open a role library.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { summarizeTrials } from '../review/trials.mjs';
import { combineTrials } from '../review/portfolio.mjs';
import { normalizeUsage, price, sum } from '../review/pricing.mjs';

const read = (path, hash) => {
  const text = readFileSync(new URL('../docs/' + path, import.meta.url), 'utf8');
  assert.equal(createHash('sha256').update(text).digest('hex'), hash, path);
  return text;
};
const base = 'experiments/abc-v1/';
const planHash = '712216f889b6ed6ceb2fdfbf66734a0be06378fbb057e7ffeea612a46056810b';
const protocol = JSON.parse(read(base + 'protocol.json', planHash));
const p6 = JSON.parse(
  read('evidence/p6-replay.json', '4bd15388850f347add3a82c29d5c5573695a7f1fd1870e2034e025082e7b91e5'),
);
read('evidence/p65-replay.json', 'e3d1da6912ed528f44d892f9c4ad576d6f7c7d10409a09f9585276fd647abf33');
const csvHash = [
  'e8720bccd5f30efb7a7d0a7ee2b30170cf74d50c0b5da3d6e80c2a110ce3a73d',
  '8f964b40ac8a5333ea18615b48164ba5693543ccca7fdcc69fafeef862e6cb4a',
  'fbe4ea53fae45161f4567ca917d095eae8c5226f26d6fa375ae23bb7112efa01',
  '9cf82fc4a72c740fe1e9f03dfcc92b9ea742be6a402270b9f7201ed5d1f9d4ca',
];
const sheet = { format: 'agent-rolecast/trials-v2', goals: [], steps: [] };
const threads = new Set(),
  misses = [];
let zero;
for (const [index, { group, evidence }] of p6.archives.entries()) {
  const folder = base + group + '-results/';
  const data = JSON.parse(read(folder + 'evidence.json', evidence));
  assert.equal(data.planSha256, planHash);
  assert.deepEqual(data.ratesPerMillion, protocol.ratesPerMillion);
  const [fields, ...rows] = read(folder + 'runs.csv', csvHash[index])
    .trim()
    .split(/\r?\n/)
    .map((r) => r.split(','));
  assert.equal(data.traces.length, rows.length);
  for (const [i, trace] of data.traces.entries()) {
    assert.equal(fields.length, rows[i].length);
    const row = Object.fromEntries(fields.map((k, j) => [k, rows[i][j]]));
    const n = sheet.steps.length + 1;
    const { id, block, arm, stage, thread, model, effort } = protocol.schedule[n - 1];
    assert.equal(trace.key, id);
    assert.equal(trace.seq, n);
    assert.equal(row.id, id);
    assert.equal(row.arm, arm);
    assert.equal(+row.thread, thread);
    assert.equal(trace.terminal, 'completed');
    assert.equal(row.accepted, 'true');
    assert.equal(row.first_pass, String(trace.first.firstPass));
    assert.equal(row.operator_active_s, '');
    const usage = normalizeUsage(trace.usage, 'codex');
    const cost = price(usage, protocol.ratesPerMillion[model]);
    assert.equal(cost, +row.credit_equiv);
    const at = Date.parse(row.submitted_utc);
    zero ??= at;
    const key = block + '-' + arm;
    threads.add(key + '-' + thread);
    let goal = sheet.goals.find((g) => g.id === key);
    if (!goal) {
      if (stage === 'S3') {
        const archive = data.packages[arm];
        assert.ok(Date.parse(archive.verified) > 0);
        assert.equal(archive.manifest.arm, arm);
        assert.equal(archive.controls.externalCalls, 0);
        assert.equal(Object.keys(archive.manifest.files).length, 6);
        for (const [file, hash] of Object.entries(archive.manifest.files)) {
          assert.match(file, /^[a-zA-Z0-9.-]+$/);
          read(folder + 'candidates/' + arm + '/' + file, hash);
        }
      }
      goal = {
        id: key,
        sample: block,
        phase: 'historical',
        host: 'codex',
        source: 'historical',
        method: arm,
        order: sheet.goals.filter((x) => x.sample === block).length + 1,
        criteria: 'abc-v1',
        steps: [],
        package: stage === 'S3' ? 'accepted' : 'none',
        stop: 'finished',
      };
      sheet.goals.push(goal);
    }
    if (!trace.first.firstPass) misses.push(n);
    goal.steps.push('S' + n);
    sheet.steps.push({
      id: 'S' + n,
      kind: 'agent',
      attempts: [
        {
          id: 'A' + n,
          sent: true,
          status: 'accepted',
          requests: null,
          unit: 'credits',
          steps: 1,
          measured: 1,
          tokens: usage.totalTokens,
          cacheRead: usage.cacheRead,
          cost,
          firstPass: trace.first.firstPass,
          reason: n === 5 ? 'format' : null,
          score: +row.score,
          reviewScore: +row.final_score,
          severe: +row.critical_errors > 0,
          route: { model, effort, entry: 'codex', speed: 'standard', rates: 'abc-v1' },
          wait: [(at - zero) / 1000, (Date.parse(row.ended_utc) - zero) / 1000],
          waitSeconds: +row.model_wait_s,
        },
      ],
    });
  }
}
const report = summarizeTrials(sheet);
const total = (key) => sum(report.groups.map((g) => g[key]));
assert.equal(threads.size, 23);
assert.deepEqual(misses, [5]);
assert.equal(report.groups.length, 3);
assert.equal(total('starts'), 30);
assert.equal(total('tokens'), p6.total.tokens);
assert.equal(total('cost'), p6.total.cost);
assert.equal(sum(report.groups.map((g) => g.time.waitSeconds)), p6.total.seconds);
for (const g of report.groups) {
  assert.equal(g.goals, 5);
  assert.equal(g.accepted, 5);
  assert.equal(g.first, g.method === 'C' ? 4 : 5);
  assert.equal(g.requests, null);
  assert.equal(g.time.activeSeconds, null);
  assert.equal(g.time.elapsedSeconds, null);
  assert.equal(g.results.filter((r) => r.package === 'accepted' && r.steps === 5).length, 1);
}
const output = {
  format: 'agent-rolecast/p74-replay-1',
  planHash,
  rounds: total('starts'),
  threads: threads.size,
  newCalls: 0,
  misses,
  tokens: total('tokens'),
  credits: total('cost'),
  waitSeconds: p6.total.seconds,
  report,
};
const dest = new URL('../docs/evidence/p74-replay.json', import.meta.url);
if (process.argv.includes('--write')) writeFileSync(dest, JSON.stringify(output, null, 2) + '\n');
else assert.deepEqual(JSON.parse(readFileSync(dest, 'utf8')), output);
console.log('PASS 冻结 30 轮 · 23 线程 · 每组 5 目标 · 第 5 轮修订 · 人工未知 · 新请求 0');
console.table(
  report.groups.map((g) => ({
    arm: g.method,
    accepted: g.accepted,
    first: g.first,
    credits: g.cost,
    each: g.costPerAccepted,
    wait: g.time.waitSeconds,
    union: g.time.waitUnionSeconds,
  })),
);

// P7.5 reads the same evidence as locally numbered, independent exports.
// Only this reconstruction knows their offsets. Keep the frozen P7.4 result unchanged.
const offsets = [];
const separate = sheet.goals.map((goal) => {
  const steps = structuredClone(sheet.steps.filter((s) => goal.steps.includes(s.id)));
  const offset = Math.min(...steps.flatMap((s) => s.attempts.map((a) => a.wait[0])));
  offsets.push(offset);
  let next = 0;
  for (const [i, s] of steps.entries()) {
    s.id = 'S' + (i + 1);
    for (const a of s.attempts) {
      a.id = 'A' + ++next;
      a.wait = a.wait.map((x) => Number((x - offset).toFixed(9)));
    }
  }
  const local = { ...goal, id: 'G1', sample: 'T1', steps: steps.map((s) => s.id) };
  return { format: sheet.format, goals: [local], steps };
});
assert.equal(separate.length, 15);
const aligned = combineTrials(separate, { offsets });
assert.deepEqual(aligned.groups, report.groups);
const independent = combineTrials(separate);
for (const [i, g] of independent.groups.entries()) {
  const original = report.groups[i];
  assert.deepEqual(
    [g.tokens, g.cost, g.time.waitSeconds],
    [original.tokens, original.cost, original.time.waitSeconds],
  );
  assert.equal(g.time.waitUnionSeconds, null);
  assert.equal(g.time.activeSeconds, null);
}
console.log('PASS P7.5 · 15 份从零计时的独立表 · 对齐后逐组还原 · 隐去原点时等待并集未知');
