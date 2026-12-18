// Only the pinned local P7.1 archive and disposable SQLite files are used.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isolated, repo } from '../p0/process.mjs';
import { Engine } from '../review/engine.mjs';
import { manual, permit, seed } from '../test/p71-helpers.mjs';

const archive = join(repo, '.p71', 'agent-rolecast-0.0.1-p7.1.tgz');
assert.equal(
  createHash('sha256').update(readFileSync(archive)).digest('hex'),
  '7f06b3ee3d5d69cf76b19adf5057e2dfcd06ac6cc7e9b0d14244b70b07385db1',
);
await isolated('p73-upgrade', async ({ home, cwd, env }) => {
  execFileSync('tar', ['-xzf', archive, '-C', home], { env, windowsHide: true });
  const old = (dir) => import(pathToFileURL(join(home, 'package', dir, 'engine.mjs')));
  const options = { home: join(home, 'store'), project: cwd };
  const { Engine: Legacy } = await old('review');
  let e = new Legacy(options);
  try {
    const input = {
      host: 'codex',
      draft: {
        goal: '原方案',
        tasks: [
          { id: 'A', method: 'manual', title: '已核对' },
          { id: 'B', title: '文档', dependsOn: ['A'], receiveFrom: [] },
          { id: 'C', title: '编写测试', kind: 'build', tools: ['test'] },
          { id: 'D', title: '执行回归测试', kind: 'build', tools: ['test'] },
        ],
      },
    };
    const id = e.create(input);
    manual(e, id, 'A', '旧人工记录');
    const b = permit(e, id, 'B'),
      c = permit(e, id, 'C'),
      d = permit(e, id, 'D');
    const before = e.view(id);
    const extra = e.create({
      host: 'codex',
      draft: { goal: '原对照', tasks: [{ id: 'Y', title: '文档' }] },
    });
    const row = e.view(extra).rows[0];
    const spec = {
      name: '旧自选',
      preference: 'balanced',
      assignments: [{ id: 'Y', role: row.ref, model: row.route.model, effort: row.route.effort }],
    };
    e.comparison(extra, 1, spec, e.comparison(extra, 1, spec).hash);
    e.close();
    e = new Engine(options);
    assert.deepEqual(e.view(extra).baseline, spec);
    assert.equal(e.comparison(extra, 1, spec).baseline, '我的方案');
    assert.deepEqual(e.view(id).approvals, before.approvals);
    assert.equal(e.view(id).rows[1].contract.format, 5);
    assert.match(e.view(id).rows[3].scopeIssue, /实测/);
    assert.ok(e.view(id).rows[2].workSummary.clarify);
    assert.throws(() => e.claim(id, 1, d), { code: 'PLAN_STALE' });
    assert.equal(e.view(id).runs.length, 0);
    const changed = e.view(id).source;
    changed.draft.tasks[3].verification = 'draft';
    const preview = e.revise(id, 1, changed);
    assert.deepEqual(
      preview.changes.map((x) => x.id),
      ['D'],
    );
    e.revise(id, 1, changed, preview.hash);
    assert.deepEqual(e.view(id).rows[0].manual, before.rows[0].manual);
    assert.equal(e.start(id, 2, b).inputs.length, 0);
    assert.equal(e.start(id, 2, c).state, 'completed');
    const fresh = permit(e, id, 'D');
    assert.equal(e.view(id).rows[3].contract.format, 6);
    const strict = e.create({
      host: 'codex',
      draft: {
        goal: '严格',
        tasks: [{ id: 'Y', title: '证据', delivery: { format: 'evidence', strictSections: true } }],
      },
    });
    const y = permit(e, strict, 'Y');
    e.close();
    e = new Legacy(options);
    assert.equal(e.view(id).rows[0].manual.result.text, '旧人工记录');
    assert.throws(() => e.claim(id, 2, fresh), { code: 'PLAN_STALE' });
    assert.throws(() => e.claim(strict, 1, y), { code: 'PLAN_STALE' });
    e.close();
    e = new Engine(options);
    assert.equal(e.start(id, 2, fresh).state, 'completed');
    assert.equal(e.view(strict).runs.length, 0);
    console.log('PASS P7.1 原对照、原人工验收和格式 5 许可保留，旧版明确实测被阻止，降级拒领两类格式 6');
  } finally {
    e.close();
  }
  for (const host of ['codex', 'dsh']) {
    const dsh = host === 'dsh',
      name = dsh ? 'DSHEngine' : 'CodexEngine';
    const LegacyType = (await old(host))[name];
    const Current = (await import('../' + host + '/engine.mjs'))[name];
    const profile = {
      account: 'unconnected',
      scope: 'fixture',
      binding: 'offline',
      provider: dsh ? 'deepseek-official' : 'openai',
      version: dsh ? '0.3.0-rc.3' : '0.179.0-alpha.5.1',
      models: [
        { model: dsh ? 'deepseek-flash' : 'gpt-6.2-sol', efforts: ['low', 'high'], context: 16384 },
      ],
    };
    const open = (Type) => {
      const db = new Type(options, profile);
      db.dispatch = db.runHost = () => assert.fail('禁止派遣');
      return db;
    };
    let db = open(LegacyType);
    try {
      const id = db.create({
        host,
        draft: {
          goal: '旧回执',
          tasks: [
            { id: 'X', kind: 'document', title: '文档' },
            { id: 'Y', title: '后续', dependsOn: ['X'], receiveFrom: ['X'] },
          ],
        },
      });
      seed(db, id);
      const p = permit(db, id, 'Y'),
        before = db.view(id);
      db.close();
      db = open(Current);
      const v = db.view(id);
      assert.deepEqual(v.runs, before.runs);
      assert.deepEqual(v.usage, before.usage);
      assert.deepEqual(v.approvals, before.approvals);
      const claim = db.claim(id, 1, p);
      assert.equal(db.validateClaim(claim.id, claim.key).facts[0].text, 'ok');
      db.revoke(id, 1, p);
      const standalone = db.create({
        host,
        draft: {
          goal: '新验证',
          tasks: [{ id: 'X', kind: 'build', title: '运行测试', verification: 'independent' }],
        },
      });
      const fresh = permit(db, standalone);
      db.close();
      db = open(LegacyType);
      assert.deepEqual(db.view(id).runs.at(-1), before.runs[0]);
      assert.throws(() => db.claim(standalone, 1, fresh), { code: 'PLAN_STALE' });
      assert.equal(db.view(standalone).runs.length, 0);
      console.log('PASS', host, 'P7.1 合成回执、用量与历史许可可复读，旧执行器不能领取新验证任务');
    } finally {
      db.close();
    }
  }
});
