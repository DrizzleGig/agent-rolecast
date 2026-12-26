import { teamItems, teamDraft } from './teams.mjs';
import { digest } from './contract.mjs';
import { observations } from './usage.mjs';

// Keep provenance out of the authorization contract, proposal hash and live deduplication key.
export function identifyTeam(e, draft, teamRef) {
  if (!e.roles.teamDir || !draft?.tasks?.[0]?.role?.startsWith('draft/studio-') || draft.tasks.length < 2)
    return;
  const input = structuredClone(draft);
  delete input.tasks[0].reads;
  delete input.tasks.at(-1).writes;
  delete input.tasks.at(-1).requiredFiles;
  const signature = digest({ roles: input.roles, tasks: input.tasks });
  const matches = teamItems(e.roles, e.capabilities).filter((t) => {
    if ((teamRef && t.id !== teamRef) || t.steps.length !== input.tasks.length) return false;
    try {
      const { roles, tasks } = teamDraft(e.roles, { role: t.id, title: input.goal }, e.capabilities);
      return digest({ roles, tasks }) === signature;
    } catch {
      return false;
    }
  });
  if (matches.length !== 1) return;
  const t = matches[0];
  return { ref: t.id, name: t.name, stamp: t.stamp };
}
export function outcomes(e) {
  return e.tx(() => {
    const groups = new Map(),
      classified = new Map();
    const labels = new Map(
      e
        .all("SELECT plan,detail FROM journal WHERE action='team-origin'")
        .map((x) => [x.plan, JSON.parse(x.detail)]),
    );
    const automatic = new Set(
      e.all("SELECT detail FROM journal WHERE action='auto-accept'").map((x) => JSON.parse(x.detail).run),
    );
    let unclassified = 0;
    for (const p of e.all('SELECT id,rev FROM plans ORDER BY rowid DESC')) {
      const tag = labels.get(p.id);
      if (!tag) {
        unclassified++;
        continue;
      }
      const doc = e.doc(p.id, p.rev);
      const host = doc.host.host;
      const live = doc.rows.some((r) => r.contract.mode !== 'mock-only');
      const key = JSON.stringify([tag.ref, tag.stamp, host, live]);
      const g = groups.get(key) ?? {
        ...tag,
        host,
        live,
        plans: 0,
        finished: 0,
        amended: 0,
        starts: 0,
        accepted: 0,
        automatic: 0,
        returned: 0,
        failed: 0,
        unknown: 0,
        firstPass: 0,
        decided: 0,
        measured: 0,
        tokens: 0,
        timed: 0,
        seconds: 0,
      };
      g.plans++;
      if (p.rev > 1) g.amended++;
      if (doc.rows.every((r) => e.status(doc, r).state === 'accepted')) g.finished++;
      groups.set(key, g);
      classified.set(p.id, g);
    }
    for (const r of observations(e)) {
      const g = classified.get(r.plan);
      if (!g || !r.started) continue;
      g.starts++;
      if (r.accepted) g.accepted++;
      if (automatic.has(r.id)) g.automatic++;
      if (r.feedback && r.feedback.reason !== 'pass') g.returned++;
      if (r.failed) g.failed++;
      if (r.unknown) g.unknown++;
      if (r.first && (r.accepted || r.failed)) {
        g.decided++;
        if (r.accepted) g.firstPass++;
      }
      if (r.coverage && !r.unknown) {
        g.measured++;
        g.tokens += r.tokens;
      }
      if (r.waitSeconds != null) {
        g.timed++;
        g.seconds += r.waitSeconds;
      }
    }
    return { unclassified, groups: [...groups.values()] };
  }, false);
}
