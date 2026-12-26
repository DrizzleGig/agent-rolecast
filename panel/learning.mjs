const labels = { use: '可直接用', edit: '需修改', miss: '不适用', clear: '撤回评价' };
const tabs = ['团队概览', '身份表现', '优化建议', '版本对比'];
const n = (x) => x.use + x.edit + x.miss;
const pct = (a, b) => (b ? Math.round((100 * a) / b) + '%' : '—');
const fmt = (x) => x.toLocaleString('zh-CN');
const mean = (s, total, unit = '') => (total ? (s / total).toFixed(1) + unit : '—');
const version = (g) => (g.version ? 'v' + g.version : '预设');
const title = (g) =>
  g.name +
  ' · ' +
  version(g) +
  (g.archived ? ' · 归档' : g.current ? '' : ' · 历史') +
  ' / ' +
  g.stamp.slice(0, 5);
const route = (m) => [m.model, m.effort].filter(Boolean).join(' · ') || '待核对';
const stepFields = {
  member: '成员',
  actor: '身份版本',
  name: '步骤名称',
  parallel: '并行',
  carry: '交接',
  model: '模型',
  effort: '档位',
  bound: '能力数量',
  rules: '指令或验收标准',
};
export function stepDelta(a, b) {
  return Array.from({ length: Math.max(a.length, b.length) }, (_, i) => {
    const left = a[i],
      right = b[i];
    const changes = !left
      ? ['新增']
      : !right
        ? ['移除']
        : Object.keys(stepFields)
            .filter((k) => left[k] !== right[k])
            .map((k) => stepFields[k]);
    return { left, right, changes };
  });
}
export async function openLearning({ api, h, modal, sheet, plan, catalog, host, onClone }) {
  let data = await api('learning', { host });
  let key = data.links[plan?.id] ?? data.groups.find((g) => g.plans)?.key ?? data.groups[0]?.key,
    tab = 0,
    peer,
    choice = null,
    writing = false;
  modal('团队学习与优化', '<div class="lc-root"></div>');
  sheet.classList.add('learning-dialog');
  const root = sheet.querySelector('.lc-root');
  const options = (items, id) =>
    items
      .map((t) => `<option value="${h(t.key)}" ${id === t.key ? 'selected' : ''}>${h(title(t))}</option>`)
      .join('');
  const metric = (name, value, detail) =>
    `<div class="lc-stat"><small>${name}</small><strong>${h(value)}</strong><small>${h(detail)}</small></div>`;
  const empty = (text) => `<div class="lc-empty">${h(text)}</div>`;
  function ratings(g) {
    if (data.links[plan?.id] !== g.key) return '';
    const rows = plan.rows.filter((r) => r.state === 'accepted' && r.run?.accepted && r.run.possiblySent);
    if (!rows.length) return empty('当前方案还没有已验收交付。验收后可以在此评价。');
    if (plan.automation) return empty('自动推进中。结束或停止后才能记录评价。');
    return `<section class="lc-box"><h3>评价本次交付</h3><p>逐项选择后确认。评价只影响本项目的建议，不改变验收、授权或模型。</p>
   ${rows
     .map((r) => {
       const run = r.run,
         v = data.ratings[run.id],
         editing = choice?.run === run.id;
       return `<div class="lc-vote"><div class="lc-vote-head"><b>${h(r.id + ' · ' + r.contract.persona.card.name)}</b><small>${run.autoAccepted ? '规则验收' : '手动验收'} · ${labels[v?.value] ?? '未评价'}</small></div>
     <div class="lc-buttons">${Object.entries(labels)
       .map(([value, label]) =>
         value === 'clear' && !v?.value
           ? ''
           : `<button type="button" data-rate="${value}" data-run="${h(run.id)}" aria-pressed="${(editing ? choice.value : v?.value) === value}" ${value === v?.value ? 'disabled' : ''}>${label}</button>`,
       )
       .join('')}</div>
     ${editing ? `<div class="lc-confirm"><span>${choice.value === 'clear' ? '撤回后不再参与统计，操作记录保留。' : '将此项记为“' + labels[choice.value] + '”。'}</span><button data-cancel>取消</button><button class="main" data-confirm>确认${choice.value === 'clear' ? '撤回' : '评价'}</button></div>` : ''}
    </div>`;
     })
     .join('')}</section>`;
  }
  function overview(g) {
    const m = g.metrics;
    return `<div class="lc-stats">${metric('已完成方案', g.finished + ' / ' + g.plans, '含修订 ' + g.amended + ' 个')}${metric('交付可直接用', pct(m.use, n(m)), n(m) ? m.use + ' / ' + n(m) + ' 项明确评价' : '暂无明确评价')}${metric('人工驳回', m.returned + ' 次', '执行失败 ' + m.failed + ' 次')}${metric('已知 Token', m.measured ? fmt(m.tokens) : '—', '覆盖 ' + m.measured + ' / ' + m.starts + ' 次')}</div>
   <div class="lc-split"><section class="lc-box"><h3>交付评价</h3>
   ${['use', 'edit', 'miss'].map((k, i) => `<div class="lc-bar tone-${i}"><span>${labels[k]}</span><progress max="${n(m) || 1}" value="${m[k]}"></progress><b>${m[k]}</b></div>`).join('')}
   <p>共验收 ${m.accepted} 次，含规则验收 ${m.auto} 次。未评价的结果不会计为好评。</p></section>
   <section class="lc-box lc-evidence"><h3>用于推荐的成稿</h3>
   ${!g.available ? '<p>该版本已过期、已归档或当前宿主能力不可用，仅作回顾。</p>' : g.samples.length ? g.samples.map((s) => `<div><b>${h(s.category)} · ${s.good} / ${s.total} 可直接用</b><small>${s.total < 3 ? '还缺 ' + (3 - s.total) + ' 个不同目标' : s.good * 3 >= s.total * 2 ? '符合推荐条件' : '未达到三分之二'}</small></div>`).join('') : '<p>暂无合格的成稿评价。先为已完成团队的最终交付评分。</p>'}
   <p>相同任务类型至少 3 个不同目标，且至少 2/3 可直接用。只提供候选，选择权归你。</p></section></div>
   ${ratings(g)}
   <details class="lc-note"><summary>统计范围与推荐规则</summary><p>只看本项目和当前宿主入口。模拟与真实记录分开。身份表现按步骤、身份配置和实际安排的模型分列。执行失败与人工驳回分别统计。团队概览含修订记录。</p><p>推荐只使用当前可用版本中，未修订、已完成、有唯一末步的方案。仅计主动评价，按去除多余空格与大小写差异后的任务目标去重，保留最近一次有效评价。同类候选以（可直接用数 + 1）除以（样本数 + 2）排序，最多展示两支。未知类别不推荐。评价可撤回，本地日志保留操作记录。</p></details>`;
  }
  function members(g) {
    if (!g.members.length) return empty('该版本还没有派遣记录。完成团队任务后，可逐步核对各身份表现。');
    return `<div class="lc-members">${g.members
      .map(
        (
          m,
        ) => `<article class="lc-box"><div class="row spread"><b>${h(m.task)}　${h(m.name)}</b><small>${h(route(m))} · ${m.bound} 项能力</small></div>
   <div class="lc-mini"><span>已验收 <b>${m.accepted}/${m.starts}</b></span><span>可直接用 <b>${n(m) ? m.use + '/' + n(m) : '—'}</b></span><span>驳回 <b>${m.returned}</b></span><span>平均用时 <b>${mean(m.seconds, m.timed, ' 秒')}</b></span></div>
   <p>规则验收 ${m.auto} 次 · 需修改 ${m.edit} 次 · 不适用 ${m.miss} 次 · 失败 ${m.failed} 次 · 待定 ${m.pending} 次</p>
   <p>${m.measured ? '已知 ' + fmt(m.tokens) + ' Token' : '用量未知'}（覆盖 ${m.measured}/${m.starts}） · 耗时样本 ${m.timed} 次</p></article>`,
      )
      .join('')}</div>`;
  }
  function advice(g) {
    return `<p class="lc-callout">建议只基于该版本的本地记录。打开副本后可自行调整，保存前不会修改团队，也不会创建任务或消耗额度。</p>
   ${g.advice.map((a, i) => `<section class="lc-box lc-action"><span>${String(i + 1).padStart(2, '0')}</span><div><h3>${h(a.title)}</h3><p>${h(a.why)}</p><div>${h(a.text)}</div></div></section>`).join('') || empty('目前没有足够的反馈。先评价已验收的交付，或选择有驳回记录的版本。')}
   ${g.available && !plan?.automation ? '<div class="row spread"><small>副本不继承原团队的自动匹配词或授权。</small><button type="button" data-copy class="main">打开团队副本</button></div>' : '<small>请切换至可用的当前版本，并结束自动推进后再调整。</small>'}`;
  }
  function compare(g) {
    const others = data.groups.filter((x) => x.family === g.family && x.key !== g.key);
    const a = others.find((x) => x.key === peer) ?? others[0];
    if (!a)
      return empty('该团队只有一个版本。编辑同一团队并保存新版本后，即可比较。独立副本会单独统计。');
    peer = a.key;
    const fields = [
      ['完成方案', (x) => x.finished + ' / ' + x.plans],
      ['可直接用', (x) => pct(x.metrics.use, n(x.metrics)) + '（' + n(x.metrics) + ' 项）'],
      ['人工驳回', (x) => x.metrics.returned + ' 次'],
      ['平均 Token / 次', (x) => mean(x.metrics.tokens, x.metrics.measured)],
      ['平均耗时 / 次', (x) => mean(x.metrics.seconds, x.metrics.timed, ' 秒')],
      ['已计量 / 派遣', (x) => x.metrics.measured + ' / ' + x.metrics.starts],
      [
        '任务类型',
        (x) =>
          Object.entries(x.categories)
            .map(([k, v]) => k + ' ' + v)
            .join('、') || '—',
      ],
    ];
    const cell = (s) =>
      s
        ? `<b>${h(s.name)} · ${h(s.member)}</b><small>${h(route(s))} · ${s.bound ?? '—'} 项能力 · ${s.parallel ? '并行' : '顺序'} · ${s.carry ? '接收正文' : '独立'}</small>`
        : '—';
    const changes = stepDelta(a.steps, g.steps);
    const sparse = Math.min(n(a.metrics), n(g.metrics), a.finished, g.finished) < 3;
    return `<label class="lc-select">对照版本<select data-peer>${options(others, a.key)}</select></label>
  <p class="lc-callout">${sparse ? '样本偏少，暂不判断优劣。' : '请先核对任务分布和计量覆盖。'}两侧任务难度和成员配置可能不同，平均值只覆盖有回执的记录。</p>
  <div class="lc-compare"><div class="lc-line"><b>指标</b><b>${h(title(a))}</b><b>${h(title(g))}</b></div>
   ${fields.map(([name, f]) => `<div class="lc-line"><small>${name}</small><div>${h(f(a))}</div><div>${h(f(g))}</div></div>`).join('')}</div>
   <h3>步骤变更</h3>${a.steps.length && g.steps.length ? `<div class="lc-compare">${changes.map((s, i) => `<div class="lc-line"><small>${i + 1} · ${h(s.changes.join('、') || '相同')}</small><div>${cell(s.left)}</div><div>${cell(s.right)}</div></div>`).join('')}</div>` : empty('历史快照缺少可核对的成员，保留效果比较。')}`;
  }
  function paint() {
    const g = data.groups.find((x) => x.key === key);
    if (!g) {
      root.innerHTML = empty('没有可展示的团队记录。');
      return;
    }
    root.innerHTML = `<header class="lc-head"><div><small>${h(host.toUpperCase())}　/　${catalog.live ? '真实运行' : '本地模拟'}</small><h3>${h(g.name)}</h3><span>${h(version(g))} · ${g.plans} 个方案 · ${g.metrics.starts} 次派遣</span></div><label>查看团队与版本<select data-group>${options(data.groups, g.key)}</select></label></header>
  <nav aria-label="学习中心视图">${tabs.map((t, i) => `<button type="button" data-ltab="${i}" aria-pressed="${i === tab}">${t}</button>`).join('')}</nav>
  <div class="lc-section">${[overview, members, advice, compare][tab](g)}</div>
  <small class="lc-status" role="status">仅本机分析 · 本入口未归组 ${data.skipped} 个方案 · 不自动更改分工</small>`;
  }
  const message = (text) => {
    const el = root.querySelector('.lc-status');
    if (el) el.textContent = text;
  };
  root.onchange = (ev) => {
    if (writing) return;
    if (ev.target.matches('[data-group]')) {
      key = ev.target.value;
      peer = null;
    }
    if (ev.target.matches('[data-peer]')) peer = ev.target.value;
    choice = null;
    paint();
  };
  root.onclick = async (ev) => {
    const button = ev.target.closest('button');
    if (!button || writing) return;
    const d = button.dataset;
    const height = sheet.querySelector('.content').scrollTop;
    try {
      if (d.ltab !== undefined) {
        tab = Number(d.ltab);
        choice = null;
      }
      if (d.copy !== undefined) {
        const g = data.groups.find((t) => t.key === key);
        if (g?.available && !plan?.automation) await onClone(g.ref, g.stamp);
        return;
      }
      if (d.rate) choice = { run: d.run, value: d.rate };
      if (d.cancel !== undefined) choice = null;
      if (d.confirm !== undefined && choice) {
        writing = true;
        root.inert = true;
        const r = plan.rows.find((x) => x.run?.id === choice.run);
        const previous = data.ratings[choice.run]?.seq ?? 0;
        await api('rateDelivery', {
          id: plan.id,
          rev: plan.revision,
          spec: { ...choice, hash: r.run.accepted, previous },
        });
        data = await api('learning', { host });
        choice = null;
        paint();
        message('已更新本机评价。未更改分工或许可。');
      } else paint();
      if (!root.isConnected) return;
      sheet.querySelector('.content').scrollTop = d.ltab === undefined ? height : 0;
      if (d.ltab !== undefined)
        root.querySelector('[data-ltab="' + tab + '"]').focus({ preventScroll: true });
      if (d.rate) root.querySelector('[data-confirm]')?.focus({ preventScroll: true });
    } catch (e) {
      message(e.message + ' 请关闭后重新核对。');
    } finally {
      writing = false;
      root.inert = false;
    }
  };
  paint();
}
