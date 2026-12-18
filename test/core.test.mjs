import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { compare, pin, summarize, summarizeReceipts } from '../dist/index.js';

const approved = pin({ provider: 'rolecast-local', model: 'gpt-6.2-sol', effort: 'low' });

test('snapshot is independent, immutable, and limited to three native fields', () => {
  const input = { ...approved, debug: 'untrusted' };
  const fixed = pin(input);
  input.effort = 'max';
  assert.deepEqual(fixed, approved);
  assert.throws(() => {
    fixed.effort = 'max';
  }, TypeError);
});

test('approval must be explicit, own and well formed', () => {
  for (const invalid of [
    '',
    null,
    undefined,
    false,
    0,
    ' low',
    'low\n',
    'Auto',
    'default',
    'inherit',
    '*',
    'a\0b',
  ]) {
    assert.throws(() => pin({ ...approved, effort: invalid }));
  }
  assert.throws(() => pin(Object.create(approved)));
  assert.throws(() => pin([]));
});

test('other models, providers and both upward and downward effort changes are denied', () => {
  assert.equal(compare(approved, approved).decision, 'allow');
  for (const patch of [
    { provider: 'other' },
    { model: 'gpt-6.3-astra' },
    { effort: 'max' },
    { effort: 'LOW' },
    { effort: 'off' },
  ]) {
    assert.equal(compare(approved, { ...approved, ...patch }).decision, 'deny');
    assert.equal(compare({ ...approved, ...patch }, approved).decision, 'deny');
  }
});

test('missing evidence stays unknown, a mismatched model remains visible', () => {
  const value = compare(approved, { model: 'other' });
  assert.equal(value.decision, 'deny');
  assert.deepEqual(value.fields, { provider: 'unknown', model: 'mismatch', effort: 'unknown' });
  assert.equal(compare(approved, null).decision, 'deny');
});

test('scope with zero, unknown, or partial coverage never verifies all attempts', () => {
  for (const [seen, total] of [
    [[], 0],
    [[approved], null],
    [[approved], 2],
  ]) {
    assert.equal(summarize(approved, seen, total).status.model, 'unknown');
  }
  assert.throws(() => summarize(approved, [approved], 0));
  const a = summarize(approved, [approved, { ...approved, effort: null }], 2);
  assert.equal(a.status.model, 'match');
  assert.equal(a.status.effort, 'unknown');
  assert.equal(summarize(approved, [{ ...approved, effort: 'max' }], null).status.effort, 'mismatch');
});

test('replay after restart cannot fill a missing receipt, contradictory IDs fail closed', () => {
  const row = { id: '1', observed: approved };
  const replay = JSON.parse(JSON.stringify([row, row]));
  assert.equal(summarizeReceipts(approved, replay, 2).seen, 1);
  assert.equal(summarizeReceipts(approved, replay, 2).status.model, 'unknown');
  assert.equal(summarizeReceipts(approved, [...replay, { ...row, id: '2' }], 2).status.effort, 'match');
  assert.throws(() => summarizeReceipts(approved, [row, { id: '1', observed: null }], null));
  assert.throws(() => summarizeReceipts(approved, [{ ...row, id: '' }], 1));
});

test('CLI separates match, denial, and invalid approvals without echoing secrets', () => {
  function check(data) {
    return spawnSync(process.execPath, ['bin/agent-rolecast.mjs', 'check'], {
      encoding: 'utf8',
      windowsHide: true,
      input: JSON.stringify(data),
    });
  }
  assert.equal(check({ approved, observed: approved }).status, 0);
  const denied = check({ approved, observed: { ...approved, effort: 'max', secret: 'do-not-print' } });
  assert.equal(denied.status, 1);
  assert.equal(JSON.parse(denied.stdout).fields.effort, 'mismatch');
  assert.doesNotMatch(denied.stdout + denied.stderr, /do-not-print/);
  assert.equal(check({ approved: null }).status, 2);
});
