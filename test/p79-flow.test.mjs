import { test } from 'node:test';
import assert from 'node:assert/strict';
import pkg from '../package.json' with { type: 'json' };
import { nextWork, workHint, missingSources, receiptSignals } from '../panel/inspection.mjs';
import { materialLabel, schedule } from '../panel/lessons.mjs';
import { exportLabel } from '../panel/results.mjs';
import { summarizeStudy, studyFormatV3, studyBuild, mergeStudies } from '../panel/study.mjs';
import { verifySheets, summaryText } from '../panel/report.mjs';
import { sample } from './study-helpers.mjs';
test('P7.9 未决、待验收、退回优先于下游，已验收不再提示', () => {
  const pending = { id: 'C', state: 'pending', waiting: ['A', 'B'] };
  const rows = [pending, { id: 'B', state: 'completed' }, { id: 'A', state: 'unknown' }];
  assert.match(workHint(nextWork(rows)), /^A.*原运行号/);
  rows[2].state = 'accepted';
  assert.match(workHint(nextWork(rows)), /^B.*验收/);
  Object.assign(rows[1], { state: 'failed', run: { feedback: { reason: 'materials' } } });
  assert.match(workHint(nextWork(rows)), /^B.*补交/);
  rows[1].state = 'accepted';
  pending.waiting = [];
  assert.match(workHint(nextWork(rows)), /^C.*交接/);
  pending.state = 'accepted';
  assert.equal(workHint(nextWork(rows)), '');
});
test('P7.9 编号缺件、正文疑义和格式不符不混同', () => {
  const check = (text) =>
    receiptSignals({ acceptance: '须附编号 151、152、153，缺件退回补齐' }, { result: { text } });
  assert.deepEqual(missingSources(check('151、152、1530')), ['编号 153']);
  const found = check('151、152、153 内容有争议');
  assert.deepEqual(missingSources(found), []);
  assert.ok(found.every((x) => x.detail.includes('仍需核实')));
  assert.deepEqual(
    missingSources(receiptSignals({ acceptance: '一行，不附说明' }, { result: { text: '交付\n附注' } })),
    [],
  );
});
for (const host of ['codex', 'dsh']) {
  const sheet = () => ({
    ...sample(host, 'evidence', 'script', 1, 'panel', { baseline: 'blank', rotation: 0 }),
    format: studyFormatV3,
    build: studyBuild,
    session: '01abcd23',
  });
  test('P7.9 ' + host + ' 同一回执区分误验收、错原因、重复点击和正常补交', () => {
    const s = sheet(),
      e = s.rounds[2].events,
      pos = e.findIndex((x) => x[1] === 'return');
    e.splice(
      pos,
      0,
      ...['wrongAccept', 'wrongReturn', 'chooseMaterials', 'repeatSubmit'].map((key, i) => [
        e[pos - 1][0] + 10 + i,
        key,
        0,
      ]),
    );
    const t = summarizeStudy(s);
    assert.deepEqual(t.rounds[0].actions, {
      wrongAccept: 1,
      wrongReturn: 1,
      chooseMaterials: 1,
      repeatSubmit: 1,
      wrongHandoff: 0,
    });
    assert.equal(t.rounds[0].errors.disposition, 2);
    assert.equal(t.rounds[0].counts.returns, 1);
    assert.match(summaryText(t), /误点验收 1/);
    assert.match(summaryText(t), /处置受阻最多的单份回执.*B 第 1 份.*2 次/);
    e.splice(2, 0, [e[1][0] + 1, 'chooseMaterials', 0]);
    assert.throws(() => summarizeStudy(s));
  });
  test('P7.9 ' + host + ' 评测版本、原表读回与会话号不混淆', () => {
    const s = sheet();
    assert.equal(studyBuild, pkg.version);
    const parsed = verifySheets([JSON.stringify(s)], s);
    assert.equal(parsed[0].matched, true);
    assert.equal(verifySheets([JSON.stringify(s)], { ...s, session: 'abcdef99' })[0].matched, false);
    assert.match(exportLabel(s), new RegExp(host + '-' + studyBuild + '-evidence-blank-01abcd23'));
    assert.throws(() => summarizeStudy({ ...s, session: 'private/path' }));
    assert.throws(() => summarizeStudy({ ...s, build: 'other' }));
    assert.throws(() => mergeStudies([s, { ...s, session: 'abcdef99' }]));
    const round = schedule(s)[2];
    assert.equal(
      materialLabel(host, round),
      materialLabel(host, { ...round, method: 'manual', order: 2 }),
    );
    const [one, two] = s.rounds.slice(2);
    one.exposure = 'unknown';
    two.exposure = 'repeat';
    assert.equal(summarizeStudy(s).totals, null);
  });
}
