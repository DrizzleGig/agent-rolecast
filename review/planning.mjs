import { randomUUID } from 'node:crypto';
import { bindings } from '../dist/planner/index.js';
import { matchCustom, matchRole } from '../dist/planner/match.js';
import { shape, str, integer, choose, array } from '../dist/planner/schema.js';
import { compile, digest, ensure } from './contract.mjs';
import { financialView } from './budget.mjs';
import { bases, hosts, recipe, bindSteps, compileWorkflow } from './workflow.mjs';
import { memoryHints, withMemory, resolveMemory, materializeMemory } from './memory.mjs';
import { studioItems } from './studio.mjs';

const external =
  /发布|上线|付款|删除|推送|发给|发送|下架|部署|上传|提交|publish|deploy|delete|send\b|push\b/i;
const serial = /串行|逐个|依次|不可?并行|不要并行|顺序执行|sequential/i;
const merge = /汇总|合并|整合|综合|定稿|汇编|统稿|synthesi[sz]e|merge|combine/i;
const negative =
  /^(?:请)?(?:不用|不要|无需|不必|别|禁止|跳过|不要再|不做|不需要|不发|不写|不审核|不检查|无需再|do not\b|don't\b|skip\b|no\b)/i;
const domains = {
  engineer: /代码|故障|架构|测试|修复|排查|开发|接口|bug|code|test\b|debug/i,
  editor:
    /拆解需求|需求分析|文档|手册|日志|说明|教程|清单|梳理|研究|分析|调研|受众|事实|资料|大纲|总结|提取|readme|documentation|changelog|outline|research|summar/i,
  writer: /文案|宣传|广告|正文|撰写|写作|标语|短句|故事|copy\b|slogan|write\b/i,
  outreach: /公告|社群|推文|运营|邮件|通知|推广|渠道|newsletter|announcement|outreach/i,
  reviewer: /验收|复查|检查|审核|核查|风险|校对|审校|review|audit|verify/i,
};
const activity =
  /^(?:请|帮我|为.+?的)?(?:创作|整理|生成|撰写|写|设计|起草|归纳|评估|核对|校验|制作|制定|确认|规划|分析|调研|检查|提取|列出|修改|拟定|完成|编写|处理|收集|考虑|准备|输出|汇总|翻译|测试|实现|修复|做|读)/;
const check = /审阅|复核|审核|审查|审稿|把关|验收|核对|核查|校对|校验|评审|审校|review|audit|verify/i;
const word = (v) =>
  v
    .trim()
    .replace(
      /^(?:请|帮我|需要|包括|包含|分别|首先|先|再|由|请让|让|然后|最后|接着|并行|同时|并且|并|以及|请将|first\b|then\b|finally\b|in parallel\b)\s*/gi,
      '',
    )
    .trim();
const code = (i) => 'T' + (i + 1);
const brief = (s) => [...s].slice(0, 23).join('');
const actorOf = (text, custom) => {
  const match = matchCustom(text, custom);
  if (match === null) return ['', '多个项目身份同样匹配，请指定负责人'];
  if (match) return [match, '匹配项目身份名称或关键词'];
  const named = bases.find((b) => text.includes(b.card.name));
  if (named) return [named.id, '任务中点名了身份'];
  if (check.test(text)) return ['reviewer', '需要对照要求独立核查'];
  if (merge.test(text)) return ['editor', '需要整合上游交付'];
  const known = matchRole(text);
  if (known && known !== 'release') return [known, '匹配身份擅长的交付内容'];
  for (const [id, re] of Object.entries(domains))
    if (re.test(text)) return [id, '识别到' + text.match(re)[0] + '相关工作'];
  if (external.test(text)) return ['editor', '仅整理操作清单，留给负责人处理'];
  return ['', '未识别到明确工种，请补充交付物或指定身份'];
};

// A clause can introduce a new phase or another deliverable in the current phase.
// Never derive access, materials or an executable action from the user's words.
export function propose(goal, custom = []) {
  const strict = serial.test(goal);
  // Expand a broad preparation request only when it does not specify its own work list.
  const launch =
    /(?:准备|策划|规划|筹备|制定).{0,14}(?:上线|发布|发版)(?:工作|计划|方案|流程)?[。.!！]?$/i.test(
      goal,
    ) &&
    !/[，,、;；]|先|再|仅|只|不要|无需|不必|包括/.test(goal) &&
    matchCustom(goal, custom) === undefined;
  const text = (
    launch ? '梳理已知变更与材料缺口，然后并行整理更新日志、起草公告，最后复核发布材料' : goal
  )
    .replace(
      /(?:但|也|并)?(?=(?:不要|不用|不必|无需|禁止|不需要|别再|不发|不写|不审|不检查|do not\b|don't\b))/gi,
      '，',
    )
    .replace(/(?:不要|禁止|不必|无需|不允许|不|避免)并行/g, '串行')
    .replace(
      /(?:不要|不用|不必|无需|禁止|不需要|不发|不写|不审|不检查|do not\b|don't\b)[^，,。\n；;]*/gi,
      (s) => s.replace(/(?:以及|和|、|并且|\band\b)/gi, ' / '),
    )
    .replace(/(?:，|,)\s*并行/g, '\n并行')
    .replace(/同时|in parallel/gi, '、并行')
    .replace(
      /(?:，|,)?\s*(?:然后|接着|之后|随后|最后|再(?=并行|分别|同时|由|请|让|写|做|审|检查|生成|整理|汇总|核|编|提|改|将|合并|起草|输出|交给|用|撰|制作|发|校|读|开发|翻译|测试|定稿|形成|分析)|\b(?:and then|then|finally)\b)\s*[,，]?/gi,
      '\n',
    )
    .replace(
      /(?:并且|以及|[和与](?=写|审|起草|撰写|整理|宣传文案|推广文案|宣传语|产品文档|更新|安装指南|安装说明|使用手册|文案|公告|检查|文档|生成|制作|测试|修改|运营|工程师|README)|并(?=写|审|起草|撰写|整理|检查|生成|制作|测试|补充|补单元|修复|修改|汇总|复核|合并|定稿|发布|上线|发送|部署)|\band\b)/gi,
      '、',
    );
  const phases = [],
    skipped = [];
  let requestedParallel = false;
  for (let phase of text.split(/[\n;；。]+/)) {
    const explicit = !strict && /并行|分别/i.test(phase);
    const start = phase.match(/(?:包括|包含|分为|如下|任务如下)[：:]?/);
    if (start) phase = phase.slice(start.index + start[0].length);
    // "让甲和乙分别做 A 和 B" pairs people and deliverables positionally.
    const [names, work, ...rest] = phase.split('分别');
    if (work && !rest.length) {
      const people = names.split(/[、和与]/).map(word);
      const jobs = work.split(/[、和与]/);
      if (
        people.length > 1 &&
        people.length === jobs.length &&
        people.every((n) => n && [...custom, ...bases.map((b) => b.card)].some((x) => n.endsWith(x.name)))
      ) {
        phase = people.map((n, i) => n + jobs[i]).join('、');
      }
    }
    const parts = phase
      .split(/[，,、：:]/)
      .map(word)
      .filter(Boolean);
    let group = [];
    const finish = () => {
      if (group.length) phases.push(group);
      group = [];
    };
    for (const part of parts) {
      if (negative.test(part)) {
        skipped.push(brief(part));
        continue;
      }
      if (/^(?:串行|逐个|依次|顺序执行|直至完成)$/.test(part)) continue;
      if (
        parts.length > 1 &&
        /^(?:适合|限于|字数|不得超过|语气|风格|适用于|用于|受众是|字数限制|每条不超过|长度|要求为|控制在|面向人群)/.test(
          part,
        )
      )
        continue;
      const [actor, why] = actorOf(part, custom);
      if (!actor && !activity.test(part) && !why.startsWith('多个') && parts.length > 1) continue;
      if (
        /^(?:给|为|面向|针对)/.test(part) &&
        !activity.test(part) &&
        parts.length > 1 &&
        !/写|做|制作|整理|检查|起草|分析|编辑/.test(part)
      )
        continue;
      const join = merge.test(part) || /根据上一步|基于(?:上述|前文|结果)|据此|在此基础上/.test(part);
      const review = actor === 'reviewer' && !explicit;
      const conflict = group.some((s) => s.actor === actor);
      if (
        strict ||
        join ||
        review ||
        (!explicit &&
          (conflict ||
            group.some(
              (s) =>
                s.actor === 'engineer' ||
                s.actor === 'reviewer' ||
                /调研|大纲|梳理|提取|分析受众/.test(s.name),
            )))
      )
        finish();
      if (group.length) requestedParallel = true;
      const outside =
        external.test(part) && !/发布说明|发布文案|发布公告|发布材料|发布前|发布计划|发布清单/.test(part);
      group.push({
        actor,
        why,
        name: outside ? '操作前核对清单' : brief(part),
        instruction: outside
          ? '只撰写操作前的核对清单和需要负责人决定的事项，不执行任何外部操作。'
          : '本步仅负责「' + part + '」。遵守总目标中的限制，只提交本步成果，材料不足时列出缺口。',
        acceptance: '',
      });
    }
    finish();
  }
  const steps = [];
  let previous = [];
  for (const group of phases) {
    const next = [];
    for (const item of group) {
      next.push(code(steps.length));
      const deps = [...previous];
      steps.push({ ...item, id: code(steps.length), deps, receiveFrom: [...deps], extra: [] });
    }
    previous = next;
  }
  if (!steps.length)
    steps.push({
      actor: '',
      why: '请确认要交付的内容',
      id: 'T1',
      name: '确认任务范围',
      instruction: '先澄清目标、范围与限制，不执行任何外部操作。',
      acceptance: '',
      deps: [],
      receiveFrom: [],
      extra: [],
    });
  ensure(steps.length <= 6, 'INPUT', '识别到超过 6 个步骤，请分两次规划或合并相关交付物。');
  return { steps, strict, skipped, requestedParallel };
}

function matches(items, step, template, goal, pinned) {
  const text = (step.name + ' ' + step.instruction).toLowerCase();
  const score = (m) => {
    if (m.roles.length && !m.roles.includes(template)) return 0;
    const name = m.name.toLowerCase(),
      meta = (name + ' ' + m.description).toLowerCase();
    if (text.includes(name)) return 10;
    if (goal.toLowerCase().includes(name)) return 8;
    if (m.roles.includes(template)) return 6;
    if (domains[template]?.test(meta)) return 4;
    return name.split(/[-_ ]/).some((w) => w.length >= 3 && text.includes(w)) ? 3 : 0;
  };
  const ranked = items
    .filter((m) => !pinned.some((p) => p.id === m.id))
    .map((m) => ({ m, n: score(m) }))
    .filter((x) => x.n)
    .sort((a, b) => b.n - a.n || a.m.name.localeCompare(b.m.name));
  return ['skill', 'tool']
    .flatMap((k) => ranked.filter((x) => x.m.kind === k).slice(0, 3))
    .map(({ m, n }) => ({ ...m, reason: n >= 8 ? '名称匹配' : n === 6 ? '声明支持该身份' : '内容相关' }));
}

// Edits are data, never a wire-format draft. Rebuild every card and contract on the server.
function planFor(e, spec, catalog, id, db) {
  const { host } = spec;
  const goal = str(spec.goal, '目标', 300),
    custom = studioItems(e.roles);
  const members = [
    ...custom.map(({ id, name, template }) => ({ id, name, template, custom: true })),
    ...bases.map((b) => ({ id: b.id, name: b.card.name, template: b.id })),
  ];
  const generated = spec.steps === undefined ? propose(goal, custom) : null;
  const raw =
    generated?.steps ??
    array(spec.steps, '步骤', (v) =>
      shape(
        v,
        ['name', 'instruction', 'acceptance', 'actor', 'deps', 'receiveFrom', 'extra', 'memory'],
        '步骤',
      ),
    );
  ensure(raw.length >= 1 && raw.length <= 6, 'INPUT', '每次规划支持 1 至 6 步');
  const maxParallel = integer(spec.maxParallel ?? (serial.test(goal) ? 1 : 2), '并发', 1, 6);
  const attached = [];
  const steps = raw.map((r, i) => {
    const earlier = raw.slice(0, i).map((_, j) => code(j));
    const refs = (v, ids) => {
      const list = array(v, '前序步骤', (x) => choose(x, ids, '仅可依赖已列出的前序步骤'));
      ensure(new Set(list).size === list.length, 'INPUT', '前序步骤重复');
      return ids.filter((x) => list.includes(x));
    };
    const deps = refs(r.deps, earlier),
      receiveFrom = refs(r.receiveFrom, deps);
    const actor = choose(r.actor, ['', ...members.map((m) => m.id)], '身份已变更，请重新选择。身份');
    const extra = Array.isArray(r.extra) && !r.extra.length ? [] : bindings(r.extra);
    const notes = r.memory === undefined ? [] : resolveMemory(db, r.memory, actor);
    attached.push(notes);
    return {
      ...(notes.length ? { memory: notes.map(({ id, version }) => ({ id, version, actor })) } : {}),
      actor,
      name: r.name,
      instruction: r.instruction,
      acceptance: r.acceptance,
      deps,
      receiveFrom,
      extra,
    };
  });
  const recipeSteps = recipe(
    {
      template: 'editor',
      keywords: [],
      steps: steps.map((s, i) => ({
        actor: s.actor || 'editor',
        name: s.name,
        ...(attached[i].length
          ? materializeMemory(s, attached[i])
          : { instruction: s.instruction, acceptance: s.acceptance }),
        carry: false,
      })),
    },
    false,
    true,
  ).steps;
  bindSteps(e, recipeSteps, [], [host]);
  const draft = compileWorkflow(e.roles, { id: 'planning' }, recipeSteps, goal);
  draft.maxParallel = maxParallel;
  const problems = [],
    details = {};
  for (const [i, t] of draft.tasks.entries()) {
    const s = steps[i],
      member = members.find((m) => m.id === s.actor);
    const card = draft.roles[t.role.split('@')[0]],
      pins = card.bindings ?? [];
    const local = pins.filter((x) => x.host === host);
    if (!member) problems.push(t.id + ' 需指定身份，暂按文档编辑试算');
    if (pins.length && !local.length) problems.push(t.id + ' 仅在其他宿主配置了能力，请先核对身份');
    const candidates = member ? matches(catalog.items, s, member.template, goal, local) : [];
    for (const ref of s.extra) {
      ensure(ref.host === host && ref.required, 'SCOPE', '只能附加当前宿主已选定的必需能力');
      const { meta } = e.capabilities.get(ref);
      ensure(
        member && (!meta.roles.length || meta.roles.includes(member.template)),
        'INPUT',
        '身份不适用此能力',
      );
    }
    if (s.extra.length) card.bindings = bindings([...pins, ...s.extra]);
    delete t.dependsOn;
    delete t.receiveFrom;
    if (s.deps.length) {
      t.dependsOn = s.deps;
      t.receiveFrom = s.receiveFrom;
    }
    const guess = generated?.steps[i];
    details[t.id] = {
      why:
        guess?.why ??
        (!member ? '请指定身份' : member.custom ? '项目身份 · 使用已保存的配置' : '按当前选择试算'),
      candidates,
      baseCount: local.length,
    };
  }
  const budget = {
    action: 'pause',
    startLimit: steps.length,
    ...(spec.budget === undefined
      ? {}
      : shape(
          spec.budget,
          ['startLimit', 'tokenLine', 'unit', 'rates', 'costLine', 'requestLimit'],
          '预算',
        )),
  };
  const dsh = e.runtime?.host === 'dsh';
  ensure(
    dsh || (!Object.hasOwn(spec, 'requestLimit') && budget.requestLimit === undefined),
    'INPUT',
    '仅真实 DSH 支持请求上限',
  );
  const input = {
    host,
    draft,
    budget,
    ...(dsh ? { requestLimit: spec.requestLimit ?? 4, retryLimit: 0 } : {}),
  };
  const { doc } = compile(e.who.scope, id, 1, input, null, e.roles, e.runtime, new Set(), e);
  const { rows, summary } = financialView(
    e,
    doc,
    doc.rows.map((r) => ({ ...r, state: 'pending', run: null, waiting: r.contract.deps })),
  );
  const info = rows.map((r, i) => {
    const c = r.contract;
    for (const b of c.blocked) problems.push(r.id + ' ' + b);
    return {
      ...details[r.id],
      ...(attached[i].length ? { memory: attached[i] } : {}),
      id: r.id,
      wave: r.wave,
      route: c.route,
      actor: c.persona.card.name,
      delivery: c.deliverable,
      acceptance: c.acceptance,
      extensions: c.extensions?.items ?? [],
      tokens: r.estimate.tokens,
      high: r.estimate.high,
      requests: r.estimate.requests,
      warnings: r.budgetWarnings ?? [],
    };
  });
  const existing = e.runtime ? e.findDraft(doc) : undefined;
  const notices = [
    ...summary.stops,
    ...summary.warnings,
    ...info.flatMap((r) => r.warnings.map((w) => r.id + ' ' + w)),
  ];
  if (dsh && rows.some((r) => r.estimate.rule === 'p15'))
    notices.push('必需检查插件每步至少预留一次工具调用和一次续步。');
  if (summary.paused.length) notices.push(summary.paused.join('、') + ' 预计触发预算暂停');
  if (external.test(goal)) notices.push('只准备材料，不执行发布、发送或文件改动。');
  if (generated?.skipped.length)
    notices.push('以下限制保留在总目标中，不单独派遣：' + generated.skipped.join('、'));
  if (catalog.notices.length) notices.push('部分宿主能力无法核实，只推荐可读取的能力。');
  const { action, ...limits } = budget;
  const result = {
    spec: {
      goal,
      host,
      steps,
      maxParallel,
      budget: limits,
      ...(dsh ? { requestLimit: input.requestLimit } : {}),
    },
    live: !!e.runtime,
    members,
    info,
    forecast: summary.forecast,
    notices,
    problems,
    existing,
  };
  // Keep the id stable only across this preview and its validation pass.
  return {
    input,
    result,
    seal: digest({
      doc,
      info: info.map(({ candidates, why, ...rest }) => rest),
      forecast: summary.forecast,
      problems,
      existing,
    }),
  };
}

// One short-lived, single-use preview per panel session. No ledger records until explicit save.
const pending = new WeakMap();
export async function previewPlan(e, session, value, rescan = false) {
  ensure(typeof rescan === 'boolean', 'INPUT', '重新发现能力需要布尔值');
  const spec = structuredClone(
    shape(value, ['host', 'goal', 'steps', 'maxParallel', 'budget', 'requestLimit'], '智能规划'),
  );
  const host = choose(spec.host, hosts, '宿主');
  const id = randomUUID(),
    key = randomUUID();
  const entry = { session, id, key, spec };
  pending.set(e, entry);
  // An explicit recalculation can recover after a temporarily missing plugin.
  // Keep the selected hashes intact, even when the catalog has new versions.
  const cached = !rescan && spec.steps && e.capabilities.catalogs.get(host);
  const catalog = cached
    ? {
        items: [...cached.entries.values()].map((x) => x.meta),
        unavailable: cached.unavailable,
        notices: cached.notices,
      }
    : await e.capabilities.scan(host);
  const { result, seal } = withMemory(e, spec, false, (db) => planFor(e, spec, catalog, id, db));
  if (result.info.some((r) => r.memory)) entry.memorySeal = digest([session, id, seal]);
  entry.reviewNeeded = result.info.some((r) => r.memory?.some((n) => n.flags?.length));
  result.memoryHints = memoryHints(e, result.spec);
  if (entry.reviewNeeded) result.reviewNeeded = true;
  ensure(pending.get(e) === entry, 'STALE', '规划已刷新，请重新试算');
  entry.ready = true;
  entry.until = Date.now() + 300000;
  if (!result.problems.length) Object.assign(entry, { seal, expires: Date.now() + 300000 });
  return {
    ...result,
    revision: id,
    key: entry.seal ? key : null,
    ...(entry.memorySeal ? { memorySeal: entry.memorySeal } : {}),
  };
}
export function currentBrief(e, session, revision) {
  const p = pending.get(e);
  ensure(
    p?.session === session && p.id === revision && p.ready && Date.now() < p.until,
    'STALE',
    '规划已改变，请重新试算后再请求建议',
  );
  return str(p.spec.goal, '目标', 300);
}
export async function savePlanned(e, session, key, ack, memorySeal, warningAck) {
  const p = pending.get(e);
  ensure(
    ack === true && p?.seal && p.session === session && p.key === key && Date.now() < p.expires,
    'STALE',
    '请在当前面板重新试算并确认分工',
  );
  ensure(memorySeal === p.memorySeal, 'CONSENT', '请先逐步核对本次引用的项目记忆。');
  ensure(!p.reviewNeeded || warningAck === true, 'CONSENT', '请单独确认有提醒的记忆及其接收范围。');
  const saving = {};
  pending.set(e, saving);
  const catalog = await e.capabilities.scan(p.spec.host);
  return withMemory(e, p.spec, true, (db) => {
    const { input, seal, result } = planFor(e, p.spec, catalog, p.id, db);
    ensure(
      seal === p.seal && pending.get(e) === saving && Date.now() < p.expires,
      'STALE',
      '身份、能力或预算发生变化，请重新试算',
    );
    return result.existing ?? e.create(input);
  });
}
