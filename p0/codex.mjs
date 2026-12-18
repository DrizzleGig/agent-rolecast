import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { isolated, command, repo } from './process.mjs';
import { lab } from './wire.mjs';
import { pin } from '../dist/index.js';

export const exe = process.env.CODEX_BIN || (process.platform === 'win32' ? 'codex.exe' : 'codex');
export const approved = pin({ provider: 'rolecast-local', model: 'gpt-6.2-sol', effort: 'low' });
export const main = 'gpt-6.3-astra';
export const tool = { code: 'text("ROLECAST_TOOL_OK")' };

export async function configure(
  ctx,
  url,
  {
    model = main,
    effort = 'high',
    retries = 0,
    hooks = true,
    role = false,
    defaultFeatures = false,
  } = {},
) {
  const home = ctx.env.CODEX_HOME;
  ctx.env.ROLECAST_KEY = 'local-fixture-only';
  await writeFile(
    join(home, 'config.toml'),
    [
      'model = ' + JSON.stringify(model),
      'model_reasoning_effort = ' + JSON.stringify(effort),
      'model_provider = "rolecast-local"',
      'check_for_update_on_startup = false',
      '[agents]',
      'enabled = true',
      ...(defaultFeatures ? [] : ['[features]', 'multi_agent_v2 = true', 'incremental_tools = false']),
      '[model_providers.rolecast-local]',
      'name = "Rolecast Local Fixture"',
      'base_url = "' + url + '/v1"',
      'env_key = "ROLECAST_KEY"',
      'wire_api = "responses"',
      'requires_openai_auth = false',
      'request_max_retries = ' + retries,
      'stream_max_retries = 0',
      '',
    ].join('\n'),
  );
  if (role) {
    await mkdir(join(home, 'agents'));
    await writeFile(
      join(home, 'agents', 'rc_writer.toml'),
      [
        'name = "rc_writer"',
        'description = "Fixture writer"',
        ...(role === 'effort' ? [] : ['model = "' + main + '"']),
        'model_reasoning_effort = "max"',
        'developer_instructions = "Reply only with ROLECAST_DONE."',
      ].join('\n'),
    );
  }
  if (hooks) {
    const file = join(repo, 'p0', 'codex-hook.mjs');
    const quote = (s) => '"' + s.replaceAll('\\', '/') + '"';
    const cmd = 'node ' + quote(file);
    const hooks = {};
    for (const event of [
      'PreToolUse',
      'PreModelRequest',
      'PostModelRequest',
      'SubagentStart',
      'SubagentStop',
    ]) {
      hooks[event] = [
        {
          hooks: [{ type: 'command', command: cmd, commandWindows: cmd }],
        },
      ];
    }
    await writeFile(join(home, 'hooks.json'), JSON.stringify({ hooks }));
  }
}
export async function cli(opt = {}) {
  return isolated('codex', async (ctx) => {
    const childRequest = {
      task_name: 'rc_writer',
      message: 'ROLECAST_CHILD',
      fork_turns: opt.fork ?? 'none',
      ...(!opt.omitModel ? { model: opt.childModel ?? approved.model } : {}),
      ...(!opt.omitEffort ? { reasoning_effort: opt.childEffort ?? approved.effort } : {}),
      ...(opt.role ? { agent_type: 'rc_writer' } : {}),
    };
    let firstChild = true;
    return lab(
      'responses',
      async ({ n, body, rec, headers }) => {
        const child = !!headers['x-codex-parent-thread-id'];
        rec.thread = headers['thread-id'];
        rec.parent = headers['x-codex-parent-thread-id'];
        rec.clientId = headers['x-client-request-id'];
        if (JSON.stringify(body.input.at(-1)).includes('ROLECAST_TOOL_OK')) rec.toolOk = true;
        rec.source = child ? 'child' : 'parent';
        if (child)
          rec.parentPromptSeen = body.input.some(
            (x) => x.role === 'user' && JSON.stringify(x).includes('ROLECAST_MAIN'),
          );
        if (n === 1 && !opt.single)
          return { tool: 'spawn_agent', args: childRequest, ns: 'collaboration' };
        if (n === 1 && opt.single && opt.withTool) return tool;
        if (n === 1 && opt.single && opt.retries) return { error: 500 };
        if (child && opt.drop) return { drop: true };
        if (!child && n > 1 && opt.fork === 'all') {
          const output = body.input.find((x) => x.type === 'function_call_output')?.output;
          if (typeof output === 'string' && /no rollout found/i.test(output)) rec.missingHistory = true;
        }
        if (child && firstChild && opt.withTool) {
          firstChild = false;
          return tool;
        }
        if (
          !child &&
          n > 1 &&
          body.input?.some(
            (x) => x.type === 'function_call_output' && JSON.stringify(x).includes('ROLECAST_DENY'),
          )
        )
          rec.refusalSeen = true;
        if (
          !child &&
          n > 1 &&
          !opt.single &&
          !rec.refusalSeen &&
          JSON.stringify(body.input.at(-1)).includes('/root/rc_writer')
        ) {
          // Keep the parent alive until the local worker has finished.
          for (let i = 0; i < 65; i++) {
            if ((await ctx.events()).some((e) => e.event === 'SubagentStop')) break;
            if (opt.withoutTrust && i >= 22) break;
            await new Promise((r) => setTimeout(r, 100));
          }
        }
        return {};
      },
      async (url) => {
        await configure(ctx, url, opt);
        await ctx.fixture({
          approved,
          enforce: opt.enforce !== false,
          parametersOnly: !!opt.parametersOnly,
          diagnosticDeny: opt.diagnosticDeny ?? false,
        });
        const args = [
          'exec',
          '--skip-git-repo-check',
          '--sandbox',
          'read-only',
          ...(opt.keepHistory ? [] : ['--ephemeral']),
          '--json',
        ];
        // The trust override applies only to this generated test home and the reviewed local hook above.
        if (opt.hooks !== false && !opt.withoutTrust) args.push('--dangerously-bypass-hook-trust');
        args.push(
          opt.single
            ? 'ROLECAST_MAIN'
            : 'Delegate a README check to one writer using the requested model and effort. ROLECAST_MAIN',
        );
        const result = await command(exe, args, ctx);
        const events = await ctx.events();
        const parsed = result.stdout
          .split(/\r?\n/)
          .filter((s) => s.startsWith('{'))
          .map((s) => JSON.parse(s));
        const spawn = parsed.find(
          (e) => e.type === 'item.completed' && e.item?.tool === 'spawn_agent',
        )?.item;
        return { code: result.code, events, spawned: spawn?.receiver_thread_ids ?? [] };
      },
      opt.guard ?? null,
    );
  });
}
