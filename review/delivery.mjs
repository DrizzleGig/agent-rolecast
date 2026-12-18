import { checkDelivery } from '../dist/planner/index.js';
import { ensure } from './contract.mjs';

// Approval never takes a client-supplied check result. Always use the sealed draft or receipt text.
export function inspectDelivery(c, result, artifacts = []) {
  if (!c.checks?.length) return null;
  const items = c.checks.map((rule) => {
    const targets = rule.target ? artifacts.filter((a) => a.path === rule.target) : [result];
    const raw = rule.target ? targets[0]?.content : result?.text;
    if (targets.length !== 1 || typeof raw !== 'string' || raw.length > 524288)
      return {
        target: rule.target ?? null,
        format: rule.format,
        ok: false,
        errors: ['已指定的检查对象缺失、重复或过大'],
        warnings: [],
      };
    return checkDelivery(rule, raw);
  });
  return { ok: items.every((x) => x.ok), items };
}
export function requireDelivery(c, result, artifacts) {
  const report = inspectDelivery(c, result, artifacts);
  if (report)
    ensure(
      report.ok,
      'DELIVERY',
      '未通过本地验收。' + report.items.flatMap((x) => x.errors).join('。'),
      report,
    );
  return report;
}
