import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isolated, repo } from '../p0/process.mjs';
import { Engine } from '../review/engine.mjs';
import { trialClock } from '../review/time.mjs';
import { trialSheet } from '../panel/budget.mjs';
import { summarizeTrials } from '../review/trials.mjs';
import { accept, authorize } from '../test/review-helpers.mjs';

const file = join(repo, 'releases', '0.0.1-p7.3', 'agent-rolecast-0.0.1-p7.3.tgz');
assert.equal(
  createHash('sha256').update(readFileSync(file)).digest('hex'),
  '7e91bb11f778003ce5d272d3379f8a922fab16aa82d51f1a71043fcfe7f000df',
);
await isolated('p74-upgrade', async ({ cwd, home, env }) => {
  execFileSync('tar', ['-xzf', file, '-C', home], { env, windowsHide: true });
  const { Engine: Legacy } = await import(pathToFileURL(join(home, 'package', 'review', 'engine.mjs')));
  const args = { home: join(home, 'store'), project: cwd };
  const snapshot = (v) => [
    v.revision,
    v.tick,
    v.rows.map((x) => [x.state, x.stamp, x.permit]),
    v.approvals,
    v.usage,
    v.runs,
    v.journal,
  ];
  let e = new Legacy(args);
  try {
    const id = e.create({
      host: 'codex',
      draft: {
        goal: '旧版快照',
        tasks: [
          { id: 'X', title: '说明' },
          { id: 'Y', title: '补录' },
        ],
      },
    });
    const [x] = authorize(e, id, ['X']);
    accept(e, id, x);
    authorize(e, id, ['Y']);
    e.clock(id, 1, { action: 'log', phase: 'operation', seconds: 31, key: 'legacy' });
    const before = snapshot(e.view(id));
    e.close();
    e = new Engine(args);
    e.clock(id, 1, { action: 'mark', phase: 'received', key: 'received' });
    const v = e.view(id);
    assert.deepEqual(snapshot(v), before);
    const data = trialSheet(v, trialClock(e, v));
    const g = summarizeTrials(data).groups[0];
    assert.equal(g.time.manualSeconds, 31);
    assert.equal(g.accepted, 0);
    assert.equal(g.pending, 1);
    assert.equal(g.starts, 1);
    assert.deepEqual(snapshot(e.view(id)), before);
    e.close();
    e = new Legacy(args);
    assert.deepEqual(snapshot(e.view(id)), before);
    assert.equal(e.view(id).timing.summary.loggedSeconds, 31);
    console.log('PASS 已发布 P7.3 包 → 本版 → 原版 · 已验收、未用许可、回执、补录不变');
  } finally {
    e.close();
  }
});
