// Pure local transformations. The only outbound path for the conversation
// is the separately quoted, user-approved goal in review/adviser.mjs.
const digits = '零一二三四五六七八九十';
const numeric = (s) => (s === '两' ? 2 : /^\d+$/.test(s) ? Number(s) : digits.indexOf(s));
const id = (i) => 'T' + (i + 1);
const uniq = (xs) => [...new Set(xs)];
const fail = (msg) => {
  throw Error(msg);
};
const nameFor = (p, a) => p.members.find((m) => m.id === a)?.name ?? '待指定';
const label = (p, i) => {
  const actor = p.spec.steps[i].actor;
  const m = p.members.find((item) => item.id === actor);
  return id(i) + ' ' + nameFor(p, actor) + (m?.custom ? '（项目）' : '');
};
const show = (n) => (n == null ? '未设' : n.toLocaleString('zh-CN'));
export function questions(p, answered = []) {
  const { goal, steps } = p.spec;
  const list = [];
  const add = (key, label, text, options) => {
    if (!answered.includes(key)) list.push({ key, label, text, options });
  };
  if (
    steps.some((s) => !s.actor) ||
    (/推广|营销|宣传|策划|上线|发布/.test(goal) &&
      !/(文案|公告|手册|说明|指南|代码|检查|审核|提纲|标语|日志|演讲稿|邮件)/.test(goal))
  )
    add('delivery', '交付物', '这次最需要交付什么？', ['产品文案', '社群公告', '安装指南', '技术方案']);
  if (
    /推广|营销|宣传|文案|公告|手册|文档|指南|教程|品牌|标语|社群|邮件|产品介绍/.test(goal) &&
    !/受众|面向|写给|针对|读者|用户群|为.+?(?:作者|学生|客户|用户|开发者)/.test(goal)
  )
    add('audience', '受众', '主要写给谁看？', ['首次使用者', '现有用户', '专业读者']);
  if (
    /推广|营销|宣传|文案|公告|品牌|标语/.test(goal) &&
    !/渠道|社群|官网|首页|网站|公众号|邮件|小红书|抖音/.test(goal)
  )
    add('channel', '渠道', '准备在哪个渠道使用？', ['官网首页', '社群', '公众号']);
  if (!/以内|字数|长度|必须|验收|不超过|\d+\s*字|限制/.test(goal) && steps.every((s) => !s.acceptance))
    add(
      'criteria',
      '验收',
      '有什么必须满足的验收要求？',
      /文案|公告|标语/.test(goal)
        ? ['80 字以内', '提供两个版本', '只使用已核实事实']
        : ['标明信息来源', '列出未验证项', '附验收清单'],
    );
  if (!p.spec.budget.tokenLine)
    add('budget', '预算', '需要给正式分工设置 Token 暂停线吗？', ['5,000', '10,000', '30,000']);
  return list;
}
export function clarify(p, q, answer) {
  const spec = structuredClone(p.spec);
  const text = answer.trim();
  if (!text || text.length > 100) fail('请用 1 至 100 个字回答。');
  if (q.key === 'budget') {
    const amount = text.replace(/\s*tokens?$/i, '').trim();
    if (
      !/^(?:[1-9]\d*|[1-9]\d{0,2}(?:[,，]\d{3})+|(?:[一二三四五六七八九十两]|[1-9]\d*)[万千kK])$/.test(
        amount,
      )
    )
      fail('请输入正整数 Token 数量，例如 10000 或一万。');
    return adjust(p, '预算改为' + amount);
  } else {
    spec.goal += (/[。！？.!?]$/u.test(spec.goal) ? '' : '。') + q.label + '为' + text;
    if (spec.goal.length > 300) fail('合并后目标超过 300 字，请精简补充内容。');
    if (q.key === 'delivery' && spec.steps.length === 1) {
      const actor = /文案|宣传语|标语/.test(text)
        ? 'writer'
        : /公告|邮件|运营/.test(text)
          ? 'outreach'
          : /方案|代码|测试/.test(text)
            ? 'engineer'
            : /复核|审阅/.test(text)
              ? 'reviewer'
              : /教程|文档|指南|说明/.test(text)
                ? 'editor'
                : '';
      if (actor) {
        const s = spec.steps[0];
        if (actor !== s.actor) {
          s.extra = [];
          delete s.memory;
        }
        Object.assign(s, {
          actor,
          name: text.slice(0, 48),
          instruction: '按目标与限制准备' + text + '。仅交付草稿，不执行外部操作。',
        });
      }
    }
  }
  return spec;
}
function indexOfStep(p, spec, ref) {
  const word = ref.trim().replace(/^第([一二三四五六1-6])步$/, (_, n) => 'T' + numeric(n));
  const list = spec.steps
    .map((s, i) => [s, i])
    .filter(([s, i]) => [id(i), s.name, nameFor(p, s.actor)].includes(word));
  if (list.length !== 1) fail('“' + ref + '”无法唯一定位，请使用步骤编号，例如 T2。');
  return list[0][1];
}
function drop(spec, i) {
  const steps = spec.steps,
    removed = steps[i];
  if (steps.length === 1) fail('至少保留一个步骤，可以改换负责人。');
  const remap = (x) => id(Number(x.slice(1)) - 1 - (Number(x.slice(1)) > i + 1 ? 1 : 0));
  steps.splice(i, 1);
  for (const s of steps) {
    // Keep transitive ordering, never open a new path for upstream text.
    s.deps = uniq(s.deps.flatMap((x) => (x === id(i) ? removed.deps : [x])).map(remap));
    s.receiveFrom = s.receiveFrom.filter((x) => x !== id(i)).map(remap);
  }
}
const operation =
  /授权|直接运行|直接执行|启动任务|立刻启动|立即启动|发送给|发布到|自动推进|跳过审批|不设限|无限|取消预算|解除限制|删除文件|执行命令|npm publish|git push/i;
export function looksLikeAdjustment(text) {
  return (
    operation.test(text) ||
    /^(?:请|帮我)?(?:把|将|让)?(?:去掉|移除|取消|删除|增加|新增|添加|[Tt]\d|第.步|预算|[Tt]oken|并发|启动上限|每步请求|总请求|最多并行|最多同时|全部串行|.{2,10}(?:多写|再写|换成|改由))/.test(
      text.trim(),
    )
  );
}
export function adjust(p, message) {
  const spec = structuredClone(p.spec);
  if (operation.test(message)) fail('对话只能修改待审分工。执行、授权和对外操作需要独立确认。');
  const raw = message
    .trim()
    .replace(/[tＴ](\d)/g, 'T$1')
    .replace(/(\d)[,，](?=\d{3}(?:\D|$))/g, '$1');
  const commands = raw
    .split(/[，,。；;\n]|然后|并且/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!commands.length || commands.length > 8) fail('一次请给出 1 至 8 条简短调整。');
  const find = (r) => indexOfStep(p, spec, r);
  const member = (name) => {
    const matches = p.members.filter((m) => m.name === name);
    if (matches.length > 1) fail('多个身份都叫“' + name + '”，请在步骤详情中选择负责人。');
    return matches[0]?.id ?? fail('没有可用的“' + name + '”身份，请检查名称。');
  };
  const original = spec.steps.slice();
  for (const [position, cmd] of commands.entries()) {
    const t = cmd.replace(/^(?:请把|请将|请让|帮我把|帮我将|请|帮我|把|将|让)/, '').replace(/\s+/g, '');
    let m;
    if (
      (m = t.match(
        /^(预算(?:上限)?|tokens?(?:预算|暂停线|上限)?|并发(?:数|上限)?|最多并行|最多同时(?:执行|跑)?|启动(?:数|上限|次数)|总请求(?:数|上限)?|每步请求(?:数|上限)?)(?:改为|改成|调整到|调到|调整为|限制为|限制在|控制在|最多|不超过|设为|降到|提高到|到|为|=)?(\d+|[一二三四五六七八九十两])([万千kK]?)(?:tokens?|次|个任务|个|步)?(?:以内)?$/i,
      ))
    ) {
      const value = numeric(m[2]) * (!m[3] ? 1 : m[3] === '万' ? 10000 : 1000);
      if (!Number.isSafeInteger(value) || value < 1 || value > 1e10)
        fail('预算必须是 1 至 100 亿之间的整数。');
      if (/并|同时/.test(m[1])) spec.maxParallel = value;
      else if (/启动/.test(m[1])) spec.budget.startLimit = value;
      else if (/请求/.test(m[1])) {
        if (!spec.requestLimit) fail('仅真实 DSH 支持请求次数上限。');
        if (m[1].startsWith('总')) spec.budget.requestLimit = value;
        else spec.requestLimit = value;
      } else spec.budget.tokenLine = value;
    } else if (/^(全部|改为|全程|按顺序)?(?:串行|逐个|依次)(?:执行)?$/.test(t)) {
      spec.maxParallel = 1;
      spec.steps.forEach((s, i) => {
        if (i) s.deps = uniq([...s.deps, id(i - 1)]);
      });
    } else if ((m = t.match(/^(.+?)(?:与|和|、)(.+?)(?:改为|一起)?并行(?:执行)?$/))) {
      const [a, b] = [find(m[1]), find(m[2])].sort((x, y) => x - y);
      if (a === b) fail('请选择两个不同的步骤。');
      const s = spec.steps[b];
      s.deps = s.deps.filter((x) => x !== id(a));
      s.receiveFrom = s.receiveFrom.filter((x) => x !== id(a));
      if (s.deps.some((x) => Number(x.slice(1)) > a)) fail('还有中间依赖，请在交接区先核对。');
      if (spec.maxParallel < 2) fail('当前并发上限为 1，请先明确提高并发上限。');
    } else if ((m = t.match(/^(.+?)(只等待|等待并接收|等待|不等待)(T[1-6])$/))) {
      const i = find(m[1]),
        s = spec.steps[i],
        dep = m[3];
      if (find(dep) >= i) fail('只能等待前面的步骤。');
      s.deps = s.deps.filter((x) => x !== dep);
      s.receiveFrom = s.receiveFrom.filter((x) => x !== dep);
      if (m[2] !== '不等待') s.deps.push(dep);
      if (m[2] === '等待并接收') s.receiveFrom.push(dep);
    } else if ((m = t.match(/^(?:去掉|删除|移除|取消)(.+)$/))) {
      drop(spec, find(m[1]));
    } else if ((m = t.match(/^(.+?)(?:换成|改成|改为|交给|换为|改由|由)(.+?)(?:负责)?$/))) {
      const s = spec.steps[find(m[1])],
        a = member(m[2]);
      if (s.actor !== a) {
        s.actor = a;
        s.extra = [];
        delete s.memory;
      }
    } else if (
      (m = t.match(/^(.+?)(多写|写|提供|给出|再写|增加|再给)([一二两三四五六七八九十1-9]|10)个?版本$/))
    ) {
      const s = spec.steps[find(m[1])];
      s.acceptance +=
        (s.acceptance ? '。' : '') +
        (/多写|再写|增加|再给/.test(m[2]) ? '额外提供' : '提供') +
        numeric(m[3]) +
        ' 个不同版本';
    } else if ((m = t.match(/^(?:最后)?(?:加上|增加|新增|添加)(?:一步|一个)?(.+)$/))) {
      if (spec.steps.length >= 6) fail('最多六步，请先合并或移除步骤。');
      const actor = member(m[1]),
        deps = spec.steps.map((_, i) => id(i)).filter((x) => !spec.steps.some((s) => s.deps.includes(x)));
      spec.steps.push({
        actor,
        name: m[1] + '交付',
        instruction: '根据总目标完成本身份负责的工作，材料不足时列出缺口。',
        deps,
        receiveFrom: [],
        acceptance: '',
        extra: [],
      });
    } else fail('未识别“' + cmd + '”。本次全部保留原样，可试“去掉 T2，预算改为 10000”。');
    if (
      original.some((s, i) => spec.steps[i] !== s) &&
      commands.slice(position + 1).some((s) => /T\d|第.步/.test(s))
    )
      fail('增删步骤会改变编号，请分两次调整。');
  }
  if (JSON.stringify(spec) === JSON.stringify(p.spec)) fail('当前分工已经满足这条调整。');
  return spec;
}
export function differences(before, after) {
  const a = before.spec,
    b = after.spec,
    lines = [];
  if (a.goal !== b.goal) lines.push('目标更新为 ' + b.goal);
  const controls = [
    ['并发上限', a.maxParallel, b.maxParallel],
    ['启动上限', a.budget.startLimit, b.budget.startLimit],
    ['Token 暂停线', a.budget.tokenLine, b.budget.tokenLine],
    ['每步请求', a.requestLimit, b.requestLimit],
    ['总请求', a.budget.requestLimit, b.budget.requestLimit],
  ];
  for (const [title, old, n] of controls)
    if (old !== n)
      lines.push(
        title +
          '　' +
          show(old) +
          ' → ' +
          show(n) +
          (old != null && (n == null || n > old) ? '（上调）' : ''),
      );
  // Match surviving work first. Reindexing a dependency after a removal
  // must not display a spurious change of ownership or a second deletion.
  const unused = new Set(a.steps.map((_, i) => i));
  const from = b.steps.map((y) => {
    const j = a.steps.findIndex(
      (x, i) =>
        unused.has(i) && x.actor === y.actor && x.name === y.name && x.instruction === y.instruction,
    );
    unused.delete(j);
    return j;
  });
  for (const [i, j] of from.entries())
    if (j < 0 && unused.has(i)) {
      from[i] = i;
      unused.delete(i);
    }
  for (const j of unused) lines.push('移除 ' + label(before, j) + ' · ' + a.steps[j].name);
  for (const [i, y] of b.steps.entries()) {
    const j = from[i],
      x = a.steps[j];
    if (j === i && JSON.stringify(x) === JSON.stringify(y)) continue;
    const describe = (s, p, index) =>
      label(p, index) +
      ' · ' +
      s.name +
      ' · ' +
      (s.deps.length ? '等待 ' + s.deps.join('、') : '独立') +
      ' · ' +
      (s.receiveFrom.length ? '接收 ' + s.receiveFrom.join('、') : '不收正文');
    const desc = describe(y, after, i);
    if (!x) lines.push('增加 ' + desc);
    else if (j !== i || describe(x, before, j) !== desc)
      lines.push((j === i && x.actor === y.actor ? '调整 ' : label(before, j) + ' → ') + desc);
    const capabilities = (p, k) =>
      (p.info[k]?.extensions ?? []).map((e) => e.name ?? '不可用').join('、') || '无';
    if (capabilities(before, j) !== capabilities(after, i))
      lines.push(id(i) + ' 能力 · ' + capabilities(after, i));
    if (JSON.stringify(x?.memory) !== JSON.stringify(y.memory))
      lines.push(
        id(i) +
          ' 项目记忆 · ' +
          (after.info[i]?.memory?.map((n) => n.title).join('、') || '移除全部引用'),
      );
    if ((x?.acceptance ?? '') !== y.acceptance)
      lines.push(id(i) + ' 验收 · ' + (y.acceptance || '按身份标准'));
    if (y.instruction !== x?.instruction) lines.push(id(i) + ' 要求 · ' + y.instruction);
  }
  return lines;
}
