import { describe, expect, it } from "vite-plus/test";

import { makeThreadShellFixture } from "../../../test-fixtures";
import { resolveWorkspaceTabBadges, tabBadgeLabel } from "./tab-badges";

const NOW = "2026-01-01T12:00:00.000Z";

function thread(overrides: Parameters<typeof makeThreadShellFixture>[0]) {
  return makeThreadShellFixture({
    lastVisitedAt: "2026-01-01T11:00:00.000Z",
    ...overrides,
  });
}

describe("resolveWorkspaceTabBadges", () => {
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

  it("counts a run that finished after the last visit, and not a running one", () => {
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

    expect(badges.threads).toEqual({ count: 1, attention: false });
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
