import test from 'node:test';
import assert from 'node:assert/strict';
import { sample } from './study-helpers.mjs';
import { summarizeStudy, mergeStudies, studyFormatV3, studyBuild } from '../panel/study.mjs';
import { inspectReceipts, referenceCard } from '../panel/quality.mjs';
import { summaryText, verifySheets } from '../panel/report.mjs';
import { material, schedule, topicOrders, reuseChoice } from '../panel/lessons.mjs';
import { plan } from '../dist/planner/index.js';
import { recoveryMeter } from '../panel/quick.mjs';
import { reviewChecklist } from '../panel/inspection.mjs';

function fixture(host, baseline = 'blank', rotation = 0, variant = 0, first = 'manual', bank) {
  return {
    ...sample(host, 'all', 'script', variant, first, { baseline, rotation, ...(bank ? { bank } : {}) }),
    format: studyFormatV3,
    build: studyBuild,
    session: 'e122eeaa',
  };
}
function insert(r, at, ...codes) {
  const i = r.events.findIndex((e) => e[1] === at);
  r.events.splice(i + 1, 0, ...codes.map((c, k) => [r.events[i][0] + k + 1, c, 0]));
}
for (const host of ['codex', 'dsh']) {
  test('P7.9 ' + host + ' 收尾不能代替验收，v2 原口径和 v3 严格结果分列', () => {
    const original = sample(host, 'all', 'script', 0, 'manual', { baseline: 'blank', rotation: 0 });
    const r = original.rounds.find((r) => r.item.includes('/notice/panel/'));
    const send = r.events.find((x) => x[1] === 'send');
    for (const x of r.events) if (['inspect', 'accept'].includes(x[1])) x[0] = send[0];
    const old = summarizeStudy(original);
    assert.equal(old.totals.pairs, 3);
    assert.equal(old.quality.strictTotals.pairs, 2);
    assert.match(summaryText(old), /严格核对 2 组.*兼容口径 3 组/);
    const s = { ...fixture(host), rounds: original.rounds };
    const t = verifySheets([JSON.stringify(s)])[0].report;
    assert.equal(t.totals.pairs, 2);
    assert.equal(t.compatibilityTotals.pairs, 3);
    assert.ok(!t.comparisons[0].paired);
    assert.equal(t.comparisons[0].panelMs, null);
    assert.equal(t.rounds[1].intervals.ms.finish, 300);
    assert.match(summaryText(t), /缺少有效处置时间/);
    assert.match(summaryText(t), /计时异常 1 轮/);
    assert.match(summaryText(t), /回包至打开 0.000 秒 · 打开至处置 0.000 秒/);
  });
  test('P7.9 ' + host + ' 逐次回执核对接口等待与离席，其他步骤不能掩盖零时长', () => {
    const s = fixture(host);
    const r = s.rounds.find((r) => r.item.includes('/evidence/panel/'));
    const i = r.events.findIndex((x) => x[1] === 'return');
    r.events[i][2] = r.events[i][0] - r.events[i - 1][0];
    const t = summarizeStudy(s);
    const entry = t.quality.rounds.find((x) => x.topic === 'evidence' && x.method === 'panel');
    assert.equal(entry.receipts.length, 4);
    assert.equal(entry.receipts[1].afterOpenMs, 0);
    assert.equal(t.comparisons[2].paired, false);
    assert.equal(t.totals.pairs, 2);
    const receipts = inspectReceipts(
      [
        [0, 'open', 0],
        [0, 'send', 0],
        [50, 'inspect', 0],
        [80, 'pause', 0],
        [180, 'resume', 0],
        [210, 'accept', 15],
      ],
      true,
    );
    assert.deepEqual(receipts[0], {
      step: 1,
      attempt: 1,
      result: 'accept',
      ms: 95,
      toOpenMs: 50,
      afterOpenMs: 45,
      mistakes: 0,
      overlap: false,
    });
    assert.equal(inspectReceipts(r.events, false)[1].ms, null);
  });
  test('P7.9 ' + host + ' 不存在的工程师沿用被排除，自动聚焦不算改选', () => {
    const s = fixture(host, 'reuse');
    insert(
      s.rounds.find((r) => r.item.includes('/engineering/manual/')),
      'ready',
      'reuse1',
      'person1',
    );
    insert(
      s.rounds.find((r) => r.item.includes('/notice/manual/')),
      'ready',
      'reuse1',
      'person1',
      'modified1',
      'restore1',
    );
    const t = summarizeStudy(s);
    assert.ok(!t.comparisons[1].paired);
    assert.match(t.comparisons[1].reasons.join(), /同一组合/);
    const c = t.quality.rounds[0].choices[0];
    assert.equal(c.modified, true);
    assert.equal(c.restored, true);
    assert.equal(c.direct, false);
    const legacy = sample(host, 'all', 'script', 0, 'manual', { baseline: 'reuse', rotation: 0 });
    insert(
      legacy.rounds.find((r) => r.item.includes('/engineering/manual/')),
      'ready',
      'reuse1',
    );
    assert.equal(summarizeStudy(legacy).quality.strictComparisons[1].paired, false);
    assert.throws(() => summarizeStudy({ ...legacy, baseline: 'reset' }));
    const fake = fixture(host);
    insert(fake.rounds[2], 'ready', 'restore1');
    assert.throws(() => summarizeStudy(fake));
  });
  test('P7.9 ' + host + ' 双基线逐题还原实际参考卡，六题序和两种先行均稳定', () => {
    const starts = new Set();
    for (const bank of [2, 4, 5])
      for (const baseline of ['reuse', 'reset'])
        for (const rotation of topicOrders.keys())
          for (const variant of [0, 1])
            for (const first of ['manual', 'panel']) {
              const s = fixture(host, baseline, rotation, variant, first, bank);
              let history = new Map(),
                seed;
              for (const [i, q] of schedule(s).entries()) {
                if (q.method !== 'manual') continue;
                if (baseline === 'reset' && q.topic !== 'warm') history = new Map(seed);
                let accepted = 1;
                for (const [j, row] of plan(material(host, q).target.draft, host).rows.entries()) {
                  const actual = {
                    person: row.role.card.name,
                    provider: row.route.provider,
                    model: row.route.model,
                    effort: row.route.effort,
                  };
                  assert.deepEqual(actual, referenceCard(host, q.topic, j + 1));
                  const events = s.rounds[i].events;
                  if (reuseChoice(host, actual, history.get(actual.person)).match)
                    events.splice(accepted + 1, 0, [events[accepted][0] + 1, 'reuse' + (j + 1), 0]);
                  accepted = events.findIndex((e, ix) => ix > accepted && e[1] === 'accept');
                  history.set(actual.person, actual);
                }
                if (q.topic === 'warm') seed = new Map(history);
              }
              const report = summarizeStudy(s);
              assert.equal(report.totals?.pairs, 3, JSON.stringify(report.quality));
              if (baseline === 'reset')
                starts.add(
                  JSON.stringify(
                    report.quality.rounds
                      .filter((r) => r.method === 'manual')
                      .map((r) => [r.topic, r.choices.map((c) => c.direct)])
                      .sort(),
                  ),
                );
            }
    assert.equal(starts.size, 1);
  });
  test('P7.9 ' + host + ' 新旧材料相互隔离，共用时间戳也不混算，不能冒用另一套编号', () => {
    const banks = [2, 4, 5].map((n) => fixture(host, 'blank', 0, 0, 'manual', n));
    const merged = mergeStudies(banks);
    assert.equal(merged.groups.length, 18);
    assert.deepEqual([...new Set(merged.groups.map((g) => g.bank))], [2, 4, 5]);
    const materialIds = new Set();
    const answers = new Set();
    for (const s of banks) {
      for (const q of schedule(s).slice(2)) {
        const m = material(host, q);
        materialIds.add(m.title);
        answers.add(m.steps.map((x) => x.reply).join('\n'));
      }
      assert.throws(() => summarizeStudy({ ...s, bank: 100 }));
      assert.throws(() => summarizeStudy({ ...s, bank: s.bank === 4 ? 5 : 4 }));
    }
    assert.equal(materialIds.size, 18);
    assert.equal(answers.size, 18);
    assert.throws(() =>
      summarizeStudy({
        ...sample(host, 'all', 'script', 0, 'manual', { baseline: 'blank', rotation: 0 }),
        bank: 2,
      }),
    );
  });
  test('P7.9 ' + host + ' 快速与完整路径分组，拒绝冒充快速核对，混合或缺题不计算', () => {
    const raw = sample(host, 'quick', 'script', 0, 'compact', { baseline: 'quick', rotation: 0 });
    const s = { ...raw, format: studyFormatV3, build: studyBuild, session: '01234567' };
    assert.throws(() => summarizeStudy(raw));
    assert.throws(() => summarizeStudy(s));
    for (const [i, q] of schedule(s).entries()) insert(s.rounds[i], 'review1', q.style + 'Shown');
    const good = summarizeStudy(s);
    assert.equal(good.quickComparison.paired, true);
    assert.throws(() => summarizeStudy({ ...s, bank: 4 }));
    assert.equal(good.totals, null);
    assert.equal(good.quickComparison.compactMinusFullMs, 0);
    s.rounds[2].exposure = 'unknown';
    assert.equal(summarizeStudy(s).quickComparison.paired, false);
    s.rounds[2].exposure = 'new';
    insert(s.rounds[2], 'compactShown', 'expandQuick');
    assert.equal(summarizeStudy(s).quickComparison.compactMs, null);
    assert.equal(mergeStudies([s, fixture(host)]).groups.filter((g) => g.style).length, 2);
  });
}
test('P7.9 Codex 只展示可核对的同线程增量，换线程和倒退保留未知', () => {
  const contract = { context: { reuse: { threadId: 'k', usage: { totalTokens: 820 } } } };
  const run = {
    mode: 'codex-worker',
    codex: { threadId: 'k', usage: { totalTokens: 270 }, cumulative: { totalTokens: 1090 } },
  };
  assert.match(recoveryMeter(run, contract), /820 → 1090.*270/);
  run.codex.threadId = 'm';
  assert.match(recoveryMeter(run, contract), /不能跨线程/);
  run.codex.threadId = 'k';
  run.codex.cumulative.totalTokens = 12;
  assert.match(recoveryMeter(run, contract), /无法核实/);
  run.codex.invalidMeter = true;
  assert.match(recoveryMeter(run, contract), /待核对/);
});
test('P7.9 DSH 只计放行，重试和续步占名额，证据不齐不误报剩余', () => {
  const run = {
    mode: 'dsh-worker',
    dsh: {
      allowed: 2,
      attempts: [
        { sent: true, kind: 'first' },
        { sent: true, kind: 'tool' },
        { sent: false, kind: 'retry' },
      ],
    },
  };
  assert.match(recoveryMeter(run, { requestLimit: 2 }), /首次 1、工具续步 1、重试 0.*不能追加/);
  run.dsh.attempts[2].sent = true;
  assert.match(recoveryMeter(run, { requestLimit: 3 }), /剩余次数未知/);
  run.dsh.allowed = 3;
  assert.match(recoveryMeter(run, { requestLimit: 4 }), /重试 1.*剩余 1/);
  assert.match(recoveryMeter(run, {}), /未知/);
  run.dsh = { allowed: 0 };
  assert.match(recoveryMeter(run, { requestLimit: 2 }), /剩余次数未知/);
});
test('P7.9 单文件多来源、声明的未核实项与迁后修改分别呈现', () => {
  const contract = {
    task: { reviewScope: 'facts' },
    reads: ['one.md'],
    checks: [{ sources: ['V1', 'V2'] }],
  };
  const run = {
    result: { text: 'V1 V2' },
    check: { items: [{ parts: { evidence: 'V1', unverified: '回退' } }] },
  };
  const facts = reviewChecklist(contract, {}, run, (s) => new Set(s.split(' ')));
  assert.match(facts[0].detail, /负责人裁定/);
  assert.match(facts[1].detail, /1 份/);
  assert.match(facts[2].detail, /仍需核对/);
  assert.match(facts[3].detail, /未在依据/);
  assert.equal(facts[4].detail, '回退');
  assert.match(facts[5].detail, /新增修改/);
  assert.deepEqual(reviewChecklist({}, {}), []);
  contract.task.reviewScope = 'risk';
  assert.match(reviewChecklist(contract, {}, null)[0].detail, /恢复方案/);
  assert.equal(reviewChecklist(contract, { migration: true })[0].label, '实际迁移');
});
