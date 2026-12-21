import { settingsCategories as directory } from "@t3tools/shared/settingsDirectory";
import type { SettingsSearchItemId, SettingsSearchItem } from "./settingsSearch";

export const settingsCategories = directory satisfies readonly {
  id: string;
  title: string;
  topics: readonly { title: string; items: readonly SettingsSearchItemId[] }[];
}[];
export type SettingsCategory = (typeof settingsCategories)[number];

const byItem = new Map<
  string,
  { category: SettingsCategory; topic: SettingsCategory["topics"][number] }
>();
for (const category of settingsCategories)
  for (const topic of category.topics)
    for (const id of topic.items) byItem.set(id, { category, topic });
export function settingGroup(id: string) {
  return byItem.get(
    id.startsWith("keybinding-")
      ? "keybindings"
      : id.startsWith("source-control-host-")
        ? "source-control"
        : id,
  );
}
export function settingLocation(item: SettingsSearchItem) {
  return settingGroup(item.id) ?? settingGroup(item.targetId ?? "");
}
export function directoryCategory(anchor: string) {
  return settingsCategories.find((c) => "browse-" + c.id === anchor);
}
