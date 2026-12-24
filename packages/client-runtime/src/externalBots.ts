/** 他社の常駐エージェント。会話はそのサービス側に残る。 */
export interface ExternalBot {
  readonly id: "dots" | "duet" | "muse" | "grok-bot";
  readonly name: string;
  readonly maker: string;
  /** 会話するページ。`appUrl` があるときはアプリの入手ページ。 */
  readonly url: string;
  /** Web で会話できないときに指定する。デスクトップ版は `isAppLaunchUrl` が許すリンクだけを開く。 */
  readonly appUrl?: string;
}

export const EXTERNAL_BOTS: readonly ExternalBot[] = [
  // サインイン済みなら、そのアカウントの dot へ転送される。
  { id: "dots", name: "ChatGPT Dots", maker: "OpenAI", url: "https://chatgpt.com/dots" },
  { id: "duet", name: "Claude Duet", maker: "Anthropic", url: "https://claude.ai/duet" },
  { id: "muse", name: "Muse", maker: "Meta", url: "https://muse.ai/" },
  {
    id: "grok-bot",
    name: "Grok Bot",
    maker: "xAI",
    // `/bot/get` は Android を `intent:` へ転送し、Google Play のない端末では白いタブが残る。
    url: "https://grok.com/bot/download",
    appUrl: "grokbot://app/v1/open",
  },
];

export function addedExternalBots(
  lists: ReadonlyArray<ReadonlyArray<string> | undefined>,
): ReadonlyArray<ExternalBot> {
  return EXTERNAL_BOTS.filter((bot) => lists.some((ids) => ids?.includes(bot.id)));
}

/** 開いているタブがこのボットのものか。もう一度開いたとき、そのタブへ戻るために使う。 */
export function showsExternalBot(bot: ExternalBot, tabUrl: string): boolean {
  if (!URL.canParse(tabUrl)) return false;
  const tab = new URL(tabUrl);
  const home = new URL(bot.url);
  if (tab.origin !== home.origin) return false;
  if (home.pathname === "/") return true;
  // 未サインインだと `/?landing_assignment=path`（普通のトップページには付かない）、
  // `/ja-JP/dots/`、`/login?returnTo=%2Fduet` のどれかへ転送される。
  if (tab.pathname === "/" && tab.searchParams.has("landing_assignment")) return true;
  const page = tab.searchParams.get("returnTo") ?? tab.pathname;
  const path = page.replace(/[?#].*$/, "").replace(/^\/[a-z]{2}(?:-[A-Za-z0-9]+)*(?=\/)/, "");
  return path === home.pathname || path.startsWith(`${home.pathname}/`);
}
