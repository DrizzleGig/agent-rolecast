import { sandbox, session } from './review-helpers.mjs';
import { CodexEngine } from '../codex/engine.mjs';
import { DSHEngine } from '../dsh/engine.mjs';
import { workOrder } from '../codex/work.mjs';
import { names } from '../dist/planner/index.js';

export function offline(t, host) {
  const box = sandbox(),
    dsh = host === 'dsh';
  const Engine = dsh ? DSHEngine : CodexEngine;
  const e = new Engine(box, {
    provider: dsh ? 'deepseek-official' : 'openai',
    version: dsh ? '0.3.0-rc.3' : '0.179.0-alpha.5.1',
    models: [
      {
        model: dsh ? names.FLASH : names.SOL,
        context: 16384,
        efforts: dsh ? ['low', 'high'] : ['low', 'medium', 'high'],
      },
    ],
    account: 'offline',
    binding: 'fixture',
    scope: 'local',
  });
  e.dispatch = e.runHost = () => {
    throw Error('隔离测试不能启动宿主');
  };
  t.after(() => {
    e.close();
    box.remove();
  });
  return e;
}
export function manual(e, id, task, text) {
  const v = e.view(id),
    row = v.rows.find((r) => r.id === task);
  e.acceptManual(id, v.revision, task, row.stamp, { type: 'accepted-facts', text }, true);
}
export function permit(e, id, task = 'X') {
  const q = e.review(session, id, e.view(id).revision, [task]);
  return e.confirm(session, q.key, q.seal, false, true, true).permits[0].id;
}
export function seed(e, id, total = 110, extra = {}, text = 'ok') {
  const rev = e.view(id).revision;
  const { id: run, key } = e.claim(id, rev, permit(e, id));
  const { contract, facts, files } = e.validateClaim(run, key);
  const usage = {
    inputTokens: total - 10,
    outputTokens: 10,
    totalTokens: total,
    cachedInputTokens: 0,
    ...extra,
  };
  const state = { threadId: run, turnId: run, usage };
  if (contract.host === 'dsh') {
    state.allowed = 1;
    state.attempts = [{ sent: true, kind: 'first', status: 200, usage }];
  }
  const r = e.fence(run, key, state, { input: [{ text: workOrder(contract, facts, files).text }] });
  e.host.put({
    id: run,
    signature: r.signature,
    stamp: r.stamp,
    terminal: 'completed',
    state,
    at: r.sentAt + 1000,
    artifacts: [],
    result: { type: 'accepted-facts', text },
  });
  e.accept(id, rev, run, e.finish(run).resultHash);
}
