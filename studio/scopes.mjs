import { plan, workNeeds, task } from '../dist/planner/index.js';

export const scopeNames = {
  '': '按任务判断范围规划',
  facts: '只列已知事实与最小补证步骤',
  risk: '裁定风险或制定恢复策略',
};

// Always preview the whole draft, including persona, host, locks, dependencies and other restrictions.
export function scopeOptions(draft, id, host) {
  const row = draft.tasks.find((x) => x.id === id);
  const needs = workNeeds({ ...row, tools: row.tools ?? [] });
  if (needs.migration)
    return { migration: true, note: '实际迁移由负责人执行。审阅范围不能替代迁移授权。', options: [] };
  if (!needs.evidence) return { note: '仅迁移或兼容审阅可以选择此范围。', options: [] };
  const options = [];
  let note = '';
  for (const [key, label] of Object.entries(scopeNames)) {
    const candidate = { ...row };
    if (key) candidate.reviewScope = key;
    else delete candidate.reviewScope;
    try {
      task(candidate);
    } catch (err) {
      note = err.message;
      continue;
    }
    let route = null,
      issue = '';
    try {
      const result = plan(
        { ...draft, tasks: draft.tasks.map((t) => (t.id === id ? candidate : t)) },
        host,
      ).rows.find((r) => r.id === id);
      if (result.errors.length || result.gaps.length)
        issue = [...result.errors, ...result.gaps].join('。');
      else if (!result.route) issue = '当前处理方式不安排模型';
      else route = result.route;
    } catch (err) {
      issue = err.message;
    }
    options.push({ key, label, route, issue });
  }
  return { note, options };
}
