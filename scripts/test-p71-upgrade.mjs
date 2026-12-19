// Verify both directions with the actual frozen P6.5 package and temporary databases.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isolated, repo } from '../p0/process.mjs';
import { Engine } from '../review/engine.mjs';
import { maintain } from '../bin/ledger.mjs';
import { DSHEngine } from '../dsh/engine.mjs';
import { manual, permit, seed } from '../test/p71-helpers.mjs';
import { session } from '../test/review-helpers.mjs';

const archive = join(repo, '.p65', 'agent-rolecast-0.0.1-p6.5.tgz');
assert.equal(
  createHash('sha256').update(readFileSync(archive)).digest('hex'),
  '52eeabae480085292bcc767e89645234a16db0cfea3b076d6810f5df87502338',
);
await isolated('p71-upgrade', async ({ home, cwd, env }) => {
  execFileSync('tar', ['-xzf', archive, '-C', home], { env, windowsHide: true });
  const old = (dir) => import(pathToFileURL(join(home, 'package', dir, 'engine.mjs')));
  const { Engine: Legacy } = await old('review'),
    { DSHEngine: LegacyDSH } = await old('dsh');
  const options = { home: join(home, 'store'), project: cwd };
  const draft = {
    host: 'codex',
    draft: {
      goal: '旧方案',
      tasks: [
        { id: 'P', title: '人工', method: 'manual', writes: ['shared.md'] },
        { id: 'D', title: '文档', kind: 'document', writes: ['shared.md'] },
        { id: 'E', title: '独立项', kind: 'document' },
        { id: 'F', title: '旧依赖', kind: 'document', dependsOn: ['P'] },
      ],
    },
  };
  let e = new Legacy(options);
  try {
    const id = e.create(draft);
    const d = permit(e, id, 'D'),
      independent = permit(e, id, 'E'),
      f = permit(e, id, 'F');
    manual(e, id, 'P', 'OLD_PRIVATE');
    const before = e.view(id);
    const input = { ...draft, draft: { ...draft.draft, goal: '已领取旧任务' } };
    const held = e.create(input);
    manual(e, held, 'P', 'OLD_PRIVATE');
    const past = e.create({ ...draft, draft: { ...draft.draft, goal: '已完成旧任务' } });
    manual(e, past, 'P', 'OLD_PRIVATE');
    const done = e.start(past, 1, permit(e, past, 'D'));
    e.accept(past, 1, done.id, done.resultHash);
    const lease = e.claim(held, 1, permit(e, held, 'D'));
    const { report } = await maintain('check', { ledger: e.dir, target: 'p7.5' });
    assert.equal(report.canUpgrade, false);
    assert.ok(report.issues.some((x) => x.kind === 'scope' && x.plan === id && x.task === 'D'));
    assert.ok(report.issues.some((x) => x.kind === 'permit' && x.plan === id && x.task === 'E'));
    assert.ok(report.issues.some((x) => x.kind === 'unresolved' && x.ref === lease.id));
    e.close();
    e = new Engine(options);
    assert.throws(() => e.reserveSend(lease.id, lease.key), { code: 'PLAN_STALE' });
    assert.equal(e.run(lease.id).possiblySent, false);
    e.revoke(held, 1, e.run(lease.id).permit);
    assert.equal(e.view(past).rows[1].state, 'accepted');
    const change = e.view(past).source;
    change.draft.tasks[2].title = '独立编辑';
    const x = e.revise(past, 1, change);
    assert.deepEqual(x.locked, []);
    assert.deepEqual(
      x.changes.map((x) => x.id),
      ['E'],
    );
    assert.equal(e.reconcile(past, 1, done.id).resultHash, done.resultHash);
    assert.match(e.view(id).rows[1].scopeIssue, /排队/);
    assert.throws(() => e.claim(id, 1, d), { code: 'PLAN_STALE' });
    const v = e.revise(id, 1, before.source);
    assert.deepEqual(v.locked, []);
    assert.deepEqual(
      v.changes.map((x) => x.id),
      ['D'],
    );
    assert.deepEqual(v.changes[0].fields.find((x) => x.key === 'receiveFrom').before, ['P']);
    e.revise(id, 1, before.source, v.hash);
    const current = e.view(id);
    assert.deepEqual(current.rows[0].manual, before.rows[0].manual);
    assert.equal(current.rows[2].stamp, before.rows[2].stamp);
    assert.equal(current.rows[3].stamp, before.rows[3].stamp);
    assert.throws(() => e.claim(id, 2, d), { code: 'PLAN_STALE' });
    const fresh = permit(e, id, 'D');
    assert.equal(e.start(id, 2, independent).state, 'completed');
    assert.equal(e.start(id, 2, f).inputs[0].from, 'P');
    e.close();
    e = new Legacy(options);
    assert.throws(() => e.claim(id, 2, fresh), { code: 'PLAN_STALE' });
    e.close();
    e = new Engine(options);
    assert.deepEqual(e.start(id, 2, fresh).inputs, []);
    console.log('PASS P6.5 已验收、已领取、独立许可、旧依赖、重审及旧执行器拒绝格式 5');
  } finally {
    e.close();
  }
  // Paired before/after comparison. Each host and sample count uses a separate
  // provider scope. The only rows written by the new reader are ephemeral test data.
  for (const host of ['codex', 'dsh']) {
    const dsh = host === 'dsh';
    const LegacyType = dsh ? LegacyDSH : (await old('codex')).CodexEngine;
    const CurrentType = dsh ? DSHEngine : (await import('../codex/engine.mjs')).CodexEngine;
    const changes = [];
    for (let samples = 0; samples <= 3; samples++) {
      const user = 'offline-' + samples;
      const identity = {
        provider: dsh ? 'deepseek-official' : 'openai',
        version: dsh ? '0.3.0-rc.3' : '0.179.0-alpha.5.1',
        account: user,
        binding: user,
        scope: user,
        models: [
          { model: dsh ? 'deepseek-flash' : 'gpt-6.2-sol', efforts: ['low', 'high'], context: 16384 },
        ],
      };
      const reader = (Type) => {
        const v = new Type(options, identity);
        v.dispatch = v.runHost = () => assert.fail('禁止派遣');
        return v;
      };
      const source = (goal, tokenLine) => ({
        host,
        draft: {
          goal,
          tasks: [
            { id: 'A', method: 'manual', title: '上游' },
            { id: 'X', kind: 'document', title: '文档', dependsOn: ['A'] },
          ],
        },
        budget: { action: 'pause', tokenLine },
      });
      const first = reader(LegacyType),
        pairs = [];
      try {
        for (let i = 0; i < samples; i++) {
          const seedId = first.create(source('历史' + i, 50000));
          manual(first, seedId, 'A', 'a'.repeat(10));
          seed(first, seedId);
        }
        for (const bytes of [10, 8192])
          for (const limit of [500, 20000]) {
            const id = first.create(source('任务' + bytes, limit));
            manual(first, id, 'A', 'a'.repeat(bytes));
            const row = first.view(id).rows[1];
            pairs.push({ id, limit, bytes, old: row.estimate.high, paused: !!row.budgetPauses.length });
          }
      } finally {
        first.close();
      }
      const second = reader(CurrentType);
      try {
        for (const p of pairs) {
          const row = second.view(p.id).rows[1];
          assert.equal(row.estimate.history.samples, p.bytes === 10 ? samples : 0);
          assert.equal(!!row.budgetPauses.length, p.limit === 500);
          assert.equal(p.paused, p.limit === 500 && samples === 0);
          if (!p.paused && row.budgetPauses.length)
            changes.push([samples, p.bytes, p.old, row.estimate.high]);
        }
      } finally {
        second.close();
      }
    }
    assert.equal(changes.length, 6);
    console.log(
      'PASS',
      host,
      '16 组试算，新增暂停 6 组。样本量、字节、旧预留、新预留',
      JSON.stringify(changes),
    );
  }
  const profile = {
    provider: 'deepseek-official',
    version: '0.3.0-rc.3',
    account: 'offline',
    binding: 'upgrade',
    models: [{ model: 'deepseek-flash', efforts: ['low', 'high'], context: 16384 }],
  };
  const open = (Type) => {
    const e = new Type(options, profile);
    e.dispatch = e.runHost = () => assert.fail('禁止派遣');
    return e;
  };
  e = open(LegacyDSH);
  try {
    const make = (goal, bytes) => {
      const id = e.create({
        host: 'dsh',
        draft: {
          goal,
          tasks: [
            { id: 'A', method: 'manual', title: '上游' },
            { id: 'X', kind: 'document', title: '文档', dependsOn: ['A'] },
          ],
        },
        budget: { action: 'pause', tokenLine: 50000 },
      });
      manual(e, id, 'A', 'a'.repeat(bytes));
      return id;
    };
    seed(e, make('小样本', 10));
    const id = make('旧预留', 8192),
      p = permit(e, id);
    const claimed = make('旧预留已领取', 8192),
      lease = e.claim(claimed, 1, permit(e, claimed));
    const oldQuote = e.view(id).rows[1].estimate;
    assert.equal(oldQuote.high, 110);
    const { report } = await maintain('check', { ledger: e.dir, target: 'p7.5' });
    assert.ok(report.issues.some((x) => x.plan === id && x.kind === 'budget' && x.task === 'X'));
    assert.equal(report.canRehearse, false);
    e.close();
    e = open(DSHEngine);
    assert.deepEqual(e.view(id).rows[1].estimate, oldQuote);
    assert.match(e.view(id).rows[1].budgetPauses.join(''), /预留不足/);
    assert.throws(() => e.claim(id, 1, p), { code: 'BUDGET' });
    assert.throws(() => e.validateClaim(lease.id, lease.key), { code: 'BUDGET' });
    assert.equal(e.run(lease.id).possiblySent, false);
    e.revoke(claimed, 1, e.run(lease.id).permit);
    e.revoke(id, 1, p);
    const next = e.review(session, id, 1, ['X']);
    assert.equal(next.body.rows[0].estimate.history.samples, 0);
    const allowed = e.confirm(session, next.key, next.seal, false, true).permits[0].id;
    const run = e.claim(id, 1, allowed);
    assert.ok(e.run(run.id).reservation.tokens > 8192);
    console.log('PASS P6.5 旧低预留领取前与发送前均被拒绝，旧快照可查，重审恢复');
  } finally {
    e.close();
  }
});
