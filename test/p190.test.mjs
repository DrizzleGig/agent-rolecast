import test from 'node:test';
import assert from 'node:assert/strict';
import { focusTask, workbench, pathbar, warning } from '../panel/workbench.mjs';
const options = {
  ready: (r) =>
    r.state === 'approved' && !r.dispatchPause && !r.waiting.length && !r.budgetPauses?.length,
  selectable: (r) =>
    ['pending', 'invalidated', 'failed'].includes(r.state) && !r.scopeIssue && !r.contract.blocked.length,
  live: true,
};
const row = (id, state, props = {}) => ({
  id,
  state,
  waiting: [],
  contract: { blocked: [], persona: { card: { name: '文案作者' } } },
  ...props,
});
const plan = (...rows) => ({
  rows,
  host: { host: 'codex' },
  launch: { ids: ['T1', 'T2'] },
  goal: '写一句话',
  revision: 1,
});
const get = (p, patch = {}) => focusTask(p, { ...options, ...patch });
test('导引只投影当前状态，许可、运行、验收和提取分离', () => {
  const r = row('T1', 'pending'),
    p = plan(r);
  assert.equal(get(p).action, 'reviewTask');
  r.state = 'approved';
  assert.notEqual(get(p).action, 'start');
  r.permit = { id: 'permit1' };
  const before = structuredClone(p);
  assert.equal(get(p).action, 'start');
  assert.deepEqual(p, before);
  r.state = 'running';
  assert.equal(get(p).action, 'refresh');
  r.state = 'completed';
  assert.equal(get(p).action, 'accept');
  r.state = 'accepted';
  assert.equal(get(p).action, 'memoryCandidates');
  assert.equal(get(p, { decision: 'skipped' }).action, 'planner');
  assert.equal(get(p, { decision: 'saved' }).action, 'planner');
  assert.equal(get(p, { readOnly: true }).action, 'refresh');
});
test('预算暂停、等待、并发已满与账号变化均不能引导启动', () => {
  const r = row('T1', 'approved', { permit: { id: 'permit1' } }),
    p = plan(r);
  for (const patch of [{ budgetPauses: ['limit'] }, { dispatchPause: 'busy' }, { waiting: ['T0'] }]) {
    assert.notEqual(get(plan({ ...r, ...patch })).action, 'start');
  }
  assert.notEqual(get({ ...p, automation: {} }).action, 'start');
  assert.notEqual(get({ ...p, launch: { ids: [] } }).action, 'start');
  assert.notEqual(get(p, { readOnly: true }).action, 'start');
  assert.equal(get(plan(row('T1', 'pending', { budgetPauses: ['tokens'] }))).action, 'locateTask');
});
test('优先核对未知状态与待验收原件，允许独立并行项，不替换许可', () => {
  const a = row('T1', 'running'),
    b = row('T2', 'approved', { permit: { id: 'B' } }),
    c = row('T3', 'pending', { waiting: ['T1'] });
  const p = plan(a, b, c);
  assert.equal(get(p).row.id, 'T2');
  a.state = 'completed';
  assert.equal(get(p).action, 'accept');
  b.state = 'unknown';
  assert.equal(get(p).action, 'locateTask');
  assert.equal(get(p).row.id, 'T2');
  b.state = 'accepted';
  assert.equal(get(p).action, 'accept');
  a.state = 'accepted';
  assert.notEqual(get(p).action, 'reviewTask');
  c.waiting = [];
  assert.equal(get(p).action, 'reviewTask');
  c.state = 'failed';
  c.attempts = 1;
  assert.match(get(p).description, /重复计费/);
  c.contract.manual = true;
  assert.equal(get(p).action, 'manual');
});
test('页面摘要不拼入原稿或记忆正文，敏感警告不回显输入', () => {
  const r = row('T1', 'completed', { run: { result: { text: 'secret-result' } } });
  r.contract.brief = 'private-context';
  const p = plan(r);
  p.goal = '<test>';
  const html = workbench(p, options, {
    btn: (x) => x,
    statuses: { completed: '待验收' },
    h: (s) => String(s).replaceAll('<', '&lt;'),
  });
  assert.doesNotMatch(html, /private-context|secret-result|<test>/);
  assert.match(html, /wb-accept/);
  assert.equal(pathbar(4).match(/aria-current/g).length, 1);
  const note = {};
  warning({ value: 'demo@example.org' }, note);
  assert.equal(note.hidden, false);
  assert.doesNotMatch(note.textContent, /example/);
  warning({ value: '写一份报告' }, note);
  assert.equal(note.hidden, true);
});
