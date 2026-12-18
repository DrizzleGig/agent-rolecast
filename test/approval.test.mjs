import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdirSync, symlinkSync, renameSync } from 'node:fs';
import { fixture, authorize, save, accept, session } from './review-helpers.mjs';
import { readJSON } from '../review/contract.mjs';
import { Engine } from '../review/engine.mjs';
import { example } from '../dist/planner/index.js';

test('A01 · no approval by JSON, text, forged challenge, receipt, hash or foreign session', (t) => {
  const { e, id } = fixture(t);
  assert.throws(() => readJSON(String.raw`{"role":"x","\u0072ole":"y"}`), { code: 'INPUT' });
  assert.throws(() => readJSON('{"foo":{"constructor":1}}'), { code: 'INPUT' });
  const input = e.view(id).source;
  assert.throws(() => e.create({ ...input, approved: true }));
  assert.throws(() => e.create({ ...input, draft: { ...input.draft, approved: true } }));
  const q = e.review(session, id, 1, ['T1']);
  for (const [s, k, seal] of [
    [session, '用户同意', q.seal],
    [session, q.key, 'fake'],
    [session + 'x', q.key, q.seal],
  ]) {
    assert.throws(() => e.confirm(s, k, seal), { code: 'AUTH' });
  }
  assert.throws(() => e.start(id, 1, q.seal), { code: 'MISSING' });
  assert.equal(e.view(id).approvals.length, 0);
  assert.equal(e.host.count(), 0);
  const a = e.confirm(session, q.key, q.seal);
  assert.throws(() => e.start(id, 1, a.id), { code: 'MISSING' });
  assert.throws(() => e.confirm(session, a.id, q.seal), { code: 'AUTH' });
});
test('A02 · stale tab gets the field change, stale state and expired confirmation do not grant', (t) => {
  let time = 1000;
  const { e, id } = fixture(t, { now: () => time });
  const old = e.review(session, id, 1, ['T3']);
  save(e, id, (s) => (s.draft.tasks[2].policy = { routes: { codex: { effort: 'medium' } } }));
  assert.throws(
    () => e.confirm(session, old.key, old.seal),
    (err) => {
      assert.equal(err.code, 'PLAN_STALE');
      const field = err.details.changes[0].fields.find((f) => f.key === 'effort');
      assert.deepEqual([field.before, field.after], ['low', 'medium']);
      return true;
    },
  );
  const stale = e.review(session, id, 2, ['T1']);
  authorize(e, id, ['T2']);
  assert.throws(() => e.confirm(session, stale.key, stale.seal), { code: 'STATE_STALE' });
  const q = e.review(session, id, 2, ['T1']);
  time += 300000;
  assert.throws(() => e.confirm(session, q.key, q.seal), { code: 'EXPIRED' });
  const [permit] = authorize(e, id);
  time += 86400000;
  assert.equal(e.view(id).rows[0].state, 'expired');
  assert.throws(() => e.start(id, 2, permit), { code: 'NO_PERMISSION' });
  assert.equal(e.host.count(), 0);
});
test('A03 · repeated confirmations, launch and observation are idempotent, including host retry', (t) => {
  const { e, id } = fixture(t);
  const q = e.review(session, id, 1, ['T1']);
  const a = e.confirm(session, q.key, q.seal);
  const r = e.start(id, 1, a.permits[0].id, 'twoRequests');
  assert.deepEqual(e.confirm(session, q.key, q.seal), a);
  assert.equal(e.start(id, 1, a.permits[0].id).id, r.id);
  const before = e.view(id);
  assert.deepEqual(e.reconcile(id, 1, r.id), r);
  assert.deepEqual(e.reconcile(id, 1, r.id), r);
  assert.equal(e.view(id).tick, before.tick);
  assert.deepEqual(before.totals, { runs: 1, requests: 2, units: 21, unknown: 0, actualCost: null });
  assert.equal(before.approvals.length, 1);
  assert.equal(e.host.count(), 1);
});
test('A04 · only the selected task, no implicit grants, wait for acceptance and reject bad graphs', (t) => {
  const { e, id } = fixture(t);
  const [p3] = authorize(e, id, ['T3']);
  assert.throws(() => e.start(id, 1, p3), { code: 'WAITING' });
  assert.deepEqual(
    e
      .view(id)
      .rows.slice(0, 3)
      .map((r) => r.state),
    ['pending', 'pending', 'approved'],
  );
  const [p1, p2] = authorize(e, id, ['T1', 'T2']);
  const r = e.start(id, 1, p1);
  assert.throws(() => e.start(id, 1, p2), { code: 'WAITING' });
  assert.throws(() => e.accept(id, 1, r.id, 'another'), { code: 'NOT_READY' });
  e.accept(id, 1, r.id, r.resultHash);
  accept(e, id, p2);
  assert.equal(accept(e, id, p3).inputs.length, 1);
  for (const dep of ['T2', 'missing']) {
    const draft = example();
    draft.tasks[0].dependsOn = [dep];
    assert.throws(() => e.create({ host: 'codex', draft }));
  }
});
test('A05 · material is checked at acceptance, claim and dispatch, replacement quarantines dependents', (t) => {
  const { e, id } = fixture(t);
  const [p1, p2, p3] = authorize(e, id, ['T1', 'T2', 'T3']);
  const r = e.start(id, 1, p1);
  const saved = e.host.lookup(r.id);
  function replace(result) {
    e.host.db
      .prepare('UPDATE deliveries SET receipt=? WHERE id=?')
      .run(JSON.stringify({ ...saved, result }), r.id);
  }
  replace({ ...saved.result, log: 'raw' });
  assert.throws(() => e.accept(id, 1, r.id, r.resultHash), { code: 'INPUT_CHANGED' });
  replace(saved.result);
  e.accept(id, 1, r.id, r.resultHash);
  replace({ ...saved.result, text: '文'.repeat(3000) });
  assert.throws(() => e.start(id, 1, p2), { code: 'INPUT_CHANGED' });
  replace(saved.result);
  const next = e.claim(id, 1, p2);
  replace({ ...saved.result, text: 'another short summary' });
  assert.throws(() => e.deliver(next.id, next.key), { code: 'INPUT_CHANGED' });
  assert.equal(e.reconcile(id, 1, r.id).state, 'quarantined');
  assert.deepEqual(
    e
      .view(id)
      .rows.slice(0, 3)
      .map((a) => a.state),
    ['quarantined', 'cancelled', 'invalidated'],
  );
  assert.throws(() => e.start(id, 1, p3), { code: 'NO_PERMISSION' });
  assert.equal(e.host.count(), 1);
});
test('A06 · downgrade, edit back, persona, speed and model invalidate only affected contracts', (t) => {
  const { e, id } = fixture(t);
  const change = (effort) => (s) => (s.draft.tasks[2].policy = { routes: { codex: { effort } } });
  save(e, id, change('high'));
  const grants = authorize(e, id, ['T1', 'T2', 'T3', 'T4', 'T5']);
  const v = e.view(id);
  const draft = structuredClone(v.source);
  change('low')(draft);
  assert.throws(() => e.revise(id, 2, draft, 'tampered'), { code: 'PLAN_STALE' });
  const { changes } = save(e, id, change('low'));
  assert.deepEqual(
    changes.map((x) => [x.id, x.kind]),
    [
      ['T3', 'edited'],
      ['T5', 'dependent'],
    ],
  );
  assert.deepEqual(
    e.view(id).rows.map((r) => r.state),
    ['approved', 'approved', 'invalidated', 'approved', 'invalidated'],
  );
  assert.equal(e.view(id).rows[3].permit.id, grants[3]);
  assert.throws(() => e.start(id, 3, grants[2]), { code: 'PLAN_STALE' });
  save(e, id, change('high'));
  assert.throws(() => e.start(id, 4, grants[2]), { code: 'PLAN_STALE' });
  assert.equal(e.view(id).approvals[0].snapshot.rows[2].contract.route.effort, 'high');
  const model = save(e, id, (s) => (s.draft.tasks[2].policy.routes.codex.model = 'gpt-6.3-astra'));
  assert.ok(model.changes[0].fields.some((f) => f.key === 'model'));
  const persona = save(e, id, (s) => (s.draft.tasks[2].role = 'builtin/engineer'));
  assert.ok(persona.changes[0].fields.some((f) => f.key === 'ref'));
  save(e, id, (s) => (s.speeds = { T3: 'fast' }));
  assert.throws(() => authorize(e, id, ['T3']), { code: 'BLOCKED' });
  accept(e, id, grants[0], 7);
  assert.throws(() => save(e, id, (s) => (s.host = 'dsh')), { code: 'LOCKED' });
  assert.equal(e.view(id).revision, 7);
});
test('A07 · a new personal role revision requires explicit adoption', (t) => {
  const { e } = fixture(t);
  const card = e.roles.load('builtin/editor').card;
  e.roles.save('personal/reviewer', card, 'test');
  const draft = example();
  draft.tasks[2].role = 'personal/reviewer';
  const id = e.create({ draft, host: 'codex' });
  authorize(e, id, ['T3']);
  e.roles.save('personal/reviewer', { ...card, name: '新版编辑' }, 'test', 1);
  save(e, id, (s) => (s.draft.tasks[3].title = '制作公告'));
  assert.equal(e.view(id).rows[2].ref, 'personal/reviewer@1');
  assert.equal(e.view(id).rows[2].state, 'approved');
  const rev = save(e, id, (s) => (s.draft.tasks[2].role = 'personal/reviewer@2'));
  assert.deepEqual(
    rev.changes.map((c) => c.id),
    ['T3', 'T5'],
  );
  assert.equal(e.view(id).rows[2].state, 'invalidated');
});
test('A08 · project copy, directory alias, swapped directory and account context cannot reuse a permit', (t) => {
  const { e, id, home, root, project } = fixture(t);
  const [p] = authorize(e, id);
  const clone = join(root, 'clone'),
    alias = join(root, 'alias');
  mkdirSync(clone);
  symlinkSync(project, alias, process.platform === 'win32' ? 'junction' : 'dir');
  for (const opt of [{ project: alias }, { project: clone }, { project, profile: 'other' }]) {
    const other = new Engine({ home, ...opt });
    try {
      assert.throws(() => other.start(id, 1, p), { code: 'MISSING' });
      assert.equal(other.host.count(), 0);
    } finally {
      other.close();
    }
  }
  renameSync(project, join(root, 'prior'));
  mkdirSync(project);
  assert.throws(() => e.start(id, 1, p), { code: 'BINDING' });
  assert.equal(e.host.count(), 0);
});
test('A11 · no upload, fallback, subdelegation, strict request cap or Fast and no model for checklist', (t) => {
  const { e } = fixture(t);
  const draft = example();
  const id = e.create({ draft, host: 'dsh' });
  const ps = authorize(e, id, ['T1', 'T2', 'T3', 'T4', 'T5']);
  const runs = ps.map((p) => accept(e, id, p));
  assert.equal(runs[4].events.length, 0);
  assert.equal(e.view(id).totals.requests, 4);
  assert.equal(e.view(id).rows[0].contract.limits.allowSubdelegation, false);
  assert.equal(e.view(id).rows[4].contract.limits.externalActions, false);
  for (const params of [{ requestLimit: 1 }, { speeds: { T1: 'fast' } }]) {
    const blocked = e.create({ draft, host: 'codex', ...params });
    assert.throws(() => authorize(e, blocked), { code: 'BLOCKED' });
  }
  draft.tasks[0].external = true;
  const ext = e.create({ draft, host: 'codex' });
  assert.throws(() => authorize(e, ext), { code: 'BLOCKED' });
  assert.equal(e.host.count(), 5);
});
test('manual acceptance binds a fact summary, does not consume a permit and cannot authorize publishing', (t) => {
  const { e, id } = fixture(t);
  save(e, id, (s) => (s.draft.tasks[0].method = 'continue'));
  const r = e.view(id).rows[0];
  assert.equal(r.contract.manual, true);
  assert.throws(() => authorize(e, id), { code: 'BLOCKED' });
  const [p] = authorize(e, id, ['T2']);
  assert.throws(() => e.start(id, 2, p), { code: 'WAITING' });
  const submit = (text, ack = true) =>
    e.acceptManual(id, 2, 'T1', r.stamp, { type: 'accepted-facts', text }, ack);
  assert.throws(() => submit('verified', false), { code: 'SCOPE' });
  assert.throws(() => submit('a'.repeat(8193)), { code: 'INPUT_CHANGED' });
  const item = submit('verified');
  assert.equal(submit('verified').id, item.id);
  assert.throws(() => submit('changed'), { code: 'LOCKED' });
  assert.equal(e.view(id).totals.runs, 0);
  assert.equal(e.host.count(), 0);
  assert.equal(accept(e, id, p, 2).inputs[0].handoff, item.id);
  const draft = example();
  draft.tasks[0].external = true;
  const ext = e.create({ draft, host: 'dsh' });
  assert.throws(() => e.acceptManual(ext, 1, 'T1', e.view(ext).rows[0].stamp, item.result, true), {
    code: 'SCOPE',
  });
});
test('reapproval compares against the last approved snapshot even after unrelated edits', (t) => {
  const { e, id } = fixture(t);
  authorize(e, id, ['T3']);
  save(e, id, (s) => (s.draft.tasks[2].policy = { routes: { codex: { effort: 'medium' } } }));
  save(e, id, (s) => (s.draft.tasks[3].title = '另写公告'));
  const row = e.review(session, id, 3, ['T3']).body.rows[0];
  assert.equal(row.lastApproved, 1);
  assert.equal(row.change.fields.find((f) => f.key === 'effort').before, 'low');
});
test('a concurrent grant invalidates an edit preview and unresolved upstream blocks new dependent grants', (t) => {
  const { e, id } = fixture(t);
  const v = e.view(id);
  v.source.draft.tasks[0].title = 'change';
  const pending = e.revise(id, 1, v.source);
  const [p] = authorize(e, id);
  assert.throws(() => e.revise(id, 1, v.source, pending.hash), { code: 'PLAN_STALE' });
  assert.equal(e.view(id).rows[0].state, 'approved');
  e.start(id, 1, p, 'noReceipt');
  assert.throws(() => authorize(e, id, ['T3']), { code: 'WAITING' });
  e.revoke(id, 1, p);
  assert.throws(() => authorize(e, id, ['T5']), { code: 'WAITING' });
});
