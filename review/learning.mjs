import { choose, shape, str } from '../dist/planner/schema.js';
import { workCategory } from '../dist/planner/index.js';
import { digest, ensure } from './contract.mjs';
import { teamHistory } from './teams.mjs';
import { observations } from './usage.mjs';
import { autoStatus } from './autopilot.mjs';

const keyOf = (ref, stamp) => ref + '~' + stamp;
function latestRatings(e, id) {
  const votes = new Map();
  for (const row of e.all(
    "SELECT seq,detail FROM journal WHERE action='delivery-rating'" +
      (id ? ' AND plan=?' : '') +
      ' ORDER BY seq',
    ...(id ? [id] : []),
  )) {
    const d = JSON.parse(row.detail);
    votes.set(d.run, { ...d, seq: row.seq });
  }
  return votes;
}
// Explicit, reversible feedback. No change to the result, acceptance, snapshot or permits.
export function rateDelivery(e, id, rev, spec) {
  const { run, hash, value, previous } = shape(spec, ['run', 'hash', 'value', 'previous'], '交付评价');
  str(run, '运行编号', 80);
  str(hash, '结果摘要', 64);
  choose(value, ['use', 'edit', 'miss', 'clear'], '评价');
  return e.tx(() => {
    const { doc } = e.editable(id, rev);
    ensure(!autoStatus(e, id), 'AUTO', '请先停止自动推进或等待调度结束');
    const r = e.run(run);
    ensure(
      r.plan === id &&
        r.state === 'accepted' &&
        r.accepted === hash &&
        r.resultHash === hash &&
        r.possiblySent &&
        e.status(doc, e.item(doc, r.task)).run?.id === run &&
        e.one("SELECT 1 FROM journal WHERE plan=? AND action='team-origin'", id),
      'STALE',
      '仅能评价当前团队已验收的交付',
    );
    const old = latestRatings(e, id).get(run);
    ensure((old?.seq ?? 0) === previous, 'STALE', '另一窗口已更改评价，请刷新后重试');
    ensure((old?.value ?? 'clear') !== value, 'INPUT', '评价没有变化');
    e.audit(id, 'delivery-rating', { run, hash, value, task: r.task, rev });
    return { run, value };
  });
}
function counters() {
  return {
    starts: 0,
    accepted: 0,
    auto: 0,
    returned: 0,
    failed: 0,
    pending: 0,
    measured: 0,
    tokens: 0,
    timed: 0,
    seconds: 0,
    use: 0,
    edit: 0,
    miss: 0,
    reasons: {},
  };
}
function count(c, r, run, rating) {
  c.starts++;
  if (r.accepted) c.accepted++;
  else if (run.returnedAt != null) {
    c.returned++;
    const k = run.feedback?.reason ?? 'other';
    c.reasons[k] = (c.reasons[k] ?? 0) + 1;
  } else if (r.failed) c.failed++;
  else c.pending++;
  if (run.autoAccepted) c.auto++;
  if (r.coverage && !r.unknown) {
    c.measured++;
    c.tokens += r.tokens;
  }
  if (r.waitSeconds != null) {
    c.timed++;
    c.seconds += r.waitSeconds;
  }
  if (rating) c[rating]++;
}
function describe(t, host) {
  const steps = t.steps.map((s, i) => {
    const f = t.flow[i],
      route = f.routes?.[host];
    return {
      name: s.name,
      member: f.name ?? '身份不可用',
      actor: s.actor,
      parallel: !!s.parallel,
      carry: !!s.carry,
      model: route?.model ?? null,
      effort: route?.effort ?? null,
      bound: f.bound?.[host] ?? null,
      rules: digest([s.instruction, s.acceptance ?? '', f.acceptance ?? '']),
    };
  });
  return {
    ref: t.id,
    name: t.name,
    stamp: t.stamp,
    version: t.revision ?? null,
    current: t.current,
    archived: t.archived,
    steps,
  };
}
function group(t) {
  return {
    ...t,
    key: keyOf(t.ref, t.stamp),
    family: t.ref.split('@')[0],
    plans: 0,
    finished: 0,
    amended: 0,
    metrics: counters(),
    members: new Map(),
    categories: {},
    profiles: new Map(),
  };
}
const reasonLabels = {
  implementation: '实现',
  reasoning: '推理',
  format: '格式',
  coverage: '覆盖范围',
  materials: '材料',
  tool: '工具',
  other: '其他',
};
function advice(g) {
  const list = [];
  for (const m of g.members) {
    const n = m.use + m.edit + m.miss;
    const reason = Object.entries(m.reasons).sort((a, b) => b[1] - a[1])[0];
    if (m.returned) {
      const text =
        {
          materials: '核对上一步是否交接所需材料，保留最小读取范围。',
          format: '在这一步补充可检查的输出格式和示例。',
          tool: '进入身份工作室核对必需插件与 Skill 的可用性。',
          coverage: '将遗漏项写进验收清单，并安排独立复核。',
        }[reason[0]] ?? '明确验收标准，必要时在交付前增加复核。';
      list.push({
        title: m.task + ' ' + m.name + ' · 复查驳回原因',
        why:
          m.returned +
          ' 次驳回，其中' +
          (reasonLabels[reason[0]] ?? '其他') +
          '问题 ' +
          reason[1] +
          ' 次。',
        text,
      });
    }
    if (m.miss || m.edit)
      list.push({
        title: m.task + ' ' + m.name + ' · 缩小修改范围',
        why: n + ' 次明确评价中，需修改 ' + m.edit + ' 次，不适用 ' + m.miss + ' 次。',
        text: '拆清本步职责和交付边界。在副本中补充正反例，再用同类任务验证。',
      });
    if (m.failed)
      list.push({
        title: m.task + ' ' + m.name + ' · 排查执行问题',
        why: '有 ' + m.failed + ' 次执行未成功，未计为内容差评。',
        text: '先核对原运行的模型回执、工具与宿主状态，再决定是否重新批准。',
      });
  }
  const heavy = [...g.members].sort((a, b) => b.tokens - a.tokens)[0];
  if (
    heavy &&
    g.members.length > 1 &&
    heavy.measured >= 3 &&
    g.metrics.measured === g.metrics.starts &&
    heavy.tokens > g.metrics.tokens * 0.6
  )
    list.push({
      title: heavy.task + ' ' + heavy.name + ' · 精简交接',
      why: '占该版本已知 Token 的 ' + Math.round((heavy.tokens / g.metrics.tokens) * 100) + '%。',
      text: '检查是否重复传递正文。仅需等待的分支可在副本中取消接收，先核对信息是否仍然完整。',
    });
  if (g.finished && !list.length)
    list.push({
      title: '保留当前分工',
      why: '已完成 ' + g.finished + ' 个方案。',
      text: '继续评价同类成稿，积累可比较的样本。没有足够依据调整模型或成员。',
    });
  return list;
}
export function learning(e, host) {
  choose(host, ['codex', 'dsh'], '宿主');
  ensure(!e.runtime || e.runtime.host === host, 'SCOPE', '仅可查看当前宿主');
  const teams = teamHistory(e.roles, e.capabilities);
  const groups = new Map();
  for (const t of teams) {
    const g = group(describe(t, host));
    const available = t.flow.every(
      (f) =>
        !f.unavailable &&
        (!f.bound || f.bound[host] || !Object.values(f.bound).some(Boolean)) &&
        (!e.runtime ||
          e.profile.models.some(
            (m) => m.model === f.routes?.[host]?.model && m.efforts.includes(f.routes?.[host]?.effort),
          )),
    );
    g.available = g.current && available;
    groups.set(g.key, g);
  }
  return e.tx(() => {
    const links = {},
      votes = latestRatings(e),
      ratings = {},
      planInfo = new Map(),
      signals = [];
    let skipped = 0;
    const tags = new Map(
      e
        .all("SELECT plan,detail FROM journal WHERE action='team-origin'")
        .map((r) => [r.plan, JSON.parse(r.detail)]),
    );
    for (const { id, rev } of e.all('SELECT id,rev FROM plans ORDER BY rowid')) {
      const doc = e.doc(id, rev);
      if (
        doc.host.host !== host ||
        !!e.runtime !== doc.rows.some((x) => x.contract.mode !== 'mock-only') ||
        (e.runtime && doc.host.binding !== e.profile.binding)
      )
        continue;
      const tag = tags.get(id);
      if (!tag) {
        skipped++;
        continue;
      }
      const key = keyOf(tag.ref, tag.stamp);
      if (!groups.has(key))
        groups.set(
          key,
          group({
            ...tag,
            current: false,
            version: Number(tag.ref.split('@')[1]) || null,
            steps: [],
            available: false,
          }),
        );
      const g = groups.get(key);
      g.plans++;
      const category = workCategory(doc.goal);
      g.categories[category] = (g.categories[category] ?? 0) + 1;
      const finished = doc.rows.every((row) => e.status(doc, row).state === 'accepted');
      if (finished) g.finished++;
      if (rev > 1) g.amended++;
      const ends = doc.rows.filter((r) => !doc.rows.some((x) => x.contract.deps.includes(r.id)));
      links[id] = key;
      planInfo.set(id, { g, doc, finished, category, final: ends.length === 1 ? ends[0].id : null });
    }
    for (const item of observations(e)) {
      const p = planInfo.get(item.plan);
      if (!p || !item.started) continue;
      const { g, doc, category } = p;
      const r = e.run(item.id),
        row = e.item(e.doc(r.plan, r.revision), r.task),
        c = row.contract;
      const vote = votes.get(r.id);
      const value =
        item.accepted &&
        vote &&
        vote.hash === r.resultHash &&
        ['use', 'edit', 'miss'].includes(vote.value)
          ? vote.value
          : null;
      if (vote) ratings[r.id] = { value, seq: vote.seq };
      const member = {
        task: r.task,
        name: c.persona.card.name,
        model: c.route?.model ?? '—',
        effort: c.route?.effort ?? '—',
        bound: c.extensions?.items.filter((x) => !x.skipped).length ?? 0,
      };
      const identity = digest([
        r.task,
        c.persona.card,
        c.route,
        c.extensions?.items.map((x) => x.hash) ?? [],
      ]);
      if (!g.members.has(identity)) g.members.set(identity, { ...member, ...counters() });
      count(g.metrics, item, r, value);
      count(g.members.get(identity), item, r, value);
      if (
        !value ||
        !p.finished ||
        p.final !== r.task ||
        doc.revision !== 1 ||
        category === '其他' ||
        !g.available ||
        item.drift
      )
        continue;
      if (!g.profiles.has(category)) g.profiles.set(category, new Map());
      const bucket = g.profiles.get(category),
        goal = digest(doc.goal.trim().toLowerCase().replace(/\s+/g, ' '));
      if ((bucket.get(goal)?.seq ?? 0) < vote.seq) bucket.set(goal, { value, seq: vote.seq });
    }
    const result = [];
    for (const g of groups.values()) {
      const samples = [];
      for (const [category, bucket] of g.profiles) {
        const sample = {
          ref: g.ref,
          stamp: g.stamp,
          category,
          total: bucket.size,
          good: [...bucket.values()].filter((x) => x.value === 'use').length,
        };
        samples.push(sample);
        signals.push(sample);
      }
      const { profiles, members, ...base } = g;
      const list = [...members.values()].sort((a, b) => a.task.localeCompare(b.task));
      result.push({ ...base, members: list, samples, advice: advice({ ...g, members: list }) });
    }
    result.sort(
      (a, b) =>
        Number(b.current) - Number(a.current) || b.plans - a.plans || (b.version ?? 0) - (a.version ?? 0),
    );
    return { host, live: !!e.runtime, groups: result, skipped, links, ratings, signals };
  }, false);
}
