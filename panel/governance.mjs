// Deterministic local rules, shared with the server. No network or transcript access.
const day = 86400000;
const patterns = [
  [
    '访问凭证',
    /(?:\b(?:sk|gh[pousr]|npm|AKIA)[-_][\w-]{8,}|AKIA[A-Z0-9]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:api[-_ ]?key|access[-_ ]?token|secret|password|密码|密钥|验证码|口令)\s*(?:为|是|[:：=])\s*\S+|\bbearer\s+[\w.+\/-]{6,})/iu,
  ],
  ['邮箱', /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/u],
  ['手机号', /(?:^|[^\d])(?:\+?86[\s-]?)?1[3-9]\d[\s-]?\d{4}[\s-]?\d{4}(?!\d)/u],
  ['证件或长号码', /(?:^|[^\d])(?:\d[ -]?){15,18}[\dxX](?!\d)/u],
];
export function sensitive(text) {
  return patterns
    .filter(([, re]) =>
      re.test(
        String(text ?? '')
          .normalize('NFKC')
          .replace(/[\u200B-\u200D\uFEFF]/gu, ''),
      ),
    )
    .map(([key]) => key);
}
export function localDate(ms = Date.now()) {
  const d = new Date(ms);
  return new Date(ms - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
export function validDate(s) {
  if (s === '') return true;
  if (typeof s !== 'string' || !/^[1-9]\d{3}-\d\d-\d\d$/.test(s)) return false;
  const n = Date.parse(s + 'T00:00:00Z');
  return Number.isFinite(n) && new Date(n).toISOString().slice(0, 10) === s;
}
const normal = (s) =>
  String(s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}]+/gu, '');
const grams = (text) => {
  const words =
    String(text)
      .normalize('NFKC')
      .toLowerCase()
      .match(/[\p{Script=Han}]+|[a-z0-9]{2,}/gu) ?? [];
  const out = new Set();
  for (const w of words) {
    if (/^[a-z0-9]/u.test(w)) {
      out.add(w);
      continue;
    }
    for (let i = 1; i < w.length; i++) out.add(w.slice(i - 1, i + 1));
  }
  for (const word of [
    '需要',
    '用于',
    '工作',
    '使用',
    '准备',
    '建议',
    '交付',
    '任务',
    '一个',
    '完成',
    '内容',
    '请按',
    '进行',
    '默认',
    '本步',
    '要求',
  ])
    out.delete(word);
  return out;
};
const overlap = (a, b) => [...a].filter((k) => b.has(k));
function conflict(a, b) {
  if (a.kind !== b.kind) return '';
  const title = normal(a.title),
    other = normal(b.title);
  if (a.kind === 'role')
    return title && title === other && a.actor !== b.actor ? '同名收藏指定不同身份' : '';
  if (normal(a.body) === normal(b.body)) return '';
  if (title && title === other) return '同名条目的内容不同';
  if (!['preference', 'decision'].includes(a.kind)) return '';
  if (!overlap(grams(a.title + ' ' + a.body), grams(b.title + ' ' + b.body)).length) return '';
  const exact = (x) =>
    x.body
      .match(
        /(?:仅用|只用|仅交付|只交付|仅输出|只输出|必须使用|格式为)\s*(markdown|json|纯文本|html|表格|pdf)/i,
      )?.[1]
      ?.toLowerCase();
  if (exact(a) && exact(b) && exact(a) !== exact(b)) return '交付格式可能互斥';
  const upper = (s) =>
    Number(
      s.match(/(?:最多|不超过|上限为?)\s*(\d+)\s*字/)?.[1] ?? s.match(/(\d+)\s*字以内/)?.[1] ?? Infinity,
    );
  const lower = (s) => Number(s.match(/(?:至少|不少于|最少)\s*(\d+)\s*字/)?.[1] ?? 0);
  if (lower(a.body) > upper(b.body) || lower(b.body) > upper(a.body)) return '字数上下限不相容';
  return '';
}
export function analyze(items, now = Date.now()) {
  const today = Date.parse(localDate(now));
  const facts = items.map((n) => {
    const risks = sensitive(n.title + '\n' + n.body);
    const days = n.expires ? (Date.parse(n.expires) - today) / day : Infinity;
    const expired = days < 0,
      soon = days >= 0 && days <= 7;
    const old = !n.expires && now - n.updated >= 90 * day;
    return { n, risks, expired, soon, old, peers: [], blocked: !!(n.paused || expired) };
  });
  for (const [i, a] of facts.entries()) {
    if (a.blocked || a.risks.length) continue;
    for (const b of facts.slice(i + 1)) {
      if (b.blocked || b.risks.length) continue;
      const reason = conflict(a.n, b.n);
      if (reason) {
        a.peers.push({ id: b.n.id, version: b.n.version, reason });
        b.peers.push({ id: a.n.id, version: a.n.version, reason });
      }
    }
  }
  for (const f of facts) {
    f.flags = [
      f.n.paused && '已停用',
      f.expired && '已过期',
      f.soon && '即将到期',
      f.old && '建议复核',
      f.peers.length && '可能冲突',
      ...f.risks,
    ].filter(Boolean);
  }
  return facts;
}
export function ranked(facts, spec, index) {
  if (!spec) return [];
  const s = spec.steps[index];
  if (!s) return [];
  const words = grams(spec.goal + ' ' + s.name + ' ' + s.instruction);
  return facts
    .flatMap((f) => {
      const n = f.n;
      if (f.blocked || f.risks.length || f.peers.length || f.old) return [];
      if (n.kind === 'role')
        return n.actor === s.actor ? [{ id: n.id, score: 7, why: '与本步负责人一致' }] : [];
      const title = overlap(grams(n.title), words);
      const body = overlap(grams(n.body), words);
      const hits = [...new Set([...title, ...body])];
      if (!hits.length) return [];
      return [
        {
          id: n.id,
          score: Math.min(5, title.length) * 3 + Math.min(body.length, 6),
          why: '匹配「' + hits.slice(0, 2).join('、') + '」',
        },
      ];
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);
}
// Only invoked after the user opens suggestions on a completed plan.
// Never use raw prompts, tool data, hidden instructions or full transcripts.
export function extractAccepted(plan, items, members) {
  if (!plan?.rows?.length || plan.rows.some((r) => r.state !== 'accepted')) return [];
  const suggestions = [];
  const add = (kind, title, value, source) => {
    if (!value || sensitive(title + '\n' + value).length || value.length > 180) return;
    const duplicate = (n) =>
      n.kind === kind && (kind === 'role' ? n.actor === value : normal(n.body) === normal(value));
    if ([...items, ...suggestions].some(duplicate)) return;
    suggestions.push({
      kind,
      title: title.slice(0, 36),
      ...(kind === 'role' ? { actor: value } : { body: value }),
      source,
    });
  };
  for (const r of plan.rows) {
    const name = r.contract?.persona?.card?.name;
    const matching = members.filter((m) => m.name === name);
    if (matching.length === 1 && !sensitive(name).length)
      add('role', '常用 · ' + name, matching[0].id, r.id + ' 已验收身份');
    const text = r.run?.result?.text?.trim();
    if (!text || sensitive(text).length) continue;
    const task = sensitive(plan.goal).length
      ? '本次任务'
      : String(plan.goal ?? '')
          .replace(/\s+/g, ' ')
          .slice(0, 22);
    const decision = text.split(/\n/).find((line) => /^(?:决定|决策|定稿|约定|结论)[：:]/.test(line));
    if (decision || text.length <= 120)
      add('decision', r.id + ' · ' + (task || '已验收结论'), decision ?? text, r.id + ' 已验收正文');
  }
  if (!sensitive(plan.goal).length) {
    const preference = plan.goal
      ?.split(/[，。；\n]/)
      .find((line) => /字以内|不超过\s*\d+|只输出|只交付|格式为|不得超过|必须使用/.test(line));
    if (preference) add('preference', '交付要求', preference.trim(), '本次任务目标');
  }
  return suggestions.slice(0, 6);
}
