const names = { build: '构建', test: '测试', lint: '质量检查' };
const labels = {
  patching: '修订中断',
  applying: '写入中断',
  undoing: '回滚中断',
  applied: '已应用',
  rolled: '已回滚',
  partial: '需人工核对',
  aborted: '已中止',
  pending: '待验收',
  accepted: '验收通过',
  rejected: '已驳回',
  passed: '通过',
  failed: '失败',
  unknown: '结果未知',
  timeout: '超时',
  error: '启动失败',
  changed: '检查期间有变化',
  cancelled: '已停止',
};
function summary(b) {
  if (b.state !== 'applied') return labels[b.state];
  if (b.outcome === 'manual') return '人工验收 · 有未查项';
  if (b.decision !== 'pending') return labels[b.decision];
  if (b.latest.some((r) => r.status === 'failed')) return '检查失败';
  if (b.latest.some((r) => r.status === 'stale')) return '待复查';
  if (b.checks.failed.length) return '检查未完成';
  return '待验收';
}
export function setUI({ api, host, root, pane, project, h, button, focus, notice, diffPane, created }) {
  const $ = (s) => pane.querySelector(s),
    all = (s) => [...pane.querySelectorAll(s)];
  const call = (op, fields = {}) => api('changeSet', { spec: { host, op, ...fields } });
  const btn = (op, label, main = false, i = 0, disabled = false) =>
    button('cs-' + op, label, main ? 'main' : '', `data-i="${i}" ${disabled ? 'disabled' : ''}`);
  const ack = (label, id = 'ack') =>
    `<label class="cs-check"><input type="checkbox" id="cs-${id}">${h(label)}</label>`;
  const consent = (op, label) => btn(op, label, true, 0, true);
  const back = () => button('back', '返回成果');
  const footer = (a, b) => `<div class="cs-foot"><div>${a}</div><div>${b}</div></div>`;
  const render = (title, sub, body) => {
    pane.innerHTML = `<div class="cs"><div class="cs-head"><div><small>项目验收中心　/　${h(host)}</small><h2>${h(title)}</h2></div><span>${h(sub)}</span></div>${body}</div>`;
    focus();
  };
  const risk = () => $('#cs-risk')?.checked === true;
  const ok = () => $('#cs-ack')?.checked === true;
  const riskField = (on) => (on ? ack('已核对本次涉及的敏感信息', 'risk') : '');
  const when = (at) => new Date(at).toLocaleString('zh-CN');
  let available = [],
    targets = [],
    rows = [],
    preview,
    records = [],
    current,
    index = 0,
    revising = false;
  function check() {
    const b = $('.cs-foot .main') ?? $('[data-oc=cs-accept]');
    const reject = $('[data-oc=cs-reject]');
    if (reject) reject.disabled = !ok();
    if (b && $('#cs-ack'))
      b.disabled = !ok() || $('#cs-risk')?.checked === false || $('#cs-skip')?.checked === false;
    if ($('#cs-selected')) {
      const counts = rows.map((r, i) => all('[data-file="' + i + '"]:checked').length);
      $('#cs-selected').textContent =
        counts.filter(Boolean).length + ' 个文件 · 已选 ' + counts.reduce((a, b) => a + b, 0) + ' 块';
      counts.forEach((n, i) => {
        const x = $('[data-count="' + i + '"]');
        if (x) x.textContent = n + ' / ' + rows[i].parts.length;
      });
      b.disabled = !counts.some(Boolean);
    }
  }
  function setup() {
    render(
      '新建变更集',
      targets.length + ' 个目标',
      `<div class="cs-note">${h(project)}<small>限同一任务内已验收或本地已交付的版本。选好目标后再逐块采纳。</small></div>
 <div class="cs-targets">${targets
   .map(
     (x, i) => `<div class="cs-target">
 <b>${i + 1}</b><select aria-label="第${i + 1}份成果" data-src="${i}">${available.map((v, j) => `<option value="${j}" ${x.item === j ? 'selected' : ''}>${h(v.task + ' · ' + v.actor + ' · V' + v.seq + ' · ' + (v.file || v.title))}</option>`).join('')}</select>
 <input aria-label="第${i + 1}个项目路径" data-path="${i}" value="${h(x.path)}" placeholder="例如 docs/intro.md" maxlength="220" autocomplete="off">${btn('remove', '移除', false, i, targets.length === 1)}</div>`,
   )
   .join('')}</div>
 <div>${btn('add', '＋ 添加目标', false, 0, targets.length === 12)}</div>
 ${ack('允许本机读取上述项目文件和成果版本进行对比，可能显示敏感内容')}
 ${footer(back(), consent('compare', '统一对比'))}`,
    );
  }
  function capture() {
    targets = targets.map((x, i) => ({
      item: Number($('[data-src="' + i + '"]').value),
      path: $('[data-path="' + i + '"]').value,
    }));
  }
  function compare() {
    render(
      revising ? '对比项目原文与返工稿' : '选择要应用的差异',
      '逐块采纳',
      `<small>默认保留项目原文。勾选采纳，取消勾选即拒绝。未选中的文件不会写入。</small>
 <div class="cs-blocks">${rows
   .map(
     (r, i) => `<section class="cs-group"><div class="cs-file">
 <div><strong>${h(r.path)}</strong><small>${h(r.actor)} · V${r.seq} · ${r.created ? '新建' : '修改'}${r.sensitive ? ' · 敏感提示' : ''}</small></div>
 <div><small data-count="${i}"></small>${btn('all', '全选', false, i)}${btn('none', '全部拒绝', false, i)}</div></div>
 ${
   r.parts
     .map(
       (
         p,
         j,
       ) => `<label class="cs-part"><input type="checkbox" data-file="${i}" value="${j}"><span><small>差异 ${j + 1}　·　原文第 ${p.start + 1} 行</small>
 ${p.remove.length ? `<code class="cs-del">${h('− ' + p.remove.join('\n− '))}</code>` : ''}${p.add.length ? `<code class="cs-add">${h('+ ' + p.add.join('\n+ '))}</code>` : ''}</span></label>`,
     )
     .join('') || '<small>内容一致</small>'
 }
 </section>`,
   )
   .join('')}</div>
 ${footer(revising ? btn('detail', '返回记录') : btn('setup', '返回路径'), '<span id="cs-selected"></span>' + btn('prepare', '核对所选修改', true))}`,
    );
    check();
  }
  function confirmFiles(undo) {
    const v = preview;
    render(
      undo ? '整组回滚' : revising ? '确认本轮修订' : '确认变更集',
      v.rows.length + ' 个文件',
      `<div class="cs-note">${h(project)}<small>${undo ? '将恢复写入前内容，移除本组新建文件。' : '先备份再写入，复读验证后仍需独立验收。模拟面板也会真实写入。'}</small></div>
 ${
   v.rows
     .map(
       (
         x,
         i,
       ) => `<details ${!i ? 'open' : ''}><summary>${h(x.path)} · ${x.after === null ? '移除' : x.before === null ? '新建' : '替换'}${undo ? '' : ' · ' + x.kept + '/' + x.total + ' 块'}</summary>
 ${diffPane(x.before ?? '', x.after ?? '')}<details><summary>核对操作后全文</summary><pre class="oc-document">${h(x.after ?? '文件将不存在')}</pre></details></details>`,
     )
     .join('') || '<small>文件内容均已还原，确认后仅结束中断记录。</small>'
 }
 ${riskField(v.sensitive)}${ack(undo ? '单独授权整组回滚，仅处理上述文件' : '确认将所选修改写入上述文件，不执行任何检查命令')}
 ${footer(undo || revising ? btn('detail', '返回记录') : btn('setup', '重新对比'), consent(undo ? 'undo' : 'apply', undo ? '确认整组回滚' : revising ? '备份并应用修订' : '备份并应用'))}`,
    );
  }
  async function list() {
    records = (await call('list')).items;
    render(
      '项目验收与变更记录',
      records.length + ' 组',
      `<p>${h(project)}</p>${records.map((b, i) => `<div class="cs-file"><div><strong>${h(summary(b))} · ${b.count} 个文件${b.roundCount ? ' · ' + b.roundCount + ' 轮返工 · R' + b.edition : ''}</strong><small>${when(b.at)}　#${h(b.id.slice(0, 8))}</small></div>${btn('open', '查看详情', false, i)}</div>`).join('') || '<p>暂无记录。在已验收成果下选择「新建变更集」开始。</p>'}${footer(back(), btn('new', '新建变更集', true))}`,
    );
  }
  const location = (r, b) =>
    r?.location
      ? b.items[r.location.index]?.path +
        ' · 第 ' +
        r.location.line +
        ' 行' +
        (r.location.column ? '，第 ' + r.location.column + ' 列' : '')
      : '未定位到本组文件';

  function timeline(b, active) {
    if (!b.rounds.length) return '';
    const { policy, allocated, remaining, spent, unmeasured, starts } = b.budget;
    const latest = b.rounds.at(-1);
    const status = {
      pending: '待授权',
      approved: '等候启动',
      completed: '待验收',
      claimed: '已领取',
      running: '运行中',
      failed: '未完成',
      accepted: '返工稿已验收',
      expired: '许可到期',
      revoked: '已撤销',
      invalidated: '已失效',
      changed: '已改动',
    };
    return `<section class="cs-cycle">
 <div class="cs-line"><strong>返工进度　${b.rounds.length} / ${policy?.max ?? '—'} 轮</strong><small>${starts} 次派遣 · ${spent === null ? '模拟运行' : unmeasured ? '用量待核对' : '实际用量 ' + spent.toLocaleString() + ' Token'}</small></div>
 <progress aria-label="已分配 Token 比例" max="${policy?.total ?? allocated}" value="${allocated}"></progress>
 <small>已分配 ${allocated.toLocaleString()}${policy ? ' / ' + policy.total.toLocaleString() + ' Token　·　可再分配 ' + remaining.toLocaleString() : ' Token · 旧版草稿'}</small>
 ${b.rounds.map((r, i) => `<div class="cs-step"><span>${r.number}</span><div><b>${h(b.items[r.file].actor)}　·　${h(b.items[r.file].path)}</b><small>${h(r.model)} · ${h(r.effort)} · ${r.limit.toLocaleString()} Token 暂停线</small></div><div><strong>${r.applied ? '已应用 R' + r.applied : r !== latest ? (r.state === 'completed' ? '未验收' : '已结束') : h(status[r.state] ?? r.state)}</strong>${btn('visit', '打开任务', false, i)}</div></div>`).join('')}
 ${active && current.versions.length ? `<div class="cs-resume"><select aria-label="选择返工版本" id="cs-result">${current.versions.map((v, i) => `<option value="${i}">${h(v.file || '正文')} · V${v.seq} · ${v.seq === 1 ? '验收原件' : '本地交付'}${v.risk ? ' · 敏感提示' : ''}</option>`).join('')}</select>${btn('recompare', '对比返工稿', true)}</div><small>仅读取本组项目文件并对比所选版本。默认不采纳，写入另行确认。</small>` : ''}
 ${b.patches.length ? `<details><summary>修订轨迹 · ${b.patches.length} 次写入</summary>${b.patches.map((p) => `<p>R${p.edition}　${h(b.items[p.file].path)} · V${p.seq} · 采纳 ${p.kept}/${p.total} 块　${h(p.previous.slice(0, 8))} → ${h(p.expected.slice(0, 8))}</p>`).join('')}</details>` : ''}
 </section>`;
  }

  async function detail(id = current.report.id) {
    current = await call('details', { id });
    const b = current.report,
      active = b.state === 'applied';
    const last = (k) => b.runs.findLast((r) => r.kind === k && (r.edition ?? 0) === b.edition),
      runs = Object.keys(names).map(last);
    const atLimit =
      b.budget.policy && (b.rounds.length >= b.budget.policy.max || b.budget.remaining === 0);
    const open = b.checks.missing.length > 0,
      failed = b.checks.failed.length > 0 || b.checks.stale.length > 0;
    render(
      b.edition ? '持续验收 · R' + b.edition : '项目验收',
      summary(b),
      `<div class="cs-line"><small>${when(b.at)} · #${h(b.id.slice(0, 8))} · ${b.items.length} 个文件</small>${btn('report', '导出交付报告')}</div>
 ${b.rounds.length ? `<div class="cs-audit">${b.latest.map((x) => `<span class="cs-chip ${x.status === 'passed' ? 'verified' : x.status === 'failed' ? 'needs-fix' : ''}">${h(names[x.kind])}　<b>${h(labels[x.status] ?? (x.status === 'stale' ? '待复查' : '未执行'))}</b></span>`).join('')}${btn('jump', active && failed ? '前往复查 ↓' : '核对检查 ↓')}</div>` : ''}
 ${timeline(b, active)}
 <div>${b.items
   .map(
     (
       m,
       i,
     ) => `<div class="cs-file"><div><strong>${h(m.path)}</strong><small>${h(m.actor)} · 首次 V${m.seq} · 已采纳 ${m.kept}/${m.total} 块${b.patches
       .filter((p) => p.file === i)
       .map((p) => ' → R' + p.edition + ' · ' + p.kept + '/' + p.total + ' 块')
       .join('')}</small></div>
 ${active && b.decision !== 'accepted' && runs.some((r) => r?.status === 'failed' && (!r.location || r.location.index === i)) ? (atLimit ? '<small>已达返工上限</small>' : btn('fix', '原身份返工', false, i)) : '<small>' + h(m.expected.slice(0, 12)) + '</small>'}</div>`,
   )
   .join('')}</div>
 <div class="cs-checks cs-rechecks">${Object.entries(names)
   .map(([k, title], i) => {
     const r = last(k),
       retry = b.checks.failed.includes(k),
       stale = b.checks.stale.includes(k);
     return `<section><strong>${title}</strong><b class="cs-${h(r?.status ?? 'pending')}">${h(labels[r?.status] ?? (retry ? '失败待复查' : stale ? '待复查' : '未执行'))}</b><small>${k}${r ? ' · ' + r.ms + ' ms' : ''}</small>${active ? btn('script', retry ? '复查失败项' : stale ? '重新核对' : '核对命令', false, i) : ''}</section>`;
   })
   .join('')}</div>
 ${active && b.edition && failed ? '<small>修订后，旧检查只作历史记录。请单独核准需要复查的命令。</small>' : ''}
 ${runs
   .filter((r) => r?.status === 'failed')
   .map(
     (r) =>
       `<div class="cs-warning">${names[r.kind]}失败 · 退出码 ${h(r.code)} · ${h(location(r, b))}</div>`,
   )
   .join('')}
 <details><summary>变更与检查记录 · ${b.events.length}</summary>${b.events.map((x) => `<p>${when(x.at)}　${h(eventLabel(x.action))}</p>`).join('')}</details>
 ${
   active
     ? `<small>复读一致只证明已写入。验收仅记录你的决定，不会授权命令或身份执行。</small>${open && !failed ? ack('已知还有未执行的检查，仍决定人工验收', 'skip') : ''}${ack('已核对本组交付，确认记录本次验收决定')}
 <div class="cs-line">${btn('reject', '驳回交付')}${failed ? '<small>请先处理失败或未完成的检查</small>' : btn('accept', '验收通过', true, 0, true)}</div>`
     : ''
 }
 ${footer(btn('list', '全部记录'), btn('forget', '移除记录') + (['applied', 'partial', 'applying', 'undoing', 'patching'].includes(b.state) ? btn('inspect', '核对整组回滚') : ''))}`,
    );
    check();
  }
  const eventLabel = (a) =>
    ({
      patched: '已应用修订，原检查转为历史',
      patching: '开始修订',
      applying: '开始写入',
      applied: '已应用并复读',
      undoing: '开始回滚',
      rolled: '已回滚',
      accepted: '验收通过',
      rejected: '驳回',
      'repair-draft': '已创建返工草稿',
      compensated: '中止后还原',
      'needs-review': '需要人工核对',
    })[a] ??
    a
      .split('-')
      .map((k) => names[k] ?? labels[k] ?? (k === 'start' ? '启动' : k))
      .join(' · ');

  function script(v) {
    render(
      '确认' + names[v.kind] + '命令',
      '单次运行 · 最长 60 秒',
      `<div class="cs-note">${h(project)}<small>package.json → scripts.${v.kind}</small></div>
 <pre class="cs-command">${h(v.command)}</pre><div class="cs-warning">将以本机用户权限执行上述脚本正文。脚本可能读写项目以外的文件、使用网络或启动其他进程。没有隔离沙箱，整组回滚不覆盖脚本副作用。请仅在可信项目运行。</div>
 <small>使用系统命令解释器，不自动运行前后置脚本。仅留存结果、退出码和组内文件位置，不保存终端全文。</small>
 ${riskField(v.risk.length)}${ack('仅授权这一次命令执行，已核对工作目录和脚本内容')}
 ${footer(btn('detail', '取消'), consent('execute', '运行这条命令'))}`,
    );
  }
  async function execute() {
    const request = { key: preview.key, runAck: ok(), riskAck: risk() };
    render(
      '正在执行' + names[preview.kind],
      '单次授权',
      `<pre class="cs-command">${h(preview.command)}</pre><progress aria-label="正在执行"></progress><button id="cs-stop">停止本次检查</button>`,
    );
    const stop = $('#cs-stop'),
      controls = [...root.querySelectorAll('input,button,select')].filter(
        (n) => n !== stop && !n.disabled,
      );
    controls.forEach((n) => (n.disabled = true));
    root.inert = false;
    stop.onclick = async () => {
      stop.disabled = true;
      try {
        await call('stop');
        stop.textContent = '正在停止…';
      } catch (e) {
        notice(e.message);
        stop.disabled = false;
      }
    };
    try {
      await call('execute', request);
    } catch (e) {
      await detail();
      throw e;
    } finally {
      root.inert = true;
      controls.forEach((n) => (n.disabled = false));
    }
    return detail();
  }
  function fixForm() {
    const m = current.report.items[index],
      b = current.report,
      policy = b.budget.policy;
    render(
      '交给原身份返工',
      m.actor,
      `<div class="cs-note">${h(m.path)}<small>保留身份、模型和档位，去除旧流程指令和记忆。只交接失败位置、说明与自选摘录。</small></div>
 <label>返工要求<textarea id="cs-note" maxlength="500" rows="3" placeholder="说明要修正的内容和通过标准"></textarea></label>
 <label>可选的文件原文摘录<textarea id="cs-excerpt" rows="3" placeholder="留空时不附带文件正文"></textarea></label>
 <div class="cs-quota"><label>本轮 Token 暂停线<input id="cs-limit" type="number" min="1" max="10000000" value="${Math.min(10000, b.budget.remaining ?? 10000)}"></label>
 <label>总分配额 · Token<input id="cs-total" type="number" min="1" max="10000000" value="${policy?.total ?? 30000}" ${policy ? 'readonly' : ''}></label>
 <label>最多返工轮数<input id="cs-max" type="number" min="1" max="20" value="${policy?.max ?? 3}" ${policy ? 'readonly' : ''}></label></div>
 <small>第 ${b.rounds.length + 1} 轮。首次确认后锁定整组上限。草稿占用一次及本轮额度，旧草稿将停止派遣。暂停线用于启动前估算，实际用量可能超出。</small>
 ${footer(btn('detail', '取消'), btn('quote', '核对原身份', true))}`,
    );
  }
  function fixPreview(v) {
    render(
      '返工授权范围',
      v.actor,
      `<div class="cs-note">${h(v.model)} · ${h(v.effort)}　/　${v.limit} Token<small>插件与 Skill　${h(v.extensions.join('、') || '无')}</small></div>
 <small>第 ${v.link.number} / ${v.link.policy.max} 轮　·　总额 ${v.link.policy.total}　·　确认后可再分配 ${v.link.remaining} Token。只允许最新一轮启动一次。</small>
 <pre class="cs-command">${h(v.text)}</pre><details open><summary>本轮身份工作说明</summary><pre class="cs-command">${h(v.brief)}</pre></details>
 <small>确认只会保存返工草稿及交接快照，执行需在工作台重新授权和启动。</small>
 ${riskField(v.risk.length)}${ack('同意为原身份创建这份独立返工草稿')}
 ${footer(btn('detail', '取消'), consent('draft', '创建返工草稿'))}`,
    );
  }
  function exportReport() {
    const b = current.report;
    render(
      '导出交付报告',
      'JSON',
      `<div class="cs-note"><b>${h(summary(b))} · R${b.edition}</b>　${b.items.length} 个文件 · ${b.rounds.length} 轮返工 · ${b.patches.length} 次修订
 <small>${b.latest.map((v) => names[v.kind] + ' ' + (labels[v.status] ?? (v.status === 'stale' ? '待复查' : '未执行'))).join('　/　')}</small><small>历史异常 ${b.issues.length} 次，后续检查已通过 ${b.issues.filter((x) => x.clearedAtRun !== null).length} 次。报告反映上次核对的状态，不会重新读盘或启动命令。</small></div><small>包含相对文件名、身份、版本、校验值、历史检查结果和验收记录。请核对后保存，下载文件没有加密。</small><pre class="cs-command">${h(JSON.stringify(b, null, 2))}</pre>${ack('确认将以上报告下载到本机')}${footer(btn('detail', '返回'), consent('download', '下载报告'))}`,
    );
  }
  function change(t) {
    if (t.id === 'cs-result') return;
    if (t.hasAttribute('data-src'))
      $('[data-path="' + t.dataset.src + '"]').value = available[Number(t.value)].file;
    if (t.hasAttribute('data-src') || t.hasAttribute('data-path')) $('#cs-ack').checked = false;
    check();
  }
  async function handle(op, i, { item, entries, picks }) {
    switch (op) {
      case 'new': {
        revising = false;
        const valid = (v) => v && ['accepted', 'delivered'].includes(v.status);
        const picked = [...picks.values()];
        const seed = valid(item) ? item : (picked[0] ?? entries.find(valid));
        if (!seed) throw Error('请先选择已验收或本地已交付的成果。');
        const initial = picked.length && picked[0].plan === seed.plan ? picked : [seed];
        available = [
          ...new Map(
            [...initial, seed, ...entries]
              .filter((v) => valid(v) && v.plan === seed.plan)
              .map((v) => [v.ref, v]),
          ).values(),
        ];
        targets = initial
          .slice(0, 12)
          .map((v) => ({ item: available.findIndex((a) => a.ref === v.ref), path: v.file }));
        setup();
        if (initial.length > 12) notice('单组限 12 个文件，已列出前 12 项。');
        return;
      }
      case 'add':
        capture();
        targets.push({ item: 0, path: '' });
        return setup();
      case 'remove':
        capture();
        targets.splice(i, 1);
        return setup();
      case 'setup':
        return setup();
      case 'compare': {
        capture();
        const inputs = targets.map((x) => {
          const v = available[x.item];
          return { path: x.path, pin: { id: v.id, ref: v.ref, plan: v.plan, riskAck: ok() } };
        });
        preview = await call('compare', { readAck: ok(), rows: inputs });
        rows = preview.rows;
        return compare();
      }
      case 'jump':
        $('.cs-rechecks').scrollIntoView({ block: 'center' });
        $('.cs-rechecks button')?.focus({ preventScroll: true });
        return;
      case 'visit':
        return created(current.report.rounds[i].plan, true);
      case 'recompare': {
        const b = current.report,
          r = b.rounds.at(-1),
          v = current.versions[Number($('#cs-result').value)];
        preview = await call('recompare', {
          id: b.id,
          plan: r.plan,
          source: v.id,
          ref: v.ref,
          readAck: true,
        });
        revising = true;
        rows = preview.rows;
        return compare();
      }
      case 'all':
      case 'none':
        all('[data-file="' + i + '"]').forEach((n) => (n.checked = op === 'all'));
        return check();
      case 'prepare': {
        const choices = rows.map((r, j) =>
          all('[data-file="' + j + '"]:checked').map((t) => Number(t.value)),
        );
        preview = await call('prepare', { key: preview.key, choices });
        return confirmFiles(false);
      }
      case 'apply': {
        const b = await call('apply', { key: preview.key, writeAck: ok(), riskAck: risk() });
        return detail(b.id);
      }
      case 'list':
        return list();
      case 'open':
        return detail(records[i].id);
      case 'detail':
        return detail();
      case 'inspect':
        preview = await call('inspect', { id: current.report.id, readAck: true });
        return confirmFiles(true);
      case 'undo':
        await call('undo', { key: preview.key, undoAck: ok(), riskAck: risk() });
        return detail();
      case 'script':
        preview = await call('script', {
          id: current.report.id,
          kind: Object.keys(names)[i],
          readAck: true,
        });
        return script(preview);
      case 'execute':
        return execute();
      case 'accept':
      case 'reject':
        await call('review', {
          id: current.report.id,
          seal: current.seal,
          decision: op === 'accept' ? 'accepted' : 'rejected',
          reviewAck: ok(),
          skipAck: !!$('#cs-skip')?.checked,
        });
        return detail();
      case 'fix':
        index = i;
        return fixForm();
      case 'quote':
        preview = await call('fix', {
          id: current.report.id,
          index,
          note: $('#cs-note').value,
          limit: Number($('#cs-limit').value),
          max: Number($('#cs-max').value),
          total: Number($('#cs-total').value),
          excerpt: $('#cs-excerpt').value,
        });
        return fixPreview(preview);
      case 'draft': {
        const result = await call('draft', { key: preview.key, draftAck: ok(), riskAck: risk() });
        return created(result.id);
      }
      case 'report':
        return exportReport();
      case 'download': {
        if (!ok()) return;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(
          new Blob([JSON.stringify(current.report, null, 2)], { type: 'application/json' }),
        );
        a.download = 'Rolecast-report-' + current.report.id.slice(0, 8) + '.json';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 30000);
        $('#cs-ack').checked = false;
        return check();
      }
      case 'forget':
        if (confirm('永久移除本组记录、报告和写入前备份？这不会修改项目文件，之后将无法整组回滚。')) {
          await call('forget', { id: current.report.id, forgetAck: true });
          return list();
        }
        return;
    }
  }
  return { handle, change, detail };
}
