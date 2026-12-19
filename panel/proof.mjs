// Shared by the local panel and the transaction boundary. Only match whole answers.
// Preserve the submitted explanation, including qualifications, in the ledger.
function proofIssue(label, raw) {
  const text = raw
    .normalize('NFKC')
    .trim()
    .replace(/[\s。.!！?？、,，;；:：…]+$/u, '')
    .trim();
  if (
    !/[\p{L}\d][\s\S]*[\p{L}\d]/u.test(text) ||
    /^(?:具体说明|待补(?:充)?|待填|无记录|未知|未核实|无法判定|不确定|N\/?A|TBD)$/iu.test(text)
  )
    return '请填写' + label + '，或退回并记录未完成的原因';
  const answer = text.replace(/\s+/gu, '');
  if (
    /^(?:(?:测试|实测|验证|检查|回放|用例)(?:结果)?[:=]?)?(?:尚?未(?:执行|测试|实测|运行|验证|通过|开展|进行)(?:测试|实测|验证|回放)?|没有(?:执行|测试|运行|通过)|未核实|无法判定|失败|不通过|不合格|未成功|测试失败|执行失败|运行失败|验证失败|NOTRUN|NOTEXECUTED|FAILED|FAIL)$/iu.test(
      answer,
    )
  )
    return label + '与“通过”矛盾，请核对结论或退回并记录原因';
  return '';
}
export function passIssue({ status, inputs, scope, basis }) {
  if (status !== 'passed' || inputs !== 'unchanged') return '须独立实测通过且入参未变。未满足时请退回。';
  return proofIssue('实测范围', scope) || proofIssue('实测依据', basis);
}
