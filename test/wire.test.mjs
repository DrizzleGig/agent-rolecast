import test from 'node:test';
import assert from 'node:assert/strict';
import { lab, route } from '../p0/wire.mjs';
import { approved as cx } from '../p0/codex.mjs';
import { approved as ds } from '../p0/dsh.mjs';

test('missing and contradictory thinking fields cannot imply an effort', () => {
  for (const candidate of [
    {},
    { thinking: { type: 'disabled' }, output_config: { effort: 'low' } },
    { thinking: { type: 'enabled' } },
    { output_config: { effort: 'low' } },
    { thinking: { type: 'enabled' }, output_config: { effort: 'off' } },
  ]) {
    assert.equal(route(candidate, 'messages').effort, null);
  }
  assert.equal(route({ thinking: { type: 'disabled' } }, 'messages').effort, 'off');
  assert.equal(route({ effort: 'low' }, 'responses').effort, null);
});

for (const [format, fixed, body] of [
  ['responses', cx, { model: cx.model, reasoning: { effort: 'low' } }],
  ['messages', ds, { model: ds.model, thinking: { type: 'enabled' }, output_config: { effort: 'low' } }],
]) {
  const post = (url, payload) =>
    fetch(url + '/v1/' + format, {
      method: 'POST',
      body: JSON.stringify(payload),
      headers: { authorization: 'Bearer fake-local-test-only' },
      signal: AbortSignal.timeout(2500),
    });
  test(format + ' relay rejects missing or wrong fields before upstream', async () => {
    const r = await lab(
      format,
      () => ({}),
      async (url) => {
        for (const payload of [{ model: fixed.model }, { ...body, model: 'other' }, {}]) {
          const response = await post(url, payload);
          assert.equal(response.status, 403);
          await response.text();
        }
        return {};
      },
      fixed,
    );
    assert.equal(r.gate.length, 3);
    assert.equal(r.received.length, 0);
  });
  test(format + ' relay forwards a matching request without auth or prompt retention', async () => {
    let auth;
    const r = await lab(
      format,
      ({ headers }) => {
        auth = headers.authorization;
        return {};
      },
      async (url) => {
        const response = await post(url, { ...body, input: 'private-fixture' });
        assert.equal(response.status, 200);
        await response.text();
        return {};
      },
      fixed,
    );
    assert.equal(r.gate[0].decision, 'allow');
    assert.equal(r.received.length, 1);
    assert.equal(auth, undefined);
    assert.doesNotMatch(JSON.stringify(r), /private-fixture|fake-local-test-only/);
  });
}
