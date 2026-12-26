import { containsPath, freeze } from './schema.js';
import { snapshot, workNeeds, sampleFor, type Snapshot } from './hosts.js';
import { parsePlan, topological, type Task, type PlanInput } from './input.js';
import {
  builtin,
  describe,
  parseRef,
  persona,
  refOf,
  type RoleRecord,
  type Host,
  type Layer,
} from './personas.js';
import { deliveryBrief, type Delivery } from './delivery.js';
import { constraints, recommend } from './recommend.js';

export type Resolve = (ref: string) => RoleRecord;
export type Method = 'agent' | 'manual' | 'continue' | 'script' | 'hold';
export type State = 'draft' | 'waiting' | 'blocked' | 'partial';
function selected(p: PlanInput, t: Task, get?: Resolve) {
  const ref = parseRef(t.role);
  if (ref.scope === 'builtin') return builtin(t.role);
  if (ref.scope === 'draft') {
    const card = p.roles[ref.id];
    if (!card || (ref.revision && ref.revision !== 1)) throw Error('找不到本次副本 ' + t.role);
    return { id: ref.id, revision: 1, origin: '本次副本', archived: false, card };
  }
  if (!get) throw Error('请从 CLI 指定角色库或使用本次副本 ' + t.role);
  const record = get(t.role);
  if (record.id !== ref.id || (ref.revision && record.revision !== ref.revision) || record.archived)
    throw Error('版本不符或人设已归档 ' + t.role);
  return { ...record, card: persona(record.card) };
}
function methodFor(t: Task): [Method, string] {
  if (t.external) return ['manual', '涉及外部操作，停在待人工授权，分工不能授权发布'];
  if (workNeeds(t).migration) return ['manual', '实际迁移须由负责人独立执行并核实恢复条件'];
  if (t.method === 'manual') return ['manual', '由负责人自行处理并提供结果'];
  if (t.method === 'script' || (t.checklist && t.method === 'auto'))
    return t.checklist
      ? ['script', '优先按已审核的本地清单核对，不新增模型请求']
      : ['hold', '需要指定已审核的本地检查清单'];
  if (t.kind === 'verify' && t.method === 'auto')
    return ['manual', '先核实本地检查流程，保留人工发布决定'];
  if (t.method === 'continue' || (t.method === 'auto' && t.handoff !== 'normal'))
    return [
      'continue',
      t.handoff === 'tiny'
        ? '任务小，拆分和交接可能得不偿失'
        : t.handoff === 'large'
          ? '避免在另一个会话重复读取大量材料'
          : '保留已有判断与上下文，由你在原会话继续',
    ];
  return ['agent', ''];
}
function rowFor(p: PlanInput, t: Task, host: Snapshot, get?: Resolve) {
  const role = selected(p, t, get);
  const ref = refOf(role);
  const layers: Layer[] = [
    { source: ref, policy: role.card.policy },
    { source: '计划', policy: p.policy },
    { source: '项目人设', policy: p.rolePolicies[role.id] ?? {} },
    { source: '本次任务', policy: t.policy },
  ];
  const limits = constraints(t, host, layers);
  const { control, service, readOnly } = limits;
  const gaps = [...t.missing.map((x) => '待补充 ' + x), ...t.conflicts.map((x) => '需负责人裁定 ' + x)];
  let [method, reason] = methodFor(t);
  const partial = gaps.length > 0 && !!t.safePart && method === 'agent';
  if (gaps.length && !partial) method = 'hold';
  const needs = workNeeds(t);
  const scope = partial
    ? t.safePart!
    : [
        t.reviewScope === 'facts'
          ? '仅整理已知事实与最小补证步骤，不裁定风险或制定恢复策略'
          : t.reviewScope === 'risk'
            ? '裁定风险或制定恢复策略，区分证据和假设'
            : '',
        t.verification === 'draft'
          ? '只交测试草稿，不执行测试或声称已经运行'
          : t.verification === 'independent'
            ? '交付测试草稿，独立实测由验收人完成，不声称运行'
            : '',
        t.title,
      ]
        .filter(Boolean)
        .join('。以上范围优先，原需求供参考。');
  const agent = method === 'agent';
  const engineering = role.card.delivery?.suite || role.card.delivery?.testProof;
  const demandTask =
    role.card.delivery && engineering && !t.delivery?.suite && !t.delivery?.testProof
      ? { ...t, delivery: role.card.delivery }
      : t;
  const suggestion = agent ? recommend(host, demandTask, p.preference, limits) : null;
  const errors = agent ? [...limits.errors] : method === 'script' ? limits.boundaryErrors : [];
  if (role.studio) errors.push('请通过按身份分工展开此身份的完整工作流程');
  const warnings = agent || method === 'script' ? [...limits.warnings] : [];
  if (needs.execute && (agent || method === 'script'))
    errors.push('当前工作单不能执行回归测试，请改为只交测试草稿或安排独立实测');
  if (agent && needs.clarify)
    warnings.push('请澄清 test 是编写测试还是要求实测。工作单只能交草稿，不能运行测试');
  if (agent && needs.evidence) warnings.push('请区分文件数与证据条数，并明确迁后新增修改是否需要保留');
  if (t.verification && !agent && method === 'script') errors.push('内置核包清单不能替代测试任务');
  if (role.card.bindings) {
    if (!agent) errors.push('绑定能力的身份只能由受管工作线程执行');
    if (!role.card.bindings.some((b) => b.host === host.host))
      errors.push('此身份尚未绑定当前宿主的能力，不能跨宿主替换');
    warnings.push('需在本机校验已绑定的能力和版本，签发许可前须复核');
  }
  const sample = suggestion?.route ? sampleFor(host, suggestion.route) : null;
  if (
    agent &&
    host.host === 'codex' &&
    host.entry === 'native' &&
    control === 'turn' &&
    !host.gaps.length
  )
    warnings.push('可改选 Codex 独立工作线程，重新核对该行');
  if (method === 'hold') errors.push(...(gaps.length ? gaps : [reason]));
  if (partial) warnings.push('只处理已拆出的独立部分，争议条目保留待核实，下游仍需等待');
  if (method === 'continue') warnings.push('原会话不受插件控制，仍可能按原模型计费。接纳结果后才能交接');
  if (method === 'script' && t.external === false) warnings.push('只引用清单名称，不执行命令或发布');
  if (method === 'manual' || method === 'continue') {
    if (control !== 'advice' || service.length || readOnly === 'required')
      warnings.push('自行处理不满足受管核验要求，不计入受管候选');
  }
  if (agent && control === 'advice') warnings.push('仅保存建议，不参与受管派遣');
  const other = host.host === 'codex' ? 'dsh' : 'codex';
  if (agent && layers.some((l) => l.policy.routes?.[other]?.model || l.policy.routes?.[other]?.effort))
    warnings.push(other + ' 的锁定只在该宿主使用，切换宿主后需重新核对');
  const review = t.kind === 'review' && role.id === 'builtin/engineer';
  const diagnostic = t.kind === 'diagnose' && role.id === 'builtin/engineer';
  const deliverable =
      t.deliverable ??
      (diagnostic
        ? '故障机制、最小反例、修复建议及可检查断言'
        : review
          ? '区分已验证事实、证据不足之处及最小补证步骤的审阅意见'
          : role.card.deliverable),
    acceptance =
      t.acceptance ??
      (diagnostic
        ? '分开列出事实与假设，注明未验证边界，诊断通过后再着手实现'
        : review
          ? '标注来源，区分证据条数和文件数，保留原件，不推断兼容性'
          : role.card.acceptance);
  const checks = [role.card.delivery, t.delivery].filter((d): d is Delivery => !!d);
  if (new Set(checks.map((d) => d.testTotal).filter(Boolean)).size > 1)
    errors.push('人设和任务的必测项数不一致，请核对后再提交');
  for (const spec of checks) {
    if (spec.testProof && !agent) errors.push('独立测试记录须绑定受管智能体的交付回执');
    if (spec.target && (!agent || !t.writes.includes(spec.target)))
      errors.push('交付检查须指向本项已声明的文件草稿 ' + spec.target);
  }
  if (checks.length === 2 && checks[0]!.target === checks[1]!.target) {
    const a = checks[0]!,
      b = checks[1]!;
    for (const [rule, other] of [
      [a, b],
      [b, a],
    ] as const) {
      if (!rule.evidenceRecords) continue;
      const ids = new Set([
        ...(other.evidenceRecords ?? []).map((x) => x.id),
        ...(other.evidenceIds?.required ?? []),
        ...(other.evidenceIds?.advisory ?? []),
      ]);
      if (
        rule.evidenceRecords.some((x) => ids.has(x.id)) ||
        !['text', 'evidence', 'sections'].includes(other.format)
      ) {
        errors.push('同一目标的逐条记录与人设或任务规范冲突，请核对编号和格式');
        break;
      }
    }
    const required = checks.flatMap((d) => d.required ?? []),
      denied = checks.flatMap((d) => d.forbidden ?? []);
    if (
      required.some((phrase) => denied.some((term) => phrase.includes(term))) ||
      (a.format === b.format &&
        !!a.visibleChars === !!b.visibleChars &&
        Math.max(a.minChars ?? 0, b.minChars ?? 0) >
          Math.min(a.maxChars ?? Infinity, b.maxChars ?? Infinity)) ||
      (a.format === 'notice' && b.format === 'notice' && a.sources!.join(' ') !== b.sources!.join(' ')) ||
      (a.suite && b.suite && a.suite !== b.suite) ||
      (a.commands && b.commands && JSON.stringify(a.commands) !== JSON.stringify(b.commands)) ||
      (a.format !== b.format &&
        [a.format, b.format].every((f) => ['vectors', 'powershell', 'notice', 'sections'].includes(f)))
    )
      errors.push('任务和人设的交付规范冲突，请先核对格式、来源、命令、长度和禁用词');
  }
  if (t.requiredFiles && checks.some((rule) => rule.target && !t.requiredFiles!.includes(rule.target)))
    errors.push('交付规范指向的文件也须列为必交文件');
  if (
    t.requiredFiles &&
    (t.verification || t.reviewScope) &&
    t.writes.some((f) => !t.requiredFiles!.includes(f))
  )
    errors.push('限定验证或审阅范围的文件须全部交付');
  if (t.verification || t.reviewScope || t.requiredFiles) {
    // A newly scoped file delivery must still have an actual staged artifact.
    if (!agent && t.writes.length) errors.push('文件草稿需在受管回执中逐项核验，不能用人工摘要代交');
    if (agent)
      for (const target of t.requiredFiles ?? t.writes)
        if (!checks.some((d) => d.target === target)) checks.push({ format: 'text', target });
  }
  const brief = [
    describe({ ...role.card, deliverable, acceptance }),
    ...checks.map(deliveryBrief),
    t.rework && '本轮修订要求（保留原验收条件）\n' + t.rework,
    t.requiredFiles &&
      '必须交付文件为 ' + (t.requiredFiles.join('、') || '无') + '，其余允许路径可按需提交。只暂存草稿。',
    '本次仅处理「' + scope + '」',
    t.materials.length ? '输入材料为 ' + t.materials.join('、') : '',
    t.reads.length ? '读取范围为 ' + t.reads.join('、') : '',
    t.writes.length ? '写入目标限于 ' + t.writes.join('、') : '不改项目文件，只交草稿或检查结果',
    readOnly ? '只读，不执行可能修改文件的命令' : '',
    t.verification
      ? '仅使用预装材料' +
        (t.writes.length ? '和暂存草稿工具' : '') +
        '，无终端，不能运行测试。涉及独立实测时仅由验收人提供记录。'
      : '仅使用声明的工具 ' + (t.tools.join('、') || '无'),
    gaps.length ? '以下条目交回负责人，不能猜测或承诺\n' + gaps.join('\n') : '',
    '禁止自行换模、改档、增加委派或执行外部动作',
  ]
    .filter(Boolean)
    .join('\n');
  return {
    id: t.id,
    title: t.title,
    scope,
    kind: t.kind,
    method,
    role,
    ref,
    deliverable,
    acceptance,
    brief,
    ...(checks.length ? { checks } : {}),
    state: 'draft' as State,
    dependsOn: t.dependsOn,
    receiveFrom: t.receiveFrom ?? t.dependsOn,
    waitFor: [] as string[],
    serialAfter: [] as string[],
    wave: null as number | null,
    reads: t.reads,
    writes: t.writes,
    tools: t.tools,
    materials: t.materials,
    checklist: method === 'script' ? t.checklist : undefined,
    demand: suggestion?.demand ?? null,
    route: suggestion?.route ?? null,
    alternative: suggestion?.alternative ?? null,
    candidates: suggestion?.candidates ?? [],
    reasons: suggestion?.reasons ?? (reason ? [reason] : []),
    rejected: suggestion?.rejected ?? [],
    control: agent
      ? {
          required: control,
          available: host.control,
          service,
          readOnly,
          condition: host.condition,
          sample,
          evidence: host.evidence,
          after: host.after,
          limit: host.limit,
          live: false,
        }
      : null,
    boundaries: layers,
    locks: limits.sources,
    withoutDelegation: agent ? '可由原会话自行继续，主模型消耗未知，不继承核验保障' : '无需新增委派',
    warnings,
    errors,
    gaps,
    partial,
  };
}
export type PlanRow = ReturnType<typeof rowFor>;
const collides = (a: string, b: string) => containsPath(a, b) || containsPath(b, a);
function overlap(a: Task, b: Task) {
  return (
    a.writes.some((w) => [...b.writes, ...b.reads].some((r) => collides(w, r))) ||
    b.writes.some((w) => a.reads.some((r) => collides(w, r)))
  );
}
export function plan(
  raw: unknown,
  host: Host,
  get?: Resolve,
  resolveHost?: (base: Snapshot) => Snapshot,
) {
  const p = parsePlan(raw),
    base = snapshot(host, p.hostOptions[host]);
  const cap = resolveHost ? resolveHost(base) : base;
  const ordered = topological(p.tasks);
  const rows: PlanRow[] = [],
    map = new Map<string, PlanRow>(),
    byWave = new Map<number, string[]>();
  for (const t of ordered) {
    const item = rowFor(p, t, cap, get);
    if (item.control && cap.live) item.control.live = true;
    for (const [index, prev] of rows.entries()) {
      const other = ordered[index]!;
      if (overlap(t, other)) {
        if (!t.dependsOn.includes(prev.id)) item.serialAfter.push(prev.id);
        item.warnings.push('与 ' + prev.id + ' 的文件范围重叠，分开安排，建议合并相关修改');
      }
      if (t.materials.some((x) => other.materials.includes(x)))
        item.warnings.push('与 ' + prev.id + ' 共用材料，建议复用已核实摘要，避免重复读取');
    }
    item.waitFor = [...t.dependsOn, ...item.serialAfter];
    const deps = item.waitFor.map((d) => map.get(d)!);
    const held = deps.filter((d) => d.wave === null || d.partial);
    if (held.length)
      item.warnings.push('等待 ' + held.map((d) => d.id).join('、') + ' 解决阻塞或交接成果');
    const manual = ['manual', 'continue'].includes(item.method) || item.control?.required === 'advice';
    if (item.errors.length) item.state = 'blocked';
    else if (item.partial) item.state = 'partial';
    else if (deps.length) item.state = 'waiting';
    if (!item.errors.length && !held.length && !manual) {
      let wave = 1 + Math.max(0, ...deps.map((d) => d.wave ?? 0));
      while ((byWave.get(wave)?.length ?? 0) >= p.maxParallel) wave++;
      if (wave > 1 && item.state === 'draft') item.state = 'waiting';
      item.wave = wave;
      const ids = byWave.get(wave) ?? [];
      ids.push(t.id);
      byWave.set(wave, ids);
    }
    map.set(t.id, item);
    rows.push(item);
  }
  return freeze({
    schema: 'agent-rolecast/plan-v1',
    draftOnly: true,
    canExecute: false,
    goal: p.goal,
    preference: p.preference,
    host: cap,
    maxParallel: p.maxParallel,
    main: p.main ?? '未知',
    rules: 'p7.3',
    boundaries: {
      speed: 'standard',
      autoFallback: false,
      allowSubdelegation: false,
      delegationsPerTask: 1,
      externalActions: false,
    },
    cost: {
      estimate: null,
      basis: '离线规则，无真实费率和已验收用量。主会话、交接、复核与重试费用未知，不承诺节省金额。',
    },
    summary: {
      tasks: rows.length,
      blocked: rows.filter((r) => r.state === 'blocked').length,
      waiting: rows.filter((r) => r.state === 'waiting').length,
      partial: rows.filter((r) => r.partial).length,
      firstWaveAgents: rows.filter((r) => r.wave === 1 && r.method === 'agent').length,
      manual: rows.filter(
        (r) => r.method === 'manual' || r.method === 'continue' || r.control?.required === 'advice',
      ).length,
    },
    waves: [...byWave.entries()].sort(([a], [b]) => a - b).map(([wave, ids]) => ({ wave, ids })),
    rows,
  });
}
export type Plan = ReturnType<typeof plan>;
