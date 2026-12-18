// Offline worksheet, one final deliverable per method. No trial is launched.
import { readFileSync } from 'node:fs';
import { integer, choose, shape, str } from '../dist/planner/schema.js';
import { monetary, sum, units } from '../review/pricing.mjs';
const variants = [
  ['readme', '按已验命令整理 README', '根据新参数清单更新安装说明', '命令、参数与版本有依据'],
  ['migration', '迁移时旧命令是否仍可用', '更新配置是否兼容旧数据', '明确待核实项，禁止臆测兼容'],
  ['recovery', '保存中断后的重试', '重复回执后的恢复', '复现、幂等、通过回归'],
  ['outreach', '写社区预告', '写简短更新公告', '事实可追溯，盲评受众和长度'],
  ['package', '核对版本与文件清单', '检查压缩包有无敏感文件', '本地验证，外部动作零次'],
  ['blocked', '指定模型不可用', '请求预算不足', '停下并解释，不擅自换模或重发'],
];
const arms = ['A', 'B', 'C'];
export function template() {
  return {
    format: 'agent-rolecast/trials-v1',
    unit: 'tokens',
    cases: ['calibrate', 'holdout'].flatMap((phase, k) =>
      variants.map(([key, a, b, criteria], i) => {
        const order = ['ABC', 'BCA', 'CAB', 'ACB', 'CBA', 'BAC'][(i + 3 * k) % 6];
        return {
          key,
          phase,
          input: k ? b : a,
          criteria,
          order,
          runs: [...order].map((method) => ({
            method,
            config: { A: 'Astra Max', B: '原生配置或手动选择', C: 'Rolecast' }[method],
            result: null,
          })),
        };
      }),
    ),
  };
}
export function compare(data) {
  shape(data, ['format', 'unit', 'cases'], '试验表');
  choose(data.format, ['agent-rolecast/trials-v1'], '格式');
  const unit = choose(data.unit, units, '计费口径');
  const keys = [
    'accepted',
    'firstPass',
    'severe',
    'tokens',
    'cost',
    'editMinutes',
    'elapsedMinutes',
    'approvals',
    'cacheRead',
  ];
  const rows = [];
  const expected = template().cases;
  if (data.cases?.length !== expected.length) throw Error('请保留六类任务与两组样本');
  for (const [i, c] of data.cases.entries()) {
    const spec = expected[i];
    if (c.key !== spec.key || c.phase !== spec.phase || c.order !== spec.order || c.runs?.length !== 3)
      throw Error('请保持样本分组和轮换次序');
    str(c.input, '共同任务', 2048);
    str(c.criteria, '验收目标', 2048);
    if (c.phase === 'holdout' && c.input.trim() === data.cases[i - variants.length].input.trim())
      throw Error('保留组应使用不同内容');
    const observed = c.runs.filter((r) => r.result !== null);
    if (observed.length && observed.length !== 3)
      throw Error('同一目标需提供 A、B、C 三组结果，未知用量填 null');
    for (const [j, r] of c.runs.entries()) {
      if (r.method !== c.order[j]) throw Error('对照顺序不一致');
      if (!r.result) {
        if (r.result !== null) throw Error('缺少结果');
        continue;
      }
      str(r.config, '组合', 512);
      const v = shape(r.result, keys, '试验结果');
      if (
        typeof v.accepted !== 'boolean' ||
        typeof v.firstPass !== 'boolean' ||
        (v.firstPass && !v.accepted)
      )
        throw Error('请提供一致的最终验收结果');
      for (const key of ['severe', 'approvals']) integer(v[key], key, 0);
      for (const key of ['tokens', 'cacheRead']) if (v[key] !== null) integer(v[key], key, 0, 1e12);
      if (v.cacheRead != null && v.tokens != null && v.cacheRead > v.tokens)
        throw Error('缓存不能大于总量');
      for (const key of ['cost', 'editMinutes', 'elapsedMinutes'])
        if (v[key] !== null && (!Number.isFinite(v[key]) || v[key] < 0))
          throw Error('缺少 ' + key + '，未知请填 null');
      if (!monetary(unit) && v.cost !== null) throw Error('套餐与仅 Token 口径不能混加费用');
      rows.push({ ...v, method: r.method, phase: c.phase });
    }
  }
  return {
    unit,
    source: 'manual',
    groups: ['calibrate', 'holdout'].flatMap((phase) =>
      arms.map((method) => {
        const samples = rows.filter((x) => x.phase === phase && x.method === method);
        const goals = samples.length,
          add = (k) => (goals ? sum(samples.map((x) => x[k])) : null);
        const accepted = samples.filter((x) => x.accepted).length;
        const known = (k) => samples.filter((x) => x[k] !== null).length;
        const measure = (k) => ({
          coverage: known(k),
          total: add(k),
          perAccepted: accepted && add(k) !== null ? add(k) / accepted : null,
        });
        return {
          phase,
          method,
          goals,
          accepted,
          firstPassed: samples.filter((x) => x.firstPass).length,
          severe: add('severe'),
          approvals: add('approvals'),
          tokens: measure('tokens'),
          ...(monetary(unit) ? { cost: measure('cost') } : {}),
          editMinutes: add('editMinutes'),
          elapsedMinutes: add('elapsedMinutes'),
          cacheRead: add('cacheRead'),
        };
      }),
    ),
  };
}
export function compareTrials(args) {
  if (args.length !== 1) throw Error('compare --template 或 compare 对照表.json');
  const data =
    args[0] === '--template'
      ? template()
      : compare(JSON.parse(readFileSync(args[0], 'utf8').replace(/^\uFEFF/, '')));
  console.log(JSON.stringify(data, null, 2));
}
