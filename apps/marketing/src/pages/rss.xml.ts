import type { APIRoute } from "astro";

import { absoluteUrl, SITE_NAME, SITE_TAGLINE } from "../lib/seo";
import { MARKETING_STATS } from "../lib/stats";

interface FeedItem {
  readonly title: string;
  readonly link: string;
  readonly guid: string;
  readonly pubDate: string;
  readonly description: string;
}

const escapeXml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

const GUIDE_ITEMS: ReadonlyArray<FeedItem> = [
  {
    title: "Claude Code・Codex を GUI マルチペイン（最大 8 分割）で並列実行する方法",
    link: absoluteUrl("/guides/multi-pane-claude-codex"),
    guid: absoluteUrl("/guides/multi-pane-claude-codex"),
    pubDate: new Date("2026-12-13T00:00:00+09:00").toUTCString(),
    description:
      "Claude Code・Codex・OpenCode・Antigravity などの CLI エージェントを K3 Code の最大 8 ペイン分割 GUI と Git worktree で並列実行する実践ガイド。",
  },
  {
    title: "スマホ（Android）から自宅 PC の AI エージェントを安全に操作する（K3 Connect）",
    link: absoluteUrl("/guides/k3-connect-mobile"),
    guid: absoluteUrl("/guides/k3-connect-mobile"),
    pubDate: new Date("2026-12-13T00:00:00+09:00").toUTCString(),
    description:
      "Kinocode Cloud ログインと自前 k3-relay（Docker）の 2 択で E2E 暗号化リモート接続とプッシュ通知を設定する手順。",
  },
  {
    title: "External Code MCP 連携とコスト上限（Spend Limits）・2 段階コードレビュー運用",
    link: absoluteUrl("/guides/external-mcp-spend-limits"),
    guid: absoluteUrl("/guides/external-mcp-spend-limits"),
    pubDate: new Date("2026-12-13T00:00:00+09:00").toUTCString(),
    description:
      "OAuth 2.1 /mcp による外部 AI 連携、セッション/日別/月別の Spend Limits、検証付き 2 段階コードレビューの運用ガイド。",
  },
];

export const GET: APIRoute = () => {
  const releaseItems: FeedItem[] = MARKETING_STATS.recentReleases.map((rel) => ({
    title: `K3 Code ${rel.tag} (${rel.isPre ? "Nightly" : "Stable"})`,
    link: rel.url,
    guid: rel.url,
    pubDate: rel.publishedAt ? new Date(rel.publishedAt).toUTCString() : new Date().toUTCString(),
    description: rel.summary || `K3 Code release ${rel.tag}.`,
  }));

  const items = [...releaseItems, ...GUIDE_ITEMS];
  const lastBuildDate = new Date().toUTCString();
  const selfUrl = absoluteUrl("/rss.xml");

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(SITE_NAME)} Releases &amp; Guides</title>
    <link>${escapeXml(absoluteUrl("/"))}</link>
    <atom:link href="${escapeXml(selfUrl)}" rel="self" type="application/rss+xml" />
    <description>${escapeXml(SITE_TAGLINE)}</description>
    <language>ja</language>
    <lastBuildDate>${escapeXml(lastBuildDate)}</lastBuildDate>
${items
  .map(
    (item) => `    <item>
      <title>${escapeXml(item.title)}</title>
      <link>${escapeXml(item.link)}</link>
      <guid isPermaLink="true">${escapeXml(item.guid)}</guid>
      <pubDate>${escapeXml(item.pubDate)}</pubDate>
      <description>${escapeXml(item.description)}</description>
    </item>`,
  )
  .join("\n")}
  </channel>
</rss>
`;

  return new Response(xml, {
    headers: { "Content-Type": "application/rss+xml; charset=utf-8" },
  });
};
