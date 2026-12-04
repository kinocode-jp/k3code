import { msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

/** A starting point for a bot: what the form is filled with, and the soul it is given. */
export interface BotTemplate {
  readonly id: string;
  readonly name: string;
  readonly purpose: string;
  readonly watches: string;
  readonly does: string;
  readonly reports: string;
}

export const BOT_TEMPLATES: ReadonlyArray<BotTemplate> = [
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
): string {
  return [
    `# ${input.name}`,
    "",
    input.purpose ?? resolve(template.purpose),
    "",
    `## ${resolve(HEADING_WATCHES)}`,
    "",
    `- ${resolve(template.watches)}`,
    "",
    `## ${resolve(HEADING_DOES)}`,
    "",
    `- ${resolve(template.does)}`,
    "",
    `## ${resolve(HEADING_REPORTS)}`,
    "",
    `- ${resolve(template.reports)}`,
    "",
    `## ${resolve(HEADING_WORK)}`,
    "",
    `- ${resolve(RULE_READ_FIRST)}`,
    `- ${resolve(RULE_SAY_CHECKED)}`,
    `- ${resolve(RULE_ASK_FIRST)}`,
    "",
  ].join("\n");
}
