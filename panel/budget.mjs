const num = (v) =>
  Number.isFinite(v) ? v.toLocaleString('zh-CN', { maximumFractionDigits: 12 }) : '未知';
const moneyUnits = ['credits', 'API-USD', 'API-CNY'];
const priced = (u) => moneyUnits.includes(u);
const names = {
  tokens: '仅 Token',
  subscription: '套餐用量',
  credits: '积分',
  'API-USD': 'API 美元',
  'API-CNY': 'API 人民币',
};
const money = (v, u) => (Number.isFinite(v) && priced(u) ? num(v) + ' ' + names[u] : '未知');
const showRoute = (r) => r.model + ' / ' + r.effort;
const sources = { planning: '本地规划', manual: '手填估算', history: '已验收中位数' };
const overhead = {
  main: '主会话',
  planning: '前期规划',
  handoff: '额外交接',
  review: '额外复核',
  other: '其他',
};
const rateLabels = { input: '普通输入', output: '输出', cacheRead: '缓存读取', cacheWrite: '缓存写入' };
const size = (t) => num(t) + ' Token';
const fmtCost = (t, u) => (priced(u) ? money(t, u) : '未折算');
const seconds = (n) => (Number.isFinite(n) ? num(Number(n.toFixed(3))) + ' 秒' : '未知');
const waits = (w) =>
  w?.samples
    ? seconds(w.median) + '（' + seconds(w.low) + ' 至 ' + seconds(w.high) + '，' + w.samples + ' 份）'
    : '未知，缺少可用计时';
const freq = (x, n) => num(x) + ' / ' + num(n);

export function budgetUI({ $, h, btn, tag, kv, note, opts, statuses, modal }) {
  function estimate(row, detailed = false, compact = false) {
    const f = row.estimate;
    if (!f) return '';
    if (!f.route)
      return f.basis === 'local'
        ? '<small>本地执行 · 0 次模型调用</small>'
        : '<small>没有可预估的受管路线</small>';
    const hist = f.history,
      sub = row.contract.budget?.task;
    const request = f.requestLimit
      ? `预计 ${num(f.requests)} 次 · 上限 ${f.requestLimit} 次 · 可重试 ${f.retryLimit} 次`
      : row.contract.mode === 'codex-worker'
        ? '1 工作轮 · 请求次数未知，无法硬限'
        : '1 次模拟派遣 · 不限真实请求';
    const previous = hist.samples
      ? `同类 ${hist.samples} 次已验收 · 中位 ${size(hist.median)}${hist.reliable ? '' : ' · 仅供参考'}`
      : '无完整验收样本';
    const method =
      f.basis === 'planning'
        ? '按指令、材料大小、工作类型与交接估算，未调用模型。未含未知重试或超长输出。'
        : f.basis === 'history'
          ? '同项目、同宿主、相近输入规模、相同交接与写入需求、相同工作类型和判断难度、同模型及档位的已验收记录。通常值按样本中位数预计，放行预留分别取规划和历史上沿的较高值。'
          : '手填本项预计总输入和输出，含计划内续步。';
    const cost = priced(f.unit)
      ? Number.isFinite(f.cost)
        ? money(f.cost, f.unit)
        : '未知，缺少费率或计量'
      : f.unit === 'subscription'
        ? '套餐扣量未知'
        : '未折算，未设置金额费率';
    const expectedWait =
      hist.reliable && hist.wait?.samples >= 3
        ? seconds(hist.wait.median)
        : '未知，同类可靠计时不足 3 份';
    const summary = `<div class="forecast-line"><b>预计 ${size(f.tokens)}${priced(f.unit) ? ' · ' + money(f.cost, f.unit) : ''}</b><span>${request}</span></div><div class="forecast-facts"><span>费用　${cost}</span><span>等待　${expectedWait}</span></div><small>${row.confirmedEstimate ? '批准时 · ' : ''}${sources[f.basis]} · ${previous}</small>`;
    const reserve = f.planning
      ? '<small>放行预留 ' +
        size(f.high) +
        (priced(f.unit) ? ' · ' + money(f.highCost, f.unit) : '') +
        (f.basis === 'manual'
          ? ' · 按手填整次用量'
          : f.basis === 'history'
            ? ' · 规划与历史取高'
            : ' · 按本次材料规划上沿') +
        '</small>'
      : '<small>旧版批准上沿 ' + size(f.high) + '</small>';
    if (compact)
      return `<div class="quick-estimate"><small>预计 ${size(f.tokens)} · ${h(request)} · ${sources[f.basis]} · ${previous}</small>${reserve}</div>`;
    const m = f.suggestion;
    const suggestion = m
      ? note(
          `${m.reason === 'quality' ? '首次通过率更高，建议复核' : m.reason === 'speed' ? '历史达标等待较短，可比较' : '历史达标消耗较低，可比较'} ${showRoute(m.route)}。每件通过验收的交付用量从 ${m.metric === 'tokens' ? size(m.before) : money(m.before, f.unit)} 到 ${m.metric === 'tokens' ? size(m.after) : money(m.after, f.unit)}。差额 ${m.delta > 0 ? '+' : ''}${m.metric === 'tokens' ? size(m.delta) : money(m.delta, f.unit)}，备选首次通过 ${freq(m.history.firstPassed, m.history.goals)}。含失败的每份达标等待从 ${seconds(m.waitBefore)} 到 ${seconds(m.waitAfter)}。只提供建议。`,
          'hint',
        )
      : '';
    const body =
      kv({
        历史等待: waits(hist.wait),
        计时口径: '从首次放行至终态回执，含工具和重试，不含人工验收。样本不足 3 份时只展示观察值。',
        ...(f.planning
          ? {
              规划上沿:
                size(f.planning.high) +
                (priced(f.unit) ? ' · ' + money(f.planning.highCost, f.unit) : ''),
              交接计入:
                f.materials.handoffBytes +
                ' B 已确定，' +
                f.materials.pending +
                ' 份待验收，每份最多预留 8 KiB',
              指令与材料: f.materials.bytes + ' B · 继承上下文估计 ' + size(f.materials.inherited),
              历史观察范围: hist.samples ? size(hist.low) + ' 至 ' + size(hist.high) : '无',
              预留规则: f.rule + ' · 实际消耗可能超出预留',
            }
          : { 旧版估算范围: size(f.low) + ' 至 ' + size(f.high) }),
        ...(f.input != null
          ? { 预计输入输出: num(f.input) + ' / ' + num(f.output) + ' · 假设无缓存命中' }
          : {}),
        ...(sub?.tokenLine ? { 本项提示线: size(sub.tokenLine) } : {}),
        ...(sub?.costLine ? { 本项费用线: money(sub.costLine, f.unit) } : {}),
        过往尝试: hist.starts + ' 次，失败或中断 ' + hist.failed + ' 次',
        历史已见用量: hist.starts ? size(hist.tokens) : '无记录',
        历史覆盖: freq(hist.measured, hist.steps) + ' 个计量单元',
        ...(hist.groups.length
          ? {
              历史已见费用: hist.groups
                .map((g) => money(g.known, g.unit) + '，缺 ' + g.missing + ' 次')
                .join(' · '),
            }
          : {}),
        ...(hist.externalErrors
          ? { 退回原因: hist.externalErrors + ' 次涉及材料、工具或其他问题，建议先检查工作条件' }
          : {}),
        ...(priced(f.unit)
          ? {
              费用估算上沿: money(f.highCost, f.unit),
              '费率 / 百万 Token': Object.entries(rateLabels)
                .map(([k, label]) => label + ' ' + num(row.contract.budget?.rates?.[f.route.model]?.[k]))
                .join(' · '),
            }
          : {}),
        首次验收通过: freq(hist.firstPassed, hist.goals),
        通过一项平均:
          hist.tokensPerAccepted === null ? '暂无可靠数据' : size(hist.tokensPerAccepted) + '（含失败）',
        本项已使用: row.spent?.starts ? size(row.spent.tokens) : '无已发送记录',
        ...(f.alternative
          ? {
              备选:
                showRoute(f.alternative.route) +
                ' · ' +
                size(f.alternative.tokens) +
                (priced(f.unit) ? ' · ' + money(f.alternative.cost, f.unit) : '') +
                ' · ' +
                f.alternative.samples +
                ' 个样本 · 等待 ' +
                waits(f.alternative.wait),
            }
          : {}),
      }) +
      '<p class="sub">' +
      h(method) +
      ' 费用按手填费率折算。样本不足时沿用任务规则。</p>';
    return `<div class="forecast">${summary}${reserve}${(row.budgetPauses ?? []).map((x) => note(x + '，启动时将暂停', 'danger')).join('')}${(
      row.budgetWarnings ?? []
    )
      .filter((x) => !row.budgetPauses?.includes(x))
      .map((x) => note(x))
      .join(
        '',
      )}${suggestion}${detailed ? body : '<details><summary>估算依据与历史</summary>' + body + '</details>'}</div>`;
  }
  function summary(s, review = false, compact = false) {
    if (!s) return '';
    const p = s.policy,
      f = s.forecast,
      u = s.unit,
      t = s.totals,
      remain = s.remaining;
    const line = (label, value, limit) => {
      const meter =
        limit != null && Number.isFinite(value)
          ? `<meter min="0" max="${limit}" value="${Math.max(0, Math.min(value, limit))}" aria-label="${h(label)}"></meter>`
          : '';
      return `<div class="meter-label"><span>${h(label)}</span><strong>${num(value)}${limit == null ? '' : ' / ' + num(limit)}</strong></div>${meter}`;
    };
    return `<section class="card panel stack budget-summary"><div class="row spread"><h3>${review ? '所选任务预计消耗' : '待办预计消耗'}</h3>${tag(names[u])}</div>
 <div class="forecast-number">${size(f.tokens)}</div>
 <small>${f.starts} 项受管工作 · ${fmtCost(f.cost, u)}${f.requestLimit != null && f.starts ? ' · 预计 ' + num(f.requests) + ' 次请求，最多 ' + num(Math.min(f.requestLimit, remain.requests ?? Infinity)) + ' 次' : ''}</small>
 <small>待办预留合计 ${size(f.high)}${priced(u) ? ' · ' + money(f.highCost, u) : ''} · 领取时占用</small>
 ${compact ? '<details><summary>额度占用、另计项与计量覆盖</summary>' : ''}
 ${line('启动与占用', s.used.starts, p.startLimit)}
 ${(f.requestLimit != null && f.starts) || p.requestLimit != null ? line('已放行及预留请求', s.used.requests, p.requestLimit) : ''}
 ${line('已见与预留 Token', s.used.tokens, p.tokenLine)}
 ${p.tokenLine != null ? '<small>Token 余额 ' + num(remain.tokens) + '</small>' : ''}
 ${priced(u) ? line('费用占用 · ' + names[u], s.used.cost, p.costLine) : ''}
 ${p.costLine != null ? '<small>费用余额 ' + money(remain.cost, u) + '</small>' : ''}
 ${remain.requests != null ? '<small>剩余 ' + num(remain.requests) + ' 次方案请求</small>' : ''}
 <p class="sub">${p.action === 'pause' ? '估算超线或缺少所需数据时暂停新调用。' : 'Token 与费用线仅作提醒。'}实际消耗可超出估算。${s.extra.entries ? '另计项已纳入占用。' : '主会话、规划和外部复核未计入。'}</p>
 ${compact ? '</details>' : ''}
 ${s.paused.length ? note('按当前数据，' + s.paused.join('、') + ' 将暂停启动。请调整预算或缩小任务范围。', 'danger') : ''}${s.stops.map((x) => note(x, 'danger')).join('')}${s.warnings.map((x) => note(x)).join('')}
 ${review ? kv({ 估算上沿: size(f.high), ...(priced(u) ? { 费用上沿: money(f.highCost, u) } : {}), 已知消耗: size(t.tokens), 计量覆盖: freq(t.measured, t.steps), 费用口径: priced(u) ? '按本次费率估算，非账单' : '没有适用的金额费率' }) : btn('budget', '设置预算与费率', 'big')}
 </section>`;
  }
  function editor(plan) {
    const p = plan.source.budget ?? {},
      unit = p.unit ?? 'tokens',
      isDSH = plan.host.live && plan.host.host === 'dsh';
    function input(id, label, v, step = 1, min = 0) {
      return `<label>${h(label)}<input id="${id}" type="number" min="${min}" step="${step}" placeholder="未设置" value="${h(v)}"></label>`;
    }
    const amount = (id, label, v) => input(id, label, v, '0.000001');
    const wire = isDSH ? input('budget-requests', '方案请求总上限', p.requestLimit, 1, 1) : '';
    const activeRows = plan.rows.filter((r) => r.contract.method === 'agent');
    return `<div class="stack"><p class="sub">本方案所有版本共用已发生的消耗。更改后预览差异，再重新确认受影响的任务。</p>
 <h3>方案上限</h3><div class="fields">${input('budget-start', '模型任务启动上限', p.startLimit, 1, 1)}${wire}</div>
 ${note(isDSH ? '方案请求总数含首次、工具续步及重试。在途任务会预留首次请求。' : '可限制启动次数。该入口无法承诺每个工作轮只对应一次模型请求。', 'hint')}
 <h3>用量与费用提示</h3>
 <div class="fields"><label>计费方式<select id="budget-unit">${opts(Object.entries(names), unit)}</select></label><label>超线处理<select id="budget-action">${opts(
   [
     ['warn', '提示并继续'],
     ['pause', '暂停新调用'],
   ],
   p.action ?? 'warn',
 )}</select></label>
 ${input('budget-tokens', '方案 Token 提示线', p.tokenLine, 1, 1)}
 <div data-priced>${amount('budget-cost', '方案费用提示线', p.costLine)}</div></div>
 <p class="sub">暂停时按预计区间上沿预留。Token 和金额没有硬上限，已发请求仍可能计费。缺少所需计量或价格时也会暂停。</p>
 <div data-priced class="stack"><h3>每百万 Token 费率</h3><p class="sub">按账户计费单位手填。留空代表未知，免费请填 0。切换计费方式会清空表单中的费率和费用金额，请重新填写。不同单位不相加。</p>
 ${plan.host.models
   .map(
     (m, i) =>
       `<div><strong>${h(m.model)}</strong><div class="fields">${Object.entries(rateLabels)
         .map(([k, label]) => amount('rate-' + i + '-' + k, label, p.rates?.[m.model]?.[k]))
         .join('')}</div></div>`,
   )
   .join('')}</div>
 <h3>逐项调整</h3><p class="sub">手填值是一次派遣的总输入和总输出，留空优先使用同类验收记录。</p>
 ${activeRows
   .map((r, i) => {
     const o = p.tasks?.[r.id] ?? {},
       a = 'item-' + i + '-';
     return `<details><summary>${h(r.id + ' · ' + r.title)}</summary><div class="fields">${isDSH ? input(a + 'requestLimit', '请求上限，默认 ' + plan.source.requestLimit, o.requestLimit, 1, 1) + input(a + 'retryLimit', '其中可重试次数', o.retryLimit) : ''}
 ${input(a + 'input', '预计输入 Token', o.estimate?.input)}${input(a + 'output', '预计输出 Token', o.estimate?.output, 1, 1)}
 ${input(a + 'tokenLine', '本项累计 Token 提示线', o.tokenLine, 1, 1)}<div data-priced>${amount(a + 'costLine', '本项累计费用提示线', o.costLine)}</div></div></details>`;
   })
   .join('')}
 <details><summary>额外用量与费用</summary><p class="sub">仅填写未被模型计量覆盖的部分。请勿重复填入委派已包含的输入或重试。未填写的项目不计入占用。</p><div class="fields">
 ${Object.entries(overhead)
   .map(
     ([k, label]) =>
       input('extra-' + k + '-tokens', label + ' Token', p.overhead?.[k]?.tokens) +
       '<div data-priced>' +
       amount('extra-' + k + '-cost', label + ' 费用', p.overhead?.[k]?.cost) +
       '</div>',
   )
   .join('')}</div></details></div>`;
  }
  function togglePrices(reset = false) {
    if (reset) for (const node of document.querySelectorAll('[data-priced] input')) node.value = '';
    const visible = priced($('#budget-unit').value);
    for (const node of document.querySelectorAll('[data-priced]')) node.hidden = !visible;
  }
  function read(plan) {
    const p = { unit: $('#budget-unit').value, action: $('#budget-action').value };
    const amount = priced(p.unit);
    const field = (out, key, id) => {
      const el = $('#' + id);
      if (el?.validity.badInput) throw Error('请检查预算数字');
      if (el?.value) out[key] = Number(el.value);
    };
    field(p, 'startLimit', 'budget-start');
    field(p, 'requestLimit', 'budget-requests');
    field(p, 'tokenLine', 'budget-tokens');
    if (amount) {
      field(p, 'costLine', 'budget-cost');
      plan.host.models.forEach(({ model }, i) => {
        const rate = {};
        for (const k of Object.keys(rateLabels)) field(rate, k, 'rate-' + i + '-' + k);
        if (Object.keys(rate).length) (p.rates ??= {})[model] = rate;
      });
    }
    plan.rows
      .filter((r) => r.contract.method === 'agent')
      .forEach((r, i) => {
        const row = {},
          estimate = {},
          a = 'item-' + i + '-';
        for (const k of ['requestLimit', 'retryLimit', 'tokenLine', ...(amount ? ['costLine'] : [])])
          field(row, k, a + k);
        for (const k of ['input', 'output']) field(estimate, k, a + k);
        if (Object.keys(estimate).length) row.estimate = estimate;
        if (Object.keys(row).length) (p.tasks ??= {})[r.id] = row;
      });
    for (const k of Object.keys(overhead)) {
      const v = {};
      field(v, 'tokens', 'extra-' + k + '-tokens');
      if (amount) field(v, 'cost', 'extra-' + k + '-cost');
      if (Object.keys(v).length) (p.overhead ??= {})[k] = v;
    }
    return p;
  }

  function breakdown(run) {
    if (!run.records.length) return '';
    const names = { first: '首次', retry: '自动重试', tool: '工具续步', turn: '工作轮' };
    return `<details><summary>计量明细 · ${freq(run.measured, run.steps)}</summary>${run.records
      .map((r, i) => {
        const v = r.usage;
        return `<p>${i + 1} · ${h(names[r.kind] ?? '事件')}${Number.isInteger(r.status) ? ' · HTTP ' + r.status : ''} · ${size(v?.totalTokens)} · ${fmtCost(r.cost, run.unit)}</p><small>普通输入 / 输出 ${freq(v?.input, v?.output)} · 缓存读 / 写 ${freq(v?.cacheRead, v?.cacheWrite)} · 其中推理 ${num(v?.reasoning)}</small>`;
      })
      .join('')}</details>`;
  }
  function stats(plan) {
    const s = plan.budgetSummary,
      t = s.totals,
      items = plan.usage.filter((x) => x.started);
    const extra = s.policy.overhead;
    const host = plan.host.live ? (plan.host.host === 'codex' ? '工作轮' : '放行请求') : '模拟事件';
    const perModel = new Map();
    for (const a of items) {
      const key = showRoute(a.route);
      const data = perModel.get(key) ?? { runs: 0, passed: 0, tokens: null, missing: 0 };
      data.runs++;
      if (a.accepted) data.passed++;
      if (a.tokens != null) data.tokens = (data.tokens ?? 0) + a.tokens;
      data.missing += a.steps - a.measured;
      perModel.set(key, data);
    }
    return `<section class="card panel stack"><div class="row spread"><h2>使用统计</h2>${btn('report', '导出脱敏统计')}</div>
 <div class="total"><div><b>${num(t.tokens)}</b><small>已见 Token</small></div><div><b>${freq(t.measured, t.steps)}</b><small>已计量 / ${host}</small></div><div><b>${freq(t.accepted, t.goals)}</b><small>通过 / 已启动任务</small></div></div>
 ${kv({
   批准次数: plan.approvals.length,
   启动次数: t.starts,
   发送至回执:
     items.length && items.every((x) => Number.isFinite(x.waitSeconds))
       ? seconds(items.reduce((total, x) => total + x.waitSeconds, 0)) + ' · 逐次累加'
       : '未知，含未计时项或尚未开始',
   请求次数: num(t.requests),
   自动重试: num(t.retries),
   重试通知: num(t.retrySignals),
   '重试已见 Token': num(t.retryTokens),
   '普通输入 / 输出': freq(t.input, t.output),
   '缓存读 / 写': freq(t.cacheRead, t.cacheWrite),
   '其中推理 Token': num(t.reasoning),
   '失败、中断或隔离': t.failed + ' 次 · ' + (t.failed ? size(t.failedTokens) : '无'),
   待对账: t.unknown + ' 次',
   首次通过: freq(t.firstPassed, t.goals),
   严重错误: t.severe + ' 次人工标记',
   人工修改:
     (t.reviewMinutes == null ? '未填' : t.reviewMinutes + ' 分钟') + ' · ' + t.timed + ' 次有记录',
   每项达标用量: t.tokensPerAccepted == null ? '用量不全或尚未通过' : size(t.tokensPerAccepted),
   每项达标费用: t.costPerAccepted == null ? '无法折算' : money(t.costPerAccepted, t.groups[0].unit),
 })}
 ${t.groups.map((g) => note('按批准时费率折算已见用量 · ' + money(g.known, g.unit) + ' · ' + g.missing + ' 次费用不完整', 'hint')).join('')}
 <p class="sub">达标用量含所有受管尝试，按已验收工作项计算。缓存、推理和重试为其中用量。额外用量另列，未取得服务方账单。Codex 的覆盖仅以工作轮回报为准，无法统计宿主内部所有请求。</p>
 ${extra ? kv(Object.fromEntries(Object.entries(extra).map(([k, v]) => [overhead[k], size(v.tokens) + ' · ' + money(v.cost, s.unit)]))) : ''}
 </section>
 <section class="card panel stack"><div class="row spread"><h3>按合格交付统计</h3>${btn('trialView', '核对整份交付')}</div>
 <p class="sub">当前方案合并为一个目标，全部必要步骤通过后计为合格。含历次失败和返工。可查看重叠等待、人工计时与缺失项，另存脱敏对照表。</p></section>
 <section class="card panel stack"><h3>按批准的模型和档位</h3>
 ${[...perModel].map(([key, d]) => `<div class="usage-item"><strong>${h(key)}</strong><p>${size(d.tokens)} · 验收 ${freq(d.passed, d.runs)} · 缺 ${d.missing} 笔</p></div>`).join('') || '<small>尚无受管模型任务。</small>'}
 </section>
 <section class="card panel stack"><h3>预计与结果</h3>
 ${plan.rows
   .filter((r) => r.contract.method === 'agent')
   .map((r) => {
     const a = items.filter((x) => x.task === r.id);
     return `<div class="usage-item"><h3>${h(r.id + ' · ' + r.title)}</h3>${estimate(r)}
 ${a
   .map((x) => {
     const before = x.approved;
     return `<div class="row">${tag(statuses[x.state])}<span>${h(showRoute(x.route))}</span></div><p>批准时 ${size(before?.tokens)} · ${fmtCost(before?.cost, before?.unit)}，已见 ${size(x.tokens)} · ${fmtCost(x.knownCost, x.unit)} · 发送至回执 ${seconds(x.waitSeconds)}${x.coverage ? '' : ' · 缺少完整计量'}</p>${breakdown(x)}`;
   })
   .join('')}</div>`;
   })
   .join('')}</section>`;
  }
  function report(plan) {
    // v1 has no separate preparation field. Preserve its three categories and total.
    const timing = structuredClone(plan.timing.summary);
    if (timing.human.preparation != null) {
      timing.human.operation = (timing.human.operation ?? 0) + timing.human.preparation;
      delete timing.human.preparation;
    }
    const data = {
      format: 'agent-rolecast/usage-v1',
      timing,
      host: plan.host.host,
      version: plan.host.version,
      live: plan.host.live,
      totals: plan.budgetSummary.totals,
      approvals: plan.approvals.length,
      extra: plan.budgetSummary.extra,
      unit: plan.budgetSummary.unit,
      runs: plan.usage.map(
        ({
          kind,
          demand,
          state,
          route,
          steps,
          measured,
          tokens,
          requests,
          retries,
          unit,
          cost,
          waitSeconds,
          transfer,
          feedback,
          approved,
          records,
        }) => ({
          kind,
          demand,
          state,
          route,
          steps,
          measured,
          tokens,
          requests,
          retries,
          unit,
          cost,
          waitSeconds,
          transfer,
          feedback,
          approved,
          records: records.map(({ kind, usage, status, cost, drift }) => ({
            kind: ['first', 'retry', 'tool', 'turn'].includes(kind) ? kind : 'unknown',
            usage,
            status: Number.isInteger(status) ? status : null,
            cost,
            drift: !!drift,
          })),
        }),
      ),
    };
    download(data, 'rolecast-usage.json');
  }
  function download(data, name) {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
    );
    const a = document.createElement('a');
    a.download = name;
    a.href = url;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function delivery({ sheet, summary }) {
    const g = summary.groups[0],
      t = g.time;
    const label = {
      unstarted: '未开始',
      pending: '未决',
      failed: '失败或已停止',
      first: '首过',
      revised: '修订后通过',
    }[g.results[0].result];
    modal(
      '整份交付 · ' + label,
      note(
        (sheet.goals[0].source === 'simulation' ? '本地模拟 · ' : '') +
          '本方案计为一个目标。拆分、返工或重新派遣不增加交付数。',
        'hint',
      ) +
        kv({
          '合格 / 目标': freq(g.accepted, g.goals),
          '必要步骤 / 其中核包': freq(g.steps, sheet.steps.filter((s) => s.kind === 'package').length),
          '启动 / 再次派遣': freq(g.starts, g.repeatedStarts),
          '失败 / 人工退回': freq(g.failedStarts, g.returned),
          '计量笔数 / 可见笔数': freq(g.coverage.measured, g.coverage.records),
          已见用量: size(g.knownTokens),
          每份合格用量: size(g.tokensPerAccepted),
          每份合格费用估算: money(g.costPerAccepted, g.unit),
          已见逐轮等待: seconds(t.knownWaitSeconds),
          扣除重叠的等待: seconds(t.waitUnionSeconds),
          已记人工区间: seconds(t.knownActiveSeconds),
          其中返工: seconds(t.phases.rework),
          另列补录: seconds(t.manualSeconds),
          完整人工主动时间: seconds(t.activeSeconds),
          端到端扣除离席: seconds(t.elapsedSeconds),
        }) +
        g.coverage.costs
          .map((c) =>
            note('已见 ' + money(c.known, c.unit) + ' · 完整费用 ' + freq(c.complete, c.entries), 'hint'),
          )
          .join('') +
        note(
          '人工与等待可重叠。零合格、用量不全、混合单位或在途时，相应单价保持未知。另计项目按新增开销处理，请排除已包含在回执中的项目。',
          'hint',
        ) +
        note(
          '导出仅含本次临时编号、相对时间、状态与计量，不含原稿、指令、账户和线程。对照表不能启动任务。',
          'hint',
        ),
      '<button type="button" class="main" id="download-trial">导出交付对照表</button>',
    );
    $('#download-trial').onclick = () => download(sheet, 'rolecast-trials-v2.json');
  }
  return {
    estimate,
    summary,
    editor,
    togglePrices,
    read,
    stats,
    report,
    delivery,
    download,
    overhead,
    size,
    money,
    seconds,
    freq,
  };
}

// A single plan is one delivery. Only keys generated for this export may link
// attempts, steps and overhead. Local routes, notes, dates and IDs stay here.
export function trialSheet(plan, clock) {
  const usage = Map.groupBy(plan.usage, (x) => x.task);
  const work = [...plan.rows];
  const known = new Set(work.map((r) => r.id));
  for (const id of usage.keys()) if (!known.has(id)) work.push({ id, retired: true });
  let next = 0;
  const steps = work.map((row, i) => {
    const attempts = (usage.get(row.id) ?? []).map((a) => {
      const start = clock.offset(a.at);
      const span = start != null && Number.isFinite(a.waitSeconds);
      const sent = !!a.started;
      const reason = a.feedback?.reason;
      return {
        id: 'A' + ++next,
        sent,
        status: a.unknown ? 'unknown' : a.accepted ? 'accepted' : a.failed ? 'failed' : 'pending',
        firstPass: a.accepted ? a.first && !(a.feedback?.minutes > 0) : a.failed ? false : null,
        severe: a.feedback?.severe ?? null,
        reason: [
          'reasoning',
          'implementation',
          'format',
          'coverage',
          'materials',
          'tool',
          'other',
        ].includes(reason)
          ? reason
          : null,
        steps: a.steps,
        measured: a.measured,
        tokens: a.tokens ?? null,
        unit: a.unit,
        cost: a.knownCost ?? null,
        costComplete: a.cost != null,
        cacheRead: a.cacheRead ?? null,
        requests:
          plan.host.live && plan.host.host === 'dsh' && sent && a.requests > 0 ? a.requests : null,
        retries: plan.host.live ? a.retries : null,
        ...(span
          ? { wait: [start, Number((start + a.waitSeconds).toFixed(9))] }
          : { waitSeconds: a.waitSeconds ?? null }),
      };
    });
    const kind = row.retired
      ? 'retired'
      : row.contract.method === 'agent'
        ? 'agent'
        : row.contract.method === 'script'
          ? 'package'
          : 'manual';
    const status =
      row.state === 'accepted'
        ? 'accepted'
        : ['failed', 'cancelled', 'quarantined', 'abandoned'].includes(row.state)
          ? 'failed'
          : row.state === 'unknown'
            ? 'unknown'
            : attempts.length ||
                ['claimed', 'completed', 'sending', 'running', 'stopping'].includes(row.state)
              ? 'pending'
              : 'unstarted';
    return { id: 'S' + (i + 1), kind, status, attempts };
  });
  const extra = Object.values(plan.budgetSummary.policy.overhead ?? {}).map((x, i) => ({
    id: 'E' + (i + 1),
    allocation: 'additional',
    tokens: x.tokens ?? null,
    cost: x.cost ?? null,
    unit: plan.budgetSummary.unit,
  }));
  const packages = steps.filter((s) => s.kind === 'package');
  const done = plan.rows.every((r) => r.state === 'accepted');
  const goal = {
    id: 'G1',
    sample: 'T1',
    phase: 'personal',
    source: plan.host.live ? 'human' : 'simulation',
    host: plan.host.host,
    method: 'plugin',
    order: 1,
    criteria: 'plan-v1',
    steps: steps.map((s) => s.id),
    overhead: extra.map((x) => x.id),
    package: !packages.length
      ? 'none'
      : packages.every((s) => s.status === 'accepted')
        ? 'accepted'
        : packages.some((s) => s.status === 'failed')
          ? 'failed'
          : 'pending',
    stop: done ? 'finished' : clock.stopped ? 'stopped' : 'open',
    timing: clock.timing,
  };
  return { format: 'agent-rolecast/trials-v2', goals: [goal], steps, overhead: extra };
}
