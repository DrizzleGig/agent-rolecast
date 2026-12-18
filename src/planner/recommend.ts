import { containsPath } from './schema.js';
import {
  controlLabels,
  controls,
  type Layer,
  type Control,
  type Host,
  type Selection,
} from './personas.js';
import { names, type Snapshot } from './hosts.js';
import type { Preference, Task } from './input.js';

export function constraints(task: Task, host: Snapshot, layers: Layer[]) {
  const errors: string[] = [],
    warnings: string[] = [];
  const list = (k: 'model' | 'effort' | 'preferModel' | 'preferEffort') =>
    layers.flatMap(({ policy, source }) => {
      const value = policy.routes?.[host.host]?.[k];
      return value ? [{ value, source }] : [];
    });
  const sources = {
    model: list('model'),
    effort: list('effort'),
    preferModel: list('preferModel'),
    preferEffort: list('preferEffort'),
  };
  const resolved: Selection = {};
  for (const key of ['model', 'effort'] as const) {
    const locks = sources[key];
    if (new Set(locks.map((l) => l.value)).size > 1)
      errors.push(
        (key === 'model' ? '模型' : '档位') +
          '锁定冲突，' +
          locks.map((x) => x.source + ' 要求 ' + x.value).join('，'),
      );
    if (locks.length) resolved[key] = locks[0]!.value;
  }
  for (const key of ['preferModel', 'preferEffort'] as const) {
    const pref = sources[key].at(-1);
    if (pref) resolved[key] = pref.value;
  }
  const requested = layers.map((l) => l.policy.control).filter((s): s is Control => !!s);
  const control: Control = requested.length
    ? controls[Math.max(...requested.map((v) => controls.indexOf(v)))]!
    : 'dispatch';
  const service = [...new Set(layers.flatMap(({ policy }) => policy.requiredServiceEvidence ?? []))];
  const readOnly = layers.some((l) => l.policy.readOnly === 'required')
    ? 'required'
    : layers.some((l) => l.policy.readOnly === 'instruction')
      ? 'instruction'
      : undefined;
  const denies = (kind: 'providers' | 'tools', v: string) =>
    layers
      .filter((l) => {
        const vals: readonly string[] | undefined = l.policy[kind];
        return vals !== undefined && !vals.includes(v);
      })
      .map((l) => l.source);
  if (controls.indexOf(host.control) < controls.indexOf(control))
    errors.push(
      '要求' +
        controlLabels[control] +
        '，' +
        host.name +
        '最多支持' +
        host.controlLabel +
        '。' +
        host.gaps.join('。'),
    );
  if (service.some((field) => !host.serviceEvidence.includes(field)))
    errors.push(
      '缺少可信服务端执行回执（' +
        service.map((k) => (k === 'model' ? '模型' : '档位')).join('、') +
        '）',
    );
  const restricted = denies('providers', host.provider);
  if (restricted.length) errors.push(restricted.join('、') + ' 未允许提供方 ' + host.provider);
  const routeErrorCount = errors.length;
  for (const need of task.tools) {
    const limits = denies('tools', need);
    if (limits.length) errors.push(limits.join('、') + ' 未允许工具 ' + need);
    if (!host.tools.includes(need)) errors.push('宿主条件未列出工具 ' + need);
  }
  for (const l of layers)
    if (l.policy.paths) {
      for (const path of [...task.reads, ...task.writes]) {
        if (!l.policy.paths.some((root) => containsPath(root, path)))
          errors.push(path + ' 超出 ' + l.source + ' 的路径范围');
      }
    }
  if (readOnly && task.tools.some((t) => ['write', 'patch', 'test', 'verify'].includes(t)))
    errors.push('只读要求与写入或可产生副作用的工具冲突');
  if (readOnly === 'required' && !host.readOnlyEnforced)
    errors.push('要求强制只读，当前入口没有已验证的只读隔离');
  if (readOnly === 'instruction') warnings.push('只读仅为指令约束，未验证隔离');
  if (task.writes.length === 0 && (task.tools.includes('write') || task.tools.includes('patch')))
    errors.push('需要明确写入目标');
  const boundaryErrors = errors.slice(routeErrorCount);
  if (host.entry === 'fork' && layers.some((l) => l.policy.paths !== undefined))
    errors.push('fork 会继承上下文，无法证明符合限定的材料路径，请改用独立 spawn');
  return { resolved, sources, control, service, readOnly, errors, warnings, boundaryErrors };
}
type Restrictions = ReturnType<typeof constraints>;
type Demand = 'routine' | 'standard' | 'complex';
const { SOL, ASTRA, LUNA, FLASH, PRO } = names;

// Ordered, host-specific hypotheses. Position is a workflow preference, never a price or a measured quality score.
function targets(host: Host, t: Task, demand: Demand, pref: Preference): [string, string][] {
  if (
    host === 'dsh' &&
    (t.kind === 'diagnose' || (t.kind === 'build' && (t.delivery?.suite || t.delivery?.testProof)))
  )
    return [
      [FLASH, 'high'],
      [FLASH, 'low'],
    ];
  if (host === 'dsh') {
    if (demand === 'routine' && pref !== 'quality')
      return [
        [FLASH, 'low'],
        [FLASH, 'high'],
        [PRO, 'low'],
      ];
    if (demand === 'standard' && pref === 'economy')
      return [
        [FLASH, 'low'],
        [FLASH, 'high'],
        [PRO, 'low'],
      ];
    return [
      [FLASH, 'high'],
      [PRO, 'low'],
      [FLASH, 'low'],
    ];
  }
  if (t.kind === 'diagnose' && demand === 'complex')
    return [
      [ASTRA, 'high'],
      [SOL, 'high'],
    ];
  if (t.kind === 'build' && demand !== 'complex' && (t.delivery?.suite || t.delivery?.testProof))
    return pref === 'quality'
      ? [
          [SOL, 'high'],
          [ASTRA, 'high'],
          [SOL, 'medium'],
        ]
      : [
          [SOL, 'medium'],
          [SOL, 'high'],
          [ASTRA, 'high'],
        ];
  if (t.kind === 'review' && demand !== 'complex' && pref !== 'quality')
    return [
      [SOL, 'medium'],
      [ASTRA, 'high'],
      [SOL, 'high'],
    ];
  if (demand === 'complex')
    return pref === 'economy'
      ? [
          [SOL, 'high'],
          [ASTRA, 'high'],
          [SOL, 'medium'],
        ]
      : [
          [ASTRA, 'high'],
          [SOL, 'high'],
          [ASTRA, 'medium'],
          [SOL, 'medium'],
        ];
  if (demand === 'standard')
    return pref === 'quality'
      ? [
          [SOL, 'high'],
          [ASTRA, 'high'],
          [SOL, 'medium'],
        ]
      : pref === 'economy'
        ? [
            [SOL, 'low'],
            [SOL, 'medium'],
            [LUNA, 'high'],
          ]
        : [
            [SOL, 'medium'],
            [SOL, 'high'],
            [ASTRA, 'medium'],
          ];
  if (pref === 'quality')
    return [
      [SOL, 'medium'],
      [SOL, 'low'],
      [LUNA, 'high'],
    ];
  if (t.kind === 'outreach' && pref === 'economy')
    return [
      [LUNA, 'high'],
      [SOL, 'low'],
      [SOL, 'medium'],
    ];
  return [
    [SOL, 'low'],
    [LUNA, 'high'],
    [SOL, 'medium'],
  ];
}
function assess(t: Task): { demand: Demand; basis: string } {
  if (t.judgment === 'open') return { demand: 'complex', basis: '仍需判断取舍，优先覆盖推理与验证' };
  if (t.impact === 'high')
    return { demand: 'complex', basis: '错误后果较大，建议提高复核力度并由人验收' };
  if (t.kind === 'diagnose')
    return { demand: 'standard', basis: '只复核明确的复现步骤，出现未知根因时转开放诊断' };
  if (
    t.kind === 'build' &&
    (t.delivery?.suite || t.delivery?.testProof || (t.dependsOn.length && t.judgment === 'bounded'))
  )
    return { demand: 'standard', basis: '按已给规则独立定档，先核对上游结论，再做实现和边界验证' };
  if (t.kind === 'review')
    return {
      demand: 'standard',
      basis: '按给定证据核对已知与未知。若需判定兼容或存在不可逆风险，请改为开放判断或高后果',
    };
  if (t.judgment === 'bounded') return { demand: 'standard', basis: '规则已定，仍需组合步骤并验证结果' };
  return { demand: 'routine', basis: '按给定事实整理，保留来源核对，减少额外推理' };
}
export function recommend(host: Snapshot, t: Task, preference: Preference, limits: Restrictions) {
  const { resolved: pick, errors, warnings } = limits;
  const { demand, basis } = assess(t);
  const choices = targets(host.host, t, demand, preference);
  const reasons = [basis];
  if (t.kind === 'diagnose' || (t.kind === 'design' && /诊断|根因|排查/.test(t.title)))
    reasons.push('先隔离故障与反例，验收后把规则交给独立实现步骤。诊断档位不传给下游');
  if (t.kind === 'build' && t.judgment === 'open') reasons.push('实现仍有未决取舍，请考虑先拆出故障诊断');
  if (t.kind === 'build' && t.delivery?.suite)
    reasons.push('本地核对向量与边界。纯函数通过不能证明存储、迁移或降级安全');
  if (host.host === 'codex' && t.kind === 'outreach' && demand === 'routine')
    reasons.push(
      '历史公告试验中 Luna High 用积分少、等待较长。平衡与速度优先试 Sol Low，节费优先试 Luna High',
    );
  if (preference === 'speed') reasons.push('速度偏好用于比较同类历史等待，不开启 Fast 或自动降档');
  const rejected: string[] = [];
  if (pick.model && !host.models.some((m) => m.model === pick.model))
    errors.push('锁定的模型未列入该入口 ' + pick.model);
  if (
    pick.effort &&
    !host.models.some((m) => (!pick.model || m.model === pick.model) && m.efforts.includes(pick.effort!))
  )
    errors.push('锁定的档位与当前模型目录不兼容 ' + pick.effort);
  const combinations = host.models
    .flatMap((m, position) => {
      if (pick.model && m.model !== pick.model) {
        rejected.push(m.model + ' 不符合模型锁');
        return [];
      }
      if (m.context < t.contextTokens) {
        rejected.push(m.model + ' 上下文小于所需 ' + t.contextTokens);
        return [];
      }
      const options = m.efforts
        .filter((e) => !pick.effort || e === pick.effort)
        .filter((e) => ['low', 'medium', 'high'].includes(e) || pick.effort === e);
      if (!options.length)
        rejected.push(m.model + (pick.effort ? ' 不支持锁定档位' : ' 仅有需要显式锁定的档位'));
      return options.map((effort, order) => {
        const exact = choices.findIndex(([key, level]) => key === m.model && level === effort);
        const affinity = choices.findIndex(([key]) => key === m.model);
        const primary = choices[0]!;
        const effortFit = effort === primary[1] ? 0 : effort === 'medium' ? 1 : 2;
        // Lexicographic priorities, without a made-up cost multiplier. Preserve the model when only effort changes.
        const rank = [
          Number(!!pick.preferModel && m.model !== pick.preferModel),
          Number(!!pick.preferEffort && effort !== pick.preferEffort),
          Number(!!(pick.effort || effort === pick.preferEffort) && m.model !== primary[0]),
          exact < 0 ? choices.length : exact,
          effortFit,
          affinity < 0 ? choices.length : affinity,
          position,
          order,
        ];
        return { provider: host.provider, model: m.model, effort, rank };
      });
    })
    .sort((a, b) => {
      for (const [i, value] of a.rank.entries()) if (value !== b.rank[i]) return value - b.rank[i]!;
      return 0;
    });
  if (!combinations.length && !errors.length)
    errors.push(
      '没有满足条件的模型与档位' + (rejected.length ? '，' + rejected.join('，') : '，请核对目录'),
    );
  const available = combinations.map(({ rank, ...route }) => route);
  const route = errors.length ? null : (available[0] ?? null);
  if (route) {
    if (host.host === 'dsh')
      reasons.push(
        route.model === PRO
          ? '已声明可用的 Pro 预设只覆盖 Low'
          : route.effort === 'low'
            ? '选择 Flash Low，复杂判断需要另行复核'
            : route.effort === 'high'
              ? 'Flash 目录没有 Medium，保留 High 用于多步校验'
              : '按明确的 DSH 原生档位限制选择',
      );
    else if (route.model === SOL)
      reasons.push(
        route.effort === 'low'
          ? '用 Sol Low 先完成范围明确的工作，不沿用主线程的高档位'
          : route.effort === 'medium'
            ? t.kind === 'review'
              ? '用 Sol Medium 整理已知事实与待补证项'
              : '用 Sol Medium 在同一任务内完成实现和验证'
            : '保留 Sol，按任务判断和档位约束选择',
      );
    else if (route.model === ASTRA)
      reasons.push(
        demand === 'complex'
          ? '把 Astra 留给未决取舍或需要额外复核的环节'
          : '按可用目录与人设约束选用 Astra',
      );
    else reasons.push('Luna 可用于独立改写，本项目实际费用与速度需按同类历史核对');
    for (const key of ['model', 'effort'] as const) {
      const pref = key === 'model' ? 'preferModel' : 'preferEffort';
      const lock = limits.sources[key][0];
      const preferred = limits.sources[pref].at(-1);
      if (lock) reasons.push(lock.source + ' 锁定 ' + lock.value);
      if (preferred && preferred.value !== route[key])
        warnings.push(
          preferred.source + ' 的偏好 ' + preferred.value + ' 未采用，需满足可用组合、锁定和自动档位范围',
        );
      if (preferred && !lock && preferred.value === route[key])
        reasons.push('采用' + preferred.source + ' 偏好 ' + preferred.value);
    }
    if (!choices.some(([m, e]) => m === route.model && e === route.effort))
      warnings.push('当前组合不在任务的优先列表，建议检查交付质量');
    if (demand === 'complex' && ['low', 'off'].includes(route.effort))
      warnings.push('复杂任务使用受限档位，请安排独立复核');
    if (!['low', 'medium', 'high'].includes(route.effort))
      warnings.push('非常用档位仅由显式锁定选入，消耗未知');
    if (route.model === PRO) warnings.push('需要预先配置对应的 DSH 子任务预设，不能直接跨模型派遣');
    if (
      !pick.model &&
      !pick.effort &&
      route.model === choices[0]![0] &&
      route.effort === choices[0]![1]
    ) {
      reasons.push(
        t.kind === 'outreach' && route.model === LUNA
          ? '独立改写使用文案试选组合'
          : preference === 'economy'
            ? '按节省偏好在宿主内试选'
            : preference === 'quality'
              ? '优先保留复核余量'
              : preference === 'speed'
                ? '按任务要求选择起点，待历史验证速度'
                : '采用该宿主的平衡起点',
      );
    } else if (!pick.model && !pick.effort && !pick.preferModel && !pick.preferEffort)
      reasons.push('首选组合不可用，按剩余目录重新排序');
  }
  return {
    route,
    alternative: route ? (available[1] ?? null) : null,
    candidates: route ? available : [],
    demand,
    reasons,
    rejected,
  };
}
