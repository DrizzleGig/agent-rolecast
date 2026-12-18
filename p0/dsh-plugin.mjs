// Copied into the disposable profile only. This is a probe, not a production plugin.
import { readFileSync, appendFileSync } from 'node:fs';
import { compare } from './check.js';
export function apply(ctx) {
  const opt = JSON.parse(readFileSync(process.env.ROLECAST_FIXTURE, 'utf8'));
  const log = (row) => appendFileSync(process.env.ROLECAST_LOG, JSON.stringify(row) + '\n');
  const children = new Set();
  let root,
    changed = false;
  for (const name of ['subagent/start', 'subagent/end']) {
    ctx.on(name, (info) => {
      if (name === 'subagent/start') children.add(info.id);
      log({
        event: name,
        session: info.id,
        local: info.local,
        backend: info.provider,
        parent: info.parentSessionId,
        stop: info.stopReason,
      });
    });
  }
  ctx.on(
    'tools/pre-execute',
    async (exec, next) => {
      const args = exec.arguments;
      if (['subagent', 'subagent_fork'].includes(exec.name)) {
        const route = {
          provider: args.provider ?? null,
          model: args.model ?? null,
          effort: args.reasoning_effort ?? null,
        };
        const check = compare(opt.approved, route);
        const deny = opt.dispatch && check.decision !== 'allow';
        log({ event: 'dispatch', tool: exec.name, route, check, deny });
        if (deny) return { kind: 'deny', reason: 'ROLECAST_DENY' };
      } else log({ event: 'tool', tool: exec.name, session: exec.agent?.session?.id });
      return next();
    },
    true,
  );
  ctx.on(
    'tools/post-execute',
    async (exec, result, next) => {
      if (exec.name === 'read' && opt.drift && !changed) {
        changed = true;
        await exec.agent.model.select({
          provider: opt.approved.provider,
          model: opt.approved.model,
          reasoningEffort: 'max',
        });
        log({ event: 'changed', session: exec.agent.session?.id });
        if (opt.detach) {
          removeStream();
          log({ event: 'detached', session: exec.agent.session?.id });
        }
      }
      return next();
    },
    true,
  );
  const removeStream = ctx.on(
    'llm/stream',
    async function* (request, next) {
      const session = request.sessionId;
      if (!root) root = session;
      const source = children.has(session) ? 'child' : session === root ? 'parent' : 'unknown';
      const route = {
        provider: request.provider ?? null,
        model: request.model ?? null,
        effort: request.reasoningEffort ?? null,
      };
      const checked = source !== 'parent' || opt.single;
      const check = checked ? compare(opt.approved, route) : undefined;
      const deny = checked && opt.enforce && (source === 'unknown' || check.decision !== 'allow');
      log({ event: 'stream', source, session, route, check, deny, keys: Object.keys(request).sort() });
      if (deny) throw new Error('ROLECAST_DENY');
      const replyModels = new Set();
      for await (const chunk of next()) {
        if (typeof chunk.model === 'string') replyModels.add(chunk.model);
        yield chunk;
      }
      if (checked) log({ event: 'stream/end', session, replyModels: [...replyModels] });
    },
    true,
  );
}
