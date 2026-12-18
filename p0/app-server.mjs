import { createInterface } from 'node:readline';
import { isolated, launch } from './process.mjs';
import { lab } from './wire.mjs';
import { approved, main, exe, configure, tool } from './codex.mjs';
import { compare } from '../dist/index.js';

// Only the local stdio transport. A disconnect rejects pending calls, never retries a turn.
function client(ctx) {
  const { child, done } = launch(exe, ['app-server'], ctx);
  const pending = new Map(),
    events = [],
    completed = [],
    waiters = [];
  let id = 0,
    closed = false;
  const send = (msg) => child.stdin.write(JSON.stringify(msg) + '\n');
  const fail = () => {
    closed = true;
    for (const p of pending.values()) p.reject(Error('RPC closed'));
    for (const p of waiters) p.reject(Error('Turn ended without a receipt'));
    pending.clear();
    waiters.length = 0;
  };
  child.stdin.on('error', fail);
  done.then(fail, fail);
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  lines.on('line', (s) => {
    const msg = JSON.parse(s);
    if (msg.method && msg.id != null) {
      send({ id: msg.id, error: { code: -32601, message: 'No interactive client' } });
    } else if (msg.id != null) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p?.reject(Error('RPC: ' + msg.error.message.slice(0, 250)));
      else p?.resolve(msg.result);
    } else if (msg.method) {
      const p = msg.params ?? {};
      if (
        [
          'turn/started',
          'turn/completed',
          'thread/tokenUsage/updated',
          'model/rerouted',
          'thread/settings/updated',
          'error',
        ].includes(msg.method)
      ) {
        events.push({
          event: msg.method,
          thread: p.threadId,
          turn: p.turnId ?? p.turn?.id,
          status: p.turn?.status,
          from: p.fromModel,
          to: p.toModel,
          reason: p.reason,
          model: p.model,
          effort: p.reasoningEffort ?? null,
          usagePresent: !!p.tokenUsage,
        });
      }
      if (msg.method === 'turn/completed') {
        if (waiters.length) waiters.shift().resolve(p.turn);
        else completed.push(p.turn);
      }
    }
  });
  return {
    events,
    request: (method, params) =>
      new Promise((resolve, reject) => {
        if (closed) return reject(Error('Closed'));
        pending.set(++id, { resolve, reject });
        send({ id, method, params });
      }),
    notify: (method) => send({ method }),
    finish: () =>
      new Promise((resolve, reject) => {
        if (completed.length) return resolve(completed.shift());
        if (closed) return reject(Error('Turn closed'));
        waiters.push({ resolve, reject });
      }),
    stop: async () => {
      if (!closed) child.stdin.end();
      const timer = setTimeout(() => child.kill(), 1800);
      try {
        await done;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export async function app(opt = {}) {
  const sent = Promise.withResolvers();
  return isolated('rpc', (ctx) =>
    lab(
      'responses',
      async ({ n, body, rec, headers }) => {
        rec.thread = headers['thread-id'];
        rec.source = 'worker';
        sent.resolve();
        if (opt.interrupt) return { hold: true };
        if (opt.drop) return { drop: true };
        if (JSON.stringify(body.input.at(-1)).includes('ROLECAST_TOOL_OK')) rec.toolOk = true;
        if (n === 1 && opt.withTool) return tool;
        if (n === 1 && opt.retry) return { error: 500 };
        if (opt.reply) return { replyModel: main, headers: opt.header ? { [opt.header]: main } : {} };
        return {};
      },
      async (url) => {
        await configure(ctx, url, {
          hooks: false,
          model: main,
          effort: 'max',
          retries: opt.retry ? 1 : 0,
        });
        const c = client(ctx);
        try {
          await c.request('initialize', {
            clientInfo: { name: 'rolecast_p0', title: 'Rolecast', version: '0.0.1' },
          });
          c.notify('initialized');
          const catalog = await c.request('model/list', { limit: 100 });
          const item = catalog.data.find((m) => m.model === approved.model || m.id === approved.model);
          const available = item?.supportedReasoningEfforts?.map((e) => e.reasoningEffort) ?? [];
          const decisions = [],
            events = c.events;
          const launchPlan = { ...approved, ...opt.launch };
          const check = compare(approved, launchPlan);
          const report = { available, decisions, events, threads: 0 };
          decisions.push({ phase: 'thread', ...check });
          if (check.decision !== 'allow' || !available.includes(launchPlan.effort)) return report;
          const t = await c.request('thread/start', {
            model: launchPlan.model,
            modelProvider: launchPlan.provider,
            config: opt.inheritConfig ? {} : { model_reasoning_effort: launchPlan.effort },
            cwd: ctx.cwd,
            approvalPolicy: 'never',
            sandbox: 'read-only',
            ephemeral: true,
          });
          const threadId = t.thread.id;
          report.threads++;
          report.started = {
            provider: t.modelProvider,
            model: t.model,
            effort: t.reasoningEffort ?? null,
          };
          const ack = compare(approved, report.started);
          decisions.push({ phase: 'ack', ...ack });
          if (ack.decision !== 'allow') return report;
          for (const proposed of [approved, ...(opt.second ? [{ ...approved, ...opt.second }] : [])]) {
            const decision = compare(approved, proposed);
            decisions.push({ phase: 'turn', ...decision, observational: !!opt.passive });
            if (decision.decision !== 'allow' && !opt.passive) break;
            // Test-only injection after local approval to measure the independent wire check.
            const outgoing = { ...proposed, ...opt.inject };
            const turn = await c.request('turn/start', {
              threadId,
              input: [{ type: 'text', text: 'ROLECAST_MAIN' }],
              model: outgoing.model,
              effort: outgoing.effort,
            });
            if (opt.interrupt) {
              await Promise.race([
                sent.promise,
                new Promise((_, reject) => {
                  AbortSignal.timeout(7000).addEventListener('abort', () =>
                    reject(Error('No send before interrupt')),
                  );
                }),
              ]);
              await c.request('turn/interrupt', { threadId, turnId: turn.turn.id });
            }
            const receipt = await c.finish();
            if (receipt.id !== turn.turn.id) throw Error('Mismatched completion');
            if (receipt.status !== 'completed') break;
          }
          return report;
        } finally {
          await c.stop();
        }
      },
      opt.guard ?? null,
    ),
  );
}
