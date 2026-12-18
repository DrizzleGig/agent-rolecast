// Disposable homes and loopback providers only. No real user configuration or rates.
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { isolated } from '../p0/process.mjs';
import { lab } from '../p0/wire.mjs';
import { configure, exe, approved } from '../p0/codex.mjs';
import { createCodexEngine } from '../codex/engine.mjs';
import { createDSHEngine } from '../dsh/engine.mjs';
import { token } from '../review/contract.mjs';

for (const host of ['codex', 'dsh']) {
  const codex = host === 'codex',
    model = codex ? approved.model : 'deepseek-flash';
  const payloads = [];
  await isolated('p65-' + host, (ctx) =>
    lab(
      codex ? 'responses' : 'messages',
      ({ n, rec, body }) => {
        payloads.push(JSON.stringify(body));
        return { replyModel: rec.model, text: n % 2 ? 'CHECKED_RESULT\nOMITTED_LINE' : 'DOWNSTREAM' };
      },
      async (url, requests) => {
        assert.equal(new URL(url).hostname, '127.0.0.1');
        if (codex) await configure(ctx, url, { hooks: false, retries: 0 });
        const base = { home: join(ctx.home, 'store'), project: ctx.cwd };
        let time = Date.now();
        const e = codex
          ? await createCodexEngine({ ...base, fixture: ctx, executable: exe, now: () => time })
          : await createDSHEngine({
              ...base,
              fixture: { url },
              models: [model],
              provider: 'deepseek-official',
            });
        try {
          const user = token();
          for (const mode of codex ? ['reuse', 'excerpt'] : ['excerpt']) {
            const reuse = mode === 'reuse',
              start = requests.length;
            const draft = {
              goal: '本机试验 ' + mode,
              tasks: ['A', 'B'].map((id, i) => ({
                id,
                title: '收集依据 ' + id,
                kind: 'document',
                dependsOn: i ? ['A'] : [],
                policy: { routes: { [host]: { model, effort: 'low' } } },
              })),
            };
            const input = {
              draft,
              host,
              budget: { startLimit: 2, ...(codex ? {} : { requestLimit: 2 }) },
              context: reuse ? { A: { mode: 'keep' } } : {},
            };
            const id = e.create(input);
            const invoke = async (rev, task) => {
              const ticket = e.review(user, id, rev, [task]);
              const permit = e.confirm(user, ticket.key, ticket.seal, false, true, true).permits[0];
              const run = e.start(id, rev, permit.id);
              await e.idle();
              const done = e.run(run.id);
              assert.equal(
                done.state,
                'completed',
                JSON.stringify([done.reason, done.codex?.usage, done.codex?.deviation]),
              );
              assert.equal(e.start(id, rev, permit.id).id, run.id);
              assert.equal(e.reconcile(id, rev, run.id).resultHash, done.resultHash);
              e.accept(id, rev, run.id, done.resultHash);
              return done;
            };
            const root = await invoke(1, 'A');
            input.context.B = reuse ? { mode } : { mode, excerpts: [{ from: 'A', lines: [1] }] };
            const p = e.revise(id, 1, input);
            assert.deepEqual(p.locked, []);
            e.revise(id, 1, input, p.hash);
            const child = await invoke(2, 'B');
            assert.equal(requests.length, start + 2);
            assert.ok(requests.every((x) => x.model === model && x.effort === 'low'));
            assert.equal(e.view(id).budgetSummary.totals.tokens, 220);
            assert.equal(child.transfer.mode, mode);
            assert.ok(payloads.at(-1).includes('CHECKED_RESULT'));
            if (reuse) {
              assert.equal(child.codex.threadId, root.codex.threadId);
              assert.notEqual(child.codex.turnId, root.codex.turnId);
              assert.equal(child.codex.cumulative.totalTokens, 220);
              assert.equal(child.codex.usage.totalTokens, 110);
              assert.equal((payloads.at(-1).match(/CHECKED_RESULT/g) ?? []).length, 1);
              assert.equal(e.sessions.size, 0);
            } else {
              assert.ok(!payloads.at(-1).includes('OMITTED_LINE'));
              assert.ok(child.transfer.excerptReduction > 0);
              if (codex) assert.notEqual(root.codex.threadId, child.codex.threadId);
            }
            console.log(
              'PASS',
              host,
              mode,
              e.view(id).host.version,
              requests.length - start,
              'requests, 220 synthetic tokens, no resend',
              child.transfer,
            );
          }
          if (codex) {
            const id = e.create({
              host,
              context: { A: { mode: 'keep' } },
              draft: {
                goal: '拒绝过期复用',
                tasks: ['A', 'B'].map((id, i) => ({
                  id,
                  title: '文档',
                  kind: 'document',
                  dependsOn: i ? ['A'] : [],
                  policy: { routes: { codex: { model, effort: 'low' } } },
                })),
              },
            });
            function authorize(rev, task) {
              const ticket = e.review(user, id, rev, [task]);
              return e.confirm(user, ticket.key, ticket.seal, false, true, true).permits[0].id;
            }
            const run = e.start(id, 1, authorize(1, 'A'));
            await e.idle();
            e.accept(id, 1, run.id, e.run(run.id).resultHash);
            const next = e.view(id).source;
            next.context.B = { mode: 'reuse' };
            const p = e.revise(id, 1, next);
            e.revise(id, 1, next, p.hash);
            const permit = authorize(2, 'B');
            const seen = requests.length;
            time += 300001;
            assert.throws(() => e.start(id, 2, permit), { code: 'CONTEXT' });
            assert.equal(e.view(id).rows[1].state, 'approved');
            assert.equal(e.view(id).runs.length, 1);
            assert.equal(requests.length, seen);
            console.log('PASS expired Codex thread blocked before claim, no fallback');
          }
        } finally {
          await e.shutdown();
        }
      },
    ),
  );
}
