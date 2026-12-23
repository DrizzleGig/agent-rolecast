// This module only runs inside a fresh, supervised DSH headless profile.
import { supportedVersions } from './versions.mjs';
import { createInterface } from 'node:readline';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { installTransport } from './transport.js';
const routeOf = (x) => ({
  provider: x?.provider ?? null,
  model: x?.model ?? null,
  effort: x?.reasoningEffort ?? null,
});
function requireMatch(condition) {
  if (!condition) throw Error('ROLECAST_DENY');
}
function driverChannel(ctx) {
  const lines = createInterface({ input: process.stdin });
  let init,
    seq = 0,
    closed = false,
    activation;
  const pending = new Map(),
    controller = new AbortController();
  const start = new Promise((r) => (init = r));
  const send = (v) => process.stdout.write('ROLECAST ' + JSON.stringify(v) + '\n');
  const rpc = async (event) => {
    controller.signal.throwIfAborted();
    const ok = await new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      send({ id, event });
    });
    if (event.kind === 'tool' && event.name === 'rolecast_check') {
      requireMatch(typeof ok?.text === 'string');
      return ok.text;
    }
    requireMatch(ok === true);
  };
  function cancel() {
    controller.abort();
    void activation?.dispose().catch(() => {});
    for (const p of pending.values()) p.reject(Error('stopped'));
    pending.clear();
  }
  lines.on('line', (line) => {
    const v = JSON.parse(line);
    if (v.cancel) cancel();
    else if (v.ack) {
      pending.get(v.ack)?.resolve(v.value);
      pending.delete(v.ack);
    } else init(v);
  });
  lines.on('close', () => {
    if (!closed) {
      cancel();
      process.exit(2);
    }
  });
  function finish(packet, code) {
    closed = true;
    lines.close();
    process.stdin.pause();
    process.stdout.write('ROLECAST ' + JSON.stringify(packet) + '\n', () => ctx.get('appExit')(code));
  }
  return {
    rpc,
    start,
    finish,
    signal: controller.signal,
    attached: (a) => {
      activation = a;
      if (controller.signal.aborted) cancel();
    },
  };
}

const requireDSH = createRequire(process.argv[1]);
export function apply(ctx) {
  const channel = driverChannel(ctx);
  void main(ctx, channel).then(
    (done) => channel.finish({ done }, 0),
    (error) => {
      channel.finish({ failure: error.publicReason ?? '请检查版本、账号授权、预设及模型目录' }, 1);
    },
  );
}

async function main(ctx, channel) {
  const {
    config: { provider, models },
    job,
    preset,
    fixture,
    withProbe,
  } = await channel.start;
  const { rpc, signal } = channel;
  const version = requireDSH('@deepseek-ai/dsh/package.json').version;
  requireMatch(supportedVersions.includes(version));
  for (const component of [
    'llm',
    'llm-deepseek',
    'agent-loop',
    'subagent',
    'subagent-spawn-in-process',
    'llm-retry',
    'tool-subagent',
  ]) {
    requireMatch(requireDSH('@deepseek-ai/dsh-' + component + '/package.json').version === version);
  }
  const probe = fixture && withProbe ? await import('./probe.js') : null;
  const wire = installTransport(provider, fixture?.url, probe, fixture, signal);
  await ctx.get('loader').await();
  const selection = ctx.get('subagentModelSelection');
  const allowed = () => selection.allowedRoutes();
  const routes = allowed();
  const llm = ctx.get('llm'),
    subagents = ctx.get('subagents');
  const spawn = subagents.getProvider('spawn');
  requireMatch(
    spawn?.capabilities.agentOptions && spawn.capabilities.agentPreset && !spawn.inheritsParentContext,
  );
  if (provider === 'deepseek-account') {
    const account = ctx.get('deepseekAccount');
    if (!account || (await account.getState()).status !== 'credential-stored')
      throw Object.assign(Error('login'), {
        publicReason: !account ? '本机 DSH 账号服务未挂载' : '请先在本机 DSH 登录',
      });
  }
  const listed = await llm.listModels(provider);
  const entries = [];
  for (const model of models) {
    if (
      !routes?.some((r) => r.provider === provider && r.model === model) ||
      !listed.some((m) => m.id === model && m.provider === provider)
    )
      continue;
    const info = await llm.resolveModelInfo(provider, model, signal);
    const efforts = [];
    for (const { id } of info.reasoning?.efforts ?? []) {
      if (!['off', 'low', 'high', 'max'].includes(id)) continue;
      const selected = await llm.prepareCall({ provider, model, reasoningEffort: id }, signal);
      const a = selected.config;
      if (a.provider === provider && a.model === model && a.reasoningEffort === id) efforts.push(id);
    }
    if (efforts.length) entries.push({ model, efforts, context: info.context?.contextWindow });
  }
  const profile = { version, provider, routes, models: entries };
  if (!entries.length)
    throw Object.assign(Error('profile'), {
      publicReason: listed.length
        ? '授权列表与当前账号目录没有交集'
        : 'DSH 当前账号没有可用模型，请检查登录与授权',
    });
  if (!job) return { profile };
  const { model, effort } = job.route;
  requireMatch(
    provider === job.route.provider &&
      entries.some((m) => m.model === model && m.efforts.includes(effort)),
  );
  const agentOptions = {
    provider,
    model,
    reasoningEffort: effort,
    ...(job.smoke ? { maxTokens: 128 } : {}),
  };
  const prepared = await llm.prepareCall(agentOptions, signal);
  const live = () =>
    ctx.get('subagents').getProvider('spawn') === spawn &&
    ctx.get('llm').providerRetryPolicy(provider) === prepared.retryPolicy &&
    JSON.stringify(ctx.get('subagentModelSelection').allowedRoutes()) === JSON.stringify(routes);
  const parentSessionId = 'session-' + randomUUID(),
    childId = 'session-' + randomUUID();
  let start,
    end,
    index = 0,
    header,
    headerSeq,
    retry = false,
    denied = false,
    bound = false;

  const event = (kind, data = {}) => rpc({ kind, child: childId, run: start?.runId, index, ...data });
  wire.onBypass(async () => {
    denied = true;
    await event('bypass');
  });
  const tools = [];
  if (job.check) {
    const { defineTool } = requireDSH('@deepseek-ai/dsh-tools');
    tools.push('rolecast_check');
    ctx.get('tools').register(
      defineTool({
        name: 'rolecast_check',
        host: 'independent',
        description: job.check.description,
        parameters: {
          plugin: { type: 'string', required: true, enum: job.check.inputSchema.properties.plugin.enum },
          text: { type: 'string', required: true },
        },
        output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
        isConcurrencySafe: () => false,
        async execute(args, exec) {
          requireMatch(exec.agent?.session.id === childId && !denied);
          try {
            return await event('tool', { name: 'rolecast_check', args, callId: exec.callId });
          } catch (e) {
            denied = true;
            throw e;
          }
        },
      }),
    );
  }
  if (job.targets?.length) {
    tools.push('stage_file');
    const { defineTool } = requireDSH('@deepseek-ai/dsh-tools');
    ctx.get('tools').register(
      defineTool({
        name: 'stage_file',
        host: 'independent',
        description: '提交完整的文件草稿供审核，不写入项目。',
        parameters: {
          path: { type: 'string', required: true, enum: job.targets },
          content: { type: 'string', required: true },
        },
        output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
        isConcurrencySafe: () => false,
        async execute(args, exec) {
          requireMatch(exec.agent?.session.id === childId && !denied);
          try {
            await event('tool', { args, callId: exec.callId });
          } catch (e) {
            denied = true;
            throw e;
          }
          return '已暂存供审阅，尚未写入项目或执行测试。';
        },
      }),
    );
  }
  const parent = (
    await ctx
      .get('agents')
      .create({ sessionId: parentSessionId, meta: { cwd: process.cwd() }, agentOptions })
  ).agent;
  await parent.whenIdle();
  ctx.on('subagent/start', (info) => {
    if (
      !start &&
      info.id === childId &&
      info.parentSessionId === parentSessionId &&
      info.local &&
      info.provider === 'spawn'
    )
      start = info;
    else denied = true;
  });
  ctx.on('subagent/end', (info) => {
    if (info.runId === start?.runId && info.id === childId && info.parentSessionId === parentSessionId)
      end = info;
  });
  ctx.on('session/event', (s, e) => {
    if (s.id !== childId) return;
    if (e.type === 'request/header') {
      headerSeq = e.seq;
      header = routeOf(e.data.header?.config);
    }
    if (e.type === 'llm/retry-started') retry = true;
  });
  ctx.on(
    'tools/pre-execute',
    async (exec, next) => {
      if (!denied && exec.agent?.session.id === childId && tools.includes(exec.name)) return next();
      denied = true;
      return { kind: 'deny', reason: 'ROLECAST_DENY' };
    },
    true,
  );
  ctx.on(
    'agent/request-error',
    async (payload, next) => {
      if (denied || !job.retryLimit || signal.aborted || !wire.retryable()) return;
      return next();
    },
    true,
  );
  const remove = ctx.on(
    'llm/stream',
    async function* (r, next) {
      try {
        signal.throwIfAborted();
        requireMatch(!denied && start && r.sessionId === childId && !end);
        if (!bound) {
          await event('bind', {
            profile,
            local: start.local,
            backend: start.provider,
            parent: parentSessionId,
            preset,
            prepared: routeOf(prepared.config),
            order: createHash('sha256').update(JSON.stringify(job.text)).digest('hex'),
          });
          bound = true;
        }
        index++;
        const policy =
          live() && JSON.stringify(r.tools?.map((t) => t.name) ?? []) === JSON.stringify(tools);
        const selected = routeOf(ctx.get('agents').get(childId)?.model.current());
        await event('stream', { route: routeOf(r), header, headerSeq, selected, retry, policy });
        retry = false;
        wire.arm({ childId, index, event, tools, live, smoke: !!job.smoke });
        try {
          for await (const chunk of next()) {
            if (chunk.type === 'usage') {
              const {
                totalTokens: tokens,
                inputTokens,
                outputTokens,
                cacheReadTokens,
                cacheWriteTokens,
              } = chunk.usage;
              await event('usage', {
                tokens,
                inputTokens,
                outputTokens,
                cacheReadTokens,
                cacheWriteTokens,
              });
            }
            yield chunk;
          }
        } finally {
          wire.clear();
        }
      } catch (e) {
        denied = true;
        throw e;
      }
    },
    true,
  );
  probe?.install(ctx, fixture, { remove, childId, provider, model, effort, selection, llm });
  const activation = await subagents.startActivation({
    provider: 'spawn',
    agentOptions,
    agentPreset: preset,
    name: 'rolecast',
    childId,
    label: 'rolecast',
    prompt: [{ type: 'text', text: job.text }],
    parent,
    signal,
    delivery: 'caller',
  });
  channel.attached(activation);
  requireMatch(activation.childId === childId);
  const result = await activation.result;
  requireMatch(start && end && start.runId === end.runId);
  return {
    child: childId,
    run: start.runId,
    terminal: denied ? 'error' : result.stopReason,
    stopped: signal.aborted,
    reply: result.output
      .filter((c) => c.type === 'text')
      .map((c) => c.text)
      .join('\n')
      .slice(0, 8193),
  };
}
