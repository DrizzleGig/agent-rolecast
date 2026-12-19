import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sheet } from './p711-sheet.mjs';
import { sandbox } from './review-helpers.mjs';
import { checkDelivery } from '../dist/planner/index.js';
import { studyFormatV6, studyFormatV7, mergeStudies, summarizeStudy } from '../panel/study.mjs';
import { schedule, material, materialLabel, exerciseKey } from '../panel/lessons.mjs';
import { passIssue } from '../panel/proof.mjs';
import { summaryText, verifySheets } from '../panel/report.mjs';
import { diagnosticCopy } from '../panel/results.mjs';
import { retryGaps, handoffStatus } from '../panel/inspection.mjs';

function independent(host, bank = 10, variant = 0) {
  const data = sheet(host, 'mixed', 'panel', 8, studyFormatV7);
  Object.assign(data, { course: 'judgment', first: 'manual', baseline: 'blank', bank, variant });
  let time = data.setup.events.at(-1)[0];
  data.rounds = schedule(data).map((d) => {
    const m = material(host, d);
    const decision = d.example === 1 ? 'accept' : d.example === 0 ? 'reject' : m.expected;
    return {
      item: exerciseKey(host, d),
      exposure: 'new',
      familiarity: 'first',
      events: ['open', 'ready', 'vote-' + decision, 'final-' + m.expected, 'finish'].map((code) => [
        (time += 100),
        code,
        0,
      ]),
    };
  });
  return data;
}
for (const host of ['codex', 'dsh']) {
  test(host + ' 独立题的判断在反馈前锁定，缺件误验 1/3，完整误退 1/2', () => {
    for (const bank of [10, 11])
      for (const variant of [0, 1]) {
        const data = independent(host, bank, variant);
        const r = summarizeStudy(data);
        assert.deepEqual(r.independent.firstAcceptError, { eligible: 3, errors: 1, rate: 1 / 3 });
        assert.deepEqual(r.independent.firstReturnError, { eligible: 2, errors: 1, rate: 1 / 2 });
        assert.equal(r.independent.firstCorrect, 10);
        assert.equal(r.independent.finalCorrect, 12);
        assert.equal(r.firstExposure.decided, 0);
        assert.match(summaryText(r), /缺件误验 1\/3.*完整误退 1\/2/);
        const human = structuredClone(data);
        human.source = 'human';
        human.rounds[0].exposure = 'repeat';
        assert.equal(summarizeStudy(human).firstExposure.decided, 11);
      }
  });
  test(host + ' 独立题先后次序不能改变材料、真值和实际验收条件', () => {
    const ids = new Map();
    for (const bank of [10, 11])
      for (const variant of [0, 1]) {
        const plan = schedule(independent(host, bank, variant));
        assert.equal(new Set(plan.map((d) => d.example)).size, 12);
        for (const d of plan) {
          const m = material(host, d),
            id = materialLabel(host, d);
          if (ids.has(id)) assert.deepEqual(m, ids.get(id));
          ids.set(id, m);
          const met =
            checkDelivery(m.delivery, m.text).ok && (!m.delivery.requirePass || !passIssue(m.proof));
          assert.equal(met, m.expected !== 'reject', id);
        }
      }
    assert.equal(ids.size, 24);
    for (const [id, m] of ids)
      if (id.includes('-10-')) {
        const other = ids.get(id.replace('-10-', '-11-'));
        assert.notEqual(m.text.replace(/\d+/g, '#'), other.text.replace(/\d+/g, '#'), id);
      }
  });
  test(host + ' 连续补交按 B 的三份稿件计数，同缺件与换缺件各两轮，不纳入 A', () => {
    const ids = new Map();
    for (const bank of [10, 11])
      for (const first of ['manual', 'panel']) {
        const data = sheet(host, 'resubmit', first, bank, studyFormatV7);
        const r = summarizeStudy(data);
        assert.equal(r.completed, 4);
        for (const stat of r.taskB) {
          assert.equal(stat.followups, 4);
          assert.equal(stat.attempts.length, 6);
          assert.deepEqual(
            stat.attempts.map((t) => t.missing),
            [true, true, false, true, true, false],
          );
          assert.equal(stat.firstReturnError.eligible, 0);
          assert.equal(stat.firstAcceptError.eligible, stat.method === 'panel' ? 0 : 2);
        }
        for (const variant of [0, 1])
          for (const d of schedule({ ...data, variant }).filter((d) => d.topic === 'resubmit')) {
            const m = material(host, d),
              id = materialLabel(host, d),
              b = m.steps[1];
            if (ids.has(id)) assert.deepEqual(m, ids.get(id), id);
            ids.set(id, m);
            assert.equal(b.again === b.incomplete, d.condition === 'repeated');
            const delivery = b.task.delivery;
            assert.ok(delivery.requirePass);
            for (const text of [b.incomplete, b.again])
              assert.equal(checkDelivery(delivery, text).ok, false);
            assert.equal(checkDelivery(delivery, b.reply).ok, true);
          }
      }
    assert.equal(ids.size, 8);
  });
  test(host + ' 未决定末题保留空时长，不允许越过首判或伪造刷新事件', () => {
    const data = independent(host);
    for (const code of ['final-accept', 'refreshed', 'disabledAccept', 'send']) {
      const bad = structuredClone(data);
      bad.rounds[0].events[2][1] = code;
      assert.throws(() => summarizeStudy(bad));
    }
    data.rounds.length = 1;
    data.rounds[0].events.splice(2, 3, [data.rounds[0].events[2][0], 'stop', 0]);
    const r = summarizeStudy(data);
    assert.equal(r.independent.undecided, 1);
    assert.equal(r.independent.firstAcceptError.rate, null);
    assert.equal(r.rounds[0].activeMs, null);
    assert.match(summaryText(r), /不可观测/);
  });
}
const mixed = (host = 'codex', format = studyFormatV6) => sheet(host, 'mixed', 'panel', 8, format);
test('同一场完整、前缀、差 1 毫秒、提前停止均要求明确保留一份', () => {
  const a = mixed();
  for (const edit of [
    () => {},
    (b) => b.rounds.pop(),
    (b) => b.rounds.at(-1).events.at(-1)[0]++,
    (b) => (b.rounds.at(-1).events.at(-1)[1] = 'stop'),
  ]) {
    const b = structuredClone(a);
    edit(b);
    for (const distinct of [true, false])
      assert.throws(() => mergeStudies([a, b], distinct), { code: 'STUDY_OVERLAP' });
    const kept = mergeStudies([a, b], false, 1);
    assert.equal(kept.selection.excluded, 2);
    assert.ok(kept.selection.reason);
    assert.equal(kept.reports.length, 1);
    assert.equal(kept.reports[0].completed, 8);
    const read = verifySheets([JSON.stringify(b), JSON.stringify(a)], a, 2);
    assert.equal(read.length, 1);
    assert.equal(read[0].matched, true);
    assert.equal(read[0].selection.reason, kept.selection.reason);
  }
  const alt = sheet('codex', 'retry', 'panel', 8, studyFormatV6);
  assert.equal(mergeStudies([a, alt, mixed('dsh')]).reports.length, 3);
  assert.throws(() => mergeStudies([a, mixed('codex', studyFormatV7)]), /跨版本/);
  assert.throws(() => mergeStudies([a, alt], false, 1));
});
test('命令行与读回选择一致，不覆盖原表', (t) => {
  const box = sandbox();
  t.after(box.remove);
  const a = mixed(),
    b = structuredClone(a);
  b.rounds.pop();
  const files = [a, b].map((data, i) => {
    const p = join(box.root, i + '.json');
    writeFileSync(p, JSON.stringify(data));
    return p;
  });
  const run = (...args) =>
    execFileSync(process.execPath, ['bin/agent-rolecast.mjs', 'compare', '--merge', ...args, ...files], {
      stdio: 'pipe',
      windowsHide: true,
      encoding: 'utf8',
    });
  assert.throws(() => run(), /不能重复计入/);
  assert.deepEqual(JSON.parse(run('--keep', '1')), mergeStudies([a, b], false, 1));
});
test('同一场独立题即使切换顺序也不重复入样，不同题库分开', () => {
  const a = independent('codex', 10, 0);
  const reversed = independent('codex', 10, 1);
  assert.throws(() => mergeStudies([a, reversed]), { code: 'STUDY_OVERLAP' });
  assert.equal(mergeStudies([a, independent('codex', 11, 0)]).reports.length, 2);
});
test('诊断副本只保留可识别的操作与相对时间', () => {
  const copy = diagnosticCopy({
    host: 'secret',
    setup: { events: [[4, 'open', 0]] },
    rounds: [
      {
        item: 'secret',
        events: [
          ['secret', 'secret', Infinity],
          [5, 'refreshFailed', 1],
        ],
      },
    ],
  });
  assert.equal(copy.scorable, false);
  assert.ok(!JSON.stringify(copy).includes('secret'));
  assert.deepEqual(copy.rounds[1], [
    [null, 'unknown', null],
    [5, 'refreshFailed', 1],
  ]);
});
test('只比较当前任务相邻两次缺件，区分重复、变化与旧记录未知', () => {
  const attempt = (id, key) => ({
    id,
    task: 'B',
    feedback: { reason: 'materials' },
    check: { items: [{ records: [{ id: key, mode: 'provide', met: false }] }] },
  });
  const plan = { runs: [attempt('x', '001'), attempt('y', '001')] };
  const row = {
    id: 'B',
    previousAttempts: plan.runs.map(({ id }) => ({ id, possiblySent: true })),
    retryDiff: { run: 'y' },
  };
  assert.deepEqual(retryGaps(plan, row).repeated, ['回复 · 001']);
  plan.runs[1] = attempt('y', '1');
  assert.deepEqual(retryGaps(plan, row).repeated, []);
  plan.runs[0].task = 'A';
  assert.equal(retryGaps(plan, row).prior, null);
  delete plan.runs[1].check;
  assert.equal(retryGaps(plan, row), null);
});
test('交接区分依赖、授权摘录、已声明的缺口与本地备注', () => {
  const plan = {
    rows: [
      {
        id: 'B',
        state: 'accepted',
        contract: {},
        run: { check: { items: [{ records: [{ id: '704', met: true, state: 'gap' }] }] } },
      },
    ],
  };
  const row = {
    contract: { deps: ['A', 'B'], receiveFrom: ['B'], context: { excerpts: [{ from: 'B' }] } },
    waiting: [],
  };
  assert.match(
    handoffStatus(plan, row),
    /接收来源 B.*仍未验证 704.*仅交接已选摘录.*不授予读取权限.*不会自动附送/,
  );
  row.contract.receiveFrom = [];
  assert.match(handoffStatus(plan, row), /未选择接收来源/);
});
