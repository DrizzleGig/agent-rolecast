import { capabilityPicker } from './capabilities.mjs';
import { matchRole } from './match.js';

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
export function rolePicker({ catalog, plan, h, btn, api }) {
  const host = catalog.host ?? plan?.host.host ?? 'codex';
  const roles = catalog.assignments;
  const caps = capabilityPicker({ api, h, catalog });
  const html = `<div class="role-picker">
    <div class="row spread"><label for="role-title">想交给谁做？</label>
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
    <div class="row spread"><span id="match" role="status">描述任务后会推荐身份，也可以直接选择</span><button type="button" class="ghost" id="auto-role" hidden>恢复自动推荐</button></div>
    <div class="roles" role="group" aria-label="选择身份">${roles.map((r) => `<button type="button" data-role="${r.id}" aria-pressed="false"><span class="role-icon">${icon(r.id)}</span><span><strong>${h(r.name)}</strong><small>${h(r.summary)}</small></span></button>`).join('')}</div>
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
  let chosen = null,
    active,
    root;
  const get = (s) => root.querySelector(s);
  function paint() {
    const host = get('#host').value;
    const title = get('#role-title').value.trim();
    const id = chosen || matchRole(title);
    active = roles.find((r) => r.id === id);
    get('#auto-role').hidden = !chosen;
    get('#match').textContent = active
      ? (chosen ? '已指定 · ' : '根据任务推荐 · ') + active.name
      : title
        ? '请为这项工作选一个身份'
        : '描述任务后会推荐身份，也可以直接选择';
    for (const node of root.querySelectorAll('[data-role]'))
      node.setAttribute('aria-pressed', String(node.dataset.role === id));
    for (const node of root.querySelectorAll('.role-submit button'))
      node.disabled = !active || !title || (node.dataset.do === 'appendRole' && host !== plan?.host.host);
    const detail = get('#role-detail');
    detail.hidden = !active;
    caps.paint(get('.capabilities'), host, active);
    if (!active) return;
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
      if (new Set(writes.map((x) => x.toLowerCase())).size !== writes.length)
        throw Error('同一路径只能列一次，请选择必交或可选。');
      if (writes.length && ['reviewer', 'release'].includes(role))
        throw Error('审阅与核包不提供文件写入权限，请清空交付路径或选择其他身份。');
      const bindings = caps.pins();
      const draft = await api('assignment', {
        spec: { title: get('#role-title').value.trim(), role, ...(bindings.length ? { bindings } : {}) },
      });
      if (reads.length) draft.tasks[0].reads = reads;
      if (writes.length) Object.assign(draft.tasks[0], { writes, requiredFiles });
      if (!append) return { host, draft };
      if (host !== plan.host.host) throw Error('追加工作须使用当前方案的宿主。');
      const source = structuredClone(plan.source);
      const tasks = source.draft.tasks;
      const cards = (source.draft.roles ??= {});
      let n = tasks.length + 1;
      while (tasks.some((t) => t.id === 'T' + n) || Object.hasOwn(cards, 'draft/' + role + '-' + n)) n++;
      const key = 'draft/' + role + '-' + n;
      cards[key] = Object.values(draft.roles)[0];
      tasks.push({ ...draft.tasks[0], id: 'T' + n, role: key + '@1' });
      return source;
    },
  };
}
