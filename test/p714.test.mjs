import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Engine, proofBinding } from '../review/engine.mjs';
import { CodexEngine } from '../codex/engine.mjs';
import { codexCompatibility } from '../codex/versions.mjs';
import { extensionHints } from '../review/extensions.mjs';
import { inbox } from '../review/inbox.mjs';
import { requireDelivery } from '../review/delivery.mjs';
import { assignments, roleDraft, plan, templates, delivery } from '../dist/planner/index.js';
import { transition } from '../review/transition.mjs';
import { session, sandbox, authorize, save } from './review-helpers.mjs';
import { practiceStore } from '../review/ledger.mjs';

test('Codex 三个精确版本可用，无法识别的版本、相似前缀不能通过', () => {
  for (const [value, ok] of [
    ['codex-cli 0.180.0-alpha.5', true],
    ['codex/0.179.0-alpha.5.1 (test)', true],
    ['codex/0.180.0-alpha.5.1', true],
    ['codex/0.180.0-alpha.5.10', false],
    ['codex-cli 0.180.0-alpha.51', false],
    ['unrecognized', false],
    [null, false],
  ])
    assert.equal(codexCompatibility(value).supported, ok);
});
test('显式查询只返回与身份匹配的 Skill 和缓存名称', (t) => {
  const tmp = sandbox();
  t.after(tmp.remove);
  const codex = join(tmp.home, '.codex');
  for (const name of ['dev-check', 'other']) {
    const dir = join(codex, 'skills', name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'SKILL.md'), 'private');
  }
  mkdirSync(join(codex, 'plugins', 'cache', 'sample', 'documents', '1'), { recursive: true });
  assert.deepEqual(extensionHints(tmp.home, codex), { 'dev-check': 'Skill', documents: '插件缓存' });
});
for (const host of ['codex', 'dsh']) {
  test(host + ' 六种分工明确锁定，保留旧人设，手工指定优先，冲突不回退', () => {
    for (const item of assignments) {
      const draft = roleDraft({ role: item.id, title: '写一份文案' });
      const row = plan(draft, host).rows[0];
      assert.equal(row.role.card.name, item.card.name);
      assert.deepEqual(row.errors, []);
      if (item.id === 'release') {
        assert.equal(row.method, 'script');
        assert.equal(row.route, null);
        continue;
      }
      const expected = item.card.policy.routes[host];
      assert.equal(row.route.model, expected.model);
      assert.equal(row.route.effort, expected.effort);
      draft.tasks[0].policy = {
        routes: { [host]: { effort: expected.effort === 'high' ? 'low' : 'high' } },
      };
      assert.ok(plan(draft, host).rows[0].errors.length);
    }
    assert.equal(templates.editor.policy.routes, undefined);
    assert.equal(roleDraft({ title: '写宣传文案' }).tasks[0].role, 'draft/writer@1');
    assert.equal(roleDraft({ title: '完善 README' }).tasks[0].role, 'draft/editor@1');
    assert.throws(() => roleDraft({ title: '帮帮忙' }), /指定/);
    assert.throws(() => roleDraft({ title: '公告', role: 'writer', model: 'other' }));
    const draft = roleDraft({ title: '审阅证据' });
    draft.tasks[0].writes = ['output.md'];
    assert.ok(plan(draft, host).rows[0].errors.length);
    assert.equal(plan(roleDraft({ title: '请发布公告' }), host).rows[0].method, 'manual');
  });
  test(host + ' 宿主收件箱把身份展开为可独立复核的草稿，不签发许可', (t) => {
    const temp = sandbox();
    t.after(temp.remove);
    const box = inbox({ ...temp, dsh: host === 'dsh' });
    const submission = { assignment: { title: '写产品文案' } };
    const x = box.prepare(submission);
    assert.deepEqual(box.read(x.id), roleDraft(submission.assignment));
    assert.equal(x.approved, false);
    assert.equal(x.rows[0].effort, host === 'codex' ? 'medium' : 'low');
    assert.throws(() => box.prepare({ ...submission, approved: true }));
  });
  test(host + ' 两项许可，一个并发名额，运行中的 A 挡住 B，B 的许可仍可用', (t) => {
    const e = new Engine({ [practiceStore]: () => {} });
    t.after(() => e.close());
    const id = e.create({
      host,
      draft: { goal: '并发', maxParallel: 1, tasks: ['A', 'B'].map((id) => ({ id, title: '整理文档' })) },
    });
    const ticket = e.review(session, id, 1, ['A', 'B']);
    assert.deepEqual(ticket.body.launch.ids, ['A']);
    assert.equal(ticket.body.launch.deferred[0].id, 'B');
    const [a, b] = e.confirm(session, ticket.key, ticket.seal, false).permits;
    assert.deepEqual(e.view(id).launch.ids, ['A']);
    const r = e.start(id, 1, a.id, 'interruptible');
    const v = e.view(id);
    assert.deepEqual(v.launch.ids, []);
    assert.match(v.rows[1].dispatchPause, /并发/);
    assert.throws(() => e.start(id, 1, b.id), { code: 'CAPACITY' });
    assert.equal(e.view(id).rows[1].permit.id, b.id);
    e.revoke(id, 1, a.id);
    assert.deepEqual(e.view(id).launch.ids, []);
    e.reconcile(id, 1, r.id);
    assert.deepEqual(e.view(id).launch.ids, ['B']);
    assert.equal(e.start(id, 1, b.id).state, 'completed');
  });
  test(host + ' 其他方案占用文件，核对预览与实际领取一致', (t) => {
    const e = new Engine({ [practiceStore]: () => {} });
    t.after(() => e.close());
    const make = (paths) =>
      e.create({ host, draft: { goal: '跨方案', tasks: [{ id: 'T1', title: '整理文档', ...paths }] } });
    const a = make({ writes: ['notes/README.md'] }),
      b = make({ reads: ['Notes/readme.md'] });
    e.start(a, 1, authorize(e, a)[0], 'interruptible');
    const q = e.review(session, b, 1, ['T1']);
    assert.match(q.body.launch.deferred[0].reason, /文件/);
    const [permit] = e.confirm(session, q.key, q.seal, false).permits;
    assert.throws(() => e.start(b, 1, permit.id), { code: 'OVERLAP' });
  });
  for (const total of [undefined, 3])
    test(host + ' 验收声明矛盾及数量不符保留待验收 ' + (total ?? '兼容模式'), (t) => {
      const e = new Engine({ [practiceStore]: () => {} });
      t.after(() => e.close());
      const id = e.create({
        host,
        draft: {
          goal: '检查',
          tasks: [
            {
              id: 'T1',
              title: '回归用例草稿',
              delivery: { requirePass: true, ...(total ? { testTotal: total } : {}) },
            },
          ],
        },
      });
      const r = e.start(id, 1, authorize(e, id)[0]);
      const v = e.view(id),
        row = v.rows[0];
      assert.equal(row.contract.format, total ? 11 : 10);
      assert.equal(transition(e, 'v0.7.13').counts.unsupported, total ? 1 : 0);
      const proof = {
        binding: proofBinding(row, 1, r),
        status: 'passed',
        inputs: 'unchanged',
        scope: '未执行线上压测，已完成约定离线回放',
        basis: '首次失败，修复后复测三项均通过',
        ...(total ? { executed: 3, failed: 0, skipped: 0 } : {}),
      };
      const accept = (patch) =>
        e.accept(id, 1, r.id, r.resultHash, {
          reason: 'pass',
          severe: false,
          proof: { ...proof, ...patch },
        });
      for (const patch of [
        { basis: '环境未就绪，未执行任何测试。' },
        { basis: '共执行 3 项，失败 1 项。' },
        { scope: '3 项中，1 项失败。' },
        ...(total ? [{ executed: undefined }, { executed: 2 }, { failed: 1 }, { skipped: 1 }] : []),
      ]) {
        assert.throws(() => accept(patch), { code: 'TEST_PROOF' });
        assert.equal(e.view(id).tick, v.tick);
      }
      const failure = {
        ...proof,
        status: 'failed',
        basis: '首轮失败 1 项',
        ...(total ? { failed: 1 } : {}),
      };
      assert.throws(() => e.recordTest(id, 1, r.id, r.resultHash, proof), { code: 'TEST_PROOF' });
      assert.equal(e.recordTest(id, 1, r.id, r.resultHash, failure), 1);
      assert.equal(e.recordTest(id, 1, r.id, r.resultHash, failure), 1);
      assert.equal(e.view(id).rows[0].state, 'completed');
      assert.equal(accept({}).state, 'accepted');
      assert.equal(e.view(id).rows[0].run.testHistory[0].basis, '首轮失败 1 项');
      assert.throws(() => e.recordTest(id, 1, r.id, r.resultHash, failure), { code: 'NOT_READY' });
      assert.equal(e.view(id).rows[0].run.testRecord.executed, total);
    });
}
test('不能单独声明项数或提供无效总数', () => {
  assert.throws(() => delivery({ testTotal: 2 }));
  for (const n of [0, -1, 1.5, '1']) assert.throws(() => delivery({ testTotal: n, requirePass: true }));
});
test('旧工作单只授权允许路径时保留原义，旧签名对象保持不变', () => {
  const contract = Object.freeze({ work: { targets: ['old.md'] }, checks: [{ format: 'text' }] });
  assert.ok(requireDelivery(contract, { text: '摘要' }, []).ok);
  assert.ok(requireDelivery(contract, { text: '摘要' }, [{ path: 'old.md', content: '原稿' }]).ok);
  assert.equal(contract.checks.length, 1);
});
class LocalReply extends CodexEngine {
  async runHost({ order, id, beforeSend }) {
    const state = { threadId: 'stub-' + id, turnId: 'turn-' + id };
    beforeSend(state, { input: [{ text: order.text }] });
    for (const path of this.submitted)
      order.onTool({ tool: 'stage_file', callId: path, arguments: { path, content: '文件草稿' } });
    return { state, terminal: 'completed', reply: '仅摘要' };
  }
}
for (const [count, optional] of [
  [0, false],
  [1, false],
  [2, false],
  [1, true],
  [0, true],
])
  test('受管任务必交 ' + (optional ? 1 : 2) + ' 份，实交 ' + count + ' 份，不以摘要代交', async (t) => {
    const temp = sandbox();
    const e = new LocalReply(temp, {
      provider: 'openai',
      version: '0.180.0-alpha.5',
      binding: 'offline',
      account: 'offline',
      models: [{ model: 'gpt-6.2-sol', efforts: ['low', 'medium', 'high'] }],
    });
    t.after(async () => {
      await e.shutdown();
      temp.remove();
    });
    const draft = roleDraft({ title: '撰写 README 安装说明' });
    const writes = ['README.md', 'notes.md'];
    draft.tasks[0].writes = writes;
    if (optional) draft.tasks[0].requiredFiles = ['README.md'];
    e.submitted = writes.slice(0, count);
    const id = e.create({ host: 'codex', draft });
    const q = e.review(session, id, 1, ['T1']);
    const [grant] = e.confirm(session, q.key, q.seal, false, true).permits;
    e.start(id, 1, grant.id);
    await e.idle();
    const v = e.view(id),
      r = v.rows[0].run;
    assert.equal(r.state, 'completed');
    const enough = count >= (optional ? 1 : 2);
    assert.equal(r.check.ok, enough);
    const accept = () => e.accept(id, 1, r.id, r.resultHash);
    if (!enough) assert.throws(accept, { code: 'DELIVERY' });
    else {
      assert.equal(accept().state, 'accepted');
      save(e, id, (s) => s.draft.tasks.push({ id: 'T2', title: '撰写公告' }));
      assert.equal(e.view(id).rows[0].state, 'accepted');
    }
  });
