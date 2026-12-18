import { writeFile, mkdir, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isolated, command, repo } from './process.mjs';
import { lab } from './wire.mjs';
import { pin } from '../dist/index.js';
const desktop = 'D:/DeepSeek Harness';
export const runtime =
  process.env.DSH_NODE_EXECUTABLE ||
  (process.env.DSH_INSTALL_DIR ? process.execPath : join(desktop, 'DeepSeek Harness.exe'));
export const bin = join(
  process.env.DSH_INSTALL_DIR || join(desktop, 'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh'),
  'lib',
  'bin.js',
);
export const approved = pin({ provider: 'deepseek-official', model: 'deepseek-flash', effort: 'low' });
const profile = 'rolecast-test';
const args = [bin, '--profile', profile];
export function env(ctx, url) {
  if (/\.exe$/i.test(runtime) && !/node\.exe$/i.test(runtime)) ctx.env.ELECTRON_RUN_AS_NODE = '1';
  ctx.env.DEEPSEEK_API_KEY = 'local-fixture-only';
  ctx.env.DEEPSEEK_BASE_URL = url;
}
export async function dsh(opt = {}) {
  return isolated('dsh', async (ctx) => {
    const task = {
      description: 'Draft a README',
      name: 'writer',
      prompt: 'ROLECAST_CHILD',
      ...(!opt.omitRoute
        ? {
            provider: approved.provider,
            model: opt.model ?? approved.model,
            ...(!opt.omitEffort ? { reasoning_effort: opt.effort ?? approved.effort } : {}),
          }
        : {}),
    };
    let firstChild = true;
    return lab(
      'messages',
      async ({ n, body, rec }) => {
        const child = JSON.stringify(body.messages?.filter((x) => x.role === 'user')).includes(
          'ROLECAST_CHILD',
        );
        rec.source = child ? 'child' : 'parent';
        rec.thinking = body.thinking?.type ?? null;
        rec.nativeEffort = body.output_config?.effort ?? null;
        const last = JSON.stringify(body.messages?.at(-1)) ?? '';
        if (n === 1) {
          const schema = body.tools?.find((t) => t.name === (opt.fork ? 'subagent_fork' : 'subagent'));
          rec.toolFields = Object.keys(schema?.input_schema?.properties ?? {}).sort();
        }
        if (last.includes('ROLECAST_DENY')) rec.refusalSeen = true;
        if (last.includes('ROLECAST_TOOL_OK')) rec.toolOk = true;
        if (n === 1 && !opt.single)
          return {
            tool: opt.fork ? 'subagent_fork' : 'subagent',
            args: task,
            secondArgs: opt.pair
              ? { ...task, name: 'second', prompt: 'ROLECAST_CHILD_SECOND', reasoning_effort: 'max' }
              : null,
          };
        if (child && firstChild) {
          firstChild = false;
          if (opt.withTool) return { tool: 'read', args: { file_path: 'fixture.txt' } };
          if (opt.retry) return { error: 500 };
          if (opt.drop) return { drop: true };
          if (opt.reply) return { replyModel: 'deepseek-v4-pro' };
        }
        if (!child && n > 1 && !opt.single)
          await new Promise((r) => setTimeout(r, opt.retry || opt.drop ? 2000 : 450));
        return { replyModel: rec.model };
      },
      async (url) => {
        env(ctx, url);
        await ctx.fixture({
          approved: opt.approved ?? approved,
          dispatch: opt.dispatch ?? false,
          enforce: opt.enforce !== false,
          single: opt.single ?? false,
          drift: opt.drift ?? false,
          detach: opt.detach ?? false,
        });
        await writeFile(join(ctx.cwd, 'fixture.txt'), 'ROLECAST_TOOL_OK\n');
        const init = await command(
          runtime,
          [...args, '--from-default-profile', 'headless', '--dump-config'],
          ctx,
        );
        if (init.code !== 0) throw Error('DSH profile init failed: ' + init.stderr.slice(-320));
        const dir = join(ctx.env.DSH_HOME, 'profiles', profile);
        const mod = join(dir, 'node_modules', 'rolecast-p0');
        await mkdir(mod, { recursive: true });
        await writeFile(
          join(mod, 'package.json'),
          JSON.stringify({
            name: 'rolecast-p0',
            version: '0.0.0',
            private: true,
            type: 'module',
            main: 'index.js',
          }),
        );
        await copyFile(join(repo, 'p0', 'dsh-plugin.mjs'), join(mod, 'index.js'));
        await copyFile(join(repo, 'dist', 'index.js'), join(mod, 'check.js'));
        await writeFile(
          join(dir, 'cordis.patch.yml'),
          [
            '- id: session-title-llm',
            '  disabled: true',
            ...(!opt.defaultTools
              ? [
                  '- id: ' + (opt.fork ? 'tool-subagent-fork' : 'tool-subagent'),
                  '  config:',
                  '    provider: ' + (opt.fork ? 'fork' : 'spawn'),
                  '    toolName: ' + (opt.fork ? 'subagent_fork' : 'subagent'),
                  '    modelSelection: true',
                  ...(opt.preset
                    ? [
                        '    agentOptions:',
                        '      provider: deepseek-official',
                        '      model: deepseek-v4-pro',
                        '      reasoningEffort: low',
                      ]
                    : []),
                ]
              : []),
            '- insert:',
            '    - id: rolecast-p0',
            '      name: rolecast-p0',
            '',
          ].join('\n'),
        );
        const r = await command(
          runtime,
          [...args, '--json', 'Delegate a README check. ROLECAST_MAIN'],
          ctx,
        );
        const outcomes = r.stdout
          .split(/\r?\n/)
          .filter((s) => s.startsWith('{'))
          .map((s) => JSON.parse(s))
          .filter((e) => e.type === 'tool_result')
          .map((e) => ({ status: e.status, code: e.error?.code }));
        return { code: r.code, outcomes, events: await ctx.events() };
      },
      opt.guard ?? null,
    );
  });
}
