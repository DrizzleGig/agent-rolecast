import test from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { fixture, authorize, session, save } from './review-helpers.mjs';
import { Engine } from '../review/engine.mjs';
import { example } from '../dist/planner/index.js';

async function workers(ctx, jobs) {
  const group = jobs.map(([permit, mode]) => {
    const child = fork(
      new URL('../scripts/p2-worker.mjs', import.meta.url),
      [ctx.home, ctx.project, ctx.id, permit, mode],
      { windowsHide: true, execArgv: [], silent: true },
    );
    let ok,
      fail,
      err = '',
      answer;
    child.stderr.on('data', (b) => (err += b));
    const ready = new Promise((resolve, reject) => {
      ok = resolve;
      fail = reject;
    });
    child.on('message', (v) => {
      if (v === 'ready') ok();
      else answer = v;
    });
    const done = new Promise((resolve, reject) => {
      child.on('error', (e) => {
        fail(e);
        reject(e);
      });
      child.on('close', (code) => {
        fail(Error(err || 'Worker exited early'));
        if (code === 79) resolve({ crashed: true });
        else if (code || !answer) reject(Error(err || 'No answer'));
        else resolve(answer);
      });
    });
    return { child, ready, done };
  });
  try {
    await Promise.all(group.map((w) => w.ready));
    for (const w of group) w.child.send('go');
    return await Promise.all(group.map((w) => w.done));
  } finally {
    for (const w of group) if (w.child.exitCode === null) w.child.kill();
  }
}
test('A03 · two processes submit the same permit and only one receiver delivery exists', async (t) => {
  const ctx = fixture(t);
  const { e, id } = ctx;
  const [permit] = authorize(e, id);
  const runs = await workers(ctx, [
    [permit, 'race'],
    [permit, 'race'],
  ]);
  assert.ok(runs[0].run);
  assert.equal(runs[0].run, runs[1].run);
  assert.equal(e.host.count(), 1);
  assert.equal(e.view(id).runs.length, 1);
});
test('A03 · independent processes contend for the last parallel slot', async (t) => {
  const ctx = fixture(t);
  const { e } = ctx;
  const draft = example();
  draft.maxParallel = 1;
  draft.tasks = [draft.tasks[0], { ...draft.tasks[0], id: 'T2' }];
  ctx.id = e.create({ draft, host: 'codex' });
  const [a, b] = authorize(e, ctx.id, ['T1', 'T2']);
  const out = await workers(ctx, [
    [a, 'occupy'],
    [b, 'occupy'],
  ]);
  assert.equal(out.filter((x) => x.error === 'CAPACITY').length, 1);
  assert.equal(out.filter((x) => x.state === 'running').length, 1);
  assert.equal(e.host.count(), 1);
  assert.equal(e.view(ctx.id).rows.filter((r) => r.state === 'approved').length, 1);
});
for (const mode of ['unclaimed', 'claimed', 'boundary', 'unrecorded']) {
  test('A09 · hard worker exit at ' + mode + ' and restart with persistent databases', async (t) => {
    const ctx = fixture(t);
    const { e, id, home, project } = ctx;
    const [p] = authorize(e, id);
    assert.deepEqual(await workers(ctx, [[p, mode]]), [{ crashed: true }]);
    const fresh = new Engine({ home, project, now: () => Date.now() + 60000 });
    try {
      const v = fresh.view(id);
      const r = v.runs[0];
      if (mode === 'unclaimed') {
        assert.equal(v.rows[0].state, 'approved');
        assert.equal(v.runs.length, 0);
        assert.equal(fresh.start(id, 1, p).state, 'completed');
      } else if (mode === 'claimed') {
        assert.equal(r.state, 'claimed');
        assert.equal(fresh.host.count(), 0);
        assert.equal(fresh.resume(id, 1, r.id).id, r.id);
        assert.throws(() => fresh.resume(id, 1, r.id), { code: 'LEASE' });
      } else {
        assert.equal(r.state, 'sending');
        const expected = mode === 'unrecorded' ? 'completed' : 'unknown';
        for (let i = 0; i < 3; i++) assert.equal(fresh.reconcile(id, 1, r.id).state, expected);
        assert.throws(() => fresh.resume(id, 1, r.id), { code: 'LEASE' });
        if (mode === 'boundary') assert.throws(() => authorize(fresh, id), { code: 'ALREADY_ACTIVE' });
      }
      assert.equal(fresh.start(id, 1, p).id, fresh.view(id).runs[0].id);
      assert.equal(fresh.view(id).runs.length, 1);
      assert.equal(fresh.host.count(), mode === 'boundary' ? 0 : 1);
      assert.equal(fresh.view(id).totals.requests, mode === 'boundary' ? 0 : 1);
    } finally {
      fresh.close();
    }
  });
}
test('A09 · lease fencing, approval expiry and pre-send revocation stop old workers', (t) => {
  let time = 500;
  const { e, id } = fixture(t, { now: () => time, lease: 50 });
  const [p] = authorize(e, id);
  const a = e.claim(id, 1, p);
  assert.throws(() => e.resume(id, 1, a.id), { code: 'LEASE' });
  assert.throws(() => save(e, id, (s) => (s.draft.tasks[0].title = '改变工作')), { code: 'LOCKED' });
  e.revoke(id, 1, p);
  assert.throws(() => e.deliver(a.id, a.key), { code: 'LEASE' });
  const [p2] = authorize(e, id);
  const b = e.claim(id, 1, p2);
  time += 86400001;
  assert.throws(() => e.resume(id, 1, b.id), { code: 'EXPIRED' });
  e.revoke(id, 1, p2);
  const [p3] = authorize(e, id);
  const c = e.claim(id, 1, p3);
  assert.ok(!('leaseKey' in e.view(id).runs[0]));
  time += 60;
  assert.equal(e.resume(id, 1, c.id).state, 'completed');
  assert.throws(() => e.deliver(c.id, c.key), { code: 'LEASE' });
  assert.equal(e.host.count(), 1);
});
test('A09 · no receipt never auto-retries, new attempt requires two explicit decisions', (t) => {
  let time = 1000;
  const { e, id } = fixture(t, { now: () => time });
  const [p1] = authorize(e, id);
  const r = e.start(id, 1, p1, 'noReceipt');
  assert.equal(r.state, 'unknown');
  assert.throws(() => e.abandon(id, 1, r.id, true), { code: 'UNSAFE_RETRY' });
  time += 60000;
  assert.equal(e.reconcile(id, 1, r.id).state, 'unknown');
  assert.throws(() => e.abandon(id, 1, r.id, false), { code: 'UNSAFE_RETRY' });
  assert.throws(() => authorize(e, id), { code: 'ALREADY_ACTIVE' });
  assert.throws(() => save(e, id, (s) => (s.draft.tasks[0].title = '重写任务')), { code: 'LOCKED' });
  e.abandon(id, 1, r.id, true);
  assert.equal(e.start(id, 1, p1).state, 'abandoned');
  const q = e.review(session, id, 1, ['T1']);
  assert.ok(q.body.rows[0].retry);
  assert.throws(() => e.confirm(session, q.key, q.seal), { code: 'RETRY_CONSENT' });
  const p2 = e.confirm(session, q.key, q.seal, true).permits[0];
  assert.equal(e.host.count(), 1);
  assert.equal(e.start(id, 1, p2.id).state, 'completed');
  assert.equal(e.host.count(), 2);
  assert.equal(e.view(id).totals.unknown, 1);
});
for (const mode of ['late', 'interruptible']) {
  test('A10 · cancellation is pending until host reply, late completion kept apart · ' + mode, (t) => {
    const { e, id } = fixture(t);
    const [p1, p2] = authorize(e, id, ['T1', 'T2']);
    const r = e.start(id, 1, p1, mode);
    assert.equal(r.state, 'running');
    e.revoke(id, 1, p1);
    assert.equal(e.view(id).rows[0].state, 'stopping');
    assert.throws(() => e.start(id, 1, p2), { code: 'NO_PERMISSION' });
    assert.throws(() => authorize(e, id), { code: 'ALREADY_ACTIVE' });
    const stop = e.reconcile(id, 1, r.id);
    assert.equal(stop.state, mode === 'late' ? 'quarantined' : 'cancelled');
    assert.equal(e.reconcile(id, 1, r.id).state, stop.state);
    assert.throws(() => e.accept(id, 1, r.id, stop.resultHash), { code: 'NOT_READY' });
    assert.equal(e.view(id).totals.units, 10);
    assert.equal(e.host.count(), 1);
  });
}
for (const mode of ['rerouted', 'modelChanged', 'missing']) {
  test('model or effort discrepancy is isolated with usage and requires a new grant · ' + mode, (t) => {
    const { e, id } = fixture(t);
    const [p1, p2] = authorize(e, id, ['T1', 'T2']);
    const run = e.start(id, 1, p1, mode);
    assert.equal(run.state, 'quarantined');
    assert.equal(e.view(id).totals.requests, 1);
    assert.throws(() => e.start(id, 1, p2), { code: 'NO_PERMISSION' });
    assert.throws(() => authorize(e, id), { code: 'RETRY_CONSENT' });
    assert.equal(e.host.count(), 1);
  });
}
test('reject foreign receipts and detect gaps, conflicting payloads or extra usage without double counting', (t) => {
  const { e, id } = fixture(t);
  const [p] = authorize(e, id);
  const r = e.start(id, 1, p, 'lostReceipt');
  const original = e.host.lookup(r.id);
  assert.throws(() => e.ingest(r.id, { ...original, signature: 'other' }), { code: 'UNBOUND' });
  assert.equal(e.view(id).totals.requests, 0);
  assert.equal(e.ingest(r.id, { ...original, total: 2 }).state, 'quarantined');
  const event = { ...original.events[0], effort: 'other' };
  assert.equal(e.ingest(r.id, { ...original, events: [event] }).state, 'quarantined');
  assert.equal(e.view(id).totals.requests, 1);
});
test('A12 · read-only ledger, failed checks and corrupted records fail before dispatch', (t) => {
  const { e, id } = fixture(t);
  const [p] = authorize(e, id);
  e.db.exec('PRAGMA query_only=ON');
  assert.throws(() => e.start(id, 1, p));
  e.db.exec('PRAGMA query_only=OFF');
  assert.equal(e.view(id).runs.length, 0);
  e.host.db.exec("UPDATE binding SET scope='other'");
  assert.throws(() => e.start(id, 1, p), { code: 'BINDING' });
  e.host.db.prepare('UPDATE binding SET scope=?').run(e.who.scope);
  const r = e.claim(id, 1, p);
  e.sql("UPDATE attempts SET seal='invalid' WHERE id=?", r.id);
  assert.throws(() => e.deliver(r.id, r.key), { code: 'STORAGE' });
  assert.equal(e.host.count(), 0);
});
for (const mode of ['unavailable', 'overridden']) {
  test('preflight drift consumes the attempt but sends zero requests · ' + mode, (t) => {
    const { e, id } = fixture(t);
    const [p1, p2] = authorize(e, id, ['T1', 'T2']);
    const r = e.start(id, 1, p1, mode);
    assert.equal(r.state, 'failed');
    assert.equal(r.possiblySent, false);
    assert.equal(e.start(id, 1, p1).id, r.id);
    assert.throws(() => e.start(id, 1, p2), { code: 'WAITING' });
    assert.equal(e.host.count(), 0);
    assert.equal(e.view(id).totals.requests, 0);
    const [replacement] = authorize(e, id);
    assert.equal(e.start(id, 1, replacement).state, 'completed');
    assert.equal(e.host.count(), 1);
  });
}
test('A11 · a local checklist cannot become a post, upload or model request in a prepared payload', (t) => {
  const { e } = fixture(t);
  const draft = example();
  draft.tasks = [{ ...draft.tasks[4], dependsOn: [] }];
  const id = e.create({ host: 'codex', draft });
  const [p] = authorize(e, id, ['T5']);
  e.host.prepare = (payload) => ({ ...payload, action: 'upload', route: { model: 'other' } });
  assert.equal(e.start(id, 1, p).state, 'failed');
  assert.equal(e.host.count(), 0);
});
