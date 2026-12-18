import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { summarize } from '../dist/index.js';
import { checkCase, codexCases, dshCases } from '../p0/cases.mjs';

const load = (host) =>
  readFileSync(new URL('../docs/evidence/p0-' + host + '.json', import.meta.url), 'utf8');
const bundle = { codex: JSON.parse(load('codex')), dsh: JSON.parse(load('dsh')) };
test('archived evidence snapshots are from one run and omit fixture payloads', () => {
  assert.ok(bundle.codex.runId);
  assert.equal(bundle.codex.runId, bundle.dsh.runId);
  assert.doesNotMatch(
    JSON.stringify(bundle),
    /ROLECAST_(?:CHILD|MAIN|DONE|DENY)|local-fixture-only|Bearer |127\.0\.0\.1|https?:\/\/|[a-z]:\\\\/i,
  );
});
for (const [host, cases] of Object.entries({ codex: codexCases, dsh: dshCases })) {
  test(host + ' evidence replays every recorded case against the current assertions', () => {
    const report = bundle[host];
    assert.equal(report.host, host);
    assert.deepEqual(
      report.cases.map((c) => c.id),
      cases.map((c) => c.id),
    );
    for (const scenario of cases) {
      const snapshot = report.cases.find((c) => c.id === scenario.id);
      assert.deepEqual(snapshot.options, scenario.options);
      const events = snapshot.events.map((e) => ({ ...e, keys: report.keySets[e.keySet]?.split(',') }));
      const { expected, target } = checkCase(scenario, { ...snapshot, events });
      assert.deepEqual(snapshot.expected, expected);
      assert.deepEqual(
        snapshot.received.map((e) => e.seq),
        snapshot.received.map((_, i) => i + 1),
      );
      assert.deepEqual(snapshot.wire, {
        sequence: target.map((e) => e.seq),
        ...summarize(expected, target, target.length),
      });
    }
  });
}
