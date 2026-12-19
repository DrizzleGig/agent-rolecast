import test from 'node:test';
import assert from 'node:assert/strict';
import { sheet } from './p711-sheet.mjs';
import { summarizeStudy, mergeStudies, studyFormatV6 } from '../panel/study.mjs';
import { schedule, material, materialLabel } from '../panel/lessons.mjs';
import { matchesWrite } from '../panel/inspection.mjs';
import { summaryText } from '../panel/report.mjs';

const trial = (host, course = 'retry', bank = 8) => sheet(host, course, 'panel', bank, studyFormatV6);
function before(events, key, ...codes) {
  const i = events.findIndex((e) => e[1] === key);
  assert.ok(i > 0);
  events.splice(i, 0, ...codes.map((c, j) => [events[i - 1][0] + (j + 1) * 10, c, 0]));
}
for (const host of ['codex', 'dsh']) {
  test(host + ' 缺件退回选其他，分开判定理由、按钮和首判，冻结 v5 读数', () => {
    const data = trial(host),
      e = data.rounds[2].events;
    before(e, 'return', 'wrongReason');
    const r = summarizeStudy(data),
      path = r.scenarios[0].paths.find((x) => x.method === 'panel');
    assert.equal(path.wrongReason, 1);
    assert.equal(path.blockedAccept + path.blockedReturn, 0);
    assert.equal(path.disabled, 1);
    assert.deepEqual(path.firstAcceptError, { eligible: 0, errors: 0, rate: null });
    assert.equal(path.ordinaryFalseAccept, null);
    assert.equal(r.rounds[0].trace.receipts.find((x) => x.missing).firstDecision, 'return');
    assert.match(summaryText(r), /退回理由不符 1/);
    assert.equal(
      mergeStudies([data, trial(host, 'relay')]).groups.reduce((n, g) => n + g.decisions.wrongReason, 0),
      1,
    );
    e.find((x) => x[1] === 'wrongReason')[1] = 'wrongReturn';
    assert.throws(() => summarizeStudy(data));
    const old = sheet(host, 'retry', 'panel', 8);
    before(old.rounds[2].events, 'return', 'wrongReturn');
    const previous = summarizeStudy(old);
    assert.equal(previous.scenarios[0].paths.find((x) => x.method === 'panel').blockedAccept, 1);
    assert.deepEqual(previous.legacyCorrection, { blockedAccept: 0, blockedReturn: 0, wrongReason: 1 });
  });
  test(host + ' 自由首判按初稿去重，实测按钮异常保留轨迹且剔除计时', () => {
    const data = trial(host),
      e = data.rounds[2].events;
    before(e, 'accept', 'listMaterials', 'previewGap', 'cancelMaterials', 'wrongReturn', 'wrongReturn');
    const p = summarizeStudy(data).scenarios[0].paths.find((x) => x.method === 'panel');
    assert.equal(p.blockedReturn, 2);
    assert.equal(p.firstReturnError.errors, 1);
    assert.equal(p.returnedComplete, 0);
    e.find((x) => x[1] === 'disabledAccept')[1] = 'enabledAccept';
    before(e, 'return', 'wrongAccept');
    const report = summarizeStudy(data);
    assert.equal(report.observation.unexpectedButton, 1);
    assert.equal(report.rounds[0].activeMs, null);
    assert.equal(report.observation.blockedAccept, 1);
    assert.equal(report.scenarios[0].paths.find((x) => x.method === 'panel').firstAcceptError.rate, null);
  });
  test(host + ' 丢包只认同一处置，时间未知，不可把查回当第二次写入', () => {
    const data = trial(host),
      e = data.rounds[2].events;
    before(e, 'return', 'returnIO', 'foundWrite');
    e.find((x) => x[1] === 'return')[2] = 0;
    const row = summarizeStudy(data).rounds[0];
    assert.equal(row.activeMs, null);
    assert.equal(row.counts.returns, 1);
    assert.deepEqual(row.writes, { unknown: 1, found: 1 });
    e.find((x) => x[1] === 'returnIO')[1] = 'acceptIO';
    assert.throws(() => summarizeStudy(data));
  });
  test(host + ' v6 题库两种排列与两种先行顺序不改变代号对应的材料、缺口和初始状态', () => {
    const seen = new Map();
    for (const bank of [8, 9])
      for (const course of ['mixed', 'retry', 'relay'])
        for (const first of ['manual', 'panel'])
          for (const variant of [0, 1]) {
            const list = schedule({
              course,
              first,
              variant,
              bank,
              format: studyFormatV6,
              rotation: 0,
              baseline: 'blank',
            }).filter((d) => d.topic === course);
            assert.equal(new Set(list.map((d) => materialLabel(host, d))).size, list.length);
            for (const d of list) {
              const key = materialLabel(host, d);
              const sample = { condition: d.condition, ...material(host, d) };
              if (seen.has(key)) assert.deepEqual(sample, seen.get(key), key);
              seen.set(key, sample);
            }
          }
    assert.equal(seen.size, 28);
  });
  test(host + ' 流程对照与真人首次练习分列', () => {
    const data = trial(host, 'notice', 6);
    const r = summarizeStudy(data);
    assert.equal(r.processComparisons[0].paired, true);
    assert.equal(r.totals, null);
    data.source = 'human';
    assert.equal(summarizeStudy(data).comparisons[0].paired, true);
    data.rounds[2].familiarity = 'repeat';
    assert.equal(summarizeStudy(data).totals, null);
  });
}
test('只读查回须匹配原稿、任务和修订，另一个窗口的结果不能替代', () => {
  const intent = {
    id: 'p',
    rev: 1,
    kind: 'return',
    run: 'r',
    task: 'B',
    stamp: 's',
    resultHash: 'h',
    feedback: { reason: 'materials', severe: false },
  };
  const run = {
    id: 'r',
    state: 'failed',
    feedback: { reason: 'materials', severe: false },
    resultHash: 'h',
  };
  const latest = { id: 'p', revision: 1, rows: [{ id: 'B', stamp: 's', run }] };
  assert.ok(matchesWrite(intent, latest));
  for (const patch of [
    { id: 'q' },
    { rev: 2 },
    { run: 'r2' },
    { resultHash: 'y' },
    { task: 'A' },
    { stamp: 't' },
    { feedback: { ...intent.feedback, reason: 'other' } },
    { feedback: { ...intent.feedback, finding: '其他窗口的退回说明' } },
    { feedback: { ...intent.feedback, severe: true } },
    { feedback: { ...intent.feedback, proof: { binding: 'old' } } },
  ])
    assert.equal(matchesWrite({ ...intent, ...patch }, latest), false);
  const doc = { ...latest, revision: 2, source: { title: 'new' }, tick: 7 };
  const save = { id: 'p', rev: 1, kind: 'save', proposal: { doc, tick: 6 } };
  assert.ok(matchesWrite(save, doc));
  for (const patch of [{ tick: 8 }, { source: {} }, { rows: [] }, { bindingStatus: { changed: true } }])
    assert.equal(matchesWrite(save, { ...doc, ...patch }), false);
});
