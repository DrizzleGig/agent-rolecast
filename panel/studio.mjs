import { capabilityPicker } from './capabilities.mjs';

const svg = (d) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
const signs = {
  writer: 'M5 19l4-1L21 6l-4-4L5 14z M14 5l4 4M4 22h15',
  editor: 'M5 3h10l4 4v14H5zM14 3v6h5M9 13h6M9 17h4',
  engineer: 'M7 6l-5 6 5 6M17 6l5 6-5 6M14 4l-4 16',
  reviewer: 'M18 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0M16 15l5 6M8 10l2 2 4-4',
  outreach: 'M3 10l5-1 11-5v15L8 14l-5-1z M6 14l2 6h3l-2-5 M8 9v5',
};
const refOf = (r) => r.id + '@' + r.revision;
const lines = (s) =>
  s
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean);
const hostName = { codex: 'Codex', dsh: 'DSH' };
const stages = ['身份设定', '模型与能力', '工作流程', '交付验收'];
const arrow = (up) => svg(up ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6');
const emptyStep = () => ({ name: '', instruction: '', acceptance: '', carry: true });
export async function openStudio({
  api,
  modal,
  sheet,
  h,
  catalog,
  id,
  preferredHost,
  checkDelivery,
  done,
}) {
  const data = await api('studioList');
  const hosts = catalog.host ? [catalog.host] : ['codex', 'dsh'];
  const first = catalog.host ?? preferredHost ?? 'codex';
  const list = data.items.filter((r) => !r.archived);
  const initial = list.find((x) => refOf(x) === id) ?? list[0];
  let original,
    base,
    steps,
    pickers,
    working = false,
    dirty = false,
    tab = 0,
    activeHost = first;
  const command = (act, text, extra = '') =>
    `<button type="button" data-studio="${act}" ${extra}>${text}</button>`;
  const item = (r) =>
    command(
      'choose',
      `${svg(signs[r.studio.template])}<span>${h(r.card.name)}<small>v${r.revision} · ${r.studio.steps.length} 步</small></span>`,
      `data-ref="${h(refOf(r))}"`,
    );
  modal(
    '身份工作室',
    `<div class="ws">
 <nav class="ws-library" aria-label="身份目录"><div class="ws-side-title"><b>项目身份</b><small>${list.length}</small></div>
 ${command('new', svg('M12 5v14M5 12h14') + '新建身份', 'class="ws-new"')}
 ${list.map(item).join('')}
 <div class="ws-side-title"><b>从模板创建</b></div>
 ${data.templates.map((t) => command('preset', svg(signs[t.id]) + h(t.card.name), `data-template="${t.id}"`)).join('')}
 ${
   data.items.some((x) => x.archived)
     ? '<details><summary>已归档</summary>' +
       data.items
         .filter((r) => r.archived)
         .map(item)
         .join('') +
       '</details>'
     : ''
 }
 </nav><main class="ws-main"></main></div>`,
    `<div class="ws-status" role="status"></div>${command('next', '下一步')}${command('save', '保存并使用', 'class="main"')}`,
  );
  sheet.classList.add('studio-dialog');
  const $ = (q) => sheet.querySelector(q),
    all = (q) => [...sheet.querySelectorAll(q)];
  const root = $('.ws-main');
  const value = (k) => $('#ws-' + k).value.trim();
  const notify = (message, error = false) => {
    const p = $('.ws-status');
    p.textContent = message;
    p.classList.toggle('bad', error);
  };
  const field = (k, label, val = '', max = 120, rows = 0, hint = '') =>
    `<label for="ws-${k}">${label}${rows ? `<textarea id="ws-${k}" rows="${rows}" maxlength="${max}" placeholder="${h(hint)}">${h(val)}</textarea>` : `<input id="ws-${k}" maxlength="${max}" placeholder="${h(hint)}" value="${h(val)}">`}</label>`;
  function show(n) {
    tab = n;
    for (const [i, p] of all('[data-ws-view]').entries()) p.hidden = i !== tab;
    for (const [i, p] of all('[data-ws-tab]').entries())
      p.setAttribute('aria-selected', String(i === tab));
    $('[data-studio=next]').hidden = tab === 3;
    $('.content').scrollTop = 0;
    root.scrollTop = 0;
  }
  function drawSteps() {
    $('#ws-steps').innerHTML = steps
      .map(
        (s, i) => `<article data-stage="${i}">
   <div class="ws-step-head"><span>${String(i + 1).padStart(2, '0')}</span>
   <input aria-label="第 ${i + 1} 步名称" data-key="name" maxlength="50" value="${h(s.name)}" placeholder="阶段名称">
   ${i === steps.length - 1 ? '<small>最终交付</small>' : ''}
   ${[
     ['up', '上移', arrow(true), i === 0],
     ['down', '下移', arrow(false), i === steps.length - 1],
     ['remove', '删除', svg('M4 7h16M9 4h6M7 7l1 14h8l1-14M10 10v7M14 10v7'), steps.length === 1],
   ]
     .map(([key, label, icon, disabled]) =>
       command(
         key,
         icon,
         `aria-label="${label}第 ${i + 1} 步" title="${label}" ${disabled ? 'disabled' : ''}`,
       ),
     )
     .join('')}</div>
   <textarea data-key="instruction" rows="2" aria-label="第 ${i + 1} 步要求" placeholder="这一步具体做什么？" maxlength="800">${h(s.instruction)}</textarea>
   <input data-key="acceptance" aria-label="第 ${i + 1} 步验收" maxlength="400" value="${h(s.acceptance)}" placeholder="${i === steps.length - 1 ? '补充要求，默认沿用最终验收标准' : '本步验收要求，留空由负责人判断'}">
   ${i ? `<label class="ws-check"><input data-key="carry" type="checkbox" ${s.carry ? 'checked' : ''}>接收上一步已验收的正文</label>` : ''}</article>`,
      )
      .join('');
    $('[data-studio=add]').disabled = steps.length >= 6;
    sync();
  }
  function sync() {
    $('#ws-caption').textContent = value('name') || '未命名身份';
    $('#ws-meta').textContent = steps.length + ' 步 · 每步独立验收';
    $('#ws-count').textContent = '共 ' + steps.length + ' 步，全部启动将派遣 ' + steps.length + ' 次';
  }
  const selectOptions = (items, chosen) =>
    [...new Set([...items, chosen].filter(Boolean))]
      .map(
        (x) =>
          `<option value="${h(x)}" ${x === chosen ? 'selected' : ''}>${h(x)}${items.includes(x) ? '' : '（不可用）'}</option>`,
      )
      .join('');
  function effort(host, selected) {
    const choices = data.models[host].find((m) => m.model === value(host + '-model'))?.efforts ?? [];
    const control = $('#ws-' + host + '-effort');
    control.innerHTML = selectOptions(choices, selected ?? choices[0]);
    $('#ws-' + host + '-alert').textContent = choices.includes(control.value)
      ? ''
      : '当前入口不支持此组合，请重新选择。';
  }
  function setHost(host) {
    activeHost = host;
    for (const p of all('[data-ws-host]')) p.hidden = p.dataset.wsHost !== host;
    for (const b of all('[data-host-tab]'))
      b.setAttribute('aria-pressed', String(b.dataset.hostTab === host));
  }
  function render(record, template = 'writer', blank = false, copy = false) {
    original = copy ? null : record;
    base = data.templates.find((x) => x.id === (record?.studio.template ?? template));
    const c = structuredClone(record?.card ?? base.card);
    const d = c.delivery;
    steps = structuredClone(
      record?.studio.steps ?? [
        {
          name: '提交成稿',
          instruction: '按任务描述和交付标准完成最终稿。',
          acceptance: '',
          carry: false,
        },
      ],
    );
    const archived = !!original?.archived;
    const name = record ? c.name + (copy ? ' 副本' : '') : blank ? '' : '我的' + c.name;
    const foreign = hosts.length === 1 ? (hosts[0] === 'codex' ? 'dsh' : 'codex') : null;
    if (copy && foreign) {
      c.policy.routes[foreign] = base.card.policy.routes[foreign];
      c.bindings = c.bindings?.filter((x) => x.host !== foreign);
    }
    root.innerHTML = `<div class="ws-banner"><div class="ws-mark">${svg(signs[base.id])}</div>
    <div><small>${original ? (archived ? '已归档' : '项目身份') + ' · v' + original.revision : '新身份 · ' + h(base.card.name) + '模板'}</small><h3 id="ws-caption"></h3><span id="ws-meta"></span></div>
    <div class="ws-manage">${original && !archived ? command('copy', '复制') : ''}${original ? command('archive', archived ? '恢复' : '归档') : ''}</div></div>
    <div class="ws-tabs" role="tablist">${stages.map((s, i) => command('tab', s, `role="tab" data-ws-tab="${i}"`)).join('')}</div>
    <fieldset ${archived ? 'disabled' : ''}>
    <section data-ws-view>
      <div class="ws-grid">${field('name', '身份名称', name, 60, 0, '例如，品牌主笔')}${field('keywords', '自动匹配词', (record?.studio.keywords ?? []).join('，'), 340, 0, '例如，品牌故事，产品标语')}</div>
      <small>任务里出现身份名称或匹配词时会推荐这个身份。用逗号分隔多个词。</small>
      ${field('duty', '主要职责', blank ? '' : c.duty, 1150, 3, '这个身份负责哪些问题？')}
      <div class="ws-grid">${field('audience', '服务对象', c.audience, 240, 0, '例如，首次使用产品的作者')}${field('style', '表达风格', c.style, 400, 0, '例如，简练、温和、避免夸张')}</div>
      ${field('exclusions', '工作边界', c.exclusions, 600, 2)}
      ${original ? `<small class="ws-ref">项目引用　${h(refOf(original))}</small>` : ''}
    </section>
    <section data-ws-view hidden>
      <div class="row spread"><div class="ws-hosts">${hosts.map((host) => command('host', hostName[host], `data-host-tab="${host}"`)).join('')}</div><small>${catalog.live ? '当前宿主可用组合' : '模拟目录 · 真实启动时重新核对'}</small></div>
      ${hosts
        .map(
          (host) => `<div data-ws-host="${host}"><div class="ws-grid">
      <label>模型<select id="ws-${host}-model">${selectOptions(
        data.models[host].map((m) => m.model),
        c.policy.routes[host].model,
      )}</select></label>
      <label>思考档位<select id="ws-${host}-effort"></select></label></div><small id="ws-${host}-alert" class="bad"></small>
      <section class="capabilities"></section></div>`,
        )
        .join('')}
      <p class="ws-tip">工作流程各步使用所选模型和档位。插件与 Skill 只用于最后一步。${foreign ? '另一宿主沿用已存设置或模板默认值，切换到对应面板可编辑。' : ''}只在一侧绑定能力时，另一宿主需先配置自己的绑定。</p>
    </section>
    <section data-ws-view hidden>
      <div class="row spread"><b id="ws-count"></b>${command('add', svg('M5 12h14M12 5v14') + '添加步骤')}</div>
      <small>依序执行。上一项验收后手动启动下一项。取消接收只保留先后顺序。</small>
      <div id="ws-steps"></div>
    </section>
    <section data-ws-view hidden>
      ${field('deliverable', '最终交付物', blank ? '' : c.deliverable, 500)}
      ${field('acceptance', '人工验收标准', blank ? '' : c.acceptance, 1500, 2)}
      <div class="row spread"><b>正文自动检查</b><small>留空表示不限制</small></div>
      <div class="ws-grid">${field('min', '最少字数', d?.minChars, 6)}${field('max', '最多字数', d?.maxChars, 6)}</div>
      <div class="ws-grid">${field('required', '必须包含', d?.required?.join('\n'), 16000, 2, '每行一项')}${field('forbidden', '禁止出现', d?.forbidden?.join('\n'), 16000, 2, '每行一项')}</div>
      <label class="ws-check"><input id="ws-no-links" type="checkbox" ${d?.noLinks ? 'checked' : ''}>不允许链接</label>
      <details><summary>用样稿试验自动检查</summary>${field('sample', '测试正文', '', 8192, 2)}${command('test', '仅在本机检查')}<p role="status" id="ws-result"></p></details>
    </section></fieldset>`;
    for (const node of all('.ws .ws-library button'))
      node.setAttribute(
        'aria-pressed',
        String(
          original
            ? node.dataset.ref === refOf(original)
            : blank
              ? node.dataset.studio === 'new'
              : node.dataset.template === base.id,
        ),
      );
    pickers = {};
    for (const host of hosts) {
      effort(host, c.policy.routes[host].effort);
      const picker = capabilityPicker({
        api,
        h,
        catalog,
        studio: true,
        initial: record
          ? (c.bindings ?? []).filter((x) => x.host === host)
          : (catalog.extensionDefaults?.[host]?.[base.id] ?? []),
      });
      picker.paint($('[data-ws-host="' + host + '"] .capabilities'), host, base);
      pickers[host] = picker;
    }
    setHost(activeHost);
    drawSteps();
    show(0);
    $('[data-studio=save]').disabled = archived;
    dirty = false;
    notify(
      archived
        ? '恢复后可重新编辑和使用。'
        : original
          ? '保存将创建新版本，已创建的任务保持原样。'
          : '仅保存在当前项目，不会启动任务。',
    );
  }
  function rule() {
    const delivery = { format: 'text' };
    for (const k of ['min', 'max'])
      if (value(k)) {
        if (!/^[1-9]\d*$/.test(value(k))) throw Error('字数请填写正整数。');
        delivery[k + 'Chars'] = Number(value(k));
      }
    for (const k of ['required', 'forbidden']) if (value(k)) delivery[k] = lines(value(k));
    if ($('#ws-no-links').checked) delivery.noLinks = true;
    if (delivery.required?.some((x) => delivery.forbidden?.some((y) => x.includes(y))))
      throw Error('必含内容与禁止内容有冲突。');
    return delivery;
  }
  function collect() {
    const card = structuredClone(original?.card ?? base.card);
    for (const k of ['name', 'duty', 'audience', 'style', 'exclusions', 'deliverable', 'acceptance']) {
      if (value(k)) card[k] = value(k);
      else if (['name', 'duty', 'deliverable', 'acceptance'].includes(k)) {
        show(['name', 'duty'].includes(k) ? 0 : 3);
        $('#ws-' + k).focus();
        throw Error('请填写身份名称、职责、交付物和验收标准。');
      } else delete card[k];
    }
    for (const host of hosts)
      card.policy.routes[host] = { model: value(host + '-model'), effort: value(host + '-effort') };
    const pins = [
      ...(original?.card.bindings ?? []).filter((p) => !hosts.includes(p.host)),
      ...hosts.flatMap((x) => pickers[x].pins()),
    ];
    if (pins.length) card.bindings = pins;
    else delete card.bindings;
    const incomplete = steps.findIndex((s) => !s.name.trim() || !s.instruction.trim());
    if (incomplete !== -1) {
      show(2);
      throw Error('请补全第 ' + (incomplete + 1) + ' 步的名称与要求。');
    }
    try {
      card.delivery = rule();
      checkDelivery(card.delivery, '测试');
    } catch (err) {
      show(3);
      throw err;
    }
    return {
      ref: original ? refOf(original) : null,
      card,
      studio: {
        template: base.id,
        steps,
        keywords: value('keywords')
          .split(/[,，、\n]/)
          .map((x) => x.trim())
          .filter(Boolean),
      },
    };
  }
  function input(e) {
    if (!e.target.matches('textarea,input,select')) return;
    if (e.target.id !== 'ws-sample' && !e.target.closest('.cap-filters')) dirty = true;
    const stage = e.target.closest('[data-stage]');
    if (stage && e.target.dataset.key)
      steps[Number(stage.dataset.stage)][e.target.dataset.key] =
        e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    if (e.target.id === 'ws-name') sync();
    for (const host of hosts) if (e.target.id === 'ws-' + host + '-model') effort(host);
    if (e.target.closest('[data-ws-view]') && $('#ws-result')) $('#ws-result').textContent = '';
  }
  function guard(e) {
    if (e.type === 'click' && !e.target.closest('[data-do=close]')) return;
    if (working || (dirty && !confirm('当前改动尚未保存，确定关闭工作室吗？'))) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }
  const close = () => {
    sheet.removeEventListener('click', click);
    sheet.removeEventListener('input', input);
    sheet.removeEventListener('click', guard, true);
    sheet.removeEventListener('cancel', guard);
    sheet.removeEventListener('close', cleanup);
  };
  async function click(e) {
    if (e.target.closest('[data-cap-action=clear],[data-cap-action=remove]')) dirty = true;
    const b = e.target.closest('button[data-studio]');
    if (!b || working) return;
    const action = b.dataset.studio;
    const stage = b.closest('[data-stage]');
    const i = Number(stage?.dataset.stage);
    if (
      dirty &&
      ['new', 'preset', 'choose', 'copy', 'archive'].includes(action) &&
      !confirm('当前改动尚未保存，确定放弃这次修改吗？')
    )
      return;
    try {
      switch (action) {
        case 'tab':
          return show(Number(b.dataset.wsTab));
        case 'next':
          return show(Math.min(3, tab + 1));
        case 'host':
          return setHost(b.dataset.hostTab);
        case 'choose':
          return render(data.items.find((r) => refOf(r) === b.dataset.ref));
        case 'new':
          return render(null, 'writer', true);
        case 'copy':
          return render(original, base.id, false, true);
        case 'preset':
          return render(null, b.dataset.template);
        case 'add':
          steps.push(emptyStep());
          break;
        case 'remove':
          steps.splice(i, 1);
          break;
        case 'up':
        case 'down': {
          const to = i + (action === 'up' ? -1 : 1);
          [steps[to], steps[i]] = [steps[i], steps[to]];
          break;
        }
        case 'test': {
          const result = checkDelivery(rule(), value('sample'));
          const verdict = $('#ws-result');
          verdict.textContent = result.ok ? '自动检查通过' : result.errors.join('。');
          verdict.classList.toggle('bad', !result.ok);
          verdict.scrollIntoView({ block: 'nearest' });
          return;
        }
        case 'archive':
        case 'save': {
          const archive = action === 'archive';
          if (
            archive &&
            !confirm(
              original.archived
                ? '恢复这个身份？'
                : '归档后不能用于新任务，已有草稿和记录仍会保留。确定归档吗？',
            )
          )
            return;
          const spec = archive ? { ref: refOf(original), archived: !original.archived } : collect();
          working = true;
          sheet.setAttribute('aria-busy', 'true');
          b.disabled = true;
          notify('正在核对版本与能力…');
          const ref = await api(archive ? 'archiveStudio' : 'saveStudio', { spec });
          close();
          await done(archive && !original.archived ? null : ref);
          return;
        }
      }
      dirty = true;
      drawSteps();
      if (action === 'add') all('[data-key=name]').at(-1).focus();
      if (action === 'up' || action === 'down') {
        const at = i + (action === 'up' ? -1 : 1);
        const target = all('[data-stage]')[at];
        target.querySelector('[data-key=name]').focus({ preventScroll: true });
        target.scrollIntoView({ block: 'nearest' });
      }
    } catch (err) {
      if (['ROUTE', 'EXTENSION_CHANGED'].includes(err.code)) show(1);
      notify(err.message, true);
    } finally {
      if (working) {
        working = false;
        sheet.removeAttribute('aria-busy');
        b.disabled = false;
      }
    }
  }
  render(initial);
  sheet.addEventListener('click', guard, true);
  sheet.addEventListener('cancel', guard);
  sheet.addEventListener('input', input);
  sheet.addEventListener('click', click);
  // A previous dialog's queued close event may arrive after showModal().
  const cleanup = () => {
    if (sheet.open && sheet.classList.contains('studio-dialog')) return;
    close();
  };
  sheet.addEventListener('close', cleanup);
}
