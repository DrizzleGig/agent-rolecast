import { analyze, ranked, sensitive, extractAccepted } from './governance.mjs';
const kinds = { background: '项目背景', role: '常用身份', preference: '交付偏好', decision: '历史决策' };
const hints = {
  background: '产品定位、目标读者、已确认的事实',
  role: '收藏项目或内置身份，使用时核对模型和能力',
  preference: '交付格式、措辞、字数等验收要求',
  decision: '记录决定、原因和适用范围',
};
const shortPath = (p) => p.split(/[\\/]/).filter(Boolean).at(-1) ?? p;
export function downstream(p, id) {
  const flow = new Set([id]);
  const recipients = [];
  p.spec.steps.forEach((s, i) => {
    if (s.receiveFrom.some((k) => flow.has(k))) {
      const key = 'T' + (i + 1);
      flow.add(key);
      recipients.push(key + ' · ' + p.info[i].actor);
    }
  });
  return recipients;
}
export function memorySummary(h, p) {
  if (!p.memorySeal) return '';
  return `<section class="pm-summary"><div><strong>本次引用的项目记忆</strong> <button type="button" data-np="memory">调整引用</button></div>${p.info.map((r) => (r.memory ? `<div class="pm-line"><b>${r.id} · ${h(r.actor)}</b>${r.memory.map((n) => `<span>${n.flags?.length ? `<strong class="pm-flow">${h(n.flags.join('、'))} · </strong>` : ''}${kinds[n.kind]} · ${h(n.title)}${n.body ? '　' + h(n.body) : ''}</span>`).join('')}${r.memory.some((n) => n.body) && downstream(p, r.id).length ? `<strong class="pm-flow">交付正文可能继续传给 ${h(downstream(p, r.id).join('、'))}。如需隔离，请将对应交接改为只等待。</strong>` : ''}</div>` : '')).join('')}
 <small>本次内容随草稿保存，批准并启动后发给所选身份。删除记忆不会更改已经保存的草稿。</small></section>`;
}
export function projectMemory({ el, h, api, host, get, active, leave, completed, onAdopt }) {
  let data,
    plan,
    index = 0,
    choices = [],
    filter = 'all',
    query = '',
    busy = false,
    notice = '',
    current,
    editor = false,
    dirty = false;
  const $ = (s) => el.querySelector(s);
  const btn = (k, label, cls = '', attrs = '') =>
    `<button type="button" class="${cls}" data-mem="${k}" ${attrs}>${label}</button>`;
  const byId = (id) => data.items.find((n) => n.id === id);
  const person = (id) => data.members.find((m) => m.id === id);
  const display = (m) => (m ? m.name + (m.custom ? ' · 项目' : '') : '身份已不可用');
  const message = (s) => {
    const n = $('.pm-msg');
    if (n) {
      n.textContent = s;
      n.hidden = !s;
    }
  };
  const chosen = () => choices[index] ?? [];
  const target = (i) => choices[i]?.find((n) => n.kind === 'role')?.actor ?? plan?.spec.steps[i]?.actor;
  const total = () => choices.reduce((n, s) => n + s.length, 0);
  const canSelect = (n) => plan && (n.kind !== 'role' || person(n.actor));
  function reset() {
    choices = plan
      ? plan.spec.steps.map((s) =>
          (s.memory ?? []).flatMap((p) => {
            const n = byId(p.id);
            if (!n || n.version !== p.version || factOf(n)?.blocked) {
              dirty = true;
              return [];
            }
            return [n];
          }),
        )
      : [];
  }
  function diff() {
    return (
      dirty ||
      choices.some(
        (a, i) =>
          JSON.stringify(a.map((n) => n.id)) !==
          JSON.stringify((plan.spec.steps[i].memory ?? []).map((n) => n.id)),
      )
    );
  }
  const facts = () => analyze(data.items);
  const factOf = (n) => facts().find((f) => f.n.id === n.id);
  const titleOf = (n) => (sensitive(n.title).length ? '含敏感信息的标题' : n.title);
  const fits = (f, key) =>
    key === 'risk'
      ? f.risks.length
      : key === 'time'
        ? f.expired || f.old || f.soon
        : key === 'conflict'
          ? f.peers.length
          : key === 'paused'
            ? f.n.paused
            : false;
  let mode = 'all',
    draft = null,
    candidates = [],
    hidden = new Set(),
    revealed = new Set();
  function rank() {
    return ranked(facts(), plan?.spec, index);
  }
  function dashboard() {
    const f = facts();
    const options = [
      ['all', '全部记忆', f.length],
      ...(plan ? [['recommended', '本步推荐', rank().length]] : []),
      ...Object.entries({
        time: '到期复核',
        conflict: '可能冲突',
        risk: '敏感提示',
        paused: '已停用',
      }).map(([k, name]) => [k, name, f.filter((x) => fits(x, k)).length]),
    ];
    return `<div class="mg-tabs">${options.map(([key, name, count]) => btn('mode', name + ' <b>' + count + '</b>', '', `data-mode="${key}" aria-pressed="${key === mode}"`)).join('')}</div>`;
  }
  function picks() {
    if (!completed) return '';
    const active = candidates.filter((c) => !hidden.has(c));
    return `<section class="mg-extract"><div class="pm-row"><b>验收后 · 记忆提取建议</b><small>仅本机预览，未自动保存</small></div>
    ${active.map((c) => `<div class="mg-candidate" data-candidate="${candidates.indexOf(c)}"><div><small>${h(c.source)} · ${kinds[c.kind]}</small><strong>${h(c.title)}</strong><p>${h(c.body ?? display(person(c.actor)))}</p></div><div>${btn('dismiss', '跳过', 'pm-link')}${btn('adopt', '编辑后保存')}</div></div>`).join('') || '<p>本次没有待处理建议。已跳过重复内容和检测到的敏感正文。</p>'}</section>`;
  }
  function safety() {
    const box = $('#mg-risk');
    const hits = sensitive(
      $('#pm-title').value +
        '\n' +
        ($('input[name=pm-kind]:checked').value === 'role' ? '' : $('#pm-body').value),
    );
    box.hidden = !hits.length;
    $('#mg-risk-hint').textContent = hits.length
      ? '可能包含' + hits.join('、') + '。建议先移除或改写，记忆库未加密。'
      : '';
  }
  function allowStore() {
    $('[data-mem=store]').disabled =
      !$('#pm-local').checked || (!$('#mg-risk').hidden && !$('#mg-sensitive').checked);
  }
  function rows() {
    const matching = rank(),
      ids = matching.map((r) => r.id);
    const visible = facts()
      .filter((f) => mode === 'all' || (mode === 'recommended' ? ids.includes(f.n.id) : fits(f, mode)))
      .sort(
        (a, b) =>
          (ids.indexOf(a.n.id) < 0 ? 99 : ids.indexOf(a.n.id)) -
          (ids.indexOf(b.n.id) < 0 ? 99 : ids.indexOf(b.n.id)),
      )
      .filter(
        ({ n }) =>
          (filter === 'all' || filter === n.kind) &&
          (!query ||
            [n.title, n.body, person(n.actor)?.name]
              .join(' ')
              .toLowerCase()
              .includes(query.toLowerCase())),
      );
    if (!visible.length && (mode !== 'all' || query))
      return (
        '<div class="pm-empty"><b>当前筛选下没有条目</b><p>可查看全部记忆或切换接收步骤。</p>' +
        btn('reset', '查看全部') +
        '</div>'
      );
    return (
      visible
        .map((f) => {
          const n = f.n;
          const on = chosen().includes(n),
            role = n.kind === 'role';
          const masked = f.risks.length && !revealed.has(n.id);
          const why = matching.find((a) => a.id === n.id)?.why;
          const flags = [...f.flags, ...(n.expires ? ['有效至 ' + n.expires] : [])];
          return `<article class="pm-item${on ? ' is-used' : ''}" data-note="${h(n.id)}">
          <div class="pm-row"><span class="pm-badge pm-${n.kind}">${kinds[n.kind]}</span><small>${h(new Date(n.updated).toLocaleDateString('zh-CN'))} · v${n.version}</small></div>
          <h4>${h(masked ? titleOf(n) : n.title)}</h4>
          ${why ? `<div class="mg-why">本步推荐 · ${h(why)}</div>` : ''}
          ${flags.length ? `<div class="mg-flags">${h(flags.join(' · '))}</div>` : ''}
          <p>${masked ? '内容已遮挡' : h(role ? display(person(n.actor)) : n.body)}</p>
          ${f.risks.length ? btn('reveal', masked ? '查看原文' : '遮挡原文', 'pm-link') : ''}
          ${
            f.peers.length
              ? `<details class="mg-peers"><summary>对照 ${f.peers.length} 条可能冲突的记忆</summary>${f.peers
                  .map((peer) => {
                    const other = byId(peer.id);
                    return `<div><small>${h(peer.reason)}</small><b>${h(other.title)}</b><p>${h(other.body || display(person(other.actor)))}</p></div>`;
                  })
                  .join('')}</details>`
              : ''
          }
          <div class="pm-row"><div>${btn('edit', '编辑', 'pm-link')}${btn('forget', '删除', 'pm-link pm-muted')}</div>
          ${plan ? btn('pick', on ? '✓ 已选' : f.blocked ? '暂不可用' : '＋ 选用', on ? 'pm-picked' : '', `aria-pressed="${on}" ${on || (!f.blocked && canSelect(n) && !masked) ? '' : 'disabled'}`) : ''}</div></article>`;
        })
        .join('') ||
      `<div class="pm-empty"><b>${query ? '没有匹配的条目' : '在这里留下项目约定'}</b><p>${query ? '换一个标题或关键词试试。' : '例如，记录目标读者、常用的主笔或最终稿的字数要求。每次使用都需要你选择。'}</p>${query ? '' : btn('new', '新建第一条记忆')}</div>`
    );
  }
  function mobile() {
    if (!plan) return '';
    return `<select id="pm-target" aria-label="接收步骤">${plan.spec.steps.map((s, i) => `<option value="${i}" ${index === i ? 'selected' : ''}>T${i + 1} · ${h(display(person(target(i))))} · ${h(s.name)}</option>`).join('')}</select>${btn('review', '核对已选 · ' + total())}`;
  }
  function rail() {
    const t = target(index),
      sel = chosen(),
      s = plan?.spec.steps[index];
    return `<div class="pm-side">
   <h3>本次分工 <span>${total()} 项引用</span></h3>
   ${
     !plan
       ? '<p>先保存到本机。生成分工后可以按步骤选用。</p>'
       : `<label>接收步骤<select id="pm-step">${plan.spec.steps.map((a, i) => `<option value="${i}" ${index === i ? 'selected' : ''}>T${i + 1} · ${h(a.name)}${choices[i].length ? ' · 已选 ' + choices[i].length : ''}</option>`).join('')}</select></label>
   <div class="pm-dest">${t !== s.actor ? h(display(person(s.actor))) + ' → ' : ''}<strong>${t ? h(display(person(t))) : '请先选择一个身份'}</strong></div>
   ${t !== s.actor ? '<small>换人会清除本步额外勾选的能力，沿用新身份的绑定。请核对本步所选记忆。</small>' : ''}
   <div class="pm-chosen">${sel.map((n) => `<div data-note="${h(n.id)}"><span>${h(n.title)}</span>${btn('pick', '×', 'pm-link', 'aria-label="取消引用 ' + h(n.title) + '"')}</div>`).join('') || '<small>本步尚未引用。每步最多选 6 条。</small>'}</div>
   <small>项目背景和决定进入本步要求，交付偏好进入验收标准。常用身份仅用于指定负责人。</small>
   ${choices.map((c, i) => (c.length && i !== index ? `<p>T${i + 1} · ${h(display(person(target(i))))} · ${c.length} 条</p>` : '')).join('')}
   ${btn('apply', '应用到分工预览', 'main', diff() ? '' : 'disabled')}
   <small>只更新本次预览。请继续核对用量与交接，不会启动任务。</small>`
   }
   <div class="pm-private"><b>本地保存与使用</b><p>按项目与宿主隔离，不自动引用，不提供给规划顾问。未加密，请勿保存密码或密钥。</p></div>
   </div>`;
  }
  function card() {
    const n = draft ?? current ?? { title: '', kind: filter === 'all' ? 'background' : filter, body: '' };
    return `<div class="pm-form"><div class="pm-row"><h3>${current ? '编辑' : '新建'}记忆</h3>${btn('cancel', '取消', 'pm-link')}</div>
  <div class="pm-types">${Object.entries(kinds)
    .map(
      ([k, name]) =>
        `<label><input type="radio" name="pm-kind" value="${k}" ${k === n.kind ? 'checked' : ''}>${name}</label>`,
    )
    .join('')}</div>
  <label>标题<input id="pm-title" maxlength="36" autocomplete="off" placeholder="给这条记忆取个容易找到的名字" value="${h(n.title)}"></label>
  <label id="pm-role">选择身份<select id="pm-actor"><option value="">请选择</option>${data.members.map((m) => `<option value="${h(m.id)}" ${(n.actor ?? target(index)) === m.id ? 'selected' : ''}>${h(display(m))}</option>`).join('')}</select></label>
  <label id="pm-body-box">内容<textarea id="pm-body" maxlength="180" rows="4" autocomplete="off">${h(n.body)}</textarea></label>
  <div id="pm-aid"></div>
  <div class="mg-dates"><label>有效至（可留空）<input id="mg-date" type="date" value="${h(n.expires)}"></label><label><input type="checkbox" id="mg-paused" ${n.paused ? 'checked' : ''}> 暂停推荐和使用</label></div>
  <div class="mg-flags" id="mg-risk" hidden><p role="status" id="mg-risk-hint"></p><label><input type="checkbox" id="mg-sensitive"> 已检查敏感提示，仍要在本机保存</label></div>
  <div class="pm-private">仅存本机，使用时再选择。删除记忆不会抹去旧草稿、已发出的请求或已有回执。</div>
  <div class="pm-row"><label><input type="checkbox" id="pm-local"> 我同意保存到此项目的本地记忆</label>${btn('store', '保存到本机', 'main', 'disabled')}</div></div>`;
  }
  function help() {
    const k = $('input[name=pm-kind]:checked').value;
    $('#pm-role').hidden = k !== 'role';
    $('#pm-body-box').hidden = k === 'role';
    $('#pm-body').placeholder = hints[k];
    $('#pm-aid').innerHTML =
      plan && k === 'decision'
        ? btn('outline', '填入当前分工摘要', 'pm-link')
        : plan && k === 'preference' && plan.spec.steps[index].acceptance
          ? btn('criteria', '填入本步验收要求', 'pm-link')
          : '';
  }
  function paint() {
    el.closest('.content').scrollTop = 0;
    el.innerHTML = `<div class="pm-head"><div><div class="pm-top">${btn('back', completed ? '‹ 返回工作台' : '‹ 返回分工', 'pm-link')}<span>${data.live ? '真实宿主' : '模拟面板'} · ${host === 'codex' ? 'Codex' : 'DSH'}</span></div>
   <h2>项目记忆与治理</h2><small title="${h(data.project)}">${h(shortPath(data.project))}　·　仅本项目可见　·　${data.items.length} / 60</small></div>
   ${!editor ? btn('new', '＋ 新建记忆', 'main') : ''}</div>
   <p class="pm-msg" role="status" ${notice ? '' : 'hidden'}>${h(notice)}</p>
   ${
     editor
       ? card()
       : `${picks()}<div class="mg-dash">${dashboard()}</div><div class="pm-mobile">${mobile()}</div><div class="pm-layout"><div class="pm-library"><div class="pm-filter">${Object.entries(
           { all: '全部', ...kinds },
         )
           .map(([k, name]) =>
             btn('filter', name, 'pm-link', `data-kind="${k}" aria-pressed="${filter === k}"`),
           )
           .join('')}</div>
    <input type="search" id="pm-search" aria-label="搜索项目记忆" placeholder="搜索标题、内容或身份" autocomplete="off" value="${h(query)}">
    <div class="pm-items">${rows()}</div></div><aside>${rail()}</aside></div>`
   }`;
    if (editor) {
      help();
      safety();
    }
  }
  function repaint() {
    $('.mg-dash').innerHTML = dashboard();
    $('.pm-mobile').innerHTML = mobile();
    $('.pm-items').innerHTML = rows();
    $('aside').innerHTML = rail();
  }
  function changed() {
    if ($('#pm-local')) {
      safety();
      $('#mg-sensitive').checked = false;
      $('#pm-local').checked = false;
      $('[data-mem=store]').disabled = true;
    }
  }
  async function action(b) {
    const cmd = b.dataset.mem,
      n = byId(b.closest('[data-note]')?.dataset.note);
    if (cmd === 'mode' || cmd === 'reset') {
      mode = b.dataset.mode ?? 'all';
      filter = 'all';
      query = '';
      notice = '';
      paint();
      return;
    }
    if (cmd === 'reveal') {
      if (revealed.has(n.id)) revealed.delete(n.id);
      else revealed.add(n.id);
      repaint();
      return;
    }
    if (cmd === 'adopt' || cmd === 'dismiss') {
      const c = candidates[Number(b.closest('[data-candidate]').dataset.candidate)];
      if (cmd === 'dismiss') hidden.add(c);
      else {
        current = null;
        draft = c;
        editor = true;
      }
      notice = '';
      paint();
      return;
    }
    if (cmd === 'review') {
      $('aside').scrollIntoView({ block: 'start' });
      return;
    }
    if (cmd === 'back') {
      if (
        (editor || diff()) &&
        !confirm('放弃尚未应用的选择或未保存的编辑，返回分工？已保存的项目记忆会保留。')
      )
        return;
      return leave();
    }
    if (cmd === 'new' || cmd === 'edit') {
      draft = null;
      current = n;
      editor = true;
      notice = '';
      paint();
      $('#pm-title').focus();
      return;
    }
    if (cmd === 'cancel') {
      draft = null;
      editor = false;
      paint();
      return;
    }
    if (cmd === 'filter') {
      filter = b.dataset.kind;
      paint();
      return;
    }
    if (cmd === 'outline' || cmd === 'criteria') {
      const value =
        cmd === 'outline'
          ? plan.spec.steps
              .map(
                (s, i) =>
                  'T' +
                  (i + 1) +
                  ' ' +
                  s.name +
                  ' · ' +
                  display(person(s.actor)) +
                  (s.deps.length ? '（等待 ' + s.deps.join('、') + '）' : ''),
              )
              .join('\n')
          : plan.spec.steps[index].acceptance;
      if (value.length > 180) throw Error('原文超过 180 字，请手动摘录要点。');
      if (!$('#pm-body').value.trim() || confirm('用当前内容替换正在编辑的正文？')) {
        $('#pm-body').value = value;
        changed();
      }
      return;
    }
    if (cmd === 'pick') {
      const group = chosen();
      if (!group.includes(n) && factOf(n).blocked) throw Error('记忆已过期或停用，请先编辑。');
      if (group.includes(n)) choices[index] = group.filter((x) => x !== n);
      else {
        const kept = group.filter((x) => n.kind !== 'role' || x.kind !== 'role');
        if (kept.length >= 6) throw Error('每步最多选六条。');
        choices[index] = [...kept, n];
      }
      message('');
      repaint();
      return;
    }
    if (cmd === 'store' || cmd === 'forget') {
      const old = cmd === 'store' ? current : n;
      const spec = {
        host,
        op: cmd === 'forget' ? 'delete' : old ? 'edit' : 'add',
        ...(old ? { id: old.id, version: old.version } : {}),
      };
      if (cmd === 'store') {
        allowStore();
        if (b.disabled) return;
        if (!$('#mg-risk').hidden) spec.riskAck = $('#mg-sensitive').checked;
        const kind = $('input[name=pm-kind]:checked').value;
        spec.entry = {
          kind,
          title: $('#pm-title').value.trim(),
          expires: $('#mg-date').value,
          paused: $('#mg-paused').checked,
          ...(kind === 'role' ? { actor: $('#pm-actor').value } : { body: $('#pm-body').value.trim() }),
        };
        if (!spec.entry.title || !(spec.entry.actor || spec.entry.body))
          throw Error('请补全标题及对应内容。');
      } else if (!confirm('从本机删除“' + titleOf(old) + '”？已保存的任务快照和已发送的内容仍会保留。'))
        return;
      const result = await api('changeMemory', { spec, ack: true });
      if (!active()) return;
      const pinned = old && choices.some((s) => s.includes(old));
      if (old) {
        data.items = data.items.filter((x) => x !== old);
        choices = choices.map((s) => s.filter((x) => x !== old));
      }
      if (!result.deleted) data.items.unshift(result);
      if (draft) {
        hidden.add(draft);
        onAdopt?.();
      }
      draft = null;
      revealed.clear();
      mode = 'all';
      notice =
        (result.deleted ? '记忆已删除。' : '已保存到本机，尚未引用新内容。') +
        (pinned ? '旧引用已失效，请重新选择或应用移除。' : '');
      filter = 'all';
      query = '';
      editor = false;
      paint();
      return;
    }
    if (cmd === 'apply') {
      const spec = structuredClone(plan.spec);
      for (const [i, s] of spec.steps.entries()) {
        const actor = target(i);
        if (choices[i].length && !actor) throw Error('请为 T' + (i + 1) + ' 指定接收身份。');
        if (s.actor !== actor) {
          s.actor = actor;
          s.extra = [];
        }
        if (!choices[i].length) delete s.memory;
        else s.memory = choices[i].map(({ id, version }) => ({ id, version, actor }));
      }
      const result = await api('previewPlan', { spec });
      if (active()) leave(result);
    }
  }
  el.addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'pm-search') {
      query = t.value;
      $('.pm-items').innerHTML = rows();
      return;
    }
    if (t.id === 'pm-step' || t.id === 'pm-target') {
      index = Number(t.value);
      repaint();
      return;
    }
    if (t.id === 'pm-local' || t.id === 'mg-sensitive') {
      allowStore();
      return;
    }
    if (t.name === 'pm-kind') help();
    changed();
  });
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-mem]');
    if (!b || b.disabled || busy || !active()) return;
    busy = true;
    el.inert = true;
    try {
      await action(b);
    } catch (err) {
      if (active()) message(err.message);
    } finally {
      busy = false;
      el.inert = false;
    }
  });
  return async (i) => {
    data = await api('listMemory', { host });
    if (!active()) return;
    plan = get();
    mode = 'all';
    draft = null;
    revealed.clear();
    candidates = extractAccepted(completed, data.items, data.members);
    index = plan ? i : 0;
    filter = 'all';
    query = '';
    editor = false;
    dirty = false;
    reset();
    notice = dirty ? '部分记忆已变化，旧引用不能继续使用，请重新核对。' : '';
    paint();
  };
}
