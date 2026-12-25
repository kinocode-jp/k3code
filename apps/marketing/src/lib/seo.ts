import { LOCALES, type Locale } from "../i18n/locales";
import { GITHUB_REPOSITORY_URL, KINOCODE_URL, UPSTREAM_REPOSITORY_URL } from "./site";
import { MARKETING_STATS } from "./stats";

export const SITE_ORIGIN = process.env.SITE_URL ?? "https://k3code.kinocode.jp";
export const SITE_NAME = "K3 Code";
export const SITE_TAGLINE =
  "複数エージェント並列・常駐 Bot・E2E リモート接続を備えたオープンソースのコーディングエージェント UI";

export const OFFICIAL_PROFILES = [GITHUB_REPOSITORY_URL, KINOCODE_URL] as const;

export type JsonLd = Record<string, unknown>;

const ORGANIZATION_ID = `${SITE_ORIGIN}/#organization`;
const WEBSITE_ID = `${SITE_ORIGIN}/#website`;
const SOFTWARE_ID = `${SITE_ORIGIN}/#software`;

const OG_LOCALE_MAP: Record<Locale, string> = {
  ja: "ja_JP",
  en: "en_US",
  "zh-Hans": "zh_CN",
  ko: "ko_KR",
  es: "es_ES",
  "pt-BR": "pt_BR",
  fr: "fr_FR",
  de: "de_DE",
  pl: "pl_PL",
  ru: "ru_RU",
  sv: "sv_SE",
};

export const ogLocaleFor = (locale: Locale): string => OG_LOCALE_MAP[locale];

export const absoluteUrl = (pathname: string): string => new URL(pathname, SITE_ORIGIN).href;

export const organizationJsonLd = (): JsonLd => ({
  "@type": "Organization",
  "@id": ORGANIZATION_ID,
  name: "Kinocode",
  url: KINOCODE_URL,
  logo: absoluteUrl("/apple-touch-icon.png"),
  sameAs: ["https://github.com/kinocode-jp", KINOCODE_URL],
});

export const websiteJsonLd = (): JsonLd => ({
  "@type": "WebSite",
  "@id": WEBSITE_ID,
  name: SITE_NAME,
  url: SITE_ORIGIN,
  inLanguage: LOCALES.map((l) => l.code),
  publisher: { "@id": ORGANIZATION_ID },
});

export const softwareJsonLd = (
  description: string,
  screenshotUrl?: string,
  softwareVersion: string = MARKETING_STATS.latestVersion,
): JsonLd => ({
  "@type": "SoftwareApplication",
  "@id": SOFTWARE_ID,
  name: SITE_NAME,
  alternateName: ["k3code", "K3Code"],
  description,
  url: SITE_ORIGIN,
  downloadUrl: absoluteUrl("/download"),
  softwareVersion,
  applicationCategory: "DeveloperApplication",
  operatingSystem: "macOS, Windows, Linux, iOS, Android, Web",
  inLanguage: LOCALES.map((l) => l.code),
  license: "https://opensource.org/license/mit",
  isBasedOn: UPSTREAM_REPOSITORY_URL,
  isAccessibleForFree: true,
  featureList: [
    "Multi-pane split workspace (up to 8 nested horizontal and vertical panes)",
    "Persistent Bots with SOUL.md and MEMORY.md (20-version history restore), custom icons, bookmark bars, and scheduled automation",
    "Thread productivity: low-token handoff with auto-settle, snooze presets, inline-editable persistent Quick Prompts, and categorized Settings UX",
    "K3 Connect E2E-encrypted remote access (Kinocode Cloud or self-hosted k3-relay) with same-account auto-discovery, mobile notification quick-reply, unattended host enrollment (k3 connect --for), and guest links",
    "Google One / Antigravity per-account quota tracking, Google Colab GPU, Cloud Storage sync, OpenDesign CLI, and a launcher for OpenAI Skydive",
    "Bundled K3 Agent, ready after signing in to K3 Connect with a Kinocode account",
    "External bots: ChatGPT Dots, Claude Duet, Muse, and Grok Bot in the bot list, with built-in browser and split view",
    "Continue a thread on another machine with its conversation and code, and run scheduled tasks as a Bot",
    "Mail reading through a signed-in browser, next-prompt suggestions with every provider, and iOS Simulator / Android device panels",
    "External Code MCP toolkit and local stdio MCP Hub with OAuth 2.1 public /mcp ingress and profile controls",
    "Session, daily, and monthly spend limits, auxiliary small-model routing, and two-stage adversarial code review",
    "1-click read-only migration from T3 Code (~/.k3code isolated from ~/.t3)",
    "100% open-source MIT license with zero telemetry and no token reselling",
    "Supports Claude Code, Codex, Antigravity, OpenCode, Grok Build, Kiro, Pi, Muse Code, fx, OpenDesign CLI, the bundled K3 Agent, and ACP agents",
  ],
  ...(screenshotUrl ? { screenshot: screenshotUrl } : {}),
  offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  publisher: { "@id": ORGANIZATION_ID },
  sameAs: [...OFFICIAL_PROFILES],
});

export const videoJsonLd = (input: {
  readonly name: string;
  readonly description: string;
  readonly thumbnailPath: string;
  readonly contentPath: string;
  readonly embedPath: string;
  readonly uploadDate: string;
  readonly duration: string;
  readonly inLanguage: string;
}): JsonLd => ({
  "@type": "VideoObject",
  name: input.name,
  description: input.description,
  thumbnailUrl: [absoluteUrl(input.thumbnailPath)],
  contentUrl: absoluteUrl(input.contentPath),
  embedUrl: absoluteUrl(input.embedPath),
  uploadDate: input.uploadDate,
  duration: input.duration,
  inLanguage: input.inLanguage,
  publisher: { "@id": ORGANIZATION_ID },
});

export const articleJsonLd = (input: {
  readonly headline: string;
  readonly description: string;
  readonly path: string;
  readonly datePublished: string;
  readonly dateModified: string;
  readonly inLanguage?: string;
}): JsonLd => ({
  "@type": "TechArticle",
  headline: input.headline,
  description: input.description,
  url: absoluteUrl(input.path),
  mainEntityOfPage: absoluteUrl(input.path),
  datePublished: input.datePublished,
  dateModified: input.dateModified,
  inLanguage: input.inLanguage ?? "ja",
  author: { "@id": ORGANIZATION_ID },
  publisher: { "@id": ORGANIZATION_ID },
  about: { "@id": SOFTWARE_ID },
});

export const faqJsonLd = (items: ReadonlyArray<{ q: string; a: string }>): JsonLd => ({
  "@type": "FAQPage",
  mainEntity: items.map((item) => ({
    "@type": "Question",
    name: item.q,
    acceptedAnswer: {
      "@type": "Answer",
      text: item.a,
    },
  })),
});

export const breadcrumbJsonLd = (items: ReadonlyArray<{ name: string; path: string }>): JsonLd => ({
  "@type": "BreadcrumbList",
  itemListElement: items.map((item, index) => ({
    "@type": "ListItem",
    position: index + 1,
    name: item.name,
    item: absoluteUrl(item.path),
  })),
});

export const jsonLdGraph = (nodes: ReadonlyArray<JsonLd>): string =>
  // `<` is escaped so page text inside the graph can never close the script tag.
  JSON.stringify({ "@context": "https://schema.org", "@graph": nodes }).replace(/</g, "\\u003c");

export const STATIC_PAGES = [
  { path: "/", priority: "1.0" },
  { path: "/apps", priority: "0.95" },
  { path: "/download", priority: "0.9" },
  { path: "/guides", priority: "0.85" },
  { path: "/guides/multi-pane-claude-codex", priority: "0.85" },
  { path: "/guides/k3-connect-mobile", priority: "0.85" },
  { path: "/guides/external-mcp-spend-limits", priority: "0.85" },
  { path: "/compare", priority: "0.85" },
  { path: "/templates", priority: "0.85" },
  { path: "/changelog", priority: "0.8" },
] as const;
