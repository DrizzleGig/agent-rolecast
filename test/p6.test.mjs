import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../review/engine.mjs';
import { DSHEngine } from '../dsh/engine.mjs';
import { CodexEngine } from '../codex/engine.mjs';
import { workOrder } from '../codex/work.mjs';
import { sandbox, fixture, session, authorize, save, accept } from './review-helpers.mjs';
import {
  previewCard,
  exportCard,
  templates,
  checkDelivery,
  delivery,
  plan,
  names,
} from '../dist/planner/index.js';
import { inspectDelivery } from '../review/delivery.mjs';
import { difference } from '../review/comparison.mjs';

const specFor = (v, preference = 'balanced') => ({
  name: '测试分工',
  preference,
  assignments: v.rows
    .filter((r) => r.method === 'agent' && !['accepted', 'completed'].includes(r.state))
    .map((r) => ({ id: r.id, role: r.ref, model: r.route.model, effort: r.route.effort })),
});
const rates = {
  [names.ASTRA]: { input: 200, output: 1000 },
  [names.SOL]: { input: 50, output: 250 },
  [names.LUNA]: { input: 2.5, output: 12.5 },
};
const format = {
  format: 'notice',
  sources: ['P1', 'P2'],
  minChars: 2,
  maxChars: 4,
  required: ['本机'],
  noLinks: true,
};
const notice = '标题\n  本机😀 \n依据 P1 P2';
test('P6.1 comparison has no grants, is stable across reopen, enforces stale checks, resets only affected permits', (t) => {
  const { e, id, home, project } = fixture(t);
  save(e, id, (s) => {
    s.budget = { unit: 'credits', rates };
  });
  const original = authorize(e, id, ['T1', 'T3', 'T5']);
  const before = e.view(id),
    spec = specFor(before);
  spec.assignments[2].model = names.ASTRA;
  spec.assignments[2].effort = 'max';
  const c = e.comparison(id, 2, spec);
  assert.deepEqual(c.excluded, ['T5']);
  assert.ok(c.difference.cost.delta > 0);
  assert.equal(c.difference.seconds.delta, null);
  assert.equal(c.manual.rows[2].route.effort, 'max');
  assert.equal(c.recommended.rows[2].route.effort, 'low');
  assert.equal(c.manual.rows[2].requestLimit, null);
  assert.equal(c.recommended.totals.tokens, c.manual.totals.tokens);
  const fresh = e.view(id);
  assert.deepEqual(fresh, { ...before, time: fresh.time }, 'read-only comparison');
  assert.throws(() => e.comparison(id, 2, { ...spec, name: '新的' }, c.hash), { code: 'PLAN_STALE' });
  e.comparison(id, 2, spec, c.hash);
  assert.throws(() => e.comparison(id, 2, spec, c.hash), { code: 'PLAN_STALE' });
  const other = new Engine({ home, project });
  try {
    assert.deepEqual(other.view(id).baseline, spec);
  } finally {
    other.close();
  }
  const after = e.view(id);
  assert.deepEqual(
    after.rows.filter((r) => r.permit).map((r) => r.permit.id),
    original,
  );
  assert.equal(after.approvals.length, 1);
  assert.equal(e.host.count(), 0);
  const candidate = structuredClone(c.manual.input);
  candidate.draft.tasks[0] = before.source.draft.tasks[0];
  candidate.draft.tasks[1] = before.source.draft.tasks[1];
  const change = e.revise(id, 2, candidate);
  e.revise(id, 2, candidate, change.hash);
  const current = e.view(id);
  assert.equal(current.rows[0].state, 'approved');
  for (const i of [2, 4]) assert.equal(current.rows[i].state, 'invalidated');
  assert.throws(() => e.start(id, 3, original[1]));
  assert.equal(e.host.count(), 0);
});
test('P6.1 blocked and unpriced candidates never give fabricated savings, and role changes are explicit', (t) => {
  const { e, id } = fixture(t);
  const custom = specFor(e.view(id));
  custom.assignments[2].role = 'builtin/engineer@1';
  const initial = e.comparison(id, 1, custom);
  assert.equal(initial.rows[2].roleChange, true);
  assert.equal(initial.difference.cost.delta, null);
  assert.deepEqual(difference({ cost: 0 }, { cost: 1 }).cost, { delta: -1, percent: null });
  custom.assignments[0].model = 'unknown';
  const blocked = e.comparison(id, 1, custom);
  assert.ok(blocked.manual.issues.length);
  assert.equal(blocked.manual.totals.tokens, null);
  assert.throws(() => e.comparison(id, 1, custom, blocked.hash), { code: 'BLOCKED' });
  assert.throws(() => e.comparison(id, 1, { ...custom, assignments: [custom.assignments[1]] }), {
    code: 'PLAN_STALE',
  });
  assert.throws(() => e.comparison(id, 1, { ...custom, autoApprove: true }));
  save(e, id, (s) => {
    s.draft.tasks[0].policy = { routes: { codex: { effort: 'high' } } };
  });
  custom.assignments[0].effort = 'low';
  assert.throws(() => e.comparison(id, 2, custom), { code: 'LOCKED' });
});
test('P6.1 changing preference preserves accepted work, closed budget and dependent stamps', (t) => {
  const { e } = fixture(t);
  const id = e.create({
    host: 'codex',
    draft: {
      goal: '已交付',
      preference: 'economy',
      tasks: [
        { id: 'X', title: '改写公告' },
        { id: 'Y', title: '写公告', dependsOn: ['X'] },
      ],
    },
  });
  accept(e, id, authorize(e, id, ['X'])[0]);
  const v = e.view(id),
    c = e.comparison(id, 1, specFor(v));
  assert.deepEqual(c.excluded, ['X']);
  assert.equal(c.manual.rows.length, 1);
  assert.deepEqual(c.recommended.issues, []);
  assert.equal(c.recommended.rows[0].route.model, names.SOL);
  save(e, id, (s) => {
    s.draft.preference = 'balanced';
  });
  assert.equal(e.view(id).rows[0].route.model, names.LUNA);
  assert.equal(e.view(id).rows[0].state, 'accepted');
  assert.equal(e.view(id).rows[1].route.model, names.SOL);
});
test('P6.2 strict Unicode, section separation, citations and absence of automatic cleanup', () => {
  const r = checkDelivery(format, notice.replaceAll('\n', '\r\n'));
  assert.equal(r.ok, true);
  assert.equal(r.chars, 3);
  assert.equal(r.parts.evidence, '依据 P1 P2');
  for (const v of [
    notice + '\n附注',
    notice.replace('P1', 'P10'),
    notice.replace('本机', '云端'),
    notice.replace('标题', 'https://test'),
    notice.replace('本机', '太长的本机'),
  ])
    assert.equal(checkDelivery(format, v).ok, false);
  const parts = '【正文】\n好\n【依据】\nF1–F3\n【未验证】\n升级';
  const sections = { format: 'sections', sources: ['F1', 'F2', 'F3'] };
  assert.deepEqual(checkDelivery(sections, parts).parts, {
    body: '好',
    evidence: 'F1–F3',
    unverified: '升级',
  });
  assert.equal(checkDelivery(sections, parts.replace('F1–F3', 'F1 F3')).ok, false);
  assert.equal(checkDelivery(sections, parts.replace('升级', '')).ok, false);
  assert.equal(
    checkDelivery({ format: 'evidence' }, '已验证\n仅收到一份记录\n不能证明\n完整\n最小补证步骤\n核实')
      .warnings.length,
    1,
  );
  for (const bad of [
    { format: 'powershell' },
    { minChars: 3, maxChars: 2 },
    { target: '../x' },
    { format: 'notice' },
    { regex: '*' },
    { required: ['F1'], forbidden: ['F1'] },
    { commands: ['cmd'] },
    { required: [] },
  ])
    assert.throws(() => delivery(bad));
});
test('P6.2 command order and indentation, file target, vectors are parsed only', () => {
  const check = {
    format: 'powershell',
    commands: ['node a', 'node b'],
    noLinks: true,
    target: 'README.md',
  };
  const cmd = (x) => '   ```powershell\n   ' + x + '\n   ```',
    doc = cmd('node a') + '\n\n' + cmd('node b');
  assert.ok(checkDelivery(check, doc).ok);
  for (const raw of [
    doc.replace('node a', ' node a'),
    cmd('node b') + '\n' + cmd('node a'),
    doc + '\n' + cmd('node c'),
  ])
    assert.equal(checkDelivery(check, raw).ok, false);
  const c = { checks: [check] };
  assert.ok(!inspectDelivery(c, { text: doc }).ok);
  assert.ok(inspectDelivery(c, { text: 'ok' }, [{ path: 'README.md', content: doc }]).ok);
  const raw = '```javascript\nthrow Error("never")\n```\n```json\n[{"x":1}]\n```';
  assert.ok(checkDelivery({ format: 'vectors' }, raw).ok);
  assert.ok(!checkDelivery({ format: 'vectors', minCases: 2 }, raw).ok);
  assert.ok(!checkDelivery({ format: 'vectors', strictBlocks: true }, raw + '\n其他').ok);
});
test('P6.2 persona and task rules bind to the grant. No accept endpoint or manual handoff can bypass them', (t) => {
  const { e } = fixture(t);
  const card = { ...templates.editor, delivery: format };
  assert.deepEqual(previewCard(exportCard(card, true)).card, card);
  const draft = {
    goal: '公告',
    roles: { 'draft/pr': card },
    tasks: [
      { id: 'P', title: '公告', role: 'draft/pr', delivery: { required: ['本机'] } },
      { id: 'Q', title: '后续', dependsOn: ['P'] },
    ],
  };
  const id = e.create({ draft, host: 'codex' });
  const [p, q] = authorize(e, id, ['P', 'Q']);
  const v = e.view(id);
  assert.equal(v.rows[0].contract.format, 3);
  assert.equal(v.rows[0].contract.checks.length, 2);
  assert.match(v.rows[0].brief, /依据 P1 P2/);
  const r = e.start(id, 1, p);
  assert.equal(r.check.ok, false);
  assert.equal(e.run(r.id).result.text, r.result.text);
  assert.throws(() => e.accept(id, 1, r.id, r.resultHash), { code: 'DELIVERY' });
  assert.throws(() => e.accept(id, 1, r.id, r.resultHash, { reason: 'pass', severe: false }), {
    code: 'DELIVERY',
  });
  assert.throws(() => e.start(id, 1, q), { code: 'WAITING' });
  assert.equal(e.accept(id, 1, r.id, r.resultHash, { reason: 'other', severe: false }).state, 'failed');
  assert.equal(e.view(id).rows[1].state, 'invalidated');
  assert.equal(e.host.count(), 1);
  draft.tasks[0].method = 'manual';
  const other = e.create({ draft, host: 'codex' }),
    stamp = e.view(other).rows[0].stamp;
  const send = (text) => e.acceptManual(other, 1, 'P', stamp, { type: 'accepted-facts', text }, true);
  assert.throws(() => send('bad'), { code: 'DELIVERY' });
  assert.ok(send(notice).check.ok);
});
test('P6.2 editing an acceptance rule forces reapproval and never alters the sealed card', (t) => {
  const { e, id } = fixture(t);
  authorize(e, id, ['T2', 'T3', 'T5']);
  save(e, id, (s) => {
    s.draft.tasks[2].delivery = { required: ['明确'] };
  });
  const result = e.view(id);
  assert.equal(result.rows[1].state, 'approved');
  assert.equal(result.rows[2].state, 'invalidated');
  assert.equal(result.rows[4].state, 'invalidated');
  assert.ok(result.changes.find((x) => x.id === 'T3').fields.some((f) => f.key === 'checks'));
  assert.equal(result.approvals[0].snapshot.rows[1].contract.checks, undefined);
});
test('P6.3 bounded evidence, explicit open risk, speed, alternative and role constraints', () => {
  const choose = (task, preference = 'balanced') =>
    plan({ goal: '分工', preference, tasks: [{ id: 'X', title: '审阅迁移证据', ...task }] }, 'codex')
      .rows[0];
  assert.equal(choose({}).route.effort, 'medium');
  assert.equal(choose({ judgment: 'open' }).route.model, names.ASTRA);
  assert.equal(choose({ impact: 'high' }, 'speed').route.model, names.ASTRA);
  assert.equal(choose({ conflicts: ['未决'] }).route, null);
  const text = { title: '改写公告' };
  assert.equal(choose(text).alternative.model, names.LUNA);
  assert.equal(choose(text, 'speed').route.model, names.SOL);
  assert.equal(choose(text, 'economy').route.model, names.LUNA);
  assert.equal(
    choose({ ...text, policy: { routes: { codex: { model: names.ASTRA, effort: 'max' } } } }, 'speed')
      .route.effort,
    'max',
  );
});
function offlineHost(t, host) {
  const box = sandbox(),
    dsh = host === 'dsh',
    Type = dsh ? DSHEngine : CodexEngine,
    model = dsh ? names.FLASH : names.SOL;
  const profile = {
    provider: dsh ? 'deepseek-official' : 'openai',
    version: dsh ? '0.3.0-rc.3' : '0.179.0-alpha.5.1',
    models: [{ model, efforts: ['low', 'high'], context: 16384 }],
    account: 'p6-fixture',
    binding: 'offline',
  };
  const e = new Type(box, profile);
  // Do not discover a real host or call dispatch. Exercise receipt reconciliation and approvals locally.
  e.runHost = () => assert.fail('unexpected dispatch');
  t.after(() => {
    e.close();
    box.remove();
  });
  const create = (goal, details = {}, preference = 'balanced', budget = {}) =>
    e.create({
      host,
      draft: { goal, preference, tasks: [{ id: 'X', title: '文档', kind: 'document', ...details }] },
      budget,
    });
  const record = (id, tokens, waitMs, artifacts = []) => {
    const q = e.review(session, id, 1, ['X']);
    const permit = e.confirm(session, q.key, q.seal, false, true).permits[0].id;
    const { id: run, key } = e.claim(id, 1, permit);
    const { contract } = e.validateClaim(run, key);
    const order = workOrder(contract, [], []);
    const usage = {
      inputTokens: tokens - 10,
      cachedInputTokens: 0,
      outputTokens: 10,
      totalTokens: tokens,
    };
    const state = {
      threadId: run,
      turnId: run,
      usage,
      ...(dsh ? { allowed: 1, attempts: [{ kind: 'first', status: 200, sent: true, usage }] } : {}),
    };
    const r = e.fence(run, key, state, { input: [{ text: order.text }] });
    e.host.put({
      id: run,
      signature: r.signature,
      stamp: r.stamp,
      terminal: 'completed',
      state,
      at: r.sentAt + waitMs,
      artifacts,
      result: { type: 'accepted-facts', text: '说明' },
    });
    const finished = e.finish(run);
    assert.deepEqual(e.finish(run), finished);
    return finished;
  };
  return { e, create, record, model };
}
for (const host of ['codex', 'dsh']) {
  test(
    'P6.2 ' + host + ' file checks use the sealed draft, never the summary or a fabricated UI pass',
    (t) => {
      const { e, create, record } = offlineHost(t, host);
      const task = {
        writes: ['README.md'],
        delivery: { target: 'README.md', format: 'sections', sources: ['F1'] },
      };
      const bad = create('缺文件', task),
        r = record(bad, 50, 1600);
      assert.equal(r.check.ok, false);
      assert.throws(() => e.accept(bad, 1, r.id, r.resultHash), { code: 'DELIVERY' });
      const good = create('完整文件', task);
      const q = record(good, 90, 5400, [
        { path: 'README.md', content: '【正文】\n核对命令\n【依据】\nF1\n【未验证】\n升级' },
      ]);
      assert.equal(q.check.items[0].parts.unverified, '升级');
      assert.equal(e.accept(good, 1, q.id, q.resultHash).state, 'accepted');
      assert.equal(e.view(good).usage[0].waitSeconds, 5.4);
      assert.equal(e.view(bad).runs.length, 1);
      const wrong = create('路径冲突', { ...task, writes: ['other.md'] });
      assert.throws(() => e.review(session, wrong, 1, ['X']), { code: 'BLOCKED' });
    },
  );
  test('P6.3 ' + host + ' time versus cost tradeoffs, sample gates and comparison previews', (t) => {
    const { e, create, record, model } = offlineHost(t, host);
    const seed = (effort, i, n, ms) => {
      const id = create(effort + i, { policy: { routes: { [host]: { effort } } } });
      const r = record(id, n, ms);
      e.accept(id, 1, r.id, r.resultHash);
    };
    for (let i = 0; i < 2; i++) {
      seed('low', i, 110, 4900 + 100 * i);
      seed('high', i, 210, 1900 + 100 * i);
    }
    const cheap = create('平衡'),
      speed = create('速度', {}, 'speed');
    const card = (id) => e.view(id).rows[0].estimate;
    assert.equal(card(speed).suggestion, null);
    const first = e.comparison(cheap, 1, specFor(e.view(cheap), 'speed'));
    assert.equal(first.recommended.totals.seconds, null);
    seed('low', 2, 110, 5100);
    seed('high', 2, 210, 2100);
    assert.throws(() => e.comparison(cheap, 1, first.spec, first.hash), { code: 'PLAN_STALE' });
    assert.equal(card(cheap).suggestion, null);
    assert.equal(card(create('节费', {}, 'economy')).suggestion, null);
    const f = card(speed);
    assert.equal(f.suggestion.reason, 'speed');
    assert.equal(f.route.effort, 'low');
    assert.equal(f.suggestion.route.effort, 'high');
    assert.deepEqual(f.wait, { samples: 3, low: 4.9, median: 5, high: 5.1, perAccepted: 5 });
    assert.equal(f.suggestion.waitDelta, -3);
    assert.equal(f.suggestion.delta, 100);
    const priced = create('按费率', {}, 'speed', {
      unit: 'credits',
      rates: { [model]: { input: 2, output: 5 } },
    });
    const v = e.view(priced),
      c = e.comparison(priced, 1, specFor(v, 'speed'));
    assert.equal(c.recommended.rows[0].route.effort, 'high');
    assert.equal(c.manual.rows[0].requestLimit, host === 'dsh' ? 4 : null);
    assert.equal(c.difference.seconds.delta, 3);
    assert.equal(c.difference.cost.delta, -0.0002);
    assert.equal(c.recommended.rows[0].samples, 3);
    assert.equal(e.view(priced).runs.length, 0);
    assert.equal(e.view(priced).approvals.length, 0);
    assert.equal(card(create('超预算', {}, 'speed', { tokenLine: 130 })).suggestion, null);
    assert.equal(
      card(create('人工估算', {}, 'speed', { tasks: { X: { estimate: { input: 20, output: 10 } } } }))
        .suggestion,
      null,
    );
    assert.equal(card(create('缺价格', {}, 'speed', { unit: 'credits' })).suggestion, null);
    assert.equal(
      card(create('交付规范不同', { delivery: { format: 'sections' } }, 'speed')).history.samples,
      0,
    );
  });
}
test('P6.3 balanced declines a slower cheap route, economy shows its time premium, uncertainty is explicit', (t) => {
  const { e, create, record } = offlineHost(t, 'codex');
  for (const effort of ['low', 'high'])
    for (let i = 0; i < 3; i++) {
      const id = create(effort + i, { policy: { routes: { codex: { effort } } } });
      const r = record(id, effort === 'high' ? 100 : 200, effort === 'high' ? 12000 : 5000);
      e.accept(id, 1, r.id, r.resultHash);
    }
  const suggestion = (p) => e.view(create(p, {}, p)).rows[0].estimate.suggestion;
  assert.equal(suggestion('balanced'), null);
  assert.equal(suggestion('speed'), null);
  assert.equal(suggestion('economy').waitDelta, 7);
});
test('P6.1 optional unlock comparison leaves actual locks and persona policy untouched', (t) => {
  const { e } = fixture(t);
  const lock = { model: names.ASTRA, effort: 'max' };
  const draft = {
    goal: '锁定',
    tasks: [{ id: 'A', title: 'README', policy: { routes: { codex: lock } } }],
  };
  const id = e.create({ host: 'codex', draft });
  const spec = specFor(e.view(id));
  assert.equal(e.comparison(id, 1, spec).recommended.rows[0].route.model, names.ASTRA);
  spec.releaseTaskLocks = true;
  assert.equal(e.comparison(id, 1, spec).recommended.rows[0].route.model, names.SOL);
  assert.deepEqual(e.view(id).source.draft, draft);
  const restricted = e.create({
    host: 'codex',
    draft: { ...draft, rolePolicies: { editor: { routes: { codex: lock } } } },
  });
  assert.equal(e.comparison(restricted, 1, spec).recommended.rows[0].route.model, names.ASTRA);
});
test('P6.2 contradictory role and task rules stop before approval', (t) => {
  const { e } = fixture(t);
  const id = e.create({
    host: 'codex',
    draft: {
      goal: '冲突',
      roles: { 'draft/team': { ...templates.editor, delivery: { required: ['预览'] } } },
      tasks: [{ id: 'A', title: '文档', role: 'draft/team', delivery: { forbidden: ['预览'] } }],
    },
  });
  assert.match(e.view(id).rows[0].errors.join(''), /交付规范冲突/);
  assert.throws(() => e.review(session, id, 1, ['A']), { code: 'BLOCKED' });
  assert.equal(e.host.count(), 0);
});
