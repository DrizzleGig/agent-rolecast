import { randomUUID, createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { commitRevision } from '../bin/library.mjs';
import { shape, str } from '../dist/planner/schema.js';
import { assignments, refOf } from '../dist/planner/index.js';
import { ensure, canonical, readJSON } from './json.mjs';
import {
  recipe,
  participant,
  flowSummary,
  compileWorkflow,
  bindSteps,
  validateCards,
  hosts,
  active,
} from './workflow.mjs';
import { CapabilityRegistry } from './capabilities.mjs';
import { identity } from './storage.mjs';

const preset = (key, name, summary, steps) => ({
  id: 'team/' + key,
  name,
  summary,
  keywords: [],
  preset: true,
  steps: steps.map(([actor, name, instruction, acceptance, parallel], i) => ({
    ...(parallel ? { parallel: true } : {}),
    actor,
    name,
    instruction,
    acceptance,
    carry: i > 0,
  })),
});
const presets = [
  preset('product', '产品开发团队', '把需求拆成实现方案，审查风险，再交付修改草稿。', [
    [
      'editor',
      '梳理需求',
      '提取用户目标、范围、限制与验收用例。保留实现所需的原文细节。',
      '列明尚未确认的假设',
    ],
    [
      'engineer',
      '设计实现',
      '根据需求拟定实现和验证方案，保留需求要点与必要上下文。',
      '描述边界条件与回退办法',
    ],
    [
      'reviewer',
      '审查方案',
      '检查前一步的设计、遗漏及兼容风险。将原方案与修订意见一起交接。',
      '区分已验证事实与建议',
    ],
    [
      'engineer',
      '交付修改稿',
      '根据方案和审阅意见给出修改草稿，列出还需执行的验证。',
      '不宣称未执行的测试已通过',
    ],
  ]),
  preset('copy', '文案创作团队', '确定受众、撰写文案、审阅事实，最后交回可用成稿。', [
    ['editor', '受众定位', '明确读者、可用事实和语气，保留文案必须引用的材料。', '不虚构卖点'],
    ['writer', '文案初稿', '按定位拟写文案，保留事实依据便于审阅。', '提供一份完整初稿'],
    [
      'reviewer',
      '事实审阅',
      '核对事实、承诺与禁用表达。交付原文及逐条修改意见。',
      '交接中包含待修改原文',
    ],
    ['writer', '成稿', '结合审阅意见修改，只交付正式文案。', '不含修改过程，不对外发送'],
  ]),
  preset('review', '代码审查团队', '根据提交材料找出变更风险，给出可复验的审查结论。', [
    [
      'engineer',
      '变更分析',
      '梳理变更路径、关键代码和潜在影响，交接必要的原始片段和定位。',
      '区分事实与待证实的推断',
    ],
    [
      'reviewer',
      '独立复核',
      '复核关键片段，按严重程度列出有依据的问题和复验办法。',
      '无依据的问题不作确定结论',
    ],
  ]),
  preset('docs', '文档交付团队', '从技术事实到操作说明，核对步骤后输出文档。', [
    ['engineer', '技术核对', '整理功能、版本前提、命令和可见结果，保留来源。', '标记尚未验证的命令'],
    ['editor', '撰写指南', '面向初次使用者编排说明，附技术依据供审阅。', '覆盖前提、操作和结果'],
    ['reviewer', '可用性检查', '检查步骤是否缺项，交接原稿和更正意见。', '保留依据和未测项'],
    ['editor', '文档定稿', '合并原稿与修订建议，交付完整可读文档。', '保留必要的限制说明'],
  ]),
  preset('parallel', '并行策划团队', '先梳理材料，再同时写初稿、核查事实，最后汇总成稿。', [
    [
      'editor',
      '整理简报',
      '梳理用户目标、可用事实与原文片段，列出缺失信息。简报供两位成员分别使用。',
      '保留两条分支都需要的事实和限制',
    ],
    ['writer', '拟写初稿', '依据已验收简报，独立完成文案初稿。', '交付完整草稿，不添加未经核实的事实'],
    [
      'reviewer',
      '核查事实',
      '依据同一份简报，独立列出有证据的卖点和应避免的承诺。',
      '每条建议注明依据或不确定性',
      true,
    ],
    [
      'writer',
      '合并定稿',
      '结合初稿和事实核查意见，删去证据不足的承诺，只交付最终文案。',
      '核实两项输入，不对外发送',
    ],
  ]),
];

const keyPattern = /^team\/([a-f0-9]{32})@([1-9]\d{0,6})$/;
export { fields as teamFields };
function fields(data, stored = false) {
  const x = shape(data, ['name', 'summary', 'keywords', 'steps'], '团队模板');
  const { steps, keywords } = recipe(
    { template: 'writer', keywords: x.keywords, steps: x.steps },
    stored,
    true,
  );
  ensure(
    steps.every((s) => s.actor && s.actor !== 'self'),
    'INPUT',
    '团队的每一步都要选择明确的执行身份',
  );
  return { name: str(x.name, '团队名称', 48), summary: str(x.summary, '团队用途', 180), steps, keywords };
}
function readLatest(lib, key) {
  const dir = join(lib.teamDir, key);
  const revision = existsSync(dir)
    ? readdirSync(dir)
        .filter((n) => /^[1-9]\d{0,6}\.json$/.test(n))
        .map((n) => parseInt(n, 10))
        .sort((a, b) => b - a)[0]
    : null;
  if (!revision) return null;
  return readRevision(lib, key, revision);
}
function readRevision(lib, key, revision) {
  const dir = join(lib.teamDir, key);
  const record = readJSON(readFileSync(join(dir, revision + '.json'), 'utf8'));
  ensure(
    record?.id === 'team/' + key && record.revision === revision && typeof record.archived === 'boolean',
    'INPUT',
    '团队记录无效',
  );
  const { name, summary, steps, keywords } = record;
  return {
    id: record.id,
    revision,
    archived: record.archived,
    ...fields({ name, summary, steps, keywords }, true),
  };
}
function records(lib, all = false) {
  if (!lib.teamDir || !existsSync(lib.teamDir)) return [];
  return readdirSync(lib.teamDir, { withFileTypes: true })
    .filter((x) => x.isDirectory() && /^[a-f0-9]{32}$/.test(x.name))
    .map((x) => readLatest(lib, x.name))
    .filter((x) => x && (all || !x.archived));
}
function current(lib, ref) {
  const match = typeof ref === 'string' && ref.match(keyPattern);
  ensure(match, 'INPUT', '请选择带版本号的项目团队');
  const row = readLatest(lib, match[1]);
  ensure(row && refOf(row) === ref, 'STALE_TEAM', '团队已变更，请重新打开团队库核对');
  return row;
}
const scope = (caps) => (caps?.host ? [caps.host] : hosts);
function builtins(lib, caps) {
  const data = structuredClone(presets);
  caps ??= new CapabilityRegistry({}, lib.root, identity(lib.project, 'rolecast-bindings-v1').scope);
  bindSteps(
    { capabilities: caps },
    data.flatMap((r) => r.steps),
    [],
    scope(caps),
  );
  return data;
}
function describe(lib, row, defaults) {
  const flow = row.steps.map((step, i) => {
    const detail = flowSummary(lib, row, step, i, defaults);
    if (!detail.unavailable) return detail;
    try {
      const before = lib.load(step.actor, true),
        now = lib.load(before.id, true);
      return {
        ...detail,
        name: before.card.name,
        previous: before.revision,
        next: now.revision,
        removed: now.archived,
        updated: now.card.name,
        changed: ['模型与档位', '插件与 Skill', '验收标准', '工作内容'].filter((_, i) => {
          const keys = [
            ['policy'],
            ['bindings'],
            ['delivery', 'acceptance'],
            ['name', 'duty', 'deliverable', 'style', 'audience', 'exclusions'],
          ][i];
          return keys.some((k) => canonical(before.card[k]) !== canonical(now.card[k]));
        }),
      };
    } catch {
      return detail;
    }
  });
  return {
    id: row.preset ? row.id : refOf(row),
    preset: !!row.preset,
    revision: row.revision,
    archived: !!row.archived,
    name: row.name,
    summary: row.summary,
    keywords: row.keywords,
    team: true,
    custom: true,
    flow,
    steps: row.steps.map(({ pins, ...step }) => step),
    stamp: createHash('sha256').update(canonical(row)).digest('hex'),
  };
}
export function teamItems(lib, caps, all = false, defaults) {
  return [...builtins(lib, caps), ...records(lib, all)].map((row) => describe(lib, row, defaults));
}
// Historical versions are only for analysis. Never pass them to teamDraft or grant permissions.
export function teamHistory(lib, caps) {
  const all = teamItems(lib, caps, true);
  const versions = [];
  for (const t of all) {
    versions.push({ ...t, current: !t.archived });
    if (t.preset) continue;
    const key = t.id.slice(5).split('@')[0];
    for (const name of readdirSync(join(lib.teamDir, key))) {
      if (!/^[1-9]\d{0,6}\.json$/.test(name)) continue;
      const n = Number(name.split('.')[0]);
      if (n >= t.revision) continue;
      const stored = readRevision(lib, key, n);
      versions.push({ ...describe(lib, stored), current: false });
    }
  }
  return versions;
}
function persist(lib, previous, body, archived) {
  if (!archived) {
    const taken = [
      ...presets,
      ...records(lib).filter((r) => r.id !== previous?.id),
      ...active(lib).map((x) => x.card),
      ...assignments.map((x) => x.card),
    ];
    ensure(
      !taken.some((r) => r.name.toLowerCase() === body.name.toLowerCase()),
      'INPUT',
      '团队或身份名称已存在，请换一个名称',
    );
  }
  const key = previous?.id.slice(5) ?? randomUUID().replaceAll('-', '');
  if (previous) current(lib, refOf(previous));
  const next = {
    ...body,
    id: 'team/' + key,
    revision: (previous?.revision ?? 0) + 1,
    archived,
    savedAt: new Date().toISOString(),
  };
  commitRevision(join(lib.teamDir, key), next);
  return refOf(next);
}
export async function saveTeam(e, spec) {
  const { ref, team } = shape(spec, ['ref', 'team'], '团队模板');
  const lib = e.roles;
  const previous = ref === null ? null : current(lib, ref);
  ensure(!previous?.archived, 'INPUT', '请先恢复团队');
  const row = fields(team);
  const writable = scope(e.capabilities);
  bindSteps(e, row.steps, previous?.steps ?? [], writable);
  const resolve = () => row.steps.map((s, i) => participant(lib, row, s, i).card);
  const cards = resolve();
  for (const host of writable) {
    for (const c of cards) {
      ensure(
        c.duty.length <= 1150 && c.acceptance.length <= 1500,
        'INPUT',
        '请先缩短成员的职责或验收要求',
      );
      if (e.runtime && c.bindings?.length)
        ensure(
          c.bindings.some((b) => b.host === host),
          'SCOPE',
          c.name + ' 仅在另一宿主绑定能力，请先为当前宿主配置',
        );
    }
    await validateCards(e, host, cards);
  }
  resolve();
  return persist(lib, previous, row, false);
}
export function archiveTeam(e, spec) {
  const { ref, archived } = shape(spec, ['ref', 'archived'], '归档团队');
  const row = current(e.roles, ref);
  ensure(typeof archived === 'boolean' && row.archived !== archived, 'INPUT', '请核对归档状态');
  return persist(
    e.roles,
    row,
    fields({ name: row.name, summary: row.summary, keywords: row.keywords, steps: row.steps }, true),
    archived,
  );
}
export function teamDraft(lib, spec, caps) {
  const { title, role, stamp } = shape(spec, ['title', 'role', 'stamp'], '团队任务');
  const row = presets.some((p) => p.id === role)
    ? builtins(lib, caps).find((p) => p.id === role)
    : current(lib, role);
  ensure(!row.archived, 'STALE_TEAM', '该团队已归档');
  if (stamp !== undefined)
    ensure(stamp === describe(lib, row).stamp, 'STALE_TEAM', '团队或模板默认能力已改变，请重新核对');
  return compileWorkflow(lib, row, row.steps, str(title, '任务', 300));
}
export function teamNames(lib) {
  return [...presets, ...records(lib)].map((r) => ({
    id: r.preset ? r.id : refOf(r),
    name: r.name,
    keywords: r.keywords,
  }));
}
