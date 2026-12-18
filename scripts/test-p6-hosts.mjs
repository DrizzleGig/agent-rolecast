// Installed clients in disposable homes. Only synthetic loopback providers are allowed.
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { isolated } from '../p0/process.mjs';
import { lab } from '../p0/wire.mjs';
import { configure, exe, approved } from '../p0/codex.mjs';
import { createCodexEngine } from '../codex/engine.mjs';
import { createDSHEngine } from '../dsh/engine.mjs';
import { token } from '../review/contract.mjs';

const body = '受邀预览\n仅限本机\n依据 F1 F2';
for (const host of ['codex', 'dsh']) {
  const codex = host === 'codex',
    model = codex ? approved.model : 'deepseek-flash';
  await isolated('p6-' + host, (ctx) =>
    lab(
      codex ? 'responses' : 'messages',
      ({ n, rec }) => ({ replyModel: rec.model, text: n === 1 ? body + '\n附注' : body }),
      async (url, requests) => {
        assert.equal(new URL(url).hostname, '127.0.0.1');
        if (codex) await configure(ctx, url, { hooks: false, retries: 0 });
        const base = { home: join(ctx.home, 'store'), project: ctx.cwd };
        const e = codex
          ? await createCodexEngine({ ...base, fixture: ctx, executable: exe })
          : await createDSHEngine({
              ...base,
              fixture: { url },
              models: [model],
              provider: 'deepseek-official',
            });
        try {
          const id = e.create({
            host,
            draft: {
              goal: '本地格式检查',
              tasks: ['A', 'B'].map((id) => ({
                id,
                title: '核对预览公告',
                kind: 'outreach',
                policy: { routes: { [host]: { model, effort: 'low' } } },
                delivery: { format: 'notice', required: ['本机'], sources: ['F1', 'F2'] },
              })),
            },
            budget: { startLimit: 2, ...(codex ? {} : { requestLimit: 2 }) },
          });
          const spec = {
            name: '本地对照',
            preference: 'speed',
            assignments: e.view(id).rows.map((x) => ({ id: x.id, role: x.ref, model, effort: 'low' })),
          };
          const result = e.comparison(id, 1, spec);
          assert.equal(result.recommended.rows[0].requestLimit, codex ? null : 4);
          const actor = token(),
            review = e.review(actor, id, 1, ['A', 'B']);
          const { permits } = e.confirm(actor, review.key, review.seal, false, true);
          assert.equal(requests.length, 0);
          for (const [i, p] of permits.entries()) {
            const r = e.start(id, 1, p.id);
            await e.idle();
            const done = e.run(r.id);
            assert.equal(done.state, 'completed', done.reason);
            assert.equal(done.check.ok, i === 1);
            assert.equal(e.reconcile(id, 1, r.id).resultHash, done.resultHash);
            assert.equal(e.start(id, 1, p.id).id, r.id);
            if (i === 0)
              assert.throws(() => e.accept(id, 1, r.id, done.resultHash), { code: 'DELIVERY' });
            else assert.equal(e.accept(id, 1, r.id, done.resultHash).state, 'accepted');
          }
          assert.equal(requests.length, 2);
          assert.ok(e.view(id).usage.every((x) => x.waitSeconds >= 0 && x.waitSeconds !== null));
          assert.ok(requests.every((r) => r.model === model && r.effort === 'low'));
          console.log(
            'PASS',
            host,
            e.view(id).host.version,
            'loopback only, two replies, bad blocked, good accepted, times measured, no resend',
          );
        } finally {
          await e.shutdown();
        }
      },
    ),
  );
}
