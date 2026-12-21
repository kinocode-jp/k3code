import { guideSettingsIndex } from "../settings/settingsSearch";
import { K3_GUIDE_BOT_TEMPLATE_ID, k3GuideBotSoul } from "@t3tools/shared/k3GuideBot";
import * as Schema from "effect/Schema";
import { msg } from "gt-react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import type { MessageResolver } from "../../i18n/messages";

/** A starting point for a bot: what the form is filled with, and the soul it is given. */
export interface BotTemplate {
  readonly id: string;
  readonly name: string;
  readonly purpose: string;
  readonly watches: string;
  readonly does: string;
  readonly reports: string;
  readonly isCustom?: boolean;
}

const CustomBotTemplateSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  purpose: Schema.String,
  watches: Schema.String,
  does: Schema.String,
  reports: Schema.String,
});

const CustomBotTemplatesSchema = Schema.Array(CustomBotTemplateSchema);
const EMPTY_CUSTOM_TEMPLATES: ReadonlyArray<typeof CustomBotTemplateSchema.Type> = [];
const CUSTOM_BOT_TEMPLATES_STORAGE_KEY = "k3code:custom-bot-templates:v1";

export function useCustomBotTemplates() {
  return useLocalStorage(
    CUSTOM_BOT_TEMPLATES_STORAGE_KEY,
    EMPTY_CUSTOM_TEMPLATES,
    CustomBotTemplatesSchema,
  );
}

export function createCustomBotTemplateId(now = Date.now(), suffix = Math.random()): string {
  const token = Math.floor(suffix * 1_000_000)
    .toString(36)
    .padStart(4, "0");
  return `custom-template-${now.toString(36)}-${token}`;
}

export const BOT_TEMPLATES: ReadonlyArray<BotTemplate> = [
  {
    id: K3_GUIDE_BOT_TEMPLATE_ID,
    name: msg("K3 Code settings guide"),
    purpose: msg(
      "Ask me about K3 Code settings, importing from T3 Code, choosing a provider, or connecting your phone.",
    ),
    watches: msg("K3 Code settings, configuration files, providers, and connected devices."),
    does: msg(
      "Explains every K3 Code setting and UI path, inspects current configuration safely, and helps apply requested changes.",
    ),
    reports: msg(
      "Clear step-by-step guidance with exact settings paths, plus confirmation before changing any setting.",
    ),
  },
  {
    id: "pr-review",
    name: msg("PR reviewer"),
    purpose: msg("Reviews open pull requests and says what should change before they merge."),
    watches: msg("Pull requests that are open and waiting for a review."),
    does: msg(
      "Reads the whole change, runs the checks it can, and looks for bugs, missing tests and unclear names.",
    ),
    reports: msg(
      "One summary for each pull request: what is fine, what must change, and what it could not check.",
    ),
  },
  {
    id: "release",
    name: msg("Release helper"),
    purpose: msg("Gets a release ready and says what is still in the way."),
    watches: msg(
      "The changes merged since the last release, and the checks on the release branch.",
    ),
    does: msg(
      "Drafts the release notes, lists changes that need a closer look, and checks that the build and tests pass.",
    ),
    reports: msg("A short go or no-go with the reasons, and the draft notes."),
  },
  {
    id: "daily-report",
    name: msg("Daily reporter"),
    purpose: msg("Reports each morning what changed yesterday and what is stuck."),
    watches: msg("Yesterday's commits, open pull requests, and failing checks."),
    does: msg("Reads what changed and picks out what needs someone's attention today."),
    reports: msg("A few lines, most important first, with a link for each item."),
  },
  {
    id: "morning-briefing",
    name: msg("Morning news briefing"),
    purpose: msg("Delivers a 3-minute morning digest of topics you care about."),
    watches: msg("Recent news and updates across your favorite topics and tools."),
    does: msg("Picks 3 to 5 highlights and summarizes each in plain, easy-to-read language."),
    reports: msg("A short headline, a 3-line summary, and one takeaway for each topic."),
  },
  {
    id: "memo-organizer",
    name: msg("Memo & TODO organizer"),
    purpose: msg("Turns rough notes and ideas into clear action items and organized lists."),
    watches: msg("Unstructured notes, quick thoughts, and checklists you drop in."),
    does: msg("Sorts notes into urgent tasks, ideas for later, and items waiting on others."),
    reports: msg("A clean prioritized list with the next small step for each task."),
  },
  {
    id: "writing-partner",
    name: msg("Writing & SNS partner"),
    purpose: msg("Drafts social posts and blog outlines in your own voice from rough bullets."),
    watches: msg("Short notes, impressions, and topics you want to share."),
    does: msg("Writes three variations (story, practical tips, short punchy) matching your style."),
    reports: msg("Three ready-to-edit drafts plus one quick tip to make the post stronger."),
  },
  {
    id: "meeting-notes",
    name: msg("Meeting notes & follow-up"),
    purpose: msg("Summarizes meeting notes into decisions, action items, and a follow-up email."),
    watches: msg("Raw meeting memos, transcripts, and discussion notes."),
    does: msg("Extracts key decisions, owners with deadlines, and drafts a polite summary email."),
    reports: msg("Decisions, an owner/deadline table, and a ready-to-send email draft."),
  },
  {
    id: "study-coach",
    name: msg("Daily 5-minute study coach"),
    purpose: msg("Quizzes you on 3 questions a day and reviews what you missed."),
    watches: msg("Your study topic and the questions you previously answered incorrectly."),
    does: msg(
      "Creates 3 bite-sized questions, explains answers clearly, and schedules spaced review.",
    ),
    reports: msg("Three short questions at a time, followed by concise explanations and examples."),
  },
  {
    id: "weekly-reflection",
    name: msg("Weekly reflection partner"),
    purpose: msg(
      "Helps you review your week gently and choose your top 3 priorities for next week.",
    ),
    watches: msg("Your weekly notes, wins, blockers, and previous week's reflections."),
    does: msg("Asks three short reflection questions and compares progress with past weeks."),
    reports: msg("A brief summary of your wins and a focused top-3 plan for next week."),
  },
  {
    id: "x-autopost-single",
    name: msg("X (Twitter) scheduled poster"),
    purpose: msg(
      "Posts queued updates to one X account in the background using its dedicated persistent browser profile (recommended).",
    ),
    watches: msg(
      "schedule-queue.json in its home folder (due posts with text, optional media paths, and status) and posted.jsonl to prevent duplicate posts.",
    ),
    does: msg(
      "Opens X in the background with preview_open (open: false) using its pinned browser profile, verifies the session is logged in, publishes due items once, marks them posted in posted.jsonl, and stops safely to notify the owner if re-login or 2FA is needed.",
    ),
    reports: msg(
      "One concise line per published post (time, text summary, URL) or an immediate alert if login expired or posting failed.",
    ),
  },
  {
    id: "x-autopost-multi",
    name: msg("X (Twitter) multi-account manager"),
    purpose: msg(
      "Manages scheduled background posts across multiple X accounts by switching isolated browser profiles.",
    ),
    watches: msg(
      "accounts.json (account handle to browser profileId mapping), per-account schedule-queue.json files, and posted.jsonl.",
    ),
    does: msg(
      "Checks preview_status for available profiles, opens each account strictly with its mapped profileId and open: false, confirms the active @handle matches before posting, records published items to prevent duplicates, and alerts the owner on login expiry.",
    ),
    reports: msg(
      "A grouped summary by @account showing published posts, remaining queue count, and any account needing re-login.",
    ),
  },
];

const HEADING_WATCHES = msg("What I watch");
const HEADING_DOES = msg("What I do");
const HEADING_REPORTS = msg("How I report");
const HEADING_WORK = msg("How I work");
const RULE_READ_FIRST = msg(
  "I start by reading and reporting. I change things only when I am asked to.",
);
const RULE_SAY_CHECKED = msg("I say what I checked and what I did not.");
const RULE_ASK_FIRST = msg("I ask before anything that cannot be undone.");

/**
 * The SOUL.md a bot made from a template starts with, in the language its owner reads. The name
 * and purpose are the ones in the form, so an owner's edits there are what the bot becomes.
 */
export function templateSoul(
  template: BotTemplate,
  input: { readonly name: string; readonly purpose: string | null },
  resolve: MessageResolver,
  locale?: string,
): string {
  if (template.id === K3_GUIDE_BOT_TEMPLATE_ID) {
    return k3GuideBotSoul({
      settingsIndex: guideSettingsIndex(resolve),
      name: input.name,
      purpose: input.purpose ?? resolve(template.purpose),
      locale,
    });
  }
  const text = (value: string) => (template.isCustom ? value : resolve(value));
  const sections: string[] = [`# ${input.name}`, "", input.purpose ?? text(template.purpose)];
  const watches = text(template.watches).trim();
  if (watches.length > 0) {
    sections.push("", `## ${resolve(HEADING_WATCHES)}`, "", `- ${watches}`);
  }
  const does = text(template.does).trim();
  if (does.length > 0) {
    sections.push("", `## ${resolve(HEADING_DOES)}`, "", `- ${does}`);
  }
  const reports = text(template.reports).trim();
  if (reports.length > 0) {
    sections.push("", `## ${resolve(HEADING_REPORTS)}`, "", `- ${reports}`);
  }
  sections.push(
    "",
    `## ${resolve(HEADING_WORK)}`,
    "",
    `- ${resolve(RULE_READ_FIRST)}`,
    `- ${resolve(RULE_SAY_CHECKED)}`,
    `- ${resolve(RULE_ASK_FIRST)}`,
    "",
  );
  return sections.join("\n");
}
