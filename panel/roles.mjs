import { bindTasks, quickTasks } from './workbench.mjs';
import { capabilityPicker } from './capabilities.mjs';
import { matchRole, matchCustom, recommendTeams, historyPicks } from './match.js';

const icons = {
  writer: 'M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15z M14 5l4 4 M13 20h7',
  editor: 'M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h5',
  outreach: 'M3 10l5-1 11-5v15L8 14l-5-1z M6 14l2 6h3l-2-5 M8 9v5',
  reviewer: 'M18 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0 M16 15l5 6 M8 10l2 2 4-4',
  engineer: 'M7 6l-5 6 5 6 M17 6l5 6-5 6 M14 4l-4 16',
  release: 'M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5 M12 12v10 M8 5l9 4',
};
const icon = (id) =>
  '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.7"><path d="' +
  icons[id] +
  '"/></svg>';
export function rolePicker({ catalog, plan, h, btn, api, selection, text = '', preferredHost }) {
  const host = catalog.host ?? preferredHost ?? plan?.host.host ?? 'codex';
  const custom = catalog.custom ?? [];
  const teams = catalog.teams ?? [];
  const roles = [...custom, ...catalog.assignments];
  const caps = capabilityPicker({ api, h, catalog });
  const html = `<div class="role-picker">
    <div class="row spread"><label for="role-title">任务描述</label>
    <label class="row">宿主<select id="host">${['codex', 'dsh']
      .filter((x) => !catalog.live || x === host)
      .map(
        (x) =>
          '<option value="' +
          x +
          '" ' +
          (x === host ? 'selected' : '') +
          '>' +
          (x === 'codex' ? 'Codex' : 'DSH') +
          '</option>',
      )
      .join('')}</select></label></div>
    <textarea id="role-title" maxlength="300" rows="2" placeholder="例如，给写作工具写一段面向新作者的首页文案，80 字以内。"></textarea>
    ${catalog.exercise ? '' : quickTasks()}
    ${catalog.exercise ? '' : `<div class="np-entry"><span><b>本地免费规划</b> <span class="wb-auto-hint">预览步骤、接收人和预算</span></span><div class="pm-entry-actions">${btn('projectMemory', '项目记忆')}${btn('planner', '预览分工 →', 'main')}</div></div>`}
    <div class="row spread"><span id="match" role="status">描述任务后会推荐身份，也可以直接选择</span><button type="button" class="ghost" id="auto-role" hidden>恢复自动推荐</button></div>
    <div class="rc-recommend" hidden></div><div class="lc-hints" hidden></div><div class="row spread studio-entry"><b>${custom.length ? '项目身份与模板' : '身份模板'}</b><div class="row">${btn('studio', '身份工作室', 'studio-link')}${btn('teams', '团队工作流', 'team-link')}${catalog.exercise ? '' : btn('outcomes', '团队效果', 'ghost') + (plan ? '' : btn('learning', '学习中心', 'lc-entry'))}</div></div>
    <div class="roles" role="group" aria-label="选择身份">${roles.map((r) => `<button type="button" data-role="${h(r.id)}" class="${r.custom ? 'project-role' : ''}" aria-pressed="false"><span class="role-icon">${icon(r.template ?? r.id)}</span><span><strong>${h(r.name)}</strong><small>${r.custom ? h(r.steps.length + ' 步 · v' + r.revision + ' · ' + r.summary.slice(0, 22)) : h(r.summary)}</small></span></button>`).join('')}</div>
    <section id="role-detail" aria-live="polite"></section>
    <section class="capabilities" hidden></section>
    <details class="role-files"><summary>文件与原文 · 留空只交文字</summary>
      <p class="sub">每行一个项目相对路径。原文会在批准并启动后发送给模型。文件草稿仅暂存，不能直接改项目。</p>
      <div class="fields">
        <label class="full">允许读取的原文<textarea id="role-read" rows="1" placeholder="例如 docs/guide.md"></textarea></label>
        <label>必须交付的文件<textarea id="role-required" rows="1" placeholder="例如 README.md"></textarea></label>
        <label>允许提交的可选文件<textarea id="role-optional" rows="1" placeholder="例如 CHANGELOG.md"></textarea></label>
      </div>
      ${catalog.live ? '' : '<small>模拟模式只核对流程，不生成实际文件。必交文件会显示缺件。</small>'}
    </details>
    <div class="row spread role-submit"><small>${catalog.live ? '创建后仍需确认，启动受管模型可能消耗额度。' : '仅本机模拟，创建草稿不会调用模型。'}</small><div class="row">${plan ? btn('appendRole', '加到当前方案', '', '', true) : ''}${btn('assignRole', plan ? '另建方案' : '创建分工草稿', 'main', '', true)}</div></div>
  </div>`;
  let chosen = selection ?? null,
    active,
    root;
  const get = (s) => root.querySelector(s);
  const learned = new Map();
  function hints() {
    const node = get('.lc-hints'),
      host = get('#host').value,
      title = get('#role-title').value.trim();
    node.hidden = true;
    node.replaceChildren();
    if (catalog.exercise || chosen || !title || matchCustom(title, [...custom, ...teams]) !== undefined)
      return;
    if (!learned.has(host)) {
      learned.set(host, []);
      api('learningHints', { host })
        .then((v) => {
          learned.set(host, v);
          if (root.isConnected && get('#host').value === host) hints();
        })
        .catch(() => learned.delete(host));
    }
    const candidates = historyPicks(title, teams, host, learned.get(host));
    if (!candidates.length) return;
    node.hidden = false;
    node.innerHTML =
      '<small>根据本项目的' +
      (catalog.live ? '真实' : '模拟') +
      '评价 · 点击才会选用团队</small>' +
      candidates
        .map((x) => {
          const team = teams.find((t) => t.id === x.ref);
          return (
            '<button type="button" data-history="' +
            h(x.ref) +
            '"><span><b>' +
            h(team.name) +
            '</b> · ' +
            team.steps.length +
            ' 步</span><span>' +
            h(x.category) +
            ' · ' +
            x.good +
            ' / ' +
            x.total +
            ' 份成稿可直接用　→</span></button>'
          );
        })
        .join('');
    node.onclick = (ev) => {
      const button = ev.target.closest('[data-history]');
      if (button) {
        chosen = button.dataset.history;
        paint();
        get('#role-title').focus();
      }
    };
  }
  function paint() {
    hints();
    const host = get('#host').value;
    const title = get('#role-title').value.trim();
    const match = matchCustom(title, [...custom, ...teams]);
    const options = recommendTeams(title, teams, host);
    const suggested = options[0]?.score >= (options[1]?.score ?? 0) + 8 ? options[0].id : undefined;
    const id = chosen || (match === undefined ? (suggested ?? matchRole(title)) : match);
    const shelf = get('.rc-recommend');
    shelf.hidden = !options.length;
    shelf.innerHTML = options
      .map((o) => {
        const t = teams.find((t) => t.id === o.id);
        return (
          '<button type="button" data-suggest="' +
          h(t.id) +
          '" aria-pressed="' +
          (id === t.id) +
          '"><b>' +
          h(t.name) +
          ' · ' +
          t.steps.length +
          ' 步</b><small>' +
          h(o.reason) +
          '</small></button>'
        );
      })
      .join('');
    shelf.onclick = (ev) => {
      const button = ev.target.closest('[data-suggest]');
      if (button) {
        chosen = button.dataset.suggest;
        paint();
        get('#role-title').focus();
      }
    };
    const hint = get('.wb-auto-hint');
    if (hint)
      hint.textContent = chosen
        ? '按目标重新推荐。沿用下方已选身份请直接创建草稿。'
        : '预览步骤、接收人和预算';
    active = roles.find((r) => r.id === id) ?? teams.find((t) => t.id === id);
    get('#auto-role').hidden = !chosen;
    get('#match').textContent = active
      ? (chosen ? '已指定 · ' : '直接分工推荐 · ') + active.name
      : title
        ? match === null
          ? '有多个匹配项，可用智能规划拆分，或手动指定身份'
          : '请为这项工作选一个身份或团队'
        : '描述任务后会推荐身份，也可以直接选择';
    for (const node of root.querySelectorAll('[data-role]'))
      node.setAttribute('aria-pressed', String(node.dataset.role === id));
    for (const node of root.querySelectorAll('.role-submit button'))
      node.disabled = !active || !title || (node.dataset.do === 'appendRole' && host !== plan?.host.host);
    const detail = get('#role-detail');
    detail.hidden = !active;
    caps.paint(get('.capabilities'), host, active?.custom ? null : active);
    if (!active) return;
    if (active.custom) {
      const flow = active.flow;
      const unavailable = flow.some((s) => s.unavailable);
      const foreignOnly = flow.some(
        (s) => !s.unavailable && !s.bound[host] && Object.values(s.bound).some(Boolean),
      );
      if (unavailable || foreignOnly)
        for (const button of root.querySelectorAll('.role-submit button')) button.disabled = true;
      detail.innerHTML = `<div class="row spread"><b>${h(active.name)} · ${flow.length} 步</b>${active.team ? btn('teams', active.preset ? '自定义团队' : '编辑团队', 'ghost', active.id) : '<div class="row">' + btn('studio', '编辑身份', 'ghost', active.id) + (active.flow.every((s) => !s.prepare && !s.unavailable) ? btn('teams', '另存为团队', 'ghost', active.id) : '') + '</div>'}</div>
       <div class="rc-flow">${flow.map((s, i) => `<div><strong>${h(i + 1 + ' · ' + active.steps[i].name)}</strong><b>${h(s.name)}</b>${s.unavailable ? '<small class="bad">身份已归档或变更</small>' : `<small>${h(s.routes[host].model)} · ${h(s.routes[host].effort)} · ${s.bound[host]} 项能力</small><small>${active.steps[i].parallel ? '同组并行 · ' : ''}${active.steps.slice(1, i + 1).some((x) => !x.parallel) ? (active.steps[i].carry ? '接收上一组正文' : '只等待验收') : '开始'} · ${h(s.delivery)}</small>`}</div>`).join('')}</div>
       ${unavailable ? '<p class="bad">请编辑流程并重新选择标记的身份，已建草稿不受影响。</p>' : ''}
       ${foreignOnly ? '<p class="bad">有步骤只在另一宿主绑定了能力，请先为当前宿主配置相应身份。</p>' : ''}
       <p>${h(flow.at(-1).acceptance ?? '')}</p>
       ${flow.length > 1 ? '<small>每步独立验收。只有第一步读取所选原文，文件草稿须交给单独的最后一步。</small>' : ''}`;
      return;
    }
    const route = active.routes?.[host];
    detail.innerHTML = `<div class="row spread"><b>${h(active.name)} · ${h(active.delivery)}</b><span class="role-route">${route ? h(route.model) + ' · ' + h(route.effort) + ' · 已锁定' : '本地清单 · 无模型请求'}</span></div>
    <p>${h(active.acceptance)}</p>
    ${active.missing ? '<p class="bad">此宿主缺少指定组合，草稿将暂停，系统不会自动换用其他模型。</p>' : ''}
    ${route ? '' : '<div class="role-tools">核对 package.json 与已指定文件，不执行发布。</div>'}`;
  }
  return {
    html,
    mount(container) {
      root = container.querySelector('.role-picker');
      get('#role-title').value = text;
      bindTasks(root);
      get('#role-title').addEventListener('input', paint);
      get('#host').addEventListener('change', paint);
      get('#auto-role').onclick = () => {
        chosen = null;
        paint();
        get('#role-title').focus();
      };
      for (const node of root.querySelectorAll('[data-role]'))
        node.onclick = () => {
          chosen = node.dataset.role;
          paint();
        };
      paint();
    },
    async create(append) {
      const role = active.id;
      const host = get('#host').value;
      const paths = (id) =>
        get(id)
          .value.split(/\r?\n/)
          .map((x) => x.trim())
          .filter(Boolean);
      const reads = paths('#role-read'),
        requiredFiles = paths('#role-required'),
        optional = paths('#role-optional');
      const writes = [...requiredFiles, ...optional];
      if (writes.length && active.steps?.at(-1)?.parallel)
        throw Error('最后一组有多位成员，请增加一个汇总步骤后再指定交付文件。');
      if (new Set(writes.map((x) => x.toLowerCase())).size !== writes.length)
        throw Error('同一路径只能列一次，请选择必交或可选。');
      if (
        writes.length &&
        ['reviewer', 'release'].includes(active.flow?.at(-1)?.template ?? active.template ?? role)
      )
        throw Error('审阅与核包不提供文件写入权限，请清空交付路径或选择其他身份。');
      const bindings = caps.pins();
      const draft = await api('assignment', {
        spec: {
          title: get('#role-title').value.trim(),
          role,
          ...(active.team ? { stamp: active.stamp } : {}),
          ...(bindings.length ? { bindings } : {}),
        },
      });
      if (reads.length) draft.tasks[0].reads = reads;
      if (writes.length) Object.assign(draft.tasks.at(-1), { writes, requiredFiles });
      if (!append) return { host, draft, ...(active.team ? { teamRef: active.id } : {}) };
      if (host !== plan.host.host) throw Error('追加工作须使用当前方案的宿主。');
      const source = structuredClone(plan.source);
      const tasks = source.draft.tasks;
      const cards = (source.draft.roles ??= {});
      let n = tasks.length + 1;
      const map = new Map();
      for (const row of draft.tasks) {
        const prefix = active.custom ? 'studio' : role;
        while (tasks.some((t) => t.id === 'T' + n) || Object.hasOwn(cards, 'draft/' + prefix + '-' + n))
          n++;
        const key = 'draft/' + prefix + '-' + n,
          id = 'T' + n++;
        cards[key] = draft.roles[row.role.split('@')[0]];
        map.set(row.id, id);
        const task = { ...row, id, role: key + '@1' };
        for (const field of ['dependsOn', 'receiveFrom'])
          if (row[field]) task[field] = row[field].map((ref) => map.get(ref));
        tasks.push(task);
      }
      if (host === 'dsh' && draft.hostOptions?.dsh?.proPreset) {
        source.draft.hostOptions ??= {};
        source.draft.hostOptions.dsh = { ...source.draft.hostOptions.dsh, proPreset: true };
      }
      return source;
    },
  };
}
