const labels = {
  diagnosis: '故障诊断与复现断言',
  text: '正文',
  notice: '三行公告',
  sections: '正文、依据和未验证项分栏',
  powershell: 'README 命令',
  evidence: '证据审阅',
  vectors: 'JavaScript 与 JSON 测试向量',
};
export function ruleEditor(d, h, cls = 'full') {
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
 <label class="${cls}"><span><input type="checkbox" name="dc-testProof" ${d?.testProof ? 'checked' : ''}> 验收人须另附独立实测记录（仅受管任务）</span></label>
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
  const format = val('format');
  if (!format) return undefined;
  const d = { format };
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
