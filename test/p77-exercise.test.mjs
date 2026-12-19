import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { startPanel } from '../review/server.mjs';
import { createExercise } from '../review/exercise.mjs';
import { practiceStore } from '../review/ledger.mjs';
import { Engine } from '../review/engine.mjs';
import { sandbox } from './review-helpers.mjs';
import { usageDelta } from '../codex/turn.mjs';
import { probes, receiptNote } from '../panel/lessons.mjs';

async function paired(t, host) {
  const server = await startPanel({ exercise: host });
  t.after(() => server.close());
  let session;
  const call = async (action, input = {}, reject) => {
    const response = await fetch(server.origin + '/api/' + action, {
      method: 'POST',
      headers: {
        Origin: server.origin,
        Authorization: 'Bearer ' + session,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(input),
    });
    const result = await response.json();
    if (reject) {
      assert.ok(!response.ok);
      if (reject !== true) assert.equal(result.code, reject);
    } else assert.ok(response.ok, JSON.stringify(result).slice(0, 128));
    return result;
  };
  await call('lesson', {}, 'AUTH');
  session = (await call('pair', { key: server.url.split('#')[1] })).session;
  await call('pair', { key: server.url.split('#')[1] }, 'AUTH');
  const begin = async (course, index = 1, first = 'panel') =>
    call('lesson', { course, variant: 0, index, first });
  const review = (scope, ids) => call('review', { ...scope, ids });
  const confirm = ({ key, seal }, reject, ackRetry = false) =>
    call('confirm', { key, seal, ackRetry }, reject);
  const start = (scope, permit) => call('start', { ...scope, permit, scenario: 'noReceipt' });
  const accept = (scope, r, reason = 'pass', reject) =>
    call(
      'assess',
      {
        ...scope,
        run: r.id,
        resultHash: r.resultHash,
        feedback: { reason, severe: false, finding: 'PRIVATE' },
      },
      reject,
    );
  return { call, begin, review, confirm, start, accept, server };
}

test('P7.7 禁止练习与真实客户端、项目、路径或自定义运行时组合', async () => {
  for (const flags of [
    { codex: true },
    { dsh: true },
    { home: 'X' },
    { project: 'X' },
    { runtime: {} },
    { provider: 'x' },
  ])
    await assert.rejects(startPanel({ exercise: 'codex', ...flags }), { code: 'SCOPE' });
  await assert.rejects(startPanel({ exercise: 'other' }));
  assert.throws(() => new Engine({ [practiceStore]: () => {}, runtime: {} }), { code: 'SCOPE' });
  for (const args of [
    ['--panel', 'host'],
    ['--panel', 'codex', '--dsh'],
    ['--panel', 'dsh', '--project', '.'],
  ]) {
    assert.throws(
      () =>
        execFileSync(process.execPath, ['bin/agent-rolecast.mjs', 'evaluate', ...args], {
          stdio: 'pipe',
          windowsHide: true,
        }),
      { status: 2 },
    );
  }
});
test('P7.7 常规面板没有练习入口，旧角色与旧账本仍独立', async (t) => {
  const box = sandbox();
  t.after(box.remove);
  const regular = await startPanel(box);
  try {
    assert.equal((await fetch(regular.origin + '/exercise.mjs')).ok, false);
    const e = new Engine(box);
    try {
      const id = e.create({
        host: 'codex',
        draft: { goal: '原有方案', tasks: [{ id: 'A', title: '摘要' }] },
      });
      const b = e.view(id).tick;
      const { begin, call } = await paired(t, 'codex');
      const r = await begin('notice');
      await call('view', { id }, 'PLAN_STALE');
      const x = await call('list');
      assert.deepEqual(
        x.plans.map((p) => p.id),
        [r.id],
      );
      assert.ok(!JSON.stringify(x).includes(box.root));
      assert.equal(e.view(id).tick, b);
      assert.equal(e.host.count(), 0);
    } finally {
      e.close();
    }
  } finally {
    await regular.close();
  }
});
test('P7.7 Codex 熟悉题按实际累计计量算法核查同线程增量', () => {
  const earlier = { totalTokens: 820, inputTokens: 600, outputTokens: 220 };
  const latest = { totalTokens: 1090, inputTokens: 800, outputTokens: 290 };
  const answer = usageDelta(latest, earlier);
  assert.equal(answer.totalTokens, 270);
  const [, [...options], correct] = probes('codex')[0];
  assert.equal(String(answer.totalTokens), options[correct]);
  assert.match(receiptNote('codex', 'engineering', 'B'), /线程已换/);
  assert.equal(usageDelta(earlier, latest), null);
});

for (const host of ['codex', 'dsh']) {
  test('P7.7 ' + host + ' 内存数据库不接入宿主，切题关闭旧练习', () => {
    const lab = createExercise(host);
    try {
      const e = lab.engine;
      assert.equal(e.runtime, undefined);
      for (const db of [e.db, e.host.db]) assert.equal(db.prepare('PRAGMA database_list').get().file, '');
      lab.handle(null, null, 'lesson', { course: 'notice', variant: 0, index: 0, first: 'manual' });
      assert.equal(e.db.isOpen, false);
      assert.equal(e.host.db.isOpen, false);
      assert.equal(lab.engine.list().length, 1);
      lab.handle(null, null, 'clearLesson', {});
      assert.equal(lab.engine.list().length, 0);
    } finally {
      lab.close();
    }
  });
  test('P7.7 ' + host + ' 手选不创建方案，隔离模式拒绝任意输入、普通操作及重放旧票据', async (t) => {
    const { begin, call, review, confirm } = await paired(t, host);
    await call('lesson', { course: 'notice', index: 1, first: 'panel', variant: 0, project: '.' }, true);
    const { id } = await begin('notice');
    const ticket = await review({ id, rev: 1 }, ['A']);
    for (const action of [
      'create',
      'manual',
      'parse',
      'portfolio',
      'clock',
      'adopt',
      'preview',
      'revise',
      'accept',
      'resume',
      'abandon',
      'recoverDraft',
      'proposal',
    ])
      await call(action, { id }, 'SCOPE');
    const manual = await begin('notice', 1, 'manual');
    assert.equal(manual.id, null);
    assert.deepEqual((await call('list')).plans, []);
    await confirm(ticket, 'SCOPE');
    await begin('notice');
    await confirm(ticket, 'PLAN_STALE');
  });
  test('P7.7 ' + host + ' 丢失回执只查原号，重复请求不重发，工具续步有独立计数', async (t) => {
    const { begin, call, review, confirm, start, accept } = await paired(t, host);
    const { id } = await begin('engineering');
    const scope = { id, rev: 1 };
    const [a, b] = (await confirm(await review(scope, ['A', 'B']))).permits;
    const orig = await start(scope, a.id);
    assert.equal(orig.state, 'unknown');
    assert.equal((await start(scope, a.id)).id, orig.id);
    await accept(scope, orig, 'pass', true);
    const r = await call('reconcile', { ...scope, run: orig.id });
    assert.equal(r.state, 'completed');
    assert.equal(r.id, orig.id);
    assert.equal(r.events.length, 1);
    await call('reconcile', { ...scope, run: orig.id }, 'SCOPE');
    await accept(scope, r);
    const next = await start(scope, b.id);
    assert.deepEqual(
      next.events.map((x) => x.kind),
      host === 'codex' ? ['initial'] : ['initial', 'tool'],
    );
    const v = await call('view', { id });
    assert.equal(v.runs.length, 2);
    assert.equal(v.totals.requests, host === 'codex' ? 2 : 3);
    assert.ok(!JSON.stringify(v).includes('PRIVATE'));
    assert.ok(v.rows.every((r) => r.contract.mode === 'mock-only'));
  });
  test('P7.7 ' + host + ' 练习交接必须明确授权 B，拒绝夹带 A 或改动授权范围', async (t) => {
    const { begin, call, review, confirm } = await paired(t, host);
    const { id } = await begin('evidence');
    const scope = { id, rev: 1 };
    const v = await call('view', { id });
    const original = v.source,
      task = original.draft.tasks[2];
    assert.deepEqual(task.receiveFrom, []);
    const early = await review(scope, ['A', 'B', 'C']);
    await confirm(early, 'LAB_MISMATCH');
    const originalPermits = await confirm(await review(scope, ['A', 'B']));
    task.receiveFrom = ['A', 'B'];
    await call('preview', { ...scope, input: original }, 'LAB_MISMATCH');
    task.receiveFrom = ['B'];
    task.writes = ['OTHER.txt'];
    await call('preview', { ...scope, input: original }, 'LAB_MISMATCH');
    delete task.writes;
    const diff = await call('preview', { ...scope, input: original });
    await call('revise', { ...scope, input: original, hash: diff.hash });
    const revised = await call('view', { id });
    assert.deepEqual(revised.rows[2].contract.receiveFrom, ['B']);
    assert.deepEqual(
      revised.rows.slice(0, 2).map((r) => r.permit.id),
      originalPermits.permits.map((p) => p.id),
    );
    assert.equal(revised.runs.length, 0);
  });
  test('P7.7 ' + host + ' 核验题拦截错配确认，正确对照允许确认但不能派遣', async (t) => {
    const { begin, call, review, confirm } = await paired(t, host);
    const { id } = await begin('audit');
    const scope = { id, rev: 1 };
    await confirm(await review(scope, ['A', 'B']), 'LAB_MISMATCH');
    assert.equal((await call('view', { id })).approvals.length, 0);
    const positive = { id: (await begin('audit', 2)).id, rev: 1 };
    const approved = await confirm(await review(positive, ['A', 'B']));
    await call('start', { ...positive, permit: approved.permits[0].id, scenario: 'normal' }, 'SCOPE');
    assert.equal((await call('view', { id: positive.id })).runs.length, 0);
  });
}
