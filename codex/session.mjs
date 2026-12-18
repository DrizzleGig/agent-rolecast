import { resolve } from 'node:path';
import { digest, ensure } from '../review/contract.mjs';
import { versions } from '../dist/planner/index.js';
import { compare, pin } from '../dist/index.js';
import { connect } from './rpc.mjs';

export async function listModels(rpc) {
  const models = [],
    seen = new Set();
  let cursor = null;
  do {
    ensure(!seen.has(cursor) && seen.size < 100, 'CATALOG', '模型目录分页异常');
    seen.add(cursor);
    const page = await rpc.request('model/list', { cursor, limit: 5, includeHidden: false });
    for (const m of page.data) {
      if (m.hidden !== false || typeof m.model !== 'string' || m.id !== m.model || !m.model.trim())
        continue;
      const efforts = [
        ...new Set(
          m.supportedReasoningEfforts
            .map((e) => e.reasoningEffort)
            .filter((e) => typeof e === 'string' && e),
        ),
      ].sort();
      if (!efforts.length) continue;
      ensure(!models.some((x) => x.model === m.model), 'CATALOG', '模型原生标识重复');
      models.push({
        model: m.model,
        efforts,
        defaultTier: m.defaultServiceTier ?? null,
        tiers: (m.serviceTiers ?? []).map((t) => t.id).sort(),
      });
    }
    cursor = page.nextCursor;
  } while (cursor != null);
  ensure(models.length, 'CATALOG', '没有可核对的可见模型');
  return models.sort((a, b) => a.model.localeCompare(b.model));
}

async function readIdentity(rpc, fixture) {
  const cfg = (await rpc.request('config/read', { includeLayers: false })).config;
  const provider = cfg.model_provider ?? 'openai';
  if (fixture) {
    const url = new URL(cfg.model_providers[provider].base_url);
    ensure(
      provider === 'rolecast-local' && url.hostname === '127.0.0.1' && url.protocol === 'http:',
      'PROFILE',
      '实验必须使用本机接收端',
    );
    return { provider, account: digest(['loopback', url.origin]) };
  }
  const account = (await rpc.request('account/read', { refreshToken: false })).account;
  ensure(
    provider === 'openai' &&
      !cfg.openai_base_url &&
      !cfg.model_providers?.openai &&
      (!cfg.chatgpt_base_url || /^https:\/\/chatgpt\.com\/backend-api\/?$/.test(cfg.chatgpt_base_url)),
    'PROFILE',
    '本版本只支持 Codex 官方 ChatGPT 入口，未更改你的提供方',
  );
  ensure(
    account?.type === 'chatgpt' && account.email,
    'ACCOUNT',
    '请先在 Codex 正常登录 ChatGPT，再打开真实面板',
  );
  return {
    provider,
    account: digest([
      provider,
      account.type,
      account.email,
      account.workspaceName ?? null,
      account.planType ?? null,
    ]),
  };
}

export async function openSession(options = {}) {
  const rpc = connect(options);
  try {
    const init = await rpc.initialize();
    const version = init.userAgent?.match(/\/(\d+\.\d+\.\d+(?:-[\w.]+)?)(?=\s|$)/)?.[1];
    ensure(version === versions.codex, 'VERSION', '当前 Codex 版本与已验证协议不符，需要重新验证');
    const identity = await readIdentity(rpc, options.fixture);
    const models = await listModels(rpc);
    const profile = { ...identity, version, models, protocol: 'rolecast-codex-1' };
    const binding = digest(profile);
    return {
      rpc,
      profile,
      binding,
      close: () => rpc.close(),
      async recheck(checkModels = false) {
        if (checkModels)
          ensure(
            digest(await listModels(rpc)) === digest(models),
            'CATALOG',
            '线程保留期间模型或档位目录发生变化，停止续用',
          );
        const current = await readIdentity(rpc, options.fixture);
        ensure(digest(current) === digest(identity), 'ACCOUNT', '账号或提供方已经改变');
      },
    };
  } catch (e) {
    await rpc.close();
    throw e;
  }
}
export async function discover(options) {
  const session = await openSession(options);
  try {
    return { ...session.profile, binding: session.binding };
  } finally {
    await session.close();
  }
}

export function liveSnapshot(profile, base) {
  ensure(base.entry === 'worker', 'SCOPE', '真实执行只支持独立工作线程');
  const models = base.models.flatMap((item) => {
    const available = profile.models.find((m) => m.model === item.model);
    const efforts = item.efforts.filter((e) => available?.efforts.includes(e));
    return efforts.length ? [{ ...item, efforts }] : [];
  });
  return {
    ...base,
    provider: profile.provider,
    live: true,
    models,
    version: profile.version,
    source: '本机 Codex model/list 与已验证组合的交集',
    binding: profile.binding,
    notice: '仅提交给独立工作线程。宿主回执无法证明每次出站档位或服务内部推理。',
    readOnlyEnforced: true,
  };
}

export function checkRoute(profile, route) {
  pin(route);
  const entry = profile.models.find((m) => m.model === route.model);
  ensure(
    profile.provider === route.provider && entry?.efforts.includes(route.effort),
    'CATALOG',
    '模型或思考档位不在当前目录，请改选并重新确认',
  );
}
export async function newThread(session, route, { base = '', brief = '', tools = [] } = {}) {
  checkRoute(session.profile, route);
  const { rpc } = session;
  const options = {
    model: route.model,
    modelProvider: route.provider,
    allowProviderModelFallback: false,
    cwd: rpc.cwd,
    serviceTier: 'default',
    config: { model_reasoning_effort: route.effort },
    approvalPolicy: 'never',
    sandbox: 'read-only',
    ephemeral: true,
    environments: [],
    isolatedDynamicTools: true,
    dynamicTools: tools,
    baseInstructions: base,
    developerInstructions: brief,
  };
  const t = await rpc.request('thread/start', options);
  const ack = {
    provider: t.modelProvider,
    model: t.model,
    effort: t.reasoningEffort ?? null,
    speed: t.serviceTier === 'default' ? 'standard' : (t.serviceTier ?? null),
  };
  ensure(
    t.thread?.id &&
      t.thread.ephemeral === true &&
      t.isolatedDynamicTools === true &&
      t.instructionSources?.length === 0 &&
      t.approvalPolicy === 'never' &&
      t.sandbox?.type === 'readOnly' &&
      resolve(t.cwd) === resolve(rpc.cwd),
    'ISOLATION',
    '独立线程没有确认隔离条件',
  );
  ensure(
    compare(route, ack).decision === 'allow' && ack.speed === 'standard',
    'THREAD_MISMATCH',
    '建线程回执与已确认的提供方、模型、档位或速度不一致',
    { ack },
  );
  return { threadId: t.thread.id, ack };
}

export function turnParams(threadId, route, text) {
  return {
    threadId,
    model: route.model,
    effort: route.effort,
    serviceTier: 'default',
    input: [{ type: 'text', text }],
  };
}
export function checkTurn(thread, route, text, params) {
  ensure(
    compare(route, thread.ack).decision === 'allow' &&
      thread.ack.speed === 'standard' &&
      digest(params) === digest(turnParams(thread.threadId, route, text)),
    'TURN_MISMATCH',
    '提交前发现模型、档位、输入或速度遭改写，已阻止',
  );
}
