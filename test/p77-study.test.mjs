import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { sandbox } from './review-helpers.mjs';
import { schedule, material } from '../panel/lessons.mjs';
import { summarizeStudy, mergeStudies } from '../panel/study.mjs';

import { sample } from './study-helpers.mjs';
test('P7.7 相同题型两份不同材料，先后顺序交替并支持独立交换', () => {
  const titles = new Set();
  for (const host of ['codex', 'dsh']) {
    const a = sample(host),
      b = sample(host, 'all', 'script', 1, 'panel');
    const rounds = schedule(a).slice(1);
    assert.deepEqual(
      rounds.map((r) => r.method),
      ['manual', 'panel', 'panel', 'manual', 'manual', 'panel'],
    );
    for (const [i, r] of rounds.entries()) {
      const m = material(host, r),
        other = material(host, schedule(b)[i + 1]);
      assert.notEqual(m.title, other.title);
      assert.deepEqual(
        m.steps.map((s) => s.task),
        other.steps.map((s) => s.task),
      );
      assert.notEqual(m.steps[0].reply, other.steps[0].reply);
      titles.add(m.title);
    }
    const v = summarizeStudy(b);
    assert.equal(v.warmup.topic, 'warm');
    assert.equal(v.completed, 6);
    assert.equal(v.configuration.probeMs, 400);
    assert.equal(v.configuration.settingsMs, 100);
    assert.equal(v.configuration.errors.probe, 1);
    assert.ok(v.comparisons.every((c) => c.paired && !c.identicalInput));
    assert.equal(v.rounds[5].counts.approvals, 0);
    assert.equal(v.rounds[4].counts.approvals, 2);
    assert.equal(v.rounds[4].counts.submissions, 4);
  }
  assert.equal(titles.size, 12);
});
test('P7.7 两个宿主的正式题没有相同回包，缺件稿与补交稿均独立', () => {
  const replies = new Set();
  for (const host of ['codex', 'dsh']) {
    for (const r of schedule(sample(host)).slice(1)) {
      for (const s of material(host, r).steps) {
        for (const text of [s.reply, s.incomplete].filter(Boolean)) {
          assert.ok(!replies.has(text), text);
          replies.add(text);
        }
      }
    }
  }
  assert.equal(replies.size, 28);
});
test('P7.7 工时扣除本机等待与明确离席，分段加总可复算', () => {
  const x = sample();
  const r = x.rounds[2];
  const [, a, b] = r.events;
  const plain = summarizeStudy(x).rounds[1];
  b[2] = 12;
  r.events.splice(2, 0, [a[0] + 10, 'pause', 0], [a[0] + 60, 'resume', 0]);
  const y = summarizeStudy(x),
    changed = y.rounds[1];
  assert.equal(changed.activeMs, plain.activeMs - 62);
  assert.equal(changed.interfaceMs, 12);
  assert.equal(changed.awayMs, 50);
  assert.equal(
    Object.values(changed.phaseMs).reduce((n, x) => n + x, 0),
    changed.activeMs,
  );
  assert.equal(y.comparisons[0].panelMinusManualMs, changed.activeMs - y.rounds[0].activeMs);
});
test('P7.7 中断、见题未知、重复材料与提前结束保留记录并隔离用时差', () => {
  const x = sample();
  const r = x.rounds[1];
  r.events.splice(1, 0, [r.events[0][0] + 1, 'idle', 0], [r.events[0][0] + 13, 'resume', 0]);
  x.rounds[3].exposure = 'unknown';
  x.rounds[5].exposure = 'repeat';
  const s = summarizeStudy(x);
  assert.equal(s.rounds[0].activeMs, null);
  assert.deepEqual(s.rounds[0].issues, ['interrupted']);
  assert.ok(s.comparisons.every((c) => c.panelMinusManualMs === null));
  const first = x.rounds[1];
  x.rounds.length = 2;
  first.events.length = 2;
  first.events.at(-1)[1] = 'stop';
  const partial = summarizeStudy(x);
  assert.equal(partial.completed, 0);
  assert.equal(partial.unfinished, 6);
  assert.equal(partial.comparisons[0].paired, false);
});
test('P7.7 可以逐项批准，允许上一份回包仍待验收时核对下游', () => {
  const s = sample('dsh', 'engineering', 'script', 0, 'panel');
  let n = s.rounds[1].events[0][0];
  s.rounds[1].events = [
    'open',
    'ready',
    'review1',
    'approve1',
    'lost',
    'review2',
    'approve2',
    'reconcile',
    'inspect',
    'accept',
    'send',
    'inspect',
    'accept',
    'finish',
  ].map((code) => [(n += 10), code, 0]);
  assert.equal(summarizeStudy(s).rounds[0].counts.approvals, 2);
});
test('P7.7 推荐核验独立报告首次调整、恢复、误确认和正确对照', () => {
  const s = summarizeStudy(sample('codex', 'audit', 'script', 0, 'panel'));
  assert.equal(s.comparisons.length, 0);
  assert.equal(s.rounds.filter((r) => r.firstPass).length, 1);
  assert.ok(
    s.rounds
      .filter((r) => r.fault !== 'clean')
      .every((r) => r.recognizedMs === 500 && r.restoreMs === 500 && r.errors.blind === 1),
  );
  assert.equal(s.rounds[1].falseAlarm, false);
  assert.equal(s.rounds[1].counts.submissions, 0);
});
const remove = (r, c) => (r.events = r.events.filter((e) => e[1] !== c));
for (const [label, change] of Object.entries({
  额外个人字段: (x) => (x.identity = 'private'),
  额外正文: (x) => (x.rounds[0].text = 'content'),
  未知操作: (x) => (x.rounds[1].events[2][1] = 'untrusted'),
  异常时长: (x) => (x.rounds[1].events[1][2] = 105),
  回拨: (x) => (x.rounds[1].events[2][0] = 0),
  跨轮重叠: (x) => (x.rounds[1].events[0][0] = 5),
  题目变体错配: (x) => (x.variant = 1),
  宿主错配: (x) => (x.host = 'dsh'),
  改变顺序: (x) => (x.first = 'panel'),
  缺少熟悉题: (x) => x.rounds.shift(),
  缺少分工: (x) => remove(x.rounds[1], 'ready'),
  缺少核对: (x) => remove(x.rounds[2], 'review1'),
  缺少确认: (x) => remove(x.rounds[2], 'approve1'),
  未确认后继: (x) => {
    for (const e of x.rounds[3].events) e[1] = e[1].replace('3', '1');
  },
  缺少原稿: (x) => remove(x.rounds[2], 'inspect'),
  未决跳过对账: (x) => remove(x.rounds[3], 'reconcile'),
  缺少退回: (x) => remove(x.rounds[5], 'return'),
  未保存交接授权: (x) => remove(x.rounds[6], 'save'),
  重试未重新确认: (x) => remove(x.rounds[6], 'approve6'),
  重复提交: (x) => x.rounds[1].events.splice(3, 0, x.rounds[1].events[2]),
  手选伪造审批: (x) => (x.rounds[1].events[2][1] = 'approve1'),
  未完成仍结算: (x) => remove(x.rounds[2], 'accept'),
  结束后操作: (x) => x.rounds[1].events.push(x.rounds[1].events.at(-1)),
  仅有暂停: (x) => (x.rounds[1].events[2][1] = 'pause'),
})) {
  test('P7.7 拒绝异常事件 · ' + label, () => {
    const x = sample();
    change(x);
    assert.throws(() => summarizeStudy(x));
  });
}
test('P7.7 跨表按宿主、来源、题型、顺序、见题情况分开，拒绝同一文件重复统计', (t) => {
  const a = sample(),
    b = sample('dsh'),
    c = sample('codex', 'all', 'human', 1);
  const rows = mergeStudies([a, b, c]);
  assert.equal(rows.groups.length, 18);
  assert.throws(() => mergeStudies([a, a]));
  assert.ok(mergeStudies([a, a], true).groups.every((r) => r.samples === 2));
  const box = sandbox();
  t.after(box.remove);
  const args = [a, b].map((x, i) => {
    const name = join(box.root, i + '.json');
    writeFileSync(name, JSON.stringify(x));
    return name;
  });
  const cmd = (...flags) =>
    execFileSync(process.execPath, ['bin/agent-rolecast.mjs', 'compare', '--merge', ...flags, ...args], {
      encoding: 'utf8',
      windowsHide: true,
      stdio: 'pipe',
    });
  assert.deepEqual(JSON.parse(cmd()), mergeStudies([a, b]));
  assert.throws(() => cmd('--offsets', '0,0'));
  assert.throws(() => cmd('examples/trials-v2.json'));
});
