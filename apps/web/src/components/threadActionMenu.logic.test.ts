import { describe, expect, it } from "vite-plus/test";

import type { ContextMenuItem } from "@t3tools/contracts";

import {
  buildSidebarThreadMenuItems,
  buildThreadActionMenuItems,
  type ThreadActionMenuState,
} from "./threadActionMenu.logic";

const baseState: ThreadActionMenuState = {
  canOperate: true,
  branch: null,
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
            "auto-settle:enabled",
            "auto-settle:disabled",
            "archive",
            "delete",
          ]
        : [
            "pin",
            "settle",
            "snooze:hour",
            "snooze:custom",
            "rename",
            "regenerate-title",
            "auto-settle:enabled",
            "auto-settle:disabled",
            "archive",
            "delete",
          ];
      expect(items.filter((item) => item.disabled).map((item) => item.id)).toEqual(expected);
      expect(items.every((item) => !item.children)).toBe(true);
    },
  );

  it("disables archive, moving and turning into a project while the thread is running", () => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      isRunning: true,
      canTurnIntoProject: true,
      canContinueElsewhere: true,
    });
    expect(items.find((item) => item.id === "archive")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "turn-into-project")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "continue-elsewhere")?.disabled).toBe(true);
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
      expect(ids.includes("hand-off-model")).toBe(offered);
    },
  );

  it("disables continuing in a new thread without permission", () => {
    const items = buildThreadActionMenuItems({ ...baseState, canOperate: false, canHandOff: true });
    expect(items.find((item) => item.id === "hand-off")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "hand-off-model")?.disabled).toBe(true);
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

describe("buildSidebarThreadMenuItems", () => {
  it("keeps guest sharing, copying and triage open to read-only clients", () => {
    const items = buildSidebarThreadMenuItems({
      ...baseState,
      canOperate: false,
      canTriage: true,
      grouped: false,
      branch: "main",
      canShareWithGuest: true,
      canContinueElsewhere: true,
      canMoveWorkspace: true,
      confirmsDelete: true,
    });
    const disabled = (list: ReadonlyArray<ContextMenuItem>): string[] =>
      list.flatMap((item) => [
        ...(item.disabled ? [item.id] : []),
        ...disabled(item.children ?? []),
      ]);
    expect(disabled(items)).toEqual([
      "pin",
      "rename",
      "regenerate-title",
      "group",
      "move-workspace",
      "continue-elsewhere",
      "auto-settle",
      "auto-settle:enabled",
      "auto-settle:disabled",
      "archive",
      "delete",
    ]);
  });
});
