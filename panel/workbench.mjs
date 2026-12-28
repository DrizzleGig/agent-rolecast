import { sensitive } from './governance.mjs';

const phases = ['描述任务', '推荐分工', '核对授权', '执行任务', '验收交付', '沉淀记忆'];
const samples = [
  ['一句文案', '为笔记工具写一句面向学生的首页文案，20 字以内。'],
  ['交叉复核', '先整理更新日志，再独立复核。'],
  ['并行协作', '同时起草社群公告和文案，最后由文档编辑汇总成稿。'],
];
export function pathbar(index) {
  return `<ol class="wb-path" aria-label="当前步骤的处理流程">${phases.map((name, i) => `<li ${i === index ? 'aria-current="step"' : ''}><span>${i + 1}</span>${name}</li>`).join('')}</ol>`;
}

export function quickTasks() {
  return `<div class="wb-examples"><small>试用示例</small>${samples.map(([name], i) => `<button type="button" data-sample="${i}">${name}</button>`).join('')}<small class="wb-shortcut">Ctrl + Enter 预览</small></div><p class="wb-private" role="status" hidden></p>`;
}
export function warning(input, box) {
  const risks = sensitive(input.value);
  box.hidden = !risks.length;
  box.textContent = risks.length
    ? '可能包含' + risks.join('、') + '。建议先删改，目标会写入草稿，也会进入你授权发送的内容。'
    : '';
}
export function bindTasks(root) {
  const input = root.querySelector('#role-title'),
    note = root.querySelector('.wb-private');
  if (!note) return;
  input.addEventListener('input', () => warning(input, note));
  warning(input, note);
  input.addEventListener('keydown', (e) => {
    if (!e.isComposing && !e.repeat && (e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      root.querySelector('[data-do="planner"]').click();
    }
  });
  for (const b of root.querySelectorAll('[data-sample]'))
    b.onclick = () => {
      if (input.value.trim() && !confirm('用示例替换当前任务描述？')) return;
      input.value = samples[Number(b.dataset.sample)][1];
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.focus();
    };
}

// A projection of the latest ledger snapshot. No inferred permits or side effects.
export function focusTask(plan, { readOnly, ready, selectable, live, decision }) {
  const rows = plan.rows,
    one = (phase, title, description, action, label, row) => ({
      phase,
      title,
      description,
      action,
      label,
      row,
    });
  const locate = (row, title, description, stage = 2) =>
    one(stage, title, description, 'locateTask', '查看步骤', row);
  if (readOnly)
    return one(
      2,
      '当前方案只读',
      '宿主或账号绑定有变化，请先检查连接与原有记录。',
      'refresh',
      '刷新记录',
    );
  if (!rows.length) return one(0, '还没有步骤', '从目标重新规划。', 'planner', '新建任务');
  if (rows.every((r) => r.state === 'accepted')) {
    if (plan.repairOrigin)
      return one(
        4,
        '返工稿已验收',
        '返回原变更集，逐块对比修订。写入和复查都需单独授权。',
        'repairSet',
        '对比返工稿',
      );
    if (decision)
      return one(
        5,
        '本次任务已收尾',
        decision === 'saved'
          ? '已确认保存过提取建议。新任务仍需手动选用。'
          : '本次跳过记忆整理。随时可以重新查看建议。',
        'planner',
        '新建任务',
      );
    return one(
      5,
      '交付已全部验收',
      '可从已验收结果中提取建议。只在本机预览，逐条确认才会保存。',
      'memoryCandidates',
      '查看记忆提取建议',
    );
  }
  const unresolved = rows.find((r) => ['unknown', 'stopping'].includes(r.state));
  if (unresolved) return locate(unresolved, '先核实原运行状态', '请按原号对账，避免重复发送和计费。', 3);
  const completed = rows.find((r) => r.state === 'completed');
  if (completed)
    return one(
      4,
      '有交付等你验收',
      '打开原稿核对要求，再决定验收或退回。',
      'accept',
      '查看交付与验收',
      completed,
    );
  const running = rows.find((r) => ['claimed', 'sending', 'running'].includes(r.state));
  if (plan.automation)
    return one(
      3,
      '自动推进由控制台管理',
      '按已确认的授权范围执行，暂停或停止请使用下方控制台。',
      'refresh',
      '刷新进度',
      running,
    );
  const launch = rows.find((r) => ready(r) && r.permit?.id && plan.launch.ids.includes(r.id));
  if (launch) {
    const target = !live
      ? '模拟'
      : launch.contract.method === 'script'
        ? '本地核包'
        : plan.host.host === 'codex'
          ? ' Codex'
          : ' DSH';
    return one(
      3,
      '已获许可，等待启动',
      live && launch.contract.method !== 'script'
        ? '将使用本步骤的一次许可，发送已核对的内容并消耗宿主额度。'
        : '仅启动这一步，其他步骤保持原状。',
      'start',
      '启动' + target + ' · ' + launch.id,
      launch,
    );
  }
  if (running)
    return one(
      3,
      '正在跟进本次执行',
      '可在步骤中查看运行号与停止选项。刷新不会重复发送。',
      'refresh',
      '刷新进度',
      running,
    );
  const unblocked = rows.filter((r) => r.state !== 'accepted' && !r.waiting.length);
  const manual = unblocked.find((r) => r.contract.manual && !r.manual && !r.scopeIssue);
  if (manual)
    return one(
      4,
      '需要人工交付',
      '仅填写已核实的事实，提交前检查交接范围。',
      'manual',
      '核对人工成果',
      manual,
    );
  const pending = unblocked.find((r) => selectable(r) && !r.budgetPauses?.length && !r.contract.manual);
  if (pending)
    return one(
      2,
      pending.attempts ? '重新核对本步' : '等待你核对分工',
      pending.attempts
        ? '新尝试可能重复计费，请核对上次结果。'
        : '先检查身份、预算和发送范围。打开核对页不会批准或启动。',
      'reviewTask',
      '核对 ' + pending.id + ' 分工',
      pending,
    );
  const row = unblocked[0] ?? rows.find((r) => r.state !== 'accepted');
  if (row.budgetPauses?.length)
    return locate(row, '已到预算暂停线', '先检查预算与已有用量，工作台不会调整上限。');
  if (row.state === 'approved') return locate(row, '暂时无法启动', '请检查剩余并发、依赖和当前许可。', 3);
  return locate(row, '先处理待解决事项', '检查前序验收、材料、身份或当前授权状态。');
}
export function workbench(plan, params, { h, btn, statuses }) {
  const f = focusTask(plan, params),
    r = f.row;
  const done = plan.rows.filter((x) => x.state === 'accepted').length,
    total = plan.rows.length;
  const end = done === total && total > 0 && !params.readOnly;
  const roles = r?.contract.persona?.card?.name;
  const tokens = r?.contract.budget?.tokenLine;
  const launch = f.action === 'start';
  const id = launch ? r.permit.id : (r?.id ?? '');
  const action = ['memoryCandidates', 'repairSet'].includes(f.action) ? f.action : 'wb-' + f.action;
  return `<section class="wb-desk" aria-label="任务工作台">
 <div class="wb-title"><div><small>${h(plan.host.host.toUpperCase())}　/　方案 v${h(plan.revision)}　·　最多并发 ${h(plan.parallel)} 项${plan.main ? '　·　主会话 ' + h(plan.main) : ''}</small><h1>${h(plan.goal)}</h1></div><div class="wb-progress"><span>已验收 <b>${done} / ${total}</b></span><progress value="${done}" max="${Math.max(1, total)}" aria-label="验收进度"></progress></div></div>
 ${pathbar(f.phase)}
 <div class="wb-focus" tabindex="-1"><div><small>${r ? h([r.id, roles, statuses[r.state]].filter(Boolean).join('　·　')) : '当前任务'}${tokens ? '　·　Token 暂停线 ' + h(tokens.toLocaleString('zh-CN')) : ''}</small>
 <h2>${h(f.title)}</h2><p>${h(f.description)}</p></div><div class="wb-actions">
 ${r && f.action !== 'locateTask' ? btn('wb-locateTask', '查看步骤', 'ghost', r.id) : ''}
 ${end && !plan.repairOrigin ? (params.decision ? btn('memoryCandidates', '再看建议') : btn('wb-skip', '跳过此次整理', 'ghost')) : ''}
 ${btn(action, f.label, 'main', id)}</div></div>
 ${total > 1 ? `<div class="wb-queue" aria-label="定位步骤">${plan.rows.map((x) => btn('wb-locateTask', x.id + ' · ' + (x.contract.persona?.card?.name ?? '步骤') + ' · ' + (statuses[x.state] ?? x.state), x.id === r?.id ? 'wb-current' : '', x.id)).join('')}</div>` : ''}
 </section>`;
}
