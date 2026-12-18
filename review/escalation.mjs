import { names } from '../dist/planner/index.js';
import { forecast } from './usage.mjs';
import { sum } from './pricing.mjs';
const { SOL, ASTRA, FLASH, PRO } = names;
const ladder = {
  codex: [
    [SOL, 'low'],
    [SOL, 'medium'],
    [SOL, 'high'],
    [ASTRA, 'high'],
  ],
  dsh: [
    [FLASH, 'low'],
    [FLASH, 'high'],
  ],
};
const remedies = {
  materials: '先补充缺失材料或确认事实边界。',
  tool: '先检查工具、权限和运行环境。',
  format: '先按本地检查结果修订格式。',
  coverage: '先补齐缺失的边界用例，并重新本地验证。',
  other: '先定位问题并确认需要重新执行。',
};
export function escalation(doc, row, runs) {
  const r = row.run,
    c = row.contract;
  if (row.state !== 'failed' || !r?.feedback || !c.route || c.method !== 'agent') return null;
  const reason = r.feedback.reason;
  const base = {
    run: r.id,
    reason,
    failures: r.check?.items.flatMap((x) => x.errors) ?? [],
    attempts: runs.filter((x) => x.task === row.id && x.started).length,
  };
  const stop = (message) => ({ ...base, message, route: null });
  if (Object.hasOwn(remedies, reason)) return stop(remedies[reason]);
  if (!['reasoning', 'implementation'].includes(reason)) return null;
  if (c.context?.reuse) return stop('复用需要相同组合。请先改为独立线程，核对交接范围。');
  if (c.blocked.length) return stop('请先处理当前任务的阻塞原因。');
  const levels = ladder[c.host];
  const current = levels.findIndex(([m, e]) => m === c.route.model && e === c.route.effort);
  const explicit = !!(row.locks.model.length || row.locks.effort.length);
  const index =
    current < 0 &&
    c.host === 'codex' &&
    c.route.model === ASTRA &&
    ['low', 'medium'].includes(c.route.effort)
      ? 2
      : current;
  if (index < 0 || index >= levels.length - 1)
    return stop(
      c.route.model === PRO
        ? '当前预设不能跨模型升级。请人工复核。'
        : '当前组合没有已设定的更高一级。请拆分问题或人工复核。',
    );
  const target = levels
    .slice(index + 1)
    .map(([model, effort]) => row.candidates.find((x) => x.model === model && x.effort === effort))
    .find(Boolean);
  if (!target)
    return stop(explicit ? '更高一级受现有锁定限制。请人工复核。' : '当前入口没有可用的升级组合。');
  const copy = structuredClone(c);
  copy.route = target;
  if (copy.budget) copy.budget.rates = doc.source.budget?.rates ?? {};
  const next = forecast(doc, { ...row, contract: copy, candidates: [] }, runs);
  return {
    ...base,
    route: target,
    message: '先检查失败证据。升级将单独重审和计费，原尝试保留，不会自动重发。',
    estimate: {
      unit: next.unit,
      tokens: next.tokens,
      cost: next.cost,
      high: next.high,
      highCost: next.highCost,
      extraCostVsRetry: sum([next.cost, Number.isFinite(row.estimate.cost) ? -row.estimate.cost : null]),
      wait: next.wait,
    },
    prior: row.spent.groups,
  };
}
