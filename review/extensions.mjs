import { homedir } from 'node:os';
import { join } from 'node:path';
import { lstatSync, readdirSync } from 'node:fs';
import { assignments } from '../dist/planner/index.js';

// Explicit lookup, restricted to names in the built-in role directory. A cache
// hit does not prove installation, enablement or permission in a worker.
function kind(path, dir = true) {
  try {
    const stat = lstatSync(path);
    return dir ? stat.isDirectory() : stat.isFile();
  } catch {
    return false;
  }
}
function children(path) {
  try {
    return readdirSync(path, { withFileTypes: true })
      .filter((x) => x.isDirectory())
      .map((x) => x.name);
  } catch {
    return [];
  }
}
export function extensionHints(home = homedir(), codex = process.env.CODEX_HOME || join(home, '.codex')) {
  const names = [...new Set(assignments.flatMap((item) => [...item.related]))];
  const cache = join(codex, 'plugins', 'cache');
  const registries = children(cache);
  const roots = [join(codex, 'skills'), join(home, '.agents', 'skills')];
  const result = {};
  for (const name of names) {
    if (roots.some((dir) => kind(join(dir, name)) && kind(join(dir, name, 'SKILL.md'), false)))
      result[name] = 'Skill';
    else if (
      registries.some(
        (registry) => kind(join(cache, registry, name)) && children(join(cache, registry, name)).length,
      )
    )
      result[name] = '插件缓存';
  }
  return result;
}
