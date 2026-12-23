// Installed workers, disposable data and a loopback model endpoint.
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { isolated } from '../p0/process.mjs';
import { lab } from '../p0/wire.mjs';
import { configure, exe } from '../p0/codex.mjs';
import { createCodexEngine } from '../codex/engine.mjs';
import { createDSHEngine } from '../dsh/engine.mjs';
import { roleDraft } from '../dist/planner/index.js';
import { installExample } from './p80-plugin.mjs';
import { fingerprint } from '../review/providers.mjs';

const session = 'isolated-local-rolecast-review-session';
const marker = '只在技能正文出现的词语木棉';
const answer = '墨页，把草稿留给木棉。';
const write = async (file, data) => {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, data);
};
const failure = [];
for (const host of ['codex', 'dsh']) {
  if (process.argv[2] && process.argv[2] !== host) continue;
  try {
    await isolated('rolecast-p80-' + host, async (ctx) => {
      const payloads = [];
      const home = join(ctx.home, 'ledger'),
        project = ctx.cwd,
        dshHome = join(ctx.home, 'dsh');
      const folder = join(host === 'codex' ? ctx.env.CODEX_HOME : dshHome, 'skills');
      const skill = join(folder, 'rolecast-style', 'SKILL.md');
      await write(skill, '---\nname: rolecast-style\ndescription: Local writing example\n---\n' + marker);
      await write(
        join(folder, 'not-selected', 'SKILL.md'),
        '---\nname: not-selected\ndescription: Second example\n---\nABSENT-OTHER-BODY',
      );
      await write(
        join(home, 'plugins', 'example', 'rolecast.plugin.json'),
        JSON.stringify({
          format: 'rolecast/check-v1',
          name: '示例检查',
          version: '1',
          roles: ['writer'],
          description: '检查品牌与字数',
          rules: { required: ['墨页'], maxChars: 24 },
        }),
      );
      await lab(
        host === 'codex' ? 'responses' : 'messages',
        ({ body, rec, n }) => {
          payloads.push(JSON.stringify(body));
          if (n === 6)
            return {
              replyModel: rec.model,
              tool: 'stage_file',
              args: { path: 'copy.md', content: answer },
            };
          if (n === 1 || n === 3 || n === 7)
            return {
              replyModel: rec.model,
              tool: 'rolecast_check',
              args: { plugin: 'P1', text: answer },
            };
          return { replyModel: rec.model, text: n === 4 ? '替换了正文' : answer };
        },
        async (url, requests) => {
          assert.equal(new URL(url).hostname, '127.0.0.1');
          if (host === 'codex') await configure(ctx, url, { hooks: false, retries: 0 });
          await installExample(host, ctx);
          const engine =
            host === 'codex'
              ? await createCodexEngine({ home, project, executable: exe, fixture: ctx })
              : await createDSHEngine({
                  home,
                  project,
                  provider: 'deepseek-official',
                  models: ['deepseek-flash'],
                  fixture: { url },
                  capabilityOptions: { dshHome, agentsHome: join(ctx.home, 'agents') },
                });
          try {
            const catalog = await engine.capabilities.scan(host);
            const select = (name, origin = 'user') => {
              const meta = catalog.items.find((x) => x.name === name);
              assert.ok(
                meta,
                '未发现 ' +
                  name +
                  ' ' +
                  JSON.stringify([catalog.items.map((x) => x.name), catalog.notices]),
              );
              assert.equal(meta.origin, origin);
              return { id: meta.id, hash: meta.hash, host, required: true };
            };
            const refs = [select('rolecast-style'), select('示例检查')];
            const native = catalog.items.find((x) => x.origin === 'host');
            const builtin = catalog.items.find((x) => x.origin === 'builtin' && x.kind === 'tool');
            assert.ok(native && builtin, '未发现宿主 Skill 或内置插件');
            assert.ok(engine.capabilities.preview(native).body);
            let sequence = 0;
            const plan = (bindings = refs, file = false) => {
              const draft = roleDraft({ title: '为墨页写一句首页文案 ' + ++sequence, bindings });
              if (file) draft.tasks[0].writes = ['copy.md'];
              const id = engine.create({ draft, host });
              const row = engine.view(id).rows[0];
              assert.deepEqual(row.contract.blocked, []);
              assert.equal(row.contract.format, 12);
              assert.deepEqual(
                row.contract.work.tools,
                file ? ['stage_file', 'rolecast_check'] : ['rolecast_check'],
              );
              assert.ok(!JSON.stringify(row.contract).includes(marker));
              const q = engine.review(session, id, 1, ['T1']);
              assert.throws(() => engine.confirm(session, q.key, q.seal, false, true, false), {
                code: 'EXTENSION_CONSENT',
              });
              const permit = engine.confirm(session, q.key, q.seal, false, true, false, true).permits[0]
                .id;
              return { id, permit };
            };
            for (const outcome of ['pass', 'mismatch', 'missing']) {
              const { id, permit } = plan();
              engine.start(id, 1, permit);
              await engine.idle();
              const r = engine.view(id).rows[0].run;
              assert.equal(
                r.state,
                'completed',
                JSON.stringify([r.state, r.reason, requests, r.dsh?.denied]),
              );
              assert.ok(!JSON.stringify(r).includes(marker));
              assert.equal(r.extensions.skills[0].hash, refs[0].hash);
              if (outcome !== 'missing') {
                const call = r.extensions.calls[0];
                assert.ok(call.ok);
                assert.equal(call.input, fingerprint(answer));
              }
              if (outcome === 'pass') {
                assert.ok(payloads[0].includes(marker));
                assert.ok(payloads[0].includes('rolecast_check'));
                assert.match(payloads[1], /characters/);
                assert.equal(engine.accept(id, 1, r.id, r.resultHash).state, 'accepted');
              } else {
                assert.ok(r.extensionIssues.length);
                assert.throws(() => engine.accept(id, 1, r.id, r.resultHash), {
                  code: 'EXTENSION_PROOF',
                });
              }
            }
            {
              const publicSkill = catalog.items.find(
                (x) => x.origin === 'plugin' && x.name.endsWith('copy-style'),
              );
              const pins = [
                select(native.name, 'host'),
                select(publicSkill.name, 'plugin'),
                select('插件随附检查', 'plugin'),
              ];
              const { id, permit } = plan(pins, true);
              engine.start(id, 1, permit);
              await engine.idle();
              const r = engine.view(id).rows[0].run;
              assert.equal(
                r.state,
                'completed',
                JSON.stringify([r.state, r.reason, requests.length, r.dsh?.denied]),
              );
              assert.deepEqual(
                r.extensions.skills.map((x) => x.hash),
                pins.slice(0, 2).map((x) => x.hash),
              );
              assert.equal(r.extensions.calls[0].hash, pins[2].hash);
              assert.ok(payloads[5].includes('ONLY-SELECTED-PLUGIN-SKILL'));
              const fragment = engine.capabilities
                .preview(native)
                .body.split(/\r?\n/)
                .find((s) => s.length > 14 && !/["\\]/.test(s));
              assert.ok(fragment && payloads[5].includes(fragment));
              assert.equal(r.artifacts[0].content, answer);
              assert.equal(engine.accept(id, 1, r.id, r.resultHash).state, 'accepted');
            }
            {
              const stopped = plan([select('插件随附检查', 'plugin')]);
              if (host === 'codex') {
                const path = join(ctx.env.CODEX_HOME, 'config.toml');
                const source = await readFile(path, 'utf8');
                const config = source.replace(
                  /(\[plugins\."rolecast-copy@fixture-market"\]\s*enabled\s*=\s*)true/,
                  (_, start) => start + 'false',
                );
                assert.notEqual(config, source);
                await writeFile(path, config);
              } else {
                await write(
                  join(dshHome, 'profiles', 'desktop', 'cordis.patch.yml'),
                  '- id: rolecast-copy\n  disabled: true\n',
                );
              }
              engine.start(stopped.id, 1, stopped.permit);
              await engine.idle();
              const denied = engine.view(stopped.id).rows[0].run;
              assert.equal(denied.state, 'failed');
              assert.ok(!denied.possiblySent);
              assert.equal(requests.length, 8);
            }
            const { id, permit } = plan();
            await writeFile(skill, 'Changed after approval');
            assert.throws(() => engine.start(id, 1, permit), { code: 'EXTENSION_CHANGED' });
            assert.equal(requests.length, 8);
            assert.ok(payloads.every((p) => !p.includes('ABSENT-OTHER-BODY')));
            console.log(
              'PASS',
              host,
              '宿主内置、用户自装、插件随附 Skill 及插件检查和文件交付通过，漏调、改稿、批准后变更或停用均阻断，8 个本地请求',
            );
          } finally {
            await engine.shutdown();
          }
        },
      );
    });
  } catch (error) {
    failure.push(error);
    console.error(host, error.stack?.slice(0, 1400));
  }
}
if (failure.length) process.exitCode = 1;
