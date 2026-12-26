const fmt = (n) => (n == null ? '未知' : n.toLocaleString('zh-CN'));
const time = (t) => new Date(t).toLocaleTimeString('zh-CN', { hour12: false });
const pick = (selector) => [...document.querySelectorAll(selector + ':checked')].map((x) => x.value);
export function pilotUI({ api, $, btn, h, modal, tip, current, refresh }) {
  let ticket,
    active,
    status = '';
  const icon = `<svg width="29" height="29" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="6" cy="16" r="3"/><circle cx="25" cy="7" r="3"/><circle cx="25" cy="25" r="3"/><path d="M9 16h2c6 0 3-9 9-9h2M11 16c6 0 3 9 9 9h2"/></svg>`;
  function bar(p, readonly) {
    const g = p.automation,
      driven = g && g.grant === active?.grant;
    const issue = p.rows.find((r) => r.run?.returnedAt && r.state === 'failed');
    const exceeded = p.rows.find((r) => r.state === 'approved' && r.budgetPauses?.length);
    const needs = p.rows.filter((r) => r.state === 'completed');
    const passed = p.rows.filter((r) => r.run?.autoAccepted);
    const n = p.rows.filter((r) => r.state === 'approved').length;
    const next = p.launch.ids;
    const recent = p.journal.find((j) => j.action === 'auto-stop');
    let label = '自动推进已关闭',
      detail = n ? '已批准 ' + n + ' 项，可按依赖与剩余额度逐步派遣' : '先批准步骤，再单独授权自动推进',
      action = '';
    if (recent && recent.seq === p.journal[0]?.seq) detail = recent.detail.reason;
    if (needs.length) detail = needs.map((r) => r.id).join('、') + ' 待人工验收';
    if (p.rows.every((r) => r.state === 'accepted')) {
      label = '交付已验收';
      detail = '查看团队效果，复盘通过率与用量';
    }
    if (exceeded) {
      label = '预算提示';
      detail =
        exceeded.id +
        ' · ' +
        exceeded.budgetPauses[0] +
        (next.length ? '，可先执行 ' + next.join('、') : '');
      action = btn('budget', '复核预算');
    }
    if (issue) {
      label = '需要返工';
      detail = issue.id + ' 已驳回，保留独立分支，调整前先核对影响范围';
      action = btn('handoffBack', '查看返工范围', '', issue.id);
    }
    if (g) {
      label = driven ? '自动推进中' : '已有授权 · 本页未接管';
      detail =
        '已启动 ' +
        g.used +
        ' / ' +
        g.limit +
        ' 项 · ' +
        time(g.expires) +
        ' 到期 · ' +
        (driven ? status : '刷新不会重新派遣，可停止旧授权');
      action = btn('stopAuto', '停止自动推进', 'warn');
    } else if (!readonly && n) action += btn('prepareAuto', '设置自动推进', 'main');
    if (g && driven && needs.length && !g.checks.includes(needs[0].id))
      detail += ' · ' + needs[0].id + ' 待人工验收';
    if (passed.length) detail += ' · 规则验收 ' + passed.map((r) => r.id).join('、');
    return `<section class="rc-pilot ${driven ? 'is-on' : ''}"><div class="rc-pilot-icon">${icon}</div><div class="rc-pilot-copy" role="status"><b>${h(label)}</b><small>${h(detail)}</small></div><div class="row">${btn('learning', '学习中心', 'lc-entry')}${btn('outcomes', '团队效果', 'ghost')}${!g && !readonly ? btn('tune', '调整调度', 'ghost') : ''}${action}</div></section>`;
  }
  async function prepare(base) {
    ticket = await api('prepareAuto', base);
    const p = ticket,
      eligible = p.rows.filter((r) => !r.blocked);
    const max = Math.min(p.remaining.starts ?? eligible.length, eligible.length);
    if (max < 1) throw Error('方案已无启动额度，请先核对预算。');
    const canCheck = p.rows.some((r) => !r.blocked && !r.manual);
    modal(
      '设置自动推进',
      `<div class="rc-schedule">
   <div class="rc-pilot-summary"><b>${h(p.host.toUpperCase())} · ${p.live ? '真实执行，消耗账户额度' : '本地模拟'}</b><span>版本 ${p.rev} · 预览保留 2 分钟</span></div>
   <p>优先推进后续链最长的分支，长度相同时优先预计用量较低的步骤。每次启动前重新检查依赖、并发和预算。等待人工验收时可以随时停止。</p>
   <div class="rc-auto-list">${p.rows.map((r) => `<div><label><input type="checkbox" data-auto-task value="${h(r.id)}" ${r.blocked ? 'disabled' : 'checked'}><span><b>${h(r.id)} · ${h(r.name)}</b><small>${h(r.model)} · ${h(r.effort)} · 预计最多 ${fmt(r.high)} Token${r.waiting.length ? ' · 等待 ' + h(r.waiting.join('、')) : ''}</small></span></label>${r.blocked || r.manual ? `<small>${h(r.blocked || r.manual)}</small>` : `<label><input type="checkbox" data-auto-check value="${h(r.id)}">规则通过后自动验收</label>`}${r.reason ? '<small class="bad">' + h(r.reason) + '</small>' : ''}</div>`).join('')}</div>
   <div class="rc-auto-limits"><label>最多启动几项<input id="auto-limit" type="number" min="1" max="${max}" value="${max}"></label><label>同时运行上限<input id="auto-slots" type="number" min="1" max="${p.parallel}" value="${p.parallel}"></label><label>授权时长（分钟）<input id="auto-duration" type="number" min="1" max="60" value="10"></label></div>
   <output id="auto-summary"></output>
   <small>启动次数受硬限制。预算警告会暂停相应步骤。Token 和费用是估算，单次可能超出预计。${p.host === 'codex' ? 'Codex 无法锁定内部请求数。' : 'DSH 续步计入原请求上限。'}授权最晚随最早许可到期。</small>
   <small>仅在当前页面前台工作。切换方案、离开本页或停止后不再自动派遣，已发出的请求可能继续计费，普通许可保留。不会自动重试、换模型或增加权限。</small>
   ${canCheck ? '<label id="check-consent" hidden><input type="checkbox" id="ack-auto-checks">允许按勾选的规则验收中间稿并交接正文，内容准确性仍需人工核对。</label>' : ''}
   ${p.live ? '<label><input type="checkbox" id="ack-auto-live">同意真实调用及相应的账户消耗。</label>' : ''}
   <label><input id="ack-auto" type="checkbox">授权上述步骤自动启动，最终交付由我验收。</label>
   </div>`,
      btn('close', '取消', 'ghost') + btn('grantAuto', '授权并开始', 'main', '', true),
    );
    function sync(event) {
      if (event && !event.target.id?.startsWith('ack-')) {
        for (const a of document.querySelectorAll('.rc-schedule [id^=ack-]')) a.checked = false;
      }
      const tasks = pick('[data-auto-task]');
      for (const x of document.querySelectorAll('[data-auto-check]')) {
        x.disabled = !tasks.includes(x.value);
        if (x.disabled) x.checked = false;
      }
      const checks = pick('[data-auto-check]');
      if (canCheck) $('#check-consent').hidden = !checks.length;
      const box = $('#auto-limit');
      box.max = String(Math.min(max, tasks.length));
      if (event?.target.hasAttribute('data-auto-task') && +box.value > +box.max) box.value = box.max;
      const n = +box.value;
      const total = (k) => {
        const xs = eligible.filter((r) => tasks.includes(r.id)).map((r) => r[k]);
        return xs.some((x) => x == null)
          ? null
          : xs
              .sort((a, b) => b - a)
              .slice(0, n)
              .reduce((a, b) => a + b, 0);
      };
      $('#auto-summary').textContent =
        '已选 ' +
        tasks.length +
        ' 项 · 最多启动 ' +
        n +
        ' 项 · 预计上沿 ' +
        fmt(total('high')) +
        ' Token' +
        (p.live && p.host === 'dsh'
          ? ' · 最多请求 ' +
            fmt(Math.min(total('requestLimit'), p.remaining.requests ?? Infinity)) +
            ' 次'
          : '');
      $('[data-do=grantAuto]').disabled = !(
        tasks.length &&
        n > 0 &&
        box.checkValidity() &&
        $('#auto-slots').valueAsNumber > 0 &&
        $('#auto-slots').checkValidity() &&
        $('#auto-duration').valueAsNumber > 0 &&
        $('#auto-duration').checkValidity() &&
        $('#ack-auto').checked &&
        (!p.live || $('#ack-auto-live').checked) &&
        (!checks.length || $('#ack-auto-checks').checked)
      );
    }
    $('.rc-schedule').oninput = sync;
    sync();
  }
  async function grant(base) {
    const spec = {
      tasks: pick('[data-auto-task]'),
      checks: pick('[data-auto-check]'),
      limit: +$('#auto-limit').value,
      minutes: +$('#auto-duration').value,
      slots: +$('#auto-slots').value,
      ack: $('#ack-auto').checked,
      ackLive: !!$('#ack-auto-live')?.checked,
      ackChecks: !!$('#ack-auto-checks')?.checked,
    };
    const r = await api('grantAuto', { ...base, key: ticket.key, spec });
    ticket = null;
    active = { ...base, ...r };
    status = '正在检查就绪步骤';
    if (document.hidden) return stop();
    try {
      await refresh(base.id);
    } catch (err) {
      await stop(true).catch(() => {});
      throw err;
    }
  }
  async function stop(silent = false) {
    const p = current(),
      g = active ?? p?.automation;
    if (!g) return;
    active = null;
    const id = g.id ?? p.id;
    await api('stopAuto', { id, rev: g.rev, grant: g.grant });
    if (p?.automation?.grant === g.grant) p.automation = null;
    if (!silent) {
      await refresh(id);
      tip('已停止自动推进。已发出的任务请按原运行号核对。');
    }
  }
  async function step() {
    const g = active;
    if (!g) return;
    try {
      const p = current();
      if (p.id !== g.id || p.revision !== g.rev || document.hidden) return await stop(true);
      const result = await api('advanceAuto', { id: g.id, rev: g.rev, key: g.key });
      if (active !== g) return;
      status = result.reason;
      if (result.stopped) {
        active = null;
        tip(status);
      }
      const v = await api('view', { id: g.id });
      if (!result.stopped && active !== g) return;
      return v;
    } catch (err) {
      if (active === g) await stop(true).catch(() => {});
      throw err;
    }
  }
  async function stats() {
    const data = await api('outcomes');
    const metric = (label, value) => `<div><b>${h(value)}</b><small>${label}</small></div>`;
    modal(
      '团队效果',
      `<div class="rc-metrics"><p>按项目、宿主与模板版本分组。只统计实际派遣，模拟与真实运行分开显示。</p>
   ${
     data.groups
       .map(
         (
           g,
         ) => `<article><div class="row spread"><h3>${h(g.name)} ${g.ref.includes('@') ? '· v' + h(g.ref.split('@')[1]) : ''}</h3><small>${h(g.host.toUpperCase())} · ${g.live ? '真实' : '模拟'} · ${h(g.stamp.slice(0, 6))}</small></div>
   <div class="rc-metric-grid">${metric('完成方案', g.finished + ' / ' + g.plans)}${metric('首次通过', g.decided ? Math.round((100 * g.firstPass) / g.decided) + '%' : '—')}${metric('人工驳回', g.returned)}${metric('平均用时', g.timed ? (g.seconds / g.timed).toFixed(1) + ' 秒' : '—')}</div>
   <progress value="${g.firstPass}" max="${g.decided || 1}"></progress>
   <small>首轮已判定 ${g.decided} 项，通过 ${g.firstPass} 项 · 发送 ${g.starts} 次 · 验收 ${g.accepted} 次（含规则验收 ${g.automatic} 次）· 失败或退回 ${g.failed} 次 · 未知 ${g.unknown} 次</small>
   <small>已知用量 ${g.measured ? fmt(g.tokens) + ' Token' : '—'}（覆盖 ${g.measured}/${g.starts}）· 耗时样本 ${g.timed} 次 · 含修订方案 ${g.amended} 个</small></article>`,
       )
       .join('') ||
     '<div class="rc-pilot-summary">还没有可识别的团队方案。从团队工作流创建分工后，即可查看效果。</div>'
   }
   <small>未归组 ${data.unclassified} 个方案，含旧方案和单人任务。首次通过按每项首次已判定的派遣计算，规则通过仅代表满足所选检查。平均用时按发出至收到回执计算。</small></div>`,
    );
  }
  function tune(p) {
    const ready = p.launch.ids;
    const deferred = p.launch.deferred;
    modal(
      '调整调度',
      `<section class="rc-schedule"><div class="rc-pilot-summary">当前并发上限 ${p.parallel} 项 · 占用 ${p.launch.occupied} 项</div><b>${ready.length ? '现在可启动 ' + h(ready.join('、')) : '暂时没有可启动的步骤'}</b>
    ${deferred.map((x) => '<p>' + h(x.id) + ' · ' + h(x.reason) + '</p>').join('')}
    <p>并发受限时会等待释放名额。可降低并发以减少同时在途的请求，或比较其他模型组合。修改前将展示影响，受影响的步骤需重新批准。</p>
    <label>新的并发上限<input id="pilot-parallel" type="number" value="${p.parallel === 1 ? 2 : 1}" min="1" max="32"></label>
   </section>`,
      btn('budget', '预算与费率') +
        btn('compare', '比较组合') +
        btn('tunePreview', '预览并发调整', 'main'),
    );
  }
  return { bar, prepare, grant, step, stop, stats, tune, running: () => !!active };
}
