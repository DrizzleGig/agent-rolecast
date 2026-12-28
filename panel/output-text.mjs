import { sensitive } from './governance.mjs';
export function risks(text) {
  const flags = new Set();
  for (let i = 0; i < text.length; i += 448)
    for (const flag of sensitive(text.slice(i, i + 512))) flags.add(flag);
  return [...flags];
}
// Exact line alignment for ordinary drafts. Bound memory on large files by comparing their changed block.
export function changes(before, after) {
  const a = before.split('\n'),
    b = after.split('\n'),
    out = [];
  let x = 0,
    y = 0,
    end = a.length,
    last = b.length;
  while (x < end && y < last && a[x] === b[y]) {
    out.push(['same', a[x++]]);
    y++;
  }
  while (end > x && last > y && a[end - 1] === b[last - 1]) {
    end--;
    last--;
  }
  if (end - x <= 4000 && (end - x) * (last - y) <= 250000 && x < end && y < last) {
    const dp = new Map();
    const n = y;
    for (let i = end - 1; i >= x; i--) {
      const line = new Uint32Array(last - n + 1),
        next = dp.get(i + 1);
      for (let j = last - 1; j >= n; j--)
        line[j - n] =
          a[i] === b[j] ? 1 + (next?.[j - n + 1] ?? 0) : Math.max(next?.[j - n] ?? 0, line[j - n + 1]);
      dp.set(i, line);
    }
    while (x < end && y < last) {
      if (a[x] === b[y]) {
        out.push(['same', a[x++]]);
        y++;
      } else if ((dp.get(x + 1)?.[y - n] ?? 0) >= dp.get(x)[y - n + 1]) out.push(['removed', a[x++]]);
      else out.push(['added', b[y++]]);
    }
  }
  while (x < end) out.push(['removed', a[x++]]);
  while (y < last) out.push(['added', b[y++]]);
  while (x < a.length) out.push(['same', a[x++]]);
  return out;
}
export function combine(items) {
  return items
    .map((i) => `${i.task} · ${i.actor} · V${i.version}${i.file ? ' · ' + i.file : ''}\n${i.text}`)
    .join('\n\n────────────────────\n\n');
}
export function downloadSpec(items, format) {
  const one = items.length === 1 ? items[0] : null;
  const base = one?.file
    ?.split(/[\\/]/)
    .at(-1)
    ?.replace(/[^a-zA-Z0-9._\p{Script=Han}-]/gu, '_')
    .slice(0, 64);
  const name = one
    ? 'Rolecast-' +
      one.task.replace(/[^A-Za-z0-9_-]/g, '_') +
      '-v' +
      one.version +
      (base ? '-' + base : '')
    : 'Rolecast-成果汇总';
  if (format === 'json')
    return {
      filename: name + '.json',
      content: JSON.stringify({ format: 'rolecast-output-1', items }, null, 2),
    };
  if (format === 'md') {
    const content = items
      .map((i) => {
        const longest = (i.text.match(/`+/g) ?? []).reduce((n, x) => Math.max(n, x.length), 2);
        const fence = '`'.repeat(longest + 1);
        const label = (i.task + ' · ' + i.actor + ' · V' + i.version).replace(/[^\p{L}\p{N} ·_-]/gu, '_');
        return '## ' + label + '\n\n' + fence + '\n' + i.text + '\n' + fence;
      })
      .join('\n\n');
    return { filename: name + '.md', content };
  }
  return { filename: name + '.txt', content: one ? one.text : combine(items) };
}
