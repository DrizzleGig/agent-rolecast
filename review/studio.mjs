import { teamDraft, teamNames, teamItems } from './teams.mjs';
import { randomUUID } from 'node:crypto';
import {
  assignments,
  matchCustom,
  recommendTeams,
  persona,
  refOf,
  roleDraft,
} from '../dist/planner/index.js';
import { shape, str } from '../dist/planner/schema.js';
import { ensure, canonical } from './json.mjs';
import {
  bases,
  hosts,
  studioRecord,
  active,
  recipe,
  participant,
  flowSummary,
  models,
  current,
  bindSteps,
  validateCards,
  compileWorkflow,
} from './workflow.mjs';
export function studioItems(lib, all = false, defaults) {
  return lib
    .list(all)
    .filter(studioRecord)
    .map((r) => {
      const studio = recipe(r.studio);
      return {
        id: refOf(r),
        key: r.id,
        revision: r.revision,
        archived: r.archived,
        name: r.card.name,
        summary: r.card.duty,
        delivery: r.card.deliverable,
        acceptance: r.card.acceptance,
        routes: r.card.policy.routes,
        related: [],
        ...studio,
        steps: studio.steps.map(({ pins, ...step }) => step),
        flow: studio.steps.map((step, index) => flowSummary(lib, r, step, index, defaults)),
        custom: true,
        bound: Object.fromEntries(
          hosts.map((h) => [h, (r.card.bindings ?? []).filter((b) => b.host === h).length]),
        ),
      };
    });
}
export function studioList(e) {
  return {
    templates: bases,
    items: e.roles
      .list(true)
      .filter(studioRecord)
      .map((r) => ({ ...r, studio: recipe(r.studio) })),
    models: Object.fromEntries(hosts.map((h) => [h, models(e, h)])),
  };
}
export function archiveStudio(e, spec) {
  const { ref, archived } = shape(spec, ['ref', 'archived'], '归档');
  ensure(typeof archived === 'boolean', 'INPUT', '请明确操作');
  const row = current(e.roles, ref);
  if (!archived)
    ensure(
      !teamNames(e.roles).some((t) => t.name.toLowerCase() === row.card.name.toLowerCase()) &&
        !active(e.roles).some((r) => r.card.name.toLowerCase() === row.card.name.toLowerCase()),
      'INPUT',
      '已有同名身份，请先更改其名称',
    );
  return refOf(e.roles.archive(ref, archived));
}
export async function saveStudio(e, spec) {
  const x = shape(spec, ['ref', 'card', 'studio'], '身份');
  const prev = x.ref === null ? null : current(e.roles, x.ref);
  ensure(!prev?.archived, 'INPUT', '请先恢复身份');
  const studio = recipe(x.studio, false);
  const preset = bases.find((b) => b.id === studio.template);
  const card = persona(x.card);
  ensure(
    card.duty.length <= 1150 && card.acceptance.length <= 1500,
    'INPUT',
    '职责最多 1150 字，验收标准最多 1500 字',
  );
  const writable = hosts.filter((h) => !e.runtime || h === e.runtime.host);
  const routes = card.policy.routes ?? {};
  const id = prev?.id ?? 'project/studio-' + randomUUID().slice(0, 18);
  const owner = { id, revision: (prev?.revision ?? 0) + 1, card, studio };
  const prior = prev ? recipe(prev.studio).steps : [];
  bindSteps(e, studio.steps, prior, writable);
  const participants = studio.steps.map((step, i) => participant(e.roles, owner, step, i));
  for (const { card: c } of participants)
    ensure(
      c.duty.length <= 1150 && c.acceptance.length <= 1500,
      'INPUT',
      '协作身份的职责或验收标准过长，请先精简',
    );
  for (const host of hosts) {
    const route = routes[host];
    const pins = (r) => r?.bindings?.filter((p) => p.host === host) ?? [];
    if (!writable.includes(host)) {
      ensure(
        canonical(route) === canonical((prev?.card ?? preset.card).policy.routes[host]) &&
          canonical(pins(card)) === canonical(pins(prev?.card)),
        'SCOPE',
        '请切换宿主后再修改对应的配置',
      );
      continue;
    }
    await validateCards(e, host, [
      card,
      ...participants.filter((p) => p.card !== card).map((p) => p.card),
    ]);
  }
  studio.steps.forEach((step, i) => participant(e.roles, owner, step, i));
  card.policy = { ...preset.card.policy, routes };
  ensure(
    !active(e.roles).some((r) => r.id !== id && r.card.name.toLowerCase() === card.name.toLowerCase()) &&
      !assignments.some((a) => a.card.name === card.name) &&
      !teamNames(e.roles).some((t) => t.name.toLowerCase() === card.name.toLowerCase()),
    'INPUT',
    '该名称已被使用，请换一个名称',
  );
  return refOf(e.roles.save(id, card, '身份工作室', prev?.revision ?? 0, false, studio));
}

// Lower each stage into a pinned draft card. Only the accepted previous result
// can cross a stage boundary. Legacy preparation stages retain their original scope.
export function studioDraft(lib, spec) {
  const { title, role } = shape(spec, ['title', 'role'], '身份任务');
  const goal = str(title, '任务', 300);
  const row = current(lib, role);
  ensure(!row.archived, 'INPUT', '身份已归档');
  const { steps } = recipe(row.studio);
  return compileWorkflow(lib, row, steps, goal);
}
export function resolveAssignment(lib, spec, caps) {
  let role = spec?.role;
  if (role === undefined && typeof spec?.title === 'string') {
    role = matchCustom(spec.title, [...studioItems(lib), ...teamNames(lib)]);
    if (role === null) throw Error('多个身份或团队匹配，请明确选择');
    if (role === undefined) {
      const options = recommendTeams(spec.title, teamItems(lib, caps), caps?.host);
      if (options[0]?.score >= (options[1]?.score ?? 0) + 8) role = options[0].id;
    }
  }
  if (typeof role === 'string' && role.startsWith('team/'))
    return teamDraft(lib, { ...spec, role }, caps);
  if (typeof role === 'string' && role.startsWith('project/')) return studioDraft(lib, { ...spec, role });
  return roleDraft(spec);
}
