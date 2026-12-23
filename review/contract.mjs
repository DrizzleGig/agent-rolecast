import { canonical, ensure, fail } from './json.mjs';
export { canonical, ensure, fail, readJSON } from './json.mjs';
import { bindContext, formatOf, sources } from './context.mjs';
import { withTargets } from './delivery.mjs';
import { validateBudget, taskBudget } from './pricing.mjs';
import { createHash, randomBytes } from 'node:crypto';
import { parsePlan, plan, refOf, parseRef } from '../dist/planner/index.js';
import { shape, choose, integer } from '../dist/planner/schema.js';

export const token = () => randomBytes(32).toString('base64url');
export const digest = (value) => createHash('sha256').update(canonical(value)).digest('hex');

export const HANDOFF = { type: 'accepted-facts', maxBytes: 8192, rawLogs: false };
const diffFields = {
  title: '任务',
  scopeText: '实际范围',
  ref: '人设版本',
  card: '人设内容',
  work: '文件材料和交付权限',
  extensions: '授权的 Skill 和插件',
  brief: '指令',
  deliverable: '交付物',
  acceptance: '验收条件',
  checks: '本地交付规范',
  context: '交接原文与线程复用',
  method: '处理方式',
  main: '主会话',
  host: '宿主',
  entry: '入口',
  provider: '提供方',
  model: '模型',
  effort: '思考档位',
  speed: '速度',
  required: '最低核验',
  tools: '工具',
  writes: '写入目标',
  reads: '读取范围',
  materials: '输入材料',
  deps: '等待验收',
  receiveFrom: '接收来源',
  goal: '目标',
  parallel: '并发上限',
  requestLimit: '请求上限',
  retryLimit: '自动重试上限',
  budget: '预算与费率',
  checklist: '检查清单',
  capability: '入口条件',
  restrictions: '策略',
  blocked: '阻塞原因',
};
function fields(row) {
  if (!row) return {};
  const x = row.contract;
  return {
    ...x,
    ...x.route,
    receiveFrom: sources(x),
    ref: x.persona.ref,
    card: x.persona.card,
    required: x.control?.required ?? null,
  };
}
export function compareDocs(old, doc) {
  const changes = [];
  for (const id of new Set([...(old?.rows ?? []), ...doc.rows].map((r) => r.id))) {
    const a = old?.rows.find((r) => r.id === id),
      b = doc.rows.find((r) => r.id === id);
    if (a?.stamp === b?.stamp) continue;
    const before = fields(a),
      after = fields(b);
    const change = {
      id,
      kind: !a ? 'added' : !b ? 'removed' : a.own === b.own ? 'dependent' : 'edited',
      fields: [],
    };
    if (a && b)
      for (const [key, label] of Object.entries(diffFields)) {
        if (canonical(before[key]) !== canonical(after[key]))
          change.fields.push({ key, label, before: before[key] ?? null, after: after[key] ?? null });
      }
    if (a && b && change.kind === 'dependent')
      change.fields.push({
        key: 'upstream',
        label: '受影响的前序',
        before: null,
        after: b.contract.upstream
          .filter((p, i) => a.contract.upstream[i]?.stamp !== p.stamp)
          .map((p) => p.id),
      });
    if (a && b && !change.fields.length)
      change.fields.push({
        key: 'input',
        label: '工作条件',
        before: a.contract.task,
        after: b.contract.task,
      });
    changes.push(change);
  }
  return changes;
}
export function compile(
  scope,
  id,
  revision,
  input,
  previous,
  roles,
  runtime,
  completed = new Set(),
  engine,
) {
  const source = structuredClone(
    shape(
      input,
      [
        'draft',
        'host',
        'speeds',
        'context',
        'requestLimit',
        'budget',
        ...(runtime?.host === 'dsh' ? ['retryLimit'] : []),
      ],
      '工作方案',
    ),
  );
  const host = choose(source.host, ['codex', 'dsh'], '宿主');
  const normalized = parsePlan(source.draft);
  if (runtime) ensure(host === runtime.host, 'SCOPE', '宿主与当前真实面板不符，许可不能跨宿主复用');
  const dsh = runtime?.host === 'dsh';
  if (dsh) {
    source.requestLimit = integer(source.requestLimit ?? 4, '每项请求上限', 1, 32);
    source.retryLimit = integer(source.retryLimit ?? 0, '每项自动重试上限', 0, 2);
    ensure(source.retryLimit < source.requestLimit, 'INPUT', '重试次数必须小于请求总上限');
  }
  const pinned = new Map();
  // Use the stored role snapshot, even if the library has acquired a newer default.
  for (const r of previous?.rows ?? []) pinned.set(r.ref, r.role);
  for (const t of source.draft.tasks) {
    if (!t.role || !['personal', 'project'].includes(parseRef(t.role).scope)) continue;
    const person = pinned.get(t.role) ?? roles.load(t.role);
    t.role = refOf(person);
    pinned.set(t.role, person);
  }
  const result = plan(source.draft, host, (ref) => pinned.get(ref) ?? roles.load(ref), runtime?.snapshot);
  if (source.budget !== undefined)
    validateBudget(
      source.budget,
      result.rows.map((r) => r.id),
      result.host,
    );
  const contexts =
    source.context === undefined
      ? {}
      : shape(
          source.context,
          normalized.tasks.map((t) => t.id),
          '上下文设置',
        );
  const speeds =
    source.speeds === undefined
      ? {}
      : shape(
          source.speeds,
          normalized.tasks.map((t) => t.id),
          '速度设置',
        );
  if (source.requestLimit !== undefined && source.requestLimit !== null)
    integer(source.requestLimit, '请求数上限');
  const rows = [];
  const config = digest(result.host);
  for (const task of result.rows) {
    const raw = normalized.tasks.find((t) => t.id === task.id);
    const prev = previous?.rows.find((r) => r.id === task.id);
    const deps = task.waitFor;
    const upstream = deps.map((d) => ({ id: d, stamp: rows.find((r) => r.id === d).stamp }));
    const agent = task.method === 'agent';
    const speed = Object.hasOwn(speeds, task.id)
      ? choose(speeds[task.id], ['standard', 'fast'], '速度')
      : 'standard';
    const blocked = [...task.errors];
    const manual =
      ['manual', 'continue'].includes(task.method) &&
      !raw.external &&
      !task.errors.length &&
      !task.partial;
    if (!agent && task.method !== 'script')
      blocked.push(manual ? '自行处理，不签发派遣许可' : '当前工作不能由面板执行或授权');
    if (agent && (!task.route || task.control?.required === 'advice'))
      blocked.push('仅建议或缺少可执行路线');
    if (speed !== 'standard') blocked.push('尚未验证 Fast 入口，请明确改选 Standard');
    const historical = completed.has(task.id) && prev;
    const policy = historical
      ? prev.contract.budget
      : taskBudget(source.budget, task.id, task.route?.model);
    const requestLimit = historical
      ? prev.contract.requestLimit
      : (policy?.task.requestLimit ?? source.requestLimit ?? null);
    const retryLimit = historical
      ? prev.contract.retryLimit
      : (policy?.task.retryLimit ?? source.retryLimit);
    if (agent && dsh) ensure(retryLimit < requestLimit, 'INPUT', task.id + ' 的重试次数必须小于请求上限');
    if (agent && (requestLimit != null || policy?.requestLimit != null) && !dsh)
      blocked.push('现有宿主无法保证硬性请求数上限');
    if (task.partial) blocked.push('请将无争议的范围拆成单独工作项，再提交确认');
    const binding = {
      // A pre-budget worker only understands format 1. Refuse downgrade dispatch.
      format: 1,
      ...(task.checks?.length ? { checks: task.checks } : {}),
      scope,
      id,
      taskId: task.id,
      goal: result.goal,
      main: result.main,
      parallel: result.maxParallel,
      host,
      entry: result.host.entry,
      capability: config,
      version: result.host.testedVersion,
      rules: result.rules,
      task: { ...raw, role: task.ref },
      method: task.method,
      title: task.title,
      scopeText: task.scope,
      persona: { ref: task.ref, card: task.role.card, instructionsDigest: digest(task.brief) },
      brief: task.brief,
      deliverable: task.deliverable,
      acceptance: task.acceptance,
      route: task.route,
      speed,
      reads: task.reads,
      writes: task.writes,
      materials: task.materials,
      tools: task.tools,
      checklist: task.checklist ?? null,
      restrictions: task.boundaries,
      control: task.control,
      limits: result.boundaries,
      requestLimit,
      ...(agent && policy ? { budget: policy } : {}),
      mode: runtime ? host + '-worker' : 'mock-only',
      ...(dsh
        ? {
            retryLimit,
            preset: 'rolecast-' + digest([task.ref, task.role.card, task.brief]).slice(0, 24),
          }
        : {}),
      ...(runtime ? { work: runtime.describe(task, blocked) } : {}),
      manual,
      deps,
      handoff: HANDOFF,
      blocked,
    };
    if (task.role.card.bindings?.length) {
      ensure(engine?.capabilities, 'EXTENSION', '请从项目面板核对扩展');
      const keep =
        prev?.contract.extensions &&
        prev.contract.persona.ref === task.ref &&
        canonical(prev.contract.persona.card.bindings) === canonical(task.role.card.bindings) &&
        prev.contract.host === host &&
        !prev.contract.blocked.length;
      binding.extensions = keep
        ? prev.contract.extensions
        : engine.capabilities.describe(task.role.card, host, blocked);
      const tools = binding.extensions.items.filter((x) => x.kind === 'tool');
      if (tools.length && binding.work) binding.work.tools.push('rolecast_check');
      if (dsh && tools.some((t) => t.required) && requestLimit < 2)
        blocked.push('必需插件至少要有一次工具调用和一次续步，请提高请求上限。');
    }
    // Preserve safe legacy stamps, including accepted manual results. Older workers reject format 5.
    const legacy = prev && prev.contract.format < 5;
    if (
      raw.receiveFrom !== undefined ||
      (deps.length && (!legacy || (!historical && task.serialAfter.length)))
    )
      binding.receiveFrom = task.receiveFrom;
    if (Object.hasOwn(contexts, task.id))
      binding.context = bindContext(contexts[task.id], engine, previous, rows, binding, result.host);
    // An old reader must reject both dispatch (format) and acceptance (rule schema).
    // Keep a historical stamp only when its entire original binding still matches.
    const guarded = (d) => d.requirePass || d.evidenceRecords?.some((r) => r.mode === 'respond');
    const legacyDelivery = historical && prev.contract.format < 10 && !!binding.checks;
    const bindBrief = (brief) => {
      binding.brief = brief;
      binding.persona.instructionsDigest = digest(brief);
      if (dsh) binding.preset = 'rolecast-' + digest([task.ref, task.role.card, brief]).slice(0, 24);
    };
    if (legacyDelivery && task.checks.some((d) => d.evidenceRecords?.some((r) => r.check))) {
      const original = task.brief.replaceAll(
        '缺口按“编号｜无记录｜原因=尚未取得回放授权”填写',
        '缺口按“编号｜无记录｜原因=具体说明”填写',
      );
      if (original === prev.contract.brief) bindBrief(original);
    }
    if (!legacyDelivery && binding.checks?.some(guarded)) {
      binding.checks = binding.checks.map((d) => (guarded(d) ? { ...d, assurance: 2 } : d));
    }
    // New managed file work must deliver each target. Older clients already know
    // how to enforce text/target rules. Do not rewrite an accepted or in-flight receipt.
    if (runtime && agent && binding.work.targets.length && !raw.requiredFiles) {
      const targets = binding.work.targets.filter(
        (target) =>
          !prev?.contract.work?.targets.includes(target) ||
          prev.contract.task.requiredFiles !== undefined ||
          prev.contract.checks?.some((d) => d.target === target),
      );
      if (targets.length) binding.checks = withTargets(binding.checks, targets);
    }
    binding.format = formatOf(binding);
    if (binding.format >= 6) binding.receiveFrom = task.receiveFrom;
    // Recommender updates alone do not invalidate an unchanged approval. A finished
    // route remains historical, even when a new preference would rank it differently.
    if (prev) {
      const oldRules = { ...binding, rules: prev.contract.rules };
      if (digest(oldRules) === prev.own) binding.rules = prev.contract.rules;
      if (
        historical &&
        agent &&
        task.route &&
        prev.route &&
        canonical(upstream) === canonical(prev.contract.upstream) &&
        digest({
          ...oldRules,
          route: prev.route,
          control: { ...binding.control, sample: prev.contract.control.sample },
        }) === prev.own
      ) {
        rows.push(prev);
        continue;
      }
    }
    if (legacyDelivery) {
      if (digest(binding) === prev.own && canonical(upstream) === canonical(prev.contract.upstream)) {
        rows.push(prev);
        continue;
      }
      // A changed task cannot inherit either the historical instruction or its DSH preset.
      if (binding.brief !== task.brief) bindBrief(task.brief);
      binding.checks = binding.checks.map((d) => (guarded(d) ? { ...d, assurance: 2 } : d));
      binding.format = formatOf(binding);
    }
    const own = digest(binding);
    const contract = { ...binding, upstream };
    const same = prev?.own === own && canonical(upstream) === canonical(prev.contract.upstream);
    const since = same ? prev.since : revision;
    rows.push({ ...task, own, contract, since, stamp: digest({ contract, since }) });
  }
  const doc = JSON.parse(
    JSON.stringify({
      scope,
      id,
      revision,
      source,
      ...(runtime ? { proposalId: digest(input.draft) } : {}),
      rows,
      host: result.host,
      main: result.main,
      goal: result.goal,
      parallel: result.maxParallel,
    }),
  );
  return { doc, changes: compareDocs(previous, doc), hash: digest(doc) };
}
export function validateFacts(result) {
  const ok =
    result &&
    result.type === HANDOFF.type &&
    typeof result.text === 'string' &&
    result.text.trim() &&
    Buffer.byteLength(result.text) <= HANDOFF.maxBytes &&
    Object.keys(result).every((k) => ['type', 'text'].includes(k));
  ensure(ok, 'INPUT_CHANGED', '交付物不符合已确认的事实摘要约束');
  return digest(result);
}
