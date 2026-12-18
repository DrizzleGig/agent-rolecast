import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Engine } from '../review/engine.mjs';
import { example } from '../dist/planner/index.js';
export const session = 'local-interactive-review'.repeat(2);
export function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'rolecast-p2-'));
  const home = join(root, 'library'),
    project = join(root, 'work');
  mkdirSync(project);
  return {
    root,
    home,
    project,
    remove: () => rmSync(root, { recursive: true, force: true, maxRetries: 3 }),
  };
}
export function fixture(t, options = {}) {
  const temp = sandbox();
  const e = new Engine({ ...temp, ...options });
  t.after(() => {
    e.close();
    temp.remove();
  });
  const id = e.create({ draft: example(), host: 'codex' });
  return { e, id, ...temp };
}
export function authorize(e, id, ids = ['T1'], retry = false) {
  const v = e.view(id);
  const ticket = e.review(session, id, v.revision, ids);
  return e.confirm(session, ticket.key, ticket.seal, retry).permits.map((p) => p.id);
}
export function save(e, id, mutate) {
  const v = e.view(id);
  mutate(v.source);
  const proposal = e.revise(id, v.revision, v.source);
  return e.revise(id, v.revision, v.source, proposal.hash);
}
export function accept(e, id, permit, revision = 1) {
  const r = e.start(id, revision, permit);
  return e.accept(id, revision, r.id, r.resultHash);
}
