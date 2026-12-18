import { WorkerEngine } from '../review/worker.mjs';
import { retentionMs } from '../review/context.mjs';
import { normalizeUsage } from '../review/pricing.mjs';
import { digest, ensure } from '../review/contract.mjs';
import { openSession, discover, newThread, liveSnapshot } from './session.mjs';
import { runTurn } from './turn.mjs';
export async function createCodexEngine(options = {}) {
  const profile = await discover(options);
  return new CodexEngine(options, profile);
}
export class CodexEngine extends WorkerEngine {
  constructor(options, profile) {
    super(options, profile, {
      host: 'codex',
      entry: 'worker',
      snapshot: (base) => liveSnapshot(profile, base),
    });
  }
  sessions = new Map();
  retainedUntil(id) {
    const s = this.sessions.get(id);
    return s && s.until > this.now() ? s.until : null;
  }
  release(id) {
    const s = this.sessions.get(id);
    if (!s) return;
    this.sessions.delete(id);
    clearTimeout(s.timer);
    return s.session.close();
  }
  park(session, r) {
    if (
      this.closing ||
      this.sessions.size >= 4 ||
      !r.codex?.turnId ||
      !r.codex.usage?.totalTokens ||
      normalizeUsage(r.codex.usage, 'codex')?.input == null
    )
      return false;
    const until = this.now() + retentionMs;
    const close = () => void this.release(r.id);
    const timer = setTimeout(close, retentionMs);
    timer.unref();
    this.sessions.set(r.id, { session, until, timer, stamp: r.stamp, state: r.codex });
    session.rpc.listen(
      (method, p) => {
        if (
          method === 'account/updated' ||
          (p.threadId === r.codex.threadId &&
            [
              'thread/settings/updated',
              'turn/started',
              'model/rerouted',
              'thread/tokenUsage/updated',
              'thread/closed',
            ].includes(method))
        )
          close();
      },
      () => {
        close();
        return null;
      },
    );
    void session.rpc.closed.then(close);
    return true;
  }
  accept(...args) {
    const out = super.accept(...args);
    if (out.state !== 'accepted') void this.release(out.id);
    return out;
  }
  async shutdown() {
    this.closing = true;
    await Promise.all([...this.sessions.keys()].map((id) => this.release(id)));
    return super.shutdown();
  }
  close() {
    for (const id of this.sessions.keys()) void this.release(id);
    super.close();
  }
  async runHost({ order, contract, id, key, onSession, beforeSend }) {
    const reuse = contract.context?.reuse;
    let session, thread, expires;
    if (reuse) {
      const parked = this.sessions.get(reuse.source);
      ensure(
        parked &&
          this.retainedUntil(reuse.source) &&
          parked.state.threadId === reuse.threadId &&
          parked.state.turnId === reuse.turnId &&
          digest(parked.state.usage) === digest(reuse.usage) &&
          parked.stamp === contract.upstream[0].stamp,
        'CONTEXT',
        '受管线程不再可用，未改开新线程',
      );
      this.sessions.delete(reuse.source);
      clearTimeout(parked.timer);
      expires = parked.until;
      session = parked.session;
      thread = { threadId: reuse.threadId, ack: parked.state.thread };
    } else session = await openSession(this.options);
    onSession(session);
    ensure(session.binding === this.profile.binding, 'PROFILE', '账号、客户端或模型目录变化，已取消派遣');
    this.tx(() => this.validateClaim(id, key), false);
    thread ??= await newThread(session, contract.route, order);
    return runTurn({
      session,
      thread,
      prior: reuse,
      route: contract.route,
      text: order.text,
      onTool: order.onTool,
      stop: () => this.stopped(id),
      save: (v) => this.checkpoint(id, v),
      beforeSend: (v, p) => {
        ensure(!reuse || this.now() < expires, 'CONTEXT', '提交前原线程保留时间已结束，未发送');
        return beforeSend(v, p);
      },
    });
  }
}
