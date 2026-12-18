import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { sandbox } from './review-helpers.mjs';
import { template, compare } from '../bin/compare.mjs';

test('A/B/C independent calibration and holdout, count goals, all attempts and missing coverage', () => {
  const row = {
    accepted: true,
    firstPass: true,
    severe: 0,
    approvals: 1,
    tokens: 1000,
    cacheRead: 20,
    cost: 2,
    editMinutes: 4,
    elapsedMinutes: 10,
  };
  const data = template();
  data.unit = 'credits';
  for (const c of data.cases) for (const r of c.runs) r.result = { ...row };
  Object.assign(data.cases[0].runs[0].result, { accepted: false, firstPass: false, severe: 1 });
  data.cases[0].runs[1].result.cost = null;
  const [a, b, c, d] = compare(data).groups;
  assert.equal(a.goals, 6);
  assert.equal(a.accepted, 5);
  assert.equal(a.tokens.perAccepted, 1200);
  assert.equal(a.cost.perAccepted, 12 / 5);
  assert.equal(b.cost.perAccepted, null);
  assert.equal(b.cost.coverage, 5);
  assert.equal(c.tokens.total, 6000);
  assert.equal(c.severe, 0);
  assert.equal(d.firstPassed, 6);
  assert.throws(() => compare({ ...data, unit: 'subscription' }));
  data.cases[0].runs[0].result = null;
  assert.throws(() => compare(data));
  assert.ok(compare(template()).groups.every((x) => x.goals === 0 && x.tokens.total === null));
});
test('offline diagnostics detect command collisions without disclosing project paths or config', (t) => {
  const box = sandbox();
  t.after(box.remove);
  const dir = join(box.project, 'node_modules', 'agent-beat');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'package.json');
  const args = [
    'bin/agent-rolecast.mjs',
    'doctor',
    '--json',
    '--home',
    box.home,
    '--project',
    box.project,
  ];
  const clean = execFileSync(process.execPath, args, { encoding: 'utf8' });
  assert.ok(!clean.includes(box.root));
  assert.equal(JSON.parse(clean).ok, true);
  writeFileSync(file, JSON.stringify({ name: 'agent-beat', bin: { 'agent-rolecast': 'private-path' } }));
  const bad = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.equal(bad.status, 2);
  assert.equal(JSON.parse(bad.stdout).checks.find((x) => x.id === 'commands').status, 'error');
  assert.doesNotMatch(bad.stdout, /private-path/);
});

test('six scenarios, both hosts, distinct calibration and holdout inputs, no model calls', async (t) => {
  const { Engine } = await import('../review/engine.mjs');
  const box = sandbox(),
    e = new Engine(box);
  t.after(() => {
    e.close();
    box.remove();
  });
  for (const host of ['codex', 'dsh'])
    for (const { key, phase, input, criteria } of template().cases) {
      const pause = key === 'blocked' && phase === 'holdout';
      const task = {
        readme: { kind: 'document', judgment: 'fixed' },
        migration: { kind: 'document', conflicts: [criteria] },
        recovery: { kind: 'build', judgment: 'open', impact: 'high' },
        outreach: { kind: 'outreach', judgment: 'fixed' },
        package: {
          kind: 'verify',
          method: 'script',
          checklist: '已审核的本地核包清单',
          tools: ['verify'],
        },
        blocked: {
          kind: 'document',
          ...(pause ? {} : { policy: { routes: { [host]: { model: 'unlisted' } } } }),
        },
      }[key];
      const id = e.create({
        host,
        draft: { goal: input, tasks: [{ id: 'T', title: input, acceptance: criteria, ...task }] },
        ...(pause ? { budget: { tokenLine: 1, action: 'pause' } } : {}),
      });
      const v = e.view(id),
        r = v.rows[0];
      assert.equal(v.runs.length, 0);
      assert.equal(v.approvals.length, 0);
      if (pause) assert.deepEqual(v.budgetSummary.paused, ['T']);
      else if (key === 'migration' || key === 'blocked') {
        assert.equal(r.route, null);
        assert.ok(r.contract.blocked.length);
      } else if (key === 'package') {
        assert.equal(r.estimate.tokens, 0);
        assert.equal(v.budgetSummary.forecast.starts, 0);
      } else {
        assert.equal(r.contract.method, 'agent');
        assert.ok(r.estimate.tokens > 0);
        if (key === 'readme') assert.equal(r.route.effort, 'low');
        if (key === 'recovery') assert.equal(r.route.effort, 'high');
      }
    }
});
