const origins = {
  host: '宿主自带',
  user: '用户安装',
  project: '项目',
  plugin: '已装插件',
  builtin: 'Rolecast 内置',
};
export const source = (x) =>
  [
    origins[x.origin],
    x.plugin && x.origin !== 'builtin' ? x.plugin : '',
    x.version ? 'v' + x.version : '',
  ]
    .filter(Boolean)
    .join(' · ');
const keyOf = (host, role) => host + '/' + role.id;
const recommend = (x, role) =>
  x.roles.includes(role.id) ||
  role.related.some((n) =>
    [x.name, x.plugin].some((s) => s === n || s.startsWith(n + ':') || s.startsWith(n + '@')),
  );
const icon = (kind) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="${kind === 'skill' ? 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14' : 'M8 3v5m8-5v5M5 8h14v3a7 7 0 0 1-14 0zM12 18v4'}"/></svg>`;
const pin = (x, required) => ({ host: x.host, id: x.id, hash: x.hash, required });

export function capabilityPicker({ catalog, api, h, initial, studio = false }) {
  const choices = new Map(),
    lists = new Map();
  let el,
    host,
    role,
    key,
    expanded = false,
    loading = false;
  const defaults = () => (studio ? [] : (catalog.extensionDefaults?.[host]?.[role.id] ?? []));
  const refs = () => choices.get(key);
  const count = () =>
    refs().length
      ? '已选 ' + refs().length + ' 项 · ' + refs().filter((x) => x.required).length + ' 项必需'
      : defaults().length
        ? '本次已清空'
        : '未绑定';
  const note = (message) => {
    el.querySelector('.cap-note').textContent = message;
  };
  const get = (q) => el.querySelector(q);
  function render() {
    if (!role || role.id === 'release') return;
    const data = lists.get(host);
    el.innerHTML = `<div class="row spread cap-top"><div class="row"><strong>插件与 Skill</strong><span class="cap-count">${count()}</span></div><button type="button" data-cap-action="toggle" aria-expanded="${expanded}" ${loading ? 'disabled' : ''}>${loading ? '正在读取…' : expanded ? '收起' : data ? '管理绑定' : '匹配本机能力'}</button></div><small class="cap-note" role="status"></small>`;
    if (!expanded || !data) {
      if (!data && refs().length) note('已携带上次保存的选择，核对时会显示名称和版本。');
      return;
    }
    el.insertAdjacentHTML(
      'beforeend',
      `
      <p class="sub">Skill 正文会发给模型。检查插件仅在本地处理候选正文。必需项缺失会拦截派遣，缺少必需的调用证据会拦截验收。</p>
      <div class="cap-filters"><input type="search" placeholder="搜索名称、插件或用途" aria-label="搜索能力"><select aria-label="按来源筛选"><option value="">全部来源</option><option value="match">身份推荐</option><option value="chosen">已选能力</option>${Object.entries(
        origins,
      )
        .map(([key, label]) => `<option value="${key}">${label}</option>`)
        .join('')}</select><button type="button" data-cap-action="rescan">重新读取</button></div>
      <div class="cap-stale"></div><div class="cap-list" aria-label="可用能力"></div>
      ${data.notices.length || data.unavailable.length ? `<details class="cap-other"><summary>不可用或未接入 · ${data.notices.length + data.unavailable.length}</summary>${[...data.notices, ...data.unavailable.map((x) => x.name + ' · ' + x.reason)].map((t) => `<p>${h(t)}</p>`).join('')}</details>` : ''}
      <div class="row spread cap-save"><button type="button" data-cap-action="clear" class="ghost">清空本次</button>
      ${role.id && !studio ? `<div class="row"><small>限当前项目和 ${host === 'codex' ? 'Codex' : 'DSH'}</small><button type="button" data-cap-action="save">保存为${h(role.name)}默认</button></div>` : ''}</div>`,
    );
    const search = get('input[type=search]'),
      filter = get('.cap-filters select');
    const related = (x) => recommend(x, role);
    const rank = (x) => (refs().some((p) => p.id === x.id) ? 2 : related(x) ? 1 : 0);
    function list() {
      const query = search.value.trim().toLowerCase();
      const items = data.items
        .filter(
          (x) =>
            (!filter.value ||
              filter.value === x.origin ||
              (filter.value === 'match' && related(x)) ||
              (filter.value === 'chosen' && rank(x) === 2)) &&
            [x.name, x.description, x.plugin].join(' ').toLowerCase().includes(query),
        )
        .sort((a, b) => rank(b) - rank(a));
      get('.cap-list').innerHTML =
        items
          .map((x) => {
            const ref = refs().find((p) => p.id === x.id && p.hash === x.hash);
            return `<article class="cap-item ${ref ? 'chosen' : ''}"><span class="cap-icon">${icon(x.kind)}</span><div><div class="row"><strong>${h(x.name)}</strong>${related(x) ? '<span class="cap-rec">身份推荐</span>' : ''}</div>
        <small>${x.kind === 'skill' ? 'Skill' : '检查插件'} · ${h(source(x))}</small><p>${h(x.description)}</p>
        <button class="ghost" type="button" data-cap-preview="${x.id}">${x.kind === 'skill' ? '查看正文' : '查看规则'} · ${Math.ceil(x.bytes / 1024)} KiB</button></div>
        <select data-cap="${x.id}" aria-label="绑定 ${h(x.name)}"><option value="">不用</option><option value="optional" ${ref && !ref.required ? 'selected' : ''}>可选</option><option value="required" ${ref?.required ? 'selected' : ''}>必需</option></select>
        </article>`;
          })
          .join('') || '<small>没有符合条件的能力</small>';
    }
    search.oninput = filter.onchange = list;
    list();
    stale();
  }
  function stale() {
    const lost = refs().filter(
      (p) => !lists.get(host).items.some((x) => p.id === x.id && p.hash === x.hash),
    );
    get('.cap-stale').innerHTML = lost.length
      ? `<div class="row spread"><span>${lost.length} 项已变更或不可用，请重新选择。必需项无法跳过。</span><button type="button" data-cap-action="remove">移除失效项</button></div>`
      : '';
    get('.cap-count').textContent = count();
  }
  async function scan() {
    loading = true;
    const scanning = host;
    render();
    try {
      lists.set(scanning, await api('extensions', { host: scanning }));
      if (host === scanning) expanded = true;
    } finally {
      loading = false;
      render();
    }
  }
  async function click(e) {
    const button = e.target.closest('button');
    if (!button || button.disabled || loading || !el.contains(button)) return;
    const at = key;
    try {
      const action = button.dataset.capAction;
      if (action === 'rescan' || (action === 'toggle' && !lists.has(host))) return await scan();
      if (action === 'toggle') {
        expanded = !expanded;
        return render();
      }
      const data = lists.get(host);
      if (action === 'clear' || action === 'remove') {
        choices.set(
          key,
          action === 'clear'
            ? []
            : refs().filter((p) => data.items.some((x) => p.id === x.id && p.hash === x.hash)),
        );
        return render();
      }
      if (action === 'save') {
        button.disabled = true;
        const target = host,
          identity = role.id;
        const saved = await api('saveExtensions', {
          spec: { host: target, role: identity, refs: refs() },
        });
        catalog.extensionDefaults[target][identity] = saved;
        if (key !== at) return;
        note(saved.length ? '已保存。下次使用这个身份会自动带入，启动仍需你确认。' : '已清除默认绑定。');
        get('.cap-count').textContent = count();
      } else if (button.dataset.capPreview) {
        const article = button.closest('article');
        const old = article.querySelector('pre');
        if (old) {
          old.hidden = !old.hidden;
          return;
        }
        button.disabled = true;
        const x = data.items.find((x) => x.id === button.dataset.capPreview);
        const preview = await api('extensionPreview', { spec: pin(x, true) });
        const pre = document.createElement('pre');
        pre.textContent = preview.body ?? JSON.stringify(preview.rules, null, 2);
        article.append(pre);
      }
    } catch (err) {
      if (at === key) note(err.message);
    } finally {
      button.disabled = false;
    }
  }
  function change(e) {
    const id = e.target.dataset.cap;
    if (!id) return;
    const next = refs().filter((p) => p.id !== id);
    if (e.target.value) {
      if (next.length >= 8) {
        e.target.value = '';
        return note('每个身份最多绑定 8 项能力。');
      }
      next.push(
        pin(
          lists.get(host).items.find((x) => x.id === id),
          e.target.value === 'required',
        ),
      );
    }
    choices.set(key, next);
    e.target.closest('.cap-item').classList.toggle('chosen', !!e.target.value);
    note('');
    stale();
  }
  return {
    paint(root, selectedHost, active) {
      if (el !== root) {
        el = root;
        el.onclick = click;
        el.onchange = change;
      }
      el.hidden = !active || active.id === 'release';
      if (el.hidden) {
        key = null;
        role = null;
        return;
      }
      const id = keyOf(selectedHost, active);
      if (id === key) return;
      host = selectedHost;
      role = active;
      key = id;
      if (!choices.has(key)) choices.set(key, structuredClone(initial ?? defaults()));
      render();
    },
    scan,
    pins() {
      return structuredClone(role ? refs() : []);
    },
  };
}

export function extensionSummary(c, run, h, preview = -1) {
  if (!c.extensions) return '';
  const rows = c.extensions.items
    .map((x) => {
      const same = (s) => s.id === x.id && s.hash === x.hash;
      const calls = run?.extensions?.calls?.filter(same) ?? [];
      const status = x.skipped
        ? '缺失或已变化'
        : !run
          ? ''
          : x.kind === 'skill'
            ? run.extensions?.skills.some(same)
              ? '正文已发送'
              : '无发送记录'
            : calls.length
              ? '调用 ' + calls.length + ' 次，' + calls.filter((t) => t.ok).length + ' 次通过'
              : '无调用记录';
      return `<div class="cap-evidence"><div><b>${h(x.name ?? x.id.slice(0, 12))}</b> · ${x.required ? '必需' : '可选'} ${status ? ' · ' + status : ''}
      ${x.skipped ? '' : `<small>${x.kind === 'skill' ? 'Skill' : '检查插件'} · ${h(source(x))} · ${x.hash.slice(0, 10)}</small>`}</div>
      ${preview >= 0 && !x.skipped ? `<button class="ghost" type="button" data-do="capPreview" data-id="${preview}/${x.hash}">${x.kind === 'skill' ? '核对正文' : '核对规则'}</button>` : ''}
    </div>`;
    })
    .join('');
  return `<section class="cap-summary"><strong>插件与 Skill · ${Math.ceil(c.extensions.bytes / 1024)} KiB</strong>${rows}
    ${run?.extensionIssues?.map((t) => `<p class="bad">${h(t)}</p>`).join('') ?? ''}
    <small>${c.mode === 'mock-only' ? '模拟无法完成扩展验收。' : run ? '发送记录仅证明 Skill 已交给模型。请对照要求复核成稿。' : '只发送选中 Skill 的正文及所列检查规则。插件不能联网或写文件。'}</small></section>`;
}
