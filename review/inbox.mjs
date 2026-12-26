import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { library } from '../bin/library.mjs';
import { teamItems } from './teams.mjs';
import { resolveAssignment } from './studio.mjs';
import { shape } from '../dist/planner/schema.js';
import { parsePlan, plan, roleDraft } from '../dist/planner/index.js';
import { identity } from './storage.mjs';
import { CapabilityRegistry } from './capabilities.mjs';
import { readJSON, digest, ensure } from './contract.mjs';

export function inbox(options) {
  const host = options.dsh ? 'dsh' : 'codex';
  const who = identity(options.project, host + '-proposals');
  const lib = library({ home: options.home, project: who.logical });
  const caps = new CapabilityRegistry(
    options,
    lib.root,
    identity(options.project, 'rolecast-bindings-v1').scope,
    host,
  );
  const dir = join(lib.root, 'proposals-v1', who.scope);
  const file = (id) => {
    ensure(/^[0-9a-f]{64}$/.test(id), 'INPUT', '无效的草稿编号');
    return join(dir, id + '.json');
  };
  function read(id) {
    const path = file(id);
    ensure(statSync(path).size <= 1024 * 1024, 'INPUT', '草稿过大');
    const draft = readJSON(readFileSync(path, 'utf8'));
    parsePlan(draft);
    ensure(digest(draft) === id, 'INPUT', '草稿内容发生变化');
    return draft;
  }
  function list() {
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((f) => /^[0-9a-f]{64}\.json$/.test(f))
      .map((f) => ({ id: f.slice(0, -5), time: statSync(join(dir, f)).mtimeMs }))
      .sort((a, b) => b.time - a.time)
      .slice(0, 25)
      .flatMap((x) => {
        try {
          return [{ ...x, goal: read(x.id).goal }];
        } catch {
          return [];
        }
      });
  }
  function prepare(draft) {
    if (draft && Object.hasOwn(draft, 'assignment')) {
      ensure(Object.keys(draft).length === 1, 'INPUT', '按身份分工不能与其他草稿字段混用');
      const assignment = shape(draft.assignment, ['title', 'role'], '身份草稿');
      draft = resolveAssignment(lib, assignment, caps);
      const role = Object.keys(draft.roles)[0].slice('draft/'.length);
      const bindings = caps.defaults(host)[role];
      if (bindings) draft = roleDraft({ ...assignment, role, bindings });
    }
    const preview = plan(draft, host, (ref) => lib.load(ref));
    const json = JSON.stringify(draft);
    ensure(Buffer.byteLength(json) <= 1024 * 1024, 'INPUT', '草稿过大');
    const id = digest(draft);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!existsSync(file(id))) writeFileSync(file(id), json, { flag: 'wx', mode: 0o600 });
    read(id);
    return {
      id,
      project: who.logical,
      approved: false,
      mode: 'draft-only',
      rows: preview.rows.map((r) => ({
        id: r.id,
        role: r.ref,
        ...(r.role.card.bindings?.length
          ? { boundCount: r.role.card.bindings.filter((p) => p.host === host).length }
          : {}),
        model: r.route?.model,
        effort: r.route?.effort,
        blocked: r.errors,
      })),
    };
  }
  // The model can read just a redacted, last-viewed summary for a submitted draft.
  function publish(id, v) {
    if (!id || !existsSync(file(id))) return;
    const summary = {
      id,
      revision: v.revision,
      viewedAt: v.time,
      rows: v.rows.map((r) => ({
        id: r.id,
        state: r.state,
        expected: r.route,
        rerouted: !!r.run?.codex?.reroutes?.length,
        ...(host === 'dsh'
          ? { allowed: r.run?.dsh?.allowed ?? 0, blocked: !!r.run?.dsh?.deviation }
          : {}),
        ...(r.contract?.extensions
          ? {
              extensions: {
                bound: r.contract.extensions.items.length,
                skillsSent: r.run?.extensions?.skills?.length ?? 0,
                pluginCalls: r.run?.extensions?.calls?.length ?? 0,
                issues: r.run?.extensionIssues?.length ?? 0,
              },
            }
          : {}),
        actualEffort: null,
      })),
    };
    writeFileSync(file(id) + '.status', JSON.stringify(summary), { mode: 0o600 });
  }
  function status(id) {
    read(id);
    const path = file(id) + '.status';
    if (!existsSync(path)) return { id, state: 'awaiting-panel' };
    const data = readJSON(readFileSync(path, 'utf8'));
    ensure(data.id === id, 'INPUT', '草稿不匹配');
    return data;
  }
  return { read, list, prepare, status, publish, teams: () => teamItems(lib, caps) };
}
