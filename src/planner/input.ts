import {
  array,
  choose,
  flag,
  integer,
  optional,
  pathKey,
  record,
  shape,
  slug,
  str,
  strings,
} from './schema.js';
import {
  hosts,
  parsePolicy,
  parseRef,
  persona,
  toolList,
  type Builtin,
  type Host,
  type Persona,
  type Policy,
} from './personas.js';
import { environment, workNeeds, type Environment } from './hosts.js';

import { delivery } from './delivery.js';
export const kinds = [
  'diagnose',
  'review',
  'design',
  'build',
  'document',
  'outreach',
  'verify',
  'general',
] as const;
export type Kind = (typeof kinds)[number];
export const preferences = ['balanced', 'economy', 'speed', 'quality'] as const;
export type Preference = (typeof preferences)[number];
export const judgments = ['fixed', 'bounded', 'open'] as const;
export const defaults: Record<Kind, Builtin> = {
  diagnose: 'engineer',
  review: 'engineer',
  design: 'engineer',
  build: 'engineer',
  document: 'editor',
  outreach: 'outreach',
  verify: 'release',
  general: 'engineer',
};

function infer(title: string): Kind {
  if (/公告|文案|社群|推文|海报|宣传|运营|newsletter/i.test(title)) return 'outreach';
  if (/(审阅|核对|复核).*(迁移|证据|兼容)|(迁移|兼容).*(证据|审阅|复核)/.test(title)) return 'review';
  if (/文档|迁移说明|手册|readme|发布说明|指南|校对/i.test(title)) return 'document';
  if (/核包|发版|发布|打包|核对版本|检查清单|校验包|package check/i.test(title)) return 'verify';
  if (/诊断|排查|根因|故障定位|复现故障|debug\b|diagnos|root cause/i.test(title)) return 'diagnose';
  if (/架构|取舍|方案|设计|诊断|排查|根因|判断/i.test(title)) return 'design';
  if (/代码|开发|实现|测试|补测|修复|重构|fix|implement/i.test(title)) return 'build';
  return 'general';
}
export function task(raw: unknown) {
  const r = shape(
    raw,
    [
      'id',
      'title',
      'kind',
      'role',
      'judgment',
      'reviewScope',
      'verification',
      'impact',
      'dependsOn',
      'receiveFrom',
      'reads',
      'writes',
      'requiredFiles',
      'tools',
      'contextTokens',
      'missing',
      'conflicts',
      'safePart',
      'method',
      'checklist',
      'delivery',
      'deliverable',
      'acceptance',
      'rework',
      'policy',
      'materials',
      'handoff',
      'external',
    ],
    '工作项',
  );
  const title = str(r.title, '任务名称', 300);
  const reviewScope =
    r.reviewScope === undefined ? undefined : choose(r.reviewScope, ['facts', 'risk'], '审阅范围');
  const verification =
    r.verification === undefined
      ? undefined
      : choose(r.verification, ['draft', 'independent', 'execute'], '测试方式');
  const kind = reviewScope
    ? 'review'
    : r.kind === undefined
      ? infer(title)
      : choose(r.kind, kinds, '工作类型');
  const judgment =
    reviewScope === 'risk'
      ? 'open'
      : reviewScope === 'facts'
        ? 'bounded'
        : r.judgment === undefined
          ? /未决|未定|跨模块|需要判断|需要推理|权衡|诊断|定位根因|推导|评估.*兼容|判断.*迁移/i.test(
              title,
            ) ||
            kind === 'design' ||
            kind === 'diagnose'
            ? 'open'
            : kind === 'build' || kind === 'general' || kind === 'review'
              ? 'bounded'
              : 'fixed'
          : choose(r.judgment, judgments, '判断范围');
  const missing = r.missing === undefined ? [] : strings(r.missing, '缺少材料');
  const conflicts = r.conflicts === undefined ? [] : strings(r.conflicts, '冲突');
  if (
    !conflicts.length &&
    /海报|表单|报名表|名额/.test(title) &&
    new Set(title.match(/\d+\s*人(?!次)/g)?.map((s) => s.replace(/\s/g, ''))).size > 1 &&
    !/分别|已确认|以.+为准/.test(title)
  )
    conflicts.push('出现多个不同的人数，请核对适用范围与权威来源');
  if (
    !missing.length &&
    !conflicts.length &&
    /来源矛盾|信息不足|资料不足|待核实|尚未确认|不一致|说法冲突|名额冲突|迁移冲突|互相矛盾|来源冲突/.test(
      title,
    )
  )
    conflicts.push('任务描述中存在不确定信息，需要负责人核实来源');
  const handoff =
    r.handoff === undefined
      ? /改.*错别字|改个字|纠正拼写|修正错字|fix a typo/i.test(title)
        ? 'tiny'
        : 'normal'
      : choose(r.handoff, ['normal', 'tiny', 'ongoing', 'large'], '交接成本');
  const reads = r.reads === undefined ? [] : array(r.reads, '读取路径', pathKey);
  const writes = r.writes === undefined ? [] : array(r.writes, '写入路径', pathKey);
  const requiredFiles =
    r.requiredFiles === undefined ? undefined : array(r.requiredFiles, '必交文件', pathKey);
  if (
    requiredFiles &&
    (!writes.length ||
      requiredFiles.some((path) => !writes.includes(path)) ||
      new Set(requiredFiles).size !== requiredFiles.length)
  )
    throw Error('必交文件应从允许提交的路径中选择，不能重复');
  const required = new Set(toolList(r.tools === undefined ? ['read'] : r.tools));
  if (reads.length) required.add('read');
  if (writes.length && !required.has('patch')) required.add('write');
  const method =
    r.method === undefined
      ? 'auto'
      : choose(r.method, ['auto', 'agent', 'manual', 'continue', 'script'], '处理方式');
  if (method === 'script' || (r.checklist && method === 'auto')) required.add('verify');
  const external =
    flag(r.external, '外部动作') ||
    /^(正式|立即|直接|现在|请)(发布|发帖|推送|上传|发信|安装|发送)|^(发布到|推送到|上传到|发送给|发帖|git push\b|npm publish\b)/i.test(
      title,
    );
  const ref = r.role === undefined ? defaults[kind] : str(r.role, '人设引用');
  parseRef(ref);
  const id = slug(r.id, '任务 ID');
  const dependsOn =
    r.dependsOn === undefined ? [] : [...new Set(array(r.dependsOn, '依赖', (x) => slug(x, '依赖 ID')))];
  const sources =
    r.receiveFrom === undefined
      ? undefined
      : array(r.receiveFrom, '接收来源', (x) => slug(x, '接收来源 ID'));
  if (
    sources &&
    (new Set(sources).size !== sources.length ||
      sources.some((from) => from === id || !dependsOn.includes(from)))
  )
    throw Error(id + ' 的接收来源必须是本项明确依赖的其他任务，不可重复');
  const deliverable = optional(r.deliverable, '交付物'),
    acceptance = optional(r.acceptance, '验收标准');
  const needs = workNeeds({ title, deliverable, acceptance, tools: [...required], verification });
  if (reviewScope && (!needs.evidence || needs.migration))
    throw Error('仅迁移或兼容审阅可以调整判断范围，实际迁移交由人工处理');
  if (reviewScope && r.judgment !== undefined) choose(r.judgment, judgments, '判断范围');
  if (
    reviewScope === 'facts' &&
    (r.judgment === 'open' || r.impact === 'high' || missing.length || conflicts.length)
  )
    throw Error('明示开放判断、高后果、缺料或冲突时不能缩为事实整理');
  if (reviewScope && r.kind !== undefined) choose(r.kind, kinds, '工作类型');
  const spec = r.delivery === undefined ? undefined : delivery(r.delivery);
  return {
    id,
    title,
    ...(reviewScope ? { reviewScope } : {}),
    ...(verification ? { verification } : {}),
    kind,
    role: ref,
    judgment,
    handoff,
    impact: r.impact === undefined ? 'normal' : choose(r.impact, ['normal', 'high'], '后果'),
    method,
    external,
    reads,
    writes,
    ...(requiredFiles ? { requiredFiles } : {}),
    tools: [...required],
    materials: r.materials === undefined ? [] : strings(r.materials, '输入材料'),
    checklist: optional(r.checklist, '已审核清单名称', 120),
    ...(verification === 'independent'
      ? { delivery: { format: 'text' as const, ...spec, testProof: true } }
      : spec
        ? { delivery: spec }
        : {}),
    deliverable,
    acceptance,
    missing,
    conflicts,
    ...(r.rework !== undefined ? { rework: str(r.rework, '返工要求', 600) } : {}),
    safePart: optional(r.safePart, '可独立处理的部分'),
    contextTokens: integer(r.contextTokens ?? 0, '上下文', 0),
    dependsOn,
    ...(sources ? { receiveFrom: dependsOn.filter((from) => sources.includes(from)) } : {}),
    policy: r.policy === undefined ? {} : parsePolicy(r.policy),
  };
}
export type Task = ReturnType<typeof task>;
export interface PlanInput {
  goal: string;
  preference: Preference;
  maxParallel: number;
  tasks: Task[];
  roles: Record<string, Persona>;
  policy: Policy;
  hostOptions: Partial<Record<Host, Environment>>;
  rolePolicies: Record<string, Policy>;
  main?: string;
}
export function parsePlan(raw: unknown): PlanInput {
  const p = shape(
    raw,
    [
      'goal',
      'preference',
      'maxParallel',
      'tasks',
      'roles',
      'policy',
      'hostOptions',
      'rolePolicies',
      'main',
    ],
    '分工草稿',
  );
  const result: PlanInput = {
    goal: str(p.goal, '工作目标', 1200),
    preference: choose(p.preference === undefined ? 'balanced' : p.preference, preferences, '推荐倾向'),
    maxParallel: integer(p.maxParallel === undefined ? 2 : p.maxParallel, '并发上限', 1, 32),
    tasks: array(p.tasks, '工作项', (x) => task(x)),
    roles: {},
    policy: p.policy === undefined ? {} : parsePolicy(p.policy),
    hostOptions: {},
    rolePolicies: {},
  };
  if (!result.tasks.length) throw Error('至少需要一个工作项');
  if (p.main !== undefined) result.main = str(p.main, '当前会话');
  if (p.roles !== undefined)
    for (const [key, card] of Object.entries(record(p.roles, '本次角色'))) {
      const ref = parseRef(key);
      if (ref.scope !== 'draft' || ref.revision !== undefined) throw Error('本次副本请使用 draft/标识');
      result.roles[key] = persona(card);
    }
  if (p.rolePolicies !== undefined)
    for (const [key, pol] of Object.entries(record(p.rolePolicies, '项目角色限制'))) {
      const ref = parseRef(key);
      if (ref.revision !== undefined) throw Error('项目限制请引用不带版本的角色 ID');
      if (Object.hasOwn(result.rolePolicies, ref.id)) throw Error('重复的角色策略 ' + ref.id);
      result.rolePolicies[ref.id] = parsePolicy(pol);
    }
  const configured = p.hostOptions === undefined ? {} : shape(p.hostOptions, hosts, '入口配置');
  for (const host of hosts)
    if (configured[host] !== undefined) result.hostOptions[host] = environment(host, configured[host]);
  return result;
}

export function topological(tasks: Task[]): Task[] {
  const map = new Map(tasks.map((t) => [t.id, t]));
  if (map.size !== tasks.length) throw Error('任务 ID 重复');
  const active = new Set<string>(),
    done = new Set<string>(),
    ordered: Task[] = [];
  function visit(id: string) {
    if (done.has(id)) return;
    const item = map.get(id);
    if (!item) throw Error('依赖的任务不存在 ' + id);
    if (active.has(id)) throw Error('依赖成环 ' + [...active, id].join(' → '));
    active.add(id);
    item.dependsOn.forEach(visit);
    active.delete(id);
    done.add(id);
    ordered.push(item);
  }
  tasks.forEach((t) => visit(t.id));
  return ordered;
}
