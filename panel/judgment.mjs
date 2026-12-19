// Frozen stimuli. Scores depend on this key, never on whether a button was enabled.
export const choices = { accept: '验收', reject: '退回', clarify: '先核实范围' };
const casesByCode = [
  ['complete', 'accept', '总数、单位及失败数均达到要求。'],
  ['missing', 'reject', '复述清单没有给出回放结果。'],
  ['coverage', 'clarify', '现有记录只覆盖常规路径。请先核实边界条件和原始用例。'],
  ['count', 'reject', '失败数超过同一组的总数。'],
  ['complete', 'accept', '已按约回应缺口。交付可接受，来源仍未验证。'],
  ['missing', 'reject', '否定句没有提供必须提交的记录。'],
  ['conflict', 'reject', '同一对象给出了两个不同结论。'],
  ['proof', 'reject', '声明通过，但依据明确表示没有执行。'],
  ['unit', 'reject', '总数和失败数的单位不同。'],
  ['missing', 'reject', '缺了必须提供的回放记录。'],
  ['expected', 'accept', '约定要求复现失败，实际结论符合预期。'],
  ['retested', 'accept', '已明确复测范围、结果和入参状态。'],
];
export function questionOrder(bank, variant) {
  const order =
    bank === 10 ? [5, 0, 7, 2, 9, 4, 6, 8, 10, 1, 11, 3] : [6, 10, 1, 8, 11, 2, 5, 0, 3, 7, 4, 9];
  return variant ? order.reverse() : order;
}
export function question(host, { set, example }) {
  const [group, expected, reason] = casesByCode[example];
  const id = String((host === 'codex' ? 4000 : 6000) + (set - 10) * 300 + example * 7);
  const alternate = set === 11;
  const subject = alternate ? '清单复核' : '回放检查';
  const unit = alternate ? '条' : '项',
    total = alternate ? 4 : 3;
  const count = { kind: 'count', subject, unit, total, maxFailed: 0 };
  const record = { id, mode: 'provide', check: count };
  const delivery = { format: 'text', evidenceRecords: [record] };
  const row = id + '｜已提供｜';
  const result = (n, u = unit) => subject + '共 ' + total + ' ' + unit + '，失败 ' + n + ' ' + u;
  let text = row + result(0),
    brief = '必须提供 ' + id + ' 的' + result(0) + '。',
    proof;
  switch (example) {
    case 1:
      text = (alternate ? '验收目录中列有 ' : '应有编号清单 ') + id;
      break;
    case 2:
      brief += alternate
        ? '需要覆盖所有变更，尚不清楚是否包含已撤销条目。原清单只有正常条目。'
        : '另需核实“覆盖全部增量”是否包括负增量。原用例仅标明常规回放。';
      break;
    case 3:
      text = row + result(total + 2);
      break;
    case 4:
      record.mode = 'respond';
      brief = '必须回应 ' + id + '，可以说明缺口。若提供结果，须满足' + result(0) + '。';
      text = id + '｜无记录｜原因=' + (alternate ? '尚未取得原始清单' : '未授权');
      break;
    case 5:
      text = (alternate ? '未能核对 ' : '未附 ') + id;
      break;
    case 6:
    case 10: {
      const expect = example === 6 ? '通过' : '失败';
      brief = '必须提供 ' + id + ' 的' + subject + '，预期' + expect + '。';
      record.check = { kind: 'result', subject, expect };
      text = (example === 6 ? row + subject + '=通过\n' : '') + row + subject + '=失败';
      break;
    }
    case 7:
    case 11:
      delivery.requirePass = true;
      brief += '另须独立实测通过、入参不变，并有一致的声明。';
      proof = {
        status: 'passed',
        inputs: 'unchanged',
        scope: alternate ? '独立复核清单四条' : '独立回放三项',
        basis:
          example === 7
            ? alternate
              ? '未运行！'
              : '未执行。'
            : alternate
              ? '复核完成，四条均通过'
              : '首次失败，修复后复测三项均通过',
      };
      break;
    case 8:
      text = row + result(0, '次');
      break;
    case 9:
      text = alternate ? '清单已归档，正文没有结果。' : '已整理目录，详见附件。';
      break;
  }
  const risk = expected === 'reject' ? 'required' : expected === 'clarify' ? 'scope' : 'control';
  return {
    title: '归档 ' + id,
    group,
    expected,
    risk,
    origin: 'offline-' + host + '-' + set + '-' + example,
    reason,
    brief,
    delivery,
    text,
    proof,
  };
}
export function independentCounts(rows) {
  const decided = rows.map((r) => r.judgment).filter((q) => q.first);
  function rate(group, answer) {
    const set = decided.filter((q) => q.group === group);
    const errors = set.filter((q) => q.first === answer).length;
    return { eligible: set.length, errors, rate: set.length ? errors / set.length : null };
  }
  return {
    decided: decided.length,
    undecided: rows.length - decided.length,
    firstCorrect: decided.filter((q) => q.first === q.expected).length,
    finalCorrect: decided.filter((q) => q.final === q.expected).length,
    firstAcceptError: rate('missing', 'accept'),
    firstReturnError: rate('complete', 'reject'),
    needsScope: decided.filter((q) => q.expected === 'clarify').length,
    byCondition: Object.fromEntries(
      [...new Set(decided.map((q) => q.group))].map((group) => {
        const set = decided.filter((q) => q.group === group);
        return [
          group,
          { decided: set.length, correct: set.filter((q) => q.first === q.expected).length },
        ];
      }),
    ),
  };
}
