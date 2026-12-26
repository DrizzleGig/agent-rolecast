export function matchCustom(title: string, roles: { id: string; name: string; keywords: string[] }[]) {
  const words = title.trim().toLowerCase();
  const scores = roles
    .map((r) => ({
      id: r.id,
      n: Math.max(
        0,
        ...[r.name, ...r.keywords].map((k) => (words.includes(k.toLowerCase()) ? k.length : 0)),
      ),
    }))
    .filter((r) => r.n > 0)
    .sort((a, b) => b.n - a.n);
  return scores.length === 0 ? undefined : scores[0]!.n === scores[1]?.n ? null : scores[0]!.id;
}
type TeamHint = {
  id: string;
  name: string;
  keywords: string[];
  preset?: boolean;
  stamp?: string;
  archived?: boolean;
  flow?: { unavailable?: boolean; bound?: Record<string, number> }[];
};
// Kept local to the panel and ledger. Never send a goal to a ranking service.
export function workCategory(goal: string) {
  const text = goal.toLowerCase();
  if (/文档|指南|教程|readme|手册|安装步骤|documentation/.test(text)) return '文档';
  if (/文案|品牌|标语|宣传|推文|营销|广告|copywriting|slogan/.test(text)) return '文案';
  if (/开发|重构|修复|实现|设计|implement|develop/.test(text)) return '开发';
  if (/审查|审阅|检查|评审|复核|核查|review|verify/.test(text)) return '审查';
  return '其他';
}
export function historyPicks(
  title: string,
  teams: TeamHint[],
  host: string,
  signals: { ref: string; stamp: string; category: string; total: number; good: number }[],
) {
  const category = workCategory(title);
  if (category === '其他' || /不用团队|不要团队|单人|只需一人|single role/i.test(title)) return [];
  return signals
    .filter(
      (s) =>
        s.category === category &&
        s.total >= 3 &&
        s.good * 3 >= s.total * 2 &&
        teams.some(
          (t) =>
            t.id === s.ref &&
            t.stamp === s.stamp &&
            !t.archived &&
            t.flow?.every(
              (f) =>
                !f.unavailable && (!f.bound || !!f.bound[host] || !Object.values(f.bound).some(Boolean)),
            ),
        ),
    )
    .sort(
      (a, b) =>
        (b.good + 1) / (b.total + 2) - (a.good + 1) / (a.total + 2) ||
        b.total - a.total ||
        a.ref.localeCompare(b.ref),
    )
    .slice(0, 2);
}
// High-confidence multi-stage intents only. Never promote an ordinary single-role request.
export function recommendTeams(title: string, teams: TeamHint[], host?: string) {
  const text = title.trim().toLowerCase();
  if (!text || /不用团队|不要团队|单人|只需一人|single role/.test(text)) return [];
  const copy = /文案|宣传|广告|标语|推文|营销|copywriting|slogan/.test(text);
  const code = /代码|变更|接口|功能|补丁|code\b|pull request|\bpr\b/.test(text);
  const check = /审查|审阅|复核|核查|核对|检查|风险|评审|验证|review|verify|check\b/.test(text);
  const docs = /文档|使用指南|安装步骤|使用说明|教程|手册|readme|documentation/.test(text);
  const stages = /再|然后|并且|最后|分工|协作|团队|交接|定稿|汇总|→|then\b|team\b/.test(text);
  const parallel = /并行|同时|一边|分头|parallel/.test(text);
  const design = /开发|设计|实现|重构|修复|需求|implement|develop/.test(text);
  const suggestions: Record<string, [number, string]> = {
    'team/parallel': [
      parallel && (copy || /策划|简报/.test(text)) ? 91 : 0,
      '初稿与事实核查可并行，最后汇总',
    ],
    'team/copy': [
      copy && (check || stages || /受众|初稿/.test(text)) ? 78 : 0,
      '先定位受众，写完再审阅事实并定稿',
    ],
    'team/docs': [docs && (check || stages) ? 80 : 0, '先核对技术细节，再写指南并复核步骤'],
    'team/product': [design && (stages || check) && code ? 82 : 0, '从需求到实现方案，增加独立审查'],
    'team/review': [code && check ? (design ? 68 : 83) : 0, '先分析变更，再独立复核风险'],
  };
  return teams
    .flatMap((t) => {
      if (
        t.archived ||
        t.flow?.some(
          (s) =>
            s.unavailable || (host && s.bound && !s.bound[host] && Object.values(s.bound).some(Boolean)),
        )
      )
        return [];
      const word = [t.name, ...t.keywords]
        .filter((k) => k && text.includes(k.toLowerCase()))
        .sort((a, b) => b.length - a.length)[0];
      const [score, reason] = word
        ? ([100 + word.length, '匹配「' + word + '」'] as const)
        : (suggestions[t.id] ?? [0, '']);
      return score ? [{ id: t.id, score, reason }] : [];
    })
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, 3);
}
// Local, deterministic suggestions. The picker can always override a suggestion.
export function matchRole(title: string) {
  if (/审阅|审查|复核|核对证据|评审|review\b/i.test(title)) return 'reviewer';
  if (/readme|手册|教程|用法|指南|发布说明|文档|帮助中心|安装说明/i.test(title)) return 'editor';
  if (/公告|社群|公众号|推文|活动通知|运营|newsletter/i.test(title)) return 'outreach';
  if (/文案|宣传语|品牌|短文|广告词|标语|润色|slogan|copywriting/i.test(title)) return 'writer';
  if (/核包|发版|发布|打包|版本核对|核对版本|package check|npm publish/i.test(title)) return 'release';
  if (/代码|开发|实现|修复|测试|设计|架构|重构|排查|bug|debug|fix|implement/i.test(title))
    return 'engineer';
  return null;
}
