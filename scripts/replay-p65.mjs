// Verify the frozen archives before loading their original local verification programs.
// Never run user drafts or contact an account. The frozen programs restrict execution to six reviewed hashes.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { usageDelta } from '../codex/turn.mjs';
import { checkDelivery, plan } from '../dist/planner/index.js';
import { normalizeUsage, price, sum } from '../review/pricing.mjs';
import { transferStats, excerpt, bytes } from '../review/context.mjs';
import { summarizeTime } from '../review/time.mjs';

const base = new URL('../docs/experiments/abc-v1/', import.meta.url);
const get = (f) => readFileSync(new URL(f, base), 'utf8');
const hash = (x) => createHash('sha256').update(x).digest('hex');
function verify(url) {
  const out = execFileSync(process.execPath, [fileURLToPath(url)], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 90000,
  });
  console.log(out.trim().split('\n').at(-1));
}
verify(new URL('./replay-p6.mjs', import.meta.url));
const original = JSON.parse(get('../../evidence/p6-replay.json')),
  protocol = JSON.parse(get('protocol.json'));
const pins = {
  s1: 'b49b1f4d2ad00fc3903caf1d7a5ee8f8a19a298b7aa72f2cee840c202de8f2b9',
  's2-migration': 'd03b6d39e4c6c54ea27c17d3b66e5e44f1ba572331d6ed393d3e081fca599aaa',
  's2-recovery': '3b3aaace173677b4f6126cb6b3aefca45d627af6f459a1cd871b04c6275bc10a',
  s3: '2b501d2e18a25dd05a4187b1dbceb88882a35c9fb97d625cdde5a5ca4d8d3984',
};
const rows = [],
  sample = [],
  snapshots = new Map();
for (const [group, pin] of Object.entries(pins)) {
  const root = group + '-results/',
    read = (f) => get(root + f);
  const sums = read('SHA256SUMS.txt');
  assert.equal(hash(sums), pin);
  const checked = new Set();
  for (const l of sums.trim().split(/\r?\n/)) {
    const [sha, f] = l.split('  ');
    assert.equal(hash(read(f)), sha, f);
    checked.add(f);
  }
  assert.ok(checked.has('verify.mjs'));
  verify(new URL(root + 'verify.mjs', base));
  const report = JSON.parse(read('evidence.json'));
  const [keys, ...data] = read('runs.csv')
    .trim()
    .split(/\r?\n/)
    .map((line) => line.split(','));
  for (const [i, t] of report.traces.entries()) {
    const o = original.runs[rows.length],
      { seq, step, arm, stage } = o;
    assert.equal(o.seq, t.seq);
    assert.equal(o.id, t.key);
    const csv = Object.fromEntries(keys.map((k, n) => [k, data[i][n]]));
    for (const field of ['operator_active_s', 'review_s', 'edit_s', 'switch_s', 'handoff_s'])
      assert.equal(csv[field], '');
    const thread = t.chargeGroup ?? seq,
      prior = snapshots.get(thread);
    const usage = prior ? usageDelta(t.snapshot, prior) : t.usage;
    assert.deepEqual(usage, t.usage);
    snapshots.set(thread, t.snapshot ?? t.usage);
    assert.equal(
      price(normalizeUsage(usage, 'codex'), protocol.ratesPerMillion[t.submitted.model]),
      o.measured.cost,
    );
    const input = JSON.parse(read('inputs/' + (t.snapshot ? arm + '-' : '') + step + '.json'));
    const facts = input.acceptedFacts;
    const transfer = transferStats(
      { context: prior ? { mode: 'reuse', reuse: { priorTokens: prior.totalTokens } } : undefined },
      facts,
    );
    assert.ok(!prior || !facts.length);
    if (stage === 'S3' && arm === 'C') {
      for (const f of facts.filter((f) => f.from === 'BUILD')) {
        // Deliberately keep all prose and the function. Proposed omission of the JSON tests requires explicit review.
        const lines = f.text.split(/\r?\n/),
          start = lines.indexOf('```json');
        const end = lines.indexOf('```', start + 1);
        assert.ok(start > 0 && end > start);
        const selected = lines.map((_, i) => i + 1).filter((x) => x <= start || x > end + 1);
        const text = excerpt(f.text, selected);
        sample.push({
          seq,
          sourceBytes: bytes(f.text),
          selectedBytes: bytes(text),
          reduction: bytes(f.text) - bytes(text),
          selected,
          estimateCredits: null,
        });
      }
    }
    const raw = read('outputs/' + (t.first.id ?? t.first.anonymous) + '.txt');
    assert.equal(hash(raw), t.answerSha256);
    const row = {
      seq,
      arm,
      stage,
      step,
      thread,
      started: true,
      first: true,
      waitSeconds: o.measured.seconds,
      transfer,
      tokens: usage.totalTokens,
      credits: o.measured.cost,
      assistantEditSeconds: csv.assistant_edit_elapsed_s ? Number(csv.assistant_edit_elapsed_s) : null,
      originalStructure: o.check.ok,
    };
    if (step === 'DESIGN' || step === 'BUILD') {
      const suite = stage === 'S3' ? 'revision' : 'counter',
        build = step === 'BUILD';
      const delivery = build
        ? {
            format: 'vectors',
            suite,
            minCases: suite === 'revision' ? 5 : 4,
            testProof: true,
            coverage: [
              'before',
              'after',
              'replay',
              ...(suite === 'counter' ? ['zero', 'negative'] : ['gap', 'older', 'crossId', 'position']),
            ],
          }
        : { format: 'diagnosis', minCases: suite === 'counter' ? 4 : 5 };
      const draft = structuredClone(protocol.rolecastDrafts[stage + '-' + csv.block]);
      const task = draft.tasks.find((x) => x.id === step);
      if (!build) task.kind = 'diagnose';
      task.delivery = delivery;
      const next = plan(draft, 'codex').rows.find((r) => r.id === step);
      assert.deepEqual(
        [next.route.model, next.route.effort],
        build ? protocol.codes.SM : protocol.codes.AH,
      );
      const checked = checkDelivery(delivery, raw);
      row.engineering = {
        route: next.route,
        ok: checked.ok,
        errors: checked.errors,
        warnings: checked.warnings,
      };
      if (build) {
        const fixed = JSON.parse(read('fixed.json'));
        assert.equal(checked.engineering.cases, t.tests.vectors);
        Object.assign(row.engineering, {
          vectors: checked.engineering,
          verifiedFrozenCode: {
            sha256: t.tests.pin,
            externalTransitions: fixed.tests.reduce((a, x) => a + x.events.length, 0),
            inputUnchanged: true,
            mutations: t.tests.mutationCount,
            totalMutations: fixed.faults.length,
          },
        });
      }
    }
    rows.push(row);
  }
}
const misses = rows.filter((r) => r.engineering && !r.engineering.ok).map((r) => r.seq);
const deltaTurns = rows.filter((x) => x.thread !== x.seq).map((x) => x.seq);
const total = summarizeTime([], rows);
assert.equal(rows.length, 30);
assert.deepEqual(misses, [11, 13, 15]);
assert.deepEqual(deltaTurns, [11, 23, 25, 27, 28, 29, 30]);
assert.equal(sum(rows.map((x) => x.tokens)), 70455);
assert.equal(sum(rows.map((x) => x.credits)), 20.5423075);
assert.equal(total.model.seconds, original.total.seconds);
assert.equal(total.loggedSeconds, null);
assert.equal(sample.length, 2);
const s3 = Object.fromEntries(
  [...'ABC'].map((arm) => {
    const a = rows.filter((x) => x.arm === arm && x.stage === 'S3');
    return [
      arm,
      {
        threads: new Set(a.map((x) => x.thread)).size,
        explicitFactBytes: sum(a.map((x) => x.transfer.submittedBytes)),
        waitSeconds: sum(a.map((x) => x.waitSeconds)),
        tokens: sum(a.map((x) => x.tokens)),
        credits: sum(a.map((x) => x.credits)),
      },
    ];
  }),
);
const evidence = {
  format: 'agent-rolecast/p6.5-replay-1',
  pins,
  count: rows.length,
  threads: snapshots.size,
  deltaTurns,
  original: original.total,
  total,
  s3,
  engineeringCoverageMisses: misses,
  excerptPreview: sample,
  newPaidCalls: 0,
  savings: null,
  note: 'Historical reply replay only. Carried facts count UTF-8 text sent explicitly. Reused history is not free. No measured human time or new outcome.',
  rows,
};
const dest = new URL('../docs/evidence/p65-replay.json', import.meta.url);
if (process.argv.includes('--write')) writeFileSync(dest, JSON.stringify(evidence, null, 2) + '\n');
else assert.deepEqual(JSON.parse(readFileSync(dest, 'utf8')), evidence);
console.log(
  'PASS P6.4/5',
  rows.length,
  'turns',
  snapshots.size,
  'threads, coverage gaps',
  misses,
  'excerpt bytes',
  sample.map((x) => x.reduction),
  'no new calls',
  s3,
);
