import { pathbar, warning } from './workbench.mjs';
import { projectMemory, memorySummary } from './memory.mjs';
import { conversation } from './conversation.mjs';
import { source } from './capabilities.mjs';

const examples = [
  ['产品更新', '为产品准备发布，包括检查代码、整理更新日志、撰写宣传文案，最后统一审核。不要实际发布。'],
  ['推广素材', '同时起草社群公告和文案，最后由文档编辑汇总成稿。'],
  ['单人任务', '为写作工具写一句面向新作者的首页文案，20 字以内。'],
];
const num = (n) => (n == null ? '待估' : n.toLocaleString('zh-CN'));
const pin = ({ id, host, hash }) => ({ id, host, hash, required: true });
const stepId = (i) => 'T' + (i + 1);
export function openPlanner({
  api,
  modal,
  h,
  sheet,
  host,
  goal,
  created,
  library = false,
  completed = null,
  onAdopt = null,
}) {
  modal(
    completed ? '任务已验收 · 记忆整理' : library ? '项目记忆与治理' : '任务工作台 · 分工预览',
    `<div class="np">
    <div class="wb-route">${library ? '' : pathbar(goal.trim() ? 1 : 0)}</div>
 <section class="pm" hidden></section>
 <div class="np-input"><div class="np-context"><strong>想完成什么？</strong><div class="pm-access"><span>${host === 'codex' ? 'Codex' : 'DSH'} · 默认本地免费</span><button type="button" data-np="memory">项目记忆</button></div></div>
 <div class="np-query"><textarea id="np-goal" rows="2" aria-label="工作目标" maxlength="300" placeholder="描述交付物和先后顺序，例如先梳理发布要点，再并行写公告和文案，最后统一审阅。">${h(goal)}</textarea>
 <button type="button" class="main" data-np="parse">生成分工</button></div>
 <p class="wb-private" role="status" hidden></p><div class="np-examples">试一试 ${examples.map(([name], i) => `<button type="button" data-np="sample" data-i="${i}">${name}</button>`).join('')}</div></div>
 <div class="cv" hidden></div><div id="np-preview"></div></div>`,
    `<div class="np-footer"><div><div id="np-status" role="status"></div><label id="mg-warning" hidden><input type="checkbox" id="mg-ack"> 已核对提醒，确认仍可将这些条目用于所选步骤</label><label id="pm-approval" hidden><input type="checkbox" id="pm-ack"> 已核对记忆内容与接收步骤，同意写入本次草稿</label><label><input type="checkbox" id="np-ack" disabled> 已核对分工和预算，本次不授权运行</label></div><div class="np-actions"><button data-np="refresh" disabled>重新试算</button><button data-np="save" class="main" disabled>创建待审草稿</button></div></div>`,
  );
  sheet.classList.add('planning-dialog');
  const root = sheet.querySelector('.np'),
    $ = (s) => sheet.querySelector(s),
    preview = $('#np-preview'),
    ack = $('#np-ack'),
    memoryAck = $('#pm-ack'),
    warningAck = $('#mg-ack'),
    shelf = $('.pm'),
    status = $('#np-status'),
    save = $('[data-np=save]'),
    refresh = $('[data-np=refresh]');
  let result,
    spec,
    selected = 0,
    dirty = false,
    edited = false,
    working = false,
    comparing = false;
  const active = () => sheet.open && root.isConnected;
  const update = (msg) => {
    const changed = spec && $('#np-goal').value.trim() !== spec.goal;
    warning($('#np-goal'), $('.wb-private'));
    if (!library) {
      const index = spec && !changed ? 1 : 0;
      const bar = $('.wb-route');
      if (bar.dataset.phase !== String(index)) {
        bar.innerHTML = pathbar(index);
        bar.dataset.phase = String(index);
      }
    }
    const blocked = comparing || working || dirty || changed || !result?.key || !shelf.hidden;
    $('#pm-approval').hidden = !result?.memorySeal;
    $('#mg-warning').hidden = !result?.reviewNeeded;
    warningAck.disabled = blocked;
    if (blocked) warningAck.checked = false;
    memoryAck.disabled = blocked || (result?.reviewNeeded && !warningAck.checked);
    if (memoryAck.disabled) memoryAck.checked = false;
    ack.disabled = blocked || (!!result?.memorySeal && !memoryAck.checked);
    if (ack.disabled) ack.checked = false;
    save.disabled = ack.disabled || !ack.checked;
    refresh.disabled = comparing || working || !spec || changed;
    save.textContent = result?.existing ? '查看既有记录' : '创建待审草稿';
    status.textContent =
      msg ??
      (comparing ? '对比中，请先采用修改或保留原方案' : null) ??
      (changed
        ? '目标已改，请重新拆解'
        : dirty
          ? '修改待试算，原估算已失效'
          : result?.problems.length
            ? result.problems[0]
            : result?.existing
              ? '已存在相同方案，将打开原记录'
              : '仅保存草稿 · 启动和自动推进须单独授权');
    preview.classList.toggle('np-dirty', dirty || !!changed);
  };
  const cv = $('.cv');
  const chat = conversation({
    el: cv,
    api,
    h,
    active,
    get: () => result,
    set(next) {
      result = next;
      spec = structuredClone(next.spec);
      selected = 0;
      dirty = false;
      edited = true;
      $('#np-goal').value = spec.goal;
      ack.checked = false;
      render();
      $('[data-np=add]').disabled = spec.steps.length >= 6;
    },
    compare(on) {
      comparing = on;
      preview.inert = on;
      $('.np-input').inert = on;
      ack.checked = false;
      update();
    },
    lock(on, msg) {
      working = on;
      root.inert = on;
      ack.checked = false;
      update(msg);
    },
  });
  const openMemory = projectMemory({
    el: shelf,
    completed,
    onAdopt,
    h,
    api,
    host,
    active,
    get: () => ($('#np-goal').value.trim() !== spec?.goal ? null : { ...result, spec }),
    leave(next) {
      if (library) {
        sheet.close();
        return;
      }
      shelf.hidden = true;
      shelf.replaceChildren();
      root.classList.remove('pm-open');
      sheet.querySelector('footer').hidden = false;
      if (next) {
        result = next;
        spec = structuredClone(next.spec);
        dirty = false;
        edited = true;
        render();
        chat.render(false);
      }
      sheet.querySelector('.content').scrollTop = 0;
      update();
    },
  });
  function memoryLabel() {
    const suggestions = result?.memoryHints;
    const count = suggestions?.counts?.[selected] ?? 0;
    $('[data-np=memory]').textContent = dirty
      ? '项目记忆'
      : suggestions?.unavailable
        ? '记忆暂不可用'
        : count
          ? '项目记忆 · 推荐 ' + count
          : suggestions?.review
            ? '项目记忆 · 待复核 ' + suggestions.review
            : '项目记忆';
  }
  function graph() {
    memoryLabel();
    const groups = new Map();
    spec.steps.forEach((step, i) => {
      const wave = dirty ? 0 : result.info[i]?.wave;
      if (!groups.has(wave)) groups.set(wave, []);
      groups.get(wave).push(i);
    });
    const title = (s) =>
      spec.steps
        .filter((_, i) => s.deps.includes(stepId(i)))
        .map((x) => x.name)
        .join('、');
    $('#np-graph').innerHTML = [...groups]
      .sort(([a], [b]) => a - b)
      .map(
        ([wave, list]) => `<section class="np-stage">
   <div class="np-stage-label">${wave ? '第 ' + wave + ' 轮' : dirty ? '待试算' : '待处理'}${list.length > 1 && wave ? '<span>可并行</span>' : ''}</div>
   <div class="np-nodes">${list
     .map((i) => {
       const s = spec.steps[i],
         m = result.members.find((x) => x.id === s.actor),
         info = result.info[i];
       return `<button type="button" data-np="step" data-i="${i}" aria-pressed="${i === selected}" title="${h(s.deps.length ? '等待 ' + title(s) : '无前序依赖')}">
       <span><b>${stepId(i)}</b> ${h(s.name || '未命名')}</span>
       <span>${h(m?.name || '请选身份')}${dirty ? '' : ' · ' + num(info.tokens) + ' tokens'}</span>
       <small>${s.deps.length ? '等待 ' + s.deps.join('、') : '无前序依赖'}${s.receiveFrom.length ? ' · 接收 ' + s.receiveFrom.join('、') : ''}</small>${!dirty && info.extensions.length ? '<small>已绑定 ' + info.extensions.length + ' 项能力</small>' : ''}</button>`;
     })
     .join('')}</div></section>`,
      )
      .join('');
  }
  function inspector() {
    const i = selected,
      s = spec.steps[i],
      info = result.info[i];
    const same = s.actor === result.spec.steps[i]?.actor && s.name === result.spec.steps[i]?.name;
    const candidates = same ? info.candidates : [];
    const base = same ? info.extensions.slice(0, info.baseCount) : [];
    const chosen = s.extra
      .filter((x) => !candidates.some((m) => m.id === x.id))
      .map((x) => info?.extensions.find((m) => m.id === x.id) ?? x);
    const caps = [...base, ...chosen, ...candidates];
    $('#np-detail').innerHTML =
      `<div class="np-context"><strong>${stepId(i)} · 分工细节</strong><button type="button" data-np="remove" ${spec.steps.length < 2 ? 'disabled' : ''}>移除此步</button></div>
   <div class="np-fields"><label>步骤名称<input maxlength="50" id="np-name" data-edit="name" value="${h(s.name)}"></label>
   <label>负责人<select id="np-actor" data-edit="actor"><option value="">请指定身份</option>${result.members.map((m) => `<option value="${h(m.id)}" ${s.actor === m.id ? 'selected' : ''}>${h(m.name)}${m.custom ? ' · 项目' : ''}</option>`).join('')}</select></label></div>
   <div class="np-route">${same ? `<b>${h(info.route?.model ?? '无可用模型')} · ${h(info.route?.effort)}</b> ${h(info.why)}` : '重新试算后显示身份路线与可用能力'}</div>
   <label>本步要求<textarea rows="3" data-edit="instruction" id="np-instruction" maxlength="800">${h(s.instruction)}</textarea></label>
   <label>补充验收标准<input id="np-acceptance" data-edit="acceptance" maxlength="400" placeholder="默认沿用身份标准" value="${h(s.acceptance)}"></label>
   ${same ? `<small>${h(info.delivery)} · ${h(info.acceptance)}</small>` : ''}
   ${
     i
       ? `<div class="np-handoff"><b>前序交接</b><small>不等待时可并行，只接收已验收的正文</small>${spec.steps
           .slice(0, i)
           .map((step, j) => {
             const id = stepId(j);
             return `<label><span>${id} · ${h(step.name)}</span><select data-from="${id}" aria-label="${id} 交接方式"><option value="none">不等待</option><option value="wait" ${s.deps.includes(id) ? 'selected' : ''}>只等待验收</option><option value="carry" ${s.receiveFrom.includes(id) ? 'selected' : ''}>等待并接收</option></select></label>`;
           })
           .join('')}</div>`
       : ''
   }
   <div class="np-caps"><b>插件与 Skill</b> <small>额外勾选仅限本步，确认前可查看内容</small>
   ${
     caps
       .map(
         (x, j) => `<div class="np-cap">
   <label><input type="checkbox" data-extra="${j}" ${j < base.length ? 'checked disabled' : s.extra.some((p) => p.id === x.id) ? 'checked' : ''}><span>${h(x.name ?? '能力已变化')} · ${x.kind === 'skill' ? 'Skill' : '检查插件'}<small>${h(source(x))} · ${x.skipped ? '缺失' : j < base.length ? '身份绑定' + (x.required ? ' · 必需' : ' · 可选') : h(x.reason ?? '本步附加')}</small></span></label>
   ${x.skipped ? '' : `<button type="button" data-np="inspect" data-i="${j}">查看</button>`}</div>`,
       )
       .join('') || '<small>当前没有匹配项</small>'
   }</div>`;
    $('#np-detail').caps = caps;
  }
  function render() {
    warningAck.checked = false;
    memoryAck.checked = false;
    const f = result.forecast;
    const field = (label, k, n, max) =>
      `<label>${label}<input type="number" min="1" max="${max}" placeholder="未设置" data-limit="${k}" value="${h(n)}"></label>`;
    preview.innerHTML = `${memorySummary(h, result)}<div class="np-summary"><div><small>分工</small><strong>${spec.steps.length} 步 · ${new Set(spec.steps.map((x) => x.actor).filter(Boolean)).size} 个身份</strong></div>
 <div><small>${f.requests == null ? '预计启动' : '预计启动 / 请求'}</small><strong>${num(f.starts)}${f.requests == null ? ' 次' : ' / ' + num(f.requests)}</strong></div>
 <div><small>预计 Token</small><strong>${num(f.tokens)}</strong></div>
 <div><small>Token 预估上沿</small><strong>${num(f.high)}</strong></div></div>
 ${result.problems.length || result.notices.length ? `<div class="np-note">${[...result.problems, ...result.notices].map(h).join('　·　')}</div>` : ''}
 <div class="np-grid"><div class="np-left">
 <section class="np-card"><div class="np-context"><strong>执行顺序</strong><button type="button" data-np="add">＋ 添加步骤</button></div>
 <div id="np-graph"></div></section>
 <section class="np-card"><div class="np-context"><strong>预算与并发</strong><small>${result.live ? '真实宿主' : '模拟环境'}</small></div>
 <div class="np-limits">${field('并发上限', 'maxParallel', spec.maxParallel, 6)}${field('启动上限', 'startLimit', spec.budget.startLimit, 100000)}${field('Token 暂停线', 'tokenLine', spec.budget.tokenLine, 1e10)}
 ${spec.requestLimit ? field('每步请求', 'requestLimit', spec.requestLimit, 32) + field('总请求上限', 'total', spec.budget.requestLimit, 100000) : ''}</div>
 <small>${spec.requestLimit ? '不自动重试。' : '请求数未知。'}Token 按预估值判断暂停，实际可能超出。未设费率，金额未知。草稿内可补充费率。</small></section>
 </div><section id="np-detail" class="np-card"></section></div>`;
    graph();
    inspector();
    update();
  }
  function invalidate() {
    chat.changed();
    edited = true;
    dirty = true;
    update();
    graph();
    $('[data-np=add]').disabled = spec.steps.length >= 6;
  }
  function change(e) {
    if (!active() || working) return;
    const el = e.target,
      { edit, from, extra, limit } = el.dataset;
    if (cv.contains(el) || shelf.contains(el)) return;
    if (el.id === 'np-goal') {
      if (result) {
        chat.changed();
        if (el.value.trim() === spec.goal && !dirty) chat.render(false);
      }
      ack.checked = false;
      return update();
    }
    if (!spec) return;
    const s = spec.steps[selected];
    if (edit) {
      s[edit] = el.value;
      if (edit === 'actor') {
        s.extra = [];
        delete s.memory;
        inspector();
      }
    } else if (from) {
      s.deps = s.deps.filter((x) => x !== from);
      s.receiveFrom = s.receiveFrom.filter((x) => x !== from);
      if (el.value !== 'none') s.deps.push(from);
      if (el.value === 'carry') s.receiveFrom.push(from);
    } else if (extra !== undefined) {
      const x = $('#np-detail').caps[Number(extra)];
      s.extra = s.extra.filter((r) => r.id !== x.id);
      if (el.checked) s.extra.push(pin(x));
    } else if (limit) {
      const value = el.valueAsNumber;
      if (limit === 'maxParallel' || limit === 'requestLimit') spec[limit] = value;
      else {
        const k = limit === 'total' ? 'requestLimit' : limit;
        if (!el.value && k !== 'startLimit') delete spec.budget[k];
        else spec.budget[k] = value;
      }
    } else return;
    invalidate();
  }
  async function action(op, index, button) {
    if (!active() || working) return;
    if (op === 'memory') {
      if (comparing || !shelf.hidden) return;
      working = true;
      root.inert = true;
      update('正在打开本地记忆…');
      try {
        await openMemory(selected);
        if (!active()) return;
        shelf.hidden = false;
        sheet.querySelector('footer').hidden = true;
        root.classList.add('pm-open');
        sheet.querySelector('.content').scrollTop = 0;
      } catch (err) {
        if (active()) update(err.message);
      } finally {
        working = false;
        root.inert = false;
        if (active() && !shelf.hidden) update();
      }
      return;
    }
    if (op === 'sample') {
      $('#np-goal').value = examples[index][1];
      if (result) chat.changed();
      ack.checked = false;
      update();
      $('#np-goal').focus();
      return;
    }
    if (op === 'step') {
      selected = index;
      graph();
      inspector();
      if (innerWidth <= 760) $('#np-detail').scrollIntoView({ block: 'start' });
      return;
    }
    if (op === 'add' || op === 'remove') {
      if (op === 'add' && spec.steps.length < 6) {
        selected = spec.steps.length;
        spec.steps.push({
          actor: '',
          name: '新增步骤',
          instruction: '',
          acceptance: '',
          extra: [],
          deps: [],
          receiveFrom: [],
        });
      } else if (op === 'remove' && spec.steps.length > 1) {
        const old = spec.steps.slice(),
          removed = old[selected];
        spec.steps.splice(selected, 1);
        for (const s of spec.steps)
          for (const k of ['deps', 'receiveFrom'])
            s[k] = s[k]
              .map((x) => old[Number(x.slice(1)) - 1])
              .filter((x) => x !== removed)
              .map((x) => stepId(spec.steps.indexOf(x)));
        selected = Math.min(selected, spec.steps.length - 1);
      } else return;
      invalidate();
      inspector();
      $('#np-name').focus();
      return;
    }
    if (op === 'inspect') {
      const box = button.parentElement,
        old = box.querySelector('pre');
      if (old) {
        old.remove();
        button.textContent = '查看';
        return;
      }
      const x = $('#np-detail').caps[index];
      button.disabled = true;
      try {
        const v = await api('extensionPreview', { spec: pin(x) }),
          p = document.createElement('pre');
        p.textContent = v.body ?? JSON.stringify(v.rules, null, 2);
        box.append(p);
        button.textContent = '收起';
      } catch (e) {
        if (active()) update(e.message);
      } finally {
        button.disabled = false;
      }
      return;
    }
    if (op === 'save' && save.disabled) return;
    const goal = $('#np-goal').value.trim();
    if (!goal) {
      $('#np-goal').focus();
      return update('请先描述要完成的任务');
    }
    if (op === 'parse' && spec && edited && !confirm('重新拆解将替换已编辑的步骤，继续吗？')) return;
    const warning = warningAck.checked;
    const memorySeal = memoryAck.checked ? result?.memorySeal : undefined;
    working = true;
    root.inert = true;
    update(op === 'save' ? '核对身份与能力版本…' : '正在匹配本机能力并试算预算…');
    let message;
    try {
      if (op === 'save') {
        const id = await api('savePlanned', {
          key: result.key,
          ack: true,
          memorySeal,
          warningAck: warning,
        });
        if (active()) await created(id);
        return;
      }
      const next = await api(
        'previewPlan',
        op === 'refresh' ? { spec, rescan: true } : { spec: { goal, host } },
      );
      if (!active()) return;
      result = next;
      spec = structuredClone(next.spec);
      dirty = false;
      ack.checked = false;
      if (op === 'parse') {
        selected = 0;
        edited = false;
      }
      render();
      cv.hidden = false;
      chat.render(op === 'parse');
      $('[data-np=add]').disabled = spec.steps.length >= 6;
    } catch (e) {
      message = e.message;
      if (spec) {
        dirty = true;
        chat.changed();
      }
    } finally {
      working = false;
      root.inert = false;
      if (active()) update(message);
    }
  }
  warningAck.onchange = () => update();
  memoryAck.onchange = () => update();
  ack.onchange = () => update();
  root.oninput = change;
  const click = (e) => {
    const b = e.target.closest('button[data-np]');
    if (b && !b.disabled) void action(b.dataset.np, Number(b.dataset.i), b);
  };
  root.onclick = click;
  $('.np-footer').onclick = click;
  if (library) void action('memory');
  else if (goal.trim()) void action('parse');
  else {
    $('#np-goal').focus();
    update('填入目标，或点选一个示例');
  }
}
