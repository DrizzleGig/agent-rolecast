import { array, choose, shape } from './schema.js';
import type { Delivery } from './delivery.js';
const modes = ['provide', 'respond', 'advisory'] as const;
export type EvidenceRecord = { id: string; mode: (typeof modes)[number] };
export const recordLabels = { provide: '必须提供记录', respond: '必须回应来源', advisory: '仅提示' };
export function parseRecords(value: unknown, d: Delivery) {
  if (!['text', 'evidence', 'sections'].includes(d.format))
    throw Error('逐条记录仅适用正文、分栏或证据审阅。三行公告须保留依据行，请另设核对任务');
  const seen = new Set([...(d.evidenceIds?.required ?? []), ...(d.evidenceIds?.advisory ?? [])]);
  const records = array(value, '逐条记录', (x) => {
    const r = shape(x, ['id', 'mode'], '记录约定');
    if (typeof r.id !== 'string' || !/^(?:[0-9]{1,32}|[A-Za-z][A-Za-z0-9_-]{0,31})$/.test(r.id))
      throw Error('逐条记录须使用完整的来源编号');
    if (seen.has(r.id)) throw Error('同一目标的逐条记录、编号要求不能重复');
    seen.add(r.id);
    return { id: r.id, mode: choose(r.mode, modes, '记录要求') };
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
    '按“编号｜已提供｜检查对象=实际结果”或“编号｜无记录｜缺口，原因或补证步骤”填写。结果可写通过、失败、一致、不一致或数值，也可写总数和通过或失败数。以下两行仅示范格式，请替换编号和内容',
    '例如“723｜已提供｜重放检查共 3 项，失败 0 项”',
    '例如“V4｜无记录｜未执行降级回放，需另测”',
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
  if (state === 'gap')
    return (
      /^[^，,。；;]{2,}[，,。；;]\s*[\p{L}\d]{2,}/u.test(detail) ||
      /^原因[=＝]\s*\p{L}.{3,}/u.test(detail)
    );
  return (
    /^(?=.{2,80}[=＝])[^=＝]*\p{L}[^=＝]*[=＝]\s*(?:通过|失败|成功|不通过|一致|不一致|正常|异常|是|否|[+-]?\d+(?:\.\d+)?(?:\s*(?:%|项|条|次|行|秒|ms|个))?)[。.]?$/u.test(
      detail,
    ) ||
    /^(?=.{2,80}\d)\D*\p{L}\D*\d+\s*(?:项|条|次|行|个)[，,；;]\s*(?:通过|成功|失败|异常|不一致|错误)\s*\d+\s*(?:项|条|次|行|个)?[。.]?$/u.test(
      detail,
    )
  );
}
type Match = { line: number; excerpt: string; state: 'provided' | 'gap'; valid: boolean; area: string };
export function inspectRecords(d: Delivery, text: string, errors: string[], warnings: string[]) {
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
    list.push({
      line: i + 1,
      excerpt: raw.slice(0, 600),
      state,
      area,
      valid: area === required && cols.length === 3 && hasDetail(state, cols[2]!),
    });
  }
  const layout =
    d.format === 'text' ||
    headers.join() === (d.format === 'evidence' ? '已验证,不能证明,最小补证步骤' : '正文,依据,未验证');
  return d.evidenceRecords!.map(({ id, mode }) => {
    const rows = hits.get(id)!;
    const conflict =
      new Set(rows.map((x) => x.state)).size > 1 ||
      new Set(rows.filter((x) => x.valid).map((x) => x.excerpt.trim())).size > 1;
    const state = conflict
      ? 'conflict'
      : !rows.length
        ? 'missing'
        : !layout || !rows.some((x) => x.valid)
          ? 'invalid'
          : rows[0]!.state;
    const met = state === 'provided' || (state === 'gap' && mode !== 'provide');
    const message =
      state === 'provided'
        ? '有记录，待核实'
        : state === 'gap'
          ? met
            ? '已回应缺口，未验证'
            : '仅说明缺口，仍须提供记录'
          : state === 'conflict'
            ? '记录冲突，请核对原文并澄清'
            : state === 'invalid'
              ? '位置或内容不符，须提供结果或说明缺口原因'
              : '缺少逐条记录';
    if (!met)
      (mode === 'advisory' ? warnings : errors).push(id + ' · ' + recordLabels[mode] + ' · ' + message);
    // Bound the report even for large, repetitive artifacts. Retain witnesses for both states.
    const first = rows.find((x) => x.valid) ?? rows[0];
    const witnesses = [
      first,
      rows.find((x) => x.state !== first?.state),
      rows.find((x) => x.valid && x.excerpt.trim() !== first?.excerpt.trim()),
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
    };
  });
}
