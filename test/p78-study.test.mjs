import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { sandbox } from './review-helpers.mjs';
import { sample } from './study-helpers.mjs';
import { schedule, material, topicOrders, reuseChoice } from '../panel/lessons.mjs';
import { summarizeStudy, mergeStudies } from '../panel/study.mjs';
import { summaryText, parseSheet, verifySheets, largestIncrease } from '../panel/report.mjs';

const modern = (host = 'codex', baseline = 'reuse', rotation = 0, first = 'manual') =>
  sample(host, 'all', 'script', 0, first, { baseline, rotation });
const sum = (o) => Object.values(o).reduce((s, n) => s + n, 0);
const formal = (sheet, topic, method) =>
  sheet.rounds.find((r) => r.item.includes('/' + topic + '/' + method + '/'));
const read = (sheet, topic, method) =>
  summarizeStudy(sheet).rounds.find((r) => r.topic === topic && r.method === method);
function extend(sheet, r, code, ms, which = 0) {
  const start = r.events.filter((e) => e[1] === code)[which][0];
  for (const row of sheet.rounds) for (const event of row.events) if (event[0] >= start) event[0] += ms;
}

test('P7.8 双宿主、两种基线、六种题序与先行方式，热身、正式材料和毫秒单列', () => {
  for (const host of ['codex', 'dsh'])
    for (const first of ['manual', 'panel'])
      for (const baseline of ['blank', 'reuse'])
        for (const [i, order] of topicOrders.entries()) {
          const sheet = modern(host, baseline, i, first),
            r = summarizeStudy(sheet);
          assert.ok(r.warmup.done && r.manualWarmup.done);
          assert.equal(r.completed, 6);
          assert.equal(r.totals.pairs, 3);
          assert.deepEqual(r.totals.topics, order);
          assert.equal(r.comparisons[0].order[0], first);
          assert.notEqual(r.comparisons[1].order[0], first);
          for (const row of r.rounds) {
            assert.equal(row.activeMs, sum(row.intervals.ms));
            assert.equal(row.activeMs, sum(row.phaseMs));
            assert.equal(row.wallMs, row.recordedMs + row.unobservedMs + row.awayMs + row.interfaceMs);
            assert.notEqual(material(host, row).title, material(host, { ...row, set: undefined }).title);
            if (row.method === 'panel')
              assert.equal(sum(row.intervals.inspection), row.intervals.ms.decision);
            else assert.equal(row.intervals.inspection, null);
            if (row.topic === 'evidence') {
              assert.equal(row.errors.disposition, 0);
              assert.equal(row.counts.returns, 1);
              assert.ok(row.phaseMs.supplement > 0);
            }
          }
          assert.equal(sum(r.totals.intervalDeltaMs), r.totals.deltaMs);
          assert.equal(
            r.totals.manualMs,
            r.rounds.filter((x) => x.method === 'manual').reduce((s, t) => s + t.activeMs, 0),
          );
          assert.equal(r.totals.deltaPercent, (100 * r.totals.deltaMs) / r.totals.manualMs);
        }
});
test('P7.8 旧表与新表都能区分打开原稿前后各十秒，手选下一步不冒充纯交接', () => {
  for (const host of ['codex', 'dsh'])
    for (const data of [sample(host), modern(host)]) {
      const old = read(data, 'notice', 'panel');
      const change = (code) => {
        const x = structuredClone(data);
        extend(x, formal(x, 'notice', 'panel'), code, 10000);
        return read(x, 'notice', 'panel');
      };
      const a = change('inspect'),
        b = change('accept');
      assert.deepEqual(a.phaseMs, b.phaseMs);
      assert.equal(a.intervals.inspection.untilOpen - old.intervals.inspection.untilOpen, 10000);
      assert.equal(
        b.intervals.inspection.openToDecision - old.intervals.inspection.openToDecision,
        10000,
      );
      const row = read(data, 'engineering', 'manual');
      extend(data, formal(data, 'engineering', 'manual'), 'send', 10000);
      const next = read(data, 'engineering', 'manual');
      assert.equal(next.intervals.ms.nextSubmit - row.intervals.ms.nextSubmit, 10000);
      assert.equal(
        next.phaseMs[data.baseline ? 'assignment' : 'handoff'] -
          row.phaseMs[data.baseline ? 'assignment' : 'handoff'],
        10000,
      );
      if (!data.baseline) assert.equal(row.fieldErrors, undefined);
    }
});
test('P7.8 选择范围、纠正和正规补件独立，错序字段和旧格式偷加事件拒收', () => {
  const x = modern(),
    r = formal(x, 'engineering', 'manual');
  const j = r.events.findIndex((e) => e[1] === 'accept');
  const t = r.events[j][0];
  r.events.splice(j + 1, 0, [t + 10, 'person2', 0], [t + 20, 'receive2', 0], [t + 60, 'badReceive2', 0]);
  const row = read(x, 'engineering', 'manual');
  assert.equal(row.phaseMs.handoff, 40);
  assert.equal(row.fieldErrors.receive, 1);
  assert.equal(row.phaseMs.correction, 40);
  for (const code of ['person1', 'receive3', 'badModel3', 'wrongRoute', 'receive', 'secret']) {
    r.events[j + 1][1] = code;
    assert.throws(() => summarizeStudy(x));
  }
  for (const data of [modern('dsh', 'blank'), sample()]) {
    const events = formal(data, 'notice', 'manual').events;
    events.splice(2, 0, [events[1][0] + 1, 'reuse1', 0]);
    assert.throws(() => summarizeStudy(data));
  }
});
test('P7.8 只沿用实际匹配的可见字段，单模型可预填，绑定变化与接收权独立', () => {
  const x = {
    provider: 'local',
    person: '编辑',
    model: 'sol',
    effort: 'low',
    receive: ['A'],
    permit: 'x',
    thread: 'y',
  };
  const c = reuseChoice('codex', x, x);
  assert.equal(c.match, true);
  assert.deepEqual(Object.keys(c).sort(), ['effort', 'match', 'model', 'note', 'person']);
  for (const k of ['provider', 'person', 'model', 'effort'])
    assert.equal(reuseChoice('codex', { ...x, [k]: 'changed' }, x).model, '');
  assert.equal(
    reuseChoice('dsh', { ...x, provider: 'deepseek-official', model: 'deepseek-flash' }).model,
    'deepseek-flash',
  );
  assert.equal(reuseChoice('dsh', { ...x, model: 'deepseek-flash' }).model, '');
});
test('P7.8 插入离席与接口等待后区间守恒，穿插核对可见，重复见题与中断只排除对应题组', () => {
  const x = modern(),
    p = formal(x, 'engineering', 'panel'),
    ev = p.events;
  ev.find((e) => e[1] === 'review3')[1] = 'review1';
  ev.find((e) => e[1] === 'approve3')[1] = 'approve1';
  const i = ev.findIndex((e) => e[1] === 'reconcile'),
    at = ev[i][0];
  ev[i][2] = 40;
  ev.splice(
    i + 1,
    0,
    [at + 10, 'pause', 0],
    [at + 40, 'resume', 0],
    [at + 50, 'review2', 5],
    [at + 70, 'approve2', 15],
  );
  const row = read(x, 'engineering', 'panel');
  assert.ok(row.intervals.overlap);
  assert.equal(row.awayMs, 30);
  assert.equal(row.interfaceMs, 60);
  assert.equal(sum(row.intervals.ms), row.wallMs - 90);
  ev[i + 1][1] = 'idle';
  formal(x, 'notice', 'manual').exposure = 'repeat';
  const r = summarizeStudy(x);
  assert.equal(r.totals.pairs, 1);
  assert.deepEqual(r.totals.topics, ['evidence']);
  assert.equal(r.comparisons[0].manualMs, null);
  const broken = read(x, 'engineering', 'panel');
  assert.equal(broken.intervals, null);
  assert.equal(broken.recordedMs + broken.unobservedMs + broken.interfaceMs, broken.wallMs);
  formal(x, 'evidence', 'panel').exposure = 'unknown';
  assert.equal(summarizeStudy(x).totals, null);
});
test('P7.8 净增仅来自收尾，不误报其他区间；排除无效题型', () => {
  const r = {
    comparisons: [
      { paired: true, panelMinusManualMs: 1, intervalDeltaMs: { finish: 1 } },
      { paired: false, panelMinusManualMs: null },
      { paired: true, panelMinusManualMs: -2, intervalDeltaMs: { decision: 5 } },
    ],
  };
  assert.equal(largestIncrease(r), null);
});
test('P7.8 原表读回以内容核对，拒绝重复键、重复表、错宿主、超范围题序与额外字段', () => {
  const x = modern(),
    raw = JSON.stringify(x),
    other = modern('dsh');
  assert.deepEqual(
    verifySheets([JSON.stringify(other), '\uFEFF' + JSON.stringify(x, null, 2)], x).map((v) => v.matched),
    [false, true],
  );
  assert.equal(verifySheets([raw])[0].matched, false);
  assert.equal(verifySheets([JSON.stringify({ ...x, source: 'human' })], x)[0].matched, false);
  assert.throws(() => verifySheets([raw, raw], x), /重复/);
  for (const bad of [
    '',
    raw.replace('{', '{"ho\\u0073t":"dsh",'),
    ...[{ host: 'dsh' }, { baseline: 'audit' }, { rotation: 6 }, { extra: 1 }, { rotation: 2 }].map((v) =>
      JSON.stringify({ ...x, ...v }),
    ),
  ])
    assert.throws(() => parseSheet(bad));
});
test('P7.8 旧版、新基线、真人标记与脚本分开，单表、合并和文本同源', async (t) => {
  const sheets = [
    sample(),
    modern('dsh'),
    modern('dsh', 'blank'),
    { ...modern('dsh', 'blank', 1), source: 'human' },
  ];
  const merged = mergeStudies(sheets);
  assert.equal(merged.groups.length, 24);
  assert.deepEqual(merged.reports, sheets.map(summarizeStudy));
  const { root: home, remove } = sandbox();
  t.after(remove);
  const paths = sheets.map((s, i) => {
    const f = join(home, 'x' + i + '.json');
    writeFileSync(f, JSON.stringify(s));
    return f;
  });
  const cli = (...args) =>
    execFileSync(process.execPath, ['bin/agent-rolecast.mjs', 'compare', ...args], {
      windowsHide: true,
      encoding: 'utf8',
    })
      .trim()
      .replaceAll('\r\n', '\n');
  assert.deepEqual(JSON.parse(cli('--merge', ...paths)), merged);
  assert.equal(
    cli('--text', ...paths.slice(0, 2)),
    merged.reports.slice(0, 2).map(summaryText).join('\n\n'),
  );
});
