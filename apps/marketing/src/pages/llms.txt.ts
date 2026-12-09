import type { APIRoute } from "astro";

import { GITHUB_REPOSITORY_URL, KINOCODE_URL, UPSTREAM_REPOSITORY_URL } from "../lib/site";
import { absoluteUrl, SITE_TAGLINE } from "../lib/seo";

export const GET: APIRoute = () => {
  const body = `# K3 Code

> ${SITE_TAGLINE}.

K3 Code is a free, MIT-licensed open-source fork of T3 Code (${UPSTREAM_REPOSITORY_URL}) maintained by Kinocode (${KINOCODE_URL}). It is not affiliated with T3 Tools Inc. K3 Code tracks upstream T3 Code releases (synced with v0.1.15) while adding Japanese-first localization, multi-pane split workspaces (up to 8 panes), persistent Bots (SOUL.md / MEMORY.md with history), K3 Connect E2E remote access (Kinocode Cloud or self-hosted k3-relay with unattended host enrollment, guest links, webhooks, and public /mcp ingress), External Code MCP & local stdio MCP Hub, session/daily/monthly spend limits, two-stage adversarial code review, and 1-click non-destructive T3 Code migration (~/.k3code isolated from ~/.t3).

## Official links

- [Download K3 Code](${absoluteUrl("/download")}): macOS, Windows, and Linux installers
- [K3 Code vs T3 Code & Migration Guide](${absoluteUrl("/compare")}): feature comparison and 1-click non-destructive migration
- [Persistent Bot Templates (SOUL.md)](${absoluteUrl("/templates")}): copy-ready SOUL.md templates for PR review, test watching, daily digests, and security audits
- [Changelog & Upstream Sync](${absoluteUrl("/changelog")}): release history and feature milestones
- [Community & Discussions](${GITHUB_REPOSITORY_URL}/discussions): feature requests and Bot template sharing
- [Source code](${GITHUB_REPOSITORY_URL}): the MIT-licensed repository
- [Releases](${GITHUB_REPOSITORY_URL}/releases): release builds and changelogs
- [Upstream T3 Code](${UPSTREAM_REPOSITORY_URL}): original MIT-licensed project
`;
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
