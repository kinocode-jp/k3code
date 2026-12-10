import { useAtomValue } from "@effect/atom-react";
import { msg } from "gt-react-native";
import { AsyncResult } from "effect/reactivity";
import { Platform } from "react-native";
import {
  BOTTOM_BAR_TAB_LABELS,
  NAVIGATION_TAB_LABELS,
  effectiveHiddenNavigationTabs,
  enabledNavigationTabs,
  resolveBottomBarTabOrder,
  visibleBottomBarTabs,
  type BottomBarTab,
  type NavigationTab,
} from "./navigation-tab-order";
import type { AppSymbolName } from "../../../components/ui/AppSymbol";
import { mobilePreferencesAtom } from "../../../state/preferences";
import { PullRequestGlyph } from "../../pull-requests/pullRequestGlyphs";
import { useWorkspaceTabsSelector } from "./WorkspaceTabsContext";
import { resolveWorkspaceTabOrder } from "./workspace-tabs-state";

export const WORKSPACE_TAB_LABELS = {
  ...NAVIGATION_TAB_LABELS,
  ...(Platform.OS === "ios"
    ? {
        threads: msg({ context: "navigation tab, list of chat threads" })`Chats`,
        pullRequests: msg({ context: "navigation tab, pull requests" })`PRs`,
      }
    : {}),
};

export const WORKSPACE_BOTTOM_BAR_LABELS = {
  ...BOTTOM_BAR_TAB_LABELS,
  ...WORKSPACE_TAB_LABELS,
};

export const NAVIGATION_TAB_ICONS = {
  threads: "text.bubble",
  pullRequests: PullRequestGlyph.pullRequest,
  issues: "git.issue",
  workflows: "point.3.connected.trianglepath.dotted",
  usage: "chart.bar.xaxis",
  bots: "robot",
  scheduledTasks: "clock",
  projects: "folder",
  environments: "desktopcomputer",
  archive: "archivebox",
} as const satisfies Readonly<Record<NavigationTab, AppSymbolName>>;

export const BOTTOM_BAR_TAB_ICONS = {
  ...NAVIGATION_TAB_ICONS,
  settings: "gearshape",
} as const satisfies Readonly<Record<BottomBarTab, AppSymbolName>>;

export function useNavigationTabOrder() {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const saved = AsyncResult.isSuccess(preferences)
    ? preferences.value.navigationTabOrder
    : undefined;
  return resolveWorkspaceTabOrder(saved);
}

export function useBottomBarTabOrder() {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const saved = AsyncResult.isSuccess(preferences)
    ? preferences.value.navigationTabOrder
    : undefined;
  return resolveBottomBarTabOrder(saved);
}

export function useHiddenNavigationTabs() {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const selected = useWorkspaceTabsSelector((state) => state.selectedTab) ?? "threads";
  const saved = AsyncResult.isSuccess(preferences) ? preferences.value : undefined;
  return effectiveHiddenNavigationTabs(saved?.hiddenNavigationTabs, selected, saved?.sharedSlotTab);
}

export function useEnabledNavigationTabs() {
  const order = useNavigationTabOrder();
  const hidden = useHiddenNavigationTabs();
  return enabledNavigationTabs(order, hidden);
}

export function useVisibleBottomBarTabs() {
  const order = useBottomBarTabOrder();
  const hidden = useHiddenNavigationTabs();
  return visibleBottomBarTabs(order, hidden);
}
