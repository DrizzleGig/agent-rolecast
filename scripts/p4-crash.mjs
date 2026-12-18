// Isolated loopback fixture. Exit at a real SQLite boundary without running finally.
import { DSHEngine } from '../dsh/engine.mjs';
const { config, profile, phase, id, p } = JSON.parse(process.argv[2]);
if (!config.fixture?.url?.startsWith('http://127.0.0.1:')) throw Error('fixture only');
const e = new DSHEngine(config, profile);
if (phase === 'claim') {
  e.claim(id, 1, p);
  process.exit(77);
}
if (phase === 'receipt') e.finish = () => process.exit(77);
if (phase === 'boundary' || phase === 'response') {
  const method = phase === 'boundary' ? 'fence' : 'checkpoint',
    base = e[method].bind(e);
  e[method] = (...args) => {
    const result = base(...args);
    if (phase === 'boundary' || args[1].attempts[0].status) process.exit(77);
    return result;
  };
}
e.start(id, 1, p);
await e.idle();
await e.shutdown();
process.exitCode = 1;
