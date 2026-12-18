import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { startPanel } from '../review/server.mjs';
import { sandbox } from './review-helpers.mjs';
import { example } from '../dist/planner/index.js';

async function panel(t, options = {}) {
  const temp = sandbox();
  const p = await startPanel({ ...temp, ...options });
  t.after(async () => {
    await p.close();
    temp.remove();
  });
  let session = '';
  async function send(action, obj = {}, headers = {}) {
    const r = await fetch(p.origin + '/api/' + action, {
      method: 'POST',
      headers: {
        Origin: p.origin,
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + session,
        ...headers,
      },
      body: typeof obj === 'string' ? obj : JSON.stringify(obj),
    });
    assert.equal(r.headers.get('access-control-allow-origin'), null);
    const data = await r.json();
    return { status: r.status, data };
  }
  async function ok(action, obj) {
    const { data, status } = await send(action, obj);
    assert.equal(status, 200, JSON.stringify(data).slice(0, 200));
    return data;
  }
  const pair = async () => {
    session = (await ok('pair', { key: p.url.split('#')[1] })).session;
  };
  return { ...p, send, ok, pair };
}
test('A01 · loopback only, Host, Origin, content type, no clickjacking and one-use pairing', async (t) => {
  const { origin, url, send, pair } = await panel(t);
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const html = await fetch(origin);
  assert.equal(html.headers.get('x-frame-options'), 'DENY');
  assert.match(html.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(html.headers.get('cache-control'), 'no-store');
  assert.equal((await html.text()).includes(url.split('#')[1]), false);
  assert.equal((await fetch(origin + '/api/list')).status, 403);
  assert.equal((await fetch(origin + '/review/ledger.mjs')).status, 403);
  const status = await new Promise((resolve, reject) => {
    const req = request(origin, { headers: { Host: 'untrusted.invalid' } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('error', reject);
    req.end();
  });
  assert.equal(status, 403);
  assert.equal((await send('list')).status, 403);
  assert.equal((await send('pair', { key: 'guessed' })).status, 403);
  await pair();
  assert.equal((await send('pair', { key: url.split('#')[1] })).status, 403);
  for (const headers of [
    { Origin: 'null' },
    { Origin: 'https://else.invalid' },
    { 'Content-Type': 'text/plain' },
    { Authorization: 'Bearer invalid' },
  ]) {
    assert.equal((await send('list', {}, headers)).status, 403);
  }
  assert.equal((await send('list')).status, 200);
  assert.equal((await send('list', '{"a":0,"a":1}')).status, 400);
  assert.equal((await send('parse', { text: '{"tasks":[],"tasks":[]}' })).status, 400);
});
test('A01 / A11 · public API accepts permit only, with no new instructions, routes or model approval path', async (t) => {
  const { ok, pair, send } = await panel(t);
  await pair();
  const input = { draft: example(), host: 'codex' };
  const id = await ok('create', { input });
  assert.equal((await send('create', { input: { ...input, approved: true } })).status, 400);
  assert.equal((await send('review', { id, ids: ['T1'] })).status, 400);
  const q = await ok('review', { id, rev: 1, ids: ['T1'] });
  assert.equal((await send('approve', { id, approved: true })).status, 400);
  assert.equal((await send('confirm', { key: q.key, seal: q.seal })).status, 400);
  assert.equal((await send('confirm', { key: q.seal, seal: q.seal, ackRetry: false })).status, 403);
  assert.equal((await ok('view', { id })).approvals.length, 0);
  const body = { key: q.key, seal: q.seal, ackRetry: false };
  const [a, b] = await Promise.all([ok('confirm', body), ok('confirm', body)]);
  assert.deepEqual(a, b);
  const start = { id, rev: 1, permit: a.permits[0].id, scenario: 'normal' };
  for (const attempt of [
    { task: 'T2' },
    { model: 'other' },
    { effort: 'max' },
    { brief: 'upload' },
    { delegate: true },
    { publish: true },
    { speed: 'fast' },
  ]) {
    assert.equal((await send('start', { ...start, ...attempt })).status, 400);
  }
  for (const action of [
    'claim',
    'send',
    'ingest',
    'deliver',
    'reserveSend',
    'exec',
    'upload',
    'approve',
    'toString',
  ]) {
    assert.equal((await send(action, start)).status, 400);
  }
  assert.equal((await ok('view', { id })).runs.length, 0);
  const r = await ok('start', start);
  assert.equal(r.state, 'completed');
  assert.equal((await ok('start', start)).id, r.id);
  assert.equal((await ok('view', { id })).totals.requests, 1);
});
test('A08 · pair link and session expire independently of stored grants', async (t) => {
  let now = 1000;
  const p = await panel(t, { now: () => now });
  now += 120001;
  assert.equal((await p.send('pair', { key: p.url.split('#')[1] })).status, 403);
  const p2 = await panel(t, { now: () => now });
  await p2.pair();
  now += 8 * 3600000;
  assert.equal((await p2.send('list')).status, 403);
});
