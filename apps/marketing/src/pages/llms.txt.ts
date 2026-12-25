import type { APIRoute } from "astro";

import { GITHUB_REPOSITORY_URL, KINOCODE_URL, UPSTREAM_REPOSITORY_URL } from "../lib/site";
import { absoluteUrl, SITE_TAGLINE } from "../lib/seo";
import { MARKETING_STATS } from "../lib/stats";

export const GET: APIRoute = () => {
  const body = `# K3 Code

> ${SITE_TAGLINE}.

K3 Code (latest release v${MARKETING_STATS.latestVersion}) is a free, MIT-licensed open-source coding agent workspace maintained by Kinocode (${KINOCODE_URL}). Originally forked from T3 Code (${UPSTREAM_REPOSITORY_URL}) and not affiliated with T3 Tools Inc., K3 Code has evolved independently with Japanese-first localization (11 UI languages), multi-pane split workspaces (up to 8 panes), persistent Bots (SOUL.md / MEMORY.md with 20-version history, custom icons, bookmark bars, and schedules), thread handoff with auto-settle, snooze presets, persistent inline-editable Quick Prompts, categorized Settings UX, K3 Connect E2E remote access (Kinocode Cloud same-account auto-discovery or self-hosted k3-relay with iOS/Android mobile apps, notification quick-reply, unattended host enrollment via k3 connect --for, guest links, webhooks, and public /mcp ingress), a bundled K3 Agent that is ready after signing in to K3 Connect with a Kinocode account, external bots (ChatGPT Dots, Claude Duet, Muse, and Grok Bot in the bot list), moving a thread with its code to another machine, scheduled tasks that run as a Bot, mail reading through a signed-in browser, next-prompt suggestions with every provider, usage and subscription limits across Codex, Claude Code, Grok Build, OpenCode, Antigravity, Pi, Muse Code, Mistral Vibe, and OpenDesign CLI, iOS Simulator / Android Emulator / Android device panels, Google One / Antigravity per-account quota tracking, Google Colab GPU, Cloud Storage sync, OpenDesign CLI, a launcher for OpenAI Skydive, External Code MCP & local stdio MCP Hub, session/daily/monthly spend limits, two-stage adversarial code review, and 1-click non-destructive T3 Code migration (~/.k3code isolated from ~/.t3).

## Official links

- [Apps Overview (JA)](${absoluteUrl("/apps")}) / [(EN)](${absoluteUrl("/en/apps")}): Desktop (macOS/Windows/Linux), Mobile (iOS/Android), Web browser, and headless CLI / self-host showcase
- [Download K3 Code](${absoluteUrl("/download")}): macOS, Windows (Microsoft Store & .exe), Linux, Android APK, iOS (App Store), and CLI / source build
- [Guides (JA)](${absoluteUrl("/guides")}) / [(EN)](${absoluteUrl("/en/guides")}): practical workflows for multi-pane parallel AI coding, K3 Connect mobile remote access, and External Code MCP / spend limits
  - [Multi-pane Claude Code & Codex Guide (JA)](${absoluteUrl("/guides/multi-pane-claude-codex")}) / [(EN)](${absoluteUrl("/en/guides/multi-pane-claude-codex")})
  - [K3 Connect Mobile Remote Access Guide (JA)](${absoluteUrl("/guides/k3-connect-mobile")}) / [(EN)](${absoluteUrl("/en/guides/k3-connect-mobile")})
  - [External Code MCP & Spend Limits Guide (JA)](${absoluteUrl("/guides/external-mcp-spend-limits")}) / [(EN)](${absoluteUrl("/en/guides/external-mcp-spend-limits")})
- [K3 Code vs T3 Code & Migration Guide (JA)](${absoluteUrl("/compare")}) / [(EN)](${absoluteUrl("/en/compare")}): feature comparison and 1-click non-destructive migration
- [Persistent Bot Templates (JA)](${absoluteUrl("/templates")}) / [(EN)](${absoluteUrl("/en/templates")}): copy-ready SOUL.md templates for PR review, test watching, daily digests, and security audits
- [Changelog & Upstream Sync (JA)](${absoluteUrl("/changelog")}) / [(EN)](${absoluteUrl("/en/changelog")}): release history and feature milestones
- [RSS Feed](${absoluteUrl("/rss.xml")}): releases and practical guides feed
- [Community & Discussions](${GITHUB_REPOSITORY_URL}/discussions): feature requests and Bot template sharing
- [Source code](${GITHUB_REPOSITORY_URL}): the MIT-licensed repository
- [Releases](${GITHUB_REPOSITORY_URL}/releases): release builds and changelogs
- [Upstream T3 Code](${UPSTREAM_REPOSITORY_URL}): original MIT-licensed project
`;
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
