import { describe, expect, it } from "vite-plus/test";
import {
  DEFAULT_HIDDEN_NAVIGATION_TABS,
  moveBottomBarTab,
  resolveHiddenNavigationTabs,
  toggleNavigationTabVisibility,
  visibleBottomBarTabs,
} from "./navigation-tab-order";

describe("navigation tab order", () => {
  it("shows four default tabs in the bottom bar and hides extra candidates by default", () => {
    expect(visibleBottomBarTabs(undefined, undefined)).toEqual([
      "threads",
      "bots",
      "usage",
      "settings",
    ]);
    expect(resolveHiddenNavigationTabs(undefined)).toEqual(DEFAULT_HIDDEN_NAVIGATION_TABS);
  });

  it("allows enabling more than four tabs including pull requests and issues independently", () => {
    const withPulls = toggleNavigationTabVisibility(undefined, "pullRequests");
    const withPullsAndIssues = toggleNavigationTabVisibility(withPulls, "issues");
    expect(visibleBottomBarTabs(undefined, withPullsAndIssues)).toEqual([
      "threads",
      "bots",
      "usage",
      "settings",
      "pullRequests",
      "issues",
    ]);
  });

  it("allows reordering settings anywhere while never hiding settings", () => {
    const moved = moveBottomBarTab(undefined, "settings", 0);
    expect(visibleBottomBarTabs(moved, ["settings", ...DEFAULT_HIDDEN_NAVIGATION_TABS])).toEqual([
      "settings",
      "threads",
      "bots",
      "usage",
    ]);
  });
});
