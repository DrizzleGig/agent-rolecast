import { assignments, bindings, parseRef, persona, refOf, snapshot } from '../dist/planner/index.js';
import { choose, shape, str, array } from '../dist/planner/schema.js';
import { ensure, canonical } from './json.mjs';
const bases = assignments.filter((x) => x.id !== 'release');
const hosts = ['codex', 'dsh'];
const studioRecord = (r) => r.id.startsWith('project/') && !!r.studio;
const active = (lib) => lib.list().filter(studioRecord);
function recipe(input, stored = true, team = false) {
  const raw = shape(input, ['template', 'keywords', 'steps'], '工作流程');
  const template = choose(
    raw.template,
    bases.map((x) => x.id),
    '模板',
  );
  const keywords = [...new Set(array(raw.keywords, '匹配词', (v) => str(v, '匹配词', 32).toLowerCase()))];
  ensure(keywords.length <= 12, 'INPUT', '最多设置 12 个匹配词');
  const steps = array(raw.steps, '阶段', (value, i) => {
    const step = shape(
      value,
      [
        'name',
        'instruction',
        'acceptance',
        'carry',
        'actor',
        ...(team ? ['parallel'] : []),
        ...(stored ? ['pins'] : ['expected']),
      ],
      '阶段',
    );
    const actor = step.actor === undefined ? undefined : str(step.actor, '步骤身份', 96);
    const builtin = bases.some((x) => x.id === actor);
    ensure(
      !actor || actor === 'self' || builtin || /^project\/studio-[a-z0-9-]+@[1-9][0-9]*$/.test(actor),
      'INPUT',
      '请选择当前身份、可派遣模板或带版本的项目身份',
    );
    ensure(
      (step.pins === undefined && step.expected === undefined) || builtin,
      'INPUT',
      '仅内置模板可存储默认能力',
    );
    if (step.expected !== undefined) ensure(Array.isArray(step.expected), 'INPUT', '无效的模板绑定');
    if (step.parallel !== undefined)
      ensure(
        typeof step.parallel === 'boolean' && (!step.parallel || i > 0),
        'INPUT',
        '并行步骤必须有同组的前一项',
      );
    ensure(typeof step.carry === 'boolean', 'INPUT', '请指定交接方式');
    return {
      ...(step.parallel ? { parallel: true } : {}),
      ...(actor ? { actor } : {}),
      ...(step.pins !== undefined ? { pins: bindings(step.pins) } : {}),
      ...(step.expected !== undefined
        ? { expected: step.expected.length ? bindings(step.expected) : [] }
        : {}),
      name: str(step.name, '第 ' + (i + 1) + ' 步名称', 50),
      instruction: str(step.instruction, '第 ' + (i + 1) + ' 步要求', 800),
      acceptance: step.acceptance ? str(step.acceptance, '阶段验收', 400) : '',
      carry: i > 0 && step.carry,
    };
  });
  ensure(steps.length >= 1 && steps.length <= 6, 'INPUT', '每个流程需要 1 至 6 步');
  for (const s of steps.slice(1)) {
    if (!s.parallel) break;
    s.carry = false;
  }
  return { template, keywords, steps };
}
// A participant contributes exactly one card. Never expand a participant's workflow.
function participant(lib, owner, step, index) {
  const actor = step.actor;
  if (!actor || actor === 'self')
    return {
      card: owner.card,
      template: owner.studio.template,
      ref: refOf(owner),
      prepare: !actor && index < owner.studio.steps.length - 1,
    };
  const template = bases.find((t) => t.id === actor);
  if (template)
    return {
      card: step.pins ? persona({ ...template.card, bindings: step.pins }) : template.card,
      template: template.id,
      ref: actor,
    };
  const row = current(lib, actor);
  ensure(!row.archived && row.id !== owner.id, 'STALE_ROLE', '协作身份已归档或引用了自身，请重新选择');
  return { card: row.card, template: recipe(row.studio).template, ref: actor };
}
function flowSummary(lib, owner, step, index, defaults) {
  try {
    const { card, template, ref, prepare } = participant(lib, owner, step, index);
    const pins = prepare ? [] : (card.bindings ?? []);
    return {
      ...(defaults && bases.some((b) => b.id === step.actor)
        ? {
            defaultChanges: Object.entries(defaults)
              .filter(
                ([h, d]) =>
                  canonical(pins.filter((p) => p.host === h)) !== canonical(d[step.actor] ?? []),
              )
              .map(([h]) => h),
          }
        : {}),
      name: card.name,
      template,
      ref,
      prepare: !!prepare,
      routes: card.policy.routes,
      acceptance: prepare
        ? step.acceptance || '按本步要求验收'
        : [card.acceptance, step.acceptance].filter(Boolean).join('。'),
      delivery: prepare ? step.name : card.deliverable,
      bound: Object.fromEntries(hosts.map((h) => [h, pins.filter((p) => p.host === h).length])),
    };
  } catch {
    return { unavailable: true, name: '请重新选择身份' };
  }
}
function models(e, host) {
  const base = snapshot(host, { proPreset: true });
  return (e.runtime?.host === host ? e.runtime.snapshot(base) : base).models.map(
    ({ model, efforts }) => ({ model, efforts }),
  );
}
function current(lib, ref) {
  const { scope, id, revision } = parseRef(ref);
  ensure(scope === 'project' && revision, 'INPUT', '请指定项目身份版本');
  const old = lib.load(id, true);
  ensure(studioRecord(old) && old.revision === revision, 'STALE_ROLE', '身份已变更，请重新打开工作室');
  return old;
}

export function bindSteps(e, steps, prior, writable) {
  // Freeze template defaults here so CLI, inbox and panel produce the same draft.
  const defaults = new Map();
  for (const step of steps) {
    if (!bases.some((base) => base.id === step.actor)) continue;
    const pins = hosts.flatMap((host) => {
      if (!writable.includes(host))
        return prior.find((p) => p.actor === step.actor)?.pins?.filter((p) => p.host === host) ?? [];
      if (!defaults.has(host)) defaults.set(host, e.capabilities.defaults(host));
      return defaults.get(host)[step.actor] ?? [];
    });
    if (step.expected) {
      ensure(
        canonical(pins.filter((p) => writable.includes(p.host))) === canonical(step.expected),
        'EXTENSION_CHANGED',
        '模板默认能力已变更，请重新打开面板并核对',
      );
      delete step.expected;
    }
    if (pins.length) step.pins = bindings(pins);
  }
}
export async function validateCards(e, host, cards) {
  const pins = (r) => r.bindings?.filter((p) => p.host === host) ?? [];
  const available = models(e, host);
  for (const c of cards) {
    const selected = c.policy.routes?.[host];
    ensure(
      selected &&
        Object.keys(selected).length === 2 &&
        available.some((m) => m.model === selected.model && m.efforts.includes(selected.effort)),
      'ROUTE',
      c.name + ' 在 ' + host + ' 缺少指定的模型或档位，请重新选择',
    );
  }
  const attached = cards.filter((c) => pins(c).length);
  if (attached.length) {
    await e.capabilities.refresh(host);
    for (const c of attached) {
      const blocked = [];
      e.capabilities.describe(c, host, blocked);
      ensure(!blocked.length, 'EXTENSION_CHANGED', c.name + ' · ' + blocked.join('。'));
    }
  }
}
// Resolve each participant exactly once into the draft. Never expand a nested workflow.
export function compileWorkflow(lib, row, steps, goal) {
  const roles = {};
  let previous = [],
    group = [];
  const tasks = steps.map((step, i) => {
    const { card: source, template, ref, prepare } = participant(lib, row, step, i);
    const preset = bases.find((x) => x.id === template);
    if (!step.parallel) {
      previous = group;
      group = [];
    }
    group.push('T' + (i + 1));
    const key = ref.startsWith('project/') ? ref.slice(8).replace('@', '-v') : 'studio-' + ref;
    const draftId = 'draft/' + key + '-s' + (i + 1);
    const card = structuredClone(source);
    card.duty =
      card.duty +
      (/[。！？.!?]$/u.test(card.duty) ? '' : '。') +
      (step.instruction.startsWith('为') ? '本步要求\n' : '本步要求为') +
      step.instruction;
    if (prepare) {
      delete card.delivery;
      delete card.bindings;
      card.deliverable = step.name;
      card.acceptance = step.acceptance || '满足当前阶段要求，交由负责人验收';
    } else if (step.acceptance) card.acceptance += '。' + step.acceptance;
    roles[draftId] = persona(card);
    return {
      id: 'T' + (i + 1),
      role: draftId + '@1',
      method: 'agent',
      kind: preset.kind,
      title: steps.length === 1 || goal.length + step.name.length > 297 ? goal : goal + ' · ' + step.name,
      ...(previous.length
        ? { dependsOn: [...previous], receiveFrom: step.carry ? [...previous] : [] }
        : {}),
    };
  });
  return {
    goal,
    roles,
    tasks,
    ...(Object.values(roles).some((c) => c.policy.routes?.dsh?.model === 'deepseek-v4-pro')
      ? { hostOptions: { dsh: { proPreset: true } } }
      : {}),
  };
}

export { bases, hosts, studioRecord, active, recipe, participant, flowSummary, models, current };
