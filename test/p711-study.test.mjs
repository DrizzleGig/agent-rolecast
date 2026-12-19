import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { sample } from './study-helpers.mjs';
import { sandbox } from './review-helpers.mjs';
import {
  summarizeStudy,
  mergeStudies,
  studyFormatV4,
  studyFormatV5,
  studyBuild,
} from '../panel/study.mjs';
import { schedule, material, exerciseKey } from '../panel/lessons.mjs';
import { refusalCode } from '../panel/trace.mjs';
import { summaryText, verifySheets } from '../panel/report.mjs';
import { reviewChecklist } from '../panel/inspection.mjs';
import { recoveryMeter } from '../panel/quick.mjs';
function sheet(host = 'codex', course = 'notice', first = 'panel', bank = 6) {
  const data = sample(host, course, 'script', 0, first, { bank, baseline: 'blank', rotation: 0 });
  Object.assign(data, { format: studyFormatV5, session: '711abced', build: studyBuild });
  let time = data.setup.events.at(-1)[0];
  data.rounds = schedule(data).map((desc) => {
    const m = material(host, desc),
      panel = desc.method === 'panel',
      codes = ['open', 'ready'];
    for (const [i, step] of m.steps.entries()) {
      const send = (retry) => {
        if (panel) {
          if (i === 2 && m.initial.draft.tasks[2].receiveFrom.length === 0)
            codes.push('pick4', 'handoff', 'beforeEdit4', 'preview', 'save', 'restored4');
          codes.push('review' + (1 << i));
          if (retry) codes.push('confirmClick', 'localRetry');
          codes.push('confirmClick', 'confirmRequest', 'approve' + (1 << i), 'startRequest');
        }
        codes.push('send');
        if (panel)
          codes.push(
            ...(i === 2 ? ['received2'] : []),
            'inspect',
            !retry && step.incomplete ? 'disabledAccept' : 'enabledAccept',
          );
      };
      send(false);
      if (step.incomplete) {
        if (panel)
          codes.push('listMaterials', 'previewGap', 'cancelMaterials', 'chooseMaterials', 'previewGap');
        codes.push('return');
        send(true);
      }
      codes.push('accept');
    }
    codes.push('finish');
    const warm = desc.topic === 'warm';
    return {
      item: exerciseKey(host, desc),
      exposure: warm ? 'unknown' : 'new',
      ...(warm ? {} : { familiarity: 'first' }),
      events: codes.map((c) => [
        (time += 100),
        c,
        /^(send|approve|review|accept|return|save|preview$)/.test(c) && panel ? 10 : 0,
      ]),
    };
  });
  return data;
}
const panel = (s) => s.rounds[2].events;
const insert = (events, before, ...codes) => {
  const j = events.findIndex((e) => e[1] === before);
  assert.ok(j >= 0);
  events.splice(j, 0, ...codes.map((code, i) => [events[j - 1][0] + 10 * (i + 1), code, 0]));
};
for (const host of ['codex', 'dsh']) {
  test(host + ' v5 拒绝原因、原许可查回、异常计时及动作顺序', () => {
    for (const [code, reason] of [
      ['RETRY_CONSENT', 'Retry'],
      ['BUDGET', 'Budget'],
      ['BINDING', 'Binding'],
      ['PLAN_STALE', 'Stale'],
      ['EXPIRED', 'Stale'],
      ['other', 'Unknown'],
    ])
      assert.equal(refusalCode({ code, message: '不保留' }), reason);
    assert.equal(refusalCode(null), 'IO');
    assert.equal(refusalCode({ code: 'PLAN_STALE', details: { reason: 'binding' } }), 'Binding');
    for (const reason of ['Budget', 'Stale', 'Binding', 'Unknown', 'IO']) {
      const s = sheet(host),
        e = panel(s);
      insert(e, 'approve1', 'deny' + reason, 'confirmClick', 'confirmRequest');
      const { rounds, totals } = summarizeStudy(s);
      const [x, y] = rounds[0].trace.confirmations;
      assert.equal(x.reason, reason);
      assert.equal(x.outcome, reason === 'IO' ? null : 'refused');
      assert.equal(y.outcome, 'issued');
      if (reason === 'IO') {
        assert.equal(rounds[0].activeMs, null);
        assert.equal(y.issuedMs, null);
        assert.equal(totals, null);
      }
    }
    const raw = sheet(host);
    insert(panel(raw), 'approve1', 'denyIO', 'io');
    const e = panel(raw);
    e.find((x) => x[1] === 'io')[2] = 3;
    e.find((x) => x[1] === 'approve1')[1] = 'recovered1';
    const r = summarizeStudy(raw).rounds[0];
    assert.equal(r.trace.confirmations[0].outcome, 'recovered');
    assert.equal(r.activeMs, null);
    assert.equal(r.counts.submissions, 1);
  });
  test(host + ' v5 首判与错配对照各自计数，补交再授权、接收来源和复练分别展示', () => {
    for (const first of ['manual', 'panel'])
      for (const bank of [8, 9])
        for (const course of ['mixed', 'relay', 'retry']) {
          const s = sheet(host, course, first, bank);
          assert.ok(
            summarizeStudy(s).scenarios.every(
              (x) => x.deltaMs === null && x.exclusions.includes('script'),
            ),
          );
          // Synthetic input to exercise the human-only eligibility branch.
          s.source = 'human';
          const r = summarizeStudy(s);
          assert.equal(r.completed, r.planned);
          assert.equal(r.totals, null);
          assert.ok(
            r.scenarios.every((x) => x.paths.every((p) => p.planned === 1 && p.timed === 1) && x.paired),
          );
          for (const row of r.rounds) {
            assert.equal(row.activeMs + row.interfaceMs, row.wallMs);
            assert.equal(
              Object.values(row.intervals.ms).reduce((s, v) => s + v),
              row.activeMs,
            );
            if (row.method !== 'panel') continue;
            if (row.condition === 'repair') {
              const x = row.trace.edits[0];
              assert.deepEqual(x.before, [3]);
              assert.deepEqual(x.after, [3]);
              assert.equal(x.toReviewMs, 190);
              assert.equal(x.reselected, 0);
            }
            if (course === 'relay') assert.deepEqual(row.trace.starts.at(-1).received, [2]);
            if (row.counts.returns) {
              const [x, y] = row.trace.confirmations.slice(-2);
              assert.equal(x.reason, 'Retry');
              assert.equal(x.requested, false);
              assert.equal(y.outcome, 'issued');
              const receipt = row.trace.receipts.find((x) => x.missing);
              assert.ok(receipt.disabled);
              assert.equal(receipt.previews, 2);
              assert.equal(receipt.cancels, 1);
              assert.equal(receipt.firstChoice, 'listMaterials');
              assert.ok(y.afterReturnMs > 0);
              assert.ok(row.trace.starts.at(-1).afterReturnMs > y.afterReturnMs);
            }
          }
          assert.doesNotMatch(summaryText(r), /undefined|NaN/);
          for (const familiarity of ['repeat', 'unknown']) {
            s.rounds[2].familiarity = familiarity;
            assert.equal(summarizeStudy(s).scenarios[0].deltaMs, null);
          }
          s.rounds[2].familiarity = 'first';
          s.rounds[2].exposure = 'repeat';
          assert.equal(summarizeStudy(s).scenarios[0].paired, false);
        }
  });
}
test('v5 等待与主动离席互斥，中断后保留动作但不补零或给出差额', () => {
  const s = sheet();
  insert(panel(s), 'confirmClick', 'pause', 'resume');
  let r = summarizeStudy(s);
  assert.equal(r.rounds[0].awayMs, 10);
  assert.equal(r.rounds[0].recordedMs + r.rounds[0].interfaceMs + 10, r.rounds[0].wallMs);
  for (const reason of ['background', 'timeout']) {
    panel(s).find((x) => ['background', 'pause'].includes(x[1]))[1] = reason;
    r = summarizeStudy(s);
    assert.equal(r.totals, null);
    assert.equal(r.rounds[0].trace.starts[0].requestMs, null);
    assert.equal(r.rounds[0].trace.confirmations[0].outcome, 'issued');
  }
});
test('v5 缺段、乱序、伪造类别、缺件错记可验收及跨版重复样本均拒绝', () => {
  for (const key of ['confirmRequest', 'confirmClick', 'startRequest', 'enabledAccept']) {
    const s = sheet(),
      events = panel(s);
    events.splice(
      events.findIndex((e) => e[1] === key),
      1,
    );
    assert.throws(() => summarizeStudy(s));
  }
  for (const code of [
    'localRetry',
    'localUnknown',
    'confirmClick',
    'approve1',
    'denyOther',
    'received2',
    'startRequest',
    'foundRun',
    'beforeEdit7',
    'private/path',
  ]) {
    const s = sheet();
    insert(panel(s), 'confirmRequest', code);
    assert.throws(() => summarizeStudy(s), code);
  }
  const s = sheet('codex', 'evidence');
  panel(s).find((e) => e[1] === 'disabledAccept')[1] = 'enabledAccept';
  assert.throws(() => summarizeStudy(s));
  const a = sheet(),
    b = structuredClone(a);
  b.format = studyFormatV4;
  b.build = '0.7.10';
  b.session = '713abced';
  for (const row of b.rounds)
    row.events = row.events.filter(
      (e) => !['confirmRequest', 'startRequest', 'enabledAccept'].includes(e[1]),
    );
  const old = summarizeStudy(b);
  assert.equal(old.rounds[0].trace, undefined);
  for (const distinct of [false, true]) assert.throws(() => mergeStudies([a, b], distinct), /重复/);
});
test('v5 界面读回、文本、命令行及合并一致，旧表来源保留', (t) => {
  const box = sandbox();
  t.after(() => box.remove());
  const data = [sheet('codex', 'retry', 'panel', 8), sheet('dsh', 'relay', 'manual', 9)];
  const files = data.map((s, i) => {
    const f = join(box.root, i + '.json');
    writeFileSync(f, JSON.stringify(s));
    return f;
  });
  const run = (...args) =>
    execFileSync(process.execPath, ['bin/agent-rolecast.mjs', 'compare', ...args], {
      encoding: 'utf8',
      windowsHide: true,
    });
  assert.deepEqual(JSON.parse(run('--merge', ...files)), mergeStudies(data));
  const view = verifySheets(
    data.map((s) => JSON.stringify(s)),
    data[0],
  );
  for (const [i, r] of view.entries()) {
    assert.equal(run('--text', files[i]).trim(), summaryText(r.report).trim());
    assert.equal(r.matched, i === 0);
  }
  assert.match(run('--text', files[0]), /本地阻止 · 未同意新尝试/);
  assert.match(run('--text', files[1]), /实际来源 B/);
});
test('原运行号恢复提示按实际请求、线程与缺口解释，分别列出审阅边界', () => {
  const d = {
    mode: 'dsh-worker',
    dsh: {
      allowed: 2,
      attempts: [
        { kind: 'first', sent: true },
        { kind: 'tool', sent: true },
      ],
    },
  };
  assert.match(
    recoveryMeter(d, { requestLimit: 2 }),
    /首次 1 次 \+ 工具续步 1 次，已达上限 2 次.*不重置/,
  );
  const c = {
    mode: 'codex-worker',
    codex: { threadId: 'B', cumulative: { totalTokens: 90 }, usage: { totalTokens: 12 } },
  };
  assert.match(
    recoveryMeter(c, { context: { reuse: { threadId: 'A', usage: { totalTokens: 100 } } } }),
    /100 Token.*90 Token.*不能跨线程/,
  );
  assert.match(recoveryMeter({ mode: c.mode, codex: { usage: c.codex.usage } }, {}), /待核对/);
  for (const reviewScope of ['facts', 'risk']) {
    const list = reviewChecklist({ task: { reviewScope } }, {});
    for (const k of ['不能证明', '最小补证步骤', '负责人决定'])
      assert.ok(list.some((x) => x.label === k));
    assert.equal(
      list.some((x) => x.label === '范围限制'),
      reviewScope === 'facts',
    );
  }
});
