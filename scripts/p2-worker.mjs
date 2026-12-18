// Test worker. No live adapter or approval entry. The parent has already issued the permit.
import { Engine } from '../review/engine.mjs';
const [home, project, id, permit, mode] = process.argv.slice(2);
const e = new Engine({ home, project });
process.send('ready');
process.once('message', () => {
  try {
    if (mode === 'race' || mode === 'occupy') {
      const run = e.start(id, 1, permit, mode === 'occupy' ? 'interruptible' : 'normal');
      process.send({ run: run.id, state: run.state });
    } else {
      if (mode === 'unclaimed') process.exit(79);
      const claim = e.claim(id, 1, permit);
      if (mode === 'claimed') process.exit(79);
      const { envelope, scenario } = e.reserveSend(claim.id, claim.key);
      if (mode === 'boundary') process.exit(79);
      e.host.send(envelope, scenario);
      if (mode === 'unrecorded') process.exit(79);
      throw Error('unknown worker mode');
    }
  } catch (e) {
    process.send({ error: e.code ?? e.message });
  } finally {
    e.close();
    process.disconnect();
  }
});
