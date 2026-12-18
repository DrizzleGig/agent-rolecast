// Installed in a loopback-only lab profile. No path from the browser or a real account.
export function beforeFetch(payload, fixture, index) {
  const body = JSON.parse(payload);
  if (fixture.at === index && fixture.wire) {
    if (fixture.wire === 'effort') body.output_config.effort = 'max';
    if (fixture.wire === 'model') body.model = 'deepseek-v4-pro';
  }
  return JSON.stringify(body);
}
export function install(ctx, fixture, { remove, childId, provider, model, effort, selection, llm }) {
  let count = 0;
  const selected = { provider, model, reasoningEffort: effort };
  const changed =
    fixture.change === 'model'
      ? { ...selected, model: 'deepseek-v4-pro' }
      : { ...selected, reasoningEffort: 'max' };
  function mutate(agent) {
    if (fixture.detach) remove();
    if (fixture.change) agent.model.select(changed);
    if (fixture.providerChange) {
      const policy = llm.providerRetryPolicy(provider);
      llm.providerRetryPolicy = () => ({ ...policy });
    }
    if (fixture.reload) selection.allowedRoutes = () => [];
  }
  ctx.on(
    'tools/post-execute',
    async (exec, _res, next) => {
      if (fixture.at === 2) mutate(exec.agent);
      return next();
    },
    true,
  );
  ctx.on(
    'agent/request-error',
    async (payload, next) => {
      if (fixture.at === 2) mutate(payload.agent);
      return next();
    },
    true,
  );
  ctx.on('subagent/start', (info) => {
    if (info.id === childId && fixture.at === 1) mutate(ctx.get('agents').get(childId));
  });
  if (fixture.debug) {
    ctx.on('session/event', (s, e) => {
      if (s.id === childId && ['request/header', 'llm/retry-started', 'turn/end'].includes(e.type))
        console.error(e.type, e.data.header?.config, e.data.reason);
    });
    ctx.on('agent/error', (e) => console.error(e.error?.message));
    ctx.on(
      'llm/stream',
      async function* (r, next) {
        console.error(
          ++count,
          r.model,
          r.reasoningEffort,
          r.tools?.map((t) => t.name),
        );
        for await (const c of next()) {
          if (c.type === 'finish') console.error(c.reason);
          yield c;
        }
      },
      true,
    );
  }
}
