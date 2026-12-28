import { openOutputs } from './outputs.mjs';
import {
  recoveryMeter,
  reviewOrder,
  setTaskRoute,
  recoveryHint,
  recoveryDecision,
  compactCandidate,
  compactTicket,
} from './quick.mjs';
import { capabilityPicker, extensionSummary } from './capabilities.mjs';
import { board, returned, reworkUI } from './console.mjs';
import { openPlanner } from './planning.mjs';
import { openLearning } from './learning.mjs';
import { openTeams } from './teams.mjs';
import { openStudio } from './studio.mjs';
import { pilotUI } from './pilot.mjs';
import { rolePicker } from './roles.mjs';
import { passIssue } from './proof.mjs';
import { decisionUI } from './decisions.mjs';
import { flowUI } from './flow.mjs';
import { ruleEditor, readRule, listenForTests, suggestedIds } from './delivery.mjs';
import {
  receiptSignals,
  resumeSelection,
  matchesWrite,
  reviewChecklist,
  returnPreview,
  retrySummary,
  retryGaps,
  handoffStatus,
  retryEstimate,
  missingSources,
  nextWork,
  workHint,
} from './inspection.mjs';
import { checkDelivery, deliveryBrief, sourceIds, evidenceArea } from './delivery.js';
import { comparisonUI } from './compare.mjs';
listenForTests(checkDelivery);
import { overviewUI } from './overview.mjs';
import { budgetUI } from './budget.mjs';
const $ = (s) => document.querySelector(s);
const sheet = $('#sheet'),
  main = $('#main');
import { pathbar, workbench, focusTask } from './workbench.mjs';
const escapeMap = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const h = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => escapeMap[c]);
const fmt = (v) =>
  v === null || v === undefined || v === ''
    ? '—'
    : Array.isArray(v)
      ? v.map(fmt).join('、') || '无'
      : typeof v === 'object'
        ? JSON.stringify(v)
        : String(v);
const brief = (v) => String(v).slice(0, 10);
const date = (v) => new Date(v).toLocaleString('zh-CN', { hour12: false });
const btn = (act, label, kind = '', id = '', disabled = false) =>
  `<button type="button" class="${kind}" data-do="${act}" data-id="${h(id)}" ${disabled ? 'disabled' : ''}>${h(label)}</button>`;
const opts = (values, selected) =>
  values
    .map(([v, l]) => `<option value="${h(v)}" ${v === selected ? 'selected' : ''}>${h(l)}</option>`)
    .join('');
const note = (s, style = 'caution') => `<div class="note ${style}">${h(s)}</div>`;
const tag = (s, style = '') => `<span class="badge ${style}">${h(s)}</span>`;
const kv = (data) =>
  '<dl>' +
  Object.entries(data)
    .map(([k, v]) => `<dt>${h(k)}</dt><dd>${h(fmt(v))}</dd>`)
    .join('') +
  '</dl>';
const raw = (obj) => '<pre>' + h(JSON.stringify(obj, null, 2)) + '</pre>';
const controls = {
  advice: '仅建议',
  dispatch: '派遣前核对',
  turn: '每轮提交前核对',
  stream: '适配器调用前核对',
  request: '每次出站前强制核对',
};
const methods = {
  auto: '自动推荐',
  agent: '交给智能体',
  manual: '由我自行处理',
  continue: '在主会话继续',
  script: '已审核清单',
};
const statuses = {
  pending: '待确认',
  approved: '已确认',
  invalidated: '需重新确认',
  expired: '已过期',
  revoked: '已撤回',
  claimed: '已领取 · 未发送',
  sending: '可能已发送',
  unknown: '启动情况未知',
  running: '运行中',
  completed: '待验收',
  accepted: '已验收',
  abandoned: '已放弃追踪',
  stopping: '已请求停止',
  cancelled: '已取消',
  quarantined: '结果已隔离',
  failed: '失败',
};
const scenarios = {
  normal: '正常完成',
  afterClaim: '领取后中断 · 未发送',
  beforeSend: '跨过发送边界后中断',
  lostReceipt: '收到结果后漏记账',
  noReceipt: '可能已发送 · 无回执',
  unavailable: '发送前 · 模型暂不可用',
  overridden: '发送前 · 档位被覆盖',
  rerouted: '回执显示档位被替换',
  modelChanged: '回执显示模型被替换',
  missing: '回执缺少档位',
  twoRequests: '宿主自动重试一次',
  interruptible: '运行中 · 可停止',
  late: '撤回后迟到的结果',
};
const active = ['claimed', 'sending', 'unknown', 'stopping', 'running'];
const readOnly = () => !!plan?.bindingStatus?.changed;
const selectable = (r) =>
  !readOnly() &&
  !r.scopeIssue &&
  !r.contract.blocked.length &&
  [
    'pending',
    'invalidated',
    'expired',
    'revoked',
    'cancelled',
    'quarantined',
    'failed',
    'abandoned',
  ].includes(r.state);
const ready = (r) =>
  !plan.automation &&
  !readOnly() &&
  !r.scopeIssue &&
  !r.dispatchPause &&
  r.state === 'approved' &&
  !r.waiting.length &&
  !r.budgetPauses?.length;
const locked = (r) => readOnly() || [...active, 'completed', 'accepted'].includes(r.state);
const isDSH = () => catalog?.host === 'dsh';
const hostLabel = () => (isDSH() ? 'DSH' : 'Codex');
const route = (c) =>
  c.route
    ? [
        c.route.model,
        c.route.effort,
        ...(c.host === 'dsh' ? [] : [c.speed === 'fast' ? 'Fast' : 'Standard']),
      ].join(' / ')
    : c.manual
      ? '自行处理 · 无派遣'
      : c.method === 'script'
        ? '本地清单 · 0 模型请求'
        : '无可派遣路线';
const stateTag = (r) =>
  r.contract?.manual
    ? tag(r.manual ? '人工已验收' : '待人工验收', r.manual ? 'good' : 'caution')
    : r.contract?.blocked.length
      ? tag('无法批准', 'danger')
      : tag(
          r.state === 'approved' && r.waiting?.length ? '已确认 · 等待前序' : statuses[r.state],
          ['approved', 'completed', 'accepted'].includes(r.state)
            ? 'good'
            : r.state === 'quarantined'
              ? 'danger'
              : active.includes(r.state) || r.state === 'abandoned'
                ? 'caution'
                : '',
        );
let latestReturn;
let session = sessionStorage.getItem('rolecast'),
  catalog,
  exercise,
  plan,
  tab = 'tasks',
  busy = false,
  draft,
  proposal,
  comparison,
  adoption,
  recovery,
  review,
  scenario = 'normal',
  timer;
const picked = new Set();
let resumeReview;
async function api(action, b = {}) {
  exercise?.request(action);
  const began = performance.now();
  let res, value;
  try {
    res = await fetch('/api/' + action, {
      method: 'POST',
      keepalive: action === 'stopAuto',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (session || '') },
      body: JSON.stringify(b),
    });
    value = await res.json();
  } catch {
    exercise?.response(action, b, false, null, performance.now() - began);
    throw Object.assign(Error('接口回包未确认，请刷新后按原记录核对。'), { code: 'IO_UNKNOWN' });
  }
  exercise?.response(action, b, res.ok, value, performance.now() - began);
  if (!res.ok) throw Object.assign(Error(value.message), value);
  return value;
}
const scope = () => ({ id: plan.id, rev: plan.revision });
function tip(s) {
  clearTimeout(timer);
  $('#notice').textContent = s;
  $('#notice').hidden = false;
  timer = setTimeout(() => ($('#notice').hidden = true), 5000);
}
function modal(title, body, actions = '') {
  if (sheet.open) sheet.close();
  sheet.classList.remove(
    'studio-dialog',
    'teams-dialog',
    'learning-dialog',
    'planning-dialog',
    'outputs-dialog',
  );
  sheet.innerHTML = `<div class="row spread dialog-head"><h2 id="sheet-title">${h(title)}</h2>${btn('close', '关闭', 'ghost')}</div><div class="content stack">${body}<div id="error" hidden></div></div>${actions ? '<footer class="row">' + actions + '</footer>' : ''}`;
  if ($('#decision-error')) $('#decision-error').append($('#error'));
  exercise?.modal();
  sheet.showModal();
  $('.content').scrollTop = 0;
}
function diff(changes) {
  return changes
    .map(
      (c) =>
        `<section class="card panel"><div class="row"><h3>${h(c.id)}</h3>${tag({ added: '新增', removed: '移除', edited: '直接变更', dependent: '受前序影响' }[c.kind], c.kind === 'dependent' ? '' : 'caution')}</div>${c.fields.map((f) => `<div class="diff"><small>${h(f.label)}</small>${['restrictions', 'brief', 'input', 'capability', 'card', 'budget', 'extensions'].includes(f.key) ? `<details class="full"><summary>展开修改前后内容</summary>${raw({ 修改前: f.before, 修改后: f.after })}</details>` : `<span class="old">${h(fmt(f.before))}</span><span>→</span><span class="next">${h(fmt(f.after))}</span>`}</div>`).join('')}</section>`,
    )
    .join('');
}
function problem(e) {
  const message =
    e.message === 'Failed to fetch'
      ? '与面板断开连接。请重新打开并查看原运行记录，无需重复启动。'
      : e.message;
  if (e.code === 'PLAN_STALE' || e.code === 'STATE_STALE') {
    modal(
      '原页面已失效',
      note(message, 'danger') + diff(e.details?.changes ?? []),
      btn('refresh', '读取最新分工', 'main'),
    );
    return;
  }
  if (sheet.open && $('#error')) {
    const local = $('#decision-error');
    if (local) local.hidden = false;
    const box = $('#error');
    box.innerHTML = note(message, 'danger');
    box.hidden = false;
    box.scrollIntoView({ block: local ? 'center' : 'end' });
    if (local) $('#return-reason').focus({ preventScroll: true });
    if (e.code === 'LAB_MISMATCH' && $('#sheet [data-do=reviewContext]:not([hidden])')) {
      const fix = $('#sheet [data-do=reviewContext]:not([hidden])');
      const shortcut = fix.cloneNode(true);
      shortcut.textContent = '前往 ' + fix.dataset.id + ' 修正交接范围';
      box.append(shortcut);
    }
    return;
  }
  modal('操作未完成', note(message, 'danger'), btn('refresh', '刷新记录', 'main'));
}
async function load(id, reset = true, intent, readOnly = false) {
  catalog = await api('list');
  if (catalog.exercise && !exercise) {
    const { mountExercise } = await import('./exercise.mjs');
    exercise = mountExercise({
      host: catalog.exercise,
      $,
      h,
      api,
      load,
      main,
      sheet,
      current: () => plan,
      isBusy: () => busy,
    });
    return;
  }
  $('#mode').className = 'badge ' + (catalog.live ? 'caution' : 'good');
  $('#mode').textContent = catalog.live ? '真实 ' + hostLabel() + ' · 消耗额度' : '仅本地模拟';
  $('#path').textContent = catalog.project;
  const choice = id || sessionStorage.getItem('activePlan');
  const current = catalog.plans.find((p) => p.id === choice) ?? catalog.plans[0];
  const latest = current ? await api(readOnly ? 'lookup' : 'view', { id: current.id }) : null;
  if (intent && !matchesWrite(intent, latest)) return { conflict: latest };
  plan = latest;
  if (plan && !exercise) sessionStorage.setItem('activePlan', plan.id);
  if (plan?.statusWarning) tip(plan.statusWarning);
  if (reset) picked.clear();
  sheet.close();
  render();
  return true;
}
const pilot = pilotUI({ api, $, btn, h, modal, tip, current: () => plan, refresh: load });
const flow = flowUI({ $, btn, h, kv, opts, modal, note, tag, api, tip, current: () => plan, render });
const budget = budgetUI({ $, h, btn, tag, kv, note, opts, statuses, modal });
const overview = overviewUI({ $, h, btn, kv, note, tag, opts, api, modal, budget });
const compareUI = comparisonUI({ h, btn, opts, note, tag, locked, modal, $ });
const decisions = decisionUI({ h, btn, note, kv, raw, tag, opts, modal, route, $, budget });
function info(c, summary = false) {
  return (
    kv({
      人设: c.persona.ref,
      ...(isDSH() && c.route
        ? { 独立预设: c.preset, 每项请求上限: c.requestLimit, 其中允许自动重试: c.retryLimit + ' 次' }
        : {}),
      执行范围: c.scopeText,
      交付: c.deliverable,
      验收: c.acceptance,
      ...(c.context
        ? {
            上下文:
              c.context.mode === 'reuse'
                ? '继承首轮上下文'
                : c.context.mode === 'keep'
                  ? '保留 5 分钟'
                  : '选行交接',
          }
        : {}),
      ...(c.checks ? { 本地交付规范: c.checks } : {}),
      [catalog.live ? '任务要求' : '工具']: c.tools,
      可读: c.reads,
      [catalog.live ? '文件草稿' : '可写']: c.writes,
      ...(catalog.live
        ? {
            材料指纹: c.work.files.map((f) => f.path + ' · ' + f.size + ' B · ' + f.sha256),
            可调用工具: c.work.tools,
            文件权限: '单独暂存，不改项目文件，不执行代码',
          }
        : {}),
      材料: c.materials,
      等待验收: c.deps,
      仅因路径重叠排队: c.deps.filter((id) => !c.task.dependsOn.includes(id)),
      核对要求: controls[c.control?.required],
      提供方: c.route?.provider,
      清单: c.checklist,
    }) +
    (summary ? '' : flow.handoff(c, true) + flow.consent(c)) +
    `<details><summary>查看实际指令与全部约束</summary><pre>${h([c.work?.instructions, c.brief].filter(Boolean).join('\n\n'))}</pre>${raw(c)}</details>`
  );
}
function recoveryBox(run, c) {
  const info = recoveryDecision(run, c);
  if (!info) return '';
  return `<section class="note caution recovery"><strong>${h(info.host)} · ${h(info.state)}</strong><p>原运行号 <code>${h(info.run)}</code></p>
 <b>${h(info.action)}</b><p>${h(info.detail)}</p>${info.meter ? `<p>${h(info.meter)}</p>` : ''}</section>`;
}
function continueWork() {
  if (readOnly()) return '';
  const row = nextWork(plan.rows);
  if (!row) return '';
  const waiting = active.includes(row.state) || row.state === 'completed';
  const options = waiting
    ? [row]
    : plan.rows.filter((x) => !x.waiting.length && (selectable(x) || ready(x)));
  const entry = (x) => {
    if (selectable(x) && !x.waiting.length && !x.budgetPauses?.length)
      return (
        btn('reviewTask', (x.run?.feedback ? '核对补交 ' : '核对 ') + x.id, '', x.id) +
        (options.length === 1 ? btn('locateTask', '定位任务 ' + x.id, 'ghost', x.id) : '')
      );
    return btn('locateTask', ready(x) ? '查看 ' + x.id + ' 已有许可' : '定位任务 ' + x.id, 'ghost', x.id);
  };
  return `<section class="note hint next-work" tabindex="-1"><b>${h(workHint(row))}</b><div class="row">${(options.length ? options : [row]).map(entry).join('')}</div>
 ${row.contract.deps.length ? '<p>' + h(handoffStatus(plan, row)) + '</p>' : ''}
 <small>只打开核对或定位任务。不会自动确认、启动或重新派遣。</small></section>`;
}
function task(r) {
  const c = r.contract,
    s = r.state,
    run = r.run;
  const acts = [];
  if ((!exercise || exercise.allowsCompact()) && compactCandidate(plan))
    acts.push(btn('compactReview', '快速核对 · 试用', '', r.id));
  if (!exercise && returned(r) && !readOnly()) acts.push(btn('handoffBack', '安排返工', 'warn', r.id));
  if (!locked(r)) acts.push(btn('edit', '调整', '', r.id));
  if (!locked(r) && !exercise && c.method === 'agent')
    acts.push(btn('capEdit', '插件与 Skill', '', r.id));
  if (
    !locked(r) &&
    !r.attempts &&
    !c.context &&
    !c.blocked.length &&
    c.method === 'agent' &&
    ['diagnose', 'design', 'build'].includes(r.kind) &&
    !c.persona.card.delivery
  )
    acts.push(btn('split', '拆为诊断和实现', '', r.id));
  if (
    !locked(r) &&
    (c.task.dependsOn.length ||
      r.contextOptions.keep ||
      c.context ||
      (r.scopeIssue && !r.workSummary?.execute && !r.workSummary?.migration))
  )
    acts.push(btn('context', '上下文与交接', '', r.id));
  if (!locked(r) && r.escalation?.route) acts.push(btn('escalate', '预览升级', '', r.id));
  if (!locked(r) && r.estimate?.suggestion) acts.push(btn('recommend', '比较历史建议', '', r.id));
  if (!readOnly() && c.manual && !r.manual && !r.scopeIssue)
    acts.push(btn('manual', '提交人工成果', 'main', r.id, !!r.waiting.length));
  if (ready(r))
    acts.push(
      btn(
        'start',
        catalog.live ? (c.method === 'script' ? '本地核包' : '启动 ' + hostLabel()) : '启动模拟',
        'main',
        r.id,
      ),
    );
  if (!readOnly() && s === 'claimed' && (!catalog.live || run.leaseUntil <= plan.time))
    acts.push(btn('resume', '继续原次', 'main', r.id));
  if (['sending', 'running', 'stopping', 'unknown'].includes(s))
    acts.push(btn('reconcile', s === 'stopping' ? '核对原号停止结果' : '按原号对账', 'main', r.id));
  if (!readOnly() && ['unknown', 'stopping'].includes(s))
    acts.push(btn('abandon', '放弃追踪', 'warn', r.id));
  if (!readOnly() && s === 'completed') acts.push(btn('accept', '打开原稿并验收', 'main', r.id));
  if (['approved', 'claimed', 'running', 'sending', 'unknown'].includes(s))
    acts.push(btn('revoke', run?.possiblySent ? '请求停止' : '撤回', 'ghost warn', r.id));
  if (run) acts.push(btn('runInfo', '运行记录', 'ghost', run.id));
  const retry = retrySummary(plan, r, budget, latestReturn);
  const meter = run && ['failed', 'quarantined', 'abandoned'].includes(s) ? recoveryMeter(run, c) : '';
  let why = r.waiting.length
    ? '等待 ' + r.waiting.join('、') + ' 验收'
    : c.deps.length
      ? '前序已验收'
      : '无前序';
  if (ready(r)) why = '已就绪 · 许可至 ' + date(r.permit.expires);
  if (s === 'approved' && !r.waiting.length && r.dispatchPause)
    why = '许可保留 · ' + r.dispatchPause + '。空位释放后请刷新并手动启动';
  if (s === 'approved' && r.scopeIssue) why = '原许可不能启动，请先调整并重审';
  if (s === 'approved' && r.budgetPauses?.length) why = '原许可未使用，启动已暂停';
  if (s === 'claimed')
    why = readOnly() ? '需在原绑定处理或撤回' : '未发出 · ' + date(run.leaseUntil) + ' 后可继续';
  if (s === 'sending') why = '发送状态未记全，请先核对原回执';
  if (readOnly() && s === 'approved') why = '原许可在当前入口不可用';
  return `<article class="card task" data-task="${h(r.id)}">
 <input type="checkbox" aria-label="选择 ${h(r.id)}" data-pick="${h(r.id)}" ${picked.has(r.id) ? 'checked' : ''} ${selectable(r) ? '' : 'disabled'}>
 <div><div class="row spread"><h3 class="name"><span class="ident">${h(r.id)}</span>${h(c.title)}</h3>${stateTag(r)}</div>
 <div class="row meta"><b>${h(c.persona.card.name)}</b><span class="route">${h(route(c))}</span><small>${h(c.writes.length ? (catalog.live ? '文件草稿 ' : '写入 ') + fmt(c.writes) : '无文件写入')}</small></div>
 ${catalog.live && (run?.codex || run?.dsh) ? workerBadge(run) : ''}<p class="sub summary">${h(c.deliverable)}　·　${h(r.reasons[0])}${c.control ? '　·　' + h(controls[c.control.available]) : ''}</p>
 ${c.checks ? tag('本地检查 ' + c.checks.length + ' 项' + (run?.check ? (run.check.ok ? ' · 结构通过' : ' · 未通过') : ''), run?.check?.ok === false ? 'danger' : '') : ''}
 ${plan.retained.some((x) => x.id === r.run?.id) ? note('首轮已保留，最迟到 ' + date(plan.retained.find((x) => x.id === r.run?.id).expires) + '。验收后可在后继任务中申请复用。', 'hint') : ''}
 ${r.scopeIssue ? note(r.scopeIssue, 'danger') : flow.handoff(c)}
 ${r.workSummary?.clarify ? note('请澄清 test 要求。当前只交草稿，不能运行测试。可在调整中安排独立实测。') : ''}
 ${r.workSummary?.migration ? note('实际迁移由负责人处理，不提供派遣入口。') : ''}
 ${recoveryBox(run, c)}
 ${meter ? note(meter, 'hint') : ''}
 ${retry ? note(retry, 'caution') + `<details><summary>查看退回原稿与补交要求</summary>${delivery(run)}<p>${h(run.failureNote ?? run.reason)} · ${h(c.acceptance)}</p></details>` : ''}
 ${flow.escalation(r)}
 ${extensionSummary(c, run?.result ? run : null, h)}
 ${c.task.requiredFiles ? fileStatus(c, run?.result ? run : null) : ''}
 ${c.context ? tag({ keep: '保留首轮', reuse: '继承首轮上下文', excerpt: '摘录交接' }[c.context.mode], 'caution') : ''}
 ${r.contextOptions.reuse && !c.context ? tag('可申请复用', 'good') : ''}
 ${
   !exercise && !r.budgetPauses?.length && !r.estimate?.suggestion && !c.budget && r.estimate?.route
     ? '<details class="task-forecast"><summary>预计 ' +
       h(budget.size(r.estimate.tokens)) +
       ' · 查看用量和估算依据</summary>' +
       budget.estimate(r) +
       '</details>'
     : budget.estimate(r)
 }
 ${c.manual ? '' : c.blocked.map((m) => note(m, 'danger')).join('')}${run?.reason ? note(run.reason) : ''}
 <div class="row actions"><div class="sub">${h(why)}</div>${btn('detail', '详情', 'ghost', r.id)}${acts.join('')}</div></div></article>`;
}
function workerBadge(r) {
  if (r.dsh)
    return r.dsh.deviation
      ? note(r.dsh.deviation, 'danger')
      : '<div class="row meta">' +
          tag('已放行 ' + r.dsh.allowed + ' 次', 'good') +
          tag('重试 ' + r.dsh.retries + ' 次') +
          tag('服务端档位未知', 'caution') +
          '</div>';
  const c = r.codex;
  if (c.deviation) return note(c.deviation, 'danger');
  return `<div class="row meta">${tag('线程配置已核对', 'good')}${tag('实际档位未知', 'caution')}${tag((c.usage?.totalTokens ?? '未知') + ' Token')}</div>`;
}
function liveEvidence(r, row) {
  const c = r.codex;
  const t = c?.usage;
  const local = r.worker === 'script';
  const values = (label, x) =>
    `<div class="evidence-line"><small>${h(label)}</small><b>${h(x?.model ?? '未知')}</b><span>${h(x?.effort ?? '未知')}</span></div>`;
  return (
    `<div class="row">${tag(r.task)}${stateTag(r)}${tag(local ? '本地核包' : '独立 Codex 工作线程', 'good')}</div>` +
    (recoveryMeter(r, row?.contract) ? note(recoveryMeter(r, row?.contract), 'hint') : '') +
    (!local
      ? '<div class="proof">' +
        values('证据位置', { model: '模型', effort: '思考档位' }) +
        values('用户批准', row?.contract.route) +
        values('建线程回执', c?.thread ?? r.rejectedThread) +
        values(c?.turnId ? '提交工作轮' : '拟提交参数', c?.submitted) +
        values('实际出站', c?.request) +
        values('服务端执行', c?.service) +
        '</div>'
      : '') +
    (c?.reroutes ?? [])
      .map((m) => note('宿主换模通知　' + m.from + ' → ' + m.to + ' · ' + m.reason, 'danger'))
      .join('') +
    (c?.settings ?? [])
      .map((s) =>
        note(
          '配置更新　' + (s.model ?? '未知') + ' / ' + (s.effort ?? '未知') + ' / ' + (s.speed ?? '未知'),
          'hint',
        ),
      )
      .join('') +
    (r.reason ? note(r.reason) : '') +
    (!local
      ? note(
          '线程配置与提交参数仅能核对到工作轮。没有收到换模通知也不能证明服务端使用了指定档位。内部重试可能产生额外消耗。',
          'hint',
        )
      : '') +
    kv({
      运行编号: r.id,
      记录时间: date(r.lastEvidenceAt ?? r.created),
      ...(local
        ? { 模型调用: '无' }
        : {
            线程: c?.threadId,
            工作轮: c?.turnId,
            速度: c?.thread?.speed,
            中断请求: c?.interruptRequested ? '已请求' : '无',
            重试通知: c?.retriesObserved,
            请求次数: r.possiblySent ? '未知' : '未发送',
            'Token 总量': t?.totalTokens ?? '未知',
            '输入 / 其中缓存': (t?.inputTokens ?? '未知') + ' / ' + (t?.cachedInputTokens ?? '未知'),
            '输出 / 其中推理': (t?.outputTokens ?? '未知') + ' / ' + (t?.reasoningOutputTokens ?? '未知'),
            实际费用: '未知',
          }),
    })
  );
}
function fileStatus(c, r) {
  if (!c?.writes?.length) return '';
  const rows = c.writes.map((path) => {
    const must = c.checks?.some((rule) => rule.target === path);
    const received = r?.artifacts?.some((a) => a.path === path && a.content.trim());
    return (
      '<div class="row">' +
      tag(must ? '必交' : '可选') +
      '<span>' +
      h(path) +
      '</span>' +
      (r
        ? tag(received ? '已收' : must ? '缺件' : '未提交', received ? 'good' : must ? 'danger' : '')
        : '') +
      '</div>'
    );
  });
  return '<div class="stack">' + rows.join('') + '</div>';
}
function testHistory(r) {
  if (!r.testHistory?.length) return '';
  return (
    '<details><summary>此前实测 · ' +
    r.testHistory.length +
    ' 轮</summary>' +
    r.testHistory
      .map((x, i) =>
        kv({
          轮次: i + 1,
          记录时间: date(x.at),
          结论: proofStatus[x.status],
          范围: x.scope,
          依据: x.basis,
          入参: inputStatus[x.inputs],
          已执行: x.executed,
          失败: x.failed,
          跳过: x.skipped,
          绑定摘要: x.binding,
        }),
      )
      .join('') +
    '</details>'
  );
}
function delivery(r) {
  return (
    testHistory(r) +
    (r.state === 'completed' && r.artifacts?.length
      ? btn('exportDraft', '导出待核验副本 · JSON', '', r.id)
      : '') +
    (r.result ? '<h3>交付摘要</h3><pre>' + h(r.result.text) + '</pre>' : '') +
    (r.artifacts ?? [])
      .map(
        (a, i) =>
          `<details><summary>${h(a.path)} · 文件草稿</summary><pre>${h(a.content)}</pre>${r.state === 'accepted' ? btn('download', '另存草稿', '', r.id + '|' + i) : '<small>验收后可以另存文件草稿</small>'}</details>`,
      )
      .join('')
  );
}
function reviewScopeCard(c, row, run) {
  const checks = reviewChecklist(c, row?.workSummary, run, sourceIds);
  if (!checks.length) return '';
  return `<section class="note hint full scope-summary"><strong>审阅范围与待核实条目</strong><dl>${checks.map((x) => '<dt>' + h(x.label) + '</dt><dd>' + h(x.detail) + '</dd>').join('')}</dl></section>`;
}
function recordPlan(c) {
  return (c.checks ?? [])
    .filter((d) => d.evidenceRecords || d.requirePass)
    .map((d) => '<pre>' + h(deliveryBrief(d)) + '</pre>')
    .join('');
}
function recordReview(c) {
  return c.checks?.some((d) => d.recordReview)
    ? '<label class="row note caution" id="record-advice"><input type="checkbox" id="record-ack">已逐条对照本次原稿核实记录或缺口</label>'
    : '';
}
async function hashFields(payload) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(payload)));
  return Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, '0')).join('');
}
const proofStatus = {
  notRun: '未执行',
  unknown: '无法判定',
  failed: '已执行，失败',
  passed: '已执行，通过',
};
const inputStatus = { unknown: '未核实', unchanged: '入参未变', changed: '入参有变化' };
function proofFields(total) {
  return `<fieldset class="stack"><legend>验收人独立实测 · 手工声明</legend>
 <small>不会运行交付代码。声明绑定当前任务和稿件，须实测通过且入参未变才能验收。退回可选未执行、无法判定或失败，范围和依据可留空。</small>
 <label>执行结论<select id="proof-status">${opts([['', '请选择'], ...Object.entries(proofStatus)], '')}</select></label>
 <label>入参检查<select id="proof-inputs">${opts(Object.entries(inputStatus), 'unknown')}</select></label>
 ${
   total
     ? '<p>本轮约定测试 ' +
       total +
       ' 项，须全部执行并通过。</p><div class="fields">' +
       [
         ['executed', '已执行'],
         ['failed', '失败'],
         ['skipped', '跳过'],
       ]
         .map(
           ([key, label]) =>
             '<label>' +
             label +
             '<input id="proof-' +
             key +
             '" type="number" min="0" max="1000000" step="1"></label>',
         )
         .join('') +
       '</div>'
     : ''
 }
 <label>实测范围<input id="proof-scope" maxlength="256"></label><label>实测依据<textarea id="proof-basis" maxlength="512"></textarea></label></fieldset>`;
}
async function proofFeedback(row, pass) {
  if (!$('#proof-status'))
    return pass && $('#test-record') ? { testRecord: $('#test-record').value } : {};
  const status = $('#proof-status').value,
    inputs = $('#proof-inputs').value,
    scope = $('#proof-scope').value.trim(),
    basis = $('#proof-basis').value.trim();
  const total = row.contract.checks.find((d) => d.testTotal)?.testTotal;
  const counts = {};
  if (total)
    for (const key of ['executed', 'failed', 'skipped']) {
      const input = $('#proof-' + key);
      if (input.value !== '') counts[key] = input.valueAsNumber;
    }
  if (!status && !pass && !Object.keys(counts).length && !scope && !basis && inputs === 'unknown')
    return {};
  if (pass) {
    const issue = passIssue({ status, inputs, scope, basis, ...counts }, total);
    if (issue) {
      if (issue.includes('实测范围')) $('#proof-scope').focus();
      else if (issue.includes('实测依据')) $('#proof-basis').focus();
      throw Error(issue);
    }
  } else if (!status) throw Error('请选执行结论，或清空实测声明后退回。');
  const r = row.run;
  const binding = await hashFields([
    plan.id,
    plan.revision,
    row.id,
    row.stamp,
    r.id,
    r.resultHash,
    (r.artifacts ?? []).map((a) => [a.path, a.sha256]),
  ]);
  return { proof: { status, inputs, scope, basis, binding, ...counts } };
}
async function recordConsent(row, text, run) {
  if (!row.contract.checks?.some((d) => d.recordReview)) return {};
  if (!$('#record-ack')?.checked) {
    $('#record-ack')?.focus();
    throw Error('请逐条复核本次原稿并勾选确认。');
  }
  const payload = [
    plan.id,
    plan.revision,
    row.id,
    row.stamp,
    run?.id ?? null,
    text,
    (run?.artifacts ?? []).map((a) => [a.path, a.sha256]),
  ];
  return { recordAck: await hashFields(payload) };
}
function evidencePlan(c, id) {
  const rules = (c.checks ?? []).filter((d) => d.evidenceIds);
  const suggested = suggestedIds(c.acceptance);
  const records = recordPlan(c);
  if (!suggested.length && !rules.length && !records) return '';
  return `<section class="note hint evidence-plan"><b>验收证据</b>${records}${rules.length ? '只核对编号是否出现' : ''}${rules.map((d) => `<p>${h(d.target ?? '最终回复')} · ${h(evidenceArea(d))} · 必需 ${h(fmt(d.evidenceIds.required ?? []))} · 提示 ${h(fmt(d.evidenceIds.advisory ?? []))}</p>`).join('')}
 ${suggested.length && !records && !rules.some((d) => !d.target) ? `<p>验收文字提示 ${h(suggested.join('、'))}。需要拦截缺件时请先明确必需编号。</p>` : ''}
 ${!exercise ? btn('reviewEvidence', '核对编号规则', '', id) : ''}</section>`;
}
function recordGroups(records) {
  const groups = [
    ['已核条件，待核实', (r) => r.met && r.state === 'provided' && r.requirement],
    ['仅记录，未检查数值或预期', (r) => r.met && r.state === 'provided' && !r.requirement],
    ['已回应，未验证', (r) => r.met && r.state === 'gap'],
    ['缺失、冲突或未达约定', (r) => !r.met],
  ];
  return groups
    .map(([title, filter]) => {
      const ids = records.filter(filter).map((r) => r.id);
      return ids.length ? '<p>' + title + ' · ' + h(ids.join('、')) + '</p>' : '';
    })
    .join('');
}
function evidenceVerdict(contract, run) {
  const entries = (run.check?.items ?? []).flatMap((item) =>
    (item.codes?.entries ?? []).map((e) => ({
      ...e,
      target: item.target ?? '最终回复',
      area: item.codes.area,
    })),
  );
  const ids = entries.filter((e) => !e.present && e.mode === 'required');
  const caution = entries.some((e) => e.uncertain || (!e.present && e.mode === 'advisory'));
  const brief = entries.length
    ? `<div class="evidence-state"><strong>${ids.length ? '缺少必需证据，不能验收' : '请复核编号对应的原文'}</strong>${entries.map((e) => `<div class="row spread"><span>${h(e.target)} · ${h(e.area)} · ${e.mode === 'required' ? '必需' : '提示'} ${h(e.id)}</span>${tag(!e.present ? '缺少' : e.uncertain ? '仍待核实' : '已列出', !e.present || e.uncertain ? 'caution' : 'good')}</div>`).join('')}</div>`
    : '';
  const missing = [];
  const reports = (run.check?.items ?? [])
    .map((item, i) => {
      const rule = contract.checks[i];
      if (!rule.evidenceRecords) return '';
      const target = item.target ?? '最终回复';
      const records =
        item.records ??
        rule.evidenceRecords.map((r) => ({ ...r, message: '没有可核对的原稿', matches: [] }));
      return (
        '<div class="evidence-state"><strong>' +
        h(target) +
        ' · 逐条核对</strong>' +
        recordGroups(records) +
        records
          .map((r) => {
            if (!r.met && r.mode !== 'advisory') missing.push(target + ' ' + r.id);
            return (
              '<div><b>' +
              h(r.id) +
              ' · ' +
              { provide: '必须提供', respond: '必须回应', advisory: '仅提示' }[r.mode] +
              '</b> ' +
              tag(r.message, r.met && r.state === 'provided' ? 'good' : 'caution') +
              (r.requirement
                ? '<p>约定　' +
                  h(r.requirement) +
                  '<br>实际　' +
                  h(r.actual || '未取得有效结果') +
                  ' · ' +
                  r.count +
                  ' 处' +
                  (r.lines?.length > 1 ? ' · 行号 ' + h(r.lines.join('、')) : '') +
                  '</p>'
                : '') +
              r.matches.map((m) => '<pre>第 ' + m.line + ' 行　' + h(m.excerpt) + '</pre>').join('') +
              '</div>'
            );
          })
          .join('') +
        '</div>'
      );
    })
    .join('');
  return { brief: reports + brief, caution, missing };
}
function correctionPanel(contract, run, row) {
  const missing = missingSources(receiptSignals(contract, run, sourceIds));
  const verdict = evidenceVerdict(contract, run);
  missing.push(...verdict.missing);
  const ack = !exercise && run.check?.ok !== false && (verdict.caution || missing.length);
  const reason = `<label class="return-field">退回原因<select id="return-reason">${opts(
    [
      ['other', '其他'],
      ['reasoning', '推理或判断未达标'],
      ['implementation', '实现错误'],
      ['coverage', '缺少边界用例'],
      ['format', '格式问题'],
      ['materials', '缺少资料'],
      ['tool', '权限或工具不足'],
    ],
    'other',
  )}</select></label>`;
  return `<section class="receipt-action full stack">
 ${missing.length ? `<div class="row spread"><strong>请核对缺件 · ${h(missing.join('、'))}</strong>${btn('materials', '缺少资料，退回补证', 'warn', row.id)}</div>` : ''}
 ${verdict.brief}
 ${reason}
 ${run.check?.ok !== false ? recordReview(contract) : ''}
 ${ack ? '<label class="row note caution" id="ack-advice"><input type="checkbox" id="evidence-ack">已对照原稿复核提示项，确认交付符合约定</label>' : ''}
 <div id="material-preview" class="note caution" tabindex="-1" hidden>
 <b>缺少资料 · 待确认退回</b>
 <p>${missing.length ? '待复核的来源 ' + h(missing.join('、')) + '。' : ''}${h(returnPreview(plan.rows, row.id))}${h(retryEstimate(plan, row, budget))}下游另计，以新核对页为准。</p>
 <small>核对后选择下方“确认退回并暂停”。取消补证可回到验收。</small>
 </div><div id="decision-error" role="alert" hidden></div></section>`;
}
function receiptReview(contract, r, checks, assessRow) {
  const spec = (contract.checks ?? [])
    .map((rule) => '<pre>' + h(deliveryBrief(rule)) + '</pre>')
    .join('');
  const signals = receiptSignals(contract, r, sourceIds);
  return `<section class="compare-grid receipt">
    <div><h3>任务约定</h3><p>${h(contract.deliverable)}</p><b>验收条件</b><p>${h(contract.acceptance)}</p>${contract.checks?.some((rule) => rule.evidenceIds || rule.evidenceRecords) ? `<details><summary>查看已批准的交付规范</summary>${spec}</details>` : spec}</div>
    <div><h3>原始交付</h3><small>原运行号 ${h(r.id)}</small>${delivery(r)}</div>
    ${assessRow ? correctionPanel(contract, r, assessRow) + reviewScopeCard(contract, assessRow, r) : ''}<div class="full"><h3>核验证据</h3>${signals.length ? `<ul class="receipt-signals">${signals.map((x) => `<li><b>${h(x.label)}</b> ${tag(x.detail, x.attention ? 'caution' : '')}</li>`).join('')}</ul>` : ''}${checks || '<p>没有自动结构检查，请按任务约定逐项核对原稿和依据。</p>'}
    ${contract.checks?.some((rule) => rule.testProof) ? note('需要独立实测记录。请先核对下方回执，并填写验证范围、入参不变性与结论。') : ''}
    <small>结构检查只能核对约定的文本规则，事实、引文和测试结果仍需人工核实。</small></div>
  </section>`;
}
function runInfo(r, contract, assessRow) {
  const live = r.mode === 'codex-worker' || r.mode === 'dsh-worker';
  const checks =
    r.check?.items
      .map(
        (x) =>
          note(
            (x.target ?? '最终回复') +
              ' · ' +
              (x.ok ? '结构检查通过' : '未通过') +
              ' · ' +
              (x.chars ?? '未知') +
              ' 码点。' +
              [...x.errors, ...x.warnings].join('。'),
            !x.ok ? 'danger' : x.warnings.length ? 'caution' : 'hint',
          ) +
          (x.engineering
            ? kv({
                已核对预期: x.engineering.cases + ' 组 · ' + x.engineering.steps + ' 步',
                已覆盖: x.engineering.covered,
                待补: x.engineering.missing,
                范围: '未执行交付代码。入参不变性、存储、迁移仍需独立测试',
              })
            : '') +
          (x.parts ? kv({ 正文: x.parts.body, 依据: x.parts.evidence, 未验证: x.parts.unverified }) : ''),
      )
      .join('') ?? '';
  return (
    (contract ? receiptReview(contract, r, checks, assessRow) : checks) +
    (recoveryHint(r) ? note(recoveryHint(r), 'caution') : '') +
    (r.testRecord?.source === 'manual' && r.state === 'accepted' && passIssue(r.testRecord)
      ? note('历史手工声明待复核，已保留原验收记录。' + passIssue(r.testRecord), 'caution')
      : '') +
    (r.failureNote ? kv({ 退回记录: r.failureNote }) : '') +
    (r.testRecord
      ? kv(
          r.testRecord.source === 'manual'
            ? {
                手工声明: proofStatus[r.testRecord.status],
                入参: inputStatus[r.testRecord.inputs],
                范围: r.testRecord.scope,
                依据: r.testRecord.basis,
                ...(r.testRecord.executed != null
                  ? {
                      执行项数: r.testRecord.executed,
                      失败: r.testRecord.failed,
                      跳过: r.testRecord.skipped,
                    }
                  : {}),
                绑定摘要: r.testRecord.binding,
              }
            : { 实测说明: r.testRecord.note, 执行结论: '仅留备注，未核实', 绑定摘要: r.testRecord.hash },
        )
      : '') +
    runEvidence(r, !!contract) +
    (live
      ? (contract ? '' : delivery(r)) + '<details><summary>完整运行记录</summary>' + raw(r) + '</details>'
      : '')
  );
}
function runEvidence(r, reviewing) {
  const labels = { match: '一致', mismatch: '不一致', unknown: '未知' };
  const approval = plan.approvals.find((a) => a.id === r.approval);
  const row = approval?.snapshot.rows.find((x) => x.id === r.task);
  if (r.mode === 'dsh-worker' && r.worker !== 'script') return dshEvidence(r, row);
  if (r.mode === 'codex-worker' || r.mode === 'dsh-worker') return liveEvidence(r, row);
  return (
    `<div class="row">${tag(r.task)}${stateTag(r)}<b>${h(scenarios[r.scenario])}</b></div>` +
    kv({
      运行编号: r.id,
      开始: date(r.created),
      许可: r.permit,
      原确认: row && route(row.contract),
      原批准版本: 'v' + approval?.rev,
      派遣记录: r.possiblySent ? '已跨过发送边界' : '未发送',
      已观察: r.events.length + ' 次请求 · ' + r.events.reduce((n, e) => n + e.units, 0) + ' 模拟单位',
      说明: r.reason,
      ...(reviewing ? {} : { 交付: r.result?.text }),
    }) +
    (row?.contract.route
      ? kv({
          回执来源: '本地模拟接收端',
          最后核对: r.lastEvidenceAt && date(r.lastEvidenceAt),
          模型核对: labels[r.evidence?.status.model] ?? '未知',
          档位核对: labels[r.evidence?.status.effort] ?? '未知',
          请求覆盖: r.events.length + ' / ' + (r.evidence?.total ?? '未知'),
        })
      : '') +
    r.events
      .map((e) =>
        note(
          [
            e.sequence,
            e.kind === 'initial' ? '首次请求' : e.kind === 'tool' ? '工具续步' : '重试',
            e.provider,
            e.model ?? '模型未知',
            e.effort ?? '档位未知',
            e.speed ?? '速度未知',
            e.units + ' 单位',
          ].join(' · '),
          !row ||
            !row.contract.route ||
            ['model', 'effort', 'provider'].some((k) => row.contract.route[k] !== e[k]) ||
            e.speed !== row.contract.speed
            ? 'danger'
            : 'good',
        ),
      )
      .join('') +
    `<details><summary>完整证据</summary>${raw(r)}</details>`
  );
}
function records() {
  if (tab === 'stats') return flow.stats(plan) + budget.stats(plan);
  if (tab === 'approvals')
    return (
      (plan.revision > 1
        ? `<details class="card panel"><summary>v${plan.revision} 与上一版的差异</summary>${diff(plan.changes) || '执行条件不变'}</details>`
        : '') +
      (plan.approvals
        .map(
          (a) =>
            `<details class="card panel"><summary>v${a.rev}　${date(a.at)}　批准 ${h(a.body.permits.map((p) => p.task).join('、'))}</summary><div class="stack">${kv({ 批准编号: a.id, 许可截止: date(a.expires), 重试确认: a.body.ackRetry ? '是' : '无' })}${a.snapshot.rows.map((r) => `<div class="row">${tag(r.id)}${h(r.contract.persona.card.name)}<span class="route">${h(route(r.contract))}</span></div>${budget.estimate(r)}`).join('')}<details><summary>原始核对快照与许可编号</summary>${raw(a.snapshot)}${raw(a.body)}</details></div></details>`,
        )
        .join('') || note('还没有批准记录。', 'hint'))
    );
  const eventNames = {
    revision: '保存分工',
    'recovery-created': '重建待办草稿',
    'recovery-source': '从原绑定选取待办',
    approved: '用户确认',
    claimed: '领取',
    'send-boundary': '记录发送边界',
    'preflight-denied': '发送前已阻止',
    observed: '记录回执',
    uncertain: '启动未知',
    accepted: '验收',
    returned: '人工退回',
    'budget-stop': '预算暂停',
    revoked: '撤回',
    'stop-requested': '请求停止',
    'lease-recovered': '恢复原次',
    abandoned: '放弃追踪',
    'upstream-invalidated': '前序失效',
    'manual-accepted': '人工验收',
    'dsh-observed': '逐次请求核对',
    'dsh-final': 'DSH 终态对账',
    'dsh-lease': 'DSH 运行中',
    'codex-observed': '收到 Codex 事件',
    'codex-final': 'Codex 终态对账',
    'codex-lease': '运行中',
  };
  return (
    (plan.runs
      .map(
        (r) =>
          `<details class="panel card"><summary>${h(r.task)}　${date(r.created)}　${h(statuses[r.state])} · ${catalog.live ? (r.worker === 'script' ? '本地核包' : (r.dsh?.usage?.totalTokens ?? r.codex?.usage?.totalTokens ?? '未知') + ' Token') : r.events.length + ' 次请求'}</summary><div class="stack">${runInfo(r)}${r.possiblySent ? btn('lookup', '按原编号核对回执', '', r.id) : ''}</div></details>`,
      )
      .join('') || note('还没有运行。请先勾选分工并核对。', 'hint')) +
    `<details class="panel card"><summary>最近的操作记录</summary>${plan.journal.map((j) => `<p class="sub">${date(j.at)}　${h(j.detail.task ?? '')} ${h(eventNames[j.action] ?? j.action)}</p>`).join('')}</details>`
  );
}
function liveTotals(t, host) {
  if (isDSH())
    return `<section class="card panel stack"><h3>DSH 用量</h3><div class="total"><div><b>${t.requests}</b><small>已放行</small></div><div><b>${t.prevented}</b><small>出站前拦截</small></div><div><b>${t.totalTokens ?? '未知'}</b><small>已见 Token</small></div></div>
 <p class="sub">${t.missingUsage} 次放行缺少用量。实际费用未知。${t.unknown ? '有待核对的派遣，不会重发。' : ''}</p></section>
 <section class="card panel stack"><h3>DSH · ${h(catalog.version)}</h3>${tag(host.controlLabel, 'good')}<p>${h(host.provider)}</p><p class="sub">${h(host.notice)}${h(host.limit)}</p></section>`;
  return `<section class="card panel stack"><h3>本方案用量</h3><div class="total"><div><b>${t.modelTurns}</b><small>跨过发送边界</small></div><div><b>${t.totalTokens ?? '未知'}</b><small>已见 Token</small></div><div><b>${t.missingUsage}</b><small>缺少用量</small></div></div>
 ${t.unknown ? note(t.unknown + ' 次仍待核对，系统不会重发。') : ''}<p class="sub">缓存和推理已包含在总量内。实际请求数与费用未知。</p></section>
 <section class="card panel stack"><h3>真实 Codex · ${h(catalog.version)}</h3>${tag(host.controlLabel, 'good')}<p class="sub">独立临时线程，沿用本机 ChatGPT 登录。只交付文本和文件草稿，不直接写入项目，不自动发布。</p><p class="sub">${h(host.limit)}</p></section>`;
}
let picker, editCaps, repair;
// Per-tab progress only. A new revision cannot inherit a previous wrap-up choice.
const wrapUp = new Map();
const wrapKey = () =>
  JSON.stringify([plan.id, plan.revision, plan.rows.map((x) => [x.id, x.run?.id, x.run?.resultHash])]);
function workOptions() {
  return { live: catalog.live, readOnly: readOnly(), ready, selectable, decision: wrapUp.get(wrapKey()) };
}
function render() {
  if (!plan) {
    picker = rolePicker({ catalog, plan, h, btn, api });
    main.innerHTML = `<section class="role-home wb-home"><div class="caption">任务工作台　/　新任务</div>
    <h1>这次要完成什么？</h1>
    <p class="sub">写下目标，先看推荐的分工和预算。核对后由你决定是否启动。</p>
    ${pathbar(0)}
    ${picker.html}
    <div class="row spread role-extra"><span>已有方案或想先体验完整流程？</span><div class="row">${btn('outputs', '交付成果') + btn('demo', '打开示例分工', 'ghost')}${btn('import', '导入草稿', 'ghost')}${catalog.live ? btn('inbox', '待审草稿') : ''}</div></div>
    <small>${catalog.live ? '只发送经确认的任务和材料。' : '模拟不读取项目文件。'}请勿粘贴密钥或原始日志。</small></section>`;
    picker.mount(main);
    return;
  }
  const t = plan.totals,
    available = plan.rows.filter(selectable),
    next = plan.rows.filter((r) => ready(r) && plan.launch.ids.includes(r.id)),
    waiting = plan.rows.filter((r) => active.includes(r.state));
  const host = plan.host;
  main.innerHTML = `<div class="toolbar row spread wb-bar"><div class="row"><select id="plans" aria-label="切换分工">${opts(
    catalog.plans.map((p) => [
      p.id,
      p.host.toUpperCase() + ' · ' + p.goal + ' · ' + brief(p.id).slice(0, 5),
    ]),
    plan.id,
  )}</select>${exercise ? '' : btn('planner', '＋ 新任务', 'main') + btn('roles', '按身份分工') + btn('outputs', '交付成果') + (plan.repairOrigin && !plan.rows.every((r) => r.state === 'accepted') ? btn('repairSet', '返回原变更集', 'main') : '')}${btn('refresh', '刷新', 'ghost')}</div><div class="row wb-utils">${exercise ? '' : btn('studio', '身份工作室', 'studio-link') + btn('teams', '团队工作流', 'team-link')}${!exercise && plan.rows.length === 1 ? btn('learning', '学习中心', 'lc-entry') : ''}${btn('new', exercise ? '新建分工' : '导入草稿')}${catalog.live ? btn('inbox', '待审草稿') : ''}${readOnly() ? '' : btn('advanced', '方案设置', 'ghost')}</div></div>
 ${
   !exercise && tab === 'tasks'
     ? workbench(plan, workOptions(), { h, btn, statuses })
     : `<div class="intro"><div class="row"><h1>${h(plan.goal)}</h1>${tag('版本 ' + plan.revision, 'good')}</div>
 <p class="sub">主会话　${h(plan.main ?? '未声明')}　·　${h(host.host.toUpperCase())} / ${h(host.name)}　·　最多并发 ${plan.parallel} 项</p></div>`
 }
 ${!exercise && !plan.repairOrigin && tab === 'tasks' && (plan.rows.length > 1 || plan.automation) ? pilot.bar(plan, readOnly()) : ''}
 ${!exercise && tab === 'tasks' && (plan.rows.length > 1 || plan.rows.some(returned)) ? board(plan, { h, btn, statuses, active, live: catalog.live, readonly: readOnly() }) : ''}
 ${decisions.banner(plan)}
 <div class="layout"><div>
 <nav class="tabs">${[
   ['tasks', '工作分配', plan.rows.length],
   ['approvals', '确认历史', plan.approvals.length],
   ['runs', '运行与用量', t.runs],
   ['stats', '使用统计', plan.budgetSummary.totals.starts],
 ]
   .map(([key, label, count]) => btn('tab', label + '  ' + count, tab === key ? 'active' : '', key))
   .join('')}</nav>
 <div class="stack">${
   tab === 'tasks'
     ? `<div class="row spread" ${!exercise && !available.length && !next.length ? `hidden` : ''}><small>按依赖排序　·　已验收 ${plan.rows.filter((r) => r.state === 'accepted').length} / ${plan.rows.length}</small><div class="row">${btn('all', picked.size && picked.size === available.length ? '取消全选' : '全选可确认项', 'ghost', '', !available.length)}${btn('batch', (catalog.live ? '启动就绪项 (' : '模拟就绪项 (') + next.length + ')', '', '', !next.length)}</div></div>
 ${waiting.length ? note(waiting.map((r) => r.id).join('、') + ' 仍在处理中。刷新只读记录，已发送或状态未知的任务不会自动重跑。') : ''}
 ${exercise || plan.rows.length > 1 ? continueWork() : ''}
 ${plan.rows.map(task).join('')}`
     : records()
 }</div></div>
 <aside class="stack">
 ${
   readOnly()
     ? liveTotals(t, host)
     : `<section class="card dark panel" ${!exercise && (!available.length || (!picked.size && plan.rows.length === 1)) ? `hidden` : ''}><div class="row spread"><h2>本次确认</h2><small>${picked.size} / ${plan.rows.length} 项</small></div><p class="sub">${picked.size ? '已选 ' + h([...picked].join('、')) : '请勾选需要批准的工作项'}</p>
 ${btn('review', '核对所选分工', 'main big', '', !picked.size)}<p class="sub">前序已满足 ${plan.rows.filter((r) => picked.has(r.id) && !r.waiting.length).length} 项　·　等待前序 ${plan.rows.filter((r) => picked.has(r.id) && r.waiting.length).length} 项</p><p class="sub">每项许可仅限一次派遣。${isDSH() ? '默认每项最多放行 ' + plan.source.requestLimit + ' 次请求，其中自动重试最多 ' + plan.source.retryLimit + ' 次。单项设置优先，仍受方案总上限约束。' : '不会自动批准上游，也不会改变主会话设置。'}</p></section>
 <section class="card panel" ${!exercise && !plan.rows.some((x) => x.method === 'agent' && !locked(x)) ? `hidden` : ''}><h3>${plan.baseline ? '我的方案' : '当前方案'}与插件推荐</h3><p class="sub">${plan.baseline ? '已保存 · ' + h(plan.baseline.name) : '自选人设和组合，比较费用、等待与首次通过。'}</p>${btn('compare', '对比分工方案', 'big', '', !plan.rows.some((x) => x.method === 'agent' && !locked(x)))}</section>
 ${flow.badge(plan)}
 ${budget.summary(plan.budgetSummary)}
 ${
   catalog.live
     ? liveTotals(t, host)
     : `<section class="card panel"><h3>累计模拟用量</h3><div class="total"><div><b>${t.runs}</b><small>领取次数</small></div><div><b>${t.requests}</b><small>可见请求</small></div><div><b>${t.units}</b><small>模拟单位</small></div></div>
 ${t.unknown ? note('另有 ' + t.unknown + ' 次尚未得到终态，实际用量未定。') : ''}
 <p class="sub">一次派遣可能产生多次请求。模拟单位仅用于核对记录，不代表金额或 Token。</p></section>
 <section class="card panel"><h3>模拟条件</h3><p class="sub">${h(host.controlLabel)} · P0 离线快照</p><p class="sub">${h(host.limit)}</p><hr>
 <label class="field">下次启动情形<select id="scenario">${opts(Object.entries(scenarios), scenario)}</select></label><p class="sub">只影响下一次新启动。可用于演练恢复。</p></section>`
 }`
 }
 </aside></div>`;
  exercise?.decorate();
}
function configure(editing) {
  const input = editing
    ? plan.source
    : { draft: catalog.demo, host: $('#host')?.value ?? plan?.host.host ?? 'codex' };
  modal(
    editing ? '编辑方案与宿主' : '创建分工草稿',
    `<div class="fields">
 <label>宿主<select id="choose-host">${opts(
   isDSH() ? [['dsh', 'DSH']] : [['codex', 'Codex'], ...(catalog.live ? [] : [['dsh', 'DSH']])],
   input.host,
 )}</select></label><label>${isDSH() ? '每项请求上限（含续步和重试）' : '硬性请求数上限（可留空）'}<input type="number" min="1" ${isDSH() ? 'max="32"' : ''} step="1" id="limit" value="${input.requestLimit ?? (isDSH() ? 4 : '')}"></label>
 ${isDSH() ? `<label>其中允许自动重试<input type="number" min="0" max="2" step="1" id="retry-limit" value="${input.retryLimit ?? 0}"></label>` : ''}
 <label class="full">导入 P1 的任务草稿 JSON<input id="file" type="file" accept=".json,application/json"></label>
 <label class="full">计划内容 · 可在此调整依赖、任务和并发上限<textarea spellcheck="false" id="source">${h(JSON.stringify(input.draft, null, 2))}</textarea></label></div>` +
      note(
        isDSH()
          ? '每项最多放行 1 到 32 次，含全部工具续步和 0 到 2 次明确授权的服务错误重试。断连不自动重发。修改后需重新确认。'
          : '只接受任务草稿，不接收批准或运行记录。P0 入口无法保证硬性请求上限，设置后模型任务将被阻止。',
        'hint',
      ),
    btn(editing ? 'prepareEdit' : 'create', editing ? '预览差异' : '创建草稿', 'main'),
  );
}
function edit(r) {
  const c = r.contract,
    host = plan.host,
    lock = c.task.policy?.routes?.[host.host] ?? {};
  const people = new Map(catalog.roles.map((a) => [a.ref, a.name]));
  for (const [id, card] of Object.entries(plan.source.draft.roles ?? {}))
    people.set(id + '@1', card.name);
  people.set(c.persona.ref, c.persona.card.name);
  const values = (list, current) =>
    [...new Set(['', ...list, ...(current ? [current] : [])])].map((v) => [v, v || '按人设和任务推荐']);
  modal(
    '调整 ' + r.id + ' 的分工',
    `<div class="hint">当前为 ${h(c.persona.card.name)}　·　${h(route(c))}。预览后再决定是否保存。</div>
 <div class="fields"><label class="full">任务<input id="title" value="${h(c.title)}"></label>
 <label>处理方式<select id="method">${opts(
   Object.entries(methods).filter(([k]) => k !== 'script' || c.checklist),
   c.task.method,
 )}</select></label>
 <label>本项最低核验<select id="control">${opts([['', '沿用方案'], ...Object.entries(controls)], c.task.policy?.control)}</select></label>
 <label class="full">人设与版本<select id="person">${opts(
   [...people].map(([key, value]) => [key, value + ' · ' + key]),
   c.persona.ref,
 )}</select></label>
 ${
   c.method === 'agent'
     ? `<div hidden id="fixed-route" class="full"></div><label>指定模型<select id="model">${opts(
         values(
           host.models.map((m) => m.model),
           lock.model,
         ),
         lock.model,
       )}</select></label>
 <label>指定思考档位<select id="effort"></select></label>
 <label ${c.host === 'dsh' ? 'hidden' : ''}>速度<select id="speed">${opts(
   [
     ['standard', 'Standard'],
     ['fast', 'Fast · 未验证'],
   ],
   c.speed,
 )}</select></label>`
     : ''
 }
 ${
   c.method === 'agent'
     ? `<div class="full restore-box">
 <div class="row"><button type="button" id="restore-route">恢复推荐</button><button type="button" id="undo-route" hidden>撤销恢复</button><span role="status" id="route-status"></span></div>
 <small>只解除本项在 ${h(c.host.toUpperCase())} 手动指定的模型和档位。保留人设、速度与其他限制，预览可查看重新计算的分工。保存后仍需重新确认受影响项。</small></div>`
     : ''
 }
 ${decisions.choices(r, plan)}
 <label class="full">交付物<input id="deliverable" value="${h(c.deliverable)}"></label>
 <label class="full">验收条件<input id="acceptance" value="${h(c.acceptance)}"></label>
 ${!exercise && c.method === 'agent' ? '<label class="full">补充给本项的材料说明 · 选填<textarea id="add-material" rows="2" maxlength="512"></textarea><small>内容将加入工作单，预览保存后须重新核对。不会打开文件或增加读取权限。不要填写密钥或隐私。</small></label>' : ''}
 <label>工作类型<select id="job-kind">${opts(Object.entries({ diagnose: '故障诊断', design: '设计判断', review: '证据审阅', build: '实现与测试', document: '文档', outreach: '运营', verify: '核包检查', general: '通用' }), c.task.kind)}</select></label>
 <label>判断范围<select id="job-judgment">${opts(Object.entries({ fixed: '按已知事实', bounded: '规则明确，需要核验', open: '仍有开放判断' }), c.task.judgment)}</select></label>
 ${c.persona.card.delivery ? '<details class="full"><summary>查看人设附带的规则</summary>' + raw(c.persona.card.delivery) + '</details>' : ''}
 ${ruleEditor(c.task.delivery, h, 'full', suggestedIds(c.acceptance))}</div>
 <p class="sub">指定后会锁定该项。其他层级的限制仍然有效，即使降档也需要重新确认。</p>`,
    btn('prepareRow', '预览差异', 'main', r.id),
  );
  if ($('#model')) {
    const update = (current) => {
      $('#effort').innerHTML = opts(
        values(
          host.models
            .filter((m) => !$('#model').value || m.model === $('#model').value)
            .flatMap((m) => m.efforts),
          current,
        ),
        current,
      );
    };
    let undo;
    const resetStatus = () => {
      undo = null;
      $('#undo-route').hidden = true;
      $('#route-status').textContent = '';
      $('#restore-route').disabled = !$('#model').value && !$('#effort').value;
    };
    update(lock.effort);
    resetStatus();
    const reflectRole = () => {
      const ref = $('#person').value;
      const card = ref === c.persona.ref ? c.persona.card : plan.source.draft.roles?.[ref.split('@')[0]];
      const fixed = card?.policy?.routes?.[host.host];
      const locked = !!(fixed?.model && fixed?.effort);
      const hide = locked && !lock.model && !lock.effort;
      $('#fixed-route').hidden = !locked;
      $('#fixed-route').textContent = locked
        ? card.name +
          ' 已锁定 ' +
          fixed.model +
          ' · ' +
          fixed.effort +
          '。' +
          (hide ? '切换身份后可预览变化。' : '请核对原任务的手动指定是否冲突。')
        : '';
      for (const field of ['#model', '#effort']) $(field).closest('label').hidden = hide;
      $('.restore-box').hidden = hide;
    };
    $('#person').onchange = reflectRole;
    reflectRole();
    $('#effort').onchange = resetStatus;
    $('#restore-route').onclick = () => {
      undo = { model: $('#model').value, effort: $('#effort').value };
      $('#model').value = '';
      update('');
      $('#route-status').textContent = '已在草稿中恢复推荐，尚未保存。';
      $('#undo-route').hidden = false;
      $('#restore-route').disabled = true;
      $('#undo-route').focus();
    };
    $('#undo-route').onclick = () => {
      if (!undo) return;
      $('#model').value = undo.model;
      update(undo.effort === 'choose' ? '' : undo.effort);
      if (undo.effort === 'choose') requireEffort();
      resetStatus();
      $('#route-status').textContent = '已撤销恢复。';
      $('#restore-route').focus();
    };
    function requireEffort() {
      $('#effort').insertAdjacentHTML(
        'afterbegin',
        '<option disabled value="choose">原档位不可用，请重新选择</option>',
      );
      $('#effort').value = 'choose';
    }
    $('#model').onchange = () => {
      const old = $('#effort').value;
      const supported =
        !$('#model').value ||
        host.models.find((m) => m.model === $('#model').value)?.efforts.includes(old);
      update(supported ? old : '');
      if (!supported && old) requireEffort();
      resetStatus();
    };
  }
}
function changed(r) {
  const src = structuredClone(plan.source);
  const t = src.draft.tasks.find((a) => a.id === r.id),
    host = src.host;
  for (const [key, field] of [
    ['reviewScope', '#review-scope'],
    ['verification', '#verification'],
  ]) {
    if (!$(field)) continue;
    if ($(field).value) t[key] = $(field).value;
    else delete t[key];
  }
  const added = $('#add-material')?.value.trim();
  if (added) t.materials = [...(t.materials ?? []), added];
  const rule = readRule(sheet);
  if (rule) t.delivery = rule;
  else delete t.delivery;
  for (const field of ['kind', 'judgment'])
    if ($('#job-' + field).value !== r.contract.task[field]) t[field] = $('#job-' + field).value;
  if ($('#method').value !== r.contract.task.method) t.method = $('#method').value;
  if ($('#control').value) {
    t.policy ??= {};
    t.policy.control = $('#control').value;
  } else if (t.policy) delete t.policy.control;
  if ($('#person').value !== r.ref) t.role = $('#person').value;
  for (const k of ['title', 'deliverable', 'acceptance'])
    if ($('#' + k).value !== r.contract[k]) t[k] = $('#' + k).value;
  if ($('#model')) {
    if ($('#effort').value === 'choose') throw Error('原思考档位不可用，请明确选择新档位或恢复推荐。');
    if (!$('#model').closest('label').hidden)
      setTaskRoute(t, host, $('#model').value, $('#effort').value);
    if ($('#speed').value !== r.contract.speed) {
      src.speeds ??= {};
      src.speeds[r.id] = $('#speed').value;
    }
  }
  return src;
}
async function preview(src, chosen = null) {
  adoption = chosen;
  proposal = chosen
    ? await api('previewAdoption', chosen)
    : await api('preview', { ...scope(), input: src });
  if (proposal.tick !== plan.tick)
    throw Object.assign(Error('预览前许可或任务状态已变化，请读取最新分工后再调整。'), {
      code: 'STATE_STALE',
    });
  draft = proposal.doc.source;
  const list = proposal.changes;
  const affected = plan.rows
    .filter((r) => r.state === 'approved' && list.some((c) => r.id === c.id))
    .map((r) => r.id);
  const remaining = plan.rows
    .filter((r) => r.state === 'approved' && !affected.includes(r.id))
    .map((r) => r.id);
  const blocked = proposal.doc.rows.filter(
    (r) => list.some((c) => c.id === r.id) && r.contract.blocked.length,
  );
  const same = !list.length && JSON.stringify(plan.source) === JSON.stringify(draft);
  const issues = proposal.issues ?? [];
  modal(
    '核对分工变更 · v' + plan.revision + ' → v' + proposal.doc.revision,
    note(
      same
        ? '没有发现修改。'
        : list.length
          ? '保存后需重新确认受影响的工作项。原有运行和用量记录会保留。'
          : '本次修改未改变执行条件。',
      list.length ? 'caution' : 'hint',
    ) +
      proposal.doc.rows
        .filter((r) => list.some((c) => c.id === r.id))
        .map((r) => recordPlan(r.contract))
        .join('') +
      issues.map((x) => note(x, 'danger')).join('') +
      kv({
        失效许可: affected,
        保留许可: remaining,
        ...(chosen
          ? {
              全局偏好: chosen.selection.globalPreference ? '采用全部推荐并更新偏好' : '保留原偏好',
              所选项目: chosen.selection.picks.map((x) => x.id),
            }
          : {}),
      }) +
      (proposal.budgetSummary ? budget.summary(proposal.budgetSummary, true) : '') +
      proposal.estimates
        .filter((x) => x.estimate?.route && list.some((c) => c.id === x.id))
        .map((x) => {
          const row = proposal.doc.rows.find((r) => r.id === x.id);
          return (
            '<div class="stack"><strong>' +
            h(x.id) +
            ' · 修改后</strong>' +
            '<div class="row"><b>' +
            h(row.contract.persona.card.name) +
            '</b><span class="route">' +
            h(route(row.contract)) +
            '</span></div>' +
            '<small>' +
            h(row.reasons.join('。')) +
            '</small>' +
            flow.beforeChange(plan, x) +
            flow.handoff(row.contract, true) +
            flow.consent(row.contract) +
            budget.estimate({ ...x, contract: row.contract }) +
            '</div>'
          );
        })
        .join('') +
      (proposal.locked.length
        ? note(proposal.locked.join('、') + ' 已领取、在途或已完成，不能覆盖原记录。', 'danger')
        : '') +
      blocked.map((r) => note(r.id + ' · ' + r.contract.blocked.join('、'), 'danger')).join('') +
      diff(list) +
      (list.some((c) => c.kind === 'added')
        ? proposal.doc.rows
            .filter((r) => list.some((c) => c.id === r.id && c.kind === 'added'))
            .map((r) => info(r.contract))
            .join('')
        : ''),
    btn('close', '取消') +
      (chosen ? btn('backPicks', '返回选择') : '') +
      btn('save', '保存新版本', 'main', '', !!proposal.locked.length || same || !!issues.length),
  );
}
function reviewIndex(ordered, summary) {
  const f = summary.forecast;
  const warning = summary.paused.length
    ? '含暂停项'
    : summary.stops.length
      ? '启动受限'
      : summary.warnings.length
        ? '预算需核对'
        : '';
  const ceiling =
    budget.size(f.high) + (f.highCost != null ? ' · ' + budget.money(f.highCost, summary.unit) : '');
  const links = ordered.map(({ row: r, flags }) => {
    const c = r.contract;
    return `<button type="button" data-do="jumpReview" data-id="${h(r.id)}"><span>${h(r.id)}　${h(c.title)}</span>
       <small>${h(c.persona.card.name)} · ${h(route(c))}</small>
       <small class="review-flags">${h(flags.join(' · ') || '常规核对')}</small></button>`;
  });
  return `<nav class="quick-index" aria-label="定位分工"><div class="row spread"><b>点击分工查看详情</b><small>${warning ? tag(warning, 'caution') : ''} 预留上沿 ${h(ceiling)}</small></div>
    <div>${links.slice(0, 2).join('')}</div>
    ${links.length > 2 ? `<details><summary>其余 ${links.length - 2} 项</summary><div>${links.slice(2).join('')}</div></details>` : ''}</nav>`;
}
function retryDetails(row) {
  const info = row.retryDiff;
  if (!info) return '';
  const status = {
    same: '要求和材料未变，按原输入重试可能得到相同结果',
    changed: '本次工作单有变更',
    unknown: '部分输入待确定，无法确认是否与上次相同',
  };
  const gaps = retryGaps(plan, row);
  const gapText = gaps
    ? '<p><b>上次未满足 ' +
      h(gaps.current.join('、')) +
      '</b>。' +
      (gaps.repeated.length
        ? '连续两次未满足 ' + h(gaps.repeated.join('、')) + '。'
        : gaps.prior?.length
          ? '上一次缺口不同，前次为 ' + h(gaps.prior.join('、')) + '。'
          : '') +
      h(retryEstimate(plan, row, budget)) +
      '</p>'
    : '';
  const actions = !exercise
    ? '<div class="row">' +
      btn('retryEdit', '修改要求', '', row.id) +
      btn('retryMaterial', '补充材料说明', '', row.id) +
      btn('close', '暂停重试', 'ghost') +
      '</div>'
    : '';
  const old = plan.approvals
    .find((a) => a.body.permits.some((p) => p.id === plan.runs.find((r) => r.id === info.run)?.permit))
    ?.snapshot.rows.find((r) => r.id === row.id)?.contract;
  const fields = (c) =>
    kv({
      任务: c.scopeText,
      指令: c.brief,
      验收: c.acceptance,
      材料说明: c.materials,
      文件: c.work?.files.map((x) => x.path + ' · ' + x.sha256) ?? c.reads,
      接收: c.receiveFrom ?? c.deps,
      目标: c.writes,
      工具: c.work?.tools ?? c.tools,
    });
  return (
    '<div class="note caution retry-diff"><strong>' +
    h(status[info.status]) +
    '</strong>' +
    gapText +
    actions +
    '<p>相对上次尝试 v' +
    info.revision +
    ' · ' +
    h(brief(info.run)) +
    '。' +
    h(info.changed.join('、')) +
    (info.routeChanged ? ' · 模型、档位或请求设置有变化' : '') +
    '</p><p>退回说明只保存在本地。需补充要求时请先调整分工，再预览并确认。</p>' +
    '<details><summary>对照上次与本次工作单</summary><div class="compare-grid"><div><b>上次</b>' +
    (old ? fields(old) : '原工作单不可用') +
    '</div><div><b>本次</b>' +
    fields(row.contract) +
    '</div></div></details></div>'
  );
}
function reviewCards(ordered) {
  const priority = ordered.filter((x) => x.flags.length).length;
  return (
    `<div class="row spread"><h3>优先核对 ${priority} 项　·　常规 ${ordered.length - priority} 项</h3>${priority < ordered.length ? btn('expandReview', '展开常规项', 'ghost') : ''}</div>` +
    ordered
      .map(({ row: r, flags, previous }) => {
        const c = r.contract,
          compact = !flags.length && !c.extensions;
        const retry = r.retry
          ? note(
              '曾经发起过，历史尝试 ' +
                r.previousAttempts
                  .map(
                    (p) =>
                      brief(p.id) +
                      ' · ' +
                      statuses[p.state] +
                      (catalog.live && !isDSH() ? ' · 请求数未知' : ' · 已见 ' + p.requests + ' 次请求'),
                  )
                  .join('，'),
              'danger',
            )
          : '';
        const details = `<details class="review-more"><summary>${compact ? '完整估算、' : ''}人设、材料指纹、指令与全部限制</summary>${compact ? budget.estimate(r) : ''}${info(c, true)}<p class="sub">${h(r.reasons.join('。'))}</p></details>`;
        return `<section class="card panel stack review-item ${compact ? 'regular' : 'priority'}" data-review="${h(r.id)}" tabindex="-1">
        <div class="row spread"><h3>${h(r.id)}　${h(c.title)}</h3>${btn('reviewEdit', '调整分工', 'ghost', r.id)}</div>
        ${compact ? '' : '<div class="row">' + flags.map((t) => tag(t, 'caution')).join('') + '</div>'}
        <div class="row"><b>${h(c.persona.card.name)} · ${h(c.persona.ref)}</b><span class="route">${h(route(c))}</span></div>
        ${r.reasons[0] ? '<small>' + h(r.reasons[0]) + '</small>' : ''}
        ${r.change ? '<strong>与上次批准的 v' + r.lastApproved + ' 对比</strong>' + diff([r.change]) : ''}
        ${previous ? note('预留上沿从 ' + budget.size(previous.high) + ' / ' + budget.money(previous.highCost, previous.unit) + ' 变为 ' + budget.size(r.estimate.high) + ' / ' + budget.money(r.estimate.highCost, r.estimate.unit) + '。请重新核对。') : ''}
        ${retry}${retryDetails(r)}
        <div>交付　${h(c.deliverable)} · 验收　${h(c.acceptance)}</div>
        ${evidencePlan(c, r.id)}
        ${c.checks ? tag('本地交付规范 · ' + c.checks.length + ' 项') : ''}
        ${r.warnings.map((t) => note(t)).join('')}
        ${reviewScopeCard(
          c,
          plan.rows.find((x) => x.id === r.id),
        )}${flow.handoff(c, true)}${flow.consent(c)}
        ${c.task.dependsOn.length ? `<div class="row spread"><small>${h(r.id)} 等待 ${h(c.deps.join('、'))}，${(c.receiveFrom ?? c.deps).length ? '只接收 ' + h((c.receiveFrom ?? c.deps).join('、')) : '不接收前序内容'}</small>${btn('reviewContext', '修正交接范围', '', r.id)}</div>` : ''}
        ${
          c.deps.length
            ? note(
                handoffStatus(
                  plan,
                  plan.rows.find((x) => x.id === r.id),
                ),
                'hint',
              )
            : ''
        }
        ${(c.receiveFrom ?? c.deps).length && !c.context ? note('仅接收以上来源已验收的事实摘要，每份最多 8 KiB，无日志字段。', 'hint') : ''}
        ${extensionSummary(c, null, h, review.body.rows.indexOf(r))}
        ${fileStatus(c, null)}
        ${budget.estimate(r, false, compact)}${decisions.capabilities(c, compact)}
        ${details}</section>`;
      })
      .join('')
  );
}
function compactCard(b) {
  const r = b.rows[0],
    c = r.contract,
    f = b.budgetSummary.forecast;
  const host = b.host.host.toUpperCase();
  return `<section class="compact-review stack" data-compact>
 <div class="row spread"><strong>${h(r.id)}　${h(c.title)}</strong>${tag(catalog.live ? '真实额度 · ' + host : '本机模拟 · ' + host, catalog.live ? 'caution' : 'good')}</div>
 <small>首次单项文案 · 无交接 · 仅批准本次所列范围</small>
 <p>${h(b.goal)} · ${h(c.persona.card.name)}（${h(c.persona.ref)}）</p>
 <small>${catalog.live ? '确认并启动会向当前账号提交一次任务，可能消耗额度。' : '确认并模拟仅在本机运行。'}${c.requestLimit != null ? '最多放行 ' + h(c.requestLimit) + ' 次请求，含续步与重试。' : catalog.live ? '无法保证请求数或费用上限。' : '不连接模型。'} 主会话配置保持不变。</small>
 <div class="compact-pairs">
  <div><small>模型与档位</small><b>${h(route(c))}</b><small>${h(c.route.provider)} · ${h(b.host.name)}</small></div>
  <div><small>宿主能力</small><b>${h(controls[c.control.available])}</b><small>${h(c.control.limit)}</small></div>
  <div><small>接收与权限</small><b>无前序、无文件读写</b><small>不继承上下文，无终端或网络工具。</small></div>
  <div><small>本项预留上沿</small><b>${h(budget.size(f.high))}</b><small>费用 ${h(budget.money(f.highCost, b.budgetSummary.unit))} · 仅估算</small></div>
 </div>
 <p>交付　${h(c.deliverable)}<br>验收　${h(c.acceptance)}</p>
 <small>项目 ${h(catalog.project)} · ${h(catalog.version ?? b.host.testedVersion)}${catalog.live ? ' · 账号范围 ' + h(brief(b.host.binding)) : ' · 模拟情形 ' + h(scenarios[scenario])} · 核对至 ${h(date(b.expires))} · 许可至 ${h(date(b.permitUntil))}</small>
 <div class="row spread">${btn('reviewEdit', '调整分工', 'ghost', r.id)}${btn('toFullReview', '切换到完整核对', '', r.id)}<small>切换时重新核对当前状态。许可仅可使用一次，单独确认不会启动。</small></div></section>`;
}
async function inspect(compact = false, only = null) {
  review = await api('review', {
    ...scope(),
    ids: only ? [only] : plan.rows.filter((r) => compact || picked.has(r.id)).map((r) => r.id),
  });
  if (review.body.tick !== plan.tick)
    throw Object.assign(Error('交接或许可状态变化，请刷新后重新选择。'), { code: 'STATE_STALE' });
  const b = review.body,
    ordered = reviewOrder(b.rows, plan.rows, b.budgetSummary, plan.approvals),
    fast = compact && compactTicket(plan, b, ordered),
    retry = b.rows.filter((r) => r.retry),
    canRun = b.launch.ids.length,
    autoStart =
      canRun &&
      !b.budgetSummary.paused.length &&
      !(b.budgetSummary.policy.action === 'pause' && b.budgetSummary.warnings.length);
  modal(
    (fast ? '快速核对 ' : '核对 ') + b.rows.length + ' 项分工 · v' + b.revision,
    (fast
      ? compactCard(b) +
        '<details class="full-review"><summary>展开完整核对、材料与限制</summary><div class="stack">'
      : compact
        ? note('条件已变化，已切换到完整核对。')
        : '') +
      `<div class="review-head"><div class="row spread"><strong>${catalog.live ? '真实额度 · ' + hostLabel() : '本机模拟 · ' + h(b.host.host.toUpperCase())} / ${h(b.host.name)}</strong>${tag(catalog.version ?? b.host.testedVersion, catalog.live ? 'caution' : 'good')}</div>
    <h3>${h(b.goal)}</h3><div class="review-counts"><div>已选<strong>${b.rows.length} 项</strong></div><div>本批可启动<strong>${canRun} 项</strong></div><div>暂不启动<strong>${b.rows.length - canRun} 项</strong></div><div>已用 / 可用名额<strong>${b.budgetSummary.used.starts} / ${b.budgetSummary.remaining.starts ?? '未设限'}</strong></div></div></div>
    ${b.launch.deferred.length ? '<div class="dispatch-preview"><b>本次启动候选　' + h(b.launch.ids.join('、') || '无') + '</b><small>仅确认不会启动。其余许可保留，后续手动启动。</small>' + b.launch.deferred.map((x) => '<div><b>' + h(x.id) + '</b>　' + h(x.reason) + '</div>').join('') + '</div>' : ''}
    ${reviewIndex(ordered, b.budgetSummary)}
    <details><summary>项目、入口证据与授权时限</summary>` +
      kv({
        当前项目: catalog.project,
        主会话: (b.main ?? '未声明') + ' · 保持原配置，仅另计手填用量',
        '本批可启动 / 暂缓': canRun + ' 项 / ' + (b.rows.length - canRun) + ' 项',
        目标入口: b.host.host.toUpperCase() + ' / ' + b.host.name + ' · ' + b.host.controlLabel,
        并发上限: plan.parallel,
        许可截止: date(b.permitUntil),
        核对截止: date(b.expires),
        ...(catalog.live
          ? { 已验证客户端: catalog.version, 账号范围摘要: brief(b.host.binding) }
          : { 模拟情形: scenarios[scenario] }),
      }) +
      kv({ 证据来源: b.host.source, 核对范围: b.host.condition, 限制: b.host.limit }) +
      '</details>' +
      note(
        isDSH()
          ? 'DSH 将向当前账号提交所选材料。每项的续步、重试均计入请求上限，实际费用未知。' + b.host.limit
          : (catalog.live
              ? '真实 Codex，提交材料前请检查敏感信息。每项最多启动一个工作轮。'
              : '仅模拟，每项允许派遣一次。') +
              '宿主可能有续步和自动重试，无法保证请求数或费用上限。禁止自动换模、追加委派和外部动作。' +
              b.host.limit,
      ) +
      (retry.length
        ? note(
            '重新派遣 ' +
              retry.map((x) => x.id).join('、') +
              '。本次所选 ' +
              b.rows.length +
              ' 项的预留上沿合计 ' +
              budget.size(b.budgetSummary.forecast.high) +
              '，费用 ' +
              budget.money(b.budgetSummary.forecast.highCost, b.budgetSummary.unit) +
              '。不抵扣先前用量。',
          )
        : '') +
      budget.summary(b.budgetSummary, true, true) +
      reviewCards(ordered) +
      (fast ? '</div></details>' : '') +
      (b.rows.some((r) => r.contract.extensions)
        ? '<label class="row note caution"><input id="ack-extensions" type="checkbox">我已核对所选 Skill 正文与插件检查范围，同意本批按上述清单使用</label>'
        : '') +
      (b.rows.some((r) => r.contract.context)
        ? '<label class="row note caution"><input id="ack-context" type="checkbox">我已核对所选原文、保留时间和继承范围，同意按上述方式交接</label>'
        : '') +
      `${catalog.live ? '<label class="row note caution"><input id="ack-live" type="checkbox">我已核对分工及材料，同意用当前 ' + hostLabel() + ' 账号执行所选任务并承担可能的额度消耗</label>' : ''}<p class="sub">仅确认不会启动。选择同时启动时，只启动本次已就绪项，验收后由你决定何时继续。快照 ${brief(review.seal)}</p>`,
    b.budgetSummary.stops.length ||
      (retry.length &&
        (b.budgetSummary.paused.length ||
          (b.budgetSummary.policy.action === 'pause' && b.budgetSummary.warnings.length)))
      ? btn('close', '返回调整预算', 'main')
      : (retry.length
          ? `<div class="retry-consent"><small>方案已用及占用 ${b.budgetSummary.used.starts} 次 · ${h(budget.size(b.budgetSummary.used.tokens))} · ${h(budget.money(b.budgetSummary.used.cost, b.budgetSummary.unit))}<br>本次新预留 ${h(budget.size(b.budgetSummary.forecast.high))} · ${h(budget.money(b.budgetSummary.forecast.highCost, b.budgetSummary.unit))}</small>
        <label><input type="checkbox" id="ack" aria-describedby="retry-help"> ${retry.some((x) => x.retryDiff?.status === 'same') ? '含原输入重试。' : ''}我了解 ${h(retry.map((r) => r.id).join('、'))} 可能重复执行或再次计费，仍批准新尝试</label><small id="retry-help" role="status">勾选后才能确认，原号对账无需再授权。</small></div>`
          : '') +
          btn('confirm', '仅确认', autoStart ? '' : 'main') +
          (autoStart
            ? btn(
                'confirmRun',
                (catalog.live ? '确认并启动 ' : '确认并模拟 ') +
                  canRun +
                  ' 项' +
                  (canRun < b.rows.length ? ' · ' + b.launch.ids.join('、') : ''),
                'main',
              )
            : ''),
  );
  if (fast) {
    const footer = sheet.querySelector('footer');
    const full = sheet.querySelector('[data-do="toFullReview"]');
    footer.prepend(full);
    full.textContent = '完整核对';
  }
  const expand = sheet.querySelector('[data-do="expandReview"]');
  const regular = [...sheet.querySelectorAll('.regular > .review-more')];
  for (const el of regular)
    el.ontoggle = () => {
      expand.textContent = regular.every((d) => d.open) ? '收起常规项' : '展开常规项';
    };
}
async function startReady(rows) {
  const started = [];
  let pending, failed;
  for (const r of rows) {
    pending = r;
    try {
      const run = await api('start', { ...scope(), permit: r.permit.id, scenario });
      started.push(r.id + ' · ' + brief(run.id));
      pending = null;
      scenario = 'normal';
    } catch (error) {
      failed = error;
      break;
    }
  }
  const prior = started.length ? '已领取 ' + started.join('、') + '。' : '';
  try {
    await load(plan.id);
  } catch {
    return modal(
      '请核对启动结果',
      note(prior + '重新读取失败。按原许可刷新，未自动重发。'),
      btn('refresh', '读取最新分工', 'main'),
    );
  }
  if (pending) {
    const found = plan?.runs.find((r) => r.permit === pending.permit.id);
    if (found) {
      scenario = 'normal';
      return tip(
        prior +
          '启动回包丢失，已按原许可查到运行记录。请核对 ' +
          found.task +
          ' 的状态，未重发，后续项已暂停。',
      );
    }
    if (failed?.code !== 'IO_UNKNOWN' && !started.length) throw failed;
    const remaining = rows.slice(started.length + 1).map((r) => r.id);
    return modal(
      failed?.code === 'IO_UNKNOWN' ? '启动结果未确认' : '部分任务已启动',
      note(
        prior +
          pending.id +
          ' · ' +
          (failed?.code === 'IO_UNKNOWN' ? '尚未查到，按原许可核对。' : failed.message) +
          (remaining.length ? ' 未尝试 ' + remaining.join('、') + '。' : '') +
          ' 未重发，后续项已暂停。',
      ),
      btn('refresh', '读取最新分工', 'main'),
    );
  }
  tip('已处理 ' + started.length + ' 项启动请求，请查看状态与回执。');
}
let pendingWrite;
function afterSave(back, proposal) {
  resumeReview = null;
  if (!back) exercise?.restored([], false); // Explicitly unselected.
  if (back) {
    const { kept, reasons } = resumeSelection(back, plan, proposal, selectable);
    for (const id of kept) picked.add(id);
    exercise?.restored(kept, !!reasons.length);
    render();
    if (reasons.length)
      return modal(
        '已保存，请重新核对所选范围',
        note('保留选择 ' + (kept.join('、') || '无') + '。' + reasons.join('。') + '。未签发许可。'),
        btn('close', '返回任务'),
      );
    if (picked.size && !back.returnToTasks) return inspect();
  }
  return tip('已保存，受影响的工作项需要重新确认。');
}
function pendingDialog(intent, latest) {
  const state = latest?.rows.find((x) => x.id === intent.task)?.state;
  const conflict = latest
    ? '当前版本或处置与原记录不一致。最新读取到 v' +
      latest.revision +
      (state ? '，状态 ' + (statuses[state] ?? state) : '') +
      '。旧选择和同意已清除，请退出核对后查看最新状态。'
    : '暂时无法读取原记录。';
  modal(
    intent.committed ? '写入已确认，当前视图未更新' : '尚未确认写入结果',
    note(h(conflict), 'danger') +
      note(
        '未重复提交，也未启动任务。可再次只读核对，或关闭后' +
          (exercise ? '提前结束并保留记录。' : '刷新查看最新状态。'),
      ),
    btn('lookupWrite', intent.committed ? '重新读取' : '按原记录重新核对', 'main'),
  );
}
// A positive response is not undone by a failed read. Retire the old controls
// before waiting for either the catalog or the revision to become available.
async function refreshWrite(intent) {
  const retry = !!intent.committed;
  intent.committed = true;
  pendingWrite = intent;
  review = resumeReview = null;
  picked.clear();
  tab = 'tasks';
  let matched;
  try {
    matched = await load(intent.id, true, intent, retry);
  } catch (error) {
    if (!retry) exercise?.refreshFailed();
    return pendingDialog(intent);
  }
  if (matched !== true) {
    if (!retry) exercise?.refreshFailed();
    return pendingDialog(intent, matched?.conflict);
  }
  pendingWrite = null;
  if (retry) exercise?.refreshed();
  if (intent.kind === 'save') return afterSave(intent.back, intent.proposal);
  if (retry) tip('已读取原记录，未重复提交。');
  const section = $('.wb-focus') ?? $('.next-work');
  if (section && !section.hidden) {
    section.focus({ preventScroll: true });
    section.scrollIntoView({ block: 'nearest' });
  }
}
async function lookupWrite(intent) {
  if (intent.committed) return refreshWrite(intent);
  pendingWrite = intent;
  review = resumeReview = null;
  picked.clear();
  let latest;
  try {
    latest = await api('lookup', { id: intent.id });
  } catch {
    /* Keep the original identity for another read. */
  }
  if (!matchesWrite(intent, latest)) return pendingDialog(intent, latest);
  pendingWrite = null;
  plan = latest;
  sheet.close();
  tab = 'tasks';
  if (intent.kind === 'return') latestReturn = { run: intent.run, invalidated: null };
  render();
  exercise?.foundWrite(intent.kind);
  if (intent.kind === 'save') return afterSave(intent.back, intent.proposal);
  tip(
    '已按原记录查回' +
      (intent.kind === 'return' ? '退回' : '验收') +
      '结果，未重复提交。原操作人和时点未知。',
  );
}
async function act(action, id) {
  if (
    pilot.running() &&
    [
      'switch',
      'tab',
      'new',
      'roles',
      'advanced',
      'budget',
      'compare',
      'rework',
      'start',
      'batch',
      'runGroup',
      'assignRole',
      'returnWork',
      'revoke',
    ].includes(action)
  )
    await pilot.stop(true);
  if (pendingWrite && pendingWrite.id !== plan?.id) pendingWrite = null;
  if (pendingWrite && action !== 'close') {
    if (!exercise && ['refresh', 'switch'].includes(action)) {
      await load(action === 'switch' ? id : plan.id);
      pendingWrite = null;
      return;
    }
    return lookupWrite(pendingWrite);
  }
  if (!['previewContext', 'prepareRow', 'save'].includes(action)) resumeReview = null;
  if (action.startsWith('wb-')) {
    if (exercise || !plan || tab !== 'tasks') return;
    const next = focusTask(plan, workOptions());
    const op = action.slice(3);
    if (op === 'skip' && next.action === 'memoryCandidates') {
      wrapUp.set(wrapKey(), 'skipped');
      render();
      return;
    }
    if (op === 'locateTask' && plan.rows.some((r) => r.id === id)) return act('locateTask', id);
    // Never substitute the next available permit when the visible action becomes stale.
    if (op !== next.action || id !== (op === 'start' ? next.row.permit.id : (next.row?.id ?? '')))
      throw Error('步骤状态已变化，请刷新后重新核对。');
    return act(op, next.row?.id);
  }
  const r = plan?.rows.find((row) => row.id === id);
  switch (action) {
    case 'prepareAuto':
      return pilot.prepare(scope());
    case 'grantAuto':
      return pilot.grant(scope());
    case 'stopAuto':
      return pilot.stop();
    case 'repairSet':
    case 'outputs': {
      if (exercise) return;
      return openOutputs({
        sheet,
        api,
        h,
        modal,
        host: catalog.host ?? plan?.host.host ?? $('#host')?.value ?? 'codex',
        live: catalog.live,
        initialSet: action === 'repairSet' ? plan.repairOrigin.set : null,
        created: async (id, opened) => {
          tab = 'tasks';
          await load(id);
          tip(opened ? '已打开关联任务。' : '已创建独立交接草稿。接收身份尚未授权或启动。');
        },
        plan: plan?.id,
        project: catalog.project,
      });
    }
    case 'memoryCandidates':
    case 'projectMemory':
    case 'planner': {
      const finish = action === 'memoryCandidates';
      if (finish && (!plan?.rows.length || readOnly() || plan.rows.some((x) => x.state !== 'accepted')))
        throw Error('请先确认当前方案可用并全部验收。');
      const key = finish ? wrapKey() : null;
      const origin = sheet.open ? sheet : main;
      return openPlanner({
        library: action === 'projectMemory' || action === 'memoryCandidates',
        completed: finish ? plan : null,
        onAdopt: finish
          ? () => {
              if (plan && key === wrapKey()) {
                wrapUp.set(key, 'saved');
                render();
              }
            }
          : null,
        api,
        h,
        modal,
        sheet,
        host:
          action === 'memoryCandidates'
            ? plan.host.host
            : (catalog.host ?? origin.querySelector('#host')?.value ?? plan?.host.host ?? 'codex'),
        goal: origin.querySelector('#role-title')?.value ?? '',
        created: async (id) => {
          tab = 'tasks';
          await load(id);
        },
      });
    }
    case 'learning':
      return openLearning({
        api,
        h,
        modal,
        sheet,
        plan,
        catalog,
        host: catalog.host ?? $('#host')?.value ?? plan?.host.host ?? 'codex',
        onClone: (ref, stamp) => act('learnClone', { ref, stamp }),
      });
    case 'outcomes':
      return pilot.stats();
    case 'tune':
      return pilot.tune(plan);
    case 'tunePreview': {
      const source = structuredClone(plan.source);
      source.draft.maxParallel = $('#pilot-parallel').valueAsNumber;
      if (!Number.isInteger(source.draft.maxParallel)) throw Error('请输入整数');
      return preview(source);
    }
    case 'recovery':
      return decisions.choosePending(plan);
    case 'previewRecovery': {
      const ids = [...document.querySelectorAll('[data-recover]:checked')].map((x) => x.dataset.recover);
      const view = await api('previewRecovery', { ...scope(), ids });
      recovery = { ...scope(), ids, hash: view.hash };
      return decisions.recoveryPreview(view);
    }
    case 'recoverDraft':
      if (!$('#ack-recovery').checked) throw Error('请核对独立预算与许可');
      tab = 'tasks';
      await load(await api('recoverDraft', recovery));
      return tip('已创建独立草稿，请重新核对材料、费率、交接与权限。');
    case 'split':
      return flow.splitEditor(plan, r);
    case 'previewSplit':
      return preview(flow.splitPlan(plan, r));
    case 'markTime':
      await flow.mark(plan, id);
      return load(plan.id, false);
    case 'timeEditor':
      return flow.editTime(plan);
    case 'startClock':
    case 'logTime':
      await flow.begin(plan, action === 'logTime');
      return load(plan.id, false);
    case 'stopClock':
      return flow.stop();
    case 'reviewTask':
      if (!r || !selectable(r) || r.waiting.length || r.budgetPauses?.length)
        throw Error('任务状态变化，请刷新后再核对。');
      return inspect(false, id);
    case 'locateTask': {
      const card = [...main.querySelectorAll('[data-task]')].find((x) => x.dataset.task === id);
      if (card) {
        card.tabIndex = -1;
        card.focus();
        card.scrollIntoView({ block: 'center' });
      }
      return;
    }
    case 'reviewEvidence': {
      if (!r || locked(r) || !review?.body.rows.some((x) => x.id === id))
        throw Error('请刷新后重新核对。');
      resumeReview = { ...scope(), tick: plan.tick, ids: review.body.rows.map((x) => x.id) };
      review = null;
      edit(r);
      const fields = $('#sheet .check-fields');
      fields.open = true;
      fields.querySelector('[name=dc-must]').focus();
      return;
    }
    case 'reviewContext':
      if (!r || locked(r) || !review?.body.rows.some((x) => x.id === id))
        throw Error('请刷新后重新核对交接范围。');
      resumeReview = { ...scope(), tick: plan.tick, ids: review.body.rows.map((x) => x.id) };
      review = null;
      return flow.editContext(plan, r);
    case 'context':
      if (picked.size)
        resumeReview = { ...scope(), tick: plan.tick, ids: [...picked], returnToTasks: !picked.has(id) };
      return flow.editContext(plan, r);
    case 'previewContext':
      return preview(flow.prepared(plan, r));
    case 'compare':
      return compareUI.editor(plan, catalog);
    case 'compareCurrent':
      return compareUI.editor(plan, catalog, null);
    case 'compareRun':
      comparison = await api('compare', { ...scope(), spec: compareUI.read() });
      return compareUI.results(comparison);
    case 'compareBack':
      return compareUI.editor(plan, catalog, comparison.spec);
    case 'saveBaseline':
      plan.baseline = await api('saveBaseline', {
        ...scope(),
        hash: comparison.hash,
        spec: comparison.spec,
      });
      sheet.close();
      render();
      return tip('对照已保存，当前分工和许可未变。');
    case 'backPicks':
      compareUI.results(comparison);
      for (const x of document.querySelectorAll('[data-adopt]')) {
        x.value = adoption.selection.picks.find((y) => y.id === x.dataset.adopt)?.side ?? '';
        x.onchange();
      }
      return;
    case 'previewPicks':
    case 'useManual':
    case 'useAuto':
      return preview(null, {
        ...scope(),
        comparisonHash: comparison.hash,
        spec: comparison.spec,
        selection: compareUI.selection(action, comparison),
      });
    case 'portfolio':
      return overview.select(plan?.id);
    case 'aggregate':
      return overview.aggregate();
    case 'transition':
      return overview.check($('#version-target')?.value);
    case 'trialView':
      return budget.delivery(await api('trials', scope()));
    case 'report':
      return budget.report(plan);
    case 'budget':
      modal('预算与费率', budget.editor(plan), btn('budgetPreview', '预览预算变化', 'main'));
      budget.togglePrices();
      $('#budget-unit').onchange = () => budget.togglePrices(true);
      return;
    case 'budgetPreview':
      return preview({ ...plan.source, budget: budget.read(plan) });
    case 'escalate':
    case 'recommend': {
      const next = structuredClone(plan.source),
        target = next.draft.tasks.find((x) => x.id === id);
      const { model, effort } = action === 'escalate' ? r.escalation.route : r.estimate.suggestion.route;
      target.policy ??= {};
      target.policy.routes ??= {};
      target.policy.routes[next.host] = { ...target.policy.routes[next.host], model, effort };
      return preview(next);
    }
    case 'exportDraft': {
      const run = plan.runs.find((x) => x.id === id && x.state === 'completed');
      if (!run?.artifacts?.length) throw Error('没有待核验文件，请刷新后重试');
      const body = {
        status: '待核验',
        run: run.id,
        resultHash: run.resultHash,
        files: run.artifacts.map(({ path, content, sha256 }) => ({ path, content, sha256 })),
      };
      const link = document.createElement('a');
      link.download = '待核验-' + brief(run.id) + '.json';
      link.href = URL.createObjectURL(
        new Blob([JSON.stringify(body, null, 2)], { type: 'application/json' }),
      );
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 2000);
      return;
    }
    case 'download': {
      const [run, index] = id.split('|');
      const a = plan.runs.find((x) => x.id === run && x.state === 'accepted').artifacts[Number(index)];
      const link = document.createElement('a');
      link.download = a.path.split('/').at(-1);
      link.href = URL.createObjectURL(new Blob([a.content], { type: 'text/plain' }));
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 2000);
      return;
    }
    case 'inbox': {
      const pending = (await api('list')).proposals;
      modal(
        '当前项目的待审草稿',
        pending
          .map(
            (p) =>
              `<section class="card panel"><h3>${h(p.goal)}</h3><small>${date(p.time)} · ${brief(p.id)}</small><p>${btn('proposal', '查看任务内容', '', p.id)}</p></section>`,
          )
          .join('') ||
          note(
            isDSH()
              ? '可从当前项目的 DSH 右侧栏提交草稿。'
              : '尚未收到草稿。可从已绑定本项目的 Codex Rolecast 工具提交。',
            'hint',
          ),
      );
      return;
    }
    case 'proposal': {
      const source = await api('proposal', { id });
      configure(false);
      $('#source').value = JSON.stringify(source, null, 2);
      return;
    }
    case 'close':
      sheet.close();
      return;
    case 'tab':
      tab = id;
      return render();
    case 'refresh':
      return load(plan?.id);
    case 'switch':
      tab = 'tasks';
      return load(id);
    case 'learnClone':
    case 'teams':
    case 'studio': {
      const container = sheet.open && action !== 'learnClone' ? sheet : main;
      const text = container.querySelector('#role-title')?.value ?? '';
      const preferredHost = container.querySelector('#host')?.value ?? plan?.host.host;
      const carry = Object.fromEntries(
        ['role-read', 'role-required', 'role-optional'].map((k) => [
          k,
          container.querySelector('#' + k)?.value ?? '',
        ]),
      );
      return (action !== 'studio' ? openTeams : openStudio)({
        api,
        modal,
        sheet,
        btn,
        h,
        catalog,
        id: action === 'learnClone' ? id.ref : id,
        cloneStamp: action === 'learnClone' ? id.stamp : null,
        preferredHost,
        checkDelivery,
        done: async (selection) => {
          catalog = await api('list');
          render();
          picker = rolePicker({ catalog, plan, h, btn, api, text, selection, preferredHost });
          if (plan) modal('按身份分工', picker.html);
          else {
            sheet.close();
            main.querySelector('.role-picker').outerHTML = picker.html;
          }
          const target = plan ? sheet : main;
          picker.mount(target);
          for (const [k, v] of Object.entries(carry)) target.querySelector('#' + k).value = v;
          target.querySelector('#role-title').focus();
        },
      });
    }
    case 'roles':
      picker = rolePicker({ catalog, plan, h, btn, api });
      modal('按身份分工', picker.html);
      picker.mount(sheet);
      $('#role-title').focus();
      return;
    case 'capPreview': {
      const [index, hash] = id.split('/');
      const ref = review.body.rows[Number(index)]?.contract.extensions?.items.find(
        (x) => x.hash === hash,
      );
      if (!ref || ref.skipped) throw Error('找不到核对项。');
      const target = sheet
        .querySelector('button[data-do="capPreview"][data-id="' + id + '"]')
        .closest('.cap-evidence');
      const pre = target.querySelector('pre');
      if (pre) {
        pre.hidden = !pre.hidden;
        return;
      }
      const { host, id: uid } = ref;
      const details = await api('extensionPreview', { spec: { host, id: uid, hash } });
      const body = document.createElement('pre');
      body.textContent = details.body ?? JSON.stringify(details.rules, null, 2);
      target.append(body);
      return;
    }
    case 'capEdit': {
      const card = r.contract.persona.card;
      const host = plan.host.host;
      const role = catalog.assignments.find((x) => x.name === card.name && x.id !== 'release') ?? {
        id: '',
        name: card.name,
        related: [],
      };
      editCaps = capabilityPicker({
        catalog,
        api,
        h,
        initial: (card.bindings ?? []).filter((p) => p.host === host),
      });
      modal(
        '为' + card.name + '绑定插件与 Skill',
        note('只修改 ' + id + ' 这项分工，保存前会列出受影响的许可。', 'hint') +
          '<section class="capabilities"></section>',
        btn('applyCaps', '预览变更', 'main', id),
      );
      editCaps.paint(sheet.querySelector('.capabilities'), host, role);
      return editCaps.scan();
    }
    case 'applyCaps': {
      const src = structuredClone(plan.source);
      const t = src.draft.tasks.find((x) => x.id === id);
      const card = structuredClone(r.contract.persona.card);
      const pins = editCaps.pins();
      if (!pins.length && !card.bindings?.length) throw Error('尚未选择能力。');
      // The new snapshot is used by this task only. Other tasks may share the old card.
      if (pins.length)
        card.bindings = [...(card.bindings ?? []).filter((x) => x.host !== src.host), ...pins];
      else delete card.bindings;
      const roles = (src.draft.roles ??= {});
      let n = plan.revision + 1;
      while (Object.hasOwn(roles, 'draft/linked-' + n)) n++;
      const name = 'draft/linked-' + n;
      roles[name] = card;
      t.role = name + '@1';
      return preview(src);
    }
    case 'appendRole':
      return preview(await picker.create(true));
    case 'assignRole': {
      const input = await picker.create(false);
      tab = 'tasks';
      return load(await api('create', { input }));
    }
    case 'import':
    case 'new':
      return configure(false);
    case 'advanced':
      return configure(true);
    case 'demo':
      return load(await api('create', { input: { host: $('#host').value, draft: catalog.demo } }));
    case 'create':
    case 'prepareEdit': {
      const input = {
        host: $('#choose-host').value,
        draft: await api('parse', { text: $('#source').value }),
      };
      if ($('#limit').value) input.requestLimit = Number($('#limit').value);
      if (isDSH()) input.retryLimit = Number($('#retry-limit').value);
      if (action === 'prepareEdit') {
        if (plan.source.context)
          input.context = Object.fromEntries(
            Object.entries(plan.source.context).filter(([k]) =>
              input.draft.tasks.some((t) => t.id === k),
            ),
          );
        if (plan.source.budget) {
          input.budget = structuredClone(plan.source.budget);
          for (const k of Object.keys(input.budget.tasks ?? {}))
            if (!input.draft.tasks.some((t) => t.id === k)) delete input.budget.tasks[k];
        }
        if (plan.source.speeds && Array.isArray(input.draft?.tasks))
          input.speeds = Object.fromEntries(
            Object.entries(plan.source.speeds).filter(([k]) =>
              input.draft.tasks.some((t) => t?.id === k),
            ),
          );
        return preview(input);
      }
      tab = 'tasks';
      return load(await api('create', { input }));
    }
    case 'detail':
      return modal(
        r.id + ' · ' + r.title,
        decisions.capabilities(r.contract) +
          budget.estimate(r, true) +
          info(r.contract) +
          note([...r.reasons, ...r.warnings].join('。'), 'hint') +
          kv({
            许可编号: r.permit?.id,
            任务版本: 'v' + r.since,
            任务摘要: r.stamp,
            可选组合: r.alternative && route({ ...r.contract, route: r.alternative }),
            不派遣: r.withoutDelegation,
            人工摘要: r.manual?.result.text,
          }),
      );
    case 'jumpReview': {
      const target = [...sheet.querySelectorAll('[data-review]')].find((el) => el.dataset.review === id);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'start' });
      return;
    }
    case 'expandReview': {
      const regular = [...sheet.querySelectorAll('.regular > .review-more')];
      const expand = regular.some((el) => !el.open);
      for (const el of regular) el.open = expand;
      return;
    }
    case 'retryEdit':
    case 'retryMaterial':
      if (exercise || !r || locked(r) || !review?.body.rows.some((x) => x.id === id && x.retry))
        throw Error('请重新核对补交任务');
      resumeReview = { ...scope(), tick: plan.tick, ids: review.body.rows.map((x) => x.id) };
      review = null;
      edit(r);
      (action === 'retryMaterial' ? $('#add-material') : $('#acceptance'))?.focus();
      return;
    case 'reviewEdit':
    case 'edit':
      review = null;
      if (!r || locked(r)) throw Error('当前分工不可编辑，请重新核对任务状态。');
      return edit(r);
    case 'prepareRow':
      return preview(changed(r));
    case 'save': {
      const back = resumeReview;
      try {
        if (adoption) await api('adopt', { ...adoption, hash: proposal.hash });
        else await api('revise', { ...scope(), input: draft, hash: proposal.hash });
      } catch (e) {
        if (e.code !== 'IO_UNKNOWN') throw e;
        return lookupWrite({ ...scope(), kind: 'save', proposal, back });
      }
      return refreshWrite({ ...scope(), kind: 'save', proposal, back });
    }
    case 'all': {
      const list = plan.rows.filter(selectable);
      if (picked.size === list.length) picked.clear();
      else list.forEach((row) => picked.add(row.id));
      exercise?.selection([...picked]);
      return render();
    }
    case 'toFullReview':
      if (
        !sheet.querySelector('.full-review') ||
        review?.body.rows.length !== 1 ||
        review.body.rows[0].id !== id
      )
        throw Error('核对范围已变化，请重新选择。');
      return inspect(false, id);
    case 'compactReview':
      if ((exercise && !exercise.allowsCompact()) || !compactCandidate(plan))
        throw Error('当前范围已变化，请使用完整核对。');
      return inspect(true);
    case 'review':
      return inspect();
    case 'confirm':
    case 'confirmRun': {
      for (const [key, code, message] of [
        ['ack', 'RETRY_CONSENT', '新尝试可能重复执行或再次计费，需另行确认。'],
        ['ack-live', 'CONSENT', '请同意使用真实宿主及额度。'],
        ['ack-extensions', 'EXTENSION_CONSENT', '请确认 Skill 正文发送和插件调用范围。'],
        ['ack-context', 'CONTEXT_CONSENT', '请核对并同意交接范围。'],
      ]) {
        const field = $('#' + key);
        if (field && !field.checked) {
          exercise?.blocked(code);
          field.focus();
          if (key === 'ack') {
            $('#retry-help').textContent = message;
            field.setAttribute('aria-invalid', 'true');
            return;
          }
          throw Error(message);
        }
      }
      let receipt;
      try {
        receipt = await api('confirm', {
          key: review.key,
          seal: review.seal,
          ackRetry: !!$('#ack')?.checked,
          ...($('#ack-extensions') ? { ackExtensions: $('#ack-extensions').checked } : {}),
          ...($('#ack-context') ? { ackContext: $('#ack-context').checked } : {}),
          ...(catalog.live ? { ackLive: !!$('#ack-live')?.checked } : {}),
        });
      } catch (e) {
        if (e.code !== 'IO_UNKNOWN') throw e;
        const seal = review.seal,
          id = plan.id;
        review = null;
        sheet.close();
        await load(id);
        const existing = plan?.approvals.find((a) => a.body.seal === seal);
        if (existing) exercise?.recovered(existing.body.permits.map((p) => p.task));
        return modal(
          '核对确认结果',
          note(
            existing
              ? '已查到原确认记录。未再次申请许可，请核对任务状态后决定是否启动。'
              : '暂未查到确认结果，请先刷新核对，不要重复派遣。',
          ),
          btn('refresh', '读取最新分工'),
        );
      }
      tab = 'tasks';
      // Even if another tab replaced the plan, dispatch only permit IDs in the receipt just approved.
      const selected = review.body.launch.ids.map((task) => ({
        id: task,
        permit: receipt.permits.find((p) => p.task === task),
      }));
      if (action === 'confirmRun') return startReady(selected);
      await load(plan.id);
      return tip('已确认 ' + receipt.permits.length + ' 项，尚未启动。');
    }
    case 'handoffBack':
      if (!r || !returned(r) || readOnly()) throw Error('请刷新后选择已驳回的交付');
      repair = reworkUI({ plan, row: r, h, modal, btn, api, load, tip });
      return;
    case 'editFix':
    case 'checkFix':
    case 'commitFix':
      if (!repair) throw Error('请重新预览返工范围');
      return repair(action, id);
    case 'runGroup':
    case 'batch':
      return startReady(plan.rows.filter((r) => ready(r) && plan.launch.ids.includes(r.id)));
    case 'start':
      return startReady([r]);
    case 'boardRun':
      return modal('运行与证据', runInfo(r.run));
    case 'runInfo':
      return modal('运行与证据', runInfo(plan.runs.find((a) => a.id === id)));
    case 'manual':
      return modal(
        '人工验收 ' + id,
        kv({ 交付物: r.contract.deliverable, 验收条件: r.contract.acceptance }) +
          note(
            '请只填写已核实的事实，不含密钥、日志和原始对话。摘要上限 8 KiB，验收后无法覆盖。主会话费用不会计入模拟账本。',
          ) +
          recordPlan(r.contract) +
          ' <label class="field">事实摘要<textarea id="manual-text"></textarea></label><div id="manual-records" aria-live="polite"></div>' +
          recordReview(r.contract) +
          '<label class="row"><input type="checkbox" id="manual-ack">我已核对结果，允许后续工作使用这份摘要</label>',
        btn('doManual', '验收人工成果', 'main', id),
      );
    case 'doManual':
      await api('manual', {
        ...scope(),
        task: id,
        stamp: r.stamp,
        result: { type: 'accepted-facts', text: $('#manual-text').value },
        ack: $('#manual-ack').checked,
        ...(await recordConsent(r, $('#manual-text').value)),
      });
      break;
    case 'recordTest': {
      const { proof } = await proofFeedback(r, false);
      if (!proof) throw Error('请填写本轮执行结论和依据。');
      await api('recordTest', { ...scope(), run: r.run.id, resultHash: r.run.resultHash, spec: proof });
      await load(plan.id);
      return tip('已保存本轮记录，仍待验收。可在同一份原稿上复测，不会重新派遣。');
    }
    case 'boardAccept':
    case 'accept':
      $('#notice').hidden = true;
      return modal(
        '验收 ' + id + (catalog.live ? ' 的交付' : ' 的模拟结果'),
        extensionSummary(r.contract, r.run, h) +
          fileStatus(r.contract, r.run) +
          runInfo(r.run, r.contract, r) +
          (r.contract.checks ?? [])
            .map((d, i) => {
              if (d.format === 'powershell')
                return note('复核说明独立显示。请自行检查 README 命令适用范围，本机只核对文本。', 'hint');
              if (!r.run.check?.items[i]?.engineering?.missing.length) return '';
              return (
                '<details class="check-fields"><summary>本地复验向量覆盖 · 不执行代码，不更改回执</summary><label class="field">粘贴修订稿<textarea rows="5" name="dc-example"></textarea></label>' +
                btn('retryVectors', '检查覆盖', '', String(i)) +
                '<p data-verdict role="status"></p></details>'
              );
            })
            .join('') +
          kv({ 摘要指纹: r.run.resultHash }) +
          note('通过后仅按已核准的交接范围提供内容。' + returnPreview(plan.rows, id), 'hint') +
          (r.contract.checks?.some((x) => x.requirePass)
            ? proofFields(r.contract.checks.find((d) => d.testTotal)?.testTotal) +
              (exercise ? '' : btn('recordTest', '记录本轮未通过，保留原稿待复测', '', id))
            : r.contract.checks?.some((x) => x.testProof)
              ? '<label>独立实测记录 · 必填，注明入参不变性、验证范围与结论<textarea id="test-record" maxlength="512"></textarea></label>'
              : '') +
          '<label>退回证据 · 选填，仅本地记录，重新执行前可在任务描述中补充已核实内容<textarea id="finding" maxlength="512"></textarea></label>' +
          `<div class="fields"><label>人工修改分钟（旧统计，计时后无需重复填）<input id="minutes" type="number" min="0" step="1"></label></div><label class="row"><input id="severe" type="checkbox">存在严重错误</label>`,
        '<span id="cancel-materials" hidden>' +
          btn('cancelMaterials', '取消补证', 'ghost', id) +
          '</span>' +
          btn('returnWork', '退回并暂停', 'warn', id) +
          btn(
            'doAccept',
            '验收这份结果',
            'main',
            id,
            r.run.check?.ok === false ||
              !!r.run.extensionIssues?.length ||
              (!catalog.live && !!r.contract.extensions),
          ),
      );
    case 'retryVectors': {
      const button = $('[data-do="retryVectors"][data-id="' + id + '"]'),
        root = button.closest('details');
      const task = plan.rows.find((x) => x.id === $('[data-do="doAccept"]').dataset.id);
      const report = checkDelivery(
        task.contract.checks[Number(id)],
        root.querySelector('textarea').value,
      );
      root.querySelector('[data-verdict]').textContent = [
        report.ok ? '结构通过' : '未通过',
        ...report.errors,
        ...report.warnings,
        '待补 ' + (report.engineering?.missing.join('、') || '请核对检查结果'),
        '原验收条件保持不变',
      ].join(' · ');
      return;
    }
    case 'materials':
      $('#return-reason').value = 'materials';
      $('#return-reason').dispatchEvent(new Event('change', { bubbles: true }));
      $('#material-preview').focus();
      $('#material-preview').scrollIntoView({ block: 'nearest' });
      return;
    case 'cancelMaterials':
      $('#return-reason').value = 'other';
      $('#return-reason').dispatchEvent(new Event('change', { bubbles: true }));
      $('#return-reason').focus();
      return;
    case 'returnWork':
    case 'doAccept': {
      if (action === 'doAccept' && $('#return-reason').value === 'materials')
        throw Error('请先取消补证，再核对是否验收。');
      if (action === 'doAccept' && $('#evidence-ack') && !$('#evidence-ack').checked) {
        $('#evidence-ack').focus();
        throw Error('请先复核提示项，再决定验收或退回。');
      }
      const body = {
        ...scope(),
        run: r.run.id,
        resultHash: r.run.resultHash,
        ...(action === 'doAccept' ? await recordConsent(r, r.run.result.text, r.run) : {}),
        feedback: {
          reason: action === 'doAccept' ? 'pass' : $('#return-reason').value,
          severe: $('#severe').checked,
          ...(action === 'returnWork' && $('#finding').value.trim()
            ? { finding: $('#finding').value }
            : {}),
          ...(await proofFeedback(r, action === 'doAccept')),
          ...($('#minutes').value ? { minutes: Number($('#minutes').value) } : {}),
        },
      };
      const intent = {
        ...scope(),
        kind: action === 'doAccept' ? 'accept' : 'return',
        task: r.id,
        run: r.run.id,
        stamp: r.stamp,
        resultHash: r.run.resultHash,
        feedback: body.feedback,
      };
      let receipt;
      try {
        receipt = await api('assess', body);
      } catch (e) {
        if (e.code !== 'IO_UNKNOWN') throw e;
        return lookupWrite(intent);
      }
      if (action === 'returnWork') latestReturn = { run: r.run.id, invalidated: receipt.invalidated };
      return refreshWrite(intent);
    }
    case 'revoke':
      return modal(
        '撤回 ' + id,
        note(
          '未用的下游许可也会失效。' +
            (r.run?.possiblySent
              ? '原请求可能已发出，仍需核对是否停止。此前用量会保留。'
              : '尚未发送的任务会停止。'),
        ),
        btn('doRevoke', '确认撤回', 'warn', id),
      );
    case 'doRevoke':
      await api('revoke', { ...scope(), permit: r.permit.id });
      break;
    case 'reconcile':
    case 'lookup': {
      const run = action === 'lookup' ? id : r.run.id;
      const updated = await api('reconcile', { ...scope(), run });
      await load(plan.id);
      return tip(
        '原运行号 ' +
          run +
          ' · ' +
          (statuses[updated.state] ?? '请查看回执') +
          '。本次对账没有新增派遣。',
      );
    }
    case 'resume':
      await api('resume', { ...scope(), run: r.run.id });
      break;
    case 'abandon':
      return modal(
        '放弃追踪 ' + id,
        note(
          '请先对账。上次启动无法查明，放弃追踪不能保证已停止，也不能退还费用。原许可不会重新可用，新增尝试需要另行批准。',
          'danger',
        ) +
          `<label class="row"><input id="abandon-ack" type="checkbox">我理解上一次任务仍有可能完成</label>`,
        btn('doAbandon', '放弃追踪', 'warn', id),
      );
    case 'doAbandon':
      await api('abandon', { ...scope(), run: r.run.id, ack: $('#abandon-ack').checked });
      break;
  }
  await load(plan.id);
}
// Reads can overlap a foreground scheduler tick. Keep one inspection request
// bound to the same run. Never queue approval, acceptance, rating or dispatch.
let inspection;
async function guarded(fn) {
  if (busy) return;
  busy = true;
  try {
    await fn();
  } catch (e) {
    problem(e);
  } finally {
    busy = false;
    exercise?.sync();
    const queued = inspection;
    inspection = null;
    if (
      queued &&
      !sheet.open &&
      !pendingWrite &&
      plan?.id === queued.plan &&
      plan.revision === queued.rev &&
      !document.hidden
    ) {
      const row = plan.rows.find((x) => x.id === queued.id);
      if (
        !queued.run ||
        (row?.state === 'completed' && row.run?.id === queued.run && row.run?.resultHash === queued.hash)
      )
        void guarded(() => act(queued.action, queued.id));
      else tip('交付状态已变化，请核对最新记录。');
    }
  }
}
document.addEventListener('input', (e) => {
  if (e.target.id === 'ack') {
    e.target.removeAttribute('aria-invalid');
    $('#retry-help').textContent = e.target.checked
      ? '仅确认不会启动。'
      : '勾选后才能确认，原号对账无需再授权。';
  }
  if (e.target.id !== 'manual-text') return;
  $('#manual-ack').checked = false;
  if ($('#record-ack')) $('#record-ack').checked = false;
  const row = plan.rows.find((r) => r.id === $('[data-do=doManual]').dataset.id);
  if (!row?.contract.checks?.some((d) => d.evidenceRecords)) return;
  const items = row.contract.checks.map((d) => checkDelivery(d, e.target.value));
  $('#manual-records').innerHTML = evidenceVerdict(row.contract, { check: { items } }).brief;
  $('[data-do=doManual]').disabled = items.some((x) => !x.ok);
});
document.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-do]');
  if (
    button &&
    !button.disabled &&
    !busy &&
    exercise &&
    !exercise.action(
      button.dataset.do,
      button.dataset.id,
      button.dataset.do === 'reviewContext' ? review.body.rows.map((r) => r.id) : [...picked],
    )
  )
    return;
  if (button && busy && ['doAccept', 'returnWork'].includes(button.dataset.do))
    exercise?.duplicate(button.dataset.id);
  if (button?.dataset.do === 'stopAuto' && busy && pilot.running()) {
    pilot.stop().catch(problem);
    return;
  }
  if (button && !button.disabled && busy && plan && !exercise && !sheet.open) {
    const { do: action, id } = button.dataset;
    const row = plan.rows.find((x) => x.id === id);
    const openResult = ['boardAccept', 'accept'].includes(action) && row?.state === 'completed';
    if (openResult || ['outcomes', 'learning'].includes(action)) {
      inspection = {
        action,
        id,
        plan: plan.id,
        rev: plan.revision,
        run: openResult ? row.run.id : null,
        hash: row?.run?.resultHash,
      };
      return;
    }
  }
  if (button && !button.disabled) guarded(() => act(button.dataset.do, button.dataset.id));
});
document.addEventListener('change', (event) => {
  const x = event.target;
  if (x.id === 'return-reason') {
    const materials = x.value === 'materials';
    $('#material-preview').hidden = !materials;
    if ($('#record-advice')) $('#record-advice').hidden = materials;
    if ($('#ack-advice')) $('#ack-advice').hidden = materials;
    $('#cancel-materials').hidden = !materials;
    $('#sheet [data-do="doAccept"]').hidden = materials;
    $('#decision-error').hidden = true;
    $('#error').hidden = true;
    const button = $('#sheet [data-do="returnWork"]');
    button.classList.toggle('confirm-return', materials);
    button.textContent = materials ? '确认退回并暂停' : '退回并暂停';
  }
  if (x.id === 'file' && x.files.length)
    guarded(async () => {
      $('#source').value = await x.files[0].text();
    });
  if (x.id === 'plans') guarded(() => act('switch', x.value));
  if (x.id === 'scenario') scenario = x.value;
  if (x.dataset.pick) {
    if (x.checked) picked.add(x.dataset.pick);
    else picked.delete(x.dataset.pick);
    exercise?.selection([...picked]);
    render();
    [...document.querySelectorAll('input[data-pick]')]
      .find((y) => y.dataset.pick === x.dataset.pick)
      ?.focus({ preventScroll: true });
  }
});
await guarded(async () => {
  const key = location.hash.slice(1);
  history.replaceState(null, '', '/');
  if (key) {
    session = (await api('pair', { key })).session;
    sessionStorage.setItem('rolecast', session);
  }
  await load();
});
// A page-local grant is never restored from storage. No timers on the server.
let leftActivePilot = false;
function leavePilot() {
  if (pilot.running()) leftActivePilot = true;
  if (pilot.running()) pilot.stop(true).catch(() => tip('请刷新核对授权状态。'));
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) leavePilot();
  else if (leftActivePilot) {
    leftActivePilot = false;
    if (plan && !busy && !sheet.open && !pendingWrite && tab === 'tasks')
      guarded(() => load(plan.id, false));
  }
});
window.addEventListener('pagehide', leavePilot);
setInterval(() => {
  if (pilot.running() && !document.hidden && !busy && !sheet.open && !pendingWrite && tab === 'tasks') {
    guarded(async () => {
      const latest = await pilot.step();
      if (latest && plan?.id === latest.id) {
        const changed =
          latest.tick !== plan.tick ||
          latest.automation?.grant !== plan.automation?.grant ||
          JSON.stringify(latest.launch) !== JSON.stringify(plan.launch);
        plan = latest;
        if (changed) render();
        else {
          // Preserve focus, selection and scroll while the scheduler waits for a person.
          const copy = $('.rc-pilot-copy');
          if (copy) {
            const preview = document.createElement('template');
            preview.innerHTML = pilot.bar(plan, readOnly());
            const updated = preview.content.querySelector('.rc-pilot-copy');
            if (updated && copy.textContent !== updated.textContent) copy.replaceWith(updated);
          }
        }
      }
    });
  }
}, 1100);
// Status polling only reads. Keep any open review pinned to its original version.
setInterval(() => {
  if (
    !busy &&
    !sheet.open &&
    !pendingWrite &&
    !pilot.running() &&
    catalog?.live &&
    plan &&
    tab === 'tasks' &&
    plan.rows.some(
      (r) => r.dispatchPause || ['claimed', 'sending', 'running', 'stopping'].includes(r.state),
    )
  ) {
    guarded(async () => {
      const latest = await api('view', { id: plan.id });
      if (
        (latest.tick !== plan.tick ||
          JSON.stringify(latest.launch) !== JSON.stringify(plan.launch) ||
          latest.rows.some((r) => r.state === 'claimed' && r.run.leaseUntil <= latest.time)) &&
        !sheet.open
      ) {
        if (plan.revision !== latest.revision) picked.clear();
        plan = latest;
        render();
      }
    });
  }
}, 1800);

function dshEvidence(r, row) {
  const s = r.dsh;
  const line = (label, x) =>
    `<div class="evidence-line"><small>${h(label)}</small><b>${h(x?.model ?? '未知')}</b><span>${h(x?.effort ?? '未知')}</span></div>`;
  return (
    `<div class="row">${tag(r.task)}${stateTag(r)}${tag('DSH · spawn')}</div>` +
    (r.reason ? note(r.reason) : '') +
    kv({
      运行编号: r.id,
      子会话: s?.threadId,
      本次请求名额: recoveryMeter(r, row?.contract),
      原生运行号: s?.turnId,
      预设: s?.preset,
      已放行: s?.allowed ?? '未知',
      工具调用: s?.tools ?? 0,
      已见用量: s?.usage?.totalTokens ?? '未知',
      实际费用: '未知',
    }) +
    (s?.attempts ?? [])
      .map(
        (
          a,
        ) => `<section class="card panel stack"><div class="row"><b>${a.index} · ${{ first: '首次请求', tool: '工具续步', retry: '自动重试' }[a.kind]}</b>${tag(a.sent ? '已放行' : a.blocked ? '已拦截' : '待核对', a.sent ? 'good' : 'caution')}</div>
 <div class="proof">${line('用户批准', row?.contract.route ?? s.approved)}${line('待选设置', a.selected)}${line(a.inherited ? '继承请求头' : '当前请求头', a.header)}${line('流调用', a.stream)}${line('出站前参数', a.wire)}${line('响应声明', { model: a.reported })}</div>
 ${a.blocked ? note(a.blocked, 'danger') : ''}<small>HTTP ${h(a.status ?? '无回执')} · ${h(a.usage?.totalTokens ?? '未知')} Token</small></section>`,
      )
      .join('') +
    note(
      '放行代表已批准交给网络层，响应中的模型名由服务方声明。内部实际模型和思考档位仍无法独立验证。',
      'hint',
    )
  );
}
