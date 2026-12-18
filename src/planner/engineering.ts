import { array, choose, integer, record, shape, type Data } from './schema.js';

export const features = {
  before: '提交前中断',
  after: '提交后丢回执',
  replay: '已提交事件重放',
  zero: '零增量',
  negative: '负增量',
  older: '乱序旧版本',
  gap: '版本跳号',
  crossId: '跨 ID 独立更新',
  position: '原位更新',
} as const;
type Feature = keyof typeof features;
export const suites = {
  counter: ['before', 'after', 'replay', 'zero', 'negative'],
  revision: ['before', 'after', 'replay', 'older', 'gap', 'crossId', 'position'],
} as const;
export type Suite = keyof typeof suites;
export function coverageFor(v: unknown, suite: Suite) {
  const checks = array(v, '必测场景', (x) => choose(x, suites[suite], '场景'));
  if (!checks.length || new Set(checks).size !== checks.length) throw Error('请指定不重复的必测场景');
  return checks;
}

export function diagnosis(text: string, errors: string[], count = 0) {
  const parts: [string, RegExp][] = [
    ['故障机制', /根因|原因|导致|造成|误判|root cause/i],
    ['复现或反例', /反例|复现|初态|初始|重现|reproduc|counterexample/i],
    ['修复方案', /修复|方案|修正|修补|改为|替换|fix\b/i],
    ['可检查的断言', /断言|应当|预期|期望|assert|expect/i],
  ];
  for (const [name, re] of parts) if (!re.test(text)) errors.push('缺少' + name);
  if (count) {
    const marker = text.search(/断言|assertions?/i);
    const lines = marker < 0 ? [] : text.slice(marker).split('\n');
    const items = lines.flatMap((s) => {
      const m = s.match(/^\s*(?:\d{1,3}[.、）)]|[①-⑳]|[-*])\s*(\S.*)$/);
      return m ? [m[1]!.trim()] : [];
    });
    if (new Set(items).size < count)
      errors.push('请在断言标题后逐行列出至少 ' + count + ' 条不重复的编号断言');
  }
}
function requireValue(ok: unknown, msg: string): asserts ok {
  if (!ok) throw Error(msg);
}
function number(x: unknown, min = Number.MIN_SAFE_INTEGER) {
  return integer(x, '整数', min, Number.MAX_SAFE_INTEGER);
}
function key(x: unknown) {
  requireValue(typeof x === 'string' && x.length > 0 && x.length <= 512, '标识无效');
  return x;
}
function counter(v: unknown) {
  const s = shape(v, ['value', 'seen'], '计数快照'),
    seen = array(s.seen, '操作集合', key).sort();
  requireValue(new Set(seen).size === seen.length, 'seen 重复');
  return { value: number(s.value), seen };
}
function entry(v: unknown) {
  const e = shape(v, ['id', 'revision', 'text'], '版本记录');
  requireValue(typeof e.text === 'string', '记录正文无效');
  return { id: key(e.id), revision: number(e.revision, 1), text: e.text };
}
function table(v: unknown) {
  const rows = array(v, '记录数组', entry);
  requireValue(new Set(rows.map((r) => r.id)).size === rows.length, '记录 ID 重复');
  return rows;
}
function equal(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}
function single(r: Data, a: string, b: string) {
  requireValue(!(a in r && b in r), '同时指定 ' + a + ' 和 ' + b);
  return a in r ? r[a] : r[b];
}
// Decode values as data. Expected states are derived here, never copied from the candidate.
export function verifyExamples(
  suite: Suite,
  code: string,
  raw: string,
  required: Feature[],
  errors: string[],
  warnings: string[],
) {
  const seen = new Set<Feature>();
  let steps = 0,
    cases = 0;
  const name = suite === 'counter' ? 'apply' : 'merge';
  if (!new RegExp('^\\s*function\\s+' + name + '\\s*\\(', 'm').test(code))
    errors.push('缺少函数声明 ' + name);
  try {
    requireValue(raw.length <= 65536, '向量超过 64 Ki 字符');
    // Reject ambiguous keys even if a JSON parser would keep the last one.
    const stack: Set<string>[] = [];
    for (const m of raw.matchAll(/"(?:\\.|[^"\\])*"\s*:?|[{}\[\]]/g)) {
      const x = m[0];
      if (x === '{' || x === '[') stack.push(new Set());
      if (x === '}' || x === ']') stack.pop();
      requireValue(stack.length <= 16, '向量嵌套过深');
      if (x.endsWith(':')) {
        const k = JSON.parse(x.slice(0, -1)),
          obj = stack.at(-1);
        requireValue(obj && !obj.has(k), '重复的 JSON 字段');
        obj.add(k);
      }
    }
    const examples = array(JSON.parse(raw), '向量', (x) => record(x, '用例'));
    for (const test of examples) {
      cases++;
      const source = test.input === undefined ? test : record(test.input, 'input');
      const initial = single(source, 'initial', suite === 'counter' ? 'state' : 'records');
      let state = suite === 'counter' ? counter(initial) : undefined;
      let records = suite === 'revision' ? table(initial) : undefined;
      const sequence =
        test.steps === undefined
          ? [
              {
                ...source,
                expected: single(test, 'expected', 'expect'),
                sameReference: test.sameReference,
              },
            ]
          : array(test.steps, '步骤', (x) => record(x, '步骤'));
      requireValue(sequence.length > 0, '缺少步骤');
      for (const item of sequence) {
        const point = choose(item.point, ['before', 'after', 'ok'], '中断点');
        const expect = shape(
          test.steps === undefined ? item.expected : single(item, 'expected', 'expect'),
          [suite === 'counter' ? 'state' : 'records', 'ack'],
          '预期返回值',
        );
        const repeat = item.repeat === undefined ? 1 : integer(item.repeat, '重复次数', 1, 100);
        requireValue(expect.ack === (point === 'ok'), '回执预期与中断点不符');
        for (let n = 0; n < repeat; n++) {
          requireValue(++steps <= 500, '合计最多 500 步');
          let fresh = false;
          if (state) {
            const event = shape(item.event, ['op', 'delta'], '操作'),
              op = key(event.op),
              delta = number(event.delta);
            fresh = !state.seen.includes(op);
            if (point !== 'before' && fresh) {
              if (delta === 0) seen.add('zero');
              if (delta < 0) seen.add('negative');
              state = { value: number(state.value + delta), seen: [...state.seen, op].sort() };
            } else if (!fresh && point === 'ok') seen.add('replay');
            requireValue(equal(state, counter(expect.state)), '计数或去重集合预期错误');
          } else if (records) {
            const ev = entry(item.event),
              idx = records.findIndex((x) => x.id === ev.id),
              old = records[idx];
            fresh = !old || ev.revision > old.revision;
            if (old?.revision === ev.revision) requireValue(ev.text === old.text, '同一版本正文冲突');
            if (item.sameReference !== undefined)
              requireValue(item.sameReference === (!fresh || point === 'before'), '引用复用预期错误');
            if (point !== 'before') {
              if (old && ev.revision < old.revision) seen.add('older');
              if (old?.revision === ev.revision && point === 'ok') seen.add('replay');
              if (fresh) {
                if (old && ev.revision > old.revision + 1) seen.add('gap');
                if (records.some((x) => x.id !== ev.id && x.revision >= ev.revision)) seen.add('crossId');
                if (old && idx < records.length - 1) seen.add('position');
                records[old ? idx : records.length] = ev;
              }
            }
            requireValue(equal(records, table(expect.records)), '记录内容、顺序或版本预期错误');
          }
          if (fresh && point !== 'ok') seen.add(point);
        }
      }
    }
  } catch (err) {
    errors.push('向量 ' + (cases || 1) + ' · ' + (err instanceof Error ? err.message : '无效数据'));
  }
  const missing = suites[suite].filter((x) => !seen.has(x));
  for (const k of missing)
    (required.includes(k) ? errors : warnings).push('缺少有效用例 · ' + features[k]);
  return { suite, cases, steps, covered: [...seen], missing, codeExecuted: false, inputUnchanged: null };
}
