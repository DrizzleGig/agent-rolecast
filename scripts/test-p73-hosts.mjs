// Only disposable client profiles and local simulated providers.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { cp } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { isolated, repo } from '../p0/process.mjs';
import { lab } from '../p0/wire.mjs';
import { configure, exe, approved } from '../p0/codex.mjs';
import { manual, permit } from '../test/p71-helpers.mjs';

import { proofBinding } from '../review/engine.mjs';
const counted = process.argv.includes('--counted');
const strict = counted || process.argv.includes('--strict');
const records = strict || process.argv.includes('--records');
// Make the other adapter physically unavailable in each disposable plugin tree.
async function standalone(ctx, host) {
  const dir = join(ctx.home, 'standalone');
  for (const file of ['package.json', 'dist', 'bin', 'review', 'panel', ...(host ? [host] : [])])
    await cp(join(repo, file), join(dir, file), { recursive: true });
  const load = (path) => import(pathToFileURL(join(dir, path)));
  const { startPanel } = await load('review/server.mjs');
  const local = await startPanel({ home: join(ctx.home, 'preview'), project: ctx.cwd });
  try {
    assert.equal((await fetch(local.origin)).status, 200);
  } finally {
    await local.close();
  }
  if (host) return load(host + '/engine.mjs');
  console.log('PASS 双适配器均缺席时独立模拟面板可用');
}
await isolated('p73-offline', (ctx) => standalone(ctx));

const filter = process.argv.find((a) => a.startsWith('--host='))?.slice(7);
assert(!filter || ['codex', 'dsh'].includes(filter));
const failures = [];
for (const host of filter ? [filter] : ['codex', 'dsh']) {
  const codex = host === 'codex',
    model = codex ? approved.model : 'deepseek-flash';
  const payloads = [];
  await isolated('p73-' + host, (ctx) =>
    lab(
      codex ? 'responses' : 'messages',
      ({ rec, body }) => {
        payloads.push(JSON.stringify(body));
        return { replyModel: rec.model, text: records ? 'V4｜已提供｜回放检查=通过' : 'CHECKED' };
      },
      async (url, requests) => {
        assert.equal(new URL(url).hostname, '127.0.0.1');
        if (codex) await configure(ctx, url, { hooks: false, retries: 0 });
        const base = { home: join(ctx.home, 'ledger'), project: ctx.cwd };
        const { createCodexEngine, createDSHEngine } = await standalone(ctx, host);
        assert.equal(typeof (codex ? createDSHEngine : createCodexEngine), 'undefined');
        const e = codex
          ? await createCodexEngine({ ...base, fixture: ctx, executable: exe })
          : await createDSHEngine({
              ...base,
              fixture: { url },
              models: [model],
              provider: 'deepseek-official',
            });
        try {
          const original = new e.constructor(base, { ...e.profile, binding: 'synthetic-previous' });
          let id, previousPermit;
          try {
            const input = {
              host,
              draft: {
                goal: '复核',
                tasks: [
                  { id: 'P', title: '人工确认', method: 'manual' },
                  {
                    id: 'X',
                    kind: 'build',
                    title: '执行回归测试',
                    tools: ['test'],
                    verification: 'independent',
                    ...(records
                      ? {
                          delivery: {
                            format: 'text',
                            ...(strict ? { requirePass: true } : {}),
                            ...(counted ? { testTotal: 1 } : {}),
                            evidenceRecords: [
                              {
                                id: 'V4',
                                mode: 'provide',
                                ...(strict
                                  ? { check: { kind: 'result', subject: '回放检查', expect: '通过' } }
                                  : {}),
                              },
                            ],
                          },
                        }
                      : {}),
                    dependsOn: ['P'],
                    policy: { routes: { [host]: { model, effort: 'low' } } },
                  },
                ],
              },
            };
            id = original.create(input);
            manual(original, id, 'P', 'PRIVATE_P73_OLD');
            previousPermit = permit(original, id);
          } finally {
            original.close();
          }
          assert.throws(() => e.start(id, 1, previousPermit), { code: 'PLAN_STALE' });
          const blocked = e.create({
            host,
            draft: {
              goal: '无终端',
              tasks: [{ id: 'X', kind: 'build', title: '执行回归测试', tools: ['test'] }],
            },
          });
          assert.throws(() => permit(e, blocked));
          const preview = e.recoverDraft(id, 1, ['X']);
          const target = e.recoverDraft(id, 1, ['X'], preview.hash);
          assert.equal(e.view(target).approvals.length, 0);
          assert.equal(requests.length, 0);
          manual(e, target, 'P', 'P73_CURRENT_ONLY');
          const p = permit(e, target);
          const r = e.start(target, 1, p);
          await e.idle();
          const done = e.run(r.id);
          assert.equal(done.state, 'completed', done.reason);
          assert.equal(e.start(target, 1, p).id, r.id);
          assert.equal(requests.length, 1);
          assert.match(payloads[0], /P73_CURRENT_ONLY/);
          assert.doesNotMatch(payloads[0], /PRIVATE_P73_OLD|stage_file/);
          assert.match(payloads[0], /独立实测/);
          if (records) {
            assert.match(payloads[0], /必须提供记录 V4/);
            assert.equal(done.check.items[0].records[0].state, 'provided');
            const format = counted ? 11 : strict ? 10 : 8;
            assert.equal(e.view(target).rows[1].contract.format, format);
            console.log('PASS', host, '工作单格式', format, '进入隔离宿主，逐条记录和实测证明同时生效');
          }
          assert.throws(() => e.accept(target, 1, r.id, done.resultHash), { code: 'TEST_PROOF' });
          assert.equal(
            e.accept(target, 1, r.id, done.resultHash, {
              reason: 'pass',
              severe: false,
              ...(strict
                ? {
                    proof: {
                      binding: proofBinding(e.view(target).rows[1], 1, done),
                      status: 'passed',
                      inputs: 'unchanged',
                      scope: '隔离演练',
                      basis: '合成独立记录',
                      ...(counted ? { executed: 1, failed: 0, skipped: 0 } : {}),
                    },
                  }
                : { testRecord: '隔离演练，合成独立记录' }),
            }).state,
            'accepted',
          );
          assert.equal(e.view(target).budgetSummary.totals.tokens, 110);
          assert.equal(requests.length, 1);
          console.log(
            'PASS',
            host,
            e.profile.version,
            '旧许可与实测误派零请求，重建后重新验收、独立确认，1 个回环请求，无旧成果或自动重发',
          );
        } finally {
          await e.shutdown();
        }
      },
    ),
  ).catch((error) => {
    if (!process.argv.includes('--both')) throw error;
    console.error('FAIL', host, error.message);
    failures.push(error);
  });
}
if (failures.length) throw new AggregateError(failures, '宿主回环未通过');
