import { describe, expect, it } from "vite-plus/test";

import { makeThreadShellFixture } from "../../../test-fixtures";
import {
  NO_WORKSPACE_TAB_BADGES,
  resolveWorkspaceTabBadges,
  tabBadgeLabel,
  workspaceTabBadge,
} from "./tab-badges";

const NOW = "2026-01-01T12:00:00.000Z";

function thread(overrides: Parameters<typeof makeThreadShellFixture>[0]) {
  return makeThreadShellFixture({
    lastVisitedAt: "2026-01-01T11:00:00.000Z",
    createdAt: "2026-01-01T11:30:00.000Z",
    updatedAt: "2026-01-01T11:30:00.000Z",
    ...overrides,
  });
}

describe("resolveWorkspaceTabBadges", () => {
  it("子の承認依頼が親の既読時刻より新しい間だけ数える", () => {
    const row = {
      ...thread({ pendingSubagentRequest: "approval", lastVisitedAt: NOW }),
      childRequestAt: Date.parse(NOW) + 1,
    };
    expect(resolveWorkspaceTabBadges([row], NOW).threads.count).toBe(1);
    expect(
      resolveWorkspaceTabBadges(
        [{ ...row, lastVisitedAt: new Date(row.childRequestAt).toISOString() }],
        NOW,
      ).threads.count,
    ).toBe(0);
  });

  it("counts an approval on its own tab and leaves the other empty", () => {
    const badges = resolveWorkspaceTabBadges([thread({ hasPendingApprovals: true })], NOW);

    expect(badges.threads).toEqual({ count: 1, attention: true });
    expect(badges.bots).toEqual({ count: 0, attention: false });
  });

  it("keeps bot threads off the threads tab", () => {
    const badges = resolveWorkspaceTabBadges(
      [
        thread({
          hasPendingApprovals: true,
          source: { tags: ["bot:bot-1"] } as never,
        }),
        thread({ id: "thread-2" as never, hasPendingUserInput: true }),
      ],
      NOW,
    );

    expect(badges.bots).toEqual({ count: 1, attention: true });
    expect(badges.threads).toEqual({ count: 1, attention: true });
  });

  it("routes untagged bot project threads only in their own environment", () => {
    const item = thread({ hasPendingApprovals: true });
    const keys = new Set([item.environmentId + ":" + item.projectId]);
    expect(resolveWorkspaceTabBadges([item], NOW, keys)).toEqual({
      bots: { count: 1, attention: true },
      threads: { count: 0, attention: false },
    });
    expect(
      resolveWorkspaceTabBadges([item], NOW, new Set(["other:" + item.projectId])).threads.count,
    ).toBe(1);
  });

  it("applies the same read and activity rules to bot threads", () => {
    const bot = thread({ source: { tags: ["bot:bot-1"] } as never, hasPendingUserInput: true });
    const read = { ...bot, lastVisitedAt: bot.updatedAt };
    const resumed = { ...read, updatedAt: NOW, hasPendingUserInput: false, remoteWorking: true };
    expect(resolveWorkspaceTabBadges([bot], NOW).bots.count).toBe(1);
    expect(resolveWorkspaceTabBadges([read], NOW).bots.count).toBe(0);
    expect(resolveWorkspaceTabBadges([resumed], NOW).bots.count).toBe(0);
    expect(resolveWorkspaceTabBadges([{ ...read, updatedAt: NOW }], NOW).bots.count).toBe(0);
    expect(resolveWorkspaceTabBadges([{ ...read, pendingUserInputAt: NOW }], NOW).bots.count).toBe(
      1,
    );
    expect(
      resolveWorkspaceTabBadges([{ ...bot, settledOverride: "settled" }], NOW).bots.count,
    ).toBe(0);
  });

  it("removes read requests and counts a later request on the same thread", () => {
    const approval = thread({ hasPendingApprovals: true });
    const question = thread({ id: "thread-question" as never, hasPendingUserInput: true });
    const read = { ...approval, lastVisitedAt: approval.updatedAt };
    expect(resolveWorkspaceTabBadges([approval, question], NOW).threads.count).toBe(2);
    expect(resolveWorkspaceTabBadges([read, question], NOW).threads.count).toBe(1);
    expect(resolveWorkspaceTabBadges([{ ...read, updatedAt: NOW }], NOW).threads.count).toBe(0);
    expect(
      resolveWorkspaceTabBadges(
        [{ ...question, lastVisitedAt: question.updatedAt, pendingUserInputAt: NOW }],
        NOW,
      ).threads.count,
    ).toBe(1);
  });

  it("clears finished threads when read, settled or working again", () => {
    const finished = thread({
      latestRun: {
        completedAt: "2026-01-01T11:30:00.000Z",
        status: "completed",
      } as never,
    });
    const running = thread({
      id: "thread-running" as never,
      lastVisitedAt: "2026-01-01T11:00:00.000Z",
      runtime: { status: "running", updatedAt: NOW } as never,
    });

    const badges = resolveWorkspaceTabBadges([finished, running], NOW);

    expect(badges.threads).toEqual({ count: 1, attention: true });
    expect(
      resolveWorkspaceTabBadges([{ ...finished, lastVisitedAt: NOW }], NOW).threads.count,
    ).toBe(0);
    expect(
      resolveWorkspaceTabBadges([{ ...finished, settledOverride: "settled" }], NOW).threads.count,
    ).toBe(0);
    expect(
      resolveWorkspaceTabBadges([{ ...finished, remoteWorking: true }], NOW).threads.count,
    ).toBe(0);
    expect(
      resolveWorkspaceTabBadges([{ ...finished, pendingSubagentRequest: "user_input" }], NOW)
        .threads.count,
    ).toBe(1);
  });

  it("行に未読が出ない会話は数えない", () => {
    const finished = { completedAt: "2026-01-01T11:30:00.000Z", status: "completed" };
    const interrupted = thread({ latestRun: { ...finished, status: "interrupted" } as never });
    const quiet = thread({
      latestRun: finished as never,
      source: { latestRunQuiet: true } as never,
    });
    const neverOpened = thread({ lastVisitedAt: null });

    expect(resolveWorkspaceTabBadges([interrupted, quiet, neverOpened], NOW)).toEqual(
      NO_WORKSPACE_TAB_BADGES,
    );
  });

  it("skips an archived or snoozed thread until it comes back", () => {
    const archived = thread({ archivedAt: NOW, hasPendingApprovals: true });
    const snoozed = thread({
      id: "thread-snoozed" as never,
      snoozedUntil: "2026-01-02T00:00:00.000Z",
    });

    expect(resolveWorkspaceTabBadges([archived, snoozed], NOW)).toEqual({
      threads: { count: 0, attention: false },
      bots: { count: 0, attention: false },
    });
  });

  it("still counts a snoozed thread that raises its hand", () => {
    const snoozed = thread({
      snoozedUntil: "2026-01-02T00:00:00.000Z",
      hasPendingApprovals: true,
    });

    expect(resolveWorkspaceTabBadges([snoozed], NOW).threads).toEqual({
      count: 1,
      attention: true,
    });
  });
});

describe("tabBadgeLabel", () => {
  it("draws nothing for an empty tab and caps a long count", () => {
    expect(tabBadgeLabel({ count: 0, attention: false })).toBeNull();
    expect(tabBadgeLabel({ count: 3, attention: true })).toBe("3");
    expect(tabBadgeLabel({ count: 120, attention: false })).toBe("99+");
  });
});

describe("workspaceTabBadge", () => {
  it("shows the update notice on Settings only while an update is available", () => {
    expect(workspaceTabBadge(NO_WORKSPACE_TAB_BADGES, "settings")).toBeNull();
    expect(workspaceTabBadge(NO_WORKSPACE_TAB_BADGES, "settings", true)).toEqual({
      count: 1,
      attention: true,
    });
    expect(workspaceTabBadge(NO_WORKSPACE_TAB_BADGES, "threads", true)).toEqual({
      count: 0,
      attention: false,
    });
  });
});
