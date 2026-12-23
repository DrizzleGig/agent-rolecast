import { workNeeds } from '../dist/planner/index.js';
import { shape, choose, array, integer, slug } from '../dist/planner/schema.js';
import { ensure, digest, validateFacts } from './contract.mjs';
import { normalizeUsage } from './pricing.mjs';

export const retentionMs = 300000;
// Legacy contracts forwarded all scheduling dependencies. Never reinterpret a signed row.
export function sources(c) {
  return c.receiveFrom ?? c.deps;
}
export function scopeIssue(c) {
  if (c.format !== formatOf(c)) return '交接格式与内容不一致，请重新核对';
  if (['agent', 'script'].includes(c.method)) {
    const needs = workNeeds(c.task);
    if (needs.execute || needs.migration) return '工作单无法执行实测或迁移，请调整范围并重新确认';
  }
  const explicit = c.task.dependsOn;
  const allowed = c.task.receiveFrom ?? explicit;
  if (
    !Object.hasOwn(c, 'receiveFrom') &&
    (Object.hasOwn(c.task, 'receiveFrom') || c.deps.some((id) => !explicit.includes(id)))
  )
    return '旧许可包含仅需排队的前序内容，请预览交接范围并重新确认';
  if (
    (Object.hasOwn(c, 'receiveFrom') && !Array.isArray(c.receiveFrom)) ||
    digest(sources(c)) !== digest(allowed) ||
    allowed.some((id) => !explicit.includes(id) || !c.deps.includes(id))
  )
    return '接收来源与明确依赖不一致，请重新核对';
  return null;
}
export function requireScope(c) {
  const issue = scopeIssue(c);
  ensure(!issue, 'PLAN_STALE', issue);
}
export function formatOf(c) {
  if (c.persona?.card?.bindings?.length || c.extensions) return 12;
  if (c.task?.requiredFiles !== undefined || c.checks?.some((d) => d.testTotal !== undefined)) return 11;
  if (c.checks?.some((d) => d.assurance === 2)) return 10;
  if (c.checks?.some((d) => d.requirePass || d.evidenceRecords?.some((r) => r.check))) return 9;
  if (c.checks?.some((d) => d.evidenceRecords)) return 8;
  if (c.checks?.some((d) => d.evidenceIds)) return 7;
  if (c.task?.verification || c.task?.reviewScope || c.checks?.some((d) => d.strictSections)) return 6;
  if (Object.hasOwn(c, 'receiveFrom')) return 5;
  if (c.context || c.checks?.some((x) => x.suite || x.testProof || x.format === 'diagnosis')) return 4;
  return c.checks?.length ? 3 : c.budget ? 2 : 1;
}
export const bytes = (s) => Buffer.byteLength(s, 'utf8');
export function excerpt(text, lines) {
  const source = text.split(/\r\n?|\n/);
  const ids = array(lines, '摘录行', (x) => integer(x, '原文行号', 1, source.length));
  ensure(
    ids.length && ids.every((n, i) => !i || ids[i - 1] < n),
    'CONTEXT',
    '请选择不重复的原文行并保持次序',
  );
  const result = ids.map((i) => source[i - 1]).join('\n');
  ensure(result.trim() && bytes(result) < bytes(text), 'CONTEXT', '摘录须非空且短于原文');
  return result;
}
export function threadGuard(c) {
  return (
    c.host === 'codex' &&
    c.entry === 'worker' &&
    c.method === 'agent' &&
    c.speed === 'standard' &&
    !!c.route &&
    !c.extensions &&
    !c.writes.length &&
    !c.work?.tools.length &&
    c.tools.every((x) => x === 'read') &&
    !c.blocked.length
  );
}
function boundary(c) {
  return digest([
    c.scope,
    c.id,
    c.host,
    c.mode,
    c.goal,
    c.entry,
    c.capability,
    c.route,
    c.speed,
    c.persona.ref,
    c.persona.card,
    c.reads,
    c.work?.files,
    c.tools,
    c.materials,
    c.work?.instructions,
    c.control,
    c.restrictions.map((x) => {
      const { routes, ...s } = x.policy;
      return s;
    }),
  ]);
}
export function allowedPair(parent, c) {
  return (
    threadGuard(parent) &&
    threadGuard(c) &&
    !parent.deps.length &&
    c.deps.length === 1 &&
    c.deps[0] === parent.taskId &&
    sources(c).includes(parent.taskId) &&
    parent.context?.mode === 'keep' &&
    boundary(parent) === boundary(c)
  );
}
function original(engine, previous, rows, c, id) {
  ensure(
    previous && engine && sources(c).includes(id),
    'CONTEXT',
    '只能使用允许接收且已经验收的前序，请先核对交接范围',
  );
  const ref = engine.item(previous, id),
    source = engine.status(previous, ref);
  ensure(
    source.state === 'accepted' && rows.find((r) => r.id === id)?.stamp === ref.stamp,
    'CONTEXT',
    '需要同一版本的已验收前序结果',
  );
  const saved = source.manual ?? source.run;
  const hash = source.manual ? saved.hash : saved.accepted;
  if (source.run) engine.verifyResult(saved, hash);
  ensure(validateFacts(saved.result) === hash, 'INPUT_CHANGED', '原稿校验失败');
  return { ref: { from: id, source: saved.id, hash }, saved, contract: ref.contract };
}
export function bindContext(input, engine, previous, rows, c, host) {
  const mode = choose(input?.mode, ['excerpt', 'keep', 'reuse'], '交接方式');
  ensure(c.method === 'agent', 'CONTEXT', '仅智能体可选择精简交接或线程复用');
  if (mode === 'excerpt') {
    const entries = shape(input, ['mode', 'excerpts'], '交接设置');
    const unique = new Set();
    const excerpts = array(entries.excerpts, '摘录', (v) => {
      const x = shape(v, ['from', 'lines'], '摘录项'),
        id = slug(x.from, '前序');
      ensure(!unique.has(id), 'CONTEXT', '前序重复');
      unique.add(id);
      const { ref, saved } = original(engine, previous, rows, c, id);
      const raw = saved.result.text,
        text = excerpt(raw, x.lines);
      return { ...ref, lines: x.lines, text, bytes: bytes(text), originalBytes: bytes(raw) };
    });
    ensure(excerpts.length, 'CONTEXT', '请指定摘录');
    return { mode, excerpts };
  }
  shape(input, ['mode'], '线程设置');
  ensure(threadGuard(c), 'CONTEXT', '仅允许无写入、无动态工具的 Codex 独立工作线程。DSH 请使用独立交接');
  if (mode === 'keep') {
    ensure(!c.deps.length, 'CONTEXT', '仅可短暂保留没有上游的首轮');
    return { mode, retentionMs };
  }
  ensure(c.deps.length === 1, 'CONTEXT', '复用仅限单一直接前序');
  const { ref, saved, contract } = original(engine, previous, rows, c, c.deps[0]);
  ensure(
    allowedPair(contract, c),
    'CONTEXT',
    '未保留前序线程，或人设、模型、档位、材料、权限或核验条件不同',
  );
  ensure(
    !rows.some((x) => x.contract.context?.reuse?.source === ref.source),
    'CONTEXT',
    '同一首轮只能复用一次',
  );
  const live = c.mode === 'codex-worker';
  if (live)
    ensure(
      saved.codex?.threadId &&
        saved.codex.turnId &&
        !saved.codex.deviation &&
        normalizeUsage(saved.codex.usage, 'codex')?.input != null &&
        saved.codex.usage.totalTokens > 0,
      'CONTEXT',
      '首轮回执或累计计量不完整',
    );
  const priorTokens = live ? saved.codex.usage.totalTokens : null;
  const priorBytes = bytes(saved.result.text);
  const capacity = host.models.find((x) => x.model === c.route.model).context;
  const estimate =
    Math.max(c.task.contextTokens, bytes(c.brief + c.scopeText) + 8192) + (priorTokens ?? priorBytes);
  ensure(estimate <= capacity, 'CONTEXT', '前后两轮预计超出上下文容量');
  return {
    mode,
    reuse: {
      ...ref,
      threadId: saved.codex?.threadId ?? null,
      turnId: saved.codex?.turnId ?? null,
      priorTokens,
      priorBytes,
      usage: saved.codex?.usage ?? null,
      retentionMs,
    },
  };
}
export function verifyTransfer(c, refs) {
  requireScope(c);
  ensure(
    digest(refs.map((x) => x.from)) === digest(sources(c)),
    'INPUT_CHANGED',
    '实际内容来源与批准范围不一致',
  );
  const ctx = c.context;
  for (const part of ctx?.excerpts ?? (ctx?.reuse ? [ctx.reuse] : [])) {
    const input = refs.find((i) => i.from === part.from);
    ensure(
      input && (input.run ?? input.handoff) === part.source && input.hash === part.hash,
      'INPUT_CHANGED',
      '绑定的前序回执已变化',
    );
  }
}
export function selectedText(c, from, raw) {
  const part = c.context?.excerpts?.find((e) => e.from === from);
  if (!part) return raw;
  ensure(part.text === excerpt(raw, part.lines), 'INPUT_CHANGED', '摘录与原稿行不符');
  return part.text;
}
export function transferStats(c, facts) {
  const sent = facts.reduce((n, item) => n + bytes(item.text), 0);
  const mode = c.context?.mode ?? 'full';
  const omitted = (c.context?.excerpts ?? []).reduce((n, x) => n + x.originalBytes - x.bytes, 0);
  return {
    mode,
    sourceBytes: sent + omitted,
    submittedBytes: mode === 'reuse' ? 0 : sent,
    excerptReduction: omitted,
    retainedTokens: c.context?.reuse?.priorTokens ?? null,
  };
}
