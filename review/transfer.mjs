import { teamItems, teamFields } from './teams.mjs';
import { shape, str, array } from '../dist/planner/schema.js';
import { ensure, readJSON } from './json.mjs';
import { bases } from './workflow.mjs';

const format = 'agent-rolecast/team-v1';
const limit = 128 * 1024;
export function exportTeam(e, ref) {
  const team = teamItems(e.roles, e.capabilities).find((x) => x.id === ref);
  ensure(team && !team.flow.some((x) => x.unavailable), 'STALE_TEAM', '请先更新成员或恢复团队');
  const { name, summary, keywords } = team;
  const steps = team.steps.map(({ actor, name, instruction, acceptance, carry, parallel }, i) => ({
    name,
    instruction,
    acceptance,
    carry,
    ...(parallel ? { parallel: true } : {}),
    ...(actor.startsWith('project/') ? { member: team.flow[i].name } : { actor }),
  }));
  // Project identifiers, bindings, file scopes, run data and approvals never cross this boundary.
  const text = JSON.stringify({ format, team: { name, summary, keywords, steps } }, null, 2);
  ensure(Buffer.byteLength(text) <= limit, 'INPUT', '模板过大，请缩短步骤的说明');
  return text;
}
export function importTeam(text) {
  ensure(
    typeof text === 'string' && Buffer.byteLength(text) <= limit,
    'INPUT',
    '请选择 128 KB 以内的团队模板',
  );
  const data = shape(readJSON(text), ['format', 'team'], '模板文件');
  ensure(data.format === format, 'INPUT', '不支持的团队模板版本');
  const body = shape(data.team, ['name', 'summary', 'keywords', 'steps'], '团队');
  const members = [];
  const steps = array(body.steps, '团队步骤', (s, i) => {
    const { actor, member, ...fields } = shape(
      s,
      ['name', 'instruction', 'acceptance', 'carry', 'parallel', 'actor', 'member'],
      '导入步骤',
    );
    if (member !== undefined) {
      ensure(actor === undefined, 'INPUT', '请勿混用成员和模板身份');
      members[i] = str(member, '原成员名称', 80);
      return { ...fields, actor: 'writer' };
    }
    ensure(
      bases.some((x) => x.id === actor),
      'INPUT',
      '跨项目模板仅接受内置身份或待匹配成员',
    );
    return { ...fields, actor };
  });
  const result = teamFields({ ...body, steps });
  // Always return an unresolved local role, even when a name happens to match.
  result.steps.forEach((step, i) => {
    if (members[i]) {
      step.actor = '';
      step.member = members[i];
    }
  });
  return result;
}
