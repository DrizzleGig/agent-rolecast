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
