import { describe, expect, it } from "vite-plus/test";

import { buildThreadActionMenuItems, type ThreadActionMenuState } from "./threadActionMenu.logic";

const baseState: ThreadActionMenuState = {
  canOperate: true,
  branch: null,
  projectFilter: null,
  isPinned: false,
  isSettled: false,
  autoSettleEnabled: true,
  isSnoozed: false,
  canSnoozeNow: true,
  isRegeneratingTitle: false,
  isRunning: false,
  hasCompletedRun: true,
  supports: {
    settlement: true,
    autoSettleOptOut: true,
    snooze: true,
    pinning: true,
    titleRegeneration: true,
  },
  snoozePresets: [
    { id: "hour", label: "In 1 hour", whenLabel: "3:00 PM", snoozedUntil: "2026-08-07T15:00:00Z" },
  ],
};

describe("buildThreadActionMenuItems", () => {
  it.each([false, true])(
    "disables both lifecycle directions without permission (reversed: %s)",
    (reversed) => {
      const items = buildThreadActionMenuItems({
        ...baseState,
        canOperate: false,
        isPinned: reversed,
        isSettled: reversed,
        isSnoozed: reversed,
      });
      const expected = reversed
        ? [
            "unpin",
            "unsettle",
            "unsnooze",
            "rename",
            "regenerate-title",
            "auto-settle",
            "archive",
            "delete",
          ]
        : [
            "pin",
            "settle",
            "snooze",
            "rename",
            "regenerate-title",
            "auto-settle",
            "archive",
            "delete",
          ];
      expect(items.filter((item) => item.disabled).map((item) => item.id)).toEqual(expected);
      expect(
        items.find((item) => item.id === "snooze")?.children?.every((child) => child.disabled) ??
          true,
      ).toBe(true);
    },
  );

  it("disables archive and turning into a project while the thread is running", () => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      isRunning: true,
      canTurnIntoProject: true,
    });
    expect(items.find((item) => item.id === "archive")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "turn-into-project")?.disabled).toBe(true);
  });

  it.each([
    ["while the thread is running", { isRunning: true }],
    ["before any run has completed", { hasCompletedRun: false }],
  ])("omits mark unread %s", (_, overrides) => {
    const items = buildThreadActionMenuItems({ ...baseState, ...overrides });
    expect(items.map((item) => item.id)).not.toContain("mark-unread");
  });

  it("disables only rename where no inline title editor exists", () => {
    const items = buildThreadActionMenuItems({ ...baseState, canRename: false });
    expect(items.filter((item) => item.disabled).map((item) => item.id)).toEqual(["rename"]);
  });

  it.each([
    { canHandOff: true, hasCompletedRun: true, offered: true },
    { canHandOff: true, hasCompletedRun: false, offered: false },
    { canHandOff: false, hasCompletedRun: true, offered: false },
  ])(
    "offers continuing in a new thread only with server support and a finished run: %o",
    ({ canHandOff, hasCompletedRun, offered }) => {
      const ids = buildThreadActionMenuItems({ ...baseState, canHandOff, hasCompletedRun }).map(
        (item) => item.id,
      );
      expect(ids.includes("hand-off")).toBe(offered);
    },
  );

  it("disables continuing in a new thread without permission", () => {
    const items = buildThreadActionMenuItems({ ...baseState, canOperate: false, canHandOff: true });
    expect(items.find((item) => item.id === "hand-off")?.disabled).toBe(true);
  });

  it("offers split-pane actions when enabled and keeps them enabled for read-only clients", () => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      canOperate: false,
      canOpenInSplit: true,
    });
    const splitRight = items.find((item) => item.id === "open-in-split-right");
    const splitDown = items.find((item) => item.id === "open-in-split-down");
    expect(splitRight?.disabled).toBeUndefined();
    expect(splitDown?.disabled).toBeUndefined();
  });
});
