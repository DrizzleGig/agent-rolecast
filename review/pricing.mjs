import { shape, choose, integer } from '../dist/planner/schema.js';

// All prices are optional, entered by the project owner, per million tokens.
// The unit is part of the contract. Never convert or add across units.
export const units = ['tokens', 'subscription', 'credits', 'API-USD', 'API-CNY'];
export const monetary = (u) => ['credits', 'API-USD', 'API-CNY'].includes(u);
const priceFields = ['input', 'output', 'cacheRead', 'cacheWrite'];
const limits = ['tokenLine', 'costLine', 'requestLimit'];
const nonnegative = (x) => Number.isSafeInteger(x) && x >= 0;
function money(v, label, min = 0) {
  if (!Number.isFinite(v) || v < min || v > 1e8 || Number(v.toFixed(6)) !== v)
    throw Error(label + ' 应为非负数，最多 6 位小数');
}
export function validateBudget(raw, ids, host) {
  const p = shape(raw, ['unit', 'action', 'rates', 'overhead', 'startLimit', 'tasks', ...limits], '预算');
  p.unit = choose(p.unit ?? 'tokens', units, '计费方式');
  p.action = choose(p.action ?? 'warn', ['warn', 'pause'], '提示线行为');
  const priced = monetary(p.unit);
  const check = (v) => {
    if (v.tokenLine !== undefined) integer(v.tokenLine, 'Token 提示线', 1, 1e10);
    if (v.costLine !== undefined) {
      if (!priced) throw Error('金额提示线需选择积分或 API 币种');
      money(v.costLine, '费用提示线', 0.000001);
    }
    if (v.requestLimit !== undefined) integer(v.requestLimit, '请求上限', 1, v === p ? 100000 : 32);
  };
  check(p);
  if (p.startLimit !== undefined) integer(p.startLimit, '方案启动上限', 1, 100000);
  if (p.rates !== undefined) {
    if (!priced) throw Error('仅积分或 API 支持手填费率');
    for (const [model, rate] of Object.entries(
      shape(
        p.rates,
        host.models.map((m) => m.model),
        '模型费率',
      ),
    )) {
      shape(rate, priceFields, model + ' 费率');
      for (const key of Object.keys(rate)) money(rate[key], model + ' 费率');
    }
  }
  if (p.tasks !== undefined) {
    for (const row of Object.values(shape(p.tasks, ids, '任务预算'))) {
      shape(row, [...limits, 'retryLimit', 'estimate'], '任务预算项');
      check(row);
      if (row.retryLimit !== undefined) {
        if (!(host.host === 'dsh' && host.live)) throw Error('此入口无法限制重试');
        integer(row.retryLimit, '自动重试上限', 0, 2);
      }
      if (row.estimate !== undefined) {
        shape(row.estimate, ['input', 'output'], '手填用量');
        integer(row.estimate.input, '预计总输入', 0, 1e9);
        integer(row.estimate.output, '预计总输出', 1, 1e9);
      }
    }
  }
  if (p.overhead !== undefined) {
    for (const part of Object.values(
      shape(p.overhead, ['main', 'planning', 'handoff', 'review', 'other'], '另计项目'),
    )) {
      shape(part, ['tokens', 'cost'], '另计用量');
      if (part.tokens !== undefined) integer(part.tokens, '另计 Token', 0, 1e10);
      if (part.cost !== undefined) {
        if (!priced) throw Error('请先指定费用单位');
        money(part.cost, '另计费用');
      }
    }
  }
  return p;
}
export function taskBudget(p, id, model) {
  if (!p) return undefined;
  const { tasks, ...common } = p;
  if (common.rates) common.rates = common.rates[model] ? { [model]: common.rates[model] } : {};
  const task = tasks?.[id] ?? {};
  // Setting a limit on a single item must leave independent permits untouched.
  if (
    common.unit === 'tokens' &&
    common.action === 'warn' &&
    Object.keys(common).length === 2 &&
    !Object.keys(task).length
  )
    return undefined;
  return { ...common, task };
}

// Codex includes cached input and reasoning output in the parent totals.
// DSH Messages reports cache reads/writes separately from uncached input.
export function normalizeUsage(raw, host) {
  if (!raw || !nonnegative(raw.totalTokens)) return null;
  const { totalTokens, inputTokens, outputTokens } = raw;
  const read = host === 'dsh' ? raw.cacheReadTokens : raw.cachedInputTokens;
  const write = host === 'dsh' ? raw.cacheWriteTokens : raw.cacheWriteInputTokens;
  const output = nonnegative(outputTokens) ? outputTokens : null;
  const result = {
    totalTokens,
    input: null,
    output,
    cacheRead: null,
    cacheWrite: null,
    reasoning: nonnegative(raw.reasoningOutputTokens) ? raw.reasoningOutputTokens : null,
  };
  if (output === null || !nonnegative(inputTokens)) return result;
  const cacheRead = read ?? 0,
    cacheWrite = write ?? 0;
  if (!nonnegative(cacheRead) || !nonnegative(cacheWrite)) return result;
  if (host === 'codex' && read == null && inputTokens > 0) return result;
  const input = host === 'dsh' ? inputTokens : inputTokens - cacheRead - cacheWrite;
  if (!nonnegative(input) || input + cacheRead + cacheWrite + output !== totalTokens) return result;
  return { ...result, input, cacheRead, cacheWrite };
}
export function price(usage, rate) {
  if (!usage || !rate) return null;
  // Pico-units prevent floating-point noise at the threshold, including fractions of a cent.
  let total = 0n;
  for (const k of priceFields) {
    const value = usage[k];
    if (!nonnegative(value)) return null;
    if (value === 0) continue;
    if (rate[k] === undefined) return null;
    total += BigInt(value) * BigInt(Math.round(rate[k] * 1e6));
  }
  return Number(total) / 1e12;
}
export function sum(values) {
  if (values.some((v) => !Number.isFinite(v))) return null;
  return Number(values.reduce((n, v) => n + v, 0).toFixed(12));
}
export function parts(p = {}) {
  const rows = Object.values(p.overhead ?? {});
  return {
    tokens: sum(rows.map((x) => x.tokens)),
    cost: sum(rows.map((x) => x.cost)),
    entries: rows.length,
  };
}
