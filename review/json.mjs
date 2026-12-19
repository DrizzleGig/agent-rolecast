export function fail(code, message, details) {
  throw Object.assign(new Error(message), { code, details });
}
export function ensure(ok, code, message, details) {
  if (!ok) fail(code, message, details);
}
export function canonical(value) {
  // Input is plain JSON, validated before it becomes an execution contract.
  return JSON.stringify(value, (_key, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
}
// JSON.parse silently accepts duplicate keys. Reject them, including differently escaped spellings.
export function readJSON(text) {
  ensure(typeof text === 'string' && text.length <= 1500000, 'INPUT', '输入过大');
  const raw = text.replace(/^\uFEFF/, '');
  let obj;
  try {
    obj = JSON.parse(raw);
  } catch {
    fail('INPUT', 'JSON 格式无效');
  }
  const stack = [];
  for (const m of raw.matchAll(/"(?:\\.|[^"\\])*"\s*:?|[{}\[\]]/g)) {
    const part = m[0];
    if (part === '{' || part === '[') stack.push(new Set());
    if (stack.length > 64) fail('INPUT', '嵌套层数过多');
    if (part === '}' || part === ']') stack.pop();
    if (part.endsWith(':')) {
      const key = JSON.parse(part.slice(0, -1));
      const set = stack.at(-1);
      ensure(
        set && !set.has(key) && !['__proto__', 'constructor', 'prototype'].includes(key),
        'INPUT',
        '含有重复或危险字段',
      );
      set.add(key);
    }
  }
  return obj;
}
