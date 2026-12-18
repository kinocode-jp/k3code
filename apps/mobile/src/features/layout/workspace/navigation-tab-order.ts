import { msg, type Msg } from "gt-react-native";

export const NAVIGATION_TAB_ORDER = [
  "threads",
  "bots",
  "usage",
  "pullRequests",
  "issues",
  "scheduledTasks",
  "workflows",
  "projects",
  "environments",
  "archive",
] as const;
export type NavigationTab = (typeof NAVIGATION_TAB_ORDER)[number];
export type BottomBarTab = NavigationTab | "settings";

export const DEFAULT_BOTTOM_BAR_TAB_ORDER: readonly BottomBarTab[] = [
  "threads",
  "bots",
  "usage",
  "settings",
  "pullRequests",
  "issues",
  "scheduledTasks",
  "workflows",
  "projects",
  "environments",
  "archive",
] as const;

export const DEFAULT_HIDDEN_NAVIGATION_TABS: readonly NavigationTab[] = [
  "pullRequests",
  "issues",
  "scheduledTasks",
  "workflows",
  "projects",
  "environments",
  "archive",
] as const;

const SHARED_SLOT_TABS = ["pullRequests", "issues"] as const;
export type SharedSlotTab = (typeof SHARED_SLOT_TABS)[number];

export function isSharedSlotTab(value: unknown): value is SharedSlotTab {
  return SHARED_SLOT_TABS.some((tab) => tab === value);
}

/**
 * Pull requests and issues share one slot in the tab bar. The open one holds it, or else the one
 * opened last; this returns the other, which the bar leaves out.
 */
export function sharedSlotAbsentee(
  selected: NavigationTab,
  last: unknown,
  hidden: readonly unknown[] = [],
): SharedSlotTab {
  let holder = isSharedSlotTab(selected) ? selected : last === "issues" ? last : "pullRequests";
  if (hidden.includes(holder)) holder = holder === "issues" ? "pullRequests" : "issues";
  return holder === "issues" ? "pullRequests" : "issues";
}

export function effectiveHiddenNavigationTabs(
  saved: readonly unknown[] | undefined,
  _selected?: NavigationTab,
  _last?: unknown,
) {
  return resolveHiddenNavigationTabs(saved);
}

export function navigationCustomizationAvailable(
  registeredSections: number = NAVIGATION_TAB_ORDER.length,
) {
  return registeredSections > 4;
}

export const NAVIGATION_TAB_LABELS: Readonly<Record<NavigationTab, string | Msg>> = {
  threads: msg({ context: "navigation tab, list of chat threads" })`Threads`,
  pullRequests: msg({ context: "navigation tab, pull requests" })`Pulls`,
  issues: msg({ context: "navigation tab, issues from an issue tracker" })`Issues`,
  workflows: msg({ context: "navigation tab, durable workflow runs" })`Workflows`,
  usage: msg({ context: "navigation tab, provider usage limits" })`Usage`,
  bots: msg({ context: "navigation tab, messaging bots" })`Bots`,
  scheduledTasks: msg({ context: "navigation tab, scheduled tasks" })`Schedules`,
  projects: msg({ context: "navigation tab, projects" })`Projects`,
  environments: msg({ context: "navigation tab, environments" })`Envs`,
  archive: msg({ context: "navigation tab, archived threads" })`Archive`,
};

export const BOTTOM_BAR_TAB_LABELS: Readonly<Record<BottomBarTab, string | Msg>> = {
  ...NAVIGATION_TAB_LABELS,
  settings: msg("Settings"),
};

function isNavigationTab(value: unknown): value is NavigationTab {
  return NAVIGATION_TAB_ORDER.some((tab) => tab === value);
}

function isBottomBarTab(value: unknown): value is BottomBarTab {
  return value === "settings" || isNavigationTab(value);
}

/** Complete older preferences without losing their order or retaining removed sections. */
export function resolveNavigationTabOrder(saved?: readonly unknown[]): readonly NavigationTab[] {
  if (!saved?.length) return NAVIGATION_TAB_ORDER;
  return [...new Set([...saved.filter(isNavigationTab), ...NAVIGATION_TAB_ORDER])];
}

export function resolveBottomBarTabOrder(saved?: readonly unknown[]): readonly BottomBarTab[] {
  if (!saved?.length) return DEFAULT_BOTTOM_BAR_TAB_ORDER;
  return [...new Set([...saved.filter(isBottomBarTab), ...DEFAULT_BOTTOM_BAR_TAB_ORDER])];
}

export function moveNavigationTab(
  saved: readonly unknown[] | undefined,
  tab: NavigationTab,
  position: number,
): readonly NavigationTab[] {
  const order = [...resolveNavigationTabOrder(saved)];
  const from = order.indexOf(tab);
  const to = Math.max(0, Math.min(order.length - 1, position));
  order.splice(from, 1);
  order.splice(to, 0, tab);
  return order;
}

export function moveBottomBarTab(
  saved: readonly unknown[] | undefined,
  tab: BottomBarTab,
  position: number,
): readonly BottomBarTab[] {
  const order = [...resolveBottomBarTabOrder(saved)];
  const from = order.indexOf(tab);
  const to = Math.max(0, Math.min(order.length - 1, position));
  order.splice(from, 1);
  order.splice(to, 0, tab);
  return order;
}

export function resolveHiddenNavigationTabs(saved?: readonly unknown[]): readonly NavigationTab[] {
  if (saved === undefined) return DEFAULT_HIDDEN_NAVIGATION_TABS;
  return [...new Set(saved.filter(isNavigationTab))];
}

export function toggleNavigationTabVisibility(
  saved: readonly unknown[] | undefined,
  tab: NavigationTab,
) {
  const hidden = resolveHiddenNavigationTabs(saved);
  return hidden.includes(tab) ? hidden.filter((candidate) => candidate !== tab) : [...hidden, tab];
}

export function enabledNavigationTabs(saved?: readonly unknown[], hidden?: readonly unknown[]) {
  const excluded = resolveHiddenNavigationTabs(hidden);
  return resolveNavigationTabOrder(saved).filter((tab) => !excluded.includes(tab));
}

export function visibleBottomBarTabs(saved?: readonly unknown[], hidden?: readonly unknown[]) {
  const excluded = resolveHiddenNavigationTabs(hidden);
  return resolveBottomBarTabOrder(saved).filter(
    (tab) => tab === "settings" || !excluded.includes(tab),
  );
}

export function visibleNavigationTabs(
  saved?: readonly unknown[],
  hidden?: readonly unknown[],
  capacity = 4,
) {
  return enabledNavigationTabs(saved, hidden).slice(0, capacity);
}

export function overflowNavigationTabs(saved?: readonly unknown[], hidden?: readonly unknown[]) {
  return enabledNavigationTabs(saved, hidden).slice(4);
}

export function selectedNavigationTab(
  saved: readonly unknown[] | undefined,
  selected: NavigationTab,
  settingsOpen: boolean,
  hidden?: readonly unknown[],
  capacity = 4,
): NavigationTab | "settings" {
  return settingsOpen || !visibleNavigationTabs(saved, hidden, capacity).includes(selected)
    ? "settings"
    : selected;
}

export function resolveSelectedNavigationTab(
  saved: readonly unknown[] | undefined,
  hidden: readonly unknown[] | undefined,
  selected: NavigationTab,
) {
  const enabled = enabledNavigationTabs(saved, hidden);
  return enabled.includes(selected) ? selected : enabled[0];
}
