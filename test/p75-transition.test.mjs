import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixture, authorize, accept } from './review-helpers.mjs';
import { offline, seed, manual } from './p71-helpers.mjs';
import { transition } from '../review/transition.mjs';
import { maintain } from '../bin/ledger.mjs';
import { Engine } from '../review/engine.mjs';
const check = (e, target = 'p7.4') => transition(e, target);
function setup(t) {
  const { e, id, root, project, home } = fixture(t);
  const from = join(root, 'backup'),
    out = join(root, 'copy'),
    ledger = e.dir;
  const backup = () => maintain('backup', { ledger, out: from });
  const rehearse = () => maintain('rehearse', { ledger, from, out });
  return { e, id, root, project, home, ledger, from, out, backup, rehearse };
}
test('P7.5 升级检查区分未用和过期，检查与备份均不改变许可', async (t) => {
  let now = Date.now();
  const { e, id, root } = fixture(t, { now: () => now });
  const [p] = authorize(e, id);
  const before = e.view(id);
  const r = check(e);
  assert.equal(r.canUpgrade, true);
  assert.equal(r.canRehearse, false);
  assert.equal(r.counts.validPermits, 1);
  const from = join(root, 'archive'),
    out = join(root, 'new');
  const ledger = e.dir;
  await maintain('backup', { ledger, out: from });
  assert.equal((await maintain('rehearse', { ledger, from, out })).allowed, false);
  assert.equal(existsSync(out), false);
  assert.deepEqual(e.view(id).approvals, before.approvals);
  assert.equal(e.view(id).rows[0].permit.id ?? e.view(id).rows[0].permit, p);
  now += 86400000;
  assert.equal(check(e).counts.expiredPermits, 1);
  assert.equal(check(e).canRehearse, true);
  assert.equal(e.host.count(), 0);
});
for (const [mode, issue] of [
  ['beforeSend', 'unresolved'],
  ['noReceipt', 'unresolved'],
  ['lostReceipt', 'unresolved'],
  ['normal', 'review'],
]) {
  test('P7.5 ' + mode + ' 保留原运行对账，禁止预演，无自动重发', async (t) => {
    const { e, id, out, backup, rehearse } = setup(t);
    const run = e.start(id, 1, authorize(e, id)[0], mode);
    const count = e.host.count();
    const b = await backup();
    assert.equal(b.report.canUpgrade, false);
    assert.equal(b.report.issues[0].kind, issue);
    assert.equal(b.report.issues[0].ref, run.id);
    const r = await rehearse();
    assert.equal(r.unchanged, true);
    assert.equal(r.allowed, false);
    assert.equal(existsSync(out), false);
    assert.equal(e.host.count(), count);
  });
}
test('P7.5 已验收可生成独立副本，原目录、备份和已有输出绝不覆盖', async (t) => {
  const { e, id, project, ledger, from, out, backup, rehearse } = setup(t);
  accept(e, id, authorize(e, id)[0]);
  const original = e.view(id);
  const b = await backup();
  assert.equal(b.report.counts.accepted, 1);
  assert.equal(b.verified, true);
  assert.equal(existsSync(join(from, 'review.sqlite')), false);
  assert.equal((await maintain('verify', { from })).verified, true);
  await assert.rejects(backup, /不会覆盖/);
  await assert.rejects(() => maintain('backup', { ledger, out: join(ledger, 'other') }), /不可写入/);
  await assert.rejects(
    () => maintain('rehearse', { ledger, from, out: join(from, 'other') }),
    /不可写入/,
  );
  assert.equal((await maintain('rehearse', { ledger, from })).copied, false);
  assert.equal((await rehearse()).copied, true);
  await assert.rejects(rehearse, /不会覆盖/);
  const replica = new Engine({ project, home: out });
  try {
    assert.notEqual(replica.dir, ledger);
    assert.deepEqual(replica.view(id).usage, original.usage);
    assert.deepEqual(replica.view(id).runs, original.runs);
    authorize(replica, id, ['T2']);
    assert.deepEqual(e.view(id).journal, original.journal);
  } finally {
    replica.close();
  }
});
test('P7.5 备份后的新尝试和不同项目分别阻断，原版用量仍可查', async (t) => {
  const { e, id, from, out, backup, rehearse } = setup(t);
  await backup();
  accept(e, id, authorize(e, id)[0]);
  const r = await rehearse();
  assert.equal(r.unchanged, false);
  assert.equal(r.newAttempts, 1);
  assert.equal(r.copied, false);
  assert.equal(existsSync(out), false);
  assert.equal(e.view(id).usage.length, 1);
  const other = fixture(t);
  await assert.rejects(() => maintain('rehearse', { ledger: other.e.dir, from, out }), /不属于/);
});
test('P7.5 计时未停先提示，仅编辑时间也能识别过期备份', async (t) => {
  const { e, id, backup, rehearse } = setup(t);
  await backup();
  e.clock(id, 1, { action: 'begin', phase: 'operation', key: 'local' });
  assert.equal(check(e).issues[0].kind, 'clock');
  e.clock(id, 1, { action: 'pause', key: 'local' });
  assert.equal(check(e).canRehearse, true);
  const r = await rehearse();
  assert.equal(r.newAttempts, 0);
  assert.equal(r.allowed, false);
});
test('P7.5 清单、文件摘要或额外日志异常均拒用', async (t) => {
  const { from, out, backup, rehearse } = setup(t);
  await backup();
  const f = join(from, 'manifest.json'),
    raw = readFileSync(f);
  writeFileSync(f, raw.toString().replace('backup-v1', 'backup-v0'));
  await assert.rejects(rehearse, /清单/);
  writeFileSync(f, raw);
  writeFileSync(join(from, 'receipts.snapshot-wal'), '');
  await assert.rejects(rehearse, /额外日志/);
  appendFileSync(join(from, 'review.snapshot'), 'bad');
  await assert.rejects(rehearse, /文件摘要/);
  assert.equal(existsSync(out), false);
});
test('P7.5 缺失或损坏的已验收回执不能通过检查', async (t) => {
  const { e, id, ledger } = setup(t);
  accept(e, id, authorize(e, id)[0]);
  const verify = () => maintain('check', { ledger });
  const db = e.host.db;
  db.exec("UPDATE deliveries SET receipt=json_set(receipt,'$.result.text','changed')");
  await assert.rejects(verify, /改变/);
  db.exec('DELETE FROM deliveries');
  await assert.rejects(verify, /缺少/);
});
test('P7.5 旧执行器不支持新交接语义，校验旧行和确认快照', (t) => {
  const { e, id } = fixture(t);
  assert.ok(check(e, 'p6.5').counts.unsupported > 0);
  assert.equal(check(e, 'p6.5').canRehearse, false);
  assert.equal(check(e, 'p7.4').canRehearse, true);
  assert.throws(() => check(e, 'latest'));
  authorize(e, id);
  e.sql("UPDATE tickets SET seal='broken'");
  assert.throws(() => check(e), /确认快照/);
});
test('P7.5 维护命令只读定位，目录选错不初始化空库，核对返回码', (t) => {
  const { e, project, home, root } = setup(t);
  const call = (...args) =>
    spawnSync(process.execPath, ['bin/agent-rolecast.mjs', 'ledger', ...args], {
      encoding: 'utf8',
      windowsHide: true,
    });
  const result = call('check', '--home', home, '--project', project, '--json');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).report.counts.plans, 1);
  assert.doesNotMatch(result.stdout, /rolecast-p2|leaseKey|instructions/);
  assert.equal(call('check', '--ledger', e.dir, '--target', 'p6.5').status, 1);
  const wrong = join(root, 'missing');
  assert.equal(call('check', '--home', wrong, '--project', project).status, 2);
  assert.equal(existsSync(wrong), false);
  assert.equal(call('check', '--project', project, '--ledger', e.dir).status, 2);
});
for (const host of ['codex', 'dsh'])
  test('P7.5 ' + host + ' 转移前校验许可、人工证据及配套回执，无宿主调用', async (t) => {
    const e = offline(t, host);
    const id = e.create({
      host,
      draft: {
        goal: 'PRIVATE_NOTE',
        tasks: [
          { id: 'X', title: '说明' },
          { id: 'Y', title: '核对', method: 'manual' },
        ],
      },
    });
    manual(e, id, 'Y', 'PRIVATE_FACT');
    seed(e, id);
    const ledger = e.dir;
    const from = join(e.options.root, 'backup');
    const b = await maintain('backup', { ledger, out: from });
    assert.equal(b.receiver, host);
    assert.equal(b.report.counts.accepted, 2);
    assert.equal(b.report.canRehearse, true);
    assert.doesNotMatch(JSON.stringify(b), /PRIVATE|offline|fixture/);
    assert.equal((await maintain('rehearse', { ledger, from })).allowed, true);
    e.host.db.exec("UPDATE receipts SET seal='bad'");
    await assert.rejects(() => maintain('check', { ledger }), /回执校验/);
  });
