const paths = {
  parallel: 'M3 12h4m10 0h4M7 12V5h10v14H7v-7M12 3v4m0 10v4',
  product: 'M12 2l9 5-9 5-9-5z M3 12l9 5 9-5M3 17l9 5 9-5',
  copy: 'M4 20l5-1L21 7a2.83 2.83 0 0 0-4-4L5 15zM14 6l4 4M14 20h7',
  review: 'M16 16l5 5 M18 10a8 8 0 1 0-16 0 8 8 0 0 0 16 0M7 10l2 2 4-4',
  docs: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  group: 'M8 11a4 4 0 1 0 0-8 4 4 0 1 0 0 8M1 21v-2a7 6 0 0 1 14 0v2M16 4a4 4 0 0 1 0 7M18 14q5 1 4 7',
  add: 'M5 12h14M12 5v14',
  back: 'M13 5l-7 7 7 7M7 12h14',
  next: 'M9 6l6 6-6 6',
  search: 'M16 16l5 5 M18 10a8 8 0 1 0-16 0 8 8 0 0 0 16 0',
  up: 'M6 15l6-6 6 6',
  down: 'M6 9l6 6 6-6',
  remove: 'M4 7h16M9 4h6M7 7l1 14h8l1-14M10 10v7M14 10v7',
};
const icon = (k) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[k]}"/></svg>`;
const blank = () => ({ actor: 'writer', name: '', instruction: '', acceptance: '', carry: true });
export async function openTeams({ api, modal, sheet, h, catalog, id, preferredHost, done, cloneStamp }) {
  const { teams, members, defaults } = await api('teamList');
  const host = catalog.host ?? preferredHost ?? 'codex';
  const templates = catalog.assignments.filter((t) => t.id !== 'release');
  const actors = [...members, ...templates];
  const choices = [
    ['all', '全部'],
    ['preset', '预设团队'],
    ['mine', '我的团队'],
    ['archived', '已归档'],
  ];
  const cmd = (key, label, ref = '', style = '', disabled = false) =>
    `<button type="button" class="${style}" data-team="${key}" data-ref="${h(String(ref))}" ${disabled ? 'disabled' : ''}>${label}</button>`;
  let filter = 'all',
    query = '',
    edit,
    dirty = false,
    busy = false,
    source,
    original,
    focusIndex = 0;
  modal(
    '团队工作流',
    '<div class="tl"></div>',
    '<span class="tl-status" role="status"></span><div class="tl-actions"></div>',
  );
  sheet.classList.add('teams-dialog');
  const root = sheet.querySelector('.tl'),
    $ = (s) => root.querySelector(s),
    footer = sheet.querySelector('.tl-actions');
  const status = (msg, error = false) => {
    const el = sheet.querySelector('.tl-status');
    if (el) {
      el.textContent = msg;
      el.classList.toggle('bad', error);
    }
  };
  const top = () => (sheet.querySelector('.content').scrollTop = 0);
  const pick = (ref) => teams.find((t) => t.id === ref);
  const missing = (t) =>
    t.flow.some((s) => s.unavailable || (!s.bound[host] && Object.values(s.bound).some(Boolean)));
  const label = (t) => (t.archived ? 'archived' : t.preset ? 'preset' : 'mine');
  function tiles() {
    const matches = [...teams]
      .sort((a, b) => Number(b.id === 'team/parallel') - Number(a.id === 'team/parallel'))
      .filter(
        (t) =>
          (filter === 'all' ? !t.archived : filter === label(t)) &&
          [t.name, t.summary, ...t.keywords, ...t.flow.map((s) => s.name), ...t.steps.map((s) => s.name)]
            .join(' ')
            .toLowerCase()
            .includes(query.trim().toLowerCase()),
      );
    $('.tl-grid').innerHTML =
      matches
        .map((t) => {
          const kind = t.preset ? t.id.slice(5) : 'group';
          const disabled = missing(t);
          return `<article data-template-id="${h(t.id)}" class="tl-card tl-${kind}">
      <div class="tl-title"><i>${icon(kind)}</i><div><h3>${h(t.name)}</h3><small>${t.preset ? '内置预设' : (t.archived ? '已归档' : '我的团队') + ' · v' + t.revision} · ${t.steps.length} 步</small></div></div>
      <p>${h(t.summary)}</p>
      <div class="tl-seq">${t.flow.map((s, i) => (i ? (t.steps[i].parallel ? '<em>并行</em>' : icon('next')) : '') + '<span>' + h(s.name) + '</span>').join('')}</div>
      ${!t.archived && disabled ? '<small class="bad">成员已变更或缺少当前宿主的能力，请先核对。</small>' : ''}
      <div class="tl-card-actions">${
        t.archived
          ? cmd('restore', '恢复团队', t.id)
          : cmd(
              'export',
              '导出',
              t.id,
              'ghost',
              t.flow.some((x) => x.unavailable),
            ) +
            (!t.preset
              ? cmd('archive', '归档', t.id, 'ghost') + cmd('clone', '复制', t.id, 'ghost')
              : '') +
            cmd('edit', t.preset ? '自定义' : '编辑', t.id, 'ghost') +
            cmd('use', '使用团队', t.id, 'main', disabled)
      }</div></article>`;
        })
        .join('') ||
      `<div class="tl-empty">${icon('group')}<b>${query ? '没有匹配的团队' : filter === 'archived' ? '暂无归档团队' : '还没有保存团队'}</b>${query ? cmd('clear', '清空搜索') : filter !== 'archived' ? cmd('new', '新建团队') : '可在团队卡片中归档。'}</div>`;
  }
  function gallery() {
    edit = null;
    source = null;
    dirty = false;
    root.innerHTML = `<div class="tl-heading"><div><h3>选择一支团队</h3><p>套用预设，或把常用的协作步骤保存到当前项目。</p></div>${cmd('new', icon('add') + '新建团队', '', 'main')}</div>
    <div class="tl-toolbar"><div class="tl-tabs">${choices.map(([key, name]) => cmd('filter', name, key)).join('')}</div><label class="tl-search">${icon('search')}<input type="search" id="team-search" aria-label="搜索团队" placeholder="搜索名称、成员或步骤" value="${h(query)}"></label></div>
    <div class="tl-grid"></div>`;
    for (const b of root.querySelectorAll('[data-team=filter]'))
      b.setAttribute('aria-pressed', String(b.dataset.ref === filter));
    footer.innerHTML =
      cmd('import', '导入模板') +
      '<input hidden type="file" accept=".json,application/json" id="team-file">';
    status('使用团队会返回分工面板，保留你输入的任务和文件范围。');
    tiles();
    top();
  }
  function begin(t, clone = false, fromStudio = false, imported = false) {
    original = imported ? null : t;
    source = !imported && t && !clone && !t.preset && !fromStudio ? t : null;
    focusIndex = 0;
    dirty = false;
    edit = t
      ? {
          name: imported
            ? t.name
            : t.name + (clone ? ' 副本' : source ? '' : fromStudio ? '团队' : ' · 自定义'),
          summary: t.summary.slice(0, 180),
          keywords: source || imported ? [...t.keywords] : [],
          steps: t.steps.map((s, i) => ({
            ...s,
            actor: fromStudio && (!s.actor || s.actor === 'self') ? t.id : s.actor,
          })),
        }
      : { name: '', summary: '', keywords: [], steps: [{ ...blank(), carry: false }] };
    root.innerHTML = `<div class="tl-heading"><div>${cmd('back', icon('back') + '团队库', '', 'ghost')}<b>${source ? '编辑团队 · v' + source.revision : t ? '另存为团队' : '新建团队'}</b></div>${cmd('add', icon('add') + '添加步骤')}</div>
     <div class="tl-fields">
     <label>团队名称<input id="team-name" maxlength="48" value="${h(edit.name)}" placeholder="例如，产品发布文案组"></label>
     <label>自动匹配词<input id="team-keys" maxlength="395" value="${h(edit.keywords.join('，'))}" placeholder="可选，用逗号分隔"></label>
     <label>团队用途<input id="team-description" maxlength="180" value="${h(edit.summary)}" placeholder="用一句话说明什么时候使用这支团队"></label>
     </div>
     <div class="tl-work"><div><nav class="tl-track" aria-label="团队工作步骤"></nav><small class="tl-tip">每一步只使用成员本身的配置。保存时核对当前宿主的默认能力。原任务、文件路径和已批准的权限不会存进模板。</small></div><section class="tl-step"></section></div>`;
    footer.innerHTML = cmd('save', '仅保存') + cmd('apply', '保存并使用', '', 'main');
    status(source ? '保存会生成新版本，旧草稿不变。' : '仅保存在当前项目。');
    showStep();
    top();
    if (imported) {
      dirty = true;
      status('导入预览 · 保存前请核对所有指令、验收和匹配词，重新选择项目成员。');
      $('.tl-fields').insertAdjacentHTML(
        'afterend',
        '<details class="tl-import" open><summary>核对导入内容 · 尚未保存</summary>' +
          t.steps
            .map(
              (s, i) =>
                '<p><b>' +
                h(i + 1 + ' · ' + (s.member || member(s)?.name) + ' · ' + s.name) +
                '</b><br>' +
                h(s.instruction) +
                '<br>验收　' +
                h(s.acceptance || '沿用本地身份标准') +
                '</p>',
            )
            .join('') +
          '</details>',
      );
    }
    if (!t) $('#team-name').focus();
  }
  const member = (s) => actors.find((a) => a.id === s.actor);
  function track() {
    $('.tl-track').innerHTML = edit.steps
      .map((s, i) =>
        cmd(
          'step',
          `<span class="ws-order">${String(i + 1).padStart(2, '0')}</span><span><b>${h(s.name || '未命名步骤')}</b><small>${s.parallel ? '并行 · ' : ''}${h(member(s)?.name ?? s.member ?? '需更新成员')}</small></span>`,
          i,
        ),
      )
      .join('');
    for (const node of root.querySelectorAll('[data-team=step]'))
      node.setAttribute('aria-current', Number(node.dataset.ref) === focusIndex ? 'step' : 'false');
  }
  function showStep() {
    delete edit.steps[0].parallel;
    track();
    const i = focusIndex,
      s = edit.steps[i],
      a = member(s);
    const option = (x) =>
      `<option value="${h(x.id)}" ${x.id === s.actor ? 'selected' : ''}>${h(x.name)}${x.revision ? ' · v' + x.revision : ''}</option>`;
    const tool = (action, txt, disabled) =>
      `<button type="button" data-team="${action}" aria-label="${txt}" title="${txt}" ${disabled ? 'disabled' : ''}>${icon(action)}</button>`;
    $('.tl-step').innerHTML =
      `<div class="tl-step-head"><b>第 ${i + 1} 步 · ${i === edit.steps.length - 1 ? '最终交付' : '阶段交付'}</b><div>${tool('up', '上移', !i)}${tool('down', '下移', i === edit.steps.length - 1)}${tool('remove', '删除步骤', edit.steps.length === 1)}</div></div>
     <div class="tl-pair"><label>步骤名称<input data-field="name" id="team-step" maxlength="50" placeholder="例如，审阅初稿" value="${h(s.name)}"></label>
     <label>执行身份<select data-field="actor" id="team-actor">${!a ? '<option value="" selected disabled>请重新选择</option>' : ''}${members.length ? '<optgroup label="项目身份">' + members.map(option).join('') + '</optgroup>' : ''}<optgroup label="内置模板">${templates.map(option).join('')}</optgroup></select></label></div>
     <div class="tl-profile" aria-live="polite"></div>
     <label>本步任务<textarea data-field="instruction" rows="3" maxlength="800" id="team-instruction" placeholder="说明本步要完成什么、需要交给下一步什么">${h(s.instruction)}</textarea></label>
     <label>补充验收要求<input data-field="acceptance" id="team-acceptance" maxlength="400" value="${h(s.acceptance)}" placeholder="可选，保留成员原有标准"></label>
     ${
       i
         ? `<label class="tl-check"><input type="checkbox" data-field="parallel" id="team-parallel" ${s.parallel ? 'checked' : ''}>与前一项并行 · 同组独立执行</label>
     ${edit.steps.slice(1, i + 1).some((x) => !x.parallel) ? `<label class="tl-check"><input type="checkbox" data-field="carry" id="team-carry" ${s.carry ? 'checked' : ''}>接收上一组全部已验收的正文</label>` : '<small>首组直接开始。只有第一项接收所选原文。</small>'}`
         : '<small>仅第一步接收指定的原文。每一步均需验收。</small>'
     }`;
    $('[data-team=add]').disabled = edit.steps.length >= 6;
    profile();
  }
  function profile() {
    const s = edit.steps[focusIndex],
      a = member(s),
      target = $('.tl-profile');
    if (!a) {
      if (s.member) {
        target.innerHTML =
          '<span class="bad">' + h('原成员「' + s.member + '」需指定本地身份。') + '</span>';
        return;
      }
      const stale = source?.flow.find((f, i) => source.steps[i].actor === s.actor && f.unavailable);
      target.innerHTML =
        '<span class="bad">' +
        h(
          stale?.previous
            ? stale.name +
                ' v' +
                stale.previous +
                (stale.removed
                  ? ' 已归档'
                  : ' 已更新为 ' +
                    stale.updated +
                    ' v' +
                    stale.next +
                    '。变更项：' +
                    (stale.changed.join('、') || '版本')) +
                '，请重新选择。'
            : '此成员已变更或归档，请重新选择。',
        ) +
        '</span>';
      return;
    }
    const changed = original?.flow
      .find((f, i) => original.steps[i].actor === s.actor)
      ?.defaultChanges?.includes(host);
    const count = a.bound?.[host] ?? defaults[host]?.[a.id]?.length ?? 0;
    const route = a.routes[host];
    target.innerHTML = `<b>${h(host === 'codex' ? 'Codex' : 'DSH')} · ${h(route.model)} · ${h(route.effort)}</b>${changed ? '<span class="bad">默认能力已更新。保存新版前请核对以下配置。</span>' : ''}<span>插件与 Skill ${count} 项 · ${h(a.delivery)}</span><span>验收　${h(a.acceptance)}</span>${!count && a.bound && Object.values(a.bound).some(Boolean) ? '<span class="bad">该身份仅在另一宿主绑定能力，请先在身份工作室配置。</span>' : ''}`;
  }
  function collect() {
    edit.name = $('#team-name').value.trim();
    edit.summary = $('#team-description').value.trim();
    edit.keywords = $('#team-keys')
      .value.split(/[,，、\n]/)
      .map((x) => x.trim())
      .filter(Boolean);
    if (!edit.name || !edit.summary) {
      $(edit.name ? '#team-description' : '#team-name').focus();
      throw Error('请填写团队名称和用途。');
    }
    const i = edit.steps.findIndex((s) => !member(s) || !s.name.trim() || !s.instruction.trim());
    if (i >= 0) {
      focusIndex = i;
      showStep();
      $('.tl-step').scrollIntoView({ block: 'nearest' });
      throw Error('请核对第 ' + (i + 1) + ' 步的名称、成员和任务。');
    }
    return {
      ...edit,
      steps: edit.steps.map(({ member: originalName, ...s }, i) => ({
        ...s,
        carry: i > 0 && s.carry,
        ...(member(s).custom
          ? {}
          : { expected: Object.values(defaults).flatMap((d) => d[s.actor] ?? []) }),
      })),
    };
  }
  const discard = () => !dirty || confirm('改动尚未保存，确定放弃吗？');
  const abort = new AbortController(),
    options = { signal: abort.signal };
  const guard = (e) => {
    if (e.type === 'click' && !e.target.closest('[data-do=close]')) return;
    if (busy || !discard()) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  };
  sheet.addEventListener('cancel', guard, options);
  sheet.addEventListener('click', guard, { ...options, capture: true });
  sheet.addEventListener(
    'close',
    () => {
      if (!root.isConnected || !sheet.open) abort.abort();
    },
    options,
  );
  sheet.addEventListener(
    'input',
    (e) => {
      const el = e.target;
      if (el.id === 'team-search') {
        query = el.value;
        tiles();
        return;
      }
      if (!edit) return;
      dirty = true;
      const k = el.dataset.field;
      if (k) {
        edit.steps[focusIndex][k] = el.type === 'checkbox' ? el.checked : el.value;
        if (k === 'parallel') {
          showStep();
          $('#team-parallel').focus();
          return;
        }
        if (['actor', 'name'].includes(k)) track();
        if (k === 'actor') profile();
      }
    },
    options,
  );
  sheet.addEventListener(
    'change',
    async (e) => {
      if (e.target.id !== 'team-file' || busy) return;
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        if (file.size > 128 * 1024) throw Error('请选择 128 KB 以内的模板。');
        busy = true;
        root.inert = true;
        const team = await api('importTeam', { text: await file.text() });
        if (teams.some((t) => t.name === team.name)) team.name = team.name.slice(0, 44) + ' · 导入';
        begin(team, false, false, true);
      } catch (err) {
        status(err.message, true);
      } finally {
        root.inert = false;
        busy = false;
      }
    },
    options,
  );
  async function finish(ref) {
    abort.abort();
    await done(ref);
  }
  sheet.addEventListener(
    'click',
    async (e) => {
      const b = e.target.closest('[data-team]');
      if (!b || busy || b.disabled) return;
      const action = b.dataset.team,
        ref = b.dataset.ref,
        t = pick(ref);
      try {
        switch (action) {
          case 'import':
            return sheet.querySelector('#team-file').click();
          case 'export': {
            if (
              !confirm(
                '导出包含名称、匹配词、项目成员名称、步骤指令和验收要求。请先检查其中是否含有隐私内容。不会附带权限、插件配置或运行记录。',
              )
            )
              return;
            const text = await api('exportTeam', { ref });
            const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
            const link = document.createElement('a');
            link.href = url;
            link.download = 'rolecast-' + t.name.replace(/[^\p{L}\p{N}_-]+/gu, '-') + '.json';
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 20000);
            status('已生成团队模板。其他项目导入后需要重新指定项目成员。');
            return;
          }
          case 'filter':
            filter = ref;
            return gallery();
          case 'clear':
            query = '';
            return gallery();
          case 'back':
            if (discard()) gallery();
            return;
          case 'new':
            return begin(null);
          case 'edit':
          case 'clone':
            return begin(t, action === 'clone');
          case 'step':
            focusIndex = Number(ref);
            showStep();
            return;
          case 'add':
            if (edit.steps.length >= 6) return;
            edit.steps.push(blank());
            focusIndex = edit.steps.length - 1;
            break;
          case 'remove':
            if (edit.steps.length < 2) return;
            edit.steps.splice(focusIndex, 1);
            focusIndex = Math.min(focusIndex, edit.steps.length - 1);
            break;
          case 'up':
          case 'down': {
            const to = focusIndex + (action === 'up' ? -1 : 1);
            if (!edit.steps[to]) return;
            [edit.steps[focusIndex], edit.steps[to]] = [edit.steps[to], edit.steps[focusIndex]];
            focusIndex = to;
            break;
          }
          case 'use':
            return await finish(ref);
          case 'archive':
          case 'restore':
          case 'apply':
          case 'save': {
            const archiving = action === 'archive' || action === 'restore';
            if (
              archiving &&
              !confirm(t.archived ? '恢复这个团队？' : '归档后将从可用团队中移除。已经创建的分工不变。')
            )
              return;
            const spec = archiving
              ? { ref, archived: !t.archived }
              : { ref: source?.id ?? null, team: collect() };
            if (!archiving && original) {
              const changes = new Set();
              original.flow.forEach((f, i) => {
                if (!edit.steps.some((s) => s.actor === original.steps[i].actor)) return;
                for (const h of f.defaultChanges ?? []) {
                  const after = defaults[h][original.steps[i].actor]?.length ?? 0;
                  changes.add(f.name + ' · ' + h + '（' + f.bound[h] + ' → ' + after + ' 项）');
                }
              });
              if (
                changes.size &&
                !confirm(
                  '以下身份的默认插件或 Skill 已变更。保存将采用当前配置，已有草稿不变。\n' +
                    [...changes].join('\n') +
                    '\n确认采用并保存？',
                )
              )
                return;
            }
            busy = true;
            root.inert = true;
            status('正在核对成员、版本和能力…');
            const saved = await api(archiving ? 'archiveTeam' : 'saveTeam', { spec });
            dirty = false;
            if (action === 'apply') return await finish(saved);
            const data = await api('teamList');
            teams.splice(0, teams.length, ...data.teams);
            catalog.teams.splice(0, catalog.teams.length, ...teams.filter((t) => !t.archived));
            filter = action === 'archive' ? 'archived' : 'mine';
            query = '';
            gallery();
            status(archiving ? '团队状态已更新。' : '已保存。可在「我的团队」中重复使用。');
            return;
          }
        }
        dirty = true;
        showStep();
        $('.tl-track [aria-current=step]').scrollIntoView({ block: 'nearest', inline: 'nearest' });
        if (action === 'add') $('#team-step').focus();
      } catch (err) {
        status(err.message, true);
      } finally {
        busy = false;
        root.inert = false;
      }
    },
    options,
  );
  const existing = pick(id),
    identity = members.find((x) => x.id === id);
  if (cloneStamp && (!existing || existing.archived || existing.stamp !== cloneStamp))
    throw Error('团队版本已变化，请刷新后重新核对');
  if (existing && !existing.archived) begin(existing, !!cloneStamp);
  else if (identity && identity.flow.every((s) => !s.prepare && !s.unavailable))
    begin(identity, false, true);
  else gallery();
}
