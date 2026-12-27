import {
  array,
  choose,
  freeze,
  optional,
  parseJSON,
  pathKey,
  record,
  shape,
  slug,
  str,
  strings,
} from './schema.js';

import { delivery, type Delivery } from './delivery.js';
export const hosts = ['codex', 'dsh'] as const;
export type Host = (typeof hosts)[number];
export const controls = ['advice', 'dispatch', 'turn', 'stream', 'request'] as const;
export type Control = (typeof controls)[number];
export const controlLabels: Record<Control, string> = {
  advice: '仅建议',
  dispatch: '派遣前核对',
  turn: '每轮提交前核对',
  stream: '适配器调用前核对',
  request: '每次出站前强制核对',
};
export const tools = ['read', 'write', 'patch', 'test', 'verify'] as const;
export type Tool = (typeof tools)[number];
export const routeKeys = ['model', 'effort', 'preferModel', 'preferEffort'] as const;
export type Selection = Partial<Record<(typeof routeKeys)[number], string>>;
export interface Policy {
  routes?: Partial<Record<Host, Selection>>;
  control?: Control;
  requiredServiceEvidence?: ('model' | 'effort')[];
  providers?: string[];
  tools?: Tool[];
  paths?: string[];
  readOnly?: 'instruction' | 'required';
}
export type Layer = { source: string; policy: Policy };
export function toolList(value: unknown) {
  return [...new Set(array(value, 'tools', (x) => choose(x, tools, '工具')))];
}
export function modelId(value: unknown) {
  const s = str(value, '模型或档位', 120);
  if (!/^[a-z0-9][a-z0-9_+./-]*$/i.test(s) || /^(auto|default|inherit)$/i.test(s))
    throw Error('需要明确的原生模型或档位');
  return s;
}
export function parsePolicy(raw: unknown): Policy {
  const p = shape(
    raw,
    ['routes', 'control', 'requiredServiceEvidence', 'providers', 'tools', 'paths', 'readOnly'],
    '策略',
  );
  const out: Policy = {};
  if (p.routes !== undefined) {
    const routes = shape(p.routes, hosts, '宿主策略');
    out.routes = {};
    for (const host of hosts)
      if (routes[host] !== undefined) {
        const input = shape(routes[host], routeKeys, host);
        const s: Selection = {};
        for (const k of routeKeys) if (input[k] !== undefined) s[k] = modelId(input[k]);
        out.routes[host] = s;
      }
  }
  if (p.control !== undefined) out.control = choose(p.control, controls, '核验要求');
  if (p.requiredServiceEvidence !== undefined)
    out.requiredServiceEvidence = array(p.requiredServiceEvidence, '服务端证据', (v) =>
      choose(v, ['model', 'effort'], '回执字段'),
    );
  if (p.providers !== undefined) out.providers = strings(p.providers, '提供方');
  if (p.tools !== undefined) out.tools = toolList(p.tools);
  if (p.paths !== undefined) out.paths = array(p.paths, '允许的路径', pathKey);
  if (p.readOnly !== undefined)
    out.readOnly = choose(p.readOnly, ['instruction', 'required'], '只读要求');
  return out;
}
export type Binding = { host: Host; id: string; hash: string; required: boolean };
export function bindings(value: unknown): Binding[] {
  const list = array(value, '身份能力', (raw) => {
    const x = shape(raw, ['host', 'id', 'hash', 'required'], '能力绑定');
    const id = str(x.id, '能力标识', 40),
      hash = str(x.hash, '能力版本', 64);
    if (!/^cap-[a-f0-9]{32}$/.test(id) || !/^[a-f0-9]{64}$/.test(hash))
      throw Error('请从本机能力目录重新绑定');
    if (typeof x.required !== 'boolean') throw Error('请指定该能力是否必需');
    return { id, hash, host: choose(x.host, hosts, '能力宿主'), required: x.required };
  });
  if (
    !list.length ||
    list.length > 16 ||
    new Set(list.map((x) => x.id)).size !== list.length ||
    hosts.some((host) => list.filter((x) => x.host === host).length > 8)
  )
    throw Error('每个宿主可绑定 1 至 8 项不同能力');
  return list;
}
export interface Persona {
  bindings?: Binding[];
  delivery?: Delivery;
  name: string;
  duty: string;
  deliverable: string;
  acceptance: string;
  audience?: string;
  style?: string;
  escalation?: string;
  materials?: string;
  exclusions?: string;
  policy: Policy;
}
export const basics = ['name', 'duty', 'deliverable', 'acceptance'] as const;
export const details = ['audience', 'style', 'escalation', 'materials', 'exclusions'] as const;
export const roleFields = [...basics, ...details, 'policy', 'delivery', 'bindings'];
export function persona(input: unknown): Persona {
  const r = shape(input, roleFields, '人设卡');
  const result = {} as Persona;
  for (const field of basics) result[field] = str(r[field], field, field === 'name' ? 60 : 2000);
  for (const field of details) if (r[field] !== undefined) result[field] = str(r[field], field, 2000);
  if (r.delivery !== undefined) result.delivery = delivery(r.delivery);
  if (r.bindings !== undefined) result.bindings = bindings(r.bindings);
  result.policy = r.policy === undefined ? {} : parsePolicy(r.policy);
  return result;
}
export const templates = freeze({
  engineer: persona({
    name: '工程师',
    duty: '判断技术取舍，按验收规则实现并补测',
    deliverable: '变更摘要、补丁和可复现测试',
    acceptance: '正常和失败路径都有验证，未验证的假设单列',
    escalation: '数据兼容、恢复语义未定时先列出取舍',
    policy: { tools: ['read', 'patch', 'write', 'test', 'verify'] },
  }),
  editor: persona({
    name: '文档编辑',
    duty: '根据已核实材料写清用法与迁移条件',
    deliverable: '供审阅的文档草稿',
    acceptance: '命令和版本前提有来源，冲突条目单列',
    audience: '首次安装或升级的使用者',
    style: '简体中文，先给步骤，再写前提',
    escalation: '发现矛盾交工程师核实',
    exclusions: '不新增兼容性承诺',
    policy: { tools: ['read', 'write', 'patch'] },
  }),
  outreach: persona({
    name: '运营',
    duty: '把已确认的事实改写成适合不同受众的文案',
    deliverable: '可审阅的公告草稿和事实来源',
    acceptance: '承诺有依据，待确认信息留空',
    exclusions: '不发帖、不发信',
    policy: { tools: ['read', 'write'] },
  }),
  release: persona({
    name: '发布负责人',
    duty: '依据本地检查清单核对版本与包内容',
    deliverable: '版本、目标、文件列表与摘要',
    acceptance: '逐项列出结果，停在待发布',
    exclusions: '不安装、不推送、不上传、不发布',
    policy: { tools: ['read', 'verify'] },
  }),
});
export type Builtin = keyof typeof templates;
export const builtinIds = Object.keys(templates) as Builtin[];
export type RoleRecord = {
  id: string;
  revision: number;
  card: Persona;
  archived: boolean;
  origin: string;
  studio?: unknown;
};
export function refOf(role: RoleRecord) {
  return role.id + '@' + role.revision;
}
export function parseRef(raw: unknown) {
  const s = str(raw, '角色引用', 100);
  const m = /^(?:(builtin|personal|project|draft)\/)?([a-z0-9][a-z0-9_-]*)(?:@([1-9]\d{0,6}))?$/.exec(s);
  if (!m) throw Error('角色引用无效 ' + s);
  const scope = m[1] ?? 'builtin',
    name = slug(m[2], '角色 ID');
  return { scope, name, id: scope + '/' + name, revision: m[3] ? Number(m[3]) : undefined };
}
export function builtin(ref: string): RoleRecord {
  const { scope, id, name, revision } = parseRef(ref);
  if (
    scope !== 'builtin' ||
    !Object.hasOwn(templates, name) ||
    (revision !== undefined && revision !== 1)
  )
    throw Error('找不到模板 ' + ref);
  return { id, revision: 1, origin: '内置', archived: false, card: templates[name as Builtin] };
}
export function describe(card: Persona) {
  return [
    card.name + '负责' + card.duty,
    '交付' + card.deliverable,
    '验收标准为' + card.acceptance,
    card.audience && '面向' + card.audience,
    card.materials && '材料限于' + card.materials,
    card.style,
    card.exclusions && '职责边界为' + card.exclusions,
    card.escalation && '需要退回的情形包括' + card.escalation,
  ]
    .filter((part): part is string => !!part)
    .map((part, index, parts) =>
      index === parts.length - 1 || /[。！？.!?]$/u.test(part) ? part : part + '。',
    )
    .join('\n');
}
export function draftFromBrief(brief: string, name?: string): Persona {
  return persona({
    name: optional(name, '名称') ?? '自定义成员',
    duty: str(brief, '职责', 2000),
    deliverable: '可供检查的本地草稿',
    acceptance: '依据明确，待确认项单列',
    policy: { tools: ['read'] },
  });
}

export function exportCard(card: Persona, markdown = false) {
  const data = persona(card);
  if (!markdown) return JSON.stringify(data, null, 2) + '\n';
  const { duty, ...meta } = data;
  return '---\n' + JSON.stringify(meta, null, 2) + '\n---\n\n' + duty + '\n';
}
// Markdown uses a JSON header, so YAML tags and executable extensions have no interpretation.
export function previewCard(raw: string, base?: Persona) {
  if (raw.length > 100000) throw Error('人设卡超过 10 万字符');
  const text = raw
    .replace(/^\uFEFF/, '')
    .replaceAll('\r\n', '\n')
    .trim();
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  const obj = record(parseJSON(m ? m[1]! : text), '人设卡');
  if (m) {
    if (obj.duty !== undefined && m[2]?.trim()) throw Error('Markdown 职责只能写在正文或元数据的一处');
    if (m[2]?.trim()) obj.duty = m[2].trim();
  }
  const issues = Object.keys(obj)
    .filter((k) => !roleFields.includes(k))
    .map((k) => '未识别字段 ' + k);
  const known = Object.fromEntries(Object.entries(obj).filter(([key]) => roleFields.includes(key)));
  let card: Persona | undefined;
  try {
    card = persona(known);
  } catch (e) {
    issues.push((e as Error).message);
  }
  const changes = roleFields.filter(
    (k) => JSON.stringify(known[k]) !== JSON.stringify(base?.[k as keyof Persona]),
  );
  return {
    format: m ? 'markdown' : 'json',
    trusted: false,
    issues,
    changes,
    preview: known,
    card: issues.length ? undefined : card,
  };
}
