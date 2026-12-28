import { readFileSync, existsSync, statSync, realpathSync, accessSync, constants } from 'node:fs';
import { homedir } from 'node:os';
import { parseArgs } from 'node:util';
import { resolve, join, dirname, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bin, executable, install, desktop } from '../dsh/install.mjs';
import { spawnSync } from 'node:child_process';
import { codexCompatibility } from '../codex/versions.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const dir = (p) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};
const codex = process.platform === 'win32' ? 'codex.exe' : 'codex';
const canRead = (path) => {
  try {
    accessSync(path, constants.R_OK);
    return true;
  } catch {
    return false;
  }
};
function writable(path) {
  let current = path;
  while (!existsSync(current)) {
    if (dirname(current) === current) return false;
    current = dirname(current);
  }
  try {
    accessSync(current, constants.W_OK);
    return dir(current);
  } catch {
    return false;
  }
}
export async function doctor(args) {
  const { values } = parseArgs({
    args,
    options: { json: { type: 'boolean' }, home: { type: 'string' }, project: { type: 'string' } },
  });
  const project = resolve(values.project ?? process.cwd()),
    home = resolve(values.home || process.env.ROLECAST_HOME || join(homedir(), '.agent-rolecast'));
  const results = [];
  const check = (id, label, ok, advice, optional = false) =>
    results.push({
      id,
      label,
      status: ok ? 'ok' : optional ? 'notice' : 'error',
      ...(ok ? {} : { advice }),
    });
  const pkg = read(join(root, 'package.json'));
  check(
    'node',
    'Node.js ' + process.version,
    Number(process.versions.node.split('.')[0]) >= 24,
    '请安装 Node.js 24 或更高版本',
  );
  const sqlite = await import('node:sqlite').then(
    (m) => !!m.DatabaseSync,
    () => false,
  );
  check('sqlite', 'SQLite', sqlite, '请使用带 node:sqlite 的 Node.js');
  const files = [
    'dist/index.js',
    'dist/planner/index.js',
    'dist/studio.html',
    'review/server.mjs',
    'review/dispatch.mjs',
    'review/extensions.mjs',
    'review/capabilities.mjs',
    'review/providers.mjs',
    'review/studio.mjs',
    'review/teams.mjs',
    'review/rework.mjs',
    'review/transfer.mjs',
    'panel/console.mjs',
    'panel/pilot.mjs',
    'panel/learning.mjs',
    'panel/learning.css',
    'review/learning.mjs',
    'review/planning.mjs',
    'review/adviser.mjs',
    'review/memory.mjs',
    'panel/change-sets.mjs',
    'panel/change-sets.css',
    'review/change-sets.mjs',
    'review/project-checks.mjs',
    'review/hunks.mjs',
    'review/repair-cycles.mjs',
    'panel/project-flow.mjs',
    'panel/project-flow.css',
    'review/project-flow.mjs',
    'review/project-files.mjs',
    'review/output-archive.mjs',
    'panel/outputs.mjs',
    'panel/outputs.css',
    'panel/output-text.mjs',
    'review/outputs.mjs',
    'panel/workbench.mjs',
    'panel/workbench.css',
    'panel/governance.mjs',
    'panel/governance.css',
    'panel/memory.mjs',
    'panel/memory.css',
    'panel/conversation.mjs',
    'panel/conversation.css',
    'panel/dialogue.mjs',
    'panel/planning.mjs',
    'panel/planning.css',
    'panel/pilot.css',
    'review/autopilot.mjs',
    'review/outcomes.mjs',
    'panel/console.css',
    'review/workflow.mjs',
    'panel/teams.mjs',
    'panel/teams.css',
    'panel/studio.mjs',
    'panel/studio.css',
    'dsh/bundled.mjs',
    'panel/capabilities.mjs',
    'dist/planner/assignments.js',
    'dist/planner/match.js',
    'panel/roles.mjs',
    'review/proof.mjs',
    'codex/versions.mjs',
    'review/budget.mjs',
    'review/work.mjs',
    'review/inbox.mjs',
    'review/recovery.mjs',
    'panel/exercise.mjs',
    'panel/lessons.mjs',
    'panel/study.mjs',
    'panel/trace.mjs',
    'dist/planner/records.js',
    'panel/report.mjs',
    'panel/results.mjs',
    'panel/intervals.mjs',
    'review/json.mjs',
    'panel/exercise.css',
    'review/exercise.mjs',
    'panel/quick.mjs',
    'panel/decisions.mjs',
    'codex/mcp.mjs',
    'dsh/index.mjs',
    'panel/panel.mjs',
    'panel/compare.mjs',
    'panel/flow.mjs',
    'review/time.mjs',
    'review/trials.mjs',
    'review/practice.mjs',
    'review/portfolio.mjs',
    'review/transition.mjs',
    'panel/overview.mjs',
    'dist/evaluation.html',
    'bin/evaluate.mjs',
    'bin/ledger.mjs',
    'review/context.mjs',
    'review/escalation.mjs',
    'dist/planner/engineering.js',
    'panel/delivery.mjs',
    'dist/planner/delivery.js',
    'dist/planner/schema.js',
    'review/delivery.mjs',
    'review/comparison.mjs',
    'panel/budget.mjs',
    'panel/panel.css',
    'panel/index.html',
  ];
  check(
    'files',
    '面板、规划器与适配器',
    files.every((f) => canRead(join(root, f))),
    '源码目录运行 npm run build，安装包请重新安装',
  );
  check('project', '项目可读取', dir(project) && canRead(project), '请核对 --project 目录和权限');
  check('home', '账本目录或上级目录可写', writable(home), '请指定可写的 --home 目录');
  const cli = (process.env.PATH ?? '')
    .split(delimiter)
    .filter(Boolean)
    .map((p) => join(p.replace(/^"|"$/g, ''), codex))
    .find((p) => existsSync(p));
  check('codex', 'Codex 程序可见', !!cli, '如需真实 Codex，请检查 PATH 并运行 codex-doctor', true);
  if (cli) {
    const result = spawnSync(resolve(cli), ['--version'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 4500,
      maxBuffer: 4096,
    });
    const info = codexCompatibility(result.status === 0 ? result.stdout : null);
    check(
      'codex-version',
      info.message,
      info.supported,
      '请先使用本地模拟。受管入口还需验证协议、账户与模型。',
      true,
    );
  }
  check(
    'dsh',
    'DSH 程序可见',
    canRead(executable) && canRead(install ? bin : join(desktop, 'resources', 'app.asar')),
    '如需真实 DSH，请检查桌面程序或本地 DSH 安装目录',
    true,
  );
  const locations = new Set([join(project, 'node_modules'), dirname(root)]);
  let beat = false,
    conflict = false,
    other = false;
  for (const parent of locations) {
    const manifest = join(parent, 'agent-beat', 'package.json');
    if (existsSync(manifest)) {
      try {
        const data = read(manifest);
        beat = data.name === 'agent-beat' || beat;
        conflict ||= Object.hasOwn(data.bin ?? {}, 'agent-rolecast') || data.name !== 'agent-beat';
      } catch {
        conflict = true;
      }
    }
    const otherPath = join(parent, 'agent-rolecast', 'package.json');
    if (existsSync(otherPath))
      other ||= realpathSync(otherPath) !== realpathSync(join(root, 'package.json'));
  }
  check(
    'commands',
    '同目录的 agent-beat 命令检查',
    !conflict,
    '检查 agent-beat 包名及命令冲突，勿覆盖现有命令',
  );
  check(
    'duplicate',
    '项目内 Rolecast 副本',
    !other,
    '检测到另一个安装目录，请确认面板与插件指向同一版本',
    true,
  );
  const report = {
    version: pkg.version,
    ok: !results.some((x) => x.status === 'error'),
    agentBeat: beat,
    checks: results,
    scope:
      '离线检查文件、目录权限与 Codex CLI 版本。未验证登录、模型可用性或实际写入。真实入口还会独立核对握手。',
  };
  if (values.json) console.log(JSON.stringify(report, null, 2));
  else
    console.log(
      [
        'agent-rolecast ' + pkg.version,
        ...results.map((x) => '[' + x.status + '] ' + x.label + (x.advice ? '　' + x.advice : '')),
        beat ? '检测到相邻 agent-beat 安装。' : '可独立使用，无需 agent-beat。',
        report.scope,
      ].join('\n'),
    );
  if (!report.ok) process.exitCode = 2;
}
