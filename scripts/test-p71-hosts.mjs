// Only disposable client profiles and local simulated providers.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { isolated } from '../p0/process.mjs';
import { lab } from '../p0/wire.mjs';
import { configure, exe, approved } from '../p0/codex.mjs';
import { createCodexEngine } from '../codex/engine.mjs';
import { createDSHEngine } from '../dsh/engine.mjs';
import { manual, permit } from '../test/p71-helpers.mjs';

for (const host of ['codex', 'dsh']) {
  const codex = host === 'codex',
    model = codex ? approved.model : 'deepseek-flash';
  const payloads = [];
  await isolated('p71-' + host, (ctx) =>
    lab(
      codex ? 'responses' : 'messages',
      ({ rec, body }) => {
        payloads.push(JSON.stringify(body));
        return { replyModel: rec.model, text: 'CHECKED' };
      },
      async (url, requests) => {
        assert.equal(new URL(url).hostname, '127.0.0.1');
        if (codex) await configure(ctx, url, { hooks: false, retries: 0 });
        const base = { home: join(ctx.home, 'ledger'), project: ctx.cwd };
        const e = codex
          ? await createCodexEngine({ ...base, fixture: ctx, executable: exe })
          : await createDSHEngine({
              ...base,
              fixture: { url },
              models: [model],
              provider: 'deepseek-official',
            });
        try {
          const create = (label, scope, shared, budget = {}) =>
            e.create({
              host,
              budget,
              draft: {
                goal: '本机复验 ' + label,
                tasks: [
                  { id: 'P', title: '排队', method: 'manual', writes: ['shared.md'] },
                  {
                    id: 'X',
                    title: '撰写说明',
                    kind: 'document',
                    policy: { routes: { [host]: { model, effort: 'low' } } },
                    ...(shared ? { writes: ['shared.md'] } : {}),
                    ...scope,
                  },
                ],
              },
            });
          async function run(id) {
            const p = permit(e, id);
            const r = e.start(id, 1, p);
            await e.idle();
            const done = e.run(r.id);
            assert.equal(done.state, 'completed', done.reason);
            assert.equal(e.start(id, 1, p).id, r.id);
            return done;
          }
          for (const [name, scope, count] of [
            ['overlap', {}, 0],
            ['none', { dependsOn: ['P'], receiveFrom: [] }, 0],
            ['explicit', { dependsOn: ['P'], receiveFrom: ['P'] }, 1],
          ]) {
            const id = create(name, scope, true);
            const before = requests.length;
            manual(e, id, 'P', 'P71_UNIQUE_ORIGIN');
            const done = await run(id);
            assert.equal(requests.length, before + 1);
            assert.equal((payloads.at(-1).match(/P71_UNIQUE_ORIGIN/g) ?? []).length, count);
            assert.equal(done.inputs.length, count);
            assert.equal(done.transfer.submittedBytes, count * Buffer.byteLength('P71_UNIQUE_ORIGIN'));
          }
          const short = create('small', { dependsOn: ['P'] }, false);
          manual(e, short, 'P', 'a'.repeat(10));
          const result = await run(short);
          e.accept(short, 1, result.id, result.resultHash);
          assert.equal(e.view(short).budgetSummary.totals.tokens, 110);
          const big = create('big', { dependsOn: ['P'] }, false, { action: 'pause', tokenLine: 500 });
          manual(e, big, 'P', 'b'.repeat(8192));
          const p = permit(e, big);
          assert.throws(() => e.start(big, 1, p), { code: 'BUDGET' });
          await e.idle();
          assert.equal(e.view(big).runs.length, 0);
          assert.equal(requests.length, 4);
          console.log(
            'PASS',
            host,
            e.view(big).host.version,
            '4 个回环请求，排队与空接收均无摘要，明确接收一次，8 KiB 超线零发送',
          );
        } finally {
          await e.shutdown();
        }
      },
    ),
  );
}
