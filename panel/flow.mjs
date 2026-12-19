const phases = { preparation: '准备', operation: '操作', rework: '返工', acceptance: '验收' };
const secs = (n) =>
  Number.isFinite(n)
    ? n < 60
      ? Number(n.toFixed(2)) + ' 秒'
      : Math.floor(n / 60) + ' 分 ' + Number((n % 60).toFixed(1)) + ' 秒'
    : '未记录';
const units = (n) => (Number.isFinite(n) ? Number(n.toFixed(7)) : '未知');
const modes = {
  full: '独立线程 · 完整交接',
  excerpt: '独立线程 · 选行交接',
  keep: '短时保留首轮',
  reuse: '沿用已验收线程',
};
const bytes = (s) => new TextEncoder().encode(s).length;
export function flowUI({ $, btn, h, kv, opts, modal, note, tag, api, tip, current, render }) {
  let active = null,
    activity = 0,
    updating = false;
  function redraw() {
    const box = $('#timer-now');
    if (!box) return;
    box.textContent = active
      ? '正在记录' +
        phases[active.phase] +
        ' · ' +
        secs((active.ms + Math.max(0, Date.now() - active.synced)) / 1000)
      : '分开记录操作、返工和验收';
  }
  const clock = (x, action) => api('clock', { id: x.plan, rev: x.revision, spec: { key: x.id, action } });
  async function stop() {
    const saved = active ?? current()?.timing.active;
    if (!saved) return;
    active = null;
    await clock(saved, 'pause');
    const plan = current();
    if (plan?.id === saved.plan) {
      const v = await api('view', { id: plan.id });
      if (current() === plan) {
        plan.timing = v.timing;
        render();
      }
    }
  }
  function autoStop() {
    if (active) void stop().catch(() => tip('计时中断，请刷新记录。'));
  }
  for (const type of ['pointerdown', 'keydown', 'wheel', 'input', 'scroll'])
    document.addEventListener(
      type,
      () => {
        activity = Date.now();
      },
      { passive: true, capture: true },
    );
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) autoStop();
  });
  window.addEventListener('pagehide', autoStop);
  window.addEventListener('blur', autoStop);
  setInterval(async () => {
    const x = active;
    if (!x || updating) return;
    if (
      document.hidden ||
      current()?.id !== x.plan ||
      current()?.revision !== x.revision ||
      Date.now() - activity > 60000
    )
      return autoStop();
    redraw();
    if (Date.now() - x.synced < 8000) return;
    updating = true;
    try {
      const y = await clock(x, 'pulse');
      if (active === x) {
        if (y.active) active = { ...y, synced: Date.now() };
        else {
          active = null;
          tip('计时已暂停，请刷新记录。');
        }
      }
    } catch {
      if (active === x) {
        active = null;
        tip('心跳中断，计时已暂停。');
      }
    } finally {
      updating = false;
    }
  }, 1000);
  function badge(plan) {
    const on = active ?? plan.timing.active;
    return `<section class="card panel"><h3>人工时间</h3><p class="sub" id="timer-now">${on ? '正在记录' + phases[on.phase] + ' · ' + secs(on.ms / 1000) : '准备、操作、返工与验收合计 · ' + secs(plan.timing.summary.loggedSeconds)}</p>${on ? btn('stopClock', '暂停计时', 'big') : btn('timeEditor', '计时或补录', 'big')}</section>`;
  }
  const markLabels = {
    idle: '未开始',
    received: '已收到材料',
    away: '离席中',
    back: '已返回',
    finished: '已结束',
    stopped: '记录已停止',
  };
  function boundaries(plan) {
    const marker = plan.timing.marker;
    const open = marker === 'received' || marker === 'back';
    const done = plan.rows.every((x) => x.state === 'accepted');
    const options =
      marker === 'idle'
        ? [['received', '收到材料']]
        : marker === 'away'
          ? [['back', '记录返回']]
          : open
            ? [['away', '开始离席'], done ? ['finished', '记录验收结束'] : ['stopped', '记录停止时间']]
            : [];
    return (
      '<section class="stack"><h3>整份交付计时 · ' +
      markLabels[marker] +
      '</h3>' +
      note(
        '可选，默认关闭。按下按钮记录当前时点，离席需成对记录。仅供统计，不会启动、停止或批准任务。',
        'hint',
      ) +
      (open
        ? '<label><input type="checkbox" id="full-time">结束时确认全部人工时段均已记录</label>'
        : '') +
      '<div class="row">' +
      options.map(([id, name]) => btn('markTime', name, '', id)).join('') +
      '</div></section>'
    );
  }
  async function mark(plan, phase) {
    const spec = { action: 'mark', phase, key: $('#time-type').dataset.key };
    if (['finished', 'stopped'].includes(phase)) spec.complete = $('#full-time').checked;
    await api('clock', { id: plan.id, rev: plan.revision, spec });
  }
  function editTime(plan) {
    modal(
      '人工时间',
      `<div class="fields">
      <label>工作项<select id="time-task">${opts([['', '方案整体'], ...plan.rows.map((x) => [x.id, x.id + ' · ' + x.title])], '')}</select></label>
      <label>类别<select id="time-type">${opts(Object.entries(phases), 'operation')}</select></label>
      <label class="full">离开面板期间的用时（秒）<input id="time-value" type="number" min="1" max="86400" step="1" placeholder="仅补录时填写"></label></div>` +
        note(
          '开始后手动暂停。页面隐藏、跨版本或超过 60 秒无操作时自动暂停。中断仅保留已记录区间。补录时请排除已计时部分，不记录按键内容。',
          'hint',
        ) +
        boundaries(plan),
      btn('logTime', '仅补录本段') + btn('startClock', '开始计时', 'main'),
    );
    $('#time-type').dataset.key = crypto.randomUUID();
  }
  async function begin(plan, log) {
    const seconds = $('#time-value').value;
    if (!log && seconds) throw Error('已填写时长，请选择仅补录或清空时长。');
    const spec = {
      action: log ? 'log' : 'begin',
      key: $('#time-type').dataset.key,
      phase: $('#time-type').value,
      task: $('#time-task').value || null,
      ...(log ? { seconds: Number(seconds) } : {}),
    };
    const result = await api('clock', { id: plan.id, rev: plan.revision, spec });
    if (result.active) {
      active = { ...result, synced: Date.now() };
      activity = Date.now();
    }
  }
  function stats(plan) {
    const t = plan.timing,
      s = t.summary,
      m = s.model,
      d = s.handoff;
    const line = (x) =>
      Object.entries(x.human)
        .map(([k, n]) => phases[k] + ' ' + secs(n))
        .join('　');
    return `<section class="card panel stack"><h3>人工时间与交接</h3>
    <div class="total">${Object.entries(s.human)
      .map(([k, v]) => `<div><b>${secs(v)}</b><small>${phases[k]}</small></div>`)
      .join('')}</div>
    ${kv({
      已记录: secs(s.loggedSeconds) + ' · ' + s.segments + ' 段，含补录 ' + secs(s.manualSeconds),
      异常中断: s.interrupted,
      模型等待: secs(m.knownSeconds) + ' · 已计时 ' + m.timed + '/' + m.attempts + ' 轮',
      其中再次派遣: m.retries + ' 轮 · ' + secs(m.retrySeconds),
      交接记录: d.measured
        ? d.measured + ' 轮 · 原文 ' + d.sourceBytes + ' B · 本轮显式提交 ' + d.submittedBytes + ' B'
        : '未记录',
      摘录减少: d.measured ? d.excerptReduction + ' B' : '未记录',
      沿用线程: d.measured ? d.reused + ' 轮' : '未记录',
    })}
    <p class="sub">人工记录、旧版修改分钟、各轮等待可能重叠，分别显示。模型等待按轮相加。复用可能重复计费，显式提交字节减少不代表节省 Token。</p>
    ${t.byTask.map((x) => `<div class="usage-item"><strong>${h(x.task ?? '方案整体')}</strong><p>${line(x)}　等待 ${secs(x.model.knownSeconds)}　再次派遣 ${x.model.retries} 轮</p></div>`).join('')}
    <details><summary>最近计时记录</summary>${t.latest.map((x) => `<p>v${x.revision} · ${h(x.task ?? '整体')} · ${phases[x.phase]} · ${secs(x.ms / 1000)} · ${x.manual ? '补录' : x.interrupted ? '中断' : x.active ? '计时中' : '已暂停'}</p>`).join('') || '暂无'}</details></section>`;
  }
  function inherited(reuse) {
    const p = current();
    const r = p.runs.find((x) => x.id === reuse.source && x.accepted === reuse.hash);
    const parent = p.rows.find((x) => x.id === reuse.from);
    const until = p.retained.find((x) => x.id === reuse.source)?.expires;
    return r && parent
      ? `<details><summary>核对首轮指令、文件指纹及已验收原文</summary>
      ${kv({ 保留期限: until ? new Date(until).toLocaleTimeString('zh-CN') : p.host.live ? '不可用' : '仅本地模拟', 上游: parent.id, 人设: parent.ref, 文件指纹: parent.contract.work?.files ?? [], 原稿指纹: reuse.hash })}
      <pre>${h([parent.contract.goal, parent.contract.work?.instructions, parent.contract.brief, r.result.text].filter(Boolean).join('\n\n'))}</pre></details>`
      : note('当前页面缺少原稿，请重新读取。', 'danger');
  }
  function originalText(source) {
    const parent = current()?.rows.find(
      (r) => r.state === 'accepted' && (r.manual ?? r.run)?.id === source,
    );
    return (parent?.manual ?? parent?.run)?.result?.text;
  }
  // Keep omitted lines out of the collapsed preview, including its selectable text.
  document.addEventListener(
    'toggle',
    (event) => {
      const box = event.target;
      if (!box.matches?.('details.excerpt-review')) return;
      const output = box.querySelector('[data-original]');
      output.textContent = box.open ? (originalText(output.dataset.original) ?? '请刷新后核对原稿') : '';
    },
    true,
  );
  function excerptReview(e) {
    const full = originalText(e.source);
    if (!full) return note('缺少原稿，请刷新后核对', 'danger');
    const ids = (s) => new Set(s.match(/\b[A-Za-z][a-zA-Z_-]{0,20}\d+\b/g));
    const kept = ids(e.text),
      missing = [...ids(full)].filter((id) => !kept.has(id));
    const reminders = [];
    if (missing.length) reminders.push('可能遗漏来源编号 ' + missing.join('、'));
    if (
      full
        .split(/\r?\n/)
        .some((line, i) => /未验证|未核实|不能证明|仅供|尚未/.test(line) && !e.lines.includes(i + 1))
    )
      reminders.push('未验证或限制说明有删节');
    if (/^\s*(?:`{3,}|~{3,})/m.test(full)) reminders.push('原文含代码围栏，请核对代码及围栏是否完整');
    return (
      reminders.map((t) => note(t)).join('') +
      `<details class="excerpt-review"><summary>并排核对原文与摘录 · 原文仅供本地查看</summary><div class="compare-grid"><div>原文<pre data-original="${h(e.source)}"></pre></div><div>将交接的摘录<pre>${h(e.text)}</pre></div></div></details>`
    );
  }
  function consent(c) {
    const x = c.context;
    if (!x) return '';
    return (
      '<h3>' +
      modes[x.mode] +
      '</h3>' +
      (x.mode === 'keep'
        ? note('仅在本进程中保留首次工作线程，最多 5 分钟。不会自动续步。')
        : x.mode === 'reuse'
          ? note(
              '后续工作继承 ' +
                x.reuse.from +
                ' 的完整指令、文件、历史回复与可能的其他上下文。前序计量 ' +
                (x.reuse.priorTokens ?? '未知') +
                ' Token，缓存与费用未知。仅允许续一轮。若会话失效则停止，不自动切换。',
              'danger',
            ) + inherited(x.reuse)
          : note(
              '请确认摘录仍包含必要的依据、限制及未验证项。允许接收但未摘录的其他来源仍交接完整摘要。',
            ) +
            x.excerpts
              .map(
                (e) =>
                  `<strong>${h(e.from)} · ${e.originalBytes} → ${e.bytes} B</strong><pre>${h(e.text)}</pre>` +
                  excerptReview(e),
              )
              .join(''))
    );
  }
  function handoff(c, details = false) {
    if (!c.deps.length) return '';
    const plan = current();
    const ids = c.receiveFrom ?? c.deps;
    const wait = c.deps.filter((x) => !ids.includes(x));
    const rows = ids.map((id) => {
      const p = plan.rows.find((x) => x.id === id);
      const raw =
        p?.state === 'accepted' && c.upstream.some((s) => s.id === id && s.stamp === p.stamp)
          ? (p.manual ?? p.run)?.result?.text
          : null;
      const part = c.context?.excerpts?.find((x) => x.from === id);
      const text = part?.text ?? raw;
      const name = c.context?.reuse ? '继承首轮上下文' : part ? '摘录' : '全文';
      const label = h(id) + ' · ' + name + ' · ' + (text ? bytes(text) + ' B' : '待验收，最多 8 KiB');
      return details && text && !part && !c.context?.reuse
        ? '<details><summary>' + label + '</summary><pre>' + h(text) + '</pre></details>'
        : '<span>' + label + '</span>';
    });
    return (
      '<div class="sub handoff">' +
      (wait.length ? '只等待验收 · ' + h(wait.join('、')) + '<br>' : '') +
      '接收来源 · ' +
      (rows.join('　') || '无') +
      '</div>'
    );
  }
  function editContext(plan, r) {
    const c = r.contract,
      x = c.context;
    const ids = c.task.dependsOn;
    const selected = c.receiveFrom ?? ids;
    const parents = ids.map((id) => plan.rows.find((y) => y.id === id)),
      accepted = parents.filter((p) => p.state === 'accepted');
    const choices = [['full', modes.full]];
    if (accepted.length && c.method === 'agent') choices.push(['excerpt', modes.excerpt]);
    if (r.contextOptions?.keep) choices.push(['keep', modes.keep]);
    if (r.contextOptions?.reuse) choices.push(['reuse', modes.reuse]);
    const blocks = accepted
      .map((p) => {
        const raw = (p.manual ?? p.run).result.text;
        const chosen = x?.excerpts?.find((y) => y.from === p.id)?.lines ?? [];
        return `<section class="panel card stack" data-parent="${h(p.id)}"><h3>${h(p.id)} · ${bytes(raw)} B</h3>
      <label class="row"><input type="checkbox" name="crop" ${chosen.length ? 'checked' : ''}> 仅传以下选中行</label>
      <div class="extract">${raw
        .split(/\r\n?|\n/)
        .map(
          (s, i) =>
            `<label><input type="checkbox" name="line" value="${i + 1}" ${chosen.includes(i + 1) ? 'checked' : ''}><span>${i + 1}</span><code>${h(s)}</code></label>`,
        )
        .join('')}</div>
      <small data-size></small></section>`;
      })
      .join('');
    modal(
      '上下文与交接 · ' + r.id,
      (ids.length
        ? '<fieldset id="ctx-sources"><legend>允许接收的前序成果</legend>' +
          parents
            .map(
              (p) =>
                '<label class="row"><input type="checkbox" name="receive" value="' +
                h(p.id) +
                '" ' +
                (selected.includes(p.id) ? 'checked' : '') +
                '>' +
                h(p.id + ' · ' + p.title) +
                '</label>',
            )
            .join('') +
          '<small>未勾选的任务仍需等待验收。全部取消即可只等待、不接收。</small></fieldset>'
        : '') +
        (c.deps.some((id) => !ids.includes(id))
          ? note('路径重叠只安排先后。要接收该任务的内容，请先在草稿中明确依赖。', 'hint')
          : '') +
        `<label>选择方式<select id="ctx-mode">${opts(choices, x?.mode ?? 'full')}</select></label>` +
        note(
          c.host === 'dsh'
            ? 'DSH 保持独立 spawn 及逐请求核验。前序验收后可选择摘录。'
            : '仅对无上游、无写入的首轮可选择保留。5 分钟内验收后，单一后继可按同人设、同模型、同档位、同权限和材料申请沿用。前序历史仍可能计费。',
          'hint',
        ) +
        (x?.mode === 'reuse' && !r.contextOptions.reuse
          ? note('原线程已失效，请核对完整交接或摘录，重新确认。', 'danger')
          : '') +
        (r.contextOptions?.reuse
          ? note('可沿用前序。前序的指令、历史答复与材料将进入本轮。复用不保证节省费用或时间。')
          : '') +
        (parents.length && !accepted.length ? note('尚无可摘录的已验收结果。', 'hint') : '') +
        '<div id="ctx-excerpts" class="stack">' +
        note('原稿保持不变。只选择经核实的行，勿丢失未验证项；允许接收且未摘录的来源会发送完整摘要。') +
        blocks +
        '</div>',
      btn('previewContext', '预览交接与预算', 'main', r.id),
    );
    const update = () => {
      $('#ctx-excerpts').hidden = $('#ctx-mode').value !== 'excerpt';
      for (const box of document.querySelectorAll('[data-parent]')) {
        const selected = [...document.querySelectorAll('#ctx-sources [name=receive]:checked')];
        box.hidden = !selected.some((el) => el.value === box.dataset.parent);
        const subset = [...box.querySelectorAll('[name=line]:checked')].map(
          (el) => el.parentElement.querySelector('code').textContent,
        );
        box.querySelector('[data-size]').textContent = box.querySelector('[name=crop]').checked
          ? '摘录 ' + subset.length + ' 行 · ' + bytes(subset.join('\n')) + ' B'
          : '提交完整原稿';
      }
    };
    if ($('#ctx-sources')) $('#ctx-sources').onchange = update;
    $('#ctx-mode').onchange = update;
    $('#ctx-excerpts').onchange = update;
    update();
  }
  function prepared(plan, r) {
    const mode = $('#ctx-mode').value,
      next = structuredClone(plan.source);
    const task = next.draft.tasks.find((t) => t.id === r.id);
    const selected = [...document.querySelectorAll('#ctx-sources [name=receive]:checked')].map(
      (el) => el.value,
    );
    if (task.receiveFrom !== undefined || selected.length !== r.contract.task.dependsOn.length)
      task.receiveFrom = selected;
    if (mode === 'reuse' && !selected.length) throw Error('已排除前序，不能继承其线程，请改为独立交接');
    next.context ??= {};
    if (mode === 'full') delete next.context[r.id];
    else if (mode === 'excerpt') {
      const excerpts = [...document.querySelectorAll('[data-parent]')]
        .filter((el) => selected.includes(el.dataset.parent) && el.querySelector('[name=crop]').checked)
        .map((el) => ({
          from: el.dataset.parent,
          lines: [...el.querySelectorAll('[name=line]:checked')].map((n) => Number(n.value)),
        }));
      if (!excerpts.length) throw Error('请从允许接收的来源选行，或改为独立线程完整交接');
      next.context[r.id] = { mode, excerpts };
    } else next.context[r.id] = { mode };
    if (!Object.keys(next.context).length) delete next.context;
    return next;
  }
  function splitEditor(plan, r) {
    const c = r.contract;
    modal(
      '先诊断，再实现 · ' + r.id,
      note(
        '实现将接收新增诊断的已验收摘要。诊断沿用原任务允许的接收来源。将新增一个需单独确认和验收的只读诊断任务。原任务保留人设、锁定、材料、交付规范和预算。新增任务沿用项目与原任务限制，另占一次启动，预览后再决定。',
      ) +
        `<div class="fields">
      <label>诊断任务 ID<input id="diag-id" maxlength="64" value="${h(r.id + '-cause')}"></label>
      <label>实现阶段判断<select id="impl-scope">${opts(
        [
          ['bounded', '规则已明确'],
          ['open', '仍有未决判断'],
        ],
        c.task.judgment === 'open' ? 'open' : 'bounded',
      )}</select></label>
      <label class="full">故障范围<textarea id="diag-title" maxlength="300">${h('只诊断以下问题，提出反例与可验证规则，不实施修改。' + r.title)}</textarea></label>
      <label class="full">实现任务<textarea id="impl-title" maxlength="300">${h('按已验收诊断完成最小修复和回归验证。' + r.title)}</textarea></label></div>` +
        note('请逐项核对权限与输入。实现仍有争议时保留开放判断。上游未验收前不能启动实现。', 'hint'),
      btn('previewSplit', '查看两步分工', 'main', r.id),
    );
  }
  function splitPlan(plan, r) {
    const next = structuredClone(plan.source),
      items = next.draft.tasks,
      index = items.findIndex((t) => t.id === r.id),
      t = items[index];
    const id = $('#diag-id').value.trim();
    if (
      !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id) ||
      ['constructor', 'prototype'].includes(id) ||
      items.some((item) => item.id === id)
    )
      throw Error('请使用未被占用的任务 ID');
    const first = {
      id,
      title: $('#diag-title').value.trim(),
      kind: 'diagnose',
      judgment: 'open',
      dependsOn: t.dependsOn ?? [],
      tools: ['read'],
      role: r.ref,
      delivery: { format: 'diagnosis', minCases: 3 },
      deliverable: '仅给出故障报告、独立反例与修复断言',
      acceptance: '区分假设、实测和未验证项，检查至少 3 条回归断言',
    };
    for (const k of ['impact', 'reads', 'materials', 'policy', 'contextTokens'])
      if (t[k] !== undefined) first[k] = structuredClone(t[k]);
    if (next.budget?.tasks?.[t.id]) {
      const { estimate, ...limits } = next.budget.tasks[t.id];
      next.budget.tasks[id] = limits;
    }
    if (t.receiveFrom !== undefined) {
      first.receiveFrom = [...t.receiveFrom];
      t.receiveFrom = [...t.receiveFrom, id];
    }
    items.splice(index, 0, first);
    t.dependsOn = [...new Set([...(t.dependsOn ?? []), id])];
    t.title = $('#impl-title').value.trim();
    t.kind = 'build';
    t.judgment = $('#impl-scope').value;
    return next;
  }
  function escalation(r) {
    const e = r.escalation;
    if (!e) return '';
    const est = e.estimate;
    return note(
      e.message +
        (r.run.failureNote ? ' 退回记录 · ' + r.run.failureNote : '') +
        (e.failures.length ? ' 本地证据 · ' + e.failures.join('。') : '') +
        (e.route
          ? ' 可选 ' +
            e.route.model +
            ' / ' +
            e.route.effort +
            '，本次新增约 ' +
            est.tokens +
            ' Token' +
            (est.unit === 'tokens'
              ? ''
              : ' · ' +
                units(est.cost) +
                ' ' +
                est.unit +
                '，较原档重试差额 ' +
                units(est.extraCostVsRetry)) +
            '。已启动 ' +
            e.attempts +
            ' 轮。'
          : ''),
    );
  }
  function beforeChange(plan, x) {
    const before = plan.rows.find((r) => r.id === x.id)?.estimate,
      after = x.estimate;
    if (!before?.route) return '';
    const cost =
      before.unit === after.unit && Number.isFinite(before.cost) && Number.isFinite(after.cost)
        ? after.cost - before.cost
        : null;
    const signed = (n) => (n > 0 ? '+' + units(n) : units(n));
    return (
      (after.basis === 'manual'
        ? note('仍沿用原手填输入和输出。模型、材料或交接变化后，请重新核对手填值。')
        : '') +
      `<p class="sub">修改前预计 ${h(before.tokens ?? '未知')} Token · 变化 ${signed(after.tokens - before.tokens)} Token${after.unit === 'tokens' ? '' : ' · 费用变化 ' + signed(cost) + ' ' + h(after.unit)}</p>`
    );
  }
  return {
    beforeChange,
    splitEditor,
    splitPlan,
    begin,
    stop,
    badge,
    stats,
    editTime,
    mark,
    editContext,
    handoff,
    consent,
    prepared,
    escalation,
  };
}
