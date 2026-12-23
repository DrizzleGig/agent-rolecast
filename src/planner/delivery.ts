import {
  evidenceHeader,
  parseRecords,
  recordBrief,
  inspectRecords,
  type EvidenceRecord,
} from './records.js';
import { array, choose, flag, integer, pathKey, shape, str } from './schema.js';

import { diagnosis, coverageFor, verifyExamples, features, type Suite } from './engineering.js';

export const formats = [
  'diagnosis',
  'text',
  'sections',
  'notice',
  'powershell',
  'evidence',
  'vectors',
] as const;
const guidance = {
  diagnosis: '写明根因、最小复现或反例、修复方案及可核对的回归断言。区分假设、实测和未验证项',
  text: '交付可直接使用的正文',
  sections: '依次单独写三行标题【正文】【依据】【未验证】，各段须有内容，没有待核项时写无',
  notice: '只交三行纯文本，第一行标题、第二行单段正文、第三行依据。正文去首尾空白计数，禁止附注',
  powershell: '仅交 README 正文，每条命令单独使用一个 PowerShell 围栏，保持命令原文与次序',
  evidence:
    '按“已验证”“不能证明”“最小补证步骤”依次写明，逐条标注证据。按证据编号核对，文件数不能证明记录缺失',
  vectors: '只交一个 JavaScript 代码围栏和一个 JSON 数组围栏，依次放函数和测试向量，不运行代码',
};
export type Delivery = {
  format: (typeof formats)[number];
  target?: string;
  minChars?: number;
  maxChars?: number;
  maxBytes?: number;
  required?: string[];
  forbidden?: string[];
  sources?: string[];
  evidenceRecords?: EvidenceRecord[];
  recordReview?: boolean;
  evidenceIds?: { required?: string[]; advisory?: string[] };
  commands?: string[];
  minCases?: number;
  noLinks?: boolean;
  visibleChars?: boolean;
  strictBlocks?: boolean;
  strictSections?: boolean;
  suite?: Suite;
  coverage?: (keyof typeof features)[];
  testProof?: boolean;
  requirePass?: true;
  testTotal?: number;
  assurance?: 2;
};
export function delivery(v: unknown): Delivery {
  const c = shape(
    v,
    [
      'format',
      'target',
      'minChars',
      'maxChars',
      'maxBytes',
      'required',
      'forbidden',
      'sources',
      'evidenceIds',
      'evidenceRecords',
      'recordReview',
      'commands',
      'minCases',
      'noLinks',
      'visibleChars',
      'strictBlocks',
      'strictSections',
      'suite',
      'coverage',
      'testProof',
      'requirePass',
      'testTotal',
      'assurance',
    ],
    '交付规范',
  );
  const d: Delivery = { format: choose(c.format === undefined ? 'text' : c.format, formats, '交付格式') };
  if (c.suite !== undefined) {
    if (d.format !== 'vectors') throw Error('工程向量检查仅适用于代码与测试向量格式');
    d.suite = choose(c.suite, ['counter', 'revision'], '工程检查');
  }
  if (c.coverage !== undefined) {
    if (!d.suite) throw Error('必测场景需选择工程检查');
    d.coverage = coverageFor(c.coverage, d.suite);
  }
  if (c.testProof !== undefined) d.testProof = flag(c.testProof, '提交独立实测记录');
  if (c.requirePass !== undefined) {
    if (c.requirePass !== true || c.testProof === false)
      throw Error('要求实测通过时必须保留独立实测记录');
    d.requirePass = true;
    d.testProof = true;
  }
  if (c.target !== undefined) d.target = pathKey(c.target);
  if (c.testTotal !== undefined) {
    if (!d.requirePass) throw Error('指定实测项数时必须要求独立实测通过');
    d.testTotal = integer(c.testTotal, '本轮必测项数', 1, 1000000);
  }
  for (const k of ['minChars', 'maxChars', 'maxBytes', 'minCases'] as const)
    if (c[k] !== undefined) d[k] = integer(c[k], k, 1, k === 'minCases' ? 200 : 524288);
  if ((d.minChars ?? 0) > (d.maxChars ?? Infinity)) throw Error('交付最短长度超过上限');
  if (c.visibleChars !== undefined) d.visibleChars = flag(c.visibleChars, '按可读字数计');
  if (d.visibleChars && d.format === 'notice') throw Error('公告只按第二行正文码点计数');
  if (c.strictSections !== undefined) d.strictSections = flag(c.strictSections, '证据严格分段');
  if (d.strictSections && d.format !== 'evidence') throw Error('严格分段仅用于证据审阅');
  if (c.strictBlocks !== undefined) d.strictBlocks = flag(c.strictBlocks, '禁止块外文字');
  if (d.strictBlocks && d.format !== 'vectors') throw Error('禁止块外文字仅用于测试向量格式');
  if (c.noLinks !== undefined) d.noLinks = flag(c.noLinks, '禁止链接');
  for (const k of ['required', 'forbidden', 'sources', 'commands'] as const)
    if (c[k] !== undefined) {
      const list = array(c[k], k, (x) => {
        const value = str(x, k, 512);
        if (k === 'commands' && x !== value) throw Error('命令清单每条只填命令本身，不带前后空白');
        return value;
      });
      if (
        !list.length ||
        list.length > 32 ||
        list.some((x) => x.includes('\n')) ||
        new Set(list).size !== list.length
      )
        throw Error(k + ' 请列出 1 至 32 条不重复的单行文本');
      d[k] = list;
    }
  if (c.evidenceIds !== undefined) {
    const v = shape(c.evidenceIds, ['required', 'advisory'], '证据编号');
    const groups: NonNullable<Delivery['evidenceIds']> = {};
    const seen = new Set<string>();
    for (const key of ['required', 'advisory'] as const) {
      if (v[key] === undefined) continue;
      const ids = array(v[key], '证据编号', (x) => {
        if (typeof x !== 'string' || !/^(?:[0-9]{1,32}|[A-Za-z][A-Za-z0-9_-]{0,31})$/.test(x))
          throw Error('证据编号须为 1 至 32 位纯数字，或字母开头的标识符');
        if (seen.has(x)) throw Error('证据编号不得重复或同时列为必需和提示');
        seen.add(x);
        return x;
      });
      if (!ids.length) throw Error('编号分组不能为空');
      groups[key] = ids;
    }
    if (!seen.size || seen.size > 32) throw Error('请提供 1 至 32 个证据编号');
    if (d.format === 'notice' && groups.required?.some((x) => !d.sources?.includes(x)))
      throw Error('公告必需编号必须在已约定的依据行中');
    d.evidenceIds = groups;
  }
  if (c.evidenceRecords !== undefined) d.evidenceRecords = parseRecords(c.evidenceRecords, d);
  if (c.assurance !== undefined) {
    if (c.assurance !== 2 || !(d.requirePass || d.evidenceRecords?.some((r) => r.mode === 'respond')))
      throw Error('声明复核版本与检查要求不符');
    d.assurance = 2;
  }
  if (c.recordReview !== undefined) {
    if (!d.evidenceRecords) throw Error('请先指定逐条记录');
    d.recordReview = flag(c.recordReview, '人工复核记录');
  }
  if (d.required?.some((x) => d.forbidden?.some((y) => x.includes(y))))
    throw Error('交付规范同时要求和禁止相同内容');
  if (d.sources?.some((s) => !/^[a-zA-Z][\w-]{0,31}$/.test(s)))
    throw Error('依据请使用简短的字母数字编号');
  if ((d.format === 'powershell') !== !!d.commands)
    throw Error('PowerShell 格式须指定命令清单，其他格式不能指定命令');
  if (d.format === 'notice' && !d.sources) throw Error('三行公告须明确依据编号');
  if (d.minCases !== undefined && !['diagnosis', 'vectors'].includes(d.format))
    throw Error('最低用例数只用于诊断断言或代码与测试向量');
  return d;
}
export function deliveryBrief(d: Delivery) {
  return [
    '本地检查对象为' + (d.target ?? '最终答复') + '。' + guidance[d.format],
    d.strictSections && '三个标题分行列出，每段须有正文，只有编号、空白或标点不算正文',
    d.visibleChars && '计长时去除空白、Markdown 标题符、星号和反引号',
    d.minChars && '至少 ' + d.minChars + ' 码点',
    d.maxChars && '至多 ' + d.maxChars + ' 码点',
    d.maxBytes && '至多 ' + d.maxBytes + ' 字节',
    d.required && '必须包含 ' + d.required.join('、'),
    d.forbidden && '禁止出现 ' + d.forbidden.join('、'),
    d.sources &&
      (d.format === 'notice'
        ? '末行逐字写“依据 ' + d.sources.join(' ') + '”'
        : '须标注 ' + d.sources.join('、')),
    recordBrief(d),
    d.evidenceIds && '逐个列出完整编号，保留前导零和大小写，范围不展开。核对位置为' + evidenceArea(d),
    d.evidenceIds?.required && '必需证据编号 ' + d.evidenceIds.required.join('、'),
    d.evidenceIds?.advisory && '提示证据编号 ' + d.evidenceIds.advisory.join('、'),
    d.commands && '依次使用以下命令文本，不执行\n' + d.commands.join('\n'),
    d.suite &&
      (d.suite === 'counter'
        ? '函数 apply(state,event,point)，状态 {value,seen}，事件 {op,delta}，按 op 去重并原子累加，零增量也登记'
        : '函数 merge(records,event,point)，事件和数组记录 {id,revision,text}，各 ID 仅接受更高版本，新 ID 追加，旧 ID 原位替换'),
    d.suite &&
      '用例为 {initial,steps:[{event,point,expected}]}。before 不提交，after 提交不确认，仅 ok 提交且确认。expected 为完整返回值，包含 ack 和 ' +
        (d.suite === 'counter' ? 'state' : 'records') +
        '。输入不可修改。纯函数结果不证明存储安全或迁移兼容',
    d.coverage && '必须覆盖 ' + d.coverage.map((x) => features[x]).join('、'),
    d.testTotal && '验收人独立实测共 ' + d.testTotal + ' 项，本轮全部通过，不允许失败或跳过',
    d.requirePass
      ? '验收人须独立实测通过并确认入参不变，交付方不得代签'
      : d.testProof && '由验收人另附独立测试记录，无需声称已执行',
    d.minCases &&
      (d.format === 'diagnosis'
        ? '在断言标题下逐行给出最少 ' + d.minCases + ' 条不重复的编号断言'
        : '最少 ' + d.minCases + ' 条测试向量'),
    d.noLinks && '禁止链接',
  ]
    .filter(Boolean)
    .join('。\n');
}

export function sourceIds(text: string) {
  const ids = new Set(text.match(/\b[A-Za-z][\w-]*\b/g));
  // Compact citations such as V1–V4 include the intervening identifiers.
  for (const m of text.matchAll(/\b([a-zA-Z]+)(\d{1,5})\s*[-–—至~]\s*\1(\d{1,5})\b/g)) {
    const start = Number(m[2]),
      end = Number(m[3]);
    if (end - start > 200) continue;
    for (let n = start; n <= end; n++) ids.add(m[1]! + n);
  }
  return ids;
}
function blocks(text: string) {
  const out: { lang: string; content: string }[] = [];
  const rest = text.replace(
    /^([ \t]*)```([a-zA-Z0-9]+)[ \t]*\n([\s\S]*?)^\1```[ \t]*$/gm,
    (_, indent: string, lang: string, body: string) => {
      const lines = body.slice(0, -1).split('\n');
      if (indent && lines.some((line) => line && !line.startsWith(indent))) return '```';
      out.push({
        lang: lang.toLowerCase(),
        content: lines
          .map((line) => (line.startsWith(indent) ? line.slice(indent.length) : line))
          .join('\n'),
      });
      return '';
    },
  );
  return { out, rest: rest.trim() };
}
function checkEvidenceSections(text: string, errors: string[]) {
  const names = ['已验证', '不能证明', '最小补证步骤'];
  const seen: string[] = [],
    parts: string[][] = [];
  let fence = '';
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const marker = /^(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence) && line === marker) fence = '';
      continue;
    }
    if (marker) {
      fence = marker;
      continue;
    }
    const header = evidenceHeader(line);
    if (header) {
      seen.push(header[1]!);
      parts.push([header[2] ?? '']);
    } else if (!/^#{1,6}\s/.test(line)) parts.at(-1)?.push(line);
  }
  if (seen.join() !== names.join())
    errors.push('证据须依次单列已验证、不能证明和最小补证步骤三个标题，各一次');
  else
    parts.forEach((lines, i) => {
      const body = lines
        .join(' ')
        .replace(/\b[A-Za-z]+[-_]?\d+\b/g, '')
        .replace(/(?:来源|依据|编号|证据)\s*[:：]?/g, '');
      if (!/\p{L}/u.test(body)) errors.push(names[i] + '段缺少正文');
    });
  return seen.join() === names.join() ? parts.map((lines) => lines.join('\n')) : [];
}
export function evidenceArea(d: Delivery) {
  return d.format === 'sections'
    ? '依据段'
    : d.format === 'notice'
      ? '依据行'
      : d.format === 'evidence'
        ? '已验证段'
        : '交付全文';
}
export function exactIds(text: string) {
  // Keep old sourceIds() range expansion unchanged. Codes in this rule are literal.
  return new Set(text.match(/(?<![\w-])(?<!\d\.)[A-Za-z0-9_][\w-]*(?![\w-])(?!\.\d)/g) ?? []);
}
function inspectIds(d: Delivery, body: string, unknown: string, errors: string[], warnings: string[]) {
  const ids = d.evidenceIds!;
  const found = exactIds(body),
    unverified = exactIds(unknown);
  const doubtful = new Set<string>();
  for (const part of body.split(/[。！？\n；;]/u)) {
    if (/未核实|未验证|无法核实|待核实|不能证明|缺少|待补|尚未提供/.test(part))
      for (const id of exactIds(part)) doubtful.add(id);
  }
  const entries = (['required', 'advisory'] as const).flatMap((mode) =>
    (ids[mode] ?? []).map((id) => {
      const present = found.has(id),
        uncertain = unverified.has(id) || doubtful.has(id);
      if (!present)
        (mode === 'required' ? errors : warnings).push(
          evidenceArea(d) + '缺少' + (mode === 'required' ? '必需' : '提示') + '编号 ' + id,
        );
      if (uncertain) warnings.push('编号 ' + id + ' 涉及未核实声明，请人工复核原文');
      return { id, mode, present, uncertain };
    }),
  );
  return { area: evidenceArea(d), entries };
}
// Check literal output only. Never evaluate code, search outside the supplied text or rewrite the result.
export function checkDelivery(rule: unknown, raw: string) {
  const d = delivery(rule);
  if (typeof raw !== 'string' || raw.length > 524288) throw Error('检查文本缺失或过大');
  const text = raw.replace(/\r\n?/g, '\n'),
    bytes = new TextEncoder().encode(text).length;
  const errors: string[] = [],
    warnings: string[] = [];
  let engineering: ReturnType<typeof verifyExamples> | undefined;
  if (d.format === 'diagnosis') diagnosis(text, errors, d.minCases);
  let verified: string | undefined, doubts: string | undefined;
  let body = text,
    evidence: string | undefined,
    unverified: string | undefined;
  const visible = text.trim();
  if (!visible) errors.push('交付物为空');
  if (d.format === 'notice') {
    const lines = text.replace(/\n$/, '').split('\n');
    if (lines.length !== 3 || lines.some((l) => !l.trim())) errors.push('公告必须恰好三行，不附加说明');
    body = lines[1]?.trim() ?? '';
    evidence = lines[2] ?? '';
    if (evidence !== '依据 ' + d.sources!.join(' ')) errors.push('第三行与约定的依据编号或次序不符');
  } else if (d.format === 'sections') {
    const headers = [...text.matchAll(/^【(正文|依据|未验证)】$/gm)];
    if (headers.map((m) => m[1]).join(',') !== '正文,依据,未验证' || headers[0]?.index !== 0)
      errors.push('需要依次单列正文、依据和未验证项');
    else {
      const parts = headers.map((m, i) =>
        text.slice(m.index! + m[0].length, headers[i + 1]?.index).trim(),
      );
      if (parts.some((x) => !x)) errors.push('正文、依据和未验证项不能留空');
      body = parts[0]!;
      evidence = parts[1]!;
      unverified = parts[2]!;
    }
  } else if (d.format === 'evidence') {
    const i = text.indexOf('已验证'),
      j = text.indexOf('不能证明'),
      k = text.indexOf('最小补证步骤');
    if (d.strictSections || d.evidenceIds) {
      const parts = checkEvidenceSections(text, d.strictSections ? errors : []);
      verified = parts[0] ?? '';
      doubts = parts[1] ?? '';
    }
    // Extracting codes must not replace the existing non-strict structure check.
    if (!d.strictSections && (i < 0 || j <= i || k <= j || !text.slice(k + 6).trim()))
      errors.push('需要依次列出已验证、不能证明和最小补证步骤');
    if (
      /(?:缺|未见|补交|补齐|没有|只收到|仅收到|仅有).{0,18}(?:第二份|一份|另一份)|第二份.{0,12}(?:缺失|未提供|未见|待补)/u.test(
        text,
      )
    )
      warnings.push('有缺件判断，请人工区分文件数量与证据条数');
  } else if (d.format === 'powershell' || d.format === 'vectors') {
    const { out, rest } = blocks(text);
    if (rest.includes('```') || rest.includes('~~~')) errors.push('存在额外或不完整的代码围栏');
    if (d.format === 'powershell') {
      if (
        out.length !== d.commands!.length ||
        out.some((b, i) => !['powershell', 'ps1'].includes(b.lang) || b.content !== d.commands![i])
      )
        errors.push('逐块检查 PowerShell 命令文本、缩进及次序');
      if (/审阅备注|编写依据|编写说明|不粘贴|未执行(?:上述)?命令|未另行实测|草稿依据/.test(rest))
        warnings.push('正文可能包含给审阅者的附注，请核对');
    } else {
      if (
        out.length !== 2 ||
        !['js', 'javascript'].includes(out[0]!.lang) ||
        !out[0]!.content.trim() ||
        out[1]?.lang !== 'json'
      )
        errors.push('只允许一个 JavaScript 函数块和一个 JSON 向量块');
      if (rest) (d.strictBlocks ? errors : warnings).push('代码块外有说明，请核对交付格式');
      try {
        const cases = JSON.parse(out[1]?.content ?? '');
        if (
          !Array.isArray(cases) ||
          cases.length < (d.minCases ?? 1) ||
          !cases.every((x) => x && typeof x === 'object')
        )
          throw Error();
        if (d.suite)
          engineering = verifyExamples(
            d.suite,
            out[0]?.content ?? '',
            out[1]!.content,
            d.coverage ?? [],
            errors,
            warnings,
          );
      } catch {
        errors.push('缺少有效的 JSON 测试向量数组或数量不足');
      }
    }
  }
  const chars = [
    ...(d.format === 'notice'
      ? body
      : d.visibleChars
        ? text.replace(/^[ \t]*#{1,6}\s+/gm, '').replace(/[*`\s]/gu, '')
        : text),
  ].length;
  if (d.minChars && chars < d.minChars) errors.push('少于 ' + d.minChars + ' 码点');
  if (d.maxChars && chars > d.maxChars) errors.push('超过 ' + d.maxChars + ' 码点');
  if (d.maxBytes && bytes > d.maxBytes) errors.push('超过 ' + d.maxBytes + ' UTF-8 字节');
  const content = d.format === 'notice' ? text.split('\n')[0] + '\n' + body : body;
  for (const term of d.required ?? []) if (!content.includes(term)) errors.push('正文缺少 ' + term);
  for (const term of d.forbidden ?? []) if (text.includes(term)) errors.push('出现禁用内容 ' + term);
  if (d.noLinks && /(?:https?:\/\/|www\.|\]\s*\(|<a\s+href)/i.test(text)) errors.push('含有链接');
  const seen = sourceIds(evidence ?? text);
  for (const id of d.sources ?? []) if (!seen.has(id)) errors.push('未标注依据 ' + id);
  const codes = d.evidenceIds
    ? inspectIds(
        d,
        verified ?? evidence ?? (d.format === 'sections' ? '' : text),
        doubts ?? unverified ?? '',
        errors,
        warnings,
      )
    : undefined;
  return {
    ...(d.evidenceRecords ? { records: inspectRecords(d, text, errors, warnings) } : {}),
    ...(codes ? { codes } : {}),
    ok: !errors.length,
    format: d.format,
    target: d.target ?? null,
    chars,
    bytes,
    errors,
    warnings,
    ...(engineering ? { engineering } : {}),
    ...(d.testProof ? { testProof: true } : {}),
    ...(evidence !== undefined ? { parts: { body, evidence, unverified: unverified ?? null } } : {}),
  };
}
