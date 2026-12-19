import { scopeOptions, scopeNames } from './scopes.mjs';
import { ruleEditor, readRule, listenForTests } from '../panel/delivery.mjs';
import {
  checkDelivery,
  builtinIds,
  templates,
  describe,
  persona,
  parseRef,
  controlLabels,
  entries,
  example,
  eventExample,
  exportCard,
  previewCard,
  parseJSON,
  plan,
  snapshot,
} from '../dist/planner/index.js';

listenForTests(checkDelivery);
const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const fields = {
  name: '名称',
  duty: '负责什么',
  deliverable: '交付物',
  acceptance: '如何验收',
  audience: '受众',
  style: '表达习惯',
  materials: '可用材料',
  exclusions: '不接手的工作',
  escalation: '什么时候交回负责人',
};
const mode = { agent: '智能体', script: '本地清单', manual: '人工', hold: '待核实', continue: '原会话' };
const states = { draft: '草稿', blocked: '受阻', waiting: '待前序', partial: '部分待核实' };
const kinds = {
  diagnose: '故障诊断',
  review: '证据审阅',
  design: '设计判断',
  build: '实现与测试',
  document: '文档',
  outreach: '运营',
  verify: '核包检查',
  general: '通用',
};
const short = {
  'gpt-6.2-sol': '6.2 Sol',
  'gpt-6.3-astra': '6.3 Astra',
  'gpt-6-luna': '6 Luna',
  'deepseek-flash': 'Flash',
  'deepseek-v4-pro': 'V4 Pro',
};
const dots = (items) => items.filter(Boolean).map(esc).join(' · ');
const badge = (s, style = 'neutral') => `<span class="pill ${style}">${esc(s)}</span>`;
const btn = (action, label, cls = '', value = '') =>
  `<button type="button" data-action="${action}" data-value="${esc(value)}" class="${cls}">${esc(label)}</button>`;
const route = (r) => (short[r.model] ?? r.model) + ' / ' + r.effort;
const keys = (values) => Object.fromEntries(values.map((v) => [v, v]));
function select(key, label, options, value) {
  const all = { ...options };
  if (value && !Object.hasOwn(all, value)) all[value] = value + '（目录外）';
  return `<label>${esc(label)}<select name="${key}" data-key="${key}">${Object.entries(all)
    .map(([k, v]) => `<option value="${esc(k)}" ${value === k ? 'selected' : ''}>${esc(v)}</option>`)
    .join('')}</select></label>`;
}
function input(k, label, value = '', long = false, required = false, full = false) {
  const tag = required ? 'required' : '';
  return `<label class="${full ? 'span' : ''}">${esc(label)}${long ? `<textarea name="${k}" ${tag}>${esc(value)}</textarea>` : `<input name="${k}" ${tag} value="${esc(value)}">`}</label>`;
}
const split = (s) =>
  s
    .split(/[,，\n]/)
    .map((x) => x.trim())
    .filter(Boolean);
const roleId = (r) => parseRef(r).id;
const modelChoices = (cap) =>
  Object.fromEntries(cap.models.map((m) => [m.model, short[m.model] + ' · ' + m.model]));
const effortChoices = (cap) => keys([...new Set(cap.models.flatMap((m) => m.efforts))]);
const policyOptions = (cap, prefix, policy = {}) =>
  `<div class="grid span">${select(prefix + 'model', '锁定模型', { '': '自动推荐', ...modelChoices(cap) }, policy.model ?? '')}${select(prefix + 'effort', '锁定思考档位', { '': '自动推荐', ...effortChoices(cap) }, policy.effort ?? '')}</div>`;
let editing = false;
let data = example(),
  host = 'codex',
  section = 'tasks',
  selected = 'T3',
  member = 'builtin/editor',
  view,
  temp,
  dialogSubmit,
  noticeTimer,
  openAs,
  serial = 0;
const allCards = () => ({
  ...Object.fromEntries(builtinIds.map((id) => ['builtin/' + id, templates[id]])),
  ...data.roles,
});
const people = () =>
  Object.fromEntries(Object.entries(allCards()).map(([id, c]) => [id, c.name + ' · ' + id]));
const current = () => view.rows.find((r) => r.id === selected) ?? view.rows[0];
const original = () => data.tasks.find((t) => t.id === current().id);
function notify(message) {
  clearTimeout(noticeTimer);
  $('notice').textContent = message;
  $('notice').hidden = false;
  noticeTimer = setTimeout(() => ($('notice').hidden = true), 4500);
}
function change(fn) {
  const next = structuredClone(data);
  fn(next);
  plan(next, host);
  data = next;
  render();
}
function render() {
  view = plan(data, host);
  editing = false;
  $('planNav').className = section === 'tasks' ? 'on' : '';
  $('teamNav').className = section === 'team' ? 'on' : '';
  $('app').innerHTML = section === 'tasks' ? tasks() : team();
}
function tasks() {
  const h = view.host,
    row = current(),
    summary = view.summary;
  const endpoint = Object.fromEntries(
    entries[host].map((key) => [key, snapshot(host, { entry: key }).name]),
  );
  const labels = Object.fromEntries(view.rows.map((r) => [r.id, r.role.card.name]));
  return `<div class="between title"><div><h1>${esc(view.goal)}</h1><p>${summary.tasks} 项工作 · 首批 ${summary.firstWaveAgents} 个智能体候选 · ${summary.blocked} 项受阻 · 主会话 ${esc(view.main)}，保持不变</p></div><div class="group">${btn('fresh', '新建方案', 'soft')}${btn('goal', '编辑目标', 'plain')}${btn('swap', '换个示例', 'plain')}</div></div>
 <section class="strip"><div class="label">规划宿主<div class="switch">${btn('host', 'Codex', host === 'codex' ? 'on' : '', 'codex')}${btn('host', 'DSH', host === 'dsh' ? 'on' : '', 'dsh')}</div></div>
 ${select('entry', '执行入口', endpoint, h.entry)}${select('preference', '推荐倾向', { balanced: '平衡', economy: '优先节省', speed: '优先速度', quality: '优先质量' }, view.preference)}
 ${select('control', '最低核验要求', controlLabels, data.policy?.control ?? 'dispatch')}</section>
 <div class="board"><div><section class="panel"><div class="panelhead between"><h2>任务分工<span class="count">按依赖排序</span></h2><div class="group">${btn('saveReport', '导出分工', 'plain')}${btn('add', '新增任务', 'soft')}</div></div>
 <div class="legend tableline"><span class="number">编号</span><span>任务 / 人设</span><span>模型 / 思考档位</span><span style="justify-self:end">安排</span></div>
 ${view.rows
   .map(
     (
       r,
     ) => `<button type="button" data-action="select" data-value="${esc(r.id)}" class="task tableline ${row.id === r.id ? 'active' : ''}">
 <span class="number">${esc(r.id)}</span><span><b>${esc(r.title)}</b><small>${dots([r.role.card.name, r.waitFor.length && '等待 ' + r.waitFor.join('、'), r.waitFor.length && '接收 ' + (r.receiveFrom.join('、') || '无')])}</small></span>
 <span><b>${esc(r.route ? route(r.route) : r.method === 'agent' ? '无可用组合' : mode[r.method])}</b><small>${esc(r.control ? h.controlLabel : r.method === 'script' ? '不新增模型' : '自行处理')}</small></span>
 ${badge(r.state === 'blocked' || r.state === 'partial' ? states[r.state] : r.wave ? '第 ' + r.wave + ' 批' : r.control?.required === 'advice' ? '仅建议' : states[r.state], r.state)}</button>`,
   )
   .join('')}
 <div class="pad muted">${
   view.waves
     .map(
       (w) =>
         '第 ' +
         w.wave +
         ' 批 ' +
         w.ids
           .map((id) => labels[id])
           .map(esc)
           .join('、'),
     )
     .join('　→　') || '当前没有可排入批次的任务'
 }<br>仅为预排，后续批次需等待相应交付物验收。</div></section>
 <section class="footnote"><div class="between"><h3>${esc(h.name)} · ${esc(h.controlLabel)}</h3>${badge('P0 样例 ' + h.testedVersion, '')}</div>
 <p>${esc(h.gaps.join('。') || h.condition)}。${esc(h.after)}。${esc(h.limit)}。</p>
 <details><summary>查看依据和未覆盖项</summary><p>${esc(h.source)}，${esc(h.sampled)}。未连接当前账号。${esc(h.notice)}</p><p>${esc(h.evidence.join(' / ') || '无独立实测')}。没有全出口保证或服务端档位证明。</p><p>${esc(view.cost.basis)}</p></details></section></div>
 <aside class="panel" id="detail">${detail(row, h)}</aside></div>`;
}
function detail(r, h) {
  const policy = original().policy?.routes?.[host] ?? {};
  return `<div class="panelhead between"><h2>${esc(r.id)} · 任务详情</h2><div class="group">${btn('editTask', '编辑', 'plain')}${btn('deleteTask', '移除', 'plain danger')}</div></div>
 <div class="pad detail"><h3>${esc(r.title)}</h3>
 ${original().reviewScope ? `<div class="hint">审阅范围　${esc(scopeNames[original().reviewScope])}</div>` : ''}
 <div><div class="kicker">${esc(r.role.card.name)} · ${esc(mode[r.method])}</div><div class="route">${esc(r.route ? route(r.route) : r.method === 'agent' ? '需调整方案' : mode[r.method])}</div>
 <span class="muted">${esc(r.route ? r.route.model + ' · ' + r.route.provider : (r.checklist ?? '未安排模型请求'))}</span></div>
 ${r.errors.map((m) => `<div class="alert">${esc(m)}</div>`).join('')}
 ${r.partial ? `<p class="note">仅处理 ${esc(r.scope)}。${esc(r.gaps.join('。'))}</p>` : ''}
 <div><b>为什么这样安排</b>${r.reasons.map((m) => `<p>${esc(m)}</p>`).join('')}${r.alternative ? `<p>备选 ${esc(route(r.alternative))}，需另行选择。</p>` : ''}</div>
 ${r.warnings.map((m) => `<div class="note">${esc(m)}</div>`).join('')}
 <div class="divide">${select('role', '本次负责人', people(), r.role.id)}<div class="between"><small class="muted">${esc(r.ref)}</small>${btn('inspect', '设置人设', 'plain')}</div></div>
 ${
   r.control
     ? `<div><b>本项改选 · ${esc(h.host)}</b>${policyOptions(h, 'task-', policy)}<div class="muted" style="margin-top:7px">任务改选仅对该宿主有效。自动推荐仍须满足人设锁定。</div></div>
 <div class="hint">要求${esc(controlLabels[r.control.required])}，入口最高支持${esc(h.controlLabel)}。${esc(h.after)}。${r.route ? (r.control.sample ? '该组合有 P0 模拟记录 ' + esc(r.control.sample) + '。' : '该组合是目录候选，未引用同入口同组合的正向实验。') : ''}</div>`
     : ''
 }
 <div><b>交付与验收</b><p>${esc(r.deliverable)}。${esc(r.acceptance)}。</p></div>
 <details><summary>查看任务说明与边界</summary><pre>${esc(r.brief)}</pre><p>${esc(r.withoutDelegation)}</p></details>
 <details><summary>查看限制来源与排除原因</summary><pre>${esc(JSON.stringify({ layers: r.boundaries, rejected: r.rejected }, null, 2))}</pre></details></div>`;
}
function icon(type) {
  const svg = {
    engineer: 'm8 6-6 6 6 6m8-12 6 6-6 6M14 3l-4 18',
    editor: 'M14 3H5v18h14V8Zm0 0v5h5M8 12h8m-8 4h6',
    outreach: 'M4 9h5l11-5v16L9 15H4Zm5 6 2 6H7l-2-6M9 9v6',
    release: 'm3 7 9-5 9 5v10l-9 5-9-5Zm0 0 9 5 9-5m-9 5v10M7 5l10 5',
    custom: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 8 0 0 1 16 0',
  };
  return `<span class="avatar ${type}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${svg[type]}"/></svg></span>`;
}
function team() {
  const cards = allCards();
  if (!cards[member] && !temp) member = 'builtin/editor';
  const c = temp ?? cards[member],
    isCopy = !!temp || member.startsWith('builtin/');
  const policyPanel = (key) => {
    const cap = snapshot(key, data.hostOptions?.[key]),
      p = c.policy?.routes?.[key] ?? {};
    return `<h3 class="span divide">${key === 'codex' ? 'Codex' : 'DSH'} · 模型策略</h3>${policyOptions(cap, key + '-', p)}${select(key + '-preferModel', '偏好模型', { '': '无偏好', ...modelChoices(cap) }, p.preferModel ?? '')}${select(key + '-preferEffort', '偏好思考档位', { '': '无偏好', ...effortChoices(cap) }, p.preferEffort ?? '')}`;
  };
  const linked = view.rows.filter((r) => r.role.id === member).map((r) => r.id);
  return `<div class="title between"><div><h1>人设库</h1><p>内置模板保持只读。保存副本可用在本次草稿中，也可导出到个人或项目角色库。</p></div><div class="row">${btn('importCard', '导入卡片')}${btn('newRole', '新建人设', 'primary')}</div></div>
 <div class="board team"><div><div class="panel">${Object.entries(cards)
   .map(
     ([id, card]) =>
       `<button class="member ${!temp && member === id ? 'active' : ''}" data-action="member" data-value="${esc(id)}">${icon(id.startsWith('builtin/') ? id.split('/')[1] : 'custom')}<span><b>${esc(card.name)}</b><small>${esc(id)}</small></span>${badge(id.startsWith('draft/') ? '本次' : '模板')}</button>`,
   )
   .join('')}</div>
 <div class="footnote"><h3>版本与保存范围</h3><p>页面只保留当前草稿。导出 JSON 后可以在命令行保存为带版本的人设。单独改一项模型时，直接在分工方案中操作。</p></div></div>
 <form class="panel" id="cardForm"><div class="panelhead between"><h2>${temp ? '新建人设' : esc(c.name)}</h2><div class="group">${!isCopy ? btn('clone', '再复制一份', 'plain') : ''}${!temp ? btn('exportCard', '导出卡片', 'plain') : ''}</div></div>
 <div class="pad fields">${Object.entries(fields)
   .map(([k, label], i) => input(k, label, c[k], i === 1 || i === 2 || i === 3, i < 4, i < 2))
   .join('')}
 ${ruleEditor(c.delivery, esc, 'span')}
 ${policyPanel(host)}${policyPanel(host === 'codex' ? 'dsh' : 'codex')}
 <h3 class="span divide">核验与边界</h3>
 ${select('control', '最低核验要求', { '': '跟随方案', ...controlLabels }, c.policy?.control ?? '')}
 ${select('readOnly', '只读边界', { '': '跟随任务', instruction: '仅指令约束', required: '必须强制隔离' }, c.policy?.readOnly ?? '')}
 ${select('service', '要求服务端执行回执', { '': '不额外要求', model: '模型', effort: '档位', 'model,effort': '模型和档位' }, ['model', 'effort'].filter((k) => c.policy?.requiredServiceEvidence?.includes(k)).join(','))}
 ${input('providers', '允许的提供方 · 逗号分隔', c.policy?.providers ? c.policy.providers.join(', ') || '-' : '')}
 ${input('paths', '允许的相对路径 · 逗号分隔', c.policy?.paths ? c.policy.paths.join(', ') || '-' : '', false, false, true)}
 <div class="muted span">提供方和路径留空不额外限制，填 - 表示全部禁止。任一入口均未取得可信服务端执行回执。</div>
 ${input('tools', '允许的工具 · 逗号分隔，留空表示不允许工具', (c.policy?.tools ?? ['read', 'write', 'patch', 'verify', 'test']).join(', '), false, false, true)}
 <details class="span"><summary>查看当前角色指令与全部策略</summary><pre>${esc(describe(c))}\n${esc(JSON.stringify(c.policy, null, 2))}</pre></details>
 <div class="span hint">${isCopy ? '保存为独立副本，可分配给 ' + esc(current().id) + '。' : '修改会影响引用此副本的任务 ' + esc(linked.join('、') || '（暂无）') + '。单项修改请先复制。'}</div>
 <div class="span row">${!isCopy && !linked.length ? btn('removeRole', '移除未使用副本', 'danger') : ''}<button type="submit" value="save">${isCopy ? '保存副本' : '保存修改'}</button><button type="submit" class="primary" value="assign">保存并分配给 ${esc(current().id)}</button></div>
 </div></form></div>`;
}

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function modal(title, content, next, label = '保存') {
  const dialog = $('modal');
  dialogSubmit = next;
  dialog.innerHTML = `<form id="edit"><h2>${esc(title)}</h2><div class="fields">${content}</div><div id="modalError" role="alert"></div><div class="actions-end">${btn('cancel', '取消')}<button class="primary" type="submit">${esc(label)}</button></div></form>`;
  dialog.showModal();
}
function scopeField(current = '') {
  return `<section id="scope-choices" class="span" hidden>${select('reviewScope', '迁移或兼容审阅的目的', scopeNames, current)}
 <p>只列事实时，分别核实文件数量、证据条数与缺件。交付不含兼容裁定，不能据此承诺恢复。若要判断能否回退、是否保留迁移后的新增修改或承担损失，需要风险裁定。</p>
 <div id="scope-preview" aria-live="polite"></div>
 <small>仅按当前草稿和宿主预览，保留手动指定。费用与等待未知，未调用模型或签发许可。</small>
 </section>`;
}
function watchScope(draftFor, id) {
  const form = $('edit'),
    field = form.elements.reviewScope,
    box = $('scope-choices'),
    preview = $('scope-preview');
  const update = () => {
    const values = Object.fromEntries(new FormData(form));
    const draft = draftFor(values);
    let invalidRule = '';
    if (form.querySelector('.check-fields')) {
      try {
        const rule = readRule(form);
        const item = draft.tasks.find((x) => x.id === id);
        if (rule) item.delivery = rule;
        else delete item.delivery;
      } catch (err) {
        invalidRule = err.message;
      }
    }
    const result = scopeOptions(draft, id, host);
    box.hidden = !result.options.length && !field.value && !result.migration;
    field.closest('label').hidden = !result.options.length && !field.value;
    for (const option of field.options) {
      option.disabled = !!option.value && !result.options.some((x) => x.key === option.value);
    }
    preview.innerHTML =
      (result.note ? `<p class="note">${esc(result.note)}</p>` : '') +
      (result.options.length
        ? `<p class="hint">${field.value === 'facts' ? '交付逐条依据与缺件，保留未核实项。是否可回退由负责人决定。' : field.value === 'risk' ? '交付风险结论、依据、适用版本和恢复条件。分别核对旧快照和新增修改。' : '按原任务核对事实与判断范围，不自动缩小。'} 一个文件可包含多条记录。</p>`
        : '') +
      result.options
        .map(
          (x) =>
            `<div class="scope-line ${field.value === x.key ? 'chosen' : ''}"><span>${esc(x.label)}</span><b>${esc(invalidRule || (x.route ? route(x.route) : x.issue))}</b></div>`,
        )
        .join('');
  };
  form.addEventListener('input', update);
  update();
}
function taskForm(add) {
  const old = add ? {} : original();
  let i = data.tasks.length + 1;
  while (data.tasks.some((t) => t.id === 'T' + i)) i++;
  const id = old.id ?? 'T' + i;
  modal(
    (add ? '新增' : '编辑') + '任务 ' + id,
    input('title', '具体任务', old.title, false, true, true) +
      select('kind', '工作类型', { '': '按内容建议', ...kinds }, old.kind ?? '') +
      select('role', '负责人', { '': '按工作类型建议', ...people() }, old.role ? roleId(old.role) : '') +
      select(
        'judgment',
        '需要多少判断',
        {
          '': '按内容建议',
          fixed: '事实明确，按材料整理',
          bounded: '规则已定，仍需验证',
          open: '开放判断或跨模块取舍',
        },
        old.judgment ?? '',
      ) +
      select(
        'impact',
        '错误后果',
        { normal: '常规', high: '后果严重，需额外复核' },
        old.impact ?? 'normal',
      ) +
      scopeField(old.reviewScope) +
      select(
        'method',
        '处理方式',
        {
          auto: '自动判断',
          agent: '委派智能体',
          manual: '自行处理',
          script: '本地检查清单',
          continue: '沿用原会话',
        },
        old.method ?? 'auto',
      ) +
      select(
        'handoff',
        '交接情况',
        {
          '': '自动判断',
          normal: '可独立交接',
          tiny: '改动很小',
          ongoing: '主会话已深入',
          large: '需重复传送长材料',
        },
        old.handoff ?? '',
      ) +
      input('checklist', '已审核的清单名称', old.checklist) +
      input('dependsOn', '依赖任务编号 · 逗号分隔', old.dependsOn?.join(', ')) +
      select(
        'receiveMode',
        '前序成果',
        { all: '接收全部明确依赖', some: '只接收指定来源' },
        old.receiveFrom === undefined ? 'all' : 'some',
      ) +
      input('receiveFrom', '指定来源 · 逗号分隔，留空只等待', old.receiveFrom?.join(', ')) +
      input('writes', '写入路径 · 逗号分隔', old.writes?.join(', ')) +
      input('tools', '需要的工具', old.tools?.join(', ') ?? 'read') +
      input('deliverable', '交付物 · 默认取自人设', old.deliverable) +
      input('acceptance', '验收标准 · 默认取自人设', old.acceptance) +
      ruleEditor(old.delivery, esc, 'span') +
      input('missing', '缺少的材料 · 每行一条', old.missing?.join('\n'), true) +
      input('conflicts', '事实冲突 · 每行一条', old.conflicts?.join('\n'), true) +
      input('safePart', '可独立先做的部分 · 留空则整项等待', old.safePart, false, false, true),
    (f) => {
      if ($('edit').elements.reviewScope.selectedOptions[0]?.disabled)
        throw Error('当前范围不再适用，请重新选择审阅目的。');
      const next = draftFor(f);
      const rule = readRule($('edit'));
      const item = next.tasks.find((x) => x.id === id);
      if (rule) item.delivery = rule;
      else delete item.delivery;
      plan(next, host);
      data = next;
      selected = id;
      render();
    },
  );
  function draftFor(f) {
    const t = {
      ...old,
      id,
      title: f.title,
      dependsOn: split(f.dependsOn),
      writes: split(f.writes),
      tools: split(f.tools),
      method: f.method,
      impact: f.impact,
      missing: f.missing
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      conflicts: f.conflicts
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
    };
    if (f.receiveMode === 'some') t.receiveFrom = split(f.receiveFrom);
    else delete t.receiveFrom;
    for (const k of [
      'kind',
      'judgment',
      'reviewScope',
      'handoff',
      'role',
      'checklist',
      'deliverable',
      'acceptance',
      'safePart',
    ])
      if (f[k]) t[k] = f[k];
      else delete t[k];
    if (t.role && old.role && roleId(old.role) === t.role) t.role = old.role;
    return {
      ...data,
      tasks: add ? [...data.tasks, t] : data.tasks.map((item) => (item.id === id ? t : item)),
    };
  }
  watchScope(draftFor, id);
  const mode = $('edit').elements.receiveMode;
  const update = () => {
    $('edit').elements.receiveFrom.disabled = mode.value !== 'some';
  };
  mode.oninput = mode.onchange = update;
  update();
}
function swap(next) {
  const p = plan(next, host);
  data = next;
  selected = p.rows[0].id;
  temp = null;
  section = 'tasks';
  member = 'builtin/editor';
  render();
}
function updateRule(policy, field, value, which = host) {
  policy.routes ??= {};
  policy.routes[which] ??= {};
  if (value) policy.routes[which][field] = value;
  else delete policy.routes[which][field];
}
function saveCard(f, assign) {
  const card = structuredClone(temp ?? allCards()[member]);
  for (const k of Object.keys(fields))
    if (f[k]?.trim()) card[k] = f[k];
    else delete card[k];
  const rule = readRule($('cardForm'));
  if (rule) card.delivery = rule;
  else delete card.delivery;
  card.policy ??= {};
  for (const k of ['control', 'readOnly'])
    if (f[k]) card.policy[k] = f[k];
    else delete card.policy[k];
  card.policy.tools = split(f.tools);
  for (const which of ['codex', 'dsh'])
    for (const k of ['model', 'effort', 'preferModel', 'preferEffort'])
      updateRule(card.policy, k, f[which + '-' + k], which);
  if (f.service) card.policy.requiredServiceEvidence = f.service.split(',');
  else delete card.policy.requiredServiceEvidence;
  for (const key of ['providers', 'paths']) {
    if (!f[key].trim()) delete card.policy[key];
    else card.policy[key] = f[key].trim() === '-' ? [] : split(f[key]);
  }
  const valid = persona(card);
  let id = member;
  if (temp || id.startsWith('builtin/'))
    do {
      id = 'draft/member-' + ++serial;
    } while (data.roles?.[id]);
  const next = structuredClone(data);
  next.roles ??= {};
  next.roles[id] = valid;
  if (assign) next.tasks.find((t) => t.id === current().id).role = id;
  plan(next, host);
  data = next;
  member = id;
  temp = null;
  section = assign ? 'tasks' : 'team';
  render();
  notify('已保存到本次草稿。导出后可保留。');
}
function act(action, value) {
  if (editing && action !== 'cancel') {
    if (
      action === 'savePlan' ||
      action === 'exportCard' ||
      action === 'loadPlan' ||
      action === 'importCard'
    ) {
      notify('请先保存正在编辑的人设，或取消本次编辑');
      return;
    }
    modal(
      '尚有未保存的人设修改',
      '<p class="span">继续操作会丢弃这次编辑。需要保留时，请先取消并保存人设。</p>',
      () => {
        editing = false;
        setTimeout(() => act(action, value), 0);
      },
      '放弃修改',
    );
    return;
  }
  switch (action) {
    case 'tasks':
    case 'team':
      temp = null;
      section = action;
      render();
      return;
    case 'inspect':
      member = current().role.id;
      section = 'team';
      temp = null;
      render();
      window.scrollTo(0, 0);
      return;
    case 'select':
      selected = value;
      render();
      if (innerWidth <= 920) $('detail').scrollIntoView({ block: 'start' });
      return;
    case 'member':
      member = value;
      temp = null;
      render();
      return;
    case 'newRole':
      temp = { name: '', duty: '', deliverable: '', acceptance: '', policy: { tools: ['read'] } };
      render();
      return;
    case 'clone':
      temp = structuredClone(allCards()[member]);
      temp.name += ' 副本';
      render();
      return;
    case 'removeRole':
      change((next) => {
        delete next.roles[member];
        if (next.rolePolicies) delete next.rolePolicies[member];
      });
      return;
    case 'host':
      host = value;
      render();
      return;
    case 'fresh': {
      const draftFor = (f) => ({
        goal: f.goal,
        tasks: [{ id: 'T1', title: f.goal, ...(f.reviewScope ? { reviewScope: f.reviewScope } : {}) }],
        roles: data.roles ?? {},
      });
      modal(
        '新建分工方案',
        input('goal', '先输入一项具体工作', '', true, true, true) +
          scopeField() +
          '<div class="span hint">保留人设副本，替换当前任务与计划设置。需要保留旧方案时请先导出草稿。</div>',
        (f) => {
          if ($('edit').elements.reviewScope.selectedOptions[0]?.disabled)
            throw Error('当前范围不再适用，请清除审阅范围。');
          swap(draftFor(f));
        },
        '创建草稿',
      );
      watchScope(draftFor, 'T1');
      return;
    }
    case 'goal':
      modal(
        '编辑工作目标',
        input('goal', '目标', data.goal, true, true, true) +
          input('main', '当前主会话', data.main) +
          input('max', '并发上限', view.maxParallel, false, true),
        (f) =>
          change((next) => {
            next.goal = f.goal;
            next.maxParallel = Number(f.max);
            if (f.main) next.main = f.main;
            else delete next.main;
          }),
      );
      return;
    case 'editTask':
    case 'add':
      taskForm(action === 'add');
      return;
    case 'deleteTask': {
      const id = current().id;
      if (data.tasks.length === 1) throw Error('请至少保留一个工作项');
      if (data.tasks.some((t) => t.dependsOn?.includes(id)))
        throw Error('仍有任务依赖 ' + id + '，请先调整依赖');
      modal(
        '移除任务 ' + id,
        '<p class="span">仅从本次草稿移除，不修改人设。</p>',
        () =>
          change((next) => {
            next.tasks = next.tasks.filter((t) => t.id !== id);
          }),
        '移除',
      );
      return;
    }
    case 'swap':
      modal(
        '切换示例',
        '<p class="span">将替换当前草稿。需要保留时请先取消并导出。</p>' +
          select('which', '选择示例', { event: '读书会报名冲突', plugin: '插件开发与发布' }, 'event'),
        (f) => swap(f.which === 'event' ? eventExample() : example()),
        '载入示例',
      );
      return;
    case 'cancel':
      $('modal').close();
      return;
    case 'loadPlan':
    case 'importCard':
      openAs = action;
      $('pick').value = '';
      $('pick').click();
      return;
    case 'savePlan':
      download('rolecast-draft.json', JSON.stringify(data, null, 2));
      return;
    case 'saveReport':
      download('rolecast-' + host + '-report.json', JSON.stringify(view, null, 2));
      return;
    case 'exportCard':
      download(member.replace('/', '-') + '.json', exportCard(allCards()[member]));
      return;
  }
}
$('pick').addEventListener('change', async (e) => {
  try {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 1000000) throw Error('请导入 1 MB 以内的草稿或卡片');
    const text = await file.text();
    if (openAs === 'loadPlan') {
      const obj = parseJSON(text);
      const preview = plan(obj, host);
      modal(
        '预览导入草稿',
        `<div class="span hint">${esc(preview.goal)} · ${preview.rows.length} 项任务。替换当前草稿，不导入任何执行授权。</div>`,
        () => swap(obj),
        '替换草稿',
      );
    } else {
      const review = previewCard(text, allCards()[member]);
      modal(
        '未信任的人设卡',
        `<div class="span">${esc(file.name)}<p>变化字段 ${esc(review.changes.join('、'))}</p><pre>${esc(JSON.stringify(review.preview, null, 2))}</pre><div class="${review.issues.length ? 'alert' : 'hint'}">${esc(review.issues.join('。') || '仅载入编辑表单，需另行保存。')}</div></div>`,
        () => {
          if (!review.card) throw Error('请先修正卡片');
          temp = review.card;
          section = 'team';
          render();
        },
        '载入编辑器',
      );
      if (!review.card) document.querySelector('#edit [type=submit]').disabled = true;
    }
  } catch (err) {
    notify(err.message);
  }
});
document.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-action]');
  if (!b) return;
  try {
    act(b.dataset.action, b.dataset.value);
  } catch (err) {
    notify(err.message);
  }
});
$('app').addEventListener('change', (e) => {
  if (section !== 'tasks') return;
  const key = e.target.dataset.key,
    value = e.target.value;
  if (!key) return;
  try {
    change((next) => {
      if (key === 'entry') {
        next.hostOptions ??= {};
        next.hostOptions[host] ??= {};
        next.hostOptions[host].entry = value;
      }
      if (key === 'preference') next.preference = value;
      if (key === 'control') {
        next.policy ??= {};
        next.policy.control = value;
      }
      const t = next.tasks.find((t) => t.id === current().id);
      if (key === 'role') t.role = value;
      if (key.startsWith('task-')) {
        t.policy ??= {};
        updateRule(t.policy, key.slice(5), value);
      }
    });
  } catch (err) {
    notify(err.message);
    render();
  }
});
document.addEventListener('input', (e) => {
  if (e.target.form?.id === 'cardForm') editing = true;
});
document.addEventListener('submit', (e) => {
  e.preventDefault();
  try {
    const f = Object.fromEntries(new FormData(e.target));
    if (e.target.id === 'cardForm') saveCard(f, e.submitter?.value === 'assign');
    if (e.target.id === 'edit') {
      dialogSubmit(f);
      $('modal').close();
    }
  } catch (err) {
    if ($('modal').open) $('modalError').textContent = err.message;
    else notify(err.message);
  }
});
render();
