const preferences = {
  balanced: '平衡时间与用量',
  speed: '优先速度',
  economy: '优先节费',
  quality: '优先质量',
};
const units = { credits: '积分', 'API-USD': '美元', 'API-CNY': '人民币' };
const num = (n, d = 7) =>
  Number.isFinite(n)
    ? Number(n.toFixed(d)).toLocaleString('zh-CN', { maximumFractionDigits: d })
    : '未知';
const wait = (n) => (Number.isFinite(n) ? num(n, 2) + ' 秒' : '等待未知');
const value = (n, u) => (Number.isFinite(n) && u ? num(n) + ' ' + u : '费用未知');
export function comparisonUI({ h, btn, opts, note, tag, locked, modal, $ }) {
  function editor(plan, catalog, spec = plan.baseline) {
    const tasks = plan.rows.filter((x) => x.method === 'agent' && !locked(x));
    const options = plan.host.models.flatMap((m) =>
      m.efforts.map((e) => [m.model + '|' + e, m.model + ' / ' + e]),
    );
    const roles = new Map(catalog.roles.map((x) => [x.ref, x.name]));
    for (const [key, c] of Object.entries(plan.source.draft.roles ?? {})) roles.set(key + '@1', c.name);
    for (const r of plan.rows) roles.set(r.ref, r.role.card.name);
    const people = [...roles].map(([k, n]) => [k, n + ' · ' + k]);
    function safe(list, current) {
      return opts(
        list.some(([v]) => v === current) ? list : [['', '原组合不可用，请重选'], ...list],
        list.some(([v]) => v === current) ? current : '',
      );
    }
    modal(
      (spec && plan.baseline ? '我的方案' : '当前方案') + '与插件推荐',
      `<div class="fields">
   <label>保存对照时使用的名称<input id="baseline-name" maxlength="60" value="${h(spec?.name ?? '当前分工副本')}"></label>
   <label>插件推荐倾向<select id="compare-pref">${opts(Object.entries(preferences), spec?.preference ?? plan.source.draft.preference ?? 'balanced')}</select></label>
   </div><p>两边使用同一任务、费率、预算与入口。可选择不同的人设版本和组合。现有任务锁仍生效，改锁请先回到“调整”。</p>
   ${
     tasks.some((x) => {
       const lock = x.contract.task.policy?.routes?.[plan.source.host];
       return lock?.model || lock?.effort;
     })
       ? '<label><input type="checkbox" id="release-task-locks"> 仅在插件侧试算解除待办任务级模型和档位锁，保留人设、项目和计划锁。应用前需预览并重新确认。</label>'
       : ''
   }
   ${!units[plan.budgetSummary.unit] ? note('当前只比较 Token 和等待。要看费用差额，请先在预算页选择积分或 API 币种并填入模型费率。', 'hint') : ''}
   <div class="fields"><label class="full">批量指定模型与档位<select id="batch-route">${opts([['', '逐项指定'], ...options], '')}</select></label></div>
   ${tasks
     .map((r) => {
       const x = spec?.assignments.find((a) => a.id === r.id);
       const route = x ?? r.route;
       return `<section class="card panel" data-assign="${h(r.id)}"><h3>${h(r.id)} · ${h(r.title)}</h3>
    <p class="sub">当前　${h(r.role.card.name)} · ${h(r.route ? r.route.model + ' / ' + r.route.effort : '无可执行组合')}</p>
    <div class="fields"><label>人设<select data-role>${safe(people, x?.role ?? r.ref)}</select></label><label>模型与思考档位<select data-route>${safe(options, route?.model + '|' + route?.effort)}</select></label></div></section>`;
     })
     .join('')}
   <small>仅比较仍可调整的智能体任务。保存对照只更新本方案在此宿主的本地副本，不发出请求，不修改许可。</small>`,
      btn('compareCurrent', '从当前分工填写') + btn('compareRun', '查看对照', 'main', '', !tasks.length),
    );
    $('#batch-route').onchange = () => {
      const v = $('#batch-route').value;
      if (v) for (const select of document.querySelectorAll('[data-route]')) select.value = v;
    };
  }
  function read() {
    const assignments = [...document.querySelectorAll('[data-assign]')].map((x) => {
      const [model, effort] = x.querySelector('[data-route]').value.split('|'),
        role = x.querySelector('[data-role]').value;
      if (!model || !effort || !role) throw Error(x.dataset.assign + ' 请明确选择人设、模型和档位');
      return { id: x.dataset.assign, role, model, effort };
    });
    return {
      ...($('#release-task-locks')?.checked ? { releaseTaskLocks: true } : {}),
      name: $('#baseline-name').value,
      preference: $('#compare-pref').value,
      assignments,
    };
  }
  function results(c) {
    const m = c.manual,
      r = c.recommended,
      u = units[m.unit];
    const labels = [
      c.baseline === '我的方案' ? c.baseline + ' · ' + c.spec.name : c.baseline,
      '插件 · ' + preferences[c.spec.preference],
    ];
    const side = (
      s,
      i,
    ) => `<div class="estimate-card"><small>${h(labels[i])}</small><h2>${h(u ? value(s.totals.cost, u) : num(s.totals.tokens) + ' Token')}</h2>
   ${u ? num(s.totals.tokens) + ' Token · ' : ''}${wait(s.totals.seconds)}
   <div><small>放行预留 ${num(s.totals.high)} Token${u ? ' · ' + value(s.totals.highCost, u) : ''}</small></div>
   <div><small>有可靠计时 ${s.totals.timed} / ${s.rows.length} 项</small></div></div>`;
    function changes(d, comparable = c.comparable) {
      return [
        ['cost', u],
        ['tokens', 'Token'],
        ['seconds', '秒'],
      ]
        .filter(([, unit]) => unit)
        .map(([k, unit]) => {
          const x = d[k],
            n = x.delta;
          if (n === null) return tag((k === 'seconds' ? '时间' : unit) + '差额未知');
          const dir = !comparable ? '试算差额' : n === 0 ? '相同' : n > 0 ? '预计节省' : '预计差额';
          return tag(
            dir +
              ' ' +
              num(n, k === 'seconds' ? 2 : 7) +
              ' ' +
              unit +
              (x.percent === null ? '' : ' · ' + num(x.percent, 2) + '%'),
            !comparable || n === 0 ? '' : n > 0 ? 'good' : 'caution',
          );
        })
        .join(' ');
    }
    const combination = (x) =>
      x.route ? x.route.model + ' / ' + x.route.effort + ' / ' + x.speed : '无可执行路线';
    const locks = (x) => [x.locks?.model, x.locks?.effort].filter(Boolean).join(' / ') || '未指定';
    function row(x, i) {
      const w = x.wait;
      return `<div class="estimate-card"><small>${h(labels[i])} · ${h(x.name)}</small>
     <h3>${h(combination(x))}</h3><small>${h(x.role)} · 任务锁 ${h(locks(x))}</small>
     <p>${value(x.cost, u)} · ${num(x.tokens)} Token</p>
     <p>${wait(x.seconds)}${w?.samples ? '（' + num(w.low, 2) + '–' + num(w.high, 2) + ' 秒，' + w.samples + ' 份）' : ''}</p>
     <div><small>放行预留 ${num(x.high)} Token${u ? ' · ' + value(x.highCost, u) : ''}</small></div>
     <small>${h({ planning: '规划估值', history: '历史中位', manual: '手填估算' }[x.basis] ?? '缺少估算')} · 验收样本 ${x.samples} · 首过 ${x.goals ? x.first + '/' + x.goals : '未知'} · 严重错误 ${x.goals ? x.severe : '未知'}</small>
     <div><small>${x.requestLimit ? '预计 ' + num(x.requests) + ' 请求，最多 ' + x.requestLimit + ' 次' : '请求上限不可保证'}</small></div>
     ${x.notes.map((t) => note(t)).join('')}</div>`;
    }
    const disabled = (s) => s.issues.length > 0;
    modal(
      '确认前对照 · ' + c.rows.length + ' 项',
      `<div class="compare-grid">${side(m, 0)}${side(r, 1)}</div>
   <div><h3>插件推荐相对${h(c.baseline)}</h3><small>差额为左侧减推荐，负数表示推荐用量更高或等待更长。</small>${c.comparable ? '<div class="row">' + changes(c.difference) + '</div>' : '<details><summary>仅供试算 · 查看算术差额</summary>' + changes(c.difference) + '</details>'}</div>
   <small>按当前费率重算待办委派，未计既有消耗、人工或另计项。时间为各项发送至回执中位数之和，未抵扣并行。缺费率、计时不足或路线受阻时对应合计未知。</small>
   ${c.spec.releaseTaskLocks ? note('插件侧已试算解除任务级组合锁。应用会改动锁定策略，保存对照不会解除锁定。') : ''}
   ${note(c.control + '。' + c.limit, 'hint')}
   ${c.excluded.length ? note('不计入对照的已锁定、人工、本地或暂停任务　' + c.excluded.join('、'), 'hint') : ''}
   ${[m, r].map((s, i) => [...s.issues.map((x) => note(labels[i] + ' · ' + x, 'danger')), ...s.warnings.map((x) => note(labels[i] + ' · ' + x))].join('')).join('')}
   ${c.rows
     .map(
       (
         x,
         i,
       ) => `<section class="compare-row"><div class="row spread"><h3>${h(x.id)} · ${h(m.rows[i].title)}</h3>${tag(x.grade, x.grade === '受阻' ? 'danger' : x.grade === '仅供试算' ? 'caution' : '')}</div>
     <p class="sub">当前　${h(x.current.role)} · ${h(combination(x.current))} · 任务锁 ${h(locks(x.current))}</p>
     <div class="compare-grid">${row(m.rows[i], 0)}${row(r.rows[i], 1)}</div>
     <div class="row">${changes(x.difference)}</div>
     ${x.standardChange ? note('交付标准已变化，请核对人设与验收条件。') : ''}
     <p class="sub">${h(x.reasons.join('。'))}</p><small>${h(r.rows[i].reasons.join('。'))}</small>
     <label class="choice">本项选择<select data-adopt="${h(x.id)}" aria-label="采纳 ${h(x.id)}">${opts([['', '保持当前'], ...(m.rows[i].route ? [['manual', '采用' + c.baseline]] : []), ...(r.rows[i].route ? [['recommended', '采用插件推荐']] : [])], '')}</select></label></section>`,
     )
     .join('')}
   <p class="sub">逐项采纳保留当前全局偏好。跨偏好的新组合会锁定到所选任务。保存后仍需单独确认。</p>
   <details><summary>整套应用与全局偏好</summary><div class="row">${btn('useManual', '整套预览' + c.baseline, '', '', disabled(m))}${btn('useAuto', '全部采用推荐并更新偏好 · ' + preferences[c.spec.preference], '', '', disabled(r))}</div></details>`,
      btn('compareBack', '调整对照') +
        btn('saveBaseline', '仅保存对照', '', '', disabled(m)) +
        btn('previewPicks', '预览所选变更', 'main', '', true),
    );
    const selects = [...document.querySelectorAll('[data-adopt]')];
    for (const el of selects)
      el.onchange = () => {
        const n = selects.filter((x) => x.value).length;
        const preview = $('[data-do="previewPicks"]');
        preview.disabled = !n;
        preview.textContent = '预览所选变更 · ' + n + ' 项';
      };
  }
  function selection(action, c) {
    const picks =
      action === 'previewPicks'
        ? [...document.querySelectorAll('[data-adopt]')]
            .filter((el) => el.value)
            .map((el) => ({ id: el.dataset.adopt, side: el.value }))
        : c.rows.map((x) => ({ id: x.id, side: action === 'useAuto' ? 'recommended' : 'manual' }));
    return { picks, globalPreference: action === 'useAuto' };
  }
  return { editor, read, results, selection };
}
