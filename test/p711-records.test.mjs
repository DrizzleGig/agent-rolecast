import test from 'node:test';
import assert from 'node:assert/strict';
import { checkDelivery, delivery, deliveryBrief } from '../dist/planner/index.js';
import { requireDelivery } from '../review/delivery.mjs';
import { Engine } from '../review/engine.mjs';
import { practiceStore } from '../review/ledger.mjs';
import { digest } from '../review/contract.mjs';
import { session, authorize, save } from './review-helpers.mjs';
import { transition } from '../review/transition.mjs';
const rule = (ids, mode = 'provide', extra = {}) => ({
  format: 'text',
  evidenceRecords: ids.map((id) => ({ id, mode })),
  ...extra,
});
const line = (id) => id + '｜已提供｜重放检查共 3 项，失败 0 项';
const gap = (id) => id + '｜无记录｜未执行降级回放，需另测';
test('逐条约定限定位置与编号，拒绝无法表达或冲突的设置', () => {
  for (const spec of [
    rule([]),
    rule(['a', 'a']),
    rule(['a'], 'ignore'),
    rule(['a.1']),
    rule(['1'], 'provide', { evidenceIds: { advisory: ['1'] } }),
    rule(['V4'], 'respond', { format: 'notice', sources: ['V4'] }),
    rule(['a'], 'provide', { format: 'vectors' }),
    { recordReview: true },
  ])
    assert.throws(() => delivery(spec));
  const base = rule(['001', 'V4']);
  for (const wrong of ['1', '0001', 'V3–V5', 'v4', 'V40', 'V4x', 'V4.1', '001'])
    assert.equal(checkDelivery(base, line('001') + '\n' + line(wrong)).ok, false);
  assert.match(deliveryBrief(base), /必须提供.*001.*V4/s);
  const file = rule(['V4'], 'provide', { target: 'draft.md', format: 'sections' });
  const draft = '【正文】\n' + line('V4') + '\n【依据】\n' + line('V4') + '\n【未验证】\n无';
  for (const artifacts of [
    [],
    [{ path: 'else.md', content: draft }],
    [{ path: 'draft.md', content: draft.replace('【依据】\n' + line('V4'), '【依据】\nV4') }],
  ])
    assert.throws(() => requireDelivery({ checks: [file] }, { text: draft }, artifacts), {
      code: 'DELIVERY',
    });
  assert.equal(
    requireDelivery({ checks: [file] }, {}, [{ path: 'draft.md', content: draft }]).items[0].records[0]
      .matches[0].line,
    4,
  );
});
test('审阅的缺口可回应来源，不能冒充记录。保留冲突两行、围栏与分段边界', () => {
  const spec = rule(['V4'], 'respond', { format: 'evidence' });
  const text = '已验证\n已有导出日志\n不能证明\n' + gap('V4') + '\n最小补证步骤\n执行回放';
  const r = checkDelivery(spec, text);
  assert.equal(r.ok, true);
  assert.equal(r.records[0].state, 'gap');
  assert.equal(r.records[0].matches[0].line, 4);
  assert.equal(
    checkDelivery({ ...spec, evidenceRecords: [{ id: 'V4', mode: 'provide' }] }, text).ok,
    false,
  );
  for (const x of [
    text.replace(gap('V4'), line('V4')),
    text.replace(gap('V4'), '~~~\n' + gap('V4') + '\n~~~'),
    text.replace(gap('V4'), '无') + '\n' + gap('V4'),
  ])
    assert.equal(checkDelivery(spec, x).ok, false);
  const conflict = text.replace('已有导出日志', line('V4'));
  const result = checkDelivery(spec, conflict);
  assert.equal(result.ok, false);
  assert.equal(result.records[0].state, 'conflict');
  assert.deepEqual(
    result.records[0].matches.map((x) => x.line),
    [2, 4],
  );
  // An invalid first line cannot hide one of two contradictory assertions.
  const reversed = checkDelivery(rule(['V4'], 'respond'), 'V4｜无记录｜\n' + line('V4'));
  assert.equal(reversed.ok, false);
  assert.deepEqual(
    reversed.records[0].matches.map((x) => x.state),
    ['gap', 'provided'],
  );
  assert.equal(checkDelivery(rule(['V4'], 'advisory'), conflict).ok, true);
  assert.equal(checkDelivery(rule(['V4'], 'advisory'), '未附 V4').ok, true);
});
for (const host of ['codex', 'dsh']) {
  const ids = host === 'codex' ? ['721', '722', '723'] : ['751', '752', '753'],
    key = ids.at(-1);
  const good = ids.map(line).join('\n'),
    partial = ids.slice(0, 2).map(line).join('\n') + '\n';
  const bad = partial + '未附 ' + key;
  test(host + ' 只提编号的历史稿继续按格式 7 判断，逐条验收防误放', () => {
    const old = { evidenceIds: { required: ids } };
    assert.equal(checkDelivery(old, bad).ok, true);
    assert.equal(checkDelivery(old, partial + '缺少 ' + key).warnings.length, 1);
    for (const tail of [
      '',
      key,
      '未附 ' + key,
      '缺少 ' + key,
      '已补齐 ' + key,
      ids.join('、'),
      gap(key),
      line(ids[0]),
      ...[
        '',
        '已补齐',
        '已补齐 3 项',
        '请提供 3 项',
        '已全部核验',
        'report.json',
        '提交重放记录',
        '回放检查=通过，回放检查=失败',
        '回放检查=通过；未附记录',
        '未附 ' + key,
        '编号 ' + ids.join('、'),
      ].map((x) => key + '｜已提供｜' + x),
    ])
      assert.equal(checkDelivery(rule(ids), partial + tail).ok, false, tail);
    assert.equal(checkDelivery(rule(ids), good).ok, true);
  });
  test(host + ' 退回后签发单独计费许可，跨窗口、重放、过期和旧摘要不能多派遣', (t) => {
    let now = Date.now();
    const queue = [bad, good, '汇总'];
    const e = new Engine({
      now: () => now,
      [practiceStore]: (_, r) => {
        r.result.text = queue.shift();
      },
    });
    t.after(() => e.close());
    const id = e.create({
      host,
      draft: {
        goal: '按条核验',
        tasks: [
          { id: 'B', title: '核实', delivery: rule(ids, 'provide', { recordReview: true }) },
          { id: 'C', title: '汇总', dependsOn: ['B'], receiveFrom: ['B'] },
        ],
      },
    });
    const v = () => e.view(id);
    assert.equal(v().rows[0].contract.format, 8);
    assert.equal(transition(e, 'v0.7.10').counts.unsupported, 1);
    assert.equal(transition(e, 'v0.7.11').counts.unsupported, 0);
    const [b, c] = authorize(e, id, ['B', 'C']),
      r = e.start(id, 1, b);
    for (const f of [undefined, { reason: 'pass', severe: false }])
      assert.throws(() => e.accept(id, 1, r.id, r.resultHash, f, 'fake'), { code: 'DELIVERY' });
    assert.deepEqual(v().rows[1].waiting, ['B']);
    e.accept(id, 1, r.id, r.resultHash, { reason: 'materials', severe: false });
    const review = () => e.review(session, id, 1, ['B']),
      sign = (x, ack = true) => e.confirm(session, x.key, x.seal, ack);
    const expired = review();
    now += 300001;
    assert.throws(() => sign(expired), { code: 'EXPIRED' });
    const a = review(),
      other = review();
    assert.throws(() => sign(a, false), { code: 'RETRY_CONSENT' });
    assert.equal(v().approvals.length, 1);
    assert.equal(v().runs.length, 1);
    const receipt = sign(a);
    assert.deepEqual(sign(a), receipt);
    assert.throws(() => sign(other), { code: 'STATE_STALE' });
    assert.equal(v().approvals.length, 2);
    assert.equal(v().runs.length, 1);
    const permit = receipt.permits[0].id,
      second = e.start(id, 1, permit);
    assert.equal(e.start(id, 1, permit).id, second.id);
    assert.equal(v().runs.length, 2);
    assert.throws(() => e.accept(id, 1, second.id, r.resultHash));
    const token = digest([id, 1, 'B', v().rows[0].stamp, second.id, good, []]);
    for (const invalid of [undefined, digest([id, 1, 'B', r.stamp, r.id, bad, []])])
      assert.throws(() => e.accept(id, 1, second.id, second.resultHash, undefined, invalid), {
        code: 'RECORD_REVIEW',
      });
    e.accept(id, 1, second.id, second.resultHash, undefined, token);
    assert.throws(() => e.start(id, 1, c));
    const final = e.start(id, 1, authorize(e, id, ['C'])[0]);
    assert.deepEqual(
      final.inputs.map((x) => [x.from, x.run, x.hash]),
      [['B', second.id, second.resultHash]],
    );
  });
  test(host + ' 本人提交绑定当前任务、修订和原文，伪造检查不能绕过', (t) => {
    const e = new Engine({ [practiceStore]: () => {} });
    t.after(() => e.close());
    const id = e.create({
      host,
      draft: {
        goal: '核实',
        tasks: [
          {
            id: 'M',
            title: '材料',
            method: 'manual',
            delivery: rule(ids, 'provide', { recordReview: true }),
          },
        ],
      },
    });
    const stamp = e.view(id).rows[0].stamp;
    const pass = (text, ack) =>
      e.acceptManual(id, 1, 'M', stamp, { type: 'accepted-facts', text }, true, ack);
    const token = digest([id, 1, 'M', stamp, null, good, []]);
    assert.throws(() => pass(bad, token), { code: 'DELIVERY' });
    assert.throws(() => pass(good + '。', token), { code: 'RECORD_REVIEW' });
    assert.equal(pass(good, token).check.ok, true);
  });
  test(host + ' 改逐条要求使旧许可及下游失效', (t) => {
    const e = new Engine({ [practiceStore]: () => {} });
    t.after(() => e.close());
    const id = e.create({
      host,
      draft: {
        goal: '核实',
        tasks: [
          { id: 'B', title: '核对', delivery: rule(ids) },
          { id: 'C', title: '汇总', dependsOn: ['B'] },
        ],
      },
    });
    const permits = authorize(e, id, ['B', 'C']);
    save(e, id, (s) => {
      s.draft.tasks[0].delivery.evidenceRecords[0].mode = 'respond';
    });
    for (const p of permits) assert.throws(() => e.start(id, 2, p));
    assert.equal(e.view(id).runs.length, 0);
  });
}
import { resumeSelection } from '../panel/inspection.mjs';
test('交接只恢复明确勾选，预算、等待、绑定及其他窗口修改保留原因，不自动缩小核对范围', () => {
  const rows = ['B', 'C'].map((id) => ({ id, stamp: id, waiting: [] }));
  const intent = { id: 'p', rev: 1, tick: 4, ids: ['B', 'C'] },
    doc = { id: 'p', revision: 2, rows },
    proposal = { tick: 4, doc };
  const run = (mod = {}) =>
    resumeSelection(intent, { ...doc, tick: 5, ...mod }, proposal, (r) => !r.approved);
  assert.deepEqual(run(), { kept: ['B', 'C'], reasons: [] });
  assert.deepEqual(run({ rows: [{ ...rows[0], approved: true }, rows[1]] }).kept, ['C']);
  for (const patch of [
    { tick: 6 },
    { revision: 4 },
    { id: 'other' },
    { bindingStatus: { changed: true } },
    ...[{ approved: true }, { stamp: 'different' }, { waiting: ['A'] }, { budgetPauses: ['上限'] }].map(
      (x) => ({ rows: [rows[0], { ...rows[1], ...x }] }),
    ),
  ])
    assert.ok(run(patch).reasons.length);
});
for (const host of ['codex', 'dsh'])
  test(host + ' 暂停预算下补交不能新增许可，原页不可重试', (t) => {
    const e = new Engine({ [practiceStore]: () => {} });
    t.after(() => e.close());
    const id = e.create({ host, draft: { goal: '预算', tasks: [{ id: 'X', title: '核对' }] } });
    const r = e.start(id, 1, authorize(e, id, ['X'])[0]);
    e.accept(id, 1, r.id, r.resultHash, { reason: 'materials', severe: false });
    const old = e.review(session, id, 1, ['X']);
    save(e, id, (s) => (s.budget = { action: 'pause', tokenLine: 5 }));
    assert.throws(() => e.confirm(session, old.key, old.seal, true));
    const ticket = e.review(session, id, 2, ['X']);
    assert.throws(() => e.confirm(session, ticket.key, ticket.seal, true), { code: 'BUDGET' });
    const view = e.view(id);
    assert.equal(view.approvals.length, 1);
    assert.equal(view.runs.length, 1);
  });
