import { settingsShortcuts } from "@t3tools/shared/settingsDirectory";
import { topics, type SettingsTopic } from "./settings-topics";
import { foldSearchQuery, rankSearchItems, scoreSearchTerms } from "@t3tools/shared/paletteSearch";
import { msg, mSource, type Msg } from "gt-react-native";

import { m } from "../../i18n/messages";

import type { SettingsPageTarget } from "./components/settings-page-targets";

/** What each page holds besides its row's label, so search finds a setting by its own name. */
const SETTINGS_SEARCH_TERMS = {
  account: [
    msg({ context: "settings search keyword" })`sign in`,
    msg({ context: "settings search keyword" })`sign out`,
    msg({ context: "settings search keyword" })`login`,
    "clerk",
    msg({ context: "settings search keyword" })`connect`,
  ],
  SettingsEnvironments: [
    msg({ context: "settings search keyword" })`servers`,
    msg({ context: "settings search keyword" })`connections`,
    msg({ context: "settings search keyword" })`pair`,
    msg({ context: "settings search keyword" })`add environment`,
    msg({ context: "settings search keyword" })`remote`,
    msg({ context: "settings search keyword" })`linked environments`,
    msg({ context: "settings search keyword" })`link machine`,
    "tailscale",
  ],
  SettingsNotifications: [
    msg({ context: "settings search keyword" })`push`,
    msg({ context: "settings search keyword" })`alerts`,
    msg({ context: "settings search keyword" })`live activity`,
    msg({ context: "settings search keyword" })`agent activity`,
  ],
  bars: [
    msg("Appearance"),
    msg({ context: "settings search keyword" })`show usage consumed`,
    msg({ context: "settings search keyword" })`usage limits`,
    msg({ context: "settings search keyword" })`usage bars`,
    msg({ context: "settings search keyword" })`bar direction`,
    msg({ context: "settings search keyword" })`used`,
    msg({ context: "settings search keyword" })`remaining`,
    msg({ context: "settings search keyword" })`quota`,
    msg({ context: "settings search keyword" })`percent`,
  ],
  themes: [
    "One UI",
    "Material",
    msg({ context: "navigation bar style" })`Navigation`,
    msg("Appearance"),
    msg({ context: "settings search keyword" })`theme`,
    msg({ context: "settings search keyword" })`dark mode`,
    msg({ context: "settings search keyword" })`light mode`,
    msg({ context: "settings search keyword" })`colors`,
  ],
  text: [
    msg({ context: "settings row for the app typeface" })`Font`,
    msg({
      context: "settings row for the typeface of code, diffs, and the terminal",
    })`Monospace font`,
    msg("Render math"),
    msg("Appearance"),
    msg({ context: "settings search keyword" })`font size`,
    msg({ context: "settings search keyword" })`text size`,
    msg({ context: "settings search keyword" })`math`,
  ],
  code: [
    msg("Appearance"),
    msg({ context: "settings search keyword" })`code`,
    msg({ context: "settings search keyword" })`diffs`,
    msg({ context: "settings search keyword" })`word break`,
    msg({ context: "settings search keyword" })`font size`,
  ],
  terminal: [
    msg("Appearance"),
    msg({ context: "settings search keyword" })`terminal`,
    msg({ context: "settings search keyword" })`font size`,
  ],
  tools: [
    msg("Appearance"),
    msg({ context: "settings search keyword" })`tool calls in chat`,
    msg({ context: "settings search keyword" })`hide tool calls`,
    msg({ context: "settings search keyword" })`commands edits searches`,
    msg({ context: "settings search keyword" })`work log`,
    msg({ context: "settings search keyword" })`zen`,
    msg({ context: "settings search keyword" })`final answers only`,
  ],
  SettingsThreadRows: [
    msg("Swipe actions"),
    msg("Full swipe"),
    msg({ context: "settings search keyword" })`thread list`,
    msg({ context: "settings search keyword" })`customize`,
    msg({ context: "settings search keyword" })`layout`,
    msg({ context: "settings search keyword" })`sidebar`,
    msg({ context: "settings search keyword" })`card`,
    msg({ context: "settings search keyword" })`branch`,
    msg({ context: "settings search keyword" })`worktree`,
    msg({ context: "settings search keyword" })`project name`,
    msg({ context: "settings search keyword" })`environment`,
    msg({ context: "settings search keyword" })`machine`,
    msg({ context: "settings search keyword" })`pull request`,
    msg({ context: "settings search keyword" })`issues`,
    msg({ context: "settings search keyword" })`provider`,
    msg({ context: "settings search keyword" })`agents`,
    msg({ context: "settings search keyword" })`subagents`,
    msg({ context: "settings search keyword" })`spacer`,
    msg({ context: "settings search keyword" })`hide`,
    msg({ context: "settings search keyword" })`row height`,
  ],
  SettingsNavigation: [
    msg({ context: "settings search keyword" })`tabs`,
    msg({ context: "settings search keyword" })`tab order`,
    msg({ context: "settings search keyword" })`reorder`,
    msg({ context: "settings search keyword" })`hide tabs`,
  ],
  SettingsKeyboard: [
    msg({ context: "settings search keyword" })`return key`,
    msg({ context: "settings search keyword" })`send message`,
    msg({ context: "settings search keyword" })`new line`,
    msg({ context: "settings search keyword" })`hardware keyboard`,
  ],
  SettingsVoice: [
    msg("Raw audio"),
    msg({ context: "settings search keyword" })`microphone`,
    msg({ context: "settings search keyword" })`dictation`,
    msg({ context: "settings search keyword" })`transcription`,
    msg({ context: "settings search keyword" })`transcribe on`,
    msg({ context: "settings search keyword" })`transcription model`,
    msg({ context: "settings search keyword" })`this device`,
    msg({ context: "settings search keyword" })`environment`,
    msg({ context: "settings search keyword" })`on-device`,
    msg({ context: "settings search keyword" })`audio input`,
    msg({ context: "settings search keyword" })`preferred microphone`,
    msg({ context: "settings search keyword" })`microphone order`,
    msg({ context: "settings search keyword" })`bluetooth`,
    msg({ context: "settings search keyword" })`read aloud`,
    msg({ context: "settings search keyword" })`text to speech`,
    msg({ context: "settings search keyword" })`speech provider`,
  ],
  SettingsBots: [
    msg({ context: "settings search keyword" })`bot`,
    msg({ context: "settings search keyword" })`memory`,
  ],
  SettingsKinocode: [
    msg({ context: "settings search keyword" })`kinocode`,
    msg({ context: "settings search keyword" })`token`,
    msg({ context: "settings search keyword" })`multiplier`,
    msg({ context: "settings search keyword" })`quota`,
  ],
  SettingsScheduledTasks: [
    msg({ context: "settings search keyword" })`automations`,
    msg({ context: "settings search keyword" })`schedule`,
    "cron",
    msg({ context: "settings search keyword" })`recurring`,
    msg({ context: "settings search keyword" })`webhook`,
  ],
  SettingsProjectOverview: [
    msg({ context: "settings search keyword" })`project`,
    msg({ context: "settings search keyword" })`overview`,
    msg({ context: "settings search keyword" })`checkouts`,
    msg({ context: "settings search keyword" })`delete project`,
    msg({ context: "settings search keyword" })`pin`,
    msg({ context: "settings search keyword" })`pinned projects`,
  ],
  SettingsLanguage: [
    msg({ context: "settings search keyword" })`language`,
    msg({ context: "settings search keyword" })`locale`,
    msg({ context: "settings search keyword" })`translation`,
    msg({ context: "settings search keyword" })`english`,
  ],
  SettingsOrganization: [
    msg("General"),
    msg({ context: "settings search keyword" })`language`,
    msg({ context: "settings search keyword" })`locale`,
    msg({ context: "settings search keyword" })`translation`,
    msg({ context: "settings search keyword" })`english`,
    msg({ context: "settings search keyword" })`project grouping`,
    msg({ context: "settings search keyword" })`group projects`,
    msg({ context: "settings search keyword" })`organization`,
    msg({ context: "settings search keyword" })`sidebar`,
    msg({ context: "settings search keyword" })`working section`,
    msg({ context: "settings search keyword" })`section colors`,
    msg({ context: "settings search keyword" })`new threads`,
    msg({ context: "settings search keyword" })`last project`,
  ],
  SettingsFallbackModel: [
    msg("Fallback model"),
    msg({ context: "settings search keyword" })`provider fallback`,
  ],
  defaults: [
    msg("Default environment"),
    msg("Threads"),
    msg({ context: "settings search keyword" })`new threads`,
    msg({ context: "settings search keyword" })`default workspace`,
    msg({ context: "settings search keyword" })`default permissions`,
    msg({ context: "settings search keyword" })`thread behavior`,
  ],
  streaming: [msg("Threads"), msg({ context: "settings search keyword" })`response streaming`],
  access: [
    msg("Desktop automation"),
    msg("Agent browser access"),
    msg("Threads"),
    msg({ context: "settings search keyword" })`access`,
    msg({ context: "settings search keyword" })`preview browser`,
    msg({ context: "settings search keyword" })`browser access`,
    msg({ context: "settings search keyword" })`external code mcp`,
    msg({ context: "settings search keyword" })`pause writes`,
    msg({ context: "settings search keyword" })`mcp hub`,
    "stdio",
  ],
  settlement: [
    msg("Auto-settle merged threads"),
    msg("Auto-settle closed threads"),
    msg("Auto-settle inactive threads"),
    msg("Inactive days"),
    msg("Threads"),
    msg({ context: "settings search keyword" })`auto-settle`,
    msg({ context: "settings search keyword" })`settle`,
  ],
  suggestions: [
    msg("Claude Codex"),
    msg("Maximum suggestions"),
    msg("With reply"),
    msg("Separate request"),
  ],
  cloudStorage: [msg("Google Drive OneDrive Dropbox iCloud Drive")],
  google: [
    msg("Google accounts"),
    msg("Gemini Web"),
    msg("GeminiDock"),
    msg("Gemini app Windows Mac Gemini Task"),
    msg("Connected folders"),
    msg("Colab Google Cloud API"),
  ],
  models: [
    msg("AI"),
    msg("Review guides"),
    msg("Thread title instructions"),
    msg("Auxiliary model"),
  ],
  automation: [
    msg("Git"),
    msg("Run workflows"),
    msg("Compact idle threads"),
    msg("Provider health checks"),
  ],
  gitAdvanced: [
    msg("Git PR"),
    msg("Worktrees"),
    msg("Merge method"),
    msg("Automatic worktree cleanup"),
  ],
  connections: [
    msg("MCP E2EE"),
    msg("Agent device access"),
    msg("Device hub"),
    msg("Guest sharing"),
    msg("Preview tunnel"),
  ],
  hostSpeech: [msg("GPU CPU"), msg("Speech dictionary")],
  limits: [
    msg("Spend limits"),
    msg("Resume after usage limits"),
    msg("Snooze until limits reset"),
    msg("Per-session limit ($ USD)"),
    msg("Per-day limit ($ USD)"),
    msg("Per-month limit ($ USD)"),
    msg("Threads"),
    msg({ context: "settings search keyword" })`snooze`,
    msg({ context: "settings search keyword" })`usage limits`,
    msg({ context: "settings search keyword" })`auto-resume`,
  ],
  SettingsFollowUp: [
    msg({ context: "settings search keyword" })`follow-ups`,
    msg({ context: "settings search keyword" })`queue`,
    msg({ context: "settings search keyword" })`steer`,
    msg({ context: "settings search keyword" })`while the agent is running`,
    msg({ context: "settings search keyword" })`attachments`,
    msg({ context: "settings search keyword" })`resize image attachments`,
    msg({ context: "settings search keyword" })`image resizing`,
    msg({ context: "settings search keyword" })`downscale`,
    msg({ context: "settings search keyword" })`2000px`,
    msg({ context: "settings search keyword" })`full resolution`,
    msg({ context: "settings search keyword" })`original size`,
    msg({ context: "settings search keyword" })`haptics`,
    msg({ context: "settings search keyword" })`streaming haptics`,
    msg({ context: "settings search keyword" })`vibration`,
    msg({ context: "settings search keyword" })`vibrate`,
    msg({ context: "settings search keyword" })`quick prompts`,
  ],
  SettingsQuickPrompts: [
    msg({ context: "settings search keyword" })`quick prompts`,
    msg({ context: "settings search keyword" })`prompts`,
    msg({ context: "settings search keyword" })`presets`,
  ],
  SettingsArchive: [
    msg({ context: "settings search keyword" })`archive`,
    msg({ context: "settings search keyword" })`archived`,
    msg({ context: "settings search keyword" })`restore`,
    msg({ context: "settings search keyword" })`unarchive`,
  ],
  SettingsProviderAccounts: [
    msg({ context: "settings search keyword" })`provider accounts`,
    msg("Fallback model"),
    msg({ context: "settings search keyword" })`provider fallback`,
    msg({ context: "settings search keyword" })`secondary provider`,
    "codex",
    "claude",
    "cursor",
    "opencode",
    "mistral",
    "opendesign",
    msg({ context: "settings search keyword" })`sign in`,
    msg({ context: "settings search keyword" })`login`,
    msg({ context: "settings search keyword" })`auth`,
  ],
  SettingsEnvironmentSourceControl: [
    "git",
    msg({ context: "settings search keyword" })`pull requests`,
    msg({ context: "settings search keyword" })`co-authors`,
    msg({ context: "settings search keyword" })`agent credits`,
    msg({ context: "settings search keyword" })`default branch`,
    msg({ context: "settings search keyword" })`automatically pull`,
    msg({ context: "settings search keyword" })`clone into host folders`,
    "ghq",
  ],
  SettingsWorktrees: [
    msg({ context: "settings search keyword" })`worktree`,
    msg({ context: "settings search keyword" })`branch naming`,
    msg({ context: "settings search keyword" })`branch prefix`,
    msg({ context: "settings search keyword" })`submodules`,
    msg({ context: "settings search keyword" })`start from remote`,
  ],
  SettingsExternalMcp: [
    msg("External Code MCP"),
    msg("One-time approval code"),
    msg("Use in another app (MCP)"),
    "mcp",
    "gemini",
    "claude",
    "chatgpt",
    msg({ context: "settings search keyword" })`external app`,
    msg({ context: "settings search keyword" })`connect`,
    msg({ context: "settings search keyword" })`public mcp url`,
  ],
  folders: [
    msg("Labs"),
    msg({ context: "settings search keyword" })`beta`,
    msg({ context: "settings search keyword" })`boring sidebar`,
    msg({ context: "settings search keyword" })`group by project`,
    msg({ context: "settings search keyword" })`project folders`,
  ],
  groups: [msg("Labs"), msg({ context: "settings search keyword" })`beta`],
  checkout: [
    msg("Labs"),
    msg({ context: "settings search keyword" })`beta`,
    msg({ context: "settings search keyword" })`fast worktree checkout`,
    msg({ context: "settings search keyword" })`clone cache`,
  ],
  compaction: [
    msg("Labs"),
    msg({ context: "settings search keyword" })`beta`,
    msg({ context: "settings search keyword" })`background compaction`,
  ],
  feedback: [
    msg("Labs"),
    msg({ context: "settings search keyword" })`beta`,
    msg({ context: "settings search keyword" })`agent feedback`,
  ],
  SettingsEnvironmentMaintenance: [
    msg("Keep awake while agents work"),
    msg("Check provider updates"),
    msg("Continue after restart"),
    msg("Stop the computer from sleeping while agents work. Closing a laptop lid still sleeps it."),
    msg({ context: "settings search keyword" })`updates`,
    msg({ context: "settings search keyword" })`provider updates`,
    msg({ context: "settings search keyword" })`restart`,
    msg({ context: "settings search keyword" })`manage environments`,
  ],
  SettingsAbout: [
    msg({ context: "settings search keyword" })`version`,
    msg({ context: "settings search keyword" })`diagnostics`,
    msg({ context: "settings search keyword" })`client storage`,
    msg({ context: "settings search keyword" })`cache`,
    msg({ context: "settings search keyword" })`legal`,
    msg({ context: "settings search keyword" })`privacy`,
    msg({ context: "settings search keyword" })`terms`,
    msg({ context: "settings search keyword" })`open source licenses`,
  ],
} satisfies Partial<
  Record<SettingsPageTarget | SettingsTopic | "account", readonly (string | Msg)[]>
>;
const termsById = new Map<string, readonly (string | Msg)[]>(Object.entries(SETTINGS_SEARCH_TERMS));
for (const { mobile, title } of settingsShortcuts)
  termsById.set(mobile, [title, ...(termsById.get(mobile) ?? [])]);

for (const [id, { page, title }] of Object.entries(topics)) {
  const terms = [title, ...(termsById.get(id) ?? [])];
  termsById.set(id, terms);
  termsById.set(page, [...(termsById.get(page) ?? []), ...terms]);
}
export interface SettingsSearchRow {
  readonly id: string;
  readonly label: string;
}

export interface SettingsSearchSection<Row extends SettingsSearchRow> {
  readonly title?: string;
  readonly rows: readonly Row[];
}

/**
 * Keeps the rows whose label, section, or page contents match `query`, in list order, and drops
 * sections left empty. Matching is the command palette's, so both searches agree.
 */
export function filterSettingsSections<
  Row extends SettingsSearchRow,
  Section extends SettingsSearchSection<Row>,
>(
  sections: readonly Section[],
  query: string,
  resolve: (term: string | Msg) => string = m,
): Section[] {
  const normalizedQuery = foldSearchQuery(query.normalize("NFKC"));
  const rows = sections.flatMap((section) =>
    section.rows.map((row) => ({ row, section: section.title })),
  );
  const matched = normalizedQuery
    ? new Set(
        rankSearchItems(rows, ({ row, section }, options) =>
          scoreSearchTerms(
            normalizedQuery,
            [
              row.label,
              ...(section ? [section] : []),
              ...(termsById.get(row.id) ?? []).flatMap((term) => [resolve(term), mSource(term)]),
            ],
            options,
          ),
        ).map(({ item }) => item.row),
      )
    : null;
  return sections.flatMap((section) => {
    const kept = matched ? section.rows.filter((row) => matched.has(row)) : section.rows;
    return kept.length ? [{ ...section, rows: kept }] : [];
  });
}
