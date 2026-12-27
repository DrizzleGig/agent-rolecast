import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { sandbox, session } from './review-helpers.mjs';
import { Engine } from '../review/engine.mjs';
import { changeMemory, listMemory } from '../review/memory.mjs';
import {
  analyze,
  ranked,
  sensitive,
  validDate,
  localDate,
  extractAccepted,
} from '../panel/governance.mjs';
import { previewPlan, savePlanned } from '../review/planning.mjs';
import { DatabaseSync } from 'node:sqlite';
const host = 'dsh',
  goal = '为松笺准备首页文案',
  day = 86400000;
function setup(t) {
  const tmp = sandbox();
  let now = new Date(2026, 11, 27, 12).getTime();
  const e = new Engine({
    ...tmp,
    now: () => now,
    capabilityOptions: {
      userHome: tmp.root,
      dshHome: join(tmp.root, 'dsh'),
      agentsHome: join(tmp.root, 'agents'),
    },
  });
  t.after(() => {
    e.close();
    tmp.remove();
  });
  const add = (title, body, patch = {}, riskAck = false) =>
    changeMemory(
      e,
      { host, op: 'add', riskAck, entry: { title, body, kind: 'background', ...patch } },
      true,
    );
  const attach = async (n) => {
    const { spec } = await previewPlan(e, session, { goal, host });
    const s = spec.steps[0];
    s.memory = [{ id: n.id, version: n.version, actor: s.actor }];
    return previewPlan(e, session, spec);
  };
  return {
    e,
    add,
    attach,
    next: () => {
      now += day;
    },
  };
}
test('locally ranks by step and task, excluding unrelated, expired, conflicting or risky notes', async (t) => {
  const { e, add } = setup(t);
  const n = add('松笺首页', '新作者');
  add('旧版本', '松笺首页', { expires: '2026-12-26' });
  add('内部', '松笺首页 unit@example.org', {}, true);
  add('其他说明', '周五聚餐');
  add('松笺限制', '旧', { paused: true });
  add('冲突', '松笺首页 A');
  add('冲突', '松笺首页 B');
  const p = await previewPlan(e, session, { host, goal });
  assert.deepEqual(p.memoryHints.counts, [1]);
  assert.ok(!p.memorySeal);
  for (const text of ['unit@example.org', '旧版本', n.id, '新作者'])
    assert.ok(!JSON.stringify(p).includes(text));
  const hits = ranked(analyze(listMemory(e, host).items, e.now()), p.spec, 0);
  assert.equal(hits[0].id, n.id);
  assert.match(hits[0].why, /匹配/);
  const v = e.view(await savePlanned(e, session, p.key, true));
  assert.ok(!v.rows[0].contract.brief.includes('新作者'));
  assert.equal(v.approvals.length, 0);
});
test('end-of-day expiry rechecked at actual save, paused items blocked even via stale UI', async (t) => {
  const { add, attach, e, next } = setup(t);
  const n = add('到期', '测试', { expires: localDate(e.now()) });
  const p = await attach(n);
  assert.ok(p.reviewNeeded);
  next();
  await assert.rejects(savePlanned(e, session, p.key, true, p.memorySeal, true), { code: 'STALE' });
  await assert.rejects(attach(n), { code: 'STALE' });
  await assert.rejects(attach(add('不用', '测试', { paused: true })), { code: 'STALE' });
  assert.equal(e.list().length, 0);
  assert.throws(() => add('错误', '错误', { expires: '2026-02-30' }));
  assert.ok(validDate('2028-02-29') && !validDate('2027-02-29'));
});
test('sensitive text requires independent local and draft confirmations', async (t) => {
  const { e, add, attach } = setup(t);
  for (const s of [
    'info@example.org',
    '138 0000 0000',
    '密码：示例而已',
    'Bearer 12345678',
    'API_KEY=example',
  ])
    assert.ok(sensitive(s).length, s);
  assert.throws(() => add('邮箱', 'info@example.org'), { code: 'CONSENT' });
  const n = add('邮箱', 'info@example.org', {}, true);
  const p = await attach(n);
  assert.equal(p.reviewNeeded, true);
  await assert.rejects(savePlanned(e, session, p.key, true, p.memorySeal), { code: 'CONSENT' });
  const v = e.view(await savePlanned(e, session, p.key, true, p.memorySeal, true));
  assert.equal(v.runs.length, 0);
  assert.equal(v.approvals.length, 0);
});
test('conflict detection reports peers and constraints, no automatic changes', async (t) => {
  const { e, add, attach } = setup(t);
  const n = add('首页要求', '最多 10 字', { kind: 'preference' });
  const p = await attach(n);
  add('首页标准', '至少 20 字', { kind: 'preference' });
  await assert.rejects(savePlanned(e, session, p.key, true, p.memorySeal), { code: 'STALE' });
  const fresh = await attach(n);
  assert.ok(fresh.reviewNeeded);
  assert.ok(!JSON.stringify(fresh).includes('至少 20 字'));
  const a = analyze(listMemory(e, host).items, e.now());
  assert.ok(a.every((v) => v.peers.length === 1));
  const fmt = ['只输出 JSON', '只输出 Markdown'].map((body, i) => ({
    id: String(i),
    body,
    title: '报告格式' + i,
    kind: 'decision',
    updated: e.now(),
  }));
  assert.ok(analyze(fmt, e.now()).every((x) => x.peers.length));
});
test('old notes remain readable, no expiry inferred, no deletion after 90 days', (t) => {
  const { e, add } = setup(t);
  const n = add('松笺', '已有条目');
  const db = new DatabaseSync(join(e.dir, 'memory-v1-dsh.sqlite'));
  db.exec('DROP TABLE governance');
  db.close();
  const got = listMemory(e, host).items[0];
  assert.equal(got.body, n.body);
  assert.equal(got.expires, '');
  assert.equal(got.version, n.version);
  const f = analyze([got], e.now() + 91 * day)[0];
  assert.ok(f.old && !f.blocked);
  assert.equal(listMemory(e, host).items.length, 1);
});
test('suggestions use accepted visible text only, skip sensitive results, ignore pending, dedupe locally', () => {
  const row = {
    id: 'T1',
    state: 'accepted',
    contract: { persona: { card: { name: '作者' } }, brief: '不应提取' },
    run: { result: { text: '决定：明年继续沿用品牌名。' } },
  };
  const plan = { goal: '写首页文案，只输出一句', rows: [row] };
  const roles = [{ id: 'writer', name: '作者' }];
  const values = extractAccepted(plan, [], roles);
  assert.deepEqual(
    values.map((x) => x.kind),
    ['role', 'decision', 'preference'],
  );
  assert.ok(!JSON.stringify(values).includes('不应提取'));
  assert.deepEqual(extractAccepted(plan, values, roles), []);
  row.state = 'completed';
  assert.deepEqual(extractAccepted(plan, [], roles), []);
  row.state = 'accepted';
  row.run.result.text = '决定：邮箱 sample@example.org';
  assert.ok(!extractAccepted(plan, [], roles).some((x) => x.kind === 'decision'));
});
