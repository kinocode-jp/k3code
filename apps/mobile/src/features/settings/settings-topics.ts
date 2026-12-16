import { msg } from "gt-react-native";
import type { SettingsPageTarget } from "./components/settings-page-targets";
export const topics = {
  themes: { page: "SettingsAppearance", title: msg("Themes") },
  text: { page: "SettingsAppearance", title: msg("Text size") },
  terminal: {
    page: "SettingsAppearance",
    title: msg({ context: "settings section for the terminal" })`Terminal`,
  },
  code: { page: "SettingsAppearance", title: msg("Code & Diffs") },
  tools: { page: "SettingsAppearance", title: msg("Tool calls in chat") },
  bars: { page: "SettingsAppearance", title: msg("Show usage consumed") },
  defaults: { page: "SettingsThreads", title: msg("New threads") },
  streaming: { page: "SettingsThreads", title: msg("Response streaming") },
  access: { page: "SettingsThreads", title: msg("Agent permissions") },
  limits: { page: "SettingsThreads", title: msg("Usage & budget") },
  settlement: { page: "SettingsThreads", title: msg("Auto-settle") },
  folders: { page: "SettingsLabs", title: msg("Boring sidebar (group by project)") },
  groups: { page: "SettingsLabs", title: msg("Thread groups") },
  checkout: { page: "SettingsLabs", title: msg("Fast worktree checkout") },
  compaction: { page: "SettingsLabs", title: msg("Background compaction") },
  feedback: { page: "SettingsLabs", title: msg("Agent feedback") },
} as const satisfies Record<
  string,
  { page: SettingsPageTarget; title: import("gt-react-native").Msg | string }
>;
export type SettingsTopic = keyof typeof topics;
export type TopicScreenProps = {
  readonly route?: { readonly params?: { readonly topic?: SettingsTopic } };
};
export function settingsRowId(
  route: { readonly name: string; readonly params?: object | undefined } | undefined,
) {
  return route ? (readTopic(route.params, route.name) ?? route.name) : null;
}

export function readTopic(params: object | undefined, page: string) {
  if (
    !params ||
    !("topic" in params) ||
    typeof params.topic !== "string" ||
    !Object.hasOwn(topics, params.topic)
  )
    return undefined;
  const topic = params.topic as SettingsTopic;
  return topics[topic].page === page ? topic : undefined;
}
