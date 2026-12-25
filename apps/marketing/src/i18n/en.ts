// Source strings. Every other locale must provide the same shape (see `Messages`).
// `{name}` placeholders are filled at render time and must survive translation.
export const en = {
  layout: {
    defaultTitle: "K3 Code",
    defaultDescription:
      "K3 Code is an open-source coding agent workspace by Kinocode with up to 8 split panes, persistent Bots and external bots, E2E remote access via K3 Connect, the built-in K3 Agent, and a clean security architecture.",
    socialImageAlt:
      "K3 Code: open-source coding agent workspace with Bots, multi-pane split workspaces, and E2E remote access.",
    homeLabel: "K3 Code home",
    navFeatures: "Features",
    navMigration: "T3 Migration",
    navSecurity: "Security",
    download: "Download",
    starsLabel: "Star K3 Code on GitHub ({stars} stars)",
    githubStars: "GitHub · {stars}",
    githubLabel: "GitHub",
    language: "Language",
    mitLicensed: "MIT licensed",
    basedOnT3: "Fork of T3 Code (MIT) · Maintained by Kinocode · Not affiliated with T3 Tools Inc.",
    upstreamLink: "Upstream T3 Code",
    shareOnX: "Share on X",
    shareText:
      "K3 Code: open-source coding agent workspace with 8-pane splits, persistent Bots, external bots, and E2E remote access.",
    keywords:
      "K3 Code, coding agent UI, AI agent IDE, Claude Code GUI, Codex GUI, multi-pane split, AI Bots, K3 Connect, open source MIT, Kinocode",
  },
  home: {
    title: "K3 Code | Open-Source Multi-Agent Workspace with Bots & Split Panes",
    description:
      "An open-source coding agent workspace featuring up to 8 split panes, persistent Bots and external bots, K3 Connect E2E remote access, built-in K3 Agent, External Code MCP, and spend guardrails.",
    forkBadge: "MIT Open Source · Free · Desktop, Mobile & Web",
    heroTitle: ["Run every coding agent", "and persistent Bot", "in one fast workspace."],
    heroSub:
      "K3 Code is an open-source coding agent workspace by Kinocode. Combine up to 8 split panes, persistent Bots and external bots, E2E remote access via K3 Connect, and the built-in K3 Agent in one fast app.",
    downloadForMac: "Download for macOS",
    downloadForWindows: "Download for Windows",
    downloadForLinux: "Download for Linux",
    downloadForAndroid: "Download for Android",
    downloadDefault: "Download K3 Code",
    otherPlatforms: "All platforms",
    sourceLink: "View source on GitHub",
    forkNotice:
      "K3 Code is an independent MIT-licensed fork of {t3} maintained by Kinocode (no affiliation with T3 Tools Inc.).",
    screenshotAlt: "K3 Code desktop app running multiple coding agents in one fast interface",

    exclusiveEyebrow: "Core Capabilities",
    exclusiveTitle: "From parallel coding to remote access, all in one workspace.",
    exclusiveSub:
      "Built in from the start: up to 8 split panes, persistent Bots with memory and automation, E2E K3 Connect, External Code MCP, and spend/review guardrails.",

    panesBadge: "Desktop & Web",
    panesTitle: "Multi-Pane Split Workspace",
    panesBody:
      "Run multiple coding agents, bots, diffs, and terminals side by side without switching tabs. Nest up to 8 horizontal and vertical panes just like VS Code or tmux.",
    panesPoints: [
      "Up to 8 nested horizontal & vertical panes",
      "Drag & drop to split, swap, or resize; Alt+Click from the sidebar",
      "Independent focus, shortcuts, terminal, and preview per pane",
    ],
    panesVisualActive: "Active",
    panesVisualBot: "Bot",
    panesVisualDiff: "Diff & Terminal",

    botsBadge: "Desktop, Web & Mobile",
    botsTitle: "Persistent Bots with Memory",
    botsBody:
      "Create dedicated agents with a role, a home folder, and long-term memory. Schedule recurring checks or trigger them via Webhooks, and manage them from your phone too.",
    botsPoints: [
      "Dedicated SOUL.md & MEMORY.md per bot with 20-version history restore",
      "Ready-made templates (PR Reviewer, Daily Reporter) + schedules & Webhooks",
      "Create, configure, and toggle per-bot notifications on desktop and mobile",
    ],
    botsVisualMemory: "Memory",
    botsVisualHistory: "20 versions saved",
    botsVisualSchedule: "Every 4h · Webhook",

    connectBadge: "Desktop, Web & Mobile",
    connectTitle: "K3 Connect: E2E Remote Access & Public /mcp",
    connectBody:
      "Reach your home PC or VPS safely from mobile and browser. Pick Kinocode Cloud for instant sign-in or self-host k3-relay with zero accounts, and regular chats, code, notifications, and guest links stay end-to-end encrypted.",
    connectPoints: [
      "Two equivalent modes: Kinocode Cloud (1-click sign-in) or self-hosted k3-relay (no account needed)",
      "Unattended VPS host enrollment (k3 connect --for <accountId>) with 8-char confirmation code & zero server-side credentials",
      "E2E mobile live activity notifications, browser-based guest sharing, optional Webhook & OAuth 2.1 external /mcp ingress (off by default, zero logging)",
    ],
    connectVisualTitle: "K3 Connect",
    connectVisualE2E: "E2E Encrypted · Zero PII stored",
    connectVisualCloudTitle: "Kinocode Cloud",
    connectVisualCloudDesc: "Sign in to link PC, mobile & VPS automatically",
    connectVisualSelfHostTitle: "Self-host (k3-relay)",
    connectVisualSelfHostDesc: "Your own relay URL · No account required",
    connectVisualTags: [
      "k3 connect --for",
      "Live Activity",
      "Guest Links",
      "Public /mcp (OAuth 2.1)",
    ],

    mcpBadge: "External Agents & Guardrails",
    mcpTitle: "External Code MCP, Spend Limits & 2-Stage Review",
    mcpBody:
      "Let Gemini Web, ChatGPT, or CLI agents read, search, and patch workspaces safely via OAuth 2.1 MCP, while protecting budgets and code quality with spend caps, auxiliary models, and verified two-stage reviews.",
    mcpPoints: [
      "External Code MCP (ext_*) & local stdio MCP Hub with 4 profiles (Off / Read-only / Standard / Power), auto-rollback patches, and instant Writes paused switch",
      "Session, daily, and monthly spend limits with +25% extensions plus auxiliary small-model routing & one-click/auto provider fallback",
      "Two-stage adversarial code review (t3_code_review), diff hunk revert, symbol/repo maps, shared scratchpad, and child worktree merge MCP",
    ],
    mcpVisualTitle: "External Code MCP & Guardrails",
    mcpVisualProfile: "Profile: Standard (Auto-rollback)",
    mcpVisualCap: "Spend cap: $25/day · Auxiliary model active",
    mcpVisualGuard: "Writes paused toggle · Secret redaction ON",

    migrationEyebrow: "Zero-Friction Switch",
    migrationTitle: "Migrate from T3 Code with a single button.",
    migrationBody:
      "Already using T3 Code? K3 Code stores its data in ~/.k3code and never writes to ~/.t3. Import your settings, providers, history, and browser logins in one click, while keeping T3 Code untouched.",
    migrationPoints: [
      "Read-only import: ~/.t3 is never modified, so both apps coexist safely",
      "Automatic .before-import backups before replacing any local data",
      "Active threads and scheduled tasks import paused to prevent duplicate runs",
      "Available on first launch or anytime in Settings → General",
    ],
    migrationCardTitle: "Import from T3 Code",
    migrationCardBadge: "Read-only · ~/.t3 untouched",
    migrationItems: [
      { label: "Settings & keybindings", detail: "Theme, preferences, shortcuts" },
      { label: "Provider configurations", detail: "Enabled harnesses & defaults" },
      { label: "Sessions & history", detail: "All threads & attachments" },
      { label: "In-app browser logins", detail: "Imported profiles (Windows)" },
    ],
    migrationCardButton: "Import from T3 Code",

    securityEyebrow: "Clean & Verifiable",
    securityTitle: "Completely clean, from source to runtime.",
    securityBody:
      "No hidden telemetry, no token reselling, no opaque binaries. Every single line of K3 Code is open source under the MIT license and freely auditable on GitHub.",
    securityPillars: [
      {
        title: "100% Open Source (MIT)",
        body: "All source code is public on GitHub. Inspect every commit and verify how every feature works.",
      },
      {
        title: "Zero Telemetry & No Adware",
        body: "Runs locally on your machine with no hidden tracking, analytics beacons, or unauthorized network requests.",
      },
      {
        title: "Isolated Data (~/.k3code)",
        body: "Stored in its own dedicated directory (~/.k3code) so your existing tools and credentials remain untouched.",
      },
      {
        title: "E2E Encryption & Write Guardrails",
        body: "K3 Connect chats, actions, and notifications stay end-to-end encrypted, and external MCP is off by default with profile controls and instant write pause.",
      },
    ],

    harnessTitle: "Bring your own subscription",
    harnessBody:
      "K3 Code never resells tokens. Connect Claude Code, Codex, Antigravity, OpenCode, Grok Build, Kiro, Pi, Muse Code, fx, OpenAI-compatible APIs, or any ACP agent using the accounts you already pay for.",
    googleSignIn: "Google sign-in",
    harnessPoints: [
      "No token markup or artificial quota caps",
      "Session/daily/monthly spend limits & auxiliary small-model routing",
      "Switch models or hand off mid-thread, with manual/auto fallback & ACP support",
    ],

    gitVisualLabel:
      "Illustration of the K3 Code Git workflow: review a diff, commit and push changes, and open a pull request.",
    prReady: "Ready",
    prCommits: "3 commits",
    viewDiff: "View diff",
    openPullRequest: "Open pull request",
    commitPush: "Commit & push",
    gitTitle: "Isolated worktrees & 1-click PRs.",
    gitBody:
      "Run every thread in its own Git worktree so parallel agents never collide. Review diffs inline, rewind to checkpoints, and commit, push, or merge PRs right from the UI.",
    gitPoints: [
      "Per-thread Git worktrees & child worktree merge MCP for safe parallel runs",
      "Two-stage adversarial code review (t3_code_review) & hunk-level revert",
      "Auto-settle threads independently when PRs merge or close",
      "Shared thread scratchpad, multi-repo projects & existing GitHub auth",
    ],

    openTitle: "Transparent code. Build or fork it yourself.",
    openPoints: [
      {
        lead: "Inspect every line.",
        rest: "All source code is public on GitHub under the MIT license so anyone can verify how it works.",
      },
      {
        lead: "Japanese-first & multilingual.",
        rest: "Starts in Japanese by default and switches between 10+ languages anytime.",
      },
      {
        lead: "Build from source.",
        rest: "Clone the repo, run locally, or customize it for your own workflow.",
      },
    ],
    stars: "{stars} stars",
    forkOnGithub: "View on GitHub",
    browseUpstream: "Upstream T3 Code",

    faqEyebrow: "FAQ",
    faqTitle: "Frequently asked questions",
    faqItems: [
      {
        q: "How is K3 Code different from T3 Code?",
        a: "K3 Code started from T3 Code (MIT) and is independently developed by Kinocode with its own roadmap. It adds multi-pane split workspaces (up to 8 panes), persistent Bots (SOUL.md / MEMORY.md with 20-version history), external bots in one list, E2E K3 Connect, the built-in K3 Agent, and Japanese-first localization.",
      },
      {
        q: "Will importing from T3 Code modify or break my existing T3 Code setup?",
        a: "No. K3 Code stores all data in ~/.k3code and reads ~/.t3 strictly in read-only mode. Both apps can coexist safely on the same machine, and automatic .before-import backups are created before replacing local data.",
      },
      {
        q: "Is K3 Code safe and clean from a security standpoint?",
        a: "Yes. K3 Code is 100% open source under the MIT license on GitHub, with zero hidden telemetry, no adware, and no token reselling. Anyone can inspect the full source code.",
      },
      {
        q: "Can I self-host K3 Connect without creating a Kinocode account?",
        a: "Yes. K3 Connect gives you two equivalent choices: Kinocode Cloud for instant sign-in, or self-hosted k3-relay (Docker) using only a relay URL with zero accounts required. Regular actions, chats, code, notifications, and guest shares remain end-to-end encrypted.",
      },
      {
        q: "How does K3 Code keep external MCP access and AI spend under control?",
        a: "Public /mcp ingress is off by default with zero relay logging and requires OAuth 2.1. In Tools settings you choose Off / Read-only / Standard / Power, restrict allowed projects or stdio MCP servers, and pause writes in one click. Spend limits also enforce session, daily, and monthly caps.",
      },
      {
        q: "Is K3 Code free to use?",
        a: "Yes, K3 Code itself is completely free and MIT-licensed. You connect the coding agents and subscriptions you already use (such as Claude Code, Codex, OpenCode, Grok Build, or Antigravity) directly.",
      },
    ],

    ctaTitle: "Build faster with every agent in one workspace.",
    ctaSub:
      "Download K3 Code for free and start using multi-pane splits, persistent Bots, and E2E remote access right away.",
  },
  download: {
    title: "Download K3 Code (macOS, Windows, Linux) | K3 Code",
    description:
      "Download K3 Code directly for macOS, Windows, or Linux. MIT-licensed open-source coding agent workspace by Kinocode.",
    breadcrumb: "Download",
    heading: "Download K3 Code",
    channelLabel: "Release channel",
    stable: "Stable",
    nightly: "Nightly",
    intelNote: "On an Intel Mac? {link}.",
    intelLink: "Download the x64 build",
    armNote: "On ARM? Download the arm64 {deb} or {appimage}.",
    linuxNote: "On Linux, run the AppImage directly to use in-app updates.",
    sourceTitle: "Build from source",
    sourceNote: "You can also inspect the source and build K3 Code directly from GitHub:",
    migrationHint:
      'Already using T3 Code? Launch K3 Code and click "Import from T3 Code" to safely migrate your settings and history without touching ~/.t3.',
    allBuilds: "All releases & checksums are on the {link}",
    releasesPage: "GitHub Releases page",
    builtAgo: "Built {age}",
    releasesFallback: "GitHub Releases",
  },
};

type Widen<T> = T extends string
  ? string
  : T extends ReadonlyArray<infer Item>
    ? ReadonlyArray<Widen<Item>>
    : { readonly [Key in keyof T]: Widen<T[Key]> };

export type Messages = Widen<typeof en>;
