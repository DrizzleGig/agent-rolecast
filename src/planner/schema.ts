// Input is data only. Reject unknown fields and keep names out of object prototypes.
export type Data = Record<string, unknown>;
export function record(v: unknown, label: string): Data {
  if (
    !v ||
    typeof v !== 'object' ||
    Array.isArray(v) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(v))
  )
    throw Error(label + ' 应为对象');
  for (const k of Object.keys(v))
    if (['__proto__', 'constructor', 'prototype'].includes(k)) throw Error(label + ' 包含无效字段 ' + k);
  return v as Data;
}
export function shape(v: unknown, keys: readonly string[], label: string): Data {
  const r = record(v, label);
  const extra = Object.keys(r).filter((k) => !keys.includes(k));
  if (extra.length) throw Error(label + ' 有未识别字段 ' + extra.join('、'));
  return r;
}
export function str(v: unknown, label: string, max = 512) {
  if (typeof v === 'string') v = v.replaceAll('\r\n', '\n');
  if (
    typeof v !== 'string' ||
    !v.trim() ||
    v.length > max ||
    /[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(v)
  )
    throw Error(label + ' 必须是非空文本，最多 ' + max + ' 字符');
  return v.trim();
}
export function optional(v: unknown, label: string, max = 512) {
  return v === undefined ? undefined : str(v, label, max);
}
export function choose<T extends string>(v: unknown, values: readonly T[], label: string): T {
  if (typeof v !== 'string' || !values.includes(v as T))
    throw Error(label + ' 请使用 ' + values.join(' / '));
  return v as T;
}
export function flag(v: unknown, label: string) {
  if (v !== undefined && typeof v !== 'boolean') throw Error(label + ' 应为布尔值');
  return v === true;
}
export function integer(v: unknown, label: string, min = 1, max = 10000000) {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max)
    throw Error(label + ' 应为 ' + min + ' 到 ' + max + ' 的整数');
  return v;
}
export function array<T>(v: unknown, label: string, fn: (value: unknown, index: number) => T): T[] {
  if (!Array.isArray(v) || v.length > 200) throw Error(label + ' 应为不超过 200 项的数组');
  return v.map(fn);
}
export function strings(v: unknown, label: string) {
  return [...new Set(array(v, label, (x) => str(x, label)))];
}
export function slug(v: unknown, label: string) {
  const s = str(v, label, 64);
  if (
    !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(s) ||
    /^(?:con|aux|prn|nul|com\d|lpt\d|constructor|prototype)$/i.test(s)
  )
    throw Error(label + ' 请用字母、数字、短横线或下划线');
  return s;
}
export function pathKey(v: unknown) {
  const p = str(v, '项目相对路径')
    .normalize('NFC')
    .replaceAll('\\', '/')
    .replace(/^(\.\/)+/, '');
  if (
    !p ||
    p
      .split('/')
      .some(
        (x) =>
          !x ||
          /[. ]$/.test(x) ||
          /[:*?"<>|\n]/.test(x) ||
          /^(?:con|aux|prn|nul|com\d|lpt\d)(?:\.|$)/i.test(x),
      )
  )
    throw Error('路径须为明确的项目相对路径 ' + p);
  return p;
}
export function containsPath(root: string, item: string) {
  const a = root.toLowerCase(),
    b = item.toLowerCase();
  return a === b || b.startsWith(a + '/');
}
export function freeze<T>(obj: T): T {
  if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
    for (const value of Object.values(obj)) freeze(value);
    Object.freeze(obj);
  }
  return obj;
}
export function parseJSON(raw: string): unknown {
  if (raw.length > 1000000) throw Error('输入文件超过 100 万字符');
  try {
    return JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch {
    throw Error('JSON 格式无效，请检查引号、逗号和括号');
  }
}
