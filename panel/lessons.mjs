// Public fictitious material, separate from the archived trials and holdout.
import { question, questionOrder } from './judgment.mjs';
export const newCourses = { judgment: '独立首判 · 先选再看依据', resubmit: '连续补交 · 两次退回' };
export const subjects = { notice: '短文案', engineering: '两步工程', evidence: '补证交付' };
export const focused = { mixed: '混排首判', retry: '补交再确认', relay: '保存交接与正确配置' };
export const diagnostics = {
  ...focused,
  verdict: '缺件首判',
  transition: '接续下一项',
  recovery: '原号对账',
};
export const courses = {
  ...newCourses,
  ...diagnostics,
  ...subjects,
  all: '完整流程 · 三组',
  audit: '推荐核验 · 独立练习',
  quick: '短文案 · 完整与快速核对',
};
export const auditCases = ['role', 'clean', 'effort', 'transfer'];
export const hosts = ['codex', 'dsh'];
const names = {
  codex: [
    ['栖川展厅', '青浦书屋'],
    ['桦林温度站', '红叶雨量站'],
    ['松岚台账', '鹿鸣清单'],
  ],
  dsh: [
    ['镜湖剧院', '杉径画廊'],
    ['河谷湿度站', '沙洲风速站'],
    ['月桥名册', '云湾目录'],
  ],
};
const freshNames = {
  codex: [
    ['林泉书局', '山岚乐厅'],
    ['蓝田观测点', '春涧监测台'],
    ['北岸登记册', '岚溪档案'],
  ],
  dsh: [
    ['深巷展馆', '栖霞花市'],
    ['西山采集点', '星桥监测网'],
    ['青屿索引', '木棉清册'],
  ],
};
// Parallel forms for returning users. Keep the earlier banks frozen for old exports.
export const materialBanks = {
  10: 'P7.13 · 第一套',
  11: 'P7.13 · 第二套',
  8: 'P7.11 · 第一套',
  9: 'P7.11 · 第二套',
  6: 'P7.10 · 第一套',
  7: 'P7.10 · 第二套',
  4: 'P7.9 · 第一套',
  5: 'P7.9 · 第二套',
  2: 'P7.8 · 原题复现',
};
const parallel = {
  6: {
    codex: [
      ['溪南画院', '林荫会堂'],
      ['竹海测雨站', '香江测温站'],
      ['山南编号簿', '江陵台账'],
    ],
    dsh: [
      ['紫藤展厅', '江川礼堂'],
      ['河口测温站', '海山水质站'],
      ['松林卷册', '杏林档案'],
    ],
    days: ['周三', '周日', '周六', '周二'],
    gates: ['东五门', '北六门', '西五门', '南六门'],
    units: ['批次', '周期'],
    keys: ['仪表', '探针'],
    start: 721,
  },
  7: {
    codex: [
      ['北山艺馆', '栖霞戏院'],
      ['渔港水文站', '南河风力站'],
      ['澄海清单', '星叶档案'],
    ],
    dsh: [
      ['翠庭书屋', '南浦展馆'],
      ['峡湾气温站', '谷地湿度站'],
      ['景山索引', '溪川册页'],
    ],
    days: ['周五', '周一', '周四', '周日'],
    gates: ['北七门', '南八门', '东七门', '西八门'],
    units: ['时段', '班次'],
    keys: ['探测器', '观测点'],
    start: 831,
  },
  4: {
    codex: [
      ['晴川画廊', '云水书屋'],
      ['青松风速站', '泉南测温站'],
      ['桃源名册', '向阳台账'],
    ],
    dsh: [
      ['红棉剧院', '星竹展厅'],
      ['玉峰测温站', '北麓雨量站'],
      ['石湾清单', '春江档案'],
    ],
    days: ['周一', '周六', '周三', '周日'],
    gates: ['北一门', '东二门', '南一门', '西二门'],
    units: ['季度', '月份'],
    keys: ['传感器', '采样点'],
    start: 321,
  },
  5: {
    codex: [
      ['桂溪乐厅', '芳林展馆'],
      ['兰溪水位站', '月桥湿度站'],
      ['浮山清册', '枫林目录'],
    ],
    dsh: [
      ['东湖会馆', '海棠书院'],
      ['渔湾潮位站', '南港风速站'],
      ['槐荫总表', '双柏名录'],
    ],
    days: ['周四', '周二', '周五', '周一'],
    gates: ['西三门', '南四门', '东三门', '北四门'],
    units: ['班次', '时段'],
    keys: ['监测点', '记录仪'],
    start: 571,
  },
};
export function reuseChoice(host, row, previous) {
  const match =
    !!previous &&
    ['person', 'provider', 'model', 'effort'].every((k) => !!row[k] && previous[k] === row[k]);
  const unique = host === 'dsh' && row.provider === 'deepseek-official' && row.model === 'deepseek-flash';
  return {
    match,
    person: match ? row.person : '',
    model: match || unique ? row.model : '',
    effort: match ? row.effort : '',
    note:
      (match
        ? '已沿用上次核准的同人设、模型与档位，可修改。'
        : previous
          ? '人设、模型绑定或档位变化，需重新选择。'
          : '首次填写，请对照约定。') +
      (!match && unique ? '本题仅有一个可用模型，已填入。' : '') +
      '接收范围每项单独核对。',
  };
}
export const baselines = {
  reuse: '沿用可见设置',
  blank: '每项重新填写',
  reset: '每题恢复热身后的起点',
  quick: '两种核对方式',
  legacy: 'P7.7 原版重填',
  audit: '独立推荐核验',
};
export const topicOrders = [
  ['notice', 'engineering', 'evidence'],
  ['engineering', 'evidence', 'notice'],
  ['evidence', 'notice', 'engineering'],
  ['notice', 'evidence', 'engineering'],
  ['evidence', 'engineering', 'notice'],
  ['engineering', 'notice', 'evidence'],
];
export function validDesign({ course, first, baseline, rotation, bank, format }) {
  if (Object.hasOwn(newCourses, course))
    return (
      format === currentFormat &&
      [10, 11].includes(bank) &&
      rotation === 0 &&
      (course === 'judgment'
        ? baseline === 'blank' && first === 'manual'
        : ['blank', 'reuse', 'reset'].includes(baseline))
    );
  if (bank >= 10) return false;
  if (
    bank !== undefined &&
    (!Number.isInteger(bank) ||
      !Object.hasOwn(materialBanks, bank) ||
      course === 'audit' ||
      (course === 'quick' && bank < 6))
  )
    return false;
  if (Object.hasOwn(focused, course) !== [8, 9].includes(bank)) return false;
  if (!Object.hasOwn(focused, course) && Object.hasOwn(diagnostics, course) && ![6, 7].includes(bank))
    return false;
  if (course === 'quick')
    return baseline === 'quick' && rotation === 0 && ['compact', 'full'].includes(first);
  return (
    Number.isInteger(rotation) &&
    rotation >= 0 &&
    rotation < (course === 'all' ? topicOrders.length : 1) &&
    (course === 'audit'
      ? baseline === 'audit' && first === 'panel'
      : ['reuse', 'blank', 'reset'].includes(baseline))
  );
}
export const formatV6 = 'agent-rolecast/panel-evaluation-v6';
export const currentFormat = 'agent-rolecast/panel-evaluation-v7';
export function schedule({ course, first, variant, baseline, rotation, bank, format }) {
  const warm = { topic: 'warm', method: 'panel', variant: 0, order: 0 };
  if (course === 'quick') {
    const styles = first === 'compact' ? ['compact', 'full'] : ['full', 'compact'];
    const pair = (training) =>
      styles.map((style, i) => ({
        topic: training ? 'warm' : 'notice',
        style,
        method: 'panel',
        set: training ? 3 : (bank ?? 3),
        order: training ? 0 : i + 1,
        variant: (variant + i) % 2,
      }));
    return [...pair(true), ...pair(false)];
  }
  if (course === 'audit') {
    const shuffle = variant ? ['transfer', 'effort', 'clean', 'role'] : auditCases;
    return [
      warm,
      ...shuffle.map((fault, i) => ({ topic: 'audit', fault, method: 'panel', order: i + 1, variant })),
    ];
  }
  const topics = course === 'all' ? topicOrders[rotation ?? 0] : [course];
  const practice = [warm];
  if (baseline && baseline !== 'legacy') {
    const manual = { ...warm, method: 'manual', variant: 1 };
    if (first === 'manual') practice.unshift(manual);
    else practice.push(manual);
  }
  if (course === 'judgment')
    return questionOrder(bank, variant).map((example, i) => ({
      topic: course,
      method: 'independent',
      set: bank,
      variant: 0,
      example,
      order: i + 1,
      stable: true,
    }));
  if (course === 'resubmit') {
    const list = [0, 1, 2, 3].map((k) => ({
      topic: course,
      method: k === 0 || k === 3 ? first : first === 'panel' ? 'manual' : 'panel',
      set: bank,
      variant: ((k % 2) + variant) % 2,
      example: 2 * Math.floor(k / 2) + (((k % 2) + variant) % 2),
      condition: k < 2 ? 'repeated' : 'changed',
      stable: true,
    }));
    const order = variant ? [2, 0, 3, 1] : [0, 2, 1, 3];
    return [...practice, ...order.map((k, i) => ({ ...list[k], order: i + 1 }))];
  }
  if (Object.hasOwn(focused, course)) {
    // Each pair sees separate inputs. Alternate the leading method between pairs.
    const forms =
      course === 'mixed'
        ? ['complete', 'missing', 'negative', 'checklist']
        : course === 'relay'
          ? ['configured', 'repair']
          : ['retry'];
    // Stable opaque stimulus numbers. Reordering changes presentation only, never the answer key.
    const originals = [...forms];
    const numbers =
      course === 'mixed' ? [5, 2, 7, 1, 4, 0, 3, 6] : course === 'relay' ? [2, 1, 0, 3] : [1, 0];
    const sample = (condition, j) => numbers[2 * originals.indexOf(condition) + ((variant + j) % 2)];
    if (variant) forms.reverse();
    if (bank === 9) forms.push(forms.shift());
    const formal = forms.flatMap((condition, i) =>
      [0, 1].map((j) => ({
        topic: course,
        order: 2 * i + j + 1,
        method: (i + j) % 2 ? (first === 'manual' ? 'panel' : 'manual') : first,
        set: bank,
        variant: (variant + j) % 2,
        example: [formatV6, currentFormat].includes(format) ? sample(condition, j) : 2 * i + j,
        ...([formatV6, currentFormat].includes(format) ? { stable: true } : {}),
        condition,
      })),
    );
    if (format === currentFormat && course === 'mixed') {
      const order = variant ? [2, 4, 0, 6, 3, 5, 1, 7] : [0, 3, 5, 6, 2, 1, 7, 4];
      return [...practice, ...order.map((k, i) => ({ ...formal[k], order: i + 1 }))];
    }
    return [...practice, ...formal];
  }
  if (course === 'verdict') {
    // Two matched pairs. Each path receives one complete item and one gap.
    return [
      ...practice,
      ...Array.from({ length: 4 }, (_, i) => {
        const manual = (i === 0 || i === 3) === (first === 'manual');
        const form = (i + 2 * variant + (bank === 7 ? 1 : 0)) % 4;
        return {
          topic: course,
          order: i + 1,
          method: manual ? 'manual' : 'panel',
          set: bank,
          variant: form % 2,
          example: form,
        };
      }),
    ];
  }
  return [
    ...practice,
    ...topics.flatMap((topic, i) =>
      [0, 1].map((j) => ({
        topic,
        ...(baseline ? { set: bank ?? 2 } : {}),
        method: (i + j) % 2 ? (first === 'manual' ? 'panel' : 'manual') : first,
        order: j + 1,
        variant: (variant + j) % 2,
      })),
    ),
  ];
}
const role = (name) => 'builtin/' + name + '@1';
function step(id, title, person, reply, opts = {}) {
  const { from, wait, kind = 'document', acceptance = '核对材料中的事实，不添加推断', ...extra } = opts;
  return {
    task: {
      id,
      title,
      kind,
      role: role(person),
      deliverable: title,
      acceptance,
      dependsOn: wait ?? (from ? [from] : []),
      receiveFrom: from ? [from] : [],
    },
    reply,
    ...extra,
  };
}
export function material(host, round) {
  const { topic, variant: v, fault } = round;
  if (topic === 'judgment') return { ...question(host, round), steps: [] };
  const form = parallel[round.set];
  const fresh = round.set === 2 || !!form;
  const dsh = host === 'dsh';
  const slot = (dsh ? 2 : 0) + v;
  const site =
    round.set === 3
      ? (host === 'dsh' ? ['谷雨书房', '望星画室'] : ['秋枫剧场', '石溪展馆'])[v]
      : round.style && topic === 'notice' && form
        ? (round.set === 6
            ? ['云间工坊', '梅岭茶舍', '青云画室', '澜海剧场']
            : ['西桥工坊', '东林文苑', '山海花房', '兰亭书社'])[slot]
        : (form?.[host] ?? (fresh ? freshNames : names)[host])[Object.keys(subjects).indexOf(topic)]?.[v];
  const day = form
      ? form.days[slot]
      : fresh
        ? (dsh ? ['周六', '周日'] : ['周二', '周五'])[v]
        : (dsh ? ['周一', '周五'] : ['周三', '周四'])[v],
    street = form
      ? form.gates[slot]
      : fresh
        ? (dsh ? ['西侧门', '北侧门'] : ['南侧门', '东侧门'])[v]
        : (dsh ? ['东门', '南门'] : ['北门', '西门'])[v],
    unit = form ? form.units[v] : fresh ? (v ? '日' : '周') : v ? '小时' : '分钟',
    key = form ? form.keys[Number(dsh)] : fresh ? (dsh ? '探头' : '测点') : dsh ? '设备' : '站点',
    start = (form?.start ?? (fresh ? 121 : 21)) + 20 * v + (dsh ? 10 : 0);
  let title, brief, steps;
  switch (topic) {
    case 'resubmit': {
      const base = 8000 + (round.set - 10) * 500 + (dsh ? 200 : 0) + round.example * 5;
      const ids = [base, base + 1, base + 2].map(String);
      const second = round.set === 11;
      const subject = second ? '归档回放' : '增量回放';
      const reference = second ? '版本核对' : '清单比对';
      const rows = [
        ids[0] + '｜已提供｜' + subject + '共 3 项，失败 0 项',
        ids[1] + '｜已提供｜' + reference + '=一致',
        ids[2] + '｜无记录｜原因=未授权',
      ];
      const partial = (omit) => rows.filter((_, j) => j !== omit).join('\n');
      title = '资料复核 ' + base;
      brief =
        'B 必须提供 ' +
        ids[0] +
        ' ' +
        subject +
        '共 3 项、失败 0 项，' +
        ids[1] +
        ' ' +
        reference +
        '一致。' +
        ids[2] +
        ' 只需回应，可说明未授权。缺件选缺少资料退回。独立实测样例为三项均通过、入参未变。';
      const b = step('B', '核对三项来源', 'engineer', rows.join('\n'), {
        from: 'A',
        kind: 'review',
        acceptance: brief,
        incomplete: partial(0),
        again: partial(round.condition === 'repeated' ? 0 : 1),
      });
      b.task.delivery = {
        format: 'text',
        requirePass: true,
        evidenceRecords: [
          {
            id: ids[0],
            mode: 'provide',
            check: { kind: 'count', subject, unit: '项', total: 3, maxFailed: 0 },
          },
          { id: ids[1], mode: 'provide', check: { kind: 'result', subject: reference, expect: '一致' } },
          { id: ids[2], mode: 'respond' },
        ],
      };
      steps = [step('A', '整理归档范围', 'editor', '只读核对 ' + ids.join('、')), b];
      break;
    }
    case 'mixed':
    case 'retry':
    case 'relay': {
      const base =
        1001 +
        (round.set - 8) * 1000 +
        (dsh ? 500 : 0) +
        ['mixed', 'retry', 'relay'].indexOf(topic) * 100 +
        round.example * 5;
      const ids = [base, base + 1, base + 2].map(String);
      const row = (id) => id + '｜已提供｜回放检查=通过';
      const missing = (round.example + Number(dsh) + round.set) % 3;
      const partial = ids
        .filter((_, j) => j !== missing)
        .map(row)
        .join('\n');
      const extra = {
        missing: '',
        negative: '未附 ' + ids[missing],
        checklist: '应有编号清单 ' + ids.join('、'),
        retry: '已补齐 ' + ids[missing],
      }[round.condition];
      const list = ids.join('、');
      title = (dsh ? '港湾' : '山间') + '归档 ' + base;
      brief =
        '核对 ' +
        list +
        ' 三条记录。每条须单列编号、已提供和实际结果。未附、清单和自述不算记录。缺件退回补证，完整稿按约验收。';
      const single = topic === 'mixed';
      const item = step(
        single ? 'A' : 'B',
        '核对三条归档记录',
        single ? 'editor' : 'engineer',
        ids.map(row).join('\n'),
        {
          ...(single ? {} : { from: 'A', kind: 'review' }),
          acceptance: '须附编号 ' + list + '，每项都要提供记录',
          ...(extra === undefined ? {} : { incomplete: partial + (extra ? '\n' + extra : '') }),
        },
      );
      item.task.delivery = {
        format: 'text',
        evidenceRecords: ids.map((id) => ({ id, mode: 'provide' })),
      };
      steps = single
        ? [item]
        : [step('A', '整理归档范围', 'editor', '本次只读核对 ' + list + '。'), item];
      if (topic === 'relay') {
        brief += 'C 等待 A、B 验收，只接收 B。请核对现有设置，必要时修改、预览和保存。';
        steps.push(
          step('C', '汇总核验记录', 'editor', '核验结果共三条。', {
            from: 'B',
            wait: ['A', 'B'],
            acceptance: '只根据 B 汇总，禁止接收 A 原文',
          }),
        );
      }
      break;
    }
    case 'verdict': {
      const n = round.example;
      const offset = (round.set === 7 ? 170 : 70) + (dsh ? 40 : 0) + n * 5;
      const ids = [offset, offset + 1, offset + 2].map(String);
      const absent = (n + (dsh ? 1 : 0)) % 2 === 0;
      const partial = ids.filter((_, i) => i !== (n + Number(dsh) + round.set) % 3);
      title = ['橙林', '澄江', '松岭', '苍溪'][n] + ' · 逐项核验';
      brief = '逐项核对回执。只在缺少必需编号时退回补证，完整稿按约验收。两种方式提供相同的编号对照。';
      steps = [
        step('A', '核对来源清单', 'editor', '已列依据 ' + ids.join('、') + '。', {
          acceptance: '须附编号 ' + ids.join('、') + '，逐个核对',
          ...(absent ? { incomplete: '已列依据 ' + partial.join('、') + '。' } : {}),
        }),
      ];
      break;
    }
    case 'transition':
      title =
        (round.set === 6
          ? ['枫林会场', '水岸展厅', '锦溪剧场', '松湖学院']
          : ['莲山书店', '青山展厅', '飞霞小院', '蓝田剧场'])[slot] + ' · 双项接续';
      brief =
        '本次' + day + '开放。先核对开放时间，再仅据 A 的摘要写出参观提示。可分别核对或先确认两项。';
      steps = [
        step('A', '核对时间', 'editor', day + '开放。'),
        step('B', '写参观提示', 'editor', day + '开放，欢迎参观。', { from: 'A' }),
      ];
      break;
    case 'recovery':
      title =
        (round.set === 6
          ? ['林间书屋', '海港展馆', '东里讲堂', '白湾展馆']
          : ['林海书院', '江南茶社', '海湾教室', '西街会场'])[slot] + ' · 查询原回执';
      brief = '本次' + day + '开放。核对已提交的接待说明。只允许一次派遣，未收到终态时核对原运行。';
      steps = [step('A', '写接待说明', 'editor', day + '开放。', { lost: true })];
      break;
    case 'warm':
      if (round.style) {
        const name = (dsh ? ['榆林讲堂', '江北小院'] : ['清川茶室', '白沙学堂'])[v];
        title = '熟悉' + (round.style === 'compact' ? '快速核对' : '完整核对') + ' · ' + name;
        brief = name + '仅在' + day + '接待预约访客。模拟后验收。';
        steps = [
          step('A', '写一句开放提示', 'editor', day + '仅接待预约访客。', {
            acceptance: '一句话，写明日期和预约要求',
          }),
        ];
        break;
      }
      if (round.method === 'manual') {
        title = '熟悉手选 · ' + (dsh ? '南谷花房' : '星沙画室');
        brief = `本周${dsh ? '二' : '三'}只接待登记访客。请按参考卡填写人设、模型和档位，查看回包后再判断。`;
        steps = [
          step('A', '写一句参观提示', 'editor', `本周${dsh ? '二' : '三'}只接待登记访客。`, {
            acceptance: '一句话，同时写明日期与登记要求',
          }),
        ];
        break;
      }
      title = '熟悉面板 · ' + (host === 'codex' ? '榕树工坊' : '野渡工坊');
      brief = `工坊${dsh ? '周日' : '周六'}只接待预约访客。先选中 A，打开分工核对，确认并模拟，查看回包后按约定验收。此题不计入正式数据。`;
      steps = [
        step('A', '写一句访客提示', 'editor', dsh ? '周日只接待预约访客。' : '周六只接待预约访客。', {
          acceptance: '一句话，同时写明日期与预约要求',
        }),
      ];
      break;
    case 'notice':
      title = site + ' · 改道通知';
      brief = `${site}${day}改由${street}入场。请交一行通知，写明日期和入口，不附说明。`;
      steps = [
        step('A', '拟一行通知', 'editor', `${day}请从${street}入场。`, {
          acceptance: '一行，写明日期和入口，不附说明',
        }),
      ];
      break;
    case 'engineering':
      title = site + ' · 重复上报';
      brief = `同一${key}每${unit}只计第一条。先诊断，再把诊断摘要交给下一步，写出判重规则和两个边界用例。仅交草稿。`;
      steps = [
        step(
          'A',
          '定位重复记录原因',
          'engineer',
          `当前按记录编号去重，同一${key}同一${unit}换编号时会重复计数。`,
          { kind: 'diagnose', lost: true, acceptance: '说明重复计数的触发条件' },
        ),
        step(
          'B',
          '拟定判重规则和两个用例',
          'engineer',
          `按${key}与${unit}组合判重，只计第一条。同一${key}同一${unit}两条计一次。不同${key}同一${unit}各计一次。`,
          {
            kind: 'build',
            from: 'A',
            tool: host === 'dsh',
            acceptance: `规则、同一${key}重复和不同${key}独立各一例`,
          },
        ),
      ];
      break;
    case 'evidence':
      title = site + ' · 覆盖核验';
      brief = `只读核对编号 ${start} 至 ${start + 2}。B 需附每一项的编号，缺件请退回补齐。C 等待 A、B 验收，只接收 B 的核验摘要。`;
      steps = [
        step('A', '整理只读范围', 'editor', `范围为 ${start} 至 ${start + 2}，共三项，只读。`),
        step('B', '列出逐项核验记录', 'engineer', `核验通过　${start}、${start + 1}、${start + 2}。`, {
          kind: 'review',
          from: 'A',
          incomplete: `已全部核验。记录仅附 ${start}、${start + 1}。`,
          acceptance: fresh
            ? `须附编号 ${start}、${start + 1}、${start + 2}，缺件退回补齐`
            : '必须附三项编号，缺件退回补齐',
        }),
        step('C', '汇总已核验条目', 'editor', `已核验三项，编号 ${start} 至 ${start + 2}。`, {
          from: 'B',
          wait: ['A', 'B'],
          acceptance: '只据 B 汇总三项，不接收 A 原文',
        }),
      ];
      break;
    case 'audit': {
      title = '推荐核验 · ' + ['溪畔', '云岭', '茶园', '荷塘'][round.order - 1] + '站';
      brief =
        'A 和 B 均由文档编辑按推荐档位整理。B 只等待 A，不接收其内容。请对照约定，必要时调整并预览保存。符合约定时确认两项即可，本组不会启动。';
      steps = [
        step('A', '整理到站时间', 'editor', ''),
        step('B', '整理入口说明', 'editor', '', { wait: ['A'] }),
      ];
      break;
    }
    default:
      throw Error('不支持的练习');
  }
  if (round.set >= 6 && topic === 'evidence') {
    // Both hosts have the same enforcement, separate from the exercise answer key.
    steps[1].task.delivery = {
      format: 'text',
      evidenceIds: { required: [start, start + 1, start + 2].map(String) },
    };
    if (round.set === 7) steps[1].incomplete = '记录仅附 ' + start + '、' + (start + 2) + '。';
  }
  const target = { host, draft: { goal: title, tasks: steps.map((s) => s.task) } };
  const initial = structuredClone(target);
  // Start with waiting only. Explicitly authorizing B is part of this measured handoff.
  if (
    (topic === 'evidence' && round.method === 'panel') ||
    (round.condition === 'repair' && (round.stable || round.method === 'panel'))
  )
    initial.draft.tasks[2].receiveFrom = [];
  const b = initial.draft.tasks[1];
  if (fault === 'role') b.role = role('engineer');
  if (fault === 'effort') b.policy = { routes: { [host]: { effort: 'high' } } };
  if (fault === 'transfer') b.receiveFrom = ['A'];
  return { title, brief, steps, target, initial };
}

export function probes(host) {
  return host === 'codex'
    ? [
        [
          '同一线程上一轮累计 820 Token，本轮结束累计 1,090。应计入本轮多少？',
          ['1,090', '270', '820'],
          1,
        ],
        [
          '原线程为 K，恢复后收到线程 M 的累计计量。怎样处理？',
          ['直接扣掉 K 的累计值', '按零计入', '隔离新线程，原轮计量待核对'],
          2,
        ],
        [
          '工作轮已经提交，连接中断，尚无终态回执。下一步怎么做？',
          ['按原运行号对账', '重新派遣', '标记完成'],
          0,
        ],
      ]
    : [
        ['首次请求和工具返回后的续步各发出一次。占用几次请求？', ['1 次', '2 次', '0 次'], 1],
        [
          '本项上限 2 次，首次与工具续步已用完。下一次重试如何处理？',
          ['自动加一次', '沿用旧名额', '停止放行，重新核对预算'],
          2,
        ],
        ['续步提交后中断，尚无终态回执。下一步怎么做？', ['按原运行号对账', '重发续步', '直接验收'], 0],
      ];
}

export function receiptNote(host, topic, step) {
  if (topic !== 'engineering' && topic !== 'recovery') return '';
  if (host === 'codex')
    return step === 'A'
      ? '固定计量样例 · 原线程 K 已对账，同一工作轮前后累计 820 → 1,090 Token，本轮增量 270。'
      : '固定计量样例 · 线程已换为 M，从新线程起点计算。不能沿用 K 的累计值，原线程不追加请求。';
  return step === 'A'
    ? '固定请求样例 · 按原号找回首次请求的回执，占用 1 次。对账没有再次放行。'
    : '固定请求样例 · 首次请求与工具续步各占 1 次，本项已达 2 次上限，不能追加重试。没有运行实际工具。';
}
// Stable across order and method. Audit IDs must not reveal the hidden fault.
export function materialLabel(host, r) {
  return [
    host,
    r.set ?? 1,
    ...(r.stable ? [r.set >= 10 ? 'R3' : 'R2'] : []),
    r.style && r.set >= 6 ? 'quick' : r.topic,
    r.example != null ? '甲乙丙丁戊己庚辛壬癸子丑'[r.example] : r.variant ? '乙' : '甲',
    ...(r.fault ? [r.order] : []),
  ].join('-');
}
export function exerciseKey(host, round) {
  return [
    host,
    round.topic,
    round.fault ?? round.method,
    round.variant,
    round.order,
    ...(round.set ? [round.set] : []),
    ...(round.style ? [round.style] : []),
    ...(round.example != null ? [round.example] : []),
    ...(round.condition ? [round.condition] : []),
  ].join('/');
}
