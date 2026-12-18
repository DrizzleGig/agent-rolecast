import { array, choose, flag, freeze, optional, shape, integer } from './schema.js';
import {
  modelId,
  tools,
  toolList,
  controlLabels,
  hosts,
  type Host,
  type Control,
  type Tool,
} from './personas.js';

// The directory lists candidate routes. These checks concern the managed work order only.
export function workNeeds(t: {
  title: string;
  deliverable?: string | undefined;
  acceptance?: string | undefined;
  verification?: string | undefined;
  tools: string[];
}) {
  const text = [t.title, t.deliverable, t.acceptance].filter(Boolean).join('\n');
  const actionable = text.replace(
    /(?:无需|不必|不要|禁止|不得|不|未)(?:实际|直接|自动)?(?:执行|运行|跑通|跑|实施|开展|进行|迁移)[^。；，,\n]*/g,
    '',
  );
  const migration =
    /(?:执行|实施|开展|进行|应用|直接|实际|完成)(?:一次|正式|数据|数据库|线上|版本|生产环境|真实|实际|全部|的|\s){0,5}迁移(?!方案|计划|说明|演练方案|脚本的编写)|^(?:请)?迁移(?:数据库|生产数据|用户数据)|\b(?:perform|run|execute|apply) (?:the )?(?:database )?migration\b/i.test(
      actionable,
    );
  const execute =
    t.verification === 'execute' ||
    (!t.verification &&
      /(?:执行|运行|跑通|跑完|实跑|跑|开展|进行|完成|实际做)(?:全部|完整|单元|自动化|集成|全套|所有|全量|一次|真实|实际|的|项目|本地|现有|端到端|\s){0,6}(?:回归|测试|用例|npm test)(?!草稿|方案|计划|说明)|\b(?:run|execute) (?:the |all |full )*(?:regression |unit )?tests?\b/i.test(
        actionable,
      ));
  return {
    migration,
    execute,
    clarify: !t.verification && !execute && t.tools.includes('test'),
    evidence: /迁移|兼容|migration|compatibilit/i.test(text),
  };
}

export const entries = {
  codex: ['worker', 'native', 'desktop'],
  dsh: ['spawn', 'fork', 'desktop', 'external'],
} as const;
export const versions = { codex: '0.179.0-alpha.5.1', dsh: '0.3.0-rc.3' } as const;
type RouteInfo = { model: string; efforts: string[]; context: number };
const SOL = 'gpt-6.2-sol',
  ASTRA = 'gpt-6.3-astra',
  LUNA = 'gpt-6-luna',
  FLASH = 'deepseek-flash',
  PRO = 'deepseek-v4-pro';
export const names = { SOL, ASTRA, LUNA, FLASH, PRO } as const;
// An offline shortlist, not a statement about the user's live account.
const catalog: Record<Host, RouteInfo[]> = freeze({
  codex: [
    { model: SOL, efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'], context: 500000 },
    {
      model: ASTRA,
      efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'],
      context: 272000,
    },
    { model: LUNA, efforts: ['low', 'medium', 'high', 'xhigh', 'max'], context: 272000 },
  ],
  dsh: [FLASH, PRO].map((model) => ({ model, efforts: ['off', 'low', 'high', 'max'], context: 1048576 })),
});
type Entry = {
  name: string;
  control: Control;
  condition: string;
  after: string;
  limit: string;
  evidence: string[];
};
const advisory: Entry = {
  name: '桌面原生入口',
  control: 'advice',
  condition: '尚无该入口的独立试验',
  after: '没有该入口的执行证据',
  limit: '只能导出建议',
  evidence: [],
};
const local: Entry = {
  name: '本地 spawn',
  control: 'stream',
  condition: '须启用模型选择，绑定子会话并保持 llm/stream 检查器有效',
  after: '能记录子会话、调用配置和结束状态',
  limit: '监听器可被移除，无法保证最后出站值或服务内部执行',
  evidence: ['D01', 'D03', 'D05', 'D12', 'D13', 'D19', 'D20'],
};
const methods: Record<string, Entry> = freeze({
  worker: {
    name: '独立工作线程',
    control: 'turn',
    condition: '由插件独占提交入口，显式传模型与档位并核查线程回执',
    after: '可见部分换模通知，不能凭没有通知认定一致',
    limit: '单轮内部续步和重试不受逐次控制，缺少档位执行回执',
    evidence: ['A01', 'A04', 'A05', 'A07', 'A08', 'A09', 'A14'],
  },
  native: {
    name: '原生子任务',
    control: 'dispatch',
    condition: '钩子已生效，独立上下文，不绑定未核验的原生角色文件',
    after: '能看到部分模型与状态，实际档位未知',
    limit: '角色可覆盖参数，模型钩子无法逐次拦截底层重试',
    evidence: ['C02', 'C05', 'C06', 'C08', 'C11'],
  },
  spawn: local,
  fork: { ...local, name: '本地 fork', evidence: ['D14', 'D15', 'D16', 'D17', 'D24', 'D25'] },
  desktop: advisory,
  external: { ...advisory, name: '外部委派' },
});
export type Environment = {
  entry?: string;
  version?: string;
  guardActive?: boolean;
  modelSelection?: boolean;
  proPreset?: boolean;
  available?: RouteInfo[];
  tools?: Tool[];
};
export function environment(host: Host, raw: unknown): Environment {
  const r = shape(
    raw,
    ['entry', 'version', 'guardActive', 'modelSelection', 'proPreset', 'available', 'tools'],
    '宿主条件',
  );
  const env: Environment = {};
  if (r.entry !== undefined) env.entry = choose<string>(r.entry, entries[host], '宿主入口');
  if (r.version !== undefined) env.version = optional(r.version, '版本')!;
  for (const key of ['guardActive', 'modelSelection', 'proPreset'] as const)
    if (r[key] !== undefined) env[key] = flag(r[key], key);
  if (r.tools !== undefined) env.tools = toolList(r.tools);
  if (r.available !== undefined) {
    env.available = array(r.available, '可用组合', (v) => {
      const spec = shape(v, ['model', 'efforts', 'context'], '组合');
      const model = modelId(spec.model);
      return {
        model,
        efforts: array(spec.efforts, '档位', modelId),
        context: integer(spec.context ?? 10000000, '上下文'),
      };
    });
    if (new Set(env.available.map((m) => m.model)).size !== env.available.length)
      throw Error('同一模型只能声明一次');
  }
  return env;
}

export function snapshot(host: Host, raw: unknown = {}) {
  choose(host, hosts, '宿主');
  const env = environment(host, raw);
  const entry = env.entry ?? entries[host][0];
  const base = methods[entry]!;
  const testedVersion = versions[host];
  const gaps: string[] = [];
  if (env.version && env.version !== testedVersion) gaps.push('版本不同于 P0 所测版本 ' + testedVersion);
  if (env.guardActive === false) gaps.push('检查器未生效');
  if (host === 'dsh' && env.modelSelection === false) gaps.push('工具未启用显式模型选择');
  const control: Control = gaps.length ? 'advice' : base.control;
  const shortlist = catalog[host]
    .filter((m) => m.model !== PRO || env.proPreset === true)
    .flatMap((m) => {
      const cap = env.available?.find((a) => a.model === m.model);
      if (env.available && !cap) return [];
      const efforts = m.efforts.filter(
        (e) => (!cap || cap.efforts.includes(e)) && (m.model !== PRO || e === 'low'),
      );
      return efforts.length
        ? [{ model: m.model, efforts, context: Math.min(m.context, cap?.context ?? m.context) }]
        : [];
    });
  return freeze({
    host,
    entry,
    name: base.name,
    version: env.version ?? testedVersion,
    testedVersion,
    source:
      host === 'codex' ? 'Codex 随附目录节选 + P0 本机模拟入口' : 'DSH 内置模型节选 + P0 本机模拟入口',
    sampled: '2026-12-18',
    live: false,
    provider: host === 'codex' ? 'rolecast-local' : 'deepseek-official',
    models: shortlist,
    tools: env.tools ?? [...tools],
    condition: base.condition,
    control,
    controlLabel: controlLabels[control],
    gaps,
    evidence: base.evidence,
    after: control === 'advice' ? advisory.after : base.after,
    limit: base.limit,
    readOnlyEnforced: false,
    serviceEvidence: [] as string[],
    allRequests: false,
    notice:
      host === 'codex'
        ? 'rolecast-local 是 P0 模拟入口标识，账号可用性未探测。'
        : '默认按已开启模型选择的 Flash 试验条件规划。Pro 仅在明确提供子任务预设时列出 Low，不能推定允许跨模型派遣。',
  });
}
export type Snapshot = ReturnType<typeof snapshot>;

// Only positive controls at this entry count. Parent traffic and deliberately altered requests do not.
export function sampleFor(cap: Snapshot, route: { model: string; effort: string }) {
  if (cap.gaps.length || cap.control === 'advice') return null;
  if (cap.live && cap.host === 'dsh' && cap.entry === 'spawn')
    return route.model === PRO
      ? 'pro-preset'
      : route.effort === 'low'
        ? 'first'
        : 'first/' + route.effort;
  if (route.model === SOL && route.effort === 'low') {
    if (cap.entry === 'worker') return 'A01';
    if (cap.entry === 'native') return 'C01';
  }
  if (route.model === FLASH && route.effort === 'low') {
    if (cap.entry === 'spawn') return 'D01';
    if (cap.entry === 'fork') return 'D14';
  }
  if (cap.entry === 'spawn' && route.model === PRO && route.effort === 'low') return 'D08';
  if (cap.entry === 'spawn' && route.model === FLASH && route.effort === 'off') return 'D11';
  return null;
}
