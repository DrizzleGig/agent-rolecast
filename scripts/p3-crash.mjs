// Only valid inside a fresh p0/process.mjs loopback fixture. Never reads a user login.
import { join } from 'node:path';
import { createCodexEngine } from '../codex/engine.mjs';
const [id, permit, phase] = process.argv.slice(2);
const e = await createCodexEngine({
  project: process.cwd(),
  home: join(process.env.HOME, 'ledger'),
  fixture: { cwd: process.cwd(), env: process.env },
});
if (phase === 'claim') {
  e.claim(id, 1, permit);
  process.exit(77);
}
if (phase === 'boundary') {
  const fence = e.fence.bind(e);
  e.fence = (...a) => {
    fence(...a);
    process.exit(77);
  };
}
if (phase === 'received') {
  e.finish = () => process.exit(77);
}
if (phase === 'sent') {
  const checkpoint = e.checkpoint.bind(e);
  e.checkpoint = (id, state) => {
    checkpoint(id, state);
    if (state.usage) process.exit(77);
  };
}
e.start(id, 1, permit);
await e.idle();
await e.shutdown();
process.exitCode = 1;
