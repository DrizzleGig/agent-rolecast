import assert from 'node:assert/strict';
import test from 'node:test';
import { sample } from './study-helpers.mjs';
import { schedule, material, exerciseKey, materialLabel, validDesign } from '../panel/lessons.mjs';
import { studyFormatV3, studyFormatV4, summarizeStudy, mergeStudies } from '../panel/study.mjs';
import { reviewChecklist, receiptSignals } from '../panel/inspection.mjs';
import { summaryText, verifySheets } from '../panel/report.mjs';
import { checkDelivery, sourceIds, plan } from '../dist/planner/index.js';
import { referenceCard } from '../panel/quality.mjs';

const studyBuild = '0.7.10';
function sheet(host = 'codex', course = 'transition', bank = 6) {
  const s = sample(host, course, 'script', 0, 'manual', { baseline: 'blank', rotation: 0, bank });
  Object.assign(s, { format: studyFormatV4, session: 'a123abcd', build: studyBuild });
  const list = schedule(s);
  for (const [i, raw] of s.rounds.entries()) {
    const desc = list[i];
    if (desc.topic !== 'warm') raw.familiarity = 'repeat';
    if (desc.topic === 'verdict' && desc.method === 'panel') {
      for (const e of raw.events) e[1] = e[1].replace(/^(review|approve)6$/, (_, verb) => verb + '1');
    }
  }
  return s;
}
function insert(round, key, ...items) {
  const i = round.events.findIndex((e) => e[1] === key);
  assert.ok(i > 0, key);
  const t = round.events[i - 1][0];
  round.events.splice(i, 0, ...items.map((c, j) => [t + 10 * (j + 1), c, 0]));
}
for (const host of ['codex', 'dsh']) {
  test('P7.10 ' + host + ' 首判混排与交叉顺序，每路均有缺件和完整对照，分开初稿和补件', () => {
    for (const bank of [6, 7])
      for (const first of ['manual', 'panel'])
        for (const variant of [0, 1]) {
          const design = { bank, first, variant, course: 'verdict', baseline: 'reuse', rotation: 0 };
          const list = schedule(design).slice(2);
          assert.equal(new Set(list.map((q) => materialLabel(host, q))).size, 4);
          assert.equal(new Set(list.map((q) => exerciseKey(host, q))).size, 4);
          assert.equal(list[0].method, first);
          assert.equal(list[3].method, first);
          for (const method of ['manual', 'panel']) {
            const steps = list.filter((q) => q.method === method).map((q) => material(host, q).steps[0]);
            assert.equal(steps.filter((x) => x.incomplete).length, 1);
            for (const s of steps)
              for (const text of [s.reply, s.incomplete].filter(Boolean)) {
                const signals = receiptSignals(s.task, { result: { text } }, sourceIds);
                assert.equal(signals.length, 3);
                assert.equal(signals.filter((x) => x.attention).length, Number(text === s.incomplete));
              }
          }
        }
    const s = sheet(host, 'verdict');
    const missing = s.rounds.find((r) => r.events.some((e) => e[1] === 'return'));
    insert(missing, 'return', 'wrongAccept', 'wrongAccept');
    const r = summarizeStudy(s);
    assert.equal(r.totals, null);
    assert.equal(r.quality.strictTotals, null);
    assert.equal(
      r.diagnostic.reduce((n, x) => n + x.firstCorrect, 0),
      3,
    );
    assert.equal(
      r.diagnostic.reduce((n, x) => n + x.blockedAccept, 0),
      2,
    );
    assert.equal(
      r.diagnostic.reduce((n, x) => n + x.decisions, 0),
      4,
    );
    assert.match(summaryText(r), /首判正确/);
    assert.equal(r.humanOperations, null);
  });
  test('P7.10 ' + host + ' 两套新材料覆盖真实规划、接收和强制检查，旧材料不附加权限', () => {
    for (const bank of [2, 4, 5, 6, 7])
      for (const variant of [0, 1]) {
        for (const q of schedule({
          course: 'all',
          baseline: 'blank',
          bank,
          first: 'panel',
          variant,
          rotation: 3,
        }).slice(2)) {
          const m = material(host, q);
          const rows = plan(m.target.draft, host).rows;
          for (const [i, r] of rows.entries()) {
            const expected = referenceCard(host, q.topic, i + 1);
            assert.deepEqual(
              [r.role.card.name, r.route.provider, r.route.model, r.route.effort],
              Object.values(expected),
            );
          }
          if (q.topic === 'evidence') {
            const step = m.steps[1],
              d = step.task.delivery;
            if (bank < 6) {
              assert.equal(d, undefined);
              continue;
            }
            assert.equal(checkDelivery(d, step.reply).ok, true);
            assert.equal(checkDelivery(d, step.incomplete).ok, false);
            assert.equal(
              checkDelivery(d, step.incomplete).codes.entries.findIndex((x) => !x.present),
              bank === 7 ? 1 : 2,
            );
            assert.deepEqual(m.target.draft.tasks[2].receiveFrom, ['B']);
            assert.deepEqual(m.target.draft.tasks[2].dependsOn, ['A', 'B']);
          }
        }
      }
  });
  test('P7.10 ' + host + ' 原运行只可对账一次，尝试重发与提交分列', () => {
    const s = sheet(host, 'recovery', 7);
    insert(s.rounds[2], 'reconcile', 'wrongRecovery');
    const r = summarizeStudy(s);
    assert.equal(r.diagnostic[0].resendAttempts, 1);
    assert.equal(r.diagnostic[0].submitted, 1);
    assert.equal(r.diagnostic[0].reconciled, 1);
    assert.equal(r.diagnostic[1].resendAttempts, 0);
    insert(s.rounds[3], 'reconcile', 'reconcile');
    assert.throws(() => summarizeStudy(s));
  });
}
test('P7.10 v4 节点按本次验收起算，主动暂停和接口等待单列，已有许可不会补造确认', () => {
  const s = sheet(),
    panel = s.rounds[3];
  const i = panel.events.findLastIndex((e) => e[1] === 'send');
  const t = panel.events[i - 1][0];
  panel.events.splice(
    i,
    0,
    [t + 10, 'available2', 0],
    [t + 20, 'pause', 0],
    [t + 40, 'resume', 0],
    [t + 60, 'locate2', 0],
  );
  panel.events[i + 4][2] = 10;
  const r = summarizeStudy(s).rounds[1];
  assert.equal(r.awayMs, 20);
  assert.equal(r.interfaceMs, 10);
  const next = r.operations.starts[1];
  assert.equal(next.preApproved, true);
  assert.equal(next.openMs, null);
  assert.equal(next.confirmMs, null);
  assert.equal(next.pickMs, null);
  assert.equal(next.availableMs, 10);
  assert.equal(next.locateMs, 40);
  assert.equal(next.sendMs, 70);
  assert.equal(r.intervals.ms.nextSubmit, 70);
  assert.equal(r.operations.receipts[0].afterOpenMs, 100);
});
test('P7.10 v4 后台、超时与提前终止独立，不把零组或中断补成有效时长', () => {
  const s = sheet();
  insert(s.rounds[2], 'send', 'background', 'resume', 'timeout', 'resume');
  insert(s.rounds[3], 'inspect', 'background', 'resume');
  const r = summarizeStudy(s);
  assert.equal(r.completed, 2);
  assert.equal(r.totals, null);
  for (const row of r.rounds) {
    assert.equal(row.activeMs, null);
    assert.equal(row.intervals, null);
    assert.equal(row.operations.receipts[0].firstMs, null);
    assert.equal(row.operations.counts.background, 1);
    assert.equal(row.operations.counts.timeout, Number(row.method === 'manual'));
    assert.equal(row.wallMs, row.recordedMs + row.awayMs + row.interfaceMs + row.unobservedMs);
  }
  assert.equal(r.rounds[1].operations.starts[0].sendMs, null);
  assert.equal(r.diagnostic[0].completedInterrupted, 1);
  assert.match(summaryText(r), /已完成但计时中断/);
  const last = s.rounds.at(-1).events;
  last.splice(2, last.length, [last[2][0], 'stop', 0]);
  assert.equal(summarizeStudy(s).diagnostic[1].completedInterrupted, 0);
});
test('P7.10 v4 熟悉题型和见过同一材料独立分组，旧表不推算动作', () => {
  const s = sheet('codex', 'notice'),
    other = sheet('dsh', 'notice', 7);
  other.rounds[2].exposure = 'repeat';
  other.rounds[2].familiarity = 'unknown';
  const r = mergeStudies([s, other]);
  assert.equal(r.reports[0].totals.pairs, 1);
  assert.equal(r.reports[1].totals, null);
  assert.equal(r.groups.filter((g) => g.familiarity === 'unknown').length, 1);
  const old = {
    ...sample('codex', 'notice', 'script', 0, 'manual', { baseline: 'blank', rotation: 0, bank: 4 }),
    format: studyFormatV3,
    build: '0.0.1-p7.9',
    session: 'abcdef09',
  };
  const read = verifySheets([JSON.stringify(old), JSON.stringify(s)], s);
  assert.equal(read[1].matched, true);
  assert.equal('operations' in read[0].report.rounds[0], false);
  assert.equal('familiarity' in read[0].report.rounds[0], false);
  assert.match(mergeStudies([old, s]).format, /v4$/);
});
test('v0.7.10 读回开发版 v4，保留原始版本、操作与统计', () => {
  for (const host of ['codex', 'dsh']) {
    const current = sheet(host, 'evidence', 6);
    const legacy = { ...current, build: '0.0.1-p7.10' };
    const [a, b] = [legacy, current].map((s) => verifySheets([JSON.stringify(s)])[0].report);
    assert.equal(a.build, legacy.build);
    assert.equal(b.build, studyBuild);
    assert.deepEqual({ ...a, build: studyBuild }, b);
    assert.throws(() => mergeStudies([legacy, current]), /重复/);
  }
});
test('P7.10 v4 只接受当轮可用操作、格式、材料与枚举，拒绝外加内容', () => {
  for (const key of [
    'pick4',
    'available2',
    'locate3',
    'listMaterials',
    'confirmClick',
    'openQuick',
    'switchFull',
    '其他自由内容',
    null,
  ]) {
    const s = sheet();
    insert(s.rounds[3], 'review3', key);
    assert.throws(() => summarizeStudy(s), String(key));
  }
  for (const key of ['pick1', 'idle', 'badReceive2', 'emptyReceive3']) {
    const s = sheet();
    insert(s.rounds[2], 'send', key);
    assert.throws(() => summarizeStudy(s));
  }
  for (const change of [
    (x) => (x.rounds[2].familiarity = 'secret'),
    (x) => (x.build = '0.0.1-p7.9'),
    (x) => (x.format = studyFormatV3),
    (x) => (x.bank = 4),
    (x) => (x.rounds[2].path = 'unknown'),
  ]) {
    const s = sheet();
    change(s);
    assert.throws(() => summarizeStudy(s));
  }
  assert.equal(validDesign({ course: 'verdict', baseline: 'blank', rotation: 0, bank: 2 }), false);
});
test('P7.10 两套快速核对题目与常规文案分开，顺序可交换，旧版题号不变', () => {
  const names = new Set();
  for (const host of ['codex', 'dsh'])
    for (const bank of [6, 7])
      for (const first of ['compact', 'full']) {
        const q = schedule({ course: 'quick', first, variant: 0, bank }).slice(2);
        assert.equal(q[0].style, first);
        for (const r of q) {
          names.add(material(host, r).title);
          assert.notEqual(materialLabel(host, r), materialLabel(host, { ...r, style: undefined }));
        }
      }
  assert.equal(names.size, 8);
  assert.equal(schedule({ course: 'quick', first: 'full', variant: 1 })[2].set, 3);
});
test('P7.10 单文件多条证据、事实与裁定边界，零和负增量分项标示', () => {
  const c = {
    task: { reviewScope: 'facts' },
    reads: ['report.md'],
    checks: [{ format: 'text', evidenceIds: { required: ['V1', 'V2'], advisory: ['V3'] } }],
  };
  const item = checkDelivery(c.checks[0], 'V1 V2');
  const parts = reviewChecklist(
    c,
    {},
    { result: { text: 'V1 V2' }, check: { items: [item] } },
    sourceIds,
  );
  assert.match(parts[0].detail, /不含兼容裁定/);
  assert.equal(parts.filter((x) => x.label.includes('必需 V')).length, 2);
  assert.match(parts.find((x) => x.label.includes('提示 V3')).detail, /未在指定范围/);
  c.task.reviewScope = 'risk';
  assert.match(reviewChecklist(c, {}, null, sourceIds)[0].detail, /保留迁后写入/);
  assert.match(reviewChecklist(c, { migration: true })[0].detail, /负责人/);
  const [item2] = reviewChecklist(
    { checks: [{ format: 'vectors', suite: 'counter', coverage: ['negative', 'replay'] }] },
    {},
  );
  assert.match(item2.detail, /负增量必测、零增量建议核实、同一操作重放必测/);
});
