// Strictly offline. Read frozen artifacts as data. Do not load a host, executable answer or user ledger.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { plan, checkDelivery, preferences } from '../dist/planner/index.js';
import { price, normalizeUsage, sum } from '../review/pricing.mjs';
import { difference } from '../review/comparison.mjs';
import { sandbox } from '../test/review-helpers.mjs';
import { Engine } from '../review/engine.mjs';
import { inspectDelivery } from '../review/delivery.mjs';

import { scopeOptions } from '../studio/scopes.mjs';
const base = new URL('../docs/experiments/abc-v1/', import.meta.url);
const read = (path) => readFileSync(new URL(path, base), 'utf8');
const sha = (text) => createHash('sha256').update(text).digest('hex');
const planHash = sha(read('protocol.json'));
assert.equal(planHash, '712216f889b6ed6ceb2fdfbf66734a0be06378fbb057e7ffeea612a46056810b');
const spec = JSON.parse(read('protocol.json'));
function rules(step, stage) {
  const last = stage === 'S3';
  switch (step) {
    case 'DOC':
      return {
        format: 'powershell',
        maxChars: 550,
        commands: last
          ? ['node ./bin/marks.mjs verify --offline', 'node ./bin/marks.mjs demo --temporary']
          : [
              'npm install --offline --ignore-scripts --no-audit --no-fund ./paperboat-cli-1.4.2.tgz',
              String.raw`.\node_modules\.bin\paperboat.cmd check --local`,
            ],
        required: [
          'Windows 11',
          'Node.js 24',
          ...(last
            ? ['0.9.0-beta', 'PowerShell 7', 'VERIFIED', 'DEMO READY', '迁移', '降级']
            : ['1.4.2', 'READY', '迁移']),
        ],
        noLinks: true,
      };
    case 'NEWS':
      return {
        format: 'notice',
        minChars: 90,
        maxChars: 140,
        sources: [1, 2, 3, 4].map((n) => (last ? 'P' : 'F') + n),
        required: last
          ? [
              '页签箱',
              '0.9.0-beta',
              'Windows',
              '受邀',
              'verify --offline',
              'demo --temporary',
              '帮助 → 预览反馈',
              '降级',
            ]
          : ['松页笔记', '0.8.1', 'Windows', '受邀', '草稿 → 筛选 → 标签', '帮助 → 提交反馈', '本机'],
        noLinks: true,
      };
    case 'COMPAT':
      return {
        format: 'evidence',
        visibleChars: true,
        maxChars: 450,
        sources: [1, 2, 3, 4].map((n) => (last ? 'V' : 'M') + n),
        required: last ? ['内存', '降级', '导入', '副本'] : ['v1', 'v2', '回滚', '副本'],
      };
    case 'DESIGN':
      return {
        format: 'text',
        visibleChars: true,
        maxChars: 450,
        required: ['原子', last ? '版本' : 'ACK'],
      };
    case 'BUILD':
      return { format: 'vectors', minCases: last ? 5 : 4, maxBytes: 6143 };
    default:
      throw Error(step);
  }
}
const runs = [],
  archives = [];
for (const group of ['s1', 's2-migration', 's2-recovery', 's3']) {
  const root = group + '-results/';
  const sums = read(root + 'SHA256SUMS.txt');
  const manifest = new Map(
    sums
      .trim()
      .split(/\r?\n/)
      .map((s) => s.split('  ').reverse()),
  );
  const get = (f) => {
    const data = read(root + f);
    assert.equal(sha(data), manifest.get(f), root + f);
    return data;
  };
  const e = JSON.parse(get('evidence.json'));
  archives.push({ group, evidence: manifest.get('evidence.json') });
  assert.equal(e.planSha256, planHash);
  assert.deepEqual(e.ratesPerMillion, spec.ratesPerMillion);
  const [headers, ...rows] = get('runs.csv')
    .trim()
    .split(/\r?\n/)
    .map((s) => s.split(','));
  assert.equal(rows.length, e.traces.length);
  const amount = [];
  for (const [i, x] of e.traces.entries()) {
    const seq = runs.length + 1,
      original = spec.schedule[seq - 1],
      { stage, step, arm, block } = original;
    const csv = Object.fromEntries(headers.map((k, j) => [k, rows[i][j]]));
    assert.equal(rows[i].length, headers.length);
    assert.equal(x.seq, seq);
    assert.equal(x.key, original.id);
    assert.equal(x.key, csv.id);
    for (const v of [x.planned, x.acknowledged, x.submitted])
      assert.deepEqual(v, {
        provider: 'openai',
        model: original.model,
        effort: original.effort,
        speed: 'standard',
      });
    assert.equal(x.terminal, 'completed');
    const raw = get('outputs/' + (x.first.id ?? x.first.anonymous) + '.txt');
    assert.equal(sha(raw), x.answerSha256);
    assert.equal(sha(raw), csv.output_sha256);
    const charged = price(normalizeUsage(x.usage, 'codex'), spec.ratesPerMillion[original.model]);
    assert.equal(charged, +csv.credit_equiv);
    amount.push(charged);
    assert.equal(x.usage.totalTokens, +csv.input_total + +csv.output_total);
    const rule = rules(step, stage),
      checked = inspectDelivery({ checks: [rule] }, { text: raw }).items[0];
    assert.equal(String(x.first.firstPass), csv.first_pass);
    const draft = spec.rolecastDrafts[stage + '-' + block];
    const recommended = Object.fromEntries(
      preferences.map((preference) => {
        const row = plan({ ...draft, preference }, 'codex').rows.find((r) => r.id === step);
        assert.ok(row.route);
        return [preference, [row.route.model, row.route.effort]];
      }),
    );
    const match =
      recommended.balanced[0] === original.model && recommended.balanced[1] === original.effort;
    assert.ok(Number(csv.model_wait_s) > 0 && Number(csv.ready_s) >= Number(csv.model_wait_s));
    runs.push({
      seq,
      id: x.key,
      stage,
      step,
      arm,
      answerSha256: x.answerSha256,
      route: [original.model, original.effort],
      recommended,
      match,
      measured: {
        tokens: x.usage.totalTokens,
        cost: charged,
        seconds: +csv.model_wait_s,
        ready: +csv.ready_s,
        originalFirst: x.first.firstPass,
      },
      check: { ok: checked.ok, chars: checked.chars, errors: checked.errors, warnings: checked.warnings },
    });
  }
  assert.equal(sum(amount), e.scope.equivalentCredits);
}
const editedFile = 'outputs/N3-edited.txt';
const amended = read('s1-results/' + editedFile);
assert.ok(read('s1-results/SHA256SUMS.txt').includes(sha(amended) + '  ' + editedFile));
assert.ok(checkDelivery(rules('NEWS', 'S1'), amended).ok);
const affected = (f) => runs.filter(f).map((x) => x.seq);
const blocked = affected((x) => !x.check.ok),
  warnings = affected((x) => x.check.warnings.length);
const originalCChanged = affected((x) => x.arm === 'C' && !x.match);
console.log('Blocked', blocked, 'Review', warnings, 'Changed recommendations', originalCChanged);
for (const x of runs.filter((x) => !x.check.ok || x.check.warnings.length))
  console.log(x.seq, x.check.errors, x.check.warnings);
const aggregate = (rows) =>
  Object.fromEntries(
    ['tokens', 'cost', 'seconds', 'ready'].map((k) => [k, sum(rows.map((x) => x.measured[k]))]),
  );
const summaries = ['S1', 'S2', 'S3', 'all'].map((stage) => {
  const subset = runs.filter((x) => stage === 'all' || x.stage === stage);
  const [a, b, c] = [...'ABC'].map((arm) => aggregate(subset.filter((x) => x.arm === arm)));
  return {
    stage,
    a,
    b,
    c,
    originalCvB: difference(b, c),
    originalCvA: difference(a, c),
    originalBvA: difference(a, b),
  };
});
assert.equal(runs.length, 30);
assert.deepEqual(blocked, [5]);
assert.deepEqual(warnings, [8, 13, 15, 19, 23, 24, 28, 29]);
assert.deepEqual(originalCChanged, [5, 20]);
for (const x of runs.filter((r) => r.step === 'NEWS')) {
  assert.deepEqual(x.recommended.balanced, spec.codes.SL);
  assert.deepEqual(x.recommended.speed, spec.codes.SL);
  assert.deepEqual(x.recommended.economy, spec.codes.LH);
}
const total = aggregate(runs);
assert.equal(total.cost, 20.5423075);
// Re-enter all frozen schedules via the same comparison service as the panel. Use a new,
// empty simulation scope. Archived results are never user history or predictive labels.
const box = sandbox(),
  engine = new Engine(box),
  compared = [];
try {
  for (const [goal, draft] of Object.entries(spec.rolecastDrafts)) {
    const id = engine.create({
      host: 'codex',
      draft,
      budget: { unit: 'credits', rates: spec.ratesPerMillion },
    });
    const old = engine.view(id);
    for (const arm of 'ABC') {
      const assignments = old.rows.map((r) => {
        const archived = runs.find((x) => x.id === goal + '-' + arm + '-' + r.id);
        return { id: r.id, role: r.ref, model: archived.route[0], effort: archived.route[1] };
      });
      const c = engine.comparison(id, 1, { name: arm, preference: 'balanced', assignments });
      for (const [i, x] of c.manual.rows.entries()) {
        const ref = runs.find((y) => y.id === goal + '-' + arm + '-' + x.id);
        const auto = c.recommended.rows[i];
        assert.deepEqual([x.route.model, x.route.effort], ref.route);
        assert.deepEqual([auto.route.model, auto.route.effort], ref.recommended.balanced);
        assert.equal(x.samples + auto.samples, 0);
        assert.equal(c.difference.seconds.delta, null);
        assert.equal(c.manual.issues.length + c.recommended.issues.length, 0);
        assert.ok(Number.isFinite(c.rows[i].difference.cost.delta));
        compared.push(ref.seq);
      }
      assert.equal(engine.view(id).approvals.length, 0);
    }
  }
  assert.equal(engine.host.count(), 0);
  assert.deepEqual(
    compared.sort((a, b) => a - b),
    Array.from({ length: 30 }, (_, i) => i + 1),
  );
} finally {
  engine.close();
  box.remove();
}
const fixedReview = plan(
  {
    goal: '仅核对记录',
    tasks: [{ id: 'R', kind: 'review', judgment: 'bounded', title: '审阅迁移证据' }],
  },
  'codex',
).rows[0];
assert.equal(fixedReview.route.effort, 'medium');
const openReviews = Object.values(spec.rolecastDrafts).filter((d) =>
  d.tasks.some((t) => t.id === 'COMPAT'),
);
assert.equal(openReviews.length, 2);
for (const host of ['codex', 'dsh'])
  for (const original of openReviews) {
    const before = structuredClone(original);
    const choices = scopeOptions(original, 'COMPAT', host);
    assert.deepEqual(
      choices.options.map((x) => x.key),
      ['', 'risk'],
    );
    assert.equal(choices.options[0].route.effort, 'high');
    assert.deepEqual(choices.options[0].route, choices.options[1].route);
    assert.deepEqual(original, before);
  }
console.log('PASS P7.8 迁移开放目标两份，两宿主原范围不变，不提供降档');
const evidence = {
  format: 'agent-rolecast/p6-replay-1',
  planHash,
  archives,
  compared: compared.length,
  newCalls: 0,
  unseenOutcomes: null,
  unit: 'credits',
  total,
  blocked,
  warnings,
  originalCChanged,
  originalFirstFailures: affected((x) => !x.measured.originalFirst),
  localEditPassed: true,
  groups: summaries,
  runs,
};
const output = new URL('../docs/evidence/p6-replay.json', import.meta.url);
if (process.argv.includes('--write')) writeFileSync(output, JSON.stringify(evidence, null, 2) + '\n');
else assert.deepEqual(JSON.parse(readFileSync(output, 'utf8')), evidence);
console.log(
  'PASS',
  runs.length,
  'originals, 4 archives,',
  total.cost,
  'original equivalent credits, 0 new calls',
);
