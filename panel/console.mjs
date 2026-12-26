// Group by actual engine dependencies, including file-conflict serialization.
export function levels(rows) {
  const groups = [],
    depth = new Map();
  for (const row of rows) {
    const n = Math.max(0, ...row.contract.deps.map((d) => (depth.get(d) ?? -1) + 1));
    depth.set(row.id, n);
    (groups[n] ??= []).push(row);
  }
  return groups;
}
export const returned = (r) => r.state === 'failed' && r.run?.returnedAt !== undefined;
const member = (r) => r.contract.persona.card.name;
export function board(plan, { h, btn, statuses, active, live, readonly }) {
  const rows = plan.rows,
    groups = levels(rows),
    ready = readonly ? [] : plan.launch.ids;
  const count = (state) => rows.filter((r) => r.state === state).length;
  const done = count('accepted'),
    running = rows.filter((r) => ['running', 'sending'].includes(r.state)).length;
  const blocked = rows.filter(
    (r) => returned(r) || ['unknown', 'stopping', 'quarantined', 'failed'].includes(r.state),
  ).length;
  const state = (r) =>
    returned(r)
      ? '已驳回'
      : r.state === 'approved' && ready.includes(r.id)
        ? '可启动'
        : r.state === 'approved' && r.waiting.length
          ? '等待前序'
          : (statuses[r.state] ?? r.state);
  const tone = (r) =>
    r.state === 'accepted'
      ? 'accepted'
      : r.state === 'completed'
        ? 'verify'
        : ['failed', 'quarantined', 'unknown', 'stopping'].includes(r.state)
          ? 'warning'
          : active.includes(r.state)
            ? 'live'
            : ready.includes(r.id)
              ? 'ready'
              : 'idle';
  const short = (r) =>
    r.title.startsWith(plan.goal + ' · ') ? r.title.slice(plan.goal.length + 3) : r.title;
  function tile(r) {
    const c = r.contract,
      route = c.route;
    const waits = r.waiting.length
      ? '等待 ' + r.waiting.join('、')
      : r.scopeIssue ||
        r.dispatchPause ||
        r.budgetPauses?.[0] ||
        plan.launch.deferred.find((x) => x.id === r.id)?.reason ||
        (c.deps.length
          ? c.receiveFrom?.length
            ? '接收 ' + c.receiveFrom.join('、')
            : '仅依赖验收'
          : '独立开始');
    const opening = returned(r) && !readonly ? btn('handoffBack', '安排返工', 'rc-fix', r.id) : '';
    const inspect = r.state === 'completed' && !readonly;
    const evidence = r.state === 'accepted' && r.run;
    const seconds =
      r.run?.lastEvidenceAt >= r.run?.sentAt
        ? ((r.run.lastEvidenceAt - r.run.sentAt) / 1000).toFixed(1)
        : null;
    return `<article data-progress="${h(r.id)}" class="rc-node rc-${tone(r)}">
     <button type="button" class="rc-jump" data-do="${inspect ? 'boardAccept' : evidence ? 'boardRun' : 'locateTask'}" data-id="${h(r.id)}">
       <span><small>${h(r.id)}${r.attempts > 1 ? ' · 第 ' + r.attempts + ' 次' : ''}</small><em>${h(state(r))}</em></span>
       <b>${h(short(r))}</b>
      <span class="rc-person"><i aria-hidden="true">${h(Array.from(member(r))[0] || '·')}</i><strong>${h(member(r))}</strong><small>${route ? h(route.model + ' · ' + route.effort) : '人工处理'}</small></span>
      <span class="rc-foot"><small>${h(waits)}</small><small>${inspect ? '查看并验收 ↗' : evidence ? (seconds ? seconds + ' 秒 · ' : '') + '查回执 ↗' : c.extensions?.items.length ? c.extensions.items.length + ' 项能力' : ''}</small></span>
     </button>${opening}</article>`;
  }
  return `<section class="rc-board" aria-label="团队运行与协作">
 <div class="rc-top"><div><div class="rc-label"><i></i>团队运行</div><h2>${done === rows.length ? '全部验收完成' : blocked ? '有交付需要处理' : running ? '成员执行中' : count('claimed') ? '已领取，等待发送' : count('completed') ? '等待交付验收' : ready.length ? '准备启动' : '等待分工确认'}</h2></div>
 <div class="rc-meter"><strong aria-live="polite">${done} / ${rows.length} 已验收</strong><div>${rows.map((r) => '<i class="rc-' + tone(r) + '"></i>').join('')}</div></div></div>
 <div class="rc-lanes">${groups.map((g, i) => `<section class="rc-lane ${g.length === 2 ? 'rc-pair' : ''}"><h3>${String(i + 1).padStart(2, '0')}　${g.length > 1 ? (plan.parallel > 1 ? '并行组 · ' : '同组排队 · ') + g.length + ' 项' : g[0].contract.deps.length > 1 ? '汇总交付' : i === groups.length - 1 ? '最终交付' : i ? '接续处理' : '开始'}</h3><div class="rc-stack">${g.map(tile).join('')}</div></section>`).join('')}</div>
 <div class="rc-bottom"><small>${count('claimed') ? count('claimed') + ' 待发送　·　' : ''}${running} 执行中　·　${count('completed')} 待验收　·　${blocked} 待处理　·　并发上限 ${plan.parallel}</small>
 ${!plan.automation && !readonly && ready.length ? btn('runGroup', (live ? '启动' : '模拟') + '就绪项 ' + ready.length, 'main') : '<small>点选步骤查看交付与操作</small>'}</div>
 </section>`;
}
export function upstream(plan, row) {
  const ids = new Set([row.id]);
  for (const key of ids)
    for (const parent of plan.rows.find((r) => r.id === key).contract.deps) ids.add(parent);
  return plan.rows.filter(
    (r) => ids.has(r.id) && !r.contract.manual && (r === row || r.state === 'accepted'),
  );
}
export function reworkUI({ plan, row, h, modal, btn, api, load, tip }) {
  const options = upstream(plan, row);
  const name = (id) => {
    const r = plan.rows.find((x) => x.id === id);
    return h(id + ' · ' + member(r));
  };
  const spec = { run: row.run.id, target: row.id, note: '' };
  const base = { id: plan.id, rev: plan.revision };
  function form() {
    modal(
      '安排返工 · ' + row.id,
      `<div class="rc-repair"><p>可退回给当前成员，或指定一位已验收的上游成员。原始回执将保留。</p>
  ${row.run.failureNote ? '<blockquote>本地退回记录　' + h(row.run.failureNote) + '</blockquote>' : ''}
  <label>负责修订的成员<select id="fix-target">${options.map((x) => '<option value="' + h(x.id) + '" ' + (x.id === spec.target ? 'selected' : '') + '>' + name(x.id) + ' · ' + h(x.title) + '</option>').join('')}</select></label>
  <label>随新任务发送的修订要求<textarea id="fix-note" rows="4" maxlength="512" placeholder="说明需要改动的内容和通过条件">${h(spec.note)}</textarea></label>
  <small>仅发送你填入的修订要求。请勿粘贴密钥。原验收标准继续生效。</small></div>`,
      btn('checkFix', '预览影响范围', 'main'),
    );
  }
  form();
  return async (action, hash) => {
    if (action === 'commitFix') {
      const result = await api('rework', { ...base, spec, hash });
      await load(plan.id);
      tip(
        '已建立第 ' + result.revision + ' 版。请重新确认 ' + result.affected.join('、') + '，尚未启动。',
      );
      return;
    }
    if (action === 'editFix') return form();
    if (action === 'checkFix') {
      spec.target = document.querySelector('#fix-target').value;
      spec.note = document.querySelector('#fix-note').value.trim();
      if (!spec.note) throw Error('请填写修订要求');
      const check = await api('previewRework', { ...base, spec });
      modal(
        '核对返工范围',
        `<div class="rc-repair"><h3>${name(check.target)}</h3><blockquote>${h(check.message)}</blockquote>
    <b>需要重新确认与验收</b><p>${check.affected.map(name).join('、')}</p>
    <b>保持原状</b><p>${check.preserved.map(name).join('、') || '无独立分支'}</p>
    <small>建立新版本会使受影响项的原许可失效。原结果仍可在运行记录查看。重新批准并启动后才会消耗额度。</small></div>`,
        btn('editFix', '返回修改') + btn('commitFix', '创建返工版本', 'main', check.hash),
      );
    }
  };
}
