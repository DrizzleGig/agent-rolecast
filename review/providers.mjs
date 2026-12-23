import { realpathSync, readFileSync, readdirSync, lstatSync } from 'node:fs';
import { join, dirname, resolve, relative, sep, isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { readJSON, ensure } from './json.mjs';
import { shape, str, array, choose } from '../dist/planner/schema.js';
import { delivery, assignments } from '../dist/planner/index.js';

export const fingerprint = (value) => createHash('sha256').update(value).digest('hex');
const roles = assignments.map((a) => a.id);
const key = /^[\p{L}\p{N}_.:@-]{1,120}$/u;
function directories(root) {
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory() && key.test(e.name))
      .map((e) => e.name)
      .sort()
      .slice(0, 256);
  } catch {
    return [];
  }
}
function inside(root, file) {
  const rel = relative(resolve(root), resolve(file));
  return rel && !isAbsolute(rel) && !rel.split(sep).includes('..');
}
const samePath = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
export function plain(file, max = 96 * 1024, installed = false) {
  const stat = lstatSync(file);
  ensure(
    stat.isFile() &&
      (installed || stat.nlink === 1) &&
      stat.size <= max &&
      samePath(resolve(realpathSync.native(file)), resolve(file)),
    'EXTENSION',
    '扩展文件过大、路径不安全或已变更',
  );
  const data = readFileSync(file);
  ensure(data.length <= max, 'EXTENSION', '扩展文件过大');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(data);
  ensure(!text.includes('\0'), 'EXTENSION', '扩展不支持二进制内容');
  return text;
}
function pluginTool(raw) {
  const m = shape(
    readJSON(raw),
    ['format', 'name', 'version', 'roles', 'description', 'rules'],
    '只读插件',
  );
  ensure(m.format === 'rolecast/check-v1', 'EXTENSION', '不支持此插件接口');
  const name = str(m.name, '插件名称', 70);
  const rules = shape(
    m.rules,
    ['required', 'forbidden', 'minChars', 'maxChars', 'noLinks', 'visibleChars'],
    '文本检查',
  );
  ensure(Object.keys(rules).length > 0, 'EXTENSION', '请指定检查规则');
  return {
    name,
    version: str(m.version, '插件版本', 40),
    roles: array(m.roles, '适用身份', (r) => choose(r, roles, '身份')),
    description: str(m.description, '用途', 300),
    rules: delivery({ format: 'text', ...rules }),
  };
}
function gist(line) {
  return line
    ?.trim()
    .replace(/^['"]|['"]$/g, '')
    .slice(0, 240);
}
export function skillText(text) {
  const head = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  const body = text.slice(head?.[0].length ?? 0).trim();
  ensure(body && Buffer.byteLength(body) <= 96 * 1024, 'EXTENSION', 'Skill 正文为空或过大');
  return {
    body,
    name: gist(head?.[1].match(/^name:[ \t]*(.+)$/m)?.[1]),
    description: gist(head?.[1].match(/^description:[ \t]*(.+)$/m)?.[1]),
  };
}
const bundled = [
  {
    name: '短文案检查',
    description: '检查非空、可见长度不超过 280 字并且不含链接。',
    roles: ['writer', 'outreach'],
    rules: { minChars: 1, maxChars: 280, visibleChars: true, noLinks: true },
  },
  {
    name: '文档结构检查',
    description: '检查文稿包含 Markdown 标题，至少有 12 个字符。',
    roles: ['editor', 'engineer'],
    rules: { required: ['# '], minChars: 12 },
  },
  {
    name: '证据检查',
    description: '检查审阅意见是否分列依据和未验证部分。',
    roles: ['reviewer', 'engineer'],
    rules: { required: ['依据', '未验证'] },
  },
];
export async function discoverCapabilities(host, options = {}) {
  const entries = new Map(),
    unavailable = [],
    notices = [];
  const home = options.userHome ?? homedir(),
    project = options.project ?? process.cwd();
  const add = (record, load) => {
    try {
      const raw = load();
      const { origin, plugin = '', source } = record;
      const tool = record.kind === 'tool' ? pluginTool(raw) : null;
      const parsed = tool ? null : skillText(raw);
      const name = tool?.name ?? record.name ?? parsed.name ?? record.fallback;
      ensure(
        typeof name === 'string' && name.length <= 120 && !/[\r\n]/.test(name),
        'EXTENSION',
        '无效能力名',
      );
      const identity = [host, origin, plugin, source, record.kind, name];
      const id = 'cap-' + fingerprint(JSON.stringify(identity)).slice(0, 32);
      const version = record.version ?? tool?.version ?? '';
      const hash = fingerprint(JSON.stringify([identity, version, raw]));
      const meta = {
        host,
        id,
        hash,
        version,
        name,
        origin,
        plugin,
        kind: record.kind,
        roles: tool?.roles ?? [],
        bytes: Buffer.byteLength(raw),
        description: tool?.description ?? parsed?.description ?? 'Skill 指令',
      };
      const get = () => {
        const current = load();
        ensure(
          fingerprint(JSON.stringify([identity, version, current])) === hash,
          'EXTENSION_CHANGED',
          '能力内容有变，请重新发现并核对 ' + name,
        );
        return tool ? { rules: tool.rules } : { body: skillText(current).body };
      };
      if (entries.has(id)) throw Error('ambiguous');
      entries.set(id, { meta, get });
    } catch (e) {
      if (e.code !== 'ENOENT')
        notices.push('跳过不可用的 ' + (record.name ?? record.fallback ?? record.plugin ?? '扩展'));
    }
  };
  const directory = (root, origin, plugin = '', version = '') => {
    for (const folder of directories(root)) {
      if (folder.startsWith('.')) continue;
      const file = join(root, folder, 'SKILL.md');
      add({ origin, plugin, kind: 'skill', source: root + '#' + folder, version, fallback: folder }, () =>
        plain(file, 96 * 1024, origin === 'plugin'),
      );
    }
  };
  const extension = (root, origin, plugin, version) => {
    add({ origin, plugin, version, source: root, kind: 'tool' }, () =>
      plain(join(root, 'rolecast.plugin.json'), 16384, origin === 'plugin'),
    );
  };
  for (const tool of bundled)
    add({ origin: 'builtin', plugin: 'Rolecast', source: tool.name, kind: 'tool' }, () =>
      JSON.stringify({ format: 'rolecast/check-v1', version: '1', ...tool }),
    );
  const local = join(
    options.home ?? process.env.ROLECAST_HOME ?? join(home, '.agent-rolecast'),
    'plugins',
  );
  for (const d of directories(local)) extension(join(local, d), 'user', d);
  if (host === 'codex') {
    try {
      const { connect } = await import('../codex/rpc.mjs');
      const rpc = connect(options);
      try {
        await rpc.initialize();
        const cwds = [project];
        const inventory = await rpc.request('plugin/installed', { cwds });
        const enabled = new Map();
        const codexHome =
          options.fixture?.env?.CODEX_HOME ?? process.env.CODEX_HOME ?? join(home, '.codex');
        for (const market of inventory.marketplaces)
          for (const p of market.plugins) {
            if (!p.installed) continue;
            if (!p.enabled || p.disabledReason) {
              unavailable.push({ name: p.name, reason: '宿主未启用' });
              continue;
            }
            enabled.set(p.id, p);
            // Use the installed version, never mutable marketplace sources or other cache versions.
            if (
              [market.name, p.name, p.localVersion].every(
                (s) =>
                  typeof s === 'string' && key.test(s) && s !== '.' && s !== '..' && !s.includes(':'),
              )
            ) {
              const root = join(codexHome, 'plugins', 'cache', market.name, p.name, p.localVersion);
              try {
                const pack = readJSON(
                  plain(join(root, '.codex-plugin', 'plugin.json'), 256 * 1024, true),
                );
                if (pack.name === p.name && pack.version === p.localVersion)
                  extension(root, 'plugin', p.id, p.localVersion);
              } catch {}
            }
          }
        const response = await rpc.request('skills/list', { cwds, forceReload: true });
        const found = new Set();
        for (const skill of response.data.flatMap((r) => r.skills)) {
          const plugin = skill.pluginId ?? '';
          const p = enabled.get(plugin);
          if (!skill.enabled || (plugin && !p)) {
            unavailable.push({ name: skill.name, reason: '宿主未启用' });
            continue;
          }
          if (!skill.path || !isAbsolute(skill.path) || !/[\\/]SKILL\.md$/i.test(skill.path)) continue;
          if (plugin) found.add(plugin);
          const origin = plugin
            ? 'plugin'
            : skill.scope === 'system'
              ? 'host'
              : inside(project, skill.path)
                ? 'project'
                : 'user';
          add(
            {
              origin,
              plugin,
              source: skill.path,
              version: p?.localVersion ?? p?.version ?? '',
              name: skill.name,
              kind: 'skill',
            },
            () => plain(skill.path, 96 * 1024, !!plugin),
          );
        }
        for (const [id, p] of enabled)
          if (!found.has(id) && ![...entries.values()].some((x) => x.meta.plugin === id))
            unavailable.push({ name: p.name, reason: '未暴露可隔离使用的 Skill 或检查接口' });
      } finally {
        await rpc.close();
      }
    } catch {
      notices.push('Codex 原生目录不可用，不能用缓存推断启用状态。');
    }
  } else {
    let dshHome = options.dshHome ?? process.env.DSH_HOME ?? join(home, '.dsh');
    try {
      dshHome = realpathSync.native(dshHome);
    } catch {}
    const profile = join(dshHome, 'profiles', 'desktop');
    const manifest = join(profile, 'package.json');
    let patch = '',
      disabled = new Set(),
      rows = [];
    try {
      patch = plain(join(profile, 'cordis.patch.yml'), 1024 * 1024);
    } catch (e) {
      if (e.code !== 'ENOENT') {
        notices.push('无法核实 DSH 的插件停用设置');
        return { entries, notices, unavailable };
      }
    }
    try {
      const { bundledSkills } = await import('../dsh/bundled.mjs');
      const inventory = await bundledSkills(patch);
      rows = inventory.rows;
      disabled = new Set(inventory.disabled);
    } catch {
      if (patch.trim()) {
        notices.push('无法核实 DSH 的插件停用设置，已暂停使用宿主能力。');
        return { entries, notices, unavailable };
      }
      notices.push('未能读取 DSH 自带的 Skill 资源。');
    }
    if (!disabled.has('skill-filesystem') && !disabled.has('@deepseek-ai/dsh-skill-filesystem')) {
      for (const root of [
        join(dshHome, 'skills'),
        join(options.agentsHome ?? process.env.DSH_AGENTS_HOME ?? join(home, '.agents'), 'skills'),
      ])
        directory(root, 'user');
      for (const root of ['.dsh', '.agents']) directory(join(project, root, 'skills'), 'project');
    }
    for (const row of rows) {
      if (disabled.has(row.plugin) || disabled.has(row.plugin.replace('@deepseek-ai/dsh-', ''))) continue;
      add(
        {
          source: row.name,
          kind: 'skill',
          origin: 'host',
          plugin: row.plugin,
          version: row.version,
          fallback: row.name,
        },
        () => row.text,
      );
    }
    try {
      const pkg = readJSON(plain(manifest, 512 * 1024));
      const bundles = pkg.dsh?.profile?.bundles ?? [];
      for (const name of Object.keys(pkg.dependencies ?? {})) {
        if (!/^(?:@[a-z0-9_-]+\/)?[a-z0-9][a-z0-9._-]*$/i.test(name)) continue;
        if (
          disabled.has(name) ||
          disabled.has(name.replace('@deepseek-ai/dsh-', '')) ||
          !Array.isArray(bundles) ||
          !bundles.includes(name)
        ) {
          unavailable.push({ name, reason: '桌面配置未启用或无法核实' });
          continue;
        }
        const root = join(profile, 'node_modules', name);
        const count = entries.size;
        try {
          const pack = readJSON(plain(join(root, 'package.json'), 512 * 1024, true));
          if (pack.name !== name) throw Error('name');
          const version = str(pack.version, '插件版本', 60);
          extension(root, 'plugin', name, version);
          directory(join(root, 'skills'), 'plugin', name, version);
          add(
            { origin: 'plugin', plugin: name, version, kind: 'skill', source: root, fallback: name },
            () => plain(join(root, 'skill', 'SKILL.md'), 96 * 1024, true),
          );
        } catch {}
        if (count === entries.size)
          unavailable.push({ name, reason: '未暴露可隔离使用的 Skill 或检查接口' });
      }
    } catch (e) {
      if (e.code !== 'ENOENT') notices.push('无法核实 DSH 桌面插件清单。');
    }
  }
  return { entries, notices: [...new Set(notices)], unavailable };
}
