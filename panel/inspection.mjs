// A lost response cannot establish who performed an action or the original time.
export function matchesWrite(intent, latest) {
  if (!latest || latest.id !== intent.id || latest.bindingStatus?.changed) return false;
  if (intent.kind === 'save') {
    const expected = intent.proposal.doc;
    return (
      latest.revision === intent.rev + 1 &&
      latest.revision === expected.revision &&
      latest.tick === intent.proposal.tick + 1 &&
      expected.id === latest.id &&
      JSON.stringify(expected.source) === JSON.stringify(latest.source) &&
      latest.rows.length === expected.rows.length &&
      expected.rows.every((r, i) => latest.rows[i].id === r.id && latest.rows[i].stamp === r.stamp)
    );
  }
  const row = latest.rows.find((x) => x.id === intent.task),
    r = row?.run;
  const f = intent.feedback;
  if (!r || !f || !r.feedback || !['accept', 'return'].includes(intent.kind)) return false;
  if (
    ['reason', 'minutes', 'severe'].some((k) => f[k] !== r.feedback[k]) ||
    f.finding?.trim() !== r.failureNote ||
    f.testRecord?.trim() !== r.testRecord?.note ||
    !!f.proof !== (r.testRecord?.source === 'manual') ||
    (f.proof && Object.entries(f.proof).some(([key, value]) => r.testRecord[key] !== value))
  )
    return false;
  return (
    latest.revision === intent.rev &&
    row?.stamp === intent.stamp &&
    r?.id === intent.run &&
    r.resultHash === intent.resultHash &&
    (intent.kind === 'return'
      ? r.state === 'failed' && f.reason !== 'pass'
      : r.state === 'accepted' && f.reason === 'pass' && r.accepted === intent.resultHash)
  );
}
// A saved edit restores selection intent only. Never turn a partial match into a ticket.
export function resumeSelection(intent, latest, proposal, selectable) {
  const reasons = [],
    kept = [];
  const changed =
    latest?.id !== intent.id ||
    proposal.doc.id !== intent.id ||
    proposal.tick !== intent.tick ||
    proposal.doc.revision !== intent.rev + 1 ||
    latest.revision !== proposal.doc.revision ||
    latest.tick !== proposal.tick + 1;
  if (changed || latest?.bindingStatus?.changed)
    return { kept, reasons: ['分工、许可或入口已变化，请读取最新分工并重新选择'] };
  for (const id of intent.ids) {
    const row = latest.rows.find((r) => r.id === id),
      expected = proposal.doc.rows.find((r) => r.id === id);
    if (
      !row ||
      !expected ||
      row.stamp !== expected.stamp ||
      !selectable(row) ||
      row.permit?.state === 'approved'
    )
      reasons.push(id + ' 不再可选，请核对状态和已有许可');
    else {
      kept.push(id);
      if (row.waiting.length) reasons.push(id + ' 正在等待 ' + row.waiting.join('、'));
      if (row.budgetPauses?.length) reasons.push(id + ' 预算暂停');
    }
  }
  return { kept, reasons };
}
// Only show evidence that the contract actually names. A text match never grants acceptance.
export function receiptSignals(contract, run, sourceIds) {
  const out = [];
  const add = (label, detail, attention = false) => out.push({ label, detail, attention });
  for (const [i, rule] of (contract.checks ?? []).entries()) {
    const check = run.check?.items?.[i];
    const raw = rule.target
      ? run.artifacts?.find((a) => a.path === rule.target)?.content
      : run.result?.text;
    const target = rule.target ?? '最终回复';
    if (typeof raw !== 'string' || !check) {
      add(target, '没有可核对的原稿或结构回执，需人工复核', true);
      continue;
    }
    for (const entry of check.records ?? []) {
      add(target + ' · ' + entry.id, entry.message, !entry.met || entry.state === 'gap');
    }
    for (const e of check.codes?.entries ?? []) {
      const level = e.mode === 'required' ? '必需' : '提示';
      add(
        target + ' · ' + check.codes.area + ' · ' + level + ' ' + e.id,
        !e.present ? '缺少编号' : e.uncertain ? '提到编号但仍未核实' : '找到编号，仍需核实内容',
        !e.present || e.uncertain,
      );
    }
    if (rule.sources?.length) {
      const ids = sourceIds(check.parts?.evidence ?? raw);
      for (const id of rule.sources)
        add(target + ' · ' + id, ids.has(id) ? '找到编号，仍需核实内容' : '缺少编号', !ids.has(id));
    }
    if (rule.format === 'notice') {
      const lines = raw.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
      const extra = lines.length - 3;
      add(
        target + ' · 三行公告',
        extra > 0
          ? '多出 ' + extra + ' 行，请检查附注'
          : extra < 0
            ? '少 ' + -extra + ' 行'
            : '行数符合约定',
        !!extra,
      );
      if (lines[2] !== '依据 ' + rule.sources.join(' '))
        add('依据行', '应为“依据 ' + rule.sources.join(' ') + '”，核对顺序、附注和多余编号', true);
    }
    if (check.engineering) {
      const names = {
        before: '写入前中断',
        after: '写入后中断',
        replay: '重复重放',
        negative: '负增量',
        zero: '零增量',
        crossId: '跨对象独立',
        older: '旧版本',
        gap: '跳版',
        position: '原位置',
      };
      for (const k of [...check.engineering.covered, ...check.engineering.missing]) {
        const required = rule.coverage?.includes(k),
          missing = check.engineering.missing.includes(k);
        add(
          target + ' · ' + (names[k] ?? k),
          missing ? (required ? '必测缺项' : '建议补测') : '向量已涉及，仍需独立实测',
          missing,
        );
      }
    }
  }
  const text = run.result?.text;
  if (typeof text !== 'string') return out;
  const expected = /须附编号[ \t]*([0-9]+(?:[、,，][0-9]+)+)/u.exec(contract.acceptance)?.[1];
  if (
    expected &&
    !contract.checks?.some((rule) => (rule.evidenceIds || rule.evidenceRecords) && !rule.target)
  ) {
    const seen = new Set(text.match(/\b[0-9]+\b/g));
    for (const id of new Set(expected.split(/[、,，]/)))
      add('编号 ' + id, seen.has(id) ? '找到编号，仍需核实内容' : '未找到单列编号', !seen.has(id));
  }
  if (/一行.*不附说明/.test(contract.acceptance)) {
    const count = text.trim().split(/\r\n?|\n/).length;
    add(
      '一行正文',
      count > 1 ? '多出 ' + (count - 1) + ' 行，请复核附注' : '请核对正文中是否含附注',
      count > 1,
    );
  }
  return out;
}

// The approved contract is the only source of scope. File count does not imply evidence coverage.
export function reviewChecklist(contract, work, run, sourceIds) {
  const scope = contract.task?.reviewScope;
  const counter = (contract.checks ?? [])
    .filter((x) => x.format === 'vectors' && x.suite === 'counter')
    .map((x) => ({
      label: (x.target ?? '最终回复') + ' · 增量边界',
      detail:
        [
          ['negative', '负增量'],
          ['zero', '零增量'],
          ['replay', '同一操作重放'],
        ]
          .map(([id, label]) => label + (x.coverage?.includes(id) ? '必测' : '建议核实'))
          .join('、') + '。正负与零增量分别使用新的操作编号。向量核对不代替独立实测。',
    }));
  if (!(scope || work?.evidence || work?.migration)) return counter;
  if (work?.migration)
    return [{ label: '实际迁移', detail: '由负责人执行。先确认回退目标和迁移后新增修改的保留方案。' }];
  const out = [
    {
      label: '判断范围',
      detail:
        scope === 'facts'
          ? '列出已知事实和最小补证步骤。交付不含兼容裁定。兼容性、风险和恢复由负责人裁定。'
          : scope === 'risk'
            ? '评估兼容风险与恢复方案。分别说明快照回退和保留迁后写入的差异、缺口与验证记录。执行迁移仍需负责人决定。'
            : '保留原约定。证据不足时列为未核实，不自行裁定。',
    },
  ];
  out.push(...counter);
  const files = contract.work?.files?.map((x) => x.path) ?? contract.reads ?? [];
  out.push({
    label: '材料清单',
    detail:
      (files.length ? '声明文件 ' + files.length + ' 份 · ' + files.join('、') : '未单列文件') +
      '。一份文件可以包含多条证据。',
  });
  let count = 0;
  for (const [i, rule] of (contract.checks ?? []).entries()) {
    const item = run?.check?.items?.[i];
    const raw = rule.target
      ? run?.artifacts?.find((f) => f.path === rule.target)?.content
      : run?.result?.text;
    const evidence = item?.parts?.evidence ?? raw;
    const ids = typeof evidence === 'string' ? sourceIds(evidence) : null;
    for (const id of new Set(rule.sources ?? [])) {
      count++;
      out.push({
        label: (rule.target ?? '最终回复') + ' · ' + id,
        detail: !ids
          ? '待查原始依据'
          : ids.has(id)
            ? '已列编号，仍需核对内容和适用版本'
            : '未在依据中找到，需人工核实',
      });
    }
    for (const rec of rule.evidenceRecords ?? []) {
      count++;
      out.push({
        label: (rule.target ?? '最终回复') + ' · ' + rec.id,
        detail: item?.records?.find((r) => r.id === rec.id)?.message ?? '待核对逐条记录',
      });
    }
    for (const mode of ['required', 'advisory'])
      for (const id of rule.evidenceIds?.[mode] ?? []) {
        count++;
        const entry = item?.codes?.entries.find((x) => x.id === id && x.mode === mode);
        out.push({
          label: (rule.target ?? '最终回复') + ' · ' + (mode === 'required' ? '必需' : '提示') + ' ' + id,
          detail: entry
            ? entry.present
              ? entry.uncertain
                ? '声明尚未核实'
                : '已列编号，仍需核对内容和适用版本'
              : '未在指定范围找到编号'
            : '待查原始依据',
        });
      }
    if (item?.parts?.unverified) out.push({ label: '交付中声明未核实', detail: item.parts.unverified });
  }
  if (!count)
    out.push({ label: '证据条目', detail: '请按要求逐条核对来源、版本与缺口，不能按文件数量推断缺件。' });
  out.push({
    label: '负责人决定',
    detail: '只恢复迁移前快照，还是还要保留迁后新增修改？分别核实可读性、回退步骤和实际验证记录。',
  });
  if (scope === 'facts')
    out.push({ label: '范围限制', detail: '仅整理事实的结果不能用于同质量风险裁定的费用比较。' });
  out.push(
    {
      label: '不能证明',
      detail: '单列缺失、未执行或仅有说明的材料。格式通过不能证明兼容、可恢复或未丢数据。',
    },
    {
      label: '最小补证步骤',
      detail: '逐项说明缺口、需要的样本、复验动作和通过条件。提供测试向量、实际运行和实现通过分别核对。',
    },
  );
  return out;
}

// Only compare evidence IDs. A format mismatch or missing optional test is a different decision.
export function missingSources(signals) {
  return signals.filter((x) => ['缺少编号', '未找到单列编号'].includes(x.detail)).map((x) => x.label);
}

export function nextWork(rows) {
  const find = (states) => rows.find((r) => states.includes(r.state));
  return (
    find(['unknown', 'sending', 'stopping', 'running', 'claimed']) ??
    find(['completed']) ??
    rows.find((r) => r.state === 'failed' && r.run?.feedback && !r.waiting?.length) ??
    rows.find(
      (r) =>
        r.state === 'approved' &&
        !r.waiting?.length &&
        !r.dispatchPause &&
        !r.scopeIssue &&
        !r.budgetPauses?.length,
    ) ??
    rows.find((r) => r.state !== 'accepted' && !r.waiting?.length) ??
    rows.find((r) => r.state !== 'accepted')
  );
}

export function workHint(row) {
  if (!row) return '';
  const verb = {
    unknown: '按原运行号核对回执，暂勿重发。',
    sending: '先核对原运行的状态。',
    stopping: '等待停止回执，先核对原运行。',
    running: '正在执行，查看原运行进度。',
    claimed: '已占用许可，先核对原运行状态。',
    completed: '打开原稿，核对证据后验收或退回。',
    failed: row.run?.feedback
      ? '已退回。核对补交范围、失效许可和预留后再确认。'
      : '先核对失败原因及重试预算。',
    approved:
      row.dispatchPause ||
      (row.scopeIssue || row.budgetPauses?.length
        ? '先核对范围和预算暂停项。'
        : '前序已就绪，可手动启动。'),
  }[row.state];
  return (
    row.id +
    ' · ' +
    (row.waiting?.length
      ? '等待 ' + row.waiting.join('、') + ' 验收。'
      : (verb ?? '核对本项分工与交接范围。'))
  );
}

export function retryEstimate(plan, row, budget) {
  const estimate = row.estimate;
  return estimate?.route
    ? '仅本项再提交的预计预留上沿 ' +
        budget.size(estimate.high) +
        '，费用 ' +
        budget.money(estimate.highCost, plan.budgetSummary.unit) +
        '。'
    : '本项新增预留未知。';
}

// Mirrors Engine.cascade for a preview only. The actual revocations come from the transaction.
export function downstream(rows, id) {
  const touched = new Set([id]);
  for (const r of rows) if (r.contract.deps.some((dep) => touched.has(dep))) touched.add(r.id);
  return rows.filter((r) => r.id !== id && touched.has(r.id));
}
export function returnPreview(rows, id) {
  const linked = downstream(rows, id),
    permits = linked.filter((r) => r.state === 'approved').map((r) => r.id);
  const affected = linked.map((r) => r.id);
  return (
    '退回后暂停 ' +
    id +
    '。' +
    (affected.length ? '受影响的下游 ' + affected.join('、') + '。' : '没有下游步骤。') +
    (permits.length
      ? '按当前状态将撤销 ' + permits.join('、') + ' 的未用许可。'
      : '当前没有待撤销的下游许可。') +
    '已用额度保留，补交需要重新核对，不会自动派遣。'
  );
}
// A comparison describes the two most recent dispatched attempts, never an
// unsent claim. Do not include feedback or the original text in the next order.
export function retryGaps(plan, row) {
  const history = row.previousAttempts?.filter((p) => p.possiblySent) ?? [];
  const latest = row.retryDiff?.run;
  const at = history.findIndex((p) => p.id === latest);
  const ids = (id) => {
    const run = plan.runs.find((x) => x.id === id && x.task === row.id);
    if (!run?.check?.items || run.feedback?.reason !== 'materials') return null;
    return run.check.items.flatMap((item) => {
      const prefix = (item.target ?? '回复') + ' · ';
      return [
        ...(item.records ?? []).filter((x) => !x.met && x.mode !== 'advisory').map((x) => prefix + x.id),
        ...(item.codes?.entries ?? [])
          .filter((x) => !x.present && x.mode === 'required')
          .map((x) => prefix + x.id),
      ];
    });
  };
  const current = ids(latest);
  if (!current?.length) return null;
  const prior = at > 0 ? ids(history[at - 1].id) : null;
  return { current, prior, repeated: prior ? current.filter((k) => prior.includes(k)) : [] };
}
export function handoffStatus(plan, row) {
  const c = row.contract,
    refs = c.receiveFrom ?? c.deps;
  if (!c.deps.length) return '';
  const notes = [
    '前序 ' + c.deps.join('、'),
    '待验收 ' + (row.waiting.join('、') || '无'),
    refs.length ? '接收来源 ' + refs.join('、') : '未选择接收来源，仅等待前序。需要材料时请编辑交接范围',
  ];
  for (const id of refs) {
    const parent = plan.rows.find((x) => x.id === id);
    if (!parent || parent.state !== 'accepted') {
      notes.push(id + ' 尚无可用验收结果');
      continue;
    }
    const items = (parent.run?.check ?? parent.manual?.check)?.items;
    const gaps =
      items?.flatMap((i) =>
        (i.records ?? []).filter((r) => r.state === 'gap' || !r.met).map((r) => r.id),
      ) ?? [];
    if (gaps.length) notes.push(id + ' 仍未验证 ' + gaps.join('、'));
    if (parent.contract.checks?.some((d) => d.evidenceRecords) && !items)
      notes.push(id + ' 缺少可复核的逐条结果');
    if (c.context?.excerpts?.some((x) => x.from === id))
      notes.push(id + ' 仅交接已选摘录，请核实是否保留限制');
  }
  if (c.deps.some((id) => !refs.includes(id))) notes.push('未选来源不授予读取权限');
  notes.push('本地退回说明与手工声明不会自动附送');
  return notes.join(' · ');
}
export function retrySummary(plan, row, budget, recent) {
  if (row.state !== 'failed' || !row.run?.feedback) return '';
  const affected = downstream(plan.rows, row.id);
  const needed = [row, ...affected].filter(
    (r) =>
      !r.contract.manual &&
      ['failed', 'invalidated', 'expired', 'revoked', 'cancelled', 'quarantined', 'pending'].includes(
        r.state,
      ),
  );
  const pending = needed.map((r) => r.id).join('、');
  const revoked = recent?.run === row.run.id ? recent.invalidated : undefined;
  const projected = retryEstimate(plan, row, budget);
  return [
    '原运行 ' + row.run.id + ' 已退回，未自动重发。',
    affected.length ? '下游 ' + affected.map((r) => r.id).join('、') + '。' : '',
    revoked
      ? '本次撤销的下游许可 ' + (revoked.join('、') || '无') + '。'
      : revoked === null
        ? '原退回回包未收到，本次撤销范围未知，请按当前状态核对。'
        : '',
    pending ? '需核对许可 ' + pending + '。' : '',
    projected,
    '下游另计，以新核对页为准。已用额度不退回。',
  ].join('');
}
