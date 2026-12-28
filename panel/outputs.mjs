import { setUI } from './change-sets.mjs';
import { projectTools } from './project-flow.mjs';
import { risks, changes, downloadSpec } from './output-text.mjs';
const labels = {
  accepted: '已验收',
  completed: '待验收',
  returned: '已退回',
  draft: '修订草稿',
  delivered: '本地已交付',
};
const ready = (v) => ['accepted', 'delivered'].includes(v.status);
const date = (at) =>
  new Date(at).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
const ref = (v) => ({ id: v.id, ref: v.ref });
export async function openOutputs({
  sheet,
  api,
  h,
  modal,
  plan,
  host,
  project,
  live,
  created,
  initialSet,
}) {
  modal(
    '交付成果中心',
    `<div class="oc">
 <div class="oc-top"><div><strong>${h(project.split(/[\\/]/).filter(Boolean).at(-1))}</strong>　<span>${host === 'codex' ? 'Codex' : 'DSH'} · ${live ? '真实宿主' : '模拟面板'}</span></div>
 <div class="pf-nav"><button class="main" data-oc="cs-list">项目验收</button><button data-oc="pf-history">写入记录</button><button data-oc="pf-vault">备份与恢复</button><button data-oc="bundle" disabled>汇总所选 <b>0</b></button></div></div>
 <div class="oc-find"><select aria-label="检索范围" id="oc-scope">${plan ? '<option value="here">当前任务</option>' : ''}<option value="history">历史任务 · 当前项目</option></select><input id="oc-query" type="search" maxlength="120" placeholder="搜索任务、身份、文件名或正文" aria-label="检索成果" autocomplete="off"><button data-oc="search">检索</button></div>
 <div class="oc-alert" role="status" hidden></div>
 <div class="oc-grid"><section class="oc-library"><div class="oc-count"></div><div class="oc-list"></div></section>
 <section class="oc-pane" tabindex="-1"></section></div>
 <div class="oc-foot">原回执只读 · 本机修订和写入前副本未额外加密 · 项目写入与下游执行分别授权</div></div>`,
  );
  sheet.classList.add('outputs-dialog');
  const root = sheet.querySelector('.oc'),
    $ = (s) => root.querySelector(s),
    pane = $('.oc-pane');
  const alive = () => sheet.open && root.isConnected;
  const call = (op, fields = {}) => api('outputs', { spec: { op, host, ...fields } });
  const button = (op, title, cls = '', flags = '') =>
    `<button type="button" data-oc="${op}" class="${cls}" ${flags}>${h(title)}</button>`;
  const state = (v) => `<span class="oc-state oc-${v.status}">${labels[v.status]}</span>`;
  let entries = [],
    total = 0,
    offset = 0,
    query = '',
    scope = plan,
    item = null,
    mode = 'view',
    working = false,
    collection = null;
  const picks = new Map();
  const notice = (message = '') => {
    const a = $('.oc-alert');
    a.hidden = !message;
    a.textContent = message;
  };
  const changedText = () => {
    const value = $('#oc-edit').value;
    return item.text.includes('\r\n') && !item.text.replaceAll('\r\n', '').includes('\n')
      ? value.replaceAll('\n', '\r\n')
      : value;
  };
  const ask = () =>
    mode !== 'edit' ||
    changedText() === item?.text ||
    confirm('放弃这次尚未保存的修改？已保存的版本会保留。');
  const riskLabel = () =>
    `<label class="oc-risk"><input type="checkbox" id="oc-sensitive"> 已核对敏感内容和本次处理范围</label>`;
  function renderList() {
    const count = picks.size,
      b = $('[data-oc=bundle]');
    b.disabled = !count;
    b.querySelector('b').textContent = count;
    $('.oc-count').innerHTML =
      `<strong>${scope ? '当前任务' : '历史检索'} · ${total} 项</strong>${total > 60 ? `<div>${button('prev', '上一页', '', offset ? '' : 'disabled')} ${button('next', '下一页', '', offset + 60 < total ? '' : 'disabled')}</div>` : ''}`;
    $('.oc-list').innerHTML =
      entries
        .map(
          (
            v,
            i,
          ) => `<button data-oc="open" data-i="${i}" aria-pressed="${item?.id === v.id && mode !== 'bundle'}">
 <span class="oc-line"><b>${h(v.task)} · ${h(v.actor)}</b>${state(v)}</span>
 <strong>${h(v.file || v.title)}</strong><small>${v.risk.length ? '敏感提示 · ' : ''}${v.type === 'text' ? '正文' : '文件'} · V${v.seq} · ${date(v.at)}${picks.has(v.id) ? ' · 已选 V' + picks.get(v.id).seq : ''}</small>${!scope ? `<small>任务 ${h(v.plan.slice(0, 8))} · 方案 v${v.revision}</small>` : ''}</button>`,
        )
        .join('') || '<p class="oc-empty">没有匹配的成果</p>';
  }
  function empty() {
    pane.innerHTML = `<div class="oc-empty"><h3>${entries.length ? '从列表选择一份成果' : '暂无可预览的成果'}</h3><p>${entries.length ? '打开正文或文件，选择版本即可查看差异。' : '完成交付后再来查看，或切换范围检索历史任务。'}</p></div>`;
  }
  async function refresh() {
    const page = await call('list', { ...(scope ? { plan: scope } : {}), query, offset });
    entries = page.items;
    total = page.total;
    renderList();
  }
  const read = (v, allow = false) => call('read', { plan: v.plan, ...ref(v), riskAck: allow });
  const line = (v) =>
    `<small>${h(v.task)} · ${h(v.actor)} · ${date(v.at)} · V${v.seq}${v.file ? ' · ' + h(v.file) : ''}</small>`;
  function top() {
    const v = item;
    return `<div class="oc-line">${line(v)}${state(v)}</div><h2>${h(v.file || v.title)}</h2>
 <div class="oc-line"><span class="oc-origin">任务 ${h(v.plan.slice(0, 8))} · ${v.file ? '暂存文件' : '交付正文'} · ${v.size.toLocaleString()} 字符</span>
 <select id="oc-version" aria-label="查看版本">${v.versions
   .map(
     (a) =>
       `<option value="${a.ref}" ${a.ref === v.ref ? 'selected' : ''}>V${a.seq} · ${a.seq === 1 ? '原件 · ' : ''}${labels[a.status]}</option>`,
   )
   .reverse()
   .join('')}</select></div>`;
  }
  function show() {
    mode = 'view';
    renderList();
    const v = item;
    if (!v) return empty();
    const latest = v.seq === v.versions.length;
    const safe = ready(v),
      editable = latest && v.versions[0].status === 'accepted';
    pane.innerHTML =
      top() +
      (v.text === null
        ? `<div class="oc-warning">检测到${h(v.risk.join('、'))}，正文已遮挡。${button('reveal', '查看这份内容')}</div>`
        : `
 ${v.risk.length ? '<div class="oc-warning">已显示敏感内容。' + button('mask', '重新遮挡') + '</div>' : ''}
 <pre class="oc-document"></pre>
 <div class="oc-actions">
 ${editable ? button('edit', '修改副本') : ''}
 ${v.versions.length > 1 || entries.some((x) => x.id !== v.id && x.group === v.group) ? button('compare', '版本对比') : ''}
 ${latest && v.status === 'draft' ? button('proof', '核对并重新交付', 'main') : ''}
 ${safe ? button('pick', picks.get(v.id)?.ref === v.ref ? '从汇总移除' : picks.has(v.id) ? '改选此版本' : '加入汇总') + button('export', '导出文件', 'main') : ''}
 </div>
 ${safe ? '<div class="pf-entry"><div><strong>项目交付</strong><small>逐项核对后再操作</small></div>' + button('cs-new', '新建变更集', 'main') + button('pf-path', '单文件应用') + button('pf-transfer', '重新交接') + '</div>' : ''}
 ${!latest ? '<small>正在查看旧版本。如需继续修改，请切换至最新版。</small>' : ''}
 ${v.status === 'completed' || v.status === 'returned' ? '<small>这份原稿尚未通过验收。请返回工作台验收或安排返工。</small>' : ''}
 ${v.status === 'delivered' ? '<small>本次为人工修订的本地交付，未替换原验收或后续任务的交接内容。</small>' : ''}
 `) +
      (latest && v.seq > 1 ? button('clear', '清除本机修订记录', 'ghost warn') : '');
    if (v.text !== null) $('.oc-document').textContent = v.text;
  }
  function focus() {
    pane.scrollTop = 0;
    if (root.getBoundingClientRect().width < 730) pane.scrollIntoView({ block: 'start' });
  }
  async function open(v, reveal = false) {
    item = await read(v, reveal);
    show();
    focus();
  }
  function edit() {
    mode = 'edit';
    pane.innerHTML = `<h2>修改副本 · 基于 V${item.seq}</h2>
 <small>${h(item.file || item.title)} · 保存为新草稿，原件不变。</small>
 <textarea id="oc-edit" aria-label="修订正文" maxlength="131072" rows="10" spellcheck="false"></textarea>
 <div class="oc-riskbox"></div><label><input type="checkbox" id="oc-save-ack"> 确认将修订保存在本机</label>
 <div class="oc-actions">${button('back', '取消')}${button('save', '保存新版本', 'main', 'disabled')}</div>`;
    const field = $('#oc-edit');
    field.value = item.text;
    field.oninput = () => {
      $('#oc-save-ack').checked = false;
      $('.oc-riskbox').innerHTML = risks(field.value).length || item.risk.length ? riskLabel() : '';
      check();
    };
    field.oninput();
    focus();
  }
  function check() {
    if (mode === 'edit')
      $('[data-oc=save]').disabled =
        !$('#oc-save-ack').checked ||
        $('#oc-sensitive')?.checked === false ||
        !$('#oc-edit').value.trim() ||
        changedText() === item.text;
    if (mode === 'proof')
      $('[data-oc=deliver]').disabled =
        !$('#oc-deliver-ack').checked || $('#oc-sensitive')?.checked === false;
    if (mode === 'bundle')
      $('[data-oc=download]').disabled =
        !$('#oc-export-ack').checked || $('#oc-sensitive')?.checked === false;
  }
  function diffPane(a, b) {
    const diff = changes(a, b),
      adds = diff.filter((x) => x[0] === 'added').length,
      dels = diff.filter((x) => x[0] === 'removed').length;
    return `<small>新增 ${adds} 行　删除 ${dels} 行${adds + dels ? '' : '　正文相同'}</small>
 <pre class="oc-document oc-diff">${diff.length > 2800 ? h('内容较长，请分别打开原件与新版核对全文。') : diff.map(([kind, txt]) => `<span class="oc-${kind}">${kind === 'added' ? '+ ' : kind === 'removed' ? '− ' : '  '}${h(txt)}</span>`).join('')}</pre>`;
  }
  let alternatives = [];
  async function compare(proof, index = 0, allow = false) {
    const v = item;
    alternatives = [
      ...v.versions
        .filter((a) => a.ref !== v.ref)
        .map((a) => ({ ...a, id: v.id, plan: v.plan }))
        .reverse(),
      ...entries.filter((a) => a.id !== v.id && a.group === v.group),
    ];
    const target = alternatives[index],
      old = await read(target, allow);
    mode = proof ? 'proof' : 'compare';
    const left = proof
      ? '上版 V' + old.seq
      : `<select id="oc-other" aria-label="对照版本">${alternatives.map((a, i) => `<option value="${i}" ${index === i ? 'selected' : ''}>${a.id !== v.id ? '其他运行 · ' : ''}V${a.seq} · ${labels[a.status]} · ${date(a.at)}</option>`).join('')}</select>`;
    pane.innerHTML = `<h2>${proof ? '确认重新交付' : '版本对比'}</h2>
 <div class="oc-line">${left}<b>→ 当前 V${v.seq}</b></div>
 ${old.text === null ? `<div class="oc-warning">对照版本含敏感信息。${button('otherReveal', '显示对照内容', '', `data-i="${index}"`)}</div>` : diffPane(old.text, v.text)}
 ${
   proof && old.text !== null
     ? `<details open><summary>本次交付全文</summary><pre class="oc-document"></pre></details>
 <p>确认后在本机将 V${v.seq} 标记为已交付。保留原验收和交接，不会调用模型或写回项目。</p>${v.risk.length ? riskLabel() : ''}
 <label><input type="checkbox" id="oc-deliver-ack"> 已核对全文，确认本机重新交付</label>`
     : ''
 }
 <div class="oc-actions">${button('back', '返回正文')}${proof && old.text !== null ? button('deliver', '确认重新交付', 'main', 'disabled') : ''}</div>`;
    if (proof && old.text !== null) $('details pre').textContent = v.text;
    focus();
  }
  async function mutate(op) {
    const request = {
      id: item.id,
      ref: item.ref,
      plan: item.plan,
      ack: true,
      riskAck: !!$('#oc-sensitive')?.checked,
    };
    if (op === 'save') request.text = changedText();
    const next = await call(op, request);
    picks.delete(item.id);
    mode = 'view';
    query = '';
    $('#oc-query').value = '';
    offset = 0;
    await refresh();
    await open({ ...item, ref: next.ref });
    notice(
      op === 'save'
        ? '修订已保存在本机，尚未交付。'
        : op === 'deliver'
          ? '已确认本地重新交付。原回执保持不变。'
          : '已清除本机修订，验收原件仍保留。',
    );
  }
  const collect = (list, allow) =>
    call('collect', { plan: list[0].plan, picks: list.map(ref), riskAck: allow });
  async function bundle(list, multi) {
    if (!list.length) return show();
    const risk = list.some((v) => v.risk.length);
    if (risk && !confirm('包含可能敏感的内容，是否在本机显示这些选定版本？')) return;
    const { items } = await collect(list, risk);
    collection = { list, items, multi };
    mode = 'bundle';
    renderList();
    pane.innerHTML = `<div class="oc-line"><h2>${multi ? '多身份成果汇总' : '导出预览'}</h2><small>${items.length} 项 · ${new Set(items.map((v) => v.actor)).size} 个身份</small></div>
 ${multi ? `<div class="oc-parts">${list.map((v, i) => `<div class="oc-line">${line(v)}<div>${i ? button('up', '上移', '', `data-i="${i}"`) : ''}${button('drop', '移除', '', `data-i="${i}"`)}</div></div>`).join('')}</div>` : ''}
 <pre class="oc-document"></pre>
 <div class="oc-line"><label>导出格式 <select id="oc-format"><option value="txt">纯文本 .txt</option><option value="md">Markdown .md</option><option value="json">结构化 JSON .json</option></select></label>
 <small id="oc-filename"></small></div>
 <small>仅下载预览中的内容，文件未加密。请核对保存位置和敏感信息。</small>
 ${risk ? riskLabel() : ''}
 <label><input type="checkbox" id="oc-export-ack"> 已检查选择、内容与格式，同意下载</label>
 <div class="oc-actions">${button('back', '返回')}${button('download', '下载文件', 'main', 'disabled')}</div>`;
    previewFile();
    focus();
  }
  function previewFile() {
    const { filename, content } = downloadSpec(collection.items, $('#oc-format').value);
    $('.oc-document').textContent = content;
    $('.oc-document').scrollTop = 0;
    $('#oc-filename').textContent =
      filename + ' · ' + new Blob([content]).size.toLocaleString() + ' 字节';
  }
  async function download() {
    const { list, items } = collection;
    const result = await collect(list, !!$('#oc-sensitive')?.checked);
    if (JSON.stringify(result.items) !== JSON.stringify(items) || !alive())
      throw Error('成果已变化，请重新预览。');
    const { filename, content } = downloadSpec(items, $('#oc-format').value);
    const link = document.createElement('a');
    link.download = filename;
    link.href = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    $('#oc-export-ack').checked = false;
    check();
    notice('已请求浏览器下载，请核对下载记录。');
  }
  const sets = setUI({
    api,
    host,
    root,
    pane,
    project,
    h,
    button,
    focus,
    notice,
    diffPane,
    created: async (id, opened) => {
      sheet.close();
      await created(id, opened);
    },
  });
  const flow = projectTools({
    api,
    host,
    project,
    h,
    pane,
    button,
    focus,
    diffPane,
    notice,
    live,
    opened: async (id) => {
      sheet.close();
      await created(id);
    },
    refreshList: async () => {
      picks.clear();
      mode = 'view';
      query = '';
      $('#oc-query').value = '';
      offset = 0;
      item = null;
      await refresh();
      empty();
    },
  });
  async function action(op, i) {
    if (!['save', 'deliver', 'download'].includes(op) && !ask()) return;
    notice();
    if (op.startsWith('cs-')) {
      if (mode === 'edit') show();
      mode = 'sets';
      try {
        await sets.handle(op.slice(3), i, { item, entries, picks });
      } catch (e) {
        if (['cs-apply', 'cs-prepare', 'cs-undo', 'cs-draft'].includes(op)) {
          const b = $('[data-oc="' + op + '"]');
          if (b) b.disabled = true;
          const ack = $('#cs-ack');
          if (ack) {
            ack.checked = false;
            ack.disabled = true;
          }
        }
        pane.scrollTop = 0;
        notice(e.message);
        $('.oc-alert').scrollIntoView({ block: 'nearest' });
      }
      return;
    }
    if (op.startsWith('pf-')) {
      if (mode === 'edit') {
        show();
      }
      mode = 'flow';
      try {
        await flow.handle(op.slice(3), i, item);
      } catch (err) {
        // Consumed tickets cannot be retried. Require a fresh preview in the UI too.
        if (['pf-apply', 'pf-rollback', 'pf-restore', 'pf-handoff', 'pf-recheck'].includes(op)) {
          const consent = $('#pf-ack');
          if (consent) {
            consent.checked = false;
            consent.disabled = true;
            flow.check();
          }
        }
        pane.scrollTop = 0;
        notice(err.message);
        $('.oc-alert').scrollIntoView({ block: 'nearest' });
        return;
      }
      return;
    }
    switch (op) {
      case 'next':
      case 'prev':
      case 'search':
      case 'scope':
        if (op === 'scope') {
          picks.clear();
          scope = $('#oc-scope').value === 'here' ? plan : undefined;
        }
        if (op === 'prev' || op === 'next') offset += op === 'prev' ? -60 : 60;
        else {
          offset = 0;
          query = $('#oc-query').value;
        }
        mode = 'view';
        item = null;
        collection = null;
        entries = [];
        total = 0;
        renderList();
        pane.replaceChildren();
        await refresh();
        empty();
        return;
      case 'open':
        return open(entries[i]);
      case 'version':
        return open({ ...item, ref: $('#oc-version').value });
      case 'reveal':
        return open(item, true);
      case 'mask':
        return open(item);
      case 'edit':
        return edit();
      case 'back':
        collection = null;
        show();
        return focus();
      case 'save':
      case 'deliver':
        return mutate(op);
      case 'clear':
        if (
          confirm(
            '清除这份成果的所有本机修订和重新交付记录？此操作无法撤销，验收原件与已导出文件仍保留。',
          )
        )
          await mutate('clear');
        return;
      case 'compare':
      case 'other':
        return compare(false, i);
      case 'otherReveal':
        return compare(mode === 'proof', i, true);
      case 'proof':
        return compare(true);
      case 'pick': {
        if (picks.get(item.id)?.ref === item.ref) picks.delete(item.id);
        else {
          if (picks.size >= 24 && !picks.has(item.id)) throw Error('一次最多汇总 24 项。');
          if ([...picks.values()].some((v) => v.plan !== item.plan))
            throw Error('仅可汇总同一任务内的成果，请先移除其他任务的选择。');
          const { text, versions, ...meta } = item;
          picks.set(item.id, meta);
        }
        return show();
      }
      case 'bundle':
        return bundle([...picks.values()], true);
      case 'up':
      case 'drop': {
        const list = [...picks.values()];
        if (op === 'drop') list.splice(i, 1);
        else [list[i - 1], list[i]] = [list[i], list[i - 1]];
        picks.clear();
        for (const v of list) picks.set(v.id, v);
        return bundle(list, true);
      }
      case 'export':
        return bundle([item], false);
      case 'download':
        return download();
    }
  }
  async function run(op, i = 0) {
    if (working || !alive()) return;
    working = true;
    root.inert = true;
    try {
      await action(op, i);
    } catch (e) {
      notice(e.message);
    } finally {
      working = false;
      root.inert = false;
      if (alive()) {
        $('#oc-scope').value = scope ? 'here' : 'history';
        if ($('#oc-version')) $('#oc-version').value = item.ref;
      }
    }
  }
  root.onclick = (e) => {
    const b = e.target.closest('[data-oc]');
    if (b && !b.disabled) void run(b.dataset.oc, Number(b.dataset.i ?? 0));
  };
  root.oninput = (e) => {
    if (e.target.hasAttribute('data-path')) sets.change(e.target);
    if (e.target.id === 'pf-path' && $('#pf-ack')) {
      $('#pf-ack').checked = false;
      flow.check();
    }
  };
  root.onchange = (e) => {
    const t = e.target;
    if (t.closest('.cs')) return sets.change(t);
    if (t.id === 'pf-path') {
      $('#pf-ack').checked = false;
      flow.check();
    }
    if (t.id.startsWith('pf-')) return flow.check();
    if (t.id === 'oc-scope') void run('scope');
    else if (t.id === 'oc-version') void run('version');
    else if (t.id === 'oc-other') void run('other', Number(t.value));
    else if (t.id === 'oc-format') {
      previewFile();
      if ($('#oc-sensitive')) $('#oc-sensitive').checked = false;
      $('#oc-export-ack').checked = false;
      check();
    } else check();
  };
  $('#oc-query').onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) void run('search');
  };
  function guard(e) {
    if (alive() && (working || !ask())) {
      e.preventDefault();
      e.stopPropagation();
    }
  }
  sheet.addEventListener('cancel', guard);
  sheet.querySelector('[data-do=close]').addEventListener('click', guard);
  sheet.addEventListener('close', () => sheet.removeEventListener('cancel', guard), { once: true });
  working = true;
  root.inert = true;
  try {
    await refresh();
    if (initialSet) {
      mode = 'sets';
      await sets.detail(initialSet);
    } else if (scope && entries.length) await open(entries[0]);
    else empty();
  } catch (e) {
    notice(e.message);
  } finally {
    working = false;
    root.inert = false;
  }
}
