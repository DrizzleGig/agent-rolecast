export function overviewUI({ $, h, btn, kv, note, tag, opts, api, modal, budget }) {
  const { download, overhead, size, money, seconds, freq } = budget;
  let plans = [];
  const selected = () => plans.filter((_, i) => $('#plan-' + i).checked);
  const modes = {
    unknown: '不确定，暂不计算单价',
    shared: '同一笔，只计一次',
    additional: '逐份新增，分别计入',
    included: '已含在回执中，排除',
  };
  function update() {
    const rows = selected();
    const repeated = Object.entries(overhead)
      .map(([key, label]) => {
        const extra = rows.filter((p) => p.extra[key]);
        if (!extra.length) return '';
        return `<label>${label} · ${extra.length} 笔
     <select data-expense="${key}">${opts(Object.entries(modes), extra.length > 1 ? 'unknown' : 'additional')}</select></label>`;
      })
      .join('');
    $('#expenses').innerHTML = repeated
      ? '<h3>另计项目</h3>' +
        note('更改所选方案后会重置口径。同一笔须核对金额和单位。', 'hint') +
        repeated
      : '';
    $('#total-plans').textContent = '已选 ' + rows.length + ' 份，请选 2 至 32 份';
    $('[data-do="aggregate"]').disabled = rows.length < 2 || rows.length > 32;
  }
  async function select(current) {
    plans = await api('portfolioList');
    const list = plans
      .map(
        (p, i) => `<label class="card panel stack">
   <span><input type="checkbox" id="plan-${i}" ${p.id === current ? 'checked' : ''}> ${h(p.goal)}</span>
   <small>${h(p.host)} · ${h(p.id.slice(0, 8))} · 第 ${p.rev} 版 ${p.original ? ' · 重建自 ' + h(p.original.slice(0, 8)) : ''}</small>
   ${Object.entries(p.extra)
     .map(([k, x]) => `<small>${h(overhead[k])} · ${size(x.tokens)} · ${money(x.cost, p.unit)}</small>`)
     .join('')}</label>`,
      )
      .join('');
    modal(
      '跨方案汇总',
      note('只读取当前账本。每份方案默认计一个目标。重建前后的工作可合并核算。', 'hint') +
        `<div class="stack" id="portfolio-list">${list || '当前账本还没有方案。'}</div>
     <label>重建关系<select id="recovery-mode">${opts(
       [
         ['together', '原方案与重建方案合为一份交付'],
         ['separate', '各自计为独立方案'],
       ],
       'together',
     )}</select></label>
     <section class="stack" id="expenses"></section>`,
      '<span id="total-plans" aria-live="polite"></span>' + btn('aggregate', '查看汇总', 'main'),
    );
    $('#portfolio-list').onchange = update;
    update();
  }
  const resultNames = {
    unstarted: '未开始',
    pending: '未决',
    failed: '失败',
    first: '首轮合格',
    revised: '返工后合格',
  };
  async function aggregate() {
    const spec = {
      plans: selected().map(({ id, rev, tick }) => ({ id, rev, tick })),
      recovery: $('#recovery-mode').value,
      expenses: Object.fromEntries(
        [...document.querySelectorAll('[data-expense]')].map((x) => [x.dataset.expense, x.value]),
      ),
    };
    const result = await api('portfolio', { spec });
    const { summary, sheet } = result;
    modal(
      '跨方案汇总 · ' + result.plans + ' 份方案 / ' + summary.goals + ' 个目标',
      note(
        '识别到 ' +
          result.links +
          ' 条重建关系，' +
          (spec.recovery === 'together' ? '已按交付合并，保留历次用量。' : '按独立方案核算。'),
        'hint',
      ) +
        result.repeated
          .map((x) =>
            note(
              overhead[x.category] + ' · ' + x.count + ' 笔 · ' + modes[x.mode],
              x.mode === 'unknown' ? 'caution' : 'hint',
            ),
          )
          .join('') +
        summary.groups
          .map(
            (g) =>
              `<section class="card panel stack"><h3>${h(g.host)} ${tag(g.source === 'simulation' ? '本地模拟' : '宿主记录')}</h3>${kv(
                {
                  '合格 / 目标': freq(g.accepted, g.goals),
                  '未决 / 未开始': freq(g.pending, g.unstarted),
                  '失败目标 / 人工退回': freq(g.failed, g.returned),
                  必要步骤: g.steps,
                  '启动 / 再次派遣': freq(g.starts, g.repeatedStarts),
                  '已计量 / 可见': freq(g.coverage.measured, g.coverage.records),
                  已见用量: size(g.knownTokens),
                  每份合格用量: size(g.tokensPerAccepted),
                  每份合格费用估算: money(g.costPerAccepted, g.unit),
                  已见逐轮等待: seconds(g.time.knownWaitSeconds),
                  扣除重叠的等待: seconds(g.time.waitUnionSeconds),
                  已记人工区间: seconds(g.time.knownActiveSeconds),
                  完整人工主动时间: seconds(g.time.activeSeconds),
                },
              )}<small>${g.results.map((r) => h(r.goal) + ' ' + resultNames[r.result]).join(' · ')}</small></section>`,
          )
          .join('') +
        note(
          '已见用量可能包含尚未分摊的重复开销。未决、分摊不明或计量不足时，相关单价为未知。导出只保留临时编号、相对时间、状态与计量。',
          'hint',
        ),
      btn('portfolio', '重新选择') +
        '<button type="button" id="export-portfolio" class="main">导出脱敏汇总表</button>',
    );
    $('#export-portfolio').onclick = () => download(sheet, 'rolecast-trials-portfolio.json');
  }
  async function check(target = 'v0.23.0') {
    const { counts: c, canRehearse, canUpgrade, issues, dir, cli } = await api('transition', { target });
    const flags = ' --target ' + target + " --ledger '" + dir.replaceAll("'", "''") + "'";
    const command = "node '" + cli.replaceAll("'", "''") + "' ledger ";
    const commands = [
      command + 'check' + flags,
      command + 'backup' + flags + ' --out ./rolecast-backup',
      command + 'verify --target ' + target + ' --from ./rolecast-backup',
      command + 'rehearse' + flags + ' --from ./rolecast-backup',
    ];
    modal(
      '升级与回退 · ' + target,
      `<div class="row"><label>目标版本 <select id="version-target">${opts(
        [
          'v0.23.0',
          'v0.22.0',
          'v0.21.0',
          'v0.20.0',
          'v0.19.0',
          'v0.18.0',
          'v0.17.0',
          'v0.16.0',
          'v0.15.0',
          'v0.14.0',
          'v0.13.0',
          'v0.12.0',
          'v0.11.0',
          'v0.10.0',
          'v0.9.0',
          'v0.8.0',
          'v0.7.14',
          'v0.7.13',
          'v0.7.12',
          'v0.7.11',
          'v0.7.10',
          'p7.10',
          'p7.9',
          'p7.8',
          'p7.7',
          'p7.6',
          'p7.5',
          'p7.4',
          'p7.3',
          'p7.1',
          'p6.5',
          'p6.0',
        ].map((x) => [x, x]),
        target,
      )}</select></label>${btn('transition', '重新检查')}</div><div id="checked-version" class="stack">` +
        note(
          canRehearse
            ? '账本检查通过。验证备份一致后可在独立目录预演。'
            : canUpgrade
              ? '保留有效许可可升级。预演副本前请处理未用许可。'
              : '暂缓切换版本，请先处理下列记录。',
          canRehearse ? 'hint' : 'caution',
        ) +
        kv({
          '方案 / 历史版本': freq(c.plans, c.versions),
          已验收工作单: c.accepted,
          '运行 / 未决': freq(c.attempts, c.unresolved),
          待验收回执: c.pendingReview,
          '有效 / 已过期许可': freq(c.validPermits, c.expiredPermits),
          不支持的工作单: c.unsupported,
        }) +
        issues
          .map((i) => note([i.plan.slice(0, 8), i.task, i.ref, i.advice].filter(Boolean).join(' · ')))
          .join('') +
        '<h3>在本机 PowerShell 操作</h3>' +
        note(
          '请先关闭面板并停止写入。在项目外的私有目录使用 P7.6 命令。备份包含原文和回执，不含角色库。无需联网或执行任务。',
          'hint',
        ) +
        '<pre>' +
        h(commands.join('\n')) +
        '</pre>' +
        note(
          '最后一行只检查。通过后加 --out ./isolated-home 可生成副本。请用旧版与原项目在隔离目录内复核，保留原账本。',
          'hint',
        ) +
        '</div>',
    );
    $('#version-target').onchange = () => {
      $('#checked-version').hidden = true;
      $('#sheet .content [data-do="transition"]').focus();
    };
  }
  return { select, aggregate, check };
}
