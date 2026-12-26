export * from '../dist/index.js';
import { realpathSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { studioItems } from '../review/studio.mjs';
import { inbox } from '../review/inbox.mjs';
import { library } from '../bin/library.mjs';
import { refOf, assignments } from '../dist/planner/index.js';
import { digest, ensure, token, readJSON } from '../review/contract.mjs';

export const inject = ['agents'];
// Native UI only prepares drafts and reads redacted summaries. Pairing, live
// confirmation, start and recovery remain private to the local project panel.
export function sidebar(ctx, { home } = {}) {
  const sessions = new Map();
  return async (method, payload, signal, peer) => {
    try {
      ensure(peer?.principal?.kind === 'owner' && !signal?.aborted, 'AUTH', '需要本机所有者身份');
      const id = payload?.sessionId;
      const agent = typeof id === 'string' && id && ctx.get('agents').get(id);
      ensure(agent && agent.session?.id === id, 'AUTH', '只允许当前活跃会话');
      const cwd = ctx.get('workingDirectory')?.get(agent.session) ?? agent.session.header?.cwd;
      ensure(typeof cwd === 'string' && isAbsolute(cwd), 'AUTH', '缺少项目绑定');
      const project = realpathSync.native(cwd);
      const key = digest([project, id]);
      const box = inbox({ home, project, dsh: true });
      if (method === 'open') {
        const binding = token();
        const lib = library({ home, project });
        const roles = lib
          .list()
          .filter((r) => !r.studio)
          .map((r) => ({ ref: refOf(r), name: r.card.name }));
        const last = sessions.get(key);
        if (!last && sessions.size >= 128) sessions.delete(sessions.keys().next().value);
        sessions.set(key, { binding, submitted: last?.submitted ?? [] });
        const identities = assignments.map(({ id, summary, card }) => ({
          id,
          name: card.name,
          summary,
          route: card.policy.routes?.dsh,
        }));
        for (const r of [...studioItems(lib), ...box.teams()])
          identities.push({
            id: r.id,
            name: r.team ? '团队 · ' + r.name : r.name,
            summary: r.steps.length + ' 步 · ' + r.summary,
            flow: r.flow.map((s, i) => ({
              step: r.steps[i].name,
              name: s.name,
              route: s.routes?.dsh,
              count: s.bound?.dsh ?? 0,
            })),
          });
        return {
          ok: true,
          value: { binding, project, roles, identities, submitted: last?.submitted ?? [] },
        };
      }
      const bound = sessions.get(key);
      ensure(bound && bound.binding === payload.binding, 'AUTH', '会话或项目已经变化');
      if (method === 'prepare') {
        const draft = readJSON(payload.text);
        const preview = box.prepare(draft);
        if (!bound.submitted.includes(preview.id))
          bound.submitted = [preview.id, ...bound.submitted].slice(0, 20);
        return { ok: true, value: { ...preview, submitted: bound.submitted } };
      }
      if (method === 'status' && bound.submitted.includes(payload.id))
        return { ok: true, value: box.status(payload.id) };
      throw Error('not allowed');
    } catch (e) {
      return {
        ok: false,
        error: {
          code: 'agent-rolecast/refused',
          message:
            e.code === 'AUTH' ? e.message : '请检查当前会话、任务草稿及人设版本。此处不能批准或启动。',
          details: {},
        },
      };
    }
  };
}
export function apply(ctx) {
  const handle = sidebar(ctx);
  ctx.inject(['connection', 'webServer'], (scope) =>
    scope.get('connection').rpc.handle('/agent-rolecast', handle),
  );
}
