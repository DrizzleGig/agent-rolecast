import { array, choose, shape, integer, str } from './schema.js';
import type { Delivery } from './delivery.js';
const modes = ['provide', 'respond', 'advisory'] as const;
const units = ['项', '条', '次', '行', '个'] as const;
const outcomes = ['通过', '失败', '一致', '不一致', '正常', '异常'] as const;
type Check =
  | {
      kind: 'count';
      subject: string;
      unit: (typeof units)[number];
      total?: number;
      minimum?: number;
      maxFailed?: number;
    }
  | { kind: 'result'; subject: string; expect?: (typeof outcomes)[number] };
export type EvidenceRecord = { id: string; mode: (typeof modes)[number]; check?: Check };
function parseCheck(value: unknown, id: string): Check {
  const r = shape(
    value,
    ['kind', 'subject', 'unit', 'total', 'minimum', 'maxFailed', 'expect'],
    '检查条件',
  );
  const kind = choose(r.kind, ['count', 'result'], '检查类型'),
    subject = str(r.subject, '检查对象', 64);
  if (
    !/\p{L}/u.test(subject) ||
    /[｜|=＝\r\n]/u.test(subject) ||
    ['编号', '已补齐', id].includes(subject)
  )
    throw Error('请指定实际检查对象，不能用来源编号或已补齐代替');
  if (kind === 'result') {
    shape(r, ['kind', 'subject', 'expect'], '结论');
    return {
      kind,
      subject,
      ...(r.expect !== undefined ? { expect: choose(r.expect, outcomes, '预期结论') } : {}),
    };
  }
  shape(r, ['kind', 'subject', 'unit', 'total', 'minimum', 'maxFailed'], '计数');
  if (r.minimum !== undefined && r.total !== undefined) throw Error('固定总数和最少数量只能选一项');
  const limit =
    r.total !== undefined
      ? { total: integer(r.total, '总数', 0) }
      : { minimum: integer(r.minimum === undefined ? 1 : r.minimum, '最少数量', 0) };
  return {
    kind,
    subject,
    unit: choose(r.unit, units, '计数单位'),
    ...limit,
    ...(r.maxFailed !== undefined
      ? { maxFailed: integer(r.maxFailed, '失败上限', 0, limit.total ?? 10000000) }
      : {}),
  };
}
function describe(check: Check) {
  if (check.kind === 'result')
    return (
      check.subject +
      '=结论（' +
      (check.expect ? '要求' + check.expect : outcomes.join('、') + '均可') +
      '）'
    );
  return (
    check.subject +
    '共 N ' +
    check.unit +
    '，失败 F ' +
    check.unit +
    '（' +
    (check.total !== undefined ? '共 ' + check.total : '至少 ' + (check.minimum ?? 1)) +
    check.unit +
    '，' +
    (check.maxFailed !== undefined ? '失败最多 ' + check.maxFailed + check.unit : '只记录，不要求全过') +
    '）'
  );
}
// Read the declared subject literally. Units are part of this subset relationship.
function evaluate(check: Check, detail: string) {
  const invalid = (issue: string) => ({ issue, key: '', actual: '' });
  if (detail.length > 512 || !detail.startsWith(check.subject)) return invalid('检查对象不符');
  const rest = detail.slice(check.subject.length).trim();
  if (check.kind === 'result') {
    const actual = /^[=＝]\s*(通过|失败|一致|不一致|正常|异常)[。.]?$/.exec(rest)?.[1];
    if (!actual) return invalid('缺少明确结论');
    return {
      key: actual,
      actual,
      issue: check.expect && actual !== check.expect ? '结论未达到要求' : '',
    };
  }
  const m =
    /^共\s*(0|[1-9]\d{0,7})\s*([项条次行个])\s*[，,；;]\s*失败\s*(0|[1-9]\d{0,7})\s*([项条次行个])[。.]?$/.exec(
      rest,
    );
  if (!m) return invalid('须按约定填写总数与失败数，使用非负整数');
  if (m[2] !== check.unit || m[4] !== check.unit) return invalid('总数和失败数的单位必须与约定相同');
  const n = Number(m[1]),
    failed = Number(m[3]);
  if (n > 10000000 || failed > n) return invalid('总数不能超过一千万，失败数不能超过总数');
  const issue = (check.total !== undefined ? n !== check.total : n < (check.minimum ?? 1))
    ? '总数不符'
    : check.maxFailed !== undefined && failed > check.maxFailed
      ? '失败数超出上限'
      : '';
  return {
    key: n + '/' + failed,
    actual: '共 ' + n + check.unit + '，失败 ' + failed + check.unit,
    issue,
  };
}
export const recordLabels = { provide: '必须提供记录', respond: '必须回应来源', advisory: '仅提示' };
export function parseRecords(value: unknown, d: Delivery) {
  if (!['text', 'evidence', 'sections'].includes(d.format))
    throw Error('逐条记录仅适用正文、分栏或证据审阅。三行公告须保留依据行，请另设核对任务');
  const seen = new Set([...(d.evidenceIds?.required ?? []), ...(d.evidenceIds?.advisory ?? [])]);
  const records = array(value, '逐条记录', (x) => {
    const r = shape(x, ['id', 'mode', 'check'], '记录约定');
    if (typeof r.id !== 'string' || !/^(?:[0-9]{1,32}|[A-Za-z][A-Za-z0-9_-]{0,31})$/.test(r.id))
      throw Error('逐条记录须使用完整的来源编号');
    if (seen.has(r.id)) throw Error('同一目标的逐条记录、编号要求不能重复');
    seen.add(r.id);
    return {
      id: r.id,
      mode: choose(r.mode, modes, '记录要求'),
      ...(r.check !== undefined ? { check: parseCheck(r.check, r.id) } : {}),
    };
  });
  if (!records.length || records.length > 32) throw Error('请指定 1 至 32 条记录');
  return records;
}
export function recordArea(d: Delivery) {
  return d.format === 'evidence'
    ? '已提供写在已验证段，无记录写在不能证明段'
    : d.format === 'sections'
      ? '已提供写在依据段，无记录写在未验证段'
      : '正文独立行';
}
export function recordBrief(d: Delivery) {
  if (!d.evidenceRecords) return '';
  return [
    ...modes.map((m) => {
      const list = d.evidenceRecords!.filter((r) => r.mode === m);
      return list.length ? recordLabels[m] + ' ' + list.map((r) => r.id).join('、') : '';
    }),
    recordArea(d) + '，每个编号一行，区分大小写和前导零，不写进代码块。必须回应的来源可注明缺口',
    ...(d.evidenceRecords.some((r) => r.check)
      ? [
          '按“编号｜已提供｜检查对象=实际结论”或指定计数格式逐条填写。缺口按“编号｜无记录｜原因=尚未取得回放授权”填写',
          ...d.evidenceRecords.flatMap((r) => (r.check ? [r.id + ' · ' + describe(r.check)] : [])),
        ]
      : [
          '按“编号｜已提供｜检查对象=实际结果”或“编号｜无记录｜缺口，原因或补证步骤”填写。结果可写通过、失败、一致、不一致或数值，也可写总数和通过或失败数。以下两行仅示范格式，请替换编号和内容',
          '例如“723｜已提供｜重放检查共 3 项，失败 0 项”',
          '例如“V4｜无记录｜未执行降级回放，需另测”',
        ]),
    d.recordReview ? '验收人须逐条复核原稿' : '',
  ]
    .filter(Boolean)
    .join('。\n');
}
export function evidenceHeader(line: string) {
  return /^(?:#{1,6}\s*)?(?:(?:\d+|[一二三])[)、.．]\s*)?(?:\*\*|【)?(已验证|不能证明|最小补证步骤)(?:\*\*|】)?(?:\s*(?:（[^）\n]{1,100}）|\([^)\n]{1,100}\))(?:\*\*)?)?\s*(?:[:：](?:\*\*)?\s*(.*)|#*)$/u.exec(
    line,
  );
}
// Only marked lines are assertions. A template, a path or an unstructured mention is not a result.
function hasDetail(state: string, detail: string) {
  if (detail.length > 512 || !/\p{L}/u.test(detail)) return false;
  if (state === 'gap') {
    const normalized = detail.normalize('NFKC').trim();
    if (/^原因\s*=/u.test(normalized)) {
      const why = normalized
        .replace(/^原因\s*=\s*/u, '')
        .replace(/[\p{P}\p{Z}\s]+$/u, '')
        .trim();
      return (
        /\p{L}[\s\S]*[\p{L}\d]/u.test(why) &&
        !/^(?:具体说明|待补(?:充)?|待填|原因|占位|未知|暂无|TBD|N\/?A)$/iu.test(why.replace(/\s+/gu, ''))
      );
    }
    return (
      /^[^，,。；;]{2,}[，,。；;]\s*[\p{L}\d]{2,}/u.test(detail) && normalized !== '缺口,原因或补证步骤'
    );
  }
  return (
    /^(?=.{2,80}[=＝])[^=＝]*\p{L}[^=＝]*[=＝]\s*(?:通过|失败|成功|不通过|一致|不一致|正常|异常|是|否|[+-]?\d+(?:\.\d+)?(?:\s*(?:%|项|条|次|行|秒|ms|个))?)[。.]?$/u.test(
      detail,
    ) ||
    /^(?=.{2,80}\d)\D*\p{L}\D*\d+\s*(?:项|条|次|行|个)[，,；;]\s*(?:通过|成功|失败|异常|不一致|错误)\s*\d+\s*(?:项|条|次|行|个)?[。.]?$/u.test(
      detail,
    )
  );
}
type Match = {
  line: number;
  excerpt: string;
  state: 'provided' | 'gap';
  valid: boolean;
  area: string;
  value?: ReturnType<typeof evaluate>;
};
export function inspectRecords(d: Delivery, text: string, errors: string[], warnings: string[]) {
  const checks = new Map(d.evidenceRecords!.map((r) => [r.id, r.check]));
  const hits = new Map<string, Match[]>(d.evidenceRecords!.map((x) => [x.id, []]));
  let area = d.format === 'text' ? '正文' : '',
    fence = '';
  const headers: string[] = [];
  for (const [i, raw] of text.split('\n').entries()) {
    const line = raw.trim();
    const marker = /^(\x60{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence) && line === marker) fence = '';
      continue;
    }
    if (marker) {
      fence = marker;
      continue;
    }
    if (d.format !== 'text') {
      const heading =
        d.format === 'evidence' ? evidenceHeader(line)?.[1] : /^【(正文|依据|未验证)】$/.exec(line)?.[1];
      if (heading) {
        headers.push(heading);
        area = heading;
        continue;
      }
      if (/^#{1,6}\s/.test(line)) area = '';
    }
    const cols = line.split(/[｜|]/).map((v) => v.trim());
    const list = hits.get(cols[0]!);
    if (!list || !['已提供', '无记录'].includes(cols[1] ?? '')) continue;
    const state = cols[1] === '已提供' ? 'provided' : 'gap';
    const required =
      d.format === 'text'
        ? '正文'
        : d.format === 'evidence'
          ? state === 'gap'
            ? '不能证明'
            : '已验证'
          : state === 'gap'
            ? '未验证'
            : '依据';
    const check = checks.get(cols[0]!);
    const value = check && state === 'provided' ? evaluate(check, cols[2] ?? '') : undefined;
    list.push({
      ...(value ? { value } : {}),
      line: i + 1,
      excerpt: raw.slice(0, 600),
      state,
      area,
      valid: area === required && cols.length === 3 && (value ? !!value.key : hasDetail(state, cols[2]!)),
    });
  }
  const layout =
    d.format === 'text' ||
    headers.join() === (d.format === 'evidence' ? '已验证,不能证明,最小补证步骤' : '正文,依据,未验证');
  return d.evidenceRecords!.map(({ id, mode, check }) => {
    const rows = hits.get(id)!;
    const identity = (x: Match) =>
      check ? (x.value?.key ?? x.excerpt.split(/[｜|]/)[2]?.trim()) : x.excerpt.trim();
    const conflict =
      new Set(rows.map((x) => x.state)).size > 1 ||
      new Set(rows.filter((x) => x.valid).map(identity)).size > 1;
    const state = conflict
      ? 'conflict'
      : !rows.length
        ? 'missing'
        : !layout || !rows.some((x) => x.valid) || (check && rows.some((x) => !x.valid))
          ? 'invalid'
          : rows[0]!.state;
    const issue = rows.find((x) => x.value?.issue)?.value?.issue;
    const met = (state === 'provided' && !issue) || (state === 'gap' && mode !== 'provide');
    const message =
      state === 'provided'
        ? issue || (check ? '符合记录约定，待核实' : '有记录，待核实')
        : state === 'gap'
          ? met
            ? '已回应缺口，未验证'
            : '仅说明缺口，仍须提供记录'
          : state === 'conflict'
            ? '记录冲突，请核对原文并澄清'
            : state === 'invalid'
              ? issue ||
                (rows.some((x) => x.state === 'gap' && !x.valid)
                  ? '请在指定位置说明实际缺口原因，如“原因=未授权”，不要保留占位文字'
                  : '位置或内容不符，须提供结果或说明缺口原因')
              : '缺少逐条记录';
    if (!check && state === 'provided') {
      for (const row of rows) {
        const count = /共\s*(\d{1,8})\s*([项条次行个])\s*[，,；;]\s*失败\s*(\d{1,8})\s*\2[。.]?$/u.exec(
          row.excerpt,
        );
        if (count && Number(count[3]) > Number(count[1])) {
          warnings.push(id + ' · 仅要求记录，失败数似乎超过总数，请复核原行或编辑计数条件');
          break;
        }
      }
    }
    if (!met)
      (mode === 'advisory' ? warnings : errors).push(id + ' · ' + recordLabels[mode] + ' · ' + message);
    // Bound the report even for large, repetitive artifacts. Retain witnesses for both states.
    const first = rows.find((x) => x.valid) ?? rows[0];
    const witnesses = [
      first,
      rows.find((x) => x.state !== first?.state),
      rows.find((x) => x.valid && first && identity(x) !== identity(first)),
      !met ? rows.find((x) => !x.valid) : undefined,
    ].filter((x): x is Match => !!x);
    return {
      id,
      mode,
      state,
      met,
      message,
      area: recordArea(d),
      matches: [...new Set(witnesses)].sort((a, b) => a.line - b.line),
      count: rows.length,
      ...(check
        ? { requirement: describe(check), actual: first?.value?.actual, lines: rows.map((x) => x.line) }
        : {}),
    };
  });
}
