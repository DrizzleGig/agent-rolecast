export function decisionUI({ h, btn, note, kv, raw, tag, opts, modal, route, $, budget }) {
  const host = (x) => [x.provider, x.version, x.fingerprint].filter(Boolean).join(' · ');
  function banner(plan) {
    const b = plan.bindingStatus;
    if (!b?.changed) return '';
    const t = plan.budgetSummary;
    return (
      `<section class="card panel recovery stack"><div class="row spread"><h2>入口绑定已变化</h2>` +
      tag('原分工只读', 'caution') +
      `</div><div class="compare-grid"><div>原方案<br><strong>${h(host(b.original))}</strong></div><div>当前入口<br><strong>${h(host(b.current))}</strong></div></div>
   <p>请在原方案按运行号对账或撤回许可。旧许可不能在当前入口领取，未验收的回执仍留在原绑定。</p>
   <p>原方案已占用 ${h(t.used.starts)} 次启动 · ${h(t.used.tokens ?? '未知')} Token · ${['tokens', 'subscription'].includes(t.unit) ? '金额未折算' : h(t.used.cost ?? '未知') + ' ' + h(t.unit)}</p>` +
      b.transfers
        .map((x) => btn('switch', '查看已重建的草稿 · ' + x.ids.join('、'), '', x.target))
        .join('') +
      (b.unresolved.length
        ? note(
            '暂不能重建。请核对原运行号 ' +
              b.unresolved.map((x) => x.task + ' · ' + x.id).join('、') +
              '。放弃追踪不代表已经结束。',
            'danger',
          )
        : b.pending.length
          ? btn('recovery', '选择待办重建草稿', 'main')
          : note('没有可重建的待办。', 'hint')) +
      '</section>'
    );
  }
  function choosePending(plan) {
    const b = plan.bindingStatus;
    modal(
      '选择待办 · 沿用原任务定义',
      note(
        '不同方案的预算与消耗分别计算。请同时选择未完成的明确上游。已验收上游将留空，需重新选择并人工验收。',
      ) +
        plan.rows
          .filter((x) => b.pending.includes(x.id))
          .map(
            (x) =>
              `<label class="recovery-pick"><input type="checkbox" data-recover="${h(x.id)}"><span><b>${h(x.id)} · ${h(x.title)}</b><br>明确上游　${h(x.contract.task.dependsOn.join('、') || '无')} · 材料　${h(x.reads.join('、') || '无')}</span></label>`,
          )
          .join(''),
      btn('close', '取消') + btn('previewRecovery', '预览新草稿', 'main', '', true),
    );
    const boxes = [...document.querySelectorAll('[data-recover]')];
    for (const box of boxes)
      box.onchange = () => {
        $('[data-do="previewRecovery"]').disabled = !boxes.some((x) => x.checked);
      };
  }
  function recoveryPreview(v) {
    modal(
      '复核待办草稿 · ' + host(v.binding.current),
      note(
        '预算不共享。保留限额和暂停规则，费率、另计项与手填估算需重填。不会转入旧回执、原文、摘录、线程、许可或自动重试。',
      ) +
        kv({
          原启动占用: v.prior.used.starts,
          原Token占用: v.prior.used.tokens,
          原费用占用: ['tokens', 'subscription'].includes(v.prior.unit) ? '未折算' : v.prior.used.cost,
          原单位: v.prior.unit,
          需重新提交验收: v.upstream,
          创建时撤回的原许可: v.revoked,
        }) +
        v.doc.rows
          .map(
            (x) =>
              `<section class="card panel stack"><h3>${h(x.id)} · ${h(x.title)}</h3><p>${h(x.ref)} · ${h(route(x.contract))}</p>${capabilities(x.contract)}${x.contract.manual ? '' : x.contract.blocked.map((t) => note(t, 'danger')).join('')}</section>`,
          )
          .join('') +
        budget.summary(v.summary, true) +
        '<details><summary>检查全部新任务、文件指纹与指令</summary>' +
        raw(v.doc) +
        '</details>' +
        '<label class="row note caution"><input type="checkbox" id="ack-recovery">我已核对新绑定、独立预算和待办范围，同意撤回所选任务尚有效的原许可。仅创建草稿。</label>',
      btn('recovery', '重新选择') + btn('recoverDraft', '创建独立草稿', 'main', '', true),
    );
    $('#ack-recovery').onchange = () => {
      $('[data-do="recoverDraft"]').disabled = !$('#ack-recovery').checked;
    };
  }
  function capabilities(c, compact = false) {
    if (c.method === 'script')
      return note('本地核包仅检查文件与摘要，不构建、不运行命令、不发布。', 'hint');
    if (c.method !== 'agent') return '';
    if (compact)
      return `<small>${c.work ? '受管权限' : '离线能力预览 · 未连接宿主'} · 预装材料与暂存目标均无 · 工具 ${h(c.work ? c.work.tools.join('、') || '无' : '未核验')} · 无终端、网络或直接写入权限，测试由你独立完成。</small>`;
    const proof = c.checks?.some((x) => x.testProof);
    return `<div class="capabilities"><b>${c.work ? '受管权限' : '离线能力预览 · 未连接宿主'}</b>
   <p>预装材料　${h(c.work ? c.work.files.map((x) => x.path + ' · ' + x.size + ' B').join('、') || '无' : c.reads.join('、') || '无')}</p>
   <p>仅可暂存　${h((c.work?.targets ?? c.writes).join('、') || '无')} · 工具　${h(c.work?.tools.join('、') || (c.work ? '无' : '未核验'))}</p>
   <p>无终端、网络或直接写入权限。测试由你独立完成。${c.checks?.some((x) => x.requirePass) ? '须由验收人实测通过且入参未变。' : proof ? '验收必须附实测记录。' : ''}</p></div>`;
  }
  function choices(r, plan) {
    const w = r.workSummary,
      t = r.contract.task,
      rawTask = plan.source.draft.tasks.find((x) => x.id === r.id);
    if (!w) return '';
    if (w.migration) return note('实际迁移由负责人执行，请先核实原件、迁后新增修改和恢复条件。');
    const canNarrow =
      rawTask.judgment !== 'open' && t.impact !== 'high' && !t.missing.length && !t.conflicts.length;
    let out = '';
    if (w.evidence)
      out +=
        `<label class="full">迁移或兼容证据 · 先区分文件数和证据条数，确认是否保留迁后新增修改。仅列事实不含兼容裁定，改变恢复目标须由负责人决定。<select id="review-scope">${opts([['', '保留原判断范围'], ...(canNarrow ? [['facts', '只列已知事实与最小补证步骤']] : []), ['risk', '裁定风险或制定恢复策略']], t.reviewScope ?? '')}</select></label>` +
        (canNarrow
          ? ''
          : '<small class="full">明示开放判断、高后果、缺料或冲突时，不缩小为事实整理。</small>');
    if (w.execute || w.clarify || t.verification || w.proof)
      out += `<label class="full">测试要求 · 工作单不运行测试<select id="verification">${opts([['', '保留原要求'], ...(t.verification === 'execute' ? [['execute', '要求执行实测 · 受阻']] : []), ['draft', '只交测试草稿'], ['independent', '安排独立实测 · 验收须附记录']], t.verification ?? '')}</select></label>
   <small class="full">保留已有文件与实测要求。仅在预览并保存后改变实际工作范围。</small>`;
    return out;
  }
  return { banner, choosePending, recoveryPreview, capabilities, choices };
}
