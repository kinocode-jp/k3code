import { useLocation } from "@tanstack/react-router";
import {
  directoryCategory,
  settingsCategories,
  settingLocation,
  settingGroup,
} from "./settingsCatalog";
import { settingsItemAt, type SettingsSearchItemId, type SettingsPath } from "./settingsSearch";

declare module "@tanstack/react-router" {
  interface HistoryState {
    settingsAnchor?: { path: string; id: string };
  }
}
const defaults: Record<string, string> = {
  appearance: "theme",
  chat: "composer-rich-text",
  voice: "voice-microphone",
  diffs: "diff-layout",
  threads: "new-threads",
  general: "language",
  projects: "project-overview",
  browser: "browser-profiles",
  devices: "device-hub",
  tools: "mcp-servers",
  connections: "local-environment",
  access: "network-access",
  maintenance: "storage-delete-now",
  labs: "boring-sidebar",
  about: "app-version",
  archived: "archive",
  diagnostics: "diagnostics",
  "snap-shot": "snap-shot-enabled",
  kinocode: "kinocode-usage",
  secrets: "secret-providers",
  "open-source-licenses": "open-source-licenses",
};

export function useSettingsPage(pathname: string) {
  const anchor = useLocation({
    select: ({ hash, state, pathname: path }) =>
      path === pathname
        ? hash.replace(/^#/, "") ||
          (state.settingsAnchor?.path === path ? state.settingsAnchor.id : "")
        : "",
  });
  const item = anchor ? settingsItemAt(anchor) : undefined;
  const topic = item && item.to === pathname ? settingLocation(item) : undefined;
  const page = pathname.split("/")[2] ?? "";
  const changed = anchor === "browse-changed";
  const category =
    directoryCategory(anchor) ??
    topic?.category ??
    settingGroup(defaults[page] ?? page)?.category ??
    settingsCategories[0];
  const directory =
    pathname === "/settings/general" && (!anchor || !!directoryCategory(anchor) || changed);
  return { category, changed, directory, anchor, topic: topic?.topic };
}

export function useSettingsTopic(path: SettingsPath) {
  const { topic } = useSettingsPage(path);
  return (...ids: SettingsSearchItemId[]) =>
    !topic || ids.some((id) => settingGroup(id)?.topic === topic);
}
