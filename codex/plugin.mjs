import { parseArgs } from 'node:util';
import {
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  existsSync,
  copyFileSync,
  lstatSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { ensure } from '../review/contract.mjs';
import { identity } from '../review/storage.mjs';
import { discover } from './session.mjs';

const local = (path) => fileURLToPath(new URL(path, import.meta.url));
export function buildBundle({ project = process.cwd(), out, home }) {
  const who = identity(project, 'codex-proposals');
  const root = resolve(
    out ||
      join(
        home ?? process.env.ROLECAST_HOME ?? join(homedir(), '.agent-rolecast'),
        'codex-catalogs',
        who.scope.slice(0, 16),
      ),
  );
  const name = 'agent-rolecast',
    market = 'rolecast-' + who.scope.slice(0, 10),
    folder = join(root, 'plugins', name);
  const cli = local('../bin/agent-rolecast.mjs');
  const quote = (s) => {
    ensure(!/["$％%!\x60\r\n]/.test(s), 'PATH', '当前安装路径无法安全用于命令钩子');
    return '"' + s.replaceAll('\\', '/') + '"';
  };
  const command = quote(process.execPath) + ' ' + quote(local('hook.mjs'));
  const version = JSON.parse(readFileSync(local('../package.json'), 'utf8')).version;
  ensure(!existsSync(root), 'EXISTS', '输出目录已存在，请指定新的 --out 目录，原有插件保持不变');
  const write = (folder, filename, value) => {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    writeFileSync(join(folder, filename), JSON.stringify(value, null, 2) + '\n', {
      flag: 'wx',
      mode: 0o600,
    });
  };
  write(join(root, '.agents', 'plugins'), 'marketplace.json', {
    name: market,
    interface: { displayName: 'Rolecast · 本机分工' },
    plugins: [
      {
        name,
        source: { source: 'local', path: './plugins/' + name },
        policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
        category: 'Productivity',
      },
    ],
  });
  write(join(folder, '.codex-plugin'), 'plugin.json', {
    name,
    version,
    description: '准备项目分工，在 Rolecast 本地面板确认独立 Codex 工作线程。',
    skills: './skills/',
    hooks: './hooks/hooks.json',
    mcpServers: './.mcp.json',
    interface: { displayName: 'Agent Rolecast', shortDescription: '分工草稿、模型核对与中断状态' },
  });
  write(folder, '.mcp.json', {
    mcpServers: {
      rolecast: {
        command: process.execPath,
        args: [
          cli,
          'mcp',
          '--project',
          who.logical,
          '--binding',
          who.scope,
          ...(home ? ['--home', resolve(home)] : []),
        ],
      },
    },
  });
  write(join(folder, 'hooks'), 'hooks.json', {
    hooks: {
      PreToolUse: [
        {
          matcher: '^(collaboration[.]?)?spawn_agent$|^Agent$',
          hooks: [{ type: 'command', command, commandWindows: '& ' + command, timeout: 5 }],
        },
      ],
    },
  });
  const skill = join(folder, 'skills', name);
  mkdirSync(skill, { recursive: true });
  copyFileSync(local('skills/agent-rolecast/SKILL.md'), join(skill, 'SKILL.md'));
  return {
    marketplace: market,
    selector: name + '@' + market,
    path: root,
    project: who.logical,
    installed: false,
  };
}
export function roleSources(
  project,
  role,
  model,
  effort,
  codexHome = process.env.CODEX_HOME || join(homedir(), '.codex'),
) {
  ensure(/^[a-zA-Z0-9_-]{1,64}$/.test(role), 'ROLE', '无效的原生角色名');
  const rows = [];
  for (const dir of new Set([join(codexHome, 'agents'), join(project, '.codex', 'agents')])) {
    if (!existsSync(dir) || lstatSync(dir).isSymbolicLink()) continue;
    for (const f of readdirSync(dir).filter((f) => f.endsWith('.toml'))) {
      const path = join(dir, f),
        stat = lstatSync(path);
      if (!stat.isFile() || stat.size > 262144) continue;
      const text = readFileSync(path, 'utf8').split(/^\s*\[/m)[0];
      const get = (key) => {
        const m = text.match(
          new RegExp('^\\s*' + key + '\\s*=\\s*([\\x22\\x27])([a-zA-Z0-9._-]+)\\1\\s*(?:#.*)?$', 'm'),
        );
        return m?.[2] ?? null;
      };
      if ((get('name') ?? f.slice(0, -5)) !== role) continue;
      const result = (v, want) => ({
        value: v,
        status: v == null || !want ? 'unknown' : v === want ? 'match' : 'mismatch',
      });
      rows.push({
        path,
        model: result(get('model'), model),
        effort: result(get('model_reasoning_effort'), effort),
      });
    }
  }
  return {
    role,
    sources: rows,
    nativePermit: false,
    notice: '仅诊断常见角色文件中的显式字段。继承、其他来源及真实出站值未核实。受管线程不继承这些角色。',
  };
}
export async function pluginCommand(command, argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      project: { type: 'string' },
      out: { type: 'string' },
      home: { type: 'string' },
      role: { type: 'string' },
      model: { type: 'string' },
      effort: { type: 'string' },
    },
  });
  const project = resolve(values.project ?? process.cwd());
  if (command === 'codex-bundle')
    return console.log(JSON.stringify(buildBundle({ ...values, project }), null, 2));
  const profile = await discover();
  console.log(
    JSON.stringify(
      {
        project,
        version: profile.version,
        provider: profile.provider,
        accountScope: profile.account.slice(0, 12),
        models: profile.models,
        managed: '独立隔离工作线程',
        desktop: '未核实',
        native: values.role
          ? roleSources(project, values.role, values.model, values.effort)
          : '不持有真实许可',
      },
      null,
      2,
    ),
  );
}
