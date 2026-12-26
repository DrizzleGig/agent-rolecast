import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { resolveAssignment } from '../review/studio.mjs';
import { library } from './library.mjs';
import {
  controlLabels,
  describe,
  draftFromBrief,
  eventExample,
  example,
  exportCard,
  hosts,
  parseJSON,
  parseRef,
  persona,
  plan,
  previewCard,
  refOf,
  snapshot,
} from '../dist/planner/index.js';

const help = `agent-rolecast  ·  本地人设与分工
  panel [--open] [--codex]                 默认模拟，--codex 使用真实 Codex 工作线程
  panel --dsh --models deepseek-flash --open  使用独立 DSH 配置，每项需批准
  doctor [--json]                          本地启动与安装诊断，不连接宿主
  compare 文件.json                        离线汇总 v1 或 v2 对照表，不调用模型
  evaluate [--open]                        真人离线操作评测，仅使用内置练习
  ledger check|backup|verify|rehearse       账本只读检查、备份、校验与回退预演
  compare --text 甲.json [乙.json]        在本机分表查看面板评测摘要
  compare --merge 甲.json 乙.json [...]    跨方案汇总，时间原点默认未知
  compare --template-v2                    生成按合格交付计量的示例表
  codex-doctor [--role 名 --model ID --effort low]  核对目录和原生角色显式设置
  codex-bundle --project 目录 --out 新目录   生成项目绑定的本机插件市场
  mcp --project 绝对目录                     仅提交草稿及查询状态
  studio                                   显示离线交互页位置
  demo [--host codex|dsh|both]              对比插件开发示例
  example [event]                          导出可编辑的任务 JSON
  plan 文件.json [--host both] [--json]     生成分工，文件为 - 时读取标准输入
  assign "任务" [--role writer]            导出按身份锁定的草稿，支持 writer/editor/engineer/reviewer/outreach/release 或项目身份、团队引用（team/product、team/copy、team/review、team/docs、team/parallel）
  recommend "任务" [--role editor] [--kind document] [--judgment fixed]
  capabilities [--host dsh --entry fork]   查看 P0 实测边界
  role list [--all]                        列出内置、个人和当前项目的人设
  role show personal/writer[@1]            查看角色和生成的指令
  role create personal/writer --from editor --name "技术编辑" [--save]
  role create project/news --brief "根据测试结论写公告" [--save]
  role edit personal/writer --host codex --lock-effort high [--save]
  role export personal/writer [--markdown]
  role import 文件 [--as project/local --save]
  verify-delivery 规范.json 原稿.txt      只检查文本，不执行其中的代码
  role history|archive|restore personal/writer
  check                                    保留 P0 的标准输入参数核对
编辑可设 --name --duty --deliverable --acceptance --style --audience --materials
  --delivery 规范.json（值为 - 时删除该项）
  --exclusions --escalation --control --tools read,write --read-only instruction|required
  --lock-model --lock-effort --prefer-model --prefer-effort（需 --host，值为 - 时清除该项）
新建、编辑、导入默认只预览。--save 显式保存。归档和恢复会新增版本。
通用选项 --home 角色库目录，--project 项目目录，--json 输出结构化数据。
分工可加 --preference economy|balanced|speed|quality 或 --control advice|dispatch|turn|stream|request。
P1 仅规划，不调用模型，不执行命令，不修改宿主。`;

const textFlags = [
  'home',
  'project',
  'host',
  'entry',
  'preference',
  'control',
  'role',
  'kind',
  'judgment',
  'handoff',
  'missing',
  'conflict',
  'safe-part',
  'as',
  'from',
  'name',
  'brief',
  'delivery',
  'duty',
  'deliverable',
  'acceptance',
  'audience',
  'style',
  'exclusions',
  'escalation',
  'materials',
  'tools',
  'read-only',
  'lock-model',
  'lock-effort',
  'prefer-model',
  'prefer-effort',
];
const boolFlags = ['all', 'save', 'markdown', 'json', 'help'];
const options = Object.fromEntries([
  ...textFlags.map((k) => [k, { type: 'string' }]),
  ...boolFlags.map((k) => [k, { type: 'boolean' }]),
]);
const read = (name) => readFileSync(name === '-' ? 0 : name, 'utf8');
const json = (v) => console.log(JSON.stringify(v, null, 2));
const details = [
  'name',
  'duty',
  'deliverable',
  'acceptance',
  'style',
  'audience',
  'materials',
  'escalation',
  'exclusions',
];
const short = (r) => refOf(r) + '  ' + r.card.name + '  ' + (r.archived ? '已归档  ' : '') + r.origin;
function formatRole(r) {
  return [
    short(r),
    describe(r.card),
    ...(r.card.delivery ? ['交付规范 ' + JSON.stringify(r.card.delivery)] : []),
    '策略  ' + JSON.stringify(r.card.policy),
  ].join('\n');
}
function checkFlags(o, keys) {
  const bad = Object.keys(o).filter((x) => !['help', 'project', 'home', 'json', ...keys].includes(x));
  if (bad.length) throw Error('该命令不支持 ' + bad.map((x) => '--' + x).join(' '));
}
function selectedHosts(o, otherwise = 'both') {
  const host = o.host ?? otherwise;
  if (host === 'both') {
    if (o.entry) throw Error('指定入口时请选一个 --host');
    return hosts;
  }
  if (!hosts.includes(host)) throw Error('宿主请使用 codex、dsh 或 both');
  return [host];
}
function edit(card, o) {
  const raw = structuredClone(card);
  for (const k of details) if (o[k] !== undefined) raw[k] = o[k];
  if (o.delivery !== undefined) {
    if (o.delivery === '-') delete raw.delivery;
    else raw.delivery = parseJSON(readFileSync(o.delivery, 'utf8'));
  }
  raw.policy ??= {};
  if (o.control !== undefined) raw.policy.control = o.control;
  if (o.tools !== undefined)
    raw.policy.tools = o.tools === '-' ? [] : o.tools.split(',').map((v) => v.trim());
  if (o['read-only'] !== undefined) {
    if (o['read-only'] === '-') delete raw.policy.readOnly;
    else raw.policy.readOnly = o['read-only'];
  }
  for (const [flag, field] of [
    ['lock-model', 'model'],
    ['lock-effort', 'effort'],
    ['prefer-model', 'preferModel'],
    ['prefer-effort', 'preferEffort'],
  ]) {
    if (o[flag] === undefined) continue;
    if (!hosts.includes(o.host)) throw Error('修改模型策略需明确 --host codex 或 --host dsh');
    raw.policy.routes ??= {};
    const rule = (raw.policy.routes[o.host] ??= {});
    if (o[flag] === '-') delete rule[field];
    else rule[field] = o[flag];
  }
  return persona(raw);
}
function roles(o, args) {
  const [sub, id, ...extra] = args;
  if (extra.length || (!id && sub !== 'list') || (id && sub === 'list'))
    throw Error('请检查 role 的参数，使用 --help 查看示例');
  const lib = library(o);
  const result = (r) => (o.json ? json(r) : console.log(formatRole(r)));
  if (sub === 'list' || sub === 'history') {
    checkFlags(o, sub === 'list' ? ['all'] : []);
    const rows = sub === 'list' ? lib.list(o.all) : lib.history(id);
    return o.json ? json(rows) : console.log(rows.map(short).join('\n'));
  }
  if (sub === 'show') {
    checkFlags(o, []);
    return result(lib.load(id, true));
  }
  if (sub === 'export') {
    checkFlags(o, ['markdown']);
    return process.stdout.write(exportCard(lib.load(id, true).card, o.markdown));
  }
  if (sub === 'archive' || sub === 'restore') {
    checkFlags(o, []);
    return result(lib.archive(id, sub === 'archive'));
  }
  if (sub === 'import') {
    checkFlags(o, ['as', 'save']);
    const base = o.as && parseRef(o.as).revision ? lib.load(o.as) : undefined;
    const inspected = previewCard(read(id), base?.card);
    if (!o.save) {
      if (o.json) json(inspected);
      else
        console.log(
          '未信任预览 · 未保存\n' +
            JSON.stringify(inspected.preview, null, 2) +
            '\n' +
            (base
              ? '相对 ' + refOf(base) + ' 变化的字段  ' + (inspected.changes.join('、') || '无') + '\n'
              : '') +
            inspected.issues.join('\n'),
        );
      return;
    }
    if (!inspected.card) throw Error('拒绝保存未识别的人设。' + inspected.issues.join('。'));
    if (!o.as) throw Error('导入需指定 --as personal/标识 或 project/标识');
    return result(
      lib.save(
        o.as,
        inspected.card,
        base ? '导入更新自 ' + refOf(base) : '显式导入的卡片',
        base?.revision ?? 0,
      ),
    );
  }
  if (!['create', 'edit'].includes(sub)) throw Error('未知的人设命令');
  checkFlags(o, [
    'save',
    'control',
    'tools',
    'delivery',
    'read-only',
    'host',
    'lock-model',
    'lock-effort',
    'prefer-model',
    'prefer-effort',
    ...details,
    ...(sub === 'create' ? ['brief', 'from'] : []),
  ]);
  const ref = parseRef(id);
  if (!['project', 'personal'].includes(ref.scope))
    throw Error('请复制为 personal/标识 或 project/标识，内置模板只读');
  if (o.from && o.brief) throw Error('请选择模板或一句话草稿中的一种');
  const base = sub === 'edit' ? lib.load(id) : o.from ? lib.load(o.from) : null;
  const original = base?.card ?? (o.brief ? draftFromBrief(o.brief, o.name) : {});
  const next = edit(original, o);
  const origin = base ? (sub === 'edit' ? '修订自 ' : '复制自 ') + refOf(base) : '手工创建';
  const previous = sub === 'edit' ? base.revision : 0;
  if (o.save) return result(lib.save(id, next, origin, previous));
  const preview = { id: ref.id, revision: previous + 1, origin, archived: false, card: next };
  const changes = [...new Set([...Object.keys(original), ...Object.keys(next)])].filter(
    (k) => JSON.stringify(original[k]) !== JSON.stringify(next[k]),
  );
  if (o.json) return json({ ...preview, previewOnly: true, changes });
  console.log(
    '预览 · 未保存，追加 --save 保存\n' +
      formatRole(preview) +
      '\n修改项  ' +
      (changes.join('、') || '完整复制'),
  );
}
const state = { draft: '草稿', waiting: '待前序', blocked: '受阻', partial: '部分待核实' };
const method = {
  agent: '智能体',
  manual: '人工',
  continue: '原会话',
  script: '本地清单',
  hold: '待补充',
};
const route = (r) => r.model + ' / ' + r.effort;
function report(p) {
  const h = p.host;
  console.log(
    '\n' +
      h.host.toUpperCase() +
      ' · ' +
      h.name +
      ' · ' +
      h.controlLabel +
      ' · P0 离线样例 ' +
      h.testedVersion,
  );
  console.log(p.goal + '\n当前会话  ' + p.main + '，主模型不变。' + h.condition + '。' + h.limit + '。');
  if (h.gaps.length) console.log(h.gaps.join('。'));
  for (const r of p.rows) {
    console.log('\n' + r.id + '  ' + r.title + '  ·  ' + r.role.card.name + '  ' + r.ref);
    console.log(
      '  ' +
        state[r.state] +
        '  ' +
        (r.wave ? '第 ' + r.wave + ' 批  ' : '') +
        method[r.method] +
        '  ' +
        (r.route ? route(r.route) : r.method === 'agent' ? '无符合条件的组合' : '无需选择模型'),
    );
    if (r.dependsOn.length) console.log('  依赖 ' + r.dependsOn.join('、'));
    if (r.control)
      console.log(
        '  要求' + controlLabels[r.control.required] + '，入口' + controlLabels[r.control.available],
      );
    if (r.route)
      console.log(
        '  ' +
          (r.control.sample
            ? '同入口同组合有 P0 模拟记录 ' + r.control.sample
            : '仅为目录候选，未引用同组合的正向实验'),
      );
    console.log('  交付 ' + r.deliverable + '。验收 ' + r.acceptance);
    if (r.partial) console.log('  本次仅处理 ' + r.scope);
    for (const x of [...r.reasons, ...r.errors, ...r.warnings, ...(r.partial ? r.gaps : [])])
      console.log('  · ' + x);
    if (r.alternative) console.log('  备选 ' + route(r.alternative) + '，仅供改选');
  }
  console.log(
    '\n首批智能体候选 ' +
      p.summary.firstWaveAgents +
      '，受阻 ' +
      p.summary.blocked +
      '，待前序 ' +
      p.summary.waiting +
      '。仅生成草稿。' +
      p.cost.basis,
  );
}
export function run(argv) {
  const {
    values: o,
    positionals: [cmd, ...args],
  } = parseArgs({ args: argv, options, allowPositionals: true });
  if (o.help || !cmd || cmd === 'help') return console.log(help);
  if (cmd === 'role') return roles(o, args);
  if (cmd === 'assign') {
    checkFlags(o, ['role']);
    if (args.length !== 1) throw Error('请提供一个任务描述');
    return json(resolveAssignment(library(o), { title: args[0], role: o.role }));
  }
  if (cmd === 'studio') {
    checkFlags(o, []);
    return console.log(fileURLToPath(new URL('../dist/studio.html', import.meta.url)));
  }
  if (cmd === 'example') {
    checkFlags(o, []);
    if (args.length > 1 || (args.length && args[0] !== 'event')) throw Error('可选示例为 event');
    return json(args[0] === 'event' ? eventExample() : example());
  }
  if (cmd === 'capabilities') {
    checkFlags(o, ['host', 'entry']);
    const result = selectedHosts(o).map((host) => snapshot(host, o.entry ? { entry: o.entry } : {}));
    if (o.json) return json(result.length === 1 ? result[0] : result);
    for (const h of result)
      console.log(
        h.host +
          ' · ' +
          h.name +
          ' · ' +
          h.controlLabel +
          '（P0 离线）\n' +
          [
            h.condition,
            h.after,
            h.limit,
            h.notice,
            ...h.models.map((m) => '  ' + m.model + '  ' + m.efforts.join(' / ')),
          ].join('\n'),
      );
    return;
  }
  if (!['plan', 'recommend', 'demo'].includes(cmd)) throw Error('未知命令，使用 --help 查看用法');
  checkFlags(o, [
    'preference',
    'control',
    'host',
    'entry',
    ...(cmd === 'recommend'
      ? ['role', 'kind', 'judgment', 'handoff', 'missing', 'conflict', 'safe-part']
      : []),
  ]);
  if (args.length !== (cmd === 'demo' ? 0 : 1)) throw Error('请提供一个任务描述或输入文件');
  const input =
    cmd === 'demo'
      ? example()
      : cmd === 'plan'
        ? parseJSON(read(args[0]))
        : {
            goal: args[0],
            tasks: [
              {
                id: 'T1',
                title: args[0],
                kind: o.kind,
                role: o.role,
                judgment: o.judgment,
                handoff: o.handoff,
                missing: o.missing ? [o.missing] : [],
                conflicts: o.conflict ? [o.conflict] : [],
                safePart: o['safe-part'],
              },
            ],
          };
  if (o.preference) input.preference = o.preference;
  if (o.control) {
    if (input.policy?.control !== undefined && cmd === 'plan')
      throw Error('草稿已有核验要求，请在文件中明确修改');
    input.policy = { ...input.policy, control: o.control };
  }
  const lib = library(o);
  const result = selectedHosts(o, cmd === 'recommend' ? 'codex' : 'both').map((host) => {
    if (o.entry) {
      input.hostOptions ??= {};
      input.hostOptions[host] = { ...input.hostOptions[host], entry: o.entry };
    }
    return plan(input, host, (ref) => lib.load(ref));
  });
  if (o.json) return json(result.length === 1 ? result[0] : result);
  result.forEach(report);
}
