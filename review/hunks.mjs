import { changes } from '../panel/output-text.mjs';
import { ensure } from './contract.mjs';

// Keep line terminators (including a final blank line) in the comparison. A run of
// adjacent removals/additions is one decision, so replacements cannot split in two.
export function hunks(before, after) {
  if (before === null) return [{ start: 0, remove: [], add: after.split('\n') }];
  let offset = 0,
    current = null;
  const out = [];
  for (const [type, text] of changes(before, after)) {
    if (type === 'same') {
      offset++;
      current = null;
      continue;
    }
    if (!current) {
      current = { start: offset, remove: [], add: [] };
      out.push(current);
    }
    if (type === 'removed') {
      current.remove.push(text);
      offset++;
    } else current.add.push(text);
  }
  if (out.length > 200) return [{ start: 0, remove: before.split('\n'), add: after.split('\n') }];
  return out;
}
export function compose(before, parts, choices) {
  ensure(
    Array.isArray(choices) &&
      new Set(choices).size === choices.length &&
      choices.every((i) => Number.isInteger(i) && i >= 0 && i < parts.length),
    'INPUT',
    '差异块选择无效。',
  );
  if (!choices.length) return before;
  const selected = new Set(choices),
    lines = before === null ? [] : before.split('\n');
  const result = [];
  let n = 0;
  for (const [i, p] of parts.entries()) {
    if (!selected.has(i)) continue;
    result.push(lines.slice(n, p.start), p.add);
    n = p.start + p.remove.length;
  }
  result.push(lines.slice(n));
  return result.flat().join('\n');
}
