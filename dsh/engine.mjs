import { supportedVersions } from './versions.mjs';
import { WorkerEngine } from '../review/worker.mjs';
import { digest, ensure } from '../review/contract.mjs';
import { runDSH } from './process.mjs';
import { gate } from './gate.mjs';

export async function discover(options) {
  const { profile, account } = await runDSH(options, null);
  ensure(
    supportedVersions.includes(profile.version) && profile.models.length,
    'PROFILE',
    '本机 DSH 版本或目录不受支持',
  );
  const binding = digest({ profile, account });
  return {
    ...profile,
    raw: profile,
    account,
    binding,
    scope: options.fixture ? 'fixture' : profile.provider,
  };
}
export function liveSnapshot(profile, base) {
  ensure(
    base.entry === 'spawn' && !base.gaps.length,
    'SCOPE',
    '仅支持启用了模型选择和检查器的独立 DSH spawn',
  );
  const models = base.models.flatMap((m) => {
    const item = profile.models.find((v) => v.model === m.model);
    const efforts = m.efforts.filter((e) => item?.efforts.includes(e));
    return efforts.length ? [{ ...m, efforts, context: Math.min(m.context, item.context) }] : [];
  });
  return {
    ...base,
    live: true,
    version: profile.version,
    models,
    provider: profile.provider,
    binding: profile.binding,
    name: '独立 DSH spawn',
    source: 'DSH 授权列表、模型目录、prepareCall 与已验证组合的交集',
    condition: '仅限隔离进程与当前 DeepSeek Messages 适配器，逐次核对选择值、请求头、流和出站参数',
    control: 'request',
    controlLabel: '逐次出站前核对',
    allRequests: true,
    readOnlyEnforced: true,
    limit: '只覆盖本插件启动的指定版本和适配器。服务内部模型与推理强度无法独立证明。',
    after: '记录每次出站许可、响应声明和可见用量。失联时保留原运行号。',
    evidence: ['first', 'tool', 'retry'],
    notice: '独立配置只用授权模型，默认不自动重试。桌面原会话、fork 和外部后端未接管。',
  };
}

export async function managed(options, profile, job, { commit, stopped, onTool } = {}) {
  const control = gate(job, profile.raw, { commit, stopped, onTool });
  const result = await runDSH(
    options,
    job,
    (event, { binding }) => {
      ensure(profile.account === binding, 'PROFILE', '账号发生变化，请重新确认');
      return control.observe(event);
    },
    stopped,
  );
  const state = control.state;
  ensure(state.allowed, 'DENIED', state.deviation ?? '未获得任何出站许可', { dsh: state });
  const settled = control.settle(result);
  ensure(
    state.interruptRequested ||
      state.deviation ||
      state.attempts.every((a) => !a.sent || (a.status !== null && (a.status !== 200 || !!a.usage))),
    'UNKNOWN',
    '请求已放行但没有收到响应，禁止自动重发',
  );
  return settled;
}

export async function createDSHEngine(options) {
  return new DSHEngine(options, await discover(options));
}
export class DSHEngine extends WorkerEngine {
  constructor(options, profile) {
    super(options, profile, {
      host: 'dsh',
      entry: 'spawn',
      snapshot: (base) => liveSnapshot(profile, base),
    });
  }
  async runHost({ order, contract, id, beforeSend }) {
    const job = {
      preset: contract.preset,
      route: contract.route,
      text: [order.base, order.brief, order.text].join('\n\n'),
      targets: contract.work.targets,
      check: order.tools.find((t) => t.name === 'rolecast_check') ?? null,
      requestLimit: contract.requestLimit,
      retryLimit: contract.retryLimit,
    };
    let fenced = false;
    return managed(this.options, this.profile, job, {
      onTool: order.onTool,
      stopped: () => this.stopped(id),
      commit: (state, kind) => {
        if (!fenced) {
          if (kind !== 'wire') return;
          beforeSend(state, { input: [{ text: order.text }], order: digest(job) });
          fenced = true;
        } else return this.checkpoint(id, state, kind === 'wire' || kind === 'tool', kind === 'wire');
      },
    });
  }
  view(id) {
    const v = super.view(id);
    const attempts = v.runs.flatMap((r) => r.dsh?.attempts ?? []);
    v.totals.requests = attempts.filter((a) => a.sent).length;
    v.totals.missingUsage = attempts.filter((a) => a.sent && !a.usage).length;
    v.totals.prevented = v.runs.reduce((n, r) => n + (r.dsh?.prevented ?? 0), 0);
    return v;
  }
}
