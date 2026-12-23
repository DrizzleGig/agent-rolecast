const labels = {
  diagnosis: '故障诊断与复现断言',
  text: '正文',
  notice: '三行公告',
  sections: '正文、依据和未验证项分栏',
  powershell: 'README 命令',
  evidence: '证据审阅',
  vectors: 'JavaScript 与 JSON 测试向量',
};
export function suggestedIds(acceptance = '') {
  const match = /须附编号[ \t]*([0-9]+(?:[、,，][0-9]+)+)/u.exec(acceptance);
  return [...new Set(match?.[1].split(/[、,，]/) ?? [])];
}
function checkLines(records = []) {
  return records
    .filter((r) => r.check)
    .map(({ id, check: c }) =>
      [
        id,
        c.subject,
        c.kind === 'result'
          ? '结论'
          : (c.total !== undefined ? String(c.total) : '>=' + (c.minimum ?? 1)) + c.unit,
        c.kind === 'result' ? (c.expect ?? '任意') : (c.maxFailed ?? '任意'),
      ].join('｜'),
    )
    .join('\n');
}
export function applyConditions(records, text) {
  for (const line of text.split(/\r?\n/).filter((x) => x.trim())) {
    const cols = line.split(/[|｜]/).map((x) => x.trim());
    const [id, subject, type, goal] = cols;
    const r = records.find((x) => x.id === id);
    if (cols.length !== 4 || !r || r.check || cols.some((x) => !x))
      throw Error('请先列出编号，每个编号只写一行四栏条件。请检查 ' + id);
    if (type === '结论') {
      r.check = { kind: 'result', subject, ...(goal === '任意' ? {} : { expect: goal }) };
    } else {
      const parts = /^(>=)?(0|[1-9]\d{0,7})(项|条|次|行|个)$/.exec(type);
      if (!parts || !/^(?:任意|0|[1-9]\d{0,7})$/.test(goal))
        throw Error(id + ' 请写总数和单位，再写最多失败数或“任意”');
      r.check = {
        kind: 'count',
        subject,
        unit: parts[3],
        [parts[1] ? 'minimum' : 'total']: Number(parts[2]),
        ...(goal === '任意' ? {} : { maxFailed: Number(goal) }),
      };
    }
  }
  return records;
}
export function ruleEditor(d, h, cls = 'full', suggested = []) {
  const line = (label, k, type = 'text') =>
    `<label>${label}<input name="dc-${k}" type="${type}" ${type === 'number' ? 'min="1" step="1"' : ''} value="${h(d?.[k] ?? '')}"></label>`;
  const list = (label, k) =>
    `<label class="${cls}">${label}<textarea rows="2" name="dc-${k}">${h(d?.[k]?.join('\n') ?? '')}</textarea></label>`;
  return `<details class="${cls} check-fields" ${d ? 'open' : ''}><summary>本地交付规范 · ${d ? labels[d.format ?? 'text'] : '未设置'}</summary>
 <div class="fields">
 <label>格式<select name="dc-format">${Object.entries({ '': '不增加规则', ...labels })
   .map(
     ([k, v]) =>
       `<option value="${k}" ${k === (d ? (d.format ?? 'text') : '') ? 'selected' : ''}>${v}</option>`,
   )
   .join('')}</select></label>
 <label>工程向量检查<select name="dc-suite">${Object.entries({
   '': '通用格式检查',
   counter: '计数与去重',
   revision: '按 ID 合并版本',
 })
   .map(([k, v]) => `<option value="${k}" ${k === (d?.suite ?? '') ? 'selected' : ''}>${v}</option>`)
   .join('')}</select></label>
 <label class="${cls}">必测场景 · 空格分隔，未指定的缺项只提示<input name="dc-coverage" placeholder="before after replay" value="${h(d?.coverage?.join(' ') ?? '')}"></label>
 <p class="${cls}">工程检查需选择代码与测试向量格式。共用 before、after、replay。计数可加 zero、negative。版本可加 older、gap、crossId、position。</p>
 <label class="${cls}"><span><input type="checkbox" name="dc-testProof" ${d?.testProof ? 'checked' : ''}> 留存独立实测说明（只检查是否填写，仅受管任务）</span></label>
 <label class="${cls}"><span><input type="checkbox" name="dc-requirePass" ${d?.requirePass ? 'checked' : ''}> 要求独立实测通过，并确认入参未变（含实测说明，仅受管任务）</span></label>
 <label class="${cls}">本轮必须全部通过的项数 · 选填，填写后要求独立实测<input type="number" name="dc-testTotal" min="1" max="1000000" step="1" value="${h(d?.testTotal ?? '')}"></label>
 <section class="${cls} code-rules">
 <strong>编号检查 · 只核对编号是否出现</strong>
 <p>用空格或顿号分隔，保留前导零和大小写，范围请逐个列出。分栏检查依据段，审阅需按三段标题分行并只检查已验证段，三行公告检查依据行，其他检查全文。编号不证明内容正确。</p>
 ${suggested.length ? `<p>验收文字提示 · ${h(suggested.join('、'))}。采用前请核对。</p><button type="button" data-evidence-suggestion="${h(suggested.join(' '))}">填入必需编号</button>` : ''}
 <label>必需 · 缺少拒绝验收<input name="dc-must" value="${h(d?.evidenceIds?.required?.join(' ') ?? '')}" placeholder="001 002 V3"></label>
 <label>提示 · 由验收人复核<input name="dc-suggest" value="${h(d?.evidenceIds?.advisory?.join(' ') ?? '')}"></label>
 <small>采用编号规则后工作单为格式 7，旧客户端无法执行。留空保留原规则。</small></section>
 <section class="${cls} code-rules">
 <strong>逐条验收记录 · 基础格式 8，带检查条件时使用格式 9</strong>
 <p>填写编号才采用，空格分隔。同一目标不要重复填在编号检查中。正文独立行，审阅用已验证和不能证明段，分栏用依据和未验证段。三行公告请单独安排核对。</p>
 ${suggested.length ? `<button type="button" data-provide="${h(suggested.join(' '))}">填入必须提供记录</button>` : ''}
 ${[
   ['provide', '必须提供记录'],
   ['respond', '必须回应来源 · 可说明缺口'],
   ['advisory', '仅提示'],
 ]
   .map(
     ([k, label]) =>
       `<label>${label}<input name="dc-${k}" value="${h(
         d?.evidenceRecords
           ?.filter((r) => r.mode === k)
           .map((r) => r.id)
           .join(' ') ?? '',
       )}"></label>`,
   )
   .join('')}
 <small>723｜已提供｜重放检查=通过<br>V4｜无记录｜未执行降级回放，需另测</small>
 <label>为上面的编号指定检查条件 · 可选，每行一条<textarea name="dc-conditions" rows="2" placeholder="723｜重放检查｜3项｜0&#10;V4｜清单比对｜结论｜一致">${h(checkLines(d?.evidenceRecords))}</textarea></label>
 <small>编号｜检查对象｜总数及单位｜最多失败数。至少 3 项写 &gt;=3项，末栏可写“任意”。原稿示例为“重放检查共 3 项，失败 0 项”。<br>结论可填通过、失败、一致、不一致、正常、异常或任意。新增检查条件或要求独立实测通过后，旧端无法接管。</small>
 <label><span><input type="checkbox" name="dc-recordReview" ${d?.recordReview ? 'checked' : ''}> 验收时须确认已逐条复核当前原稿</span></label>
 </section>
 ${line('检查文件路径 · 留空检查最终回复', 'target')}
 ${line('最少码点', 'minChars', 'number')}${line('最多码点', 'maxChars', 'number')}
 ${line('最高字节数', 'maxBytes', 'number')}${line('向量或诊断 · 最少用例', 'minCases', 'number')}
 <label class="${cls}">来源编号 · 空格分隔，三行公告必填<input name="dc-sources" placeholder="F1 F2 F3 F4" value="${h(d?.sources?.join(' ') ?? '')}"></label>
 ${list('正文必须包含 · 每行一项', 'required')}${list('全文禁止出现 · 每行一项', 'forbidden')}${list('仅 PowerShell 格式 · 按次序每行一条命令', 'commands')}
 <label class="${cls}"><span><input type="checkbox" name="dc-noLinks" ${d?.noLinks ? 'checked' : ''}> 禁止链接</span></label>
 <label class="${cls}"><span><input type="checkbox" name="dc-visibleChars" ${d?.visibleChars ? 'checked' : ''}> 按可读字数计，忽略空白、Markdown 标题符、星号和反引号</span></label>
 <label class="${cls}"><span><input type="checkbox" name="dc-strictSections" ${d?.strictSections ? 'checked' : ''}> 证据审阅严格分段 · 已验证、不能证明、最小补证步骤各须正文</span></label>
 <label class="${cls}"><span><input type="checkbox" name="dc-strictBlocks" ${d?.strictBlocks ? 'checked' : ''}> 代码与向量格式禁止块外说明</span></label>
 <p class="${cls}">三行公告按第二行正文计长，末行按“依据 F1 F2 …”核对。其余格式计全文。任务规则与人设规则同时生效。检查只读文本，事实真伪和代码正确性仍需人工复核。</p>
 <label class="${cls}">粘贴样例试验规则 · 不保存<textarea rows="3" name="dc-example"></textarea></label>
 <div class="${cls}"><button type="button" data-try-rule>本地试验本条规则</button> <span data-verdict role="status"></span></div>
 </div></details>`;
}
export function readRule(root) {
  const val = (k) => root.querySelector('[name="dc-' + k + '"]').value.trim();
  const must = val('must'),
    suggest = val('suggest');
  const records = ['provide', 'respond', 'advisory'].flatMap((mode) =>
    val(mode)
      .split(/[\s,，、]+/)
      .filter(Boolean)
      .map((id) => ({ id, mode })),
  );
  applyConditions(records, val('conditions'));
  const requirePass = root.querySelector('[name=dc-requirePass]').checked || !!val('testTotal');
  const review = root.querySelector('[name=dc-recordReview]').checked;
  const format =
    val('format') ||
    (must ||
    suggest ||
    records.length ||
    review ||
    requirePass ||
    root.querySelector('[name=dc-testProof]').checked
      ? 'text'
      : '');
  if (!format) return undefined;
  const d = { format };
  if (records.length) d.evidenceRecords = records;
  if (review) d.recordReview = true;
  if (requirePass) d.requirePass = true;
  if (val('testTotal')) d.testTotal = Number(val('testTotal'));
  if (must || suggest) {
    const ids = (text) => text.split(/[\s,，、]+/).filter(Boolean);
    d.evidenceIds = {
      ...(must ? { required: ids(must) } : {}),
      ...(suggest ? { advisory: ids(suggest) } : {}),
    };
  }
  if (val('suite')) d.suite = val('suite');
  if (val('coverage')) d.coverage = val('coverage').split(/[\s,，]+/);
  if (val('target')) d.target = val('target');
  for (const k of ['minChars', 'maxChars', 'maxBytes', 'minCases']) if (val(k)) d[k] = Number(val(k));
  for (const k of ['required', 'forbidden', 'commands'])
    if (val(k))
      d[k] = val(k)
        .split(/\r?\n/)
        .map((x) => x.trim())
        .filter(Boolean);
  if (val('sources')) d.sources = val('sources').split(/[\s,，]+/);
  for (const k of ['noLinks', 'visibleChars', 'strictBlocks', 'strictSections', 'testProof'])
    if (root.querySelector('[name="dc-' + k + '"]').checked) d[k] = true;
  return d;
}
export function listenForTests(check) {
  document.addEventListener('click', (e) => {
    const trigger = e.target.closest('[data-evidence-suggestion],[data-provide]');
    if (!trigger) return;
    const root = trigger.closest('.check-fields'),
      input = root.querySelector(
        trigger.hasAttribute('data-provide') ? '[name=dc-provide]' : '[name=dc-must]',
      );
    if (
      input.value.trim() &&
      input.value.trim() !== (trigger.dataset.evidenceSuggestion ?? trigger.dataset.provide)
    ) {
      root.querySelector('[data-verdict]').textContent = '已有必需编号，请核对后手动补充。';
      input.focus();
      return;
    }
    input.value = trigger.dataset.evidenceSuggestion ?? trigger.dataset.provide;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
  });
  document.addEventListener('input', (e) => {
    if (
      !e.target.matches(
        '[name=dc-must],[name=dc-suggest],[name=dc-provide],[name=dc-respond],[name=dc-advisory]',
      ) ||
      !e.target.value.trim()
    )
      return;
    const format = e.target.closest('.check-fields').querySelector('[name=dc-format]');
    if (!format.value) format.value = 'text';
  });
  document.addEventListener('click', (e) => {
    const trigger = e.target.closest('[data-try-rule]');
    if (!trigger) return;
    const root = trigger.closest('.check-fields'),
      view = root.querySelector('[data-verdict]');
    try {
      const d = readRule(root);
      if (!d) throw Error('先选择格式');
      const r = check(d, root.querySelector('[name="dc-example"]').value);
      view.textContent = [
        r.ok ? '结构检查通过' : '未通过',
        r.chars + ' 码点',
        ...(r.records ?? []).map((x) => x.id + ' ' + x.message),
        ...r.errors,
        ...r.warnings,
      ].join(' · ');
    } catch (err) {
      view.textContent = err.message;
    }
  });
  document.addEventListener('input', (e) => {
    const status = e.target.closest('.check-fields')?.querySelector('[data-verdict]');
    if (status) status.textContent = '';
  });
}
