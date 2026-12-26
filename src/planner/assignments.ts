import { names } from './hosts.js';
import { persona, templates, type Persona } from './personas.js';
import { choose, freeze, shape, str } from './schema.js';
import { matchRole } from './match.js';
export { matchRole };
export { matchCustom, recommendTeams, workCategory, historyPicks } from './match.js';

// A draft carries the actual card, including both strict routes. Reopening one does
// not depend on today's presets. Builtin @1 stays compatible with adaptive plans.
function fixed(card: Persona, codex: string, dsh: string) {
  return persona({
    ...card,
    policy: {
      ...card.policy,
      routes: {
        codex: { model: names.SOL, effort: codex },
        dsh: { model: names.FLASH, effort: dsh },
      },
    },
  });
}
const definitions = {
  writer: {
    kind: 'outreach',
    summary: '产品文案、标题与润色',
    related: ['write-like-me', 'documents'],
    card: fixed(
      persona({
        name: '文案作者',
        duty: '按受众和语气撰写可直接审阅的文案，保留事实边界',
        deliverable: '文案正文',
        acceptance: '符合指定语气和长度，未提供的事实不杜撰',
        exclusions: '不代发、不承诺未确认的功能或数字',
        policy: { tools: ['read', 'write'] },
      }),
      'medium',
      'low',
    ),
  },
  editor: {
    kind: 'document',
    summary: 'README、教程与用法说明',
    related: ['documents', 'pdf', 'pages', 'office', 'dsh-doc'],
    card: fixed(templates.editor, 'low', 'low'),
  },
  engineer: {
    kind: 'build',
    summary: '技术方案、修复与测试草稿',
    related: ['dev-check', 'github', 'figma'],
    card: fixed(templates.engineer, 'high', 'high'),
  },
  reviewer: {
    kind: 'review',
    summary: '只读审阅、风险与补证建议',
    related: ['dev-check', 'github', 'pdf', 'review-agent'],
    card: fixed(
      persona({
        name: '审阅员',
        duty: '对照提供的材料核对结论，只报告有依据的问题',
        deliverable: '按影响排序的审阅意见与复核步骤',
        acceptance: '每条意见有依据，单列未验证部分',
        exclusions: '不修改文件，不代替独立实测',
        policy: { tools: ['read'], readOnly: 'instruction' },
      }),
      'high',
      'high',
    ),
  },
  outreach: {
    kind: 'outreach',
    summary: '社群公告、活动与渠道改写',
    related: ['write-like-me', 'pages', 'presentations'],
    card: fixed(templates.outreach, 'low', 'low'),
  },
  release: {
    kind: 'verify',
    summary: '本地核包与版本核对',
    related: ['dev-check', 'github'],
    card: templates.release,
  },
} as const;
export const assignments = freeze(Object.entries(definitions).map(([id, item]) => ({ id, ...item })));
export function roleDraft(input: unknown) {
  const request = shape(input, ['title', 'role', 'bindings'], '按身份分工');
  const title = str(request.title, '任务', 300);
  const role =
    request.role === undefined
      ? matchRole(title)
      : choose(
          request.role,
          assignments.map((x) => x.id),
          '身份',
        );
  const item = assignments.find((x) => x.id === role);
  if (!item) throw Error('未识别出明确的工作类型，请指定一个身份');
  if (item.id === 'release' && request.bindings !== undefined) throw Error('本地核包不调用扩展');
  const card =
    request.bindings === undefined
      ? structuredClone(item.card)
      : persona({ ...item.card, bindings: request.bindings });
  const id = 'draft/' + item.id;
  return {
    goal: title,
    roles: { [id]: card },
    tasks: [
      {
        id: 'T1',
        title,
        role: id + '@1',
        kind: item.kind,
        ...(item.id === 'release' ? { checklist: '已审核的本地核包清单' } : { method: 'agent' }),
      },
    ],
  };
}
