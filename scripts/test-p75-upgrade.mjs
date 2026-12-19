import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isolated, repo } from '../p0/process.mjs';
import { Engine } from '../review/engine.mjs';
import { maintain } from '../bin/ledger.mjs';
import { accept, authorize, session } from '../test/review-helpers.mjs';
const legacy = [
  ...(process.argv.includes('--include-v712')
    ? [
        [
          'v0.7.12',
          'releases/0.7.12',
          'f057b31c8263a67133dcf5feec67656ee110a3b5401082433932726330da1257',
          'agent-rolecast-0.7.12.tgz',
        ],
      ]
    : []),
  ...(process.argv.includes('--include-v711')
    ? [
        [
          'v0.7.11',
          'releases/0.7.11',
          'fc965396b9c5a7757e3959fa10baa372e052a0652351ba1660ceb57e1811554e',
          'agent-rolecast-0.7.11.tgz',
        ],
      ]
    : []),
  ...(process.argv.includes('--include-v710')
    ? [
        [
          'v0.7.10',
          'releases/0.7.10',
          '3701cedd152aa02dc198d96a3bb64db7b9fc7c086330305adc6794d2e2bd244c',
          'agent-rolecast-0.7.10.tgz',
        ],
      ]
    : []),
  ...(process.argv.includes('--include-p79')
    ? [['p7.9', '.p79', 'f571233c0d24ce35ac528d6d8cdb3c941326747cf3c2fa79a688af2871dcd10d']]
    : []),
  ...(process.argv.includes('--include-p78')
    ? [['p7.8', '.p78', '86c29e7270028c3631eff2240b1dfc625cad0de2deddbbda827cda6769247b4f']]
    : []),
  ...(process.argv.includes('--include-p77')
    ? [['p7.7', '.p77', 'e41e2a2e8a559cc2480418019f2c32ecef655aceeaf9dd733923902eb9c93e2f']]
    : []),
  ...(process.argv.includes('--include-p76')
    ? [['p7.6', '.p76', 'a469cf6d704e80f999e63185c2f66421f4860ad7b1f760d242fa16cd06a831e7']]
    : []),
  ...(process.argv.includes('--include-p75')
    ? [['p7.5', '.p75', 'fe3c0ad219238ec74103f8ed80bf7ceb9fdf6f61b43957e227ba9721e2268c37']]
    : []),
  ['p6.0', '.p6', 'a22723b3c5291c95133fead03e4a7a89c10d608381ea5d461cfa55cc5a7b6d19'],
  ['p6.5', '.p65', '52eeabae480085292bcc767e89645234a16db0cfea3b076d6810f5df87502338'],
  ['p7.1', '.p71', '7f06b3ee3d5d69cf76b19adf5057e2dfcd06ac6cc7e9b0d14244b70b07385db1'],
  ['p7.3', 'releases/0.0.1-p7.3', '7e91bb11f778003ce5d272d3379f8a922fab16aa82d51f1a71043fcfe7f000df'],
  ['p7.4', '.p74', 'ee9a82c6d65db2a36ce2d48a01e0cd0a6009032d8b814c32c9935c3b70c453b1'],
];
const snapshot = (v) => [
  v.revision,
  v.tick,
  v.rows.map((x) => [x.state, x.stamp, x.permit]),
  v.approvals,
  v.runs,
  v.journal,
];
for (const [target, folder, sha, filename = 'agent-rolecast-0.0.1-' + target + '.tgz'] of legacy) {
  const file = join(repo, folder, filename);
  assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'), sha);
  await isolated('p75-upgrade', async ({ cwd, home, env }) => {
    execFileSync('tar', ['-xzf', file, '-C', home], { env, windowsHide: true });
    const v712 = target === 'v0.7.12';
    if (v712) {
      const old = await import(pathToFileURL(join(home, 'package', 'panel', 'study.mjs')));
      const { sheet } = await import('../test/p711-sheet.mjs');
      const current = await import('../panel/study.mjs');
      for (const host of ['codex', 'dsh'])
        for (const course of ['mixed', 'retry', 'relay']) {
          for (const format of [current.studyFormatV5, current.studyFormatV6]) {
            const raw = sheet(host, course, 'panel', 8, format);
            assert.deepEqual(current.summarizeStudy(raw), old.summarizeStudy(raw));
          }
          assert.throws(() => old.summarizeStudy(sheet(host, course, 'panel', 8, current.studyFormatV7)));
        }
      console.log('PASS v0.7.12 双宿主 v5/v6 逐字段一致，旧版拒绝 v7');
    }
    if (target === 'v0.7.11') {
      const old = await import(pathToFileURL(join(home, 'package', 'panel', 'study.mjs')));
      const { sheet } = await import('../test/p711-sheet.mjs');
      const { summarizeStudy, studyFormatV6 } = await import('../panel/study.mjs');
      for (const host of ['codex', 'dsh'])
        for (const course of ['retry', 'relay', 'mixed']) {
          const data = sheet(host, course, 'panel', 8);
          if (course === 'retry') {
            const events = data.rounds[2].events,
              at = events.findIndex(([, k]) => k === 'return');
            events.splice(at, 0, [events[at][0] - 20, 'wrongReturn', 0]);
          }
          const { legacyCorrection, ...result } = summarizeStudy(data);
          assert.deepEqual(result, old.summarizeStudy(data));
          assert.equal(legacyCorrection.wrongReason, Number(course === 'retry'));
          assert.throws(() => old.summarizeStudy(sheet(host, course, 'panel', 8, studyFormatV6)));
        }
      console.log('PASS v0.7.11 原包双宿主 v5 原读数一致，校正另列，拒绝 v6');
    }
    if (target === 'p7.8') {
      const old = await import(pathToFileURL(join(home, 'package', 'panel', 'study.mjs')));
      const { sample } = await import('../test/study-helpers.mjs');
      const { summarizeStudy } = await import('../panel/study.mjs');
      for (const host of ['codex', 'dsh'])
        for (const baseline of ['reuse', 'blank', 'audit']) {
          const data = sample(host, baseline === 'audit' ? 'audit' : 'all', 'script', 1, 'panel', {
            baseline,
            rotation: baseline === 'audit' ? 0 : 3,
          });
          const before = old.summarizeStudy(data),
            after = summarizeStudy(data);
          for (const key of Object.keys(before)) assert.deepEqual(after[key], before[key]);
          assert.throws(() =>
            old.summarizeStudy({ ...data, format: 'agent-rolecast/panel-evaluation-v3' }),
          );
        }
      console.log('PASS p7.8 双宿主 v2 原包兼容读数一致，拒绝 v3');
    }
    if (target === 'p7.7') {
      const old = await import(pathToFileURL(join(home, 'package', 'panel', 'study.mjs')));
      const { sample } = await import('../test/study-helpers.mjs');
      const { summarizeStudy } = await import('../panel/study.mjs');
      for (const host of ['codex', 'dsh'])
        for (const course of ['all', 'audit']) {
          const data = sample(host, course);
          const before = old.summarizeStudy(data),
            after = summarizeStudy(data);
          assert.deepEqual(
            after.rounds.map(({ intervals, ...r }) => r),
            before.rounds,
          );
          assert.throws(() =>
            old.summarizeStudy(
              sample(host, 'all', 'script', 0, 'manual', { baseline: 'reuse', rotation: 3 }),
            ),
          );
        }
      console.log('PASS p7.7 双宿主 v1 原包复算逐轮一致，拒绝 v2');
    }
    const { Engine: Legacy } = await import(pathToFileURL(join(home, 'package', 'review', 'engine.mjs')));

    if (v712 || target === 'v0.7.10' || target === 'v0.7.11') {
      const upgraded = v712 || target === 'v0.7.11';
      const expectedFormat = v712 ? 10 : upgraded ? 9 : 8;
      const rule = {
        evidenceRecords: [
          {
            id: 'V4',
            mode: v712 ? 'respond' : 'provide',
            ...(upgraded ? { check: { kind: 'result', subject: '重放检查', expect: '通过' } } : {}),
          },
        ],
      };
      for (const host of ['codex', 'dsh']) {
        const { offline, permit, seed } = await import('../test/p71-helpers.mjs');
        let cleanup;
        const managed = offline(
          {
            after(fn) {
              cleanup = fn;
            },
          },
          host,
        );
        const OldHost = await import(pathToFileURL(join(home, 'package', host, 'engine.mjs')));
        const oldWorker = new (host === 'codex' ? OldHost.CodexEngine : OldHost.DSHEngine)(
          managed.options,
          managed.profile,
        );
        let sends = 0;
        oldWorker.dispatch = () => {
          sends++;
        };
        try {
          const id = managed.create({
            host,
            draft: {
              goal: '受管证据',
              tasks: ['X', 'Y', 'Z'].map((id) => ({
                id,
                title: '核对',
                delivery: upgraded && id === 'Y' ? { requirePass: true } : rule,
              })),
            },
          });
          const granted = permit(managed, id),
            claim = managed.claim(id, 1, permit(managed, id, 'Y'));
          const q = managed.review(session, id, 1, ['Z']),
            before = snapshot(managed.view(id));
          const stale = { code: 'PLAN_STALE' };
          assert.throws(() => oldWorker.confirm(session, q.key, q.seal, false, true), stale);
          assert.throws(() => oldWorker.start(id, 1, granted), stale);
          assert.throws(() => oldWorker.validateClaim(claim.id, claim.key), stale);
          assert.equal(sends, 0);
          assert.deepEqual(snapshot(managed.view(id)), before);
          console.log('PASS', host, '受管旧执行器不接受格式 ' + expectedFormat + '，派遣 0');
          if (v712) {
            const saved = oldWorker.create({
              host,
              draft: { goal: '旧版受管交付', tasks: [{ id: 'X', title: '核对清单', delivery: rule }] },
            });
            seed(oldWorker, saved, 110, {}, 'V4｜已提供｜重放检查=通过');
            const prior = oldWorker.view(saved);
            const input = prior.source;
            input.draft.tasks.push({ id: 'Y', title: '单独检查', delivery: rule });
            const proposed = managed.revise(saved, 1, input);
            assert.equal(proposed.doc.rows[0].stamp, prior.rows[0].stamp);
            assert.equal(proposed.doc.rows[1].contract.format, 10);
            managed.revise(saved, 1, input, proposed.hash);
            assert.equal(managed.view(saved).rows[0].state, 'accepted');
            assert.equal(sends, 0);
            console.log('PASS', host, '受管格式 9 已验收原印章保留，同计划新增工作单使用格式 10');
          }
        } finally {
          oldWorker.close();
          cleanup();
        }
        const opt = { home: join(home, 'rules8-' + host), project: cwd };
        const e = new Engine(opt),
          old = new Legacy(opt);
        try {
          const id = e.create({
            host,
            draft: {
              goal: '检查格式',
              tasks: ['A', 'B', 'C', 'M', 'D'].map((id) => ({
                id,
                title: '核对' + id,
                ...(id === 'M' ? { method: 'manual' } : {}),
                delivery: upgraded && id === 'Y' ? { requirePass: true } : rule,
              })),
            },
          });
          assert.equal(e.view(id).rows[0].contract.format, expectedFormat);
          const [a, b, d] = authorize(e, id, ['A', 'B', 'D']);
          const r = e.start(id, 1, b),
            claim = e.claim(id, 1, d);
          const ticket = e.review(session, id, 1, ['C']);
          const before = snapshot(e.view(id));
          const stale = { code: 'PLAN_STALE' };
          assert.throws(() => old.review(session, id, 1, ['C']), stale);
          assert.throws(() => old.confirm(session, ticket.key, ticket.seal), stale);
          assert.throws(() => old.claim(id, 1, a), stale);
          assert.throws(() => old.start(id, 1, a), stale);
          assert.throws(() => old.deliver(claim.id, claim.key), stale);
          for (const feedback of [undefined, { reason: 'pass', severe: false }])
            assert.throws(
              () => old.accept(id, 1, r.id, r.resultHash, feedback),
              /evidenceRecords|交付规范|记录约定|assurance/,
            );
          assert.throws(
            () =>
              old.acceptManual(
                id,
                1,
                'M',
                e.view(id).rows[3].stamp,
                { type: 'accepted-facts', text: 'V4' },
                true,
              ),
            /evidenceRecords|交付规范|记录约定|assurance/,
          );
          assert.deepEqual(snapshot(e.view(id)), before);
          assert.throws(() => e.accept(id, 1, r.id, r.resultHash), { code: 'DELIVERY' });
          if (v712) {
            const oldId = old.create({
              host,
              draft: {
                goal: '旧约定',
                tasks: [
                  { id: 'X', title: '已验收', method: 'manual', delivery: rule },
                  { id: 'Y', title: '待处理', delivery: { requirePass: true } },
                ],
              },
            });
            const prior = old.view(oldId);
            assert.equal(prior.rows[0].contract.format, 9);
            old.acceptManual(
              oldId,
              1,
              'X',
              prior.rows[0].stamp,
              { type: 'accepted-facts', text: 'V4｜无记录｜原因=尚未取得授权' },
              true,
            );
            const existing = e.view(oldId);
            assert.equal(existing.rows[0].state, 'accepted');
            const revise = e.revise(oldId, 1, existing.source);
            assert.equal(revise.doc.rows[0].stamp, prior.rows[0].stamp);
            assert.equal(revise.doc.rows[1].contract.format, 10);
            e.revise(oldId, 1, existing.source, revise.hash);
            assert.equal(e.view(oldId).rows[0].state, 'accepted');
            assert.throws(() => old.review(session, oldId, 2, ['Y']), stale);
          }
          const prior = old.create({
            host,
            draft: {
              goal: '只核对编号',
              tasks: [
                {
                  id: 'X',
                  title: '核实',
                  delivery: upgraded
                    ? { evidenceRecords: [{ id: 'V4', mode: 'advisory' }] }
                    : { evidenceIds: { advisory: ['X'] } },
                },
              ],
            },
          });
          const permit = authorize(old, prior, ['X'])[0],
            view = old.view(prior);
          assert.deepEqual(snapshot(e.view(prior)), snapshot(view));
          const priorRun = e.start(prior, 1, permit);
          assert.equal(old.accept(prior, 1, priorRun.id, priorRun.resultHash).state, 'accepted');
          assert.equal(e.view(prior).rows[0].state, 'accepted');
          console.log(
            'PASS',
            host,
            target +
              ' 无法签发、领取、发送、验收格式 ' +
              expectedFormat +
              '，账本快照未变。旧格式许可双向可用',
          );
        } finally {
          old.close();
          e.close();
        }
      }
    }
    if (target === 'p7.9') {
      const old = await import(pathToFileURL(join(home, 'package', 'panel', 'study.mjs')));
      const { sample } = await import('../test/study-helpers.mjs');
      const current = await import('../panel/study.mjs');
      for (const host of ['codex', 'dsh']) {
        for (const bank of [2, 4, 5]) {
          const raw = {
            ...sample(host, 'all', 'script', 0, 'manual', { bank, baseline: 'blank', rotation: 2 }),
            format: old.studyFormatV3,
            build: old.studyBuild,
            session: 'fedcba98',
          };
          assert.deepEqual(current.summarizeStudy(raw), old.summarizeStudy(raw));
          assert.throws(() =>
            old.summarizeStudy({ ...raw, format: 'agent-rolecast/panel-evaluation-v4' }),
          );
        }
        const opt = { home: join(home, 'new-rules-' + host), project: cwd };
        let e = new Engine(opt);
        try {
          const id = e.create({
            host,
            draft: {
              goal: '必需证据',
              tasks: ['A', 'B'].map((id) => ({
                id,
                title: '核对' + id,
                delivery: { format: 'text', evidenceIds: { required: ['001'] } },
              })),
            },
          });
          const [a, b] = authorize(e, id, ['A', 'B']);
          const run = e.start(id, 1, b);
          assert.equal(run.check.ok, false);
          e.close();
          e = new Legacy(opt);
          assert.throws(() => e.claim(id, 1, a), { code: 'PLAN_STALE' });
          assert.throws(
            () => e.accept(id, 1, run.id, run.resultHash),
            /evidenceIds|不支持|未知|交付规范/,
          );
          e.close();
          e = new Engine(opt);
          assert.equal(e.view(id).runs.length, 1);
          assert.equal(e.view(id).rows[1].state, 'completed');
          assert.throws(() => e.accept(id, 1, run.id, run.resultHash), { code: 'DELIVERY' });
          assert.equal(e.start(id, 1, a).state, 'completed');
        } finally {
          if (e.db.isOpen) e.close();
        }
      }
      console.log('PASS P7.9 双宿主 v3 原表一致，旧版拒领格式 7 许可，拒绝忽略新规则验收');
    }
    const options = { home: join(home, 'original'), project: cwd };
    const from = join(home, 'backup'),
      out = join(home, 'isolated');
    let e = new Legacy(options);
    try {
      const id = e.create({
        host: 'codex',
        draft: { goal: '旧版验收记录', tasks: [{ id: 'X', title: '说明' }] },
      });
      accept(e, id, authorize(e, id, ['X'])[0]);
      const ledger = e.dir;
      const before = snapshot(e.view(id));
      e.close();
      const b = await maintain('backup', { target, ledger, out: from });
      assert.equal(b.report.counts.accepted, 1);
      assert.equal(b.report.canRehearse, true, JSON.stringify(b.report.issues));
      assert.equal((await maintain('verify', { target, from })).verified, true);
      const preview = await maintain('rehearse', { target, ledger, from });
      assert.equal(preview.allowed, true);
      assert.equal(preview.copied, false);
      assert.equal((await maintain('rehearse', { target, ledger, from, out })).copied, true);
      e = new Legacy({ ...options, home: out });
      assert.deepEqual(snapshot(e.view(id)), before);
      e.close();
      e = new Engine(options);
      assert.deepEqual(snapshot(e.view(id)), before);
      e.create({ host: 'dsh', draft: { goal: '升级后新增', tasks: [{ id: 'Y', title: '验收' }] } });
      e.close();
      const stale = join(home, 'stale');
      const refused = await maintain('rehearse', { target, ledger, from, out: stale });
      assert.equal(refused.allowed, false);
      assert.equal(existsSync(stale), false);
      console.log('PASS', target, '原包创建 → 本版备份、预演 → 原包读副本 → 新版读原件并阻止过期回退');
    } finally {
      if (e.db.isOpen) e.close();
    }
  });
}
