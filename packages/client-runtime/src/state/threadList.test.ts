import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentThreadShell } from "./models.ts";
import { botThreadToOpen, partitionThreadList } from "./threadList.ts";
import { planBotThreadMove } from "./threadOrder.ts";
import { sortActiveThreadsByOrderKey } from "./threadSort.ts";

function shell(id: string, snoozedUntil: string | null): EnvironmentThreadShell {
  const thread: Partial<EnvironmentThreadShell> = {
    id: ThreadId.make(id),
    environmentId: EnvironmentId.make("env-a"),
    projectId: ProjectId.make("project-a"),
    title: id,
    updatedAt: "2026-04-10T00:00:00.000Z",
    archivedAt: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ThreadId.make(id) },
    snoozedUntil,
  };
  return thread as EnvironmentThreadShell;
}

describe("partitionThreadList", () => {
  it("orders snoozed threads by wake time, missing or invalid wakes first, ties in input order", () => {
    const partition = partitionThreadList({
      threads: [
        shell("late", "2026-04-12T09:00:00.000Z"),
        shell("tie-a", "2026-04-11T09:00:00.000Z"),
        shell("invalid", "not a date"),
        shell("early", "2026-04-10T13:00:00.000Z"),
        shell("tie-b", "2026-04-11T09:00:00.000Z"),
        shell("missing", null),
      ],
      now: "2026-04-10T12:00:00.000Z",
      overrideThread: (thread) => ({ section: "snoozed", thread }),
    });

    expect(partition.snoozedThreads.map((thread) => thread.id)).toEqual([
      "invalid",
      "missing",
      "early",
      "tie-a",
      "tie-b",
      "late",
    ]);
  });
});

describe("botThreadToOpen", () => {
  const now = "2026-04-10T12:00:00.000Z";
  const row = (id: string, createdAt: string, extra: Partial<EnvironmentThreadShell> = {}) => ({
    ...shell(id, null),
    createdAt,
    ...extra,
  });
  const unread = {
    lastVisitedAt: "2026-04-09T00:00:00.000Z",
    latestRun: { status: "completed", completedAt: "2026-04-10T10:00:00.000Z" },
  } as unknown as Partial<EnvironmentThreadShell>;

  it("skips a snoozed conversation with an unseen result, but opens an awake one", () => {
    const open = row("open", "2026-04-09T00:00:00.000Z");
    const news = row("news", "2026-04-08T00:00:00.000Z", unread);
    const snoozed = { ...news, snoozedUntil: "2026-04-11T00:00:00.000Z" };
    expect(botThreadToOpen([open, news], now)?.id).toBe("news");
    expect(botThreadToOpen([open, snoozed], now)?.id).toBe("open");
    expect(botThreadToOpen([snoozed], now)?.id).toBe("news");
  });
});

describe("planBotThreadMove", () => {
  const environmentId = EnvironmentId.make("env-a");
  const row = (id: string, activeOrderKey: string, pinned = false) => ({
    ...shell(id, null),
    createdAt: "2026-04-01T00:00:00.000Z",
    activeOrderKey,
    pinnedAt: pinned ? "2026-04-02T00:00:00.000Z" : null,
  });
  const move = (
    ordered: ReadonlyArray<ReturnType<typeof row>>,
    hidden: ReadonlyArray<ReturnType<typeof row>>,
    movedId: string,
    targetId: string,
    placement: "before" | "after",
  ) => {
    const assignments = planBotThreadMove({
      ordered,
      allThreads: [...ordered, ...hidden],
      environmentId,
      movedId: `env-a:${movedId}`,
      targetId: `env-a:${targetId}`,
      placement,
    });
    const keys = new Map((assignments ?? []).map(({ id, orderKey }) => [id, orderKey]));
    const saved = ordered.map((thread) => ({
      ...thread,
      activeOrderKey: keys.get(`env-a:${thread.id}`) ?? thread.activeOrderKey,
    }));
    return { keys, order: sortActiveThreadsByOrderKey(saved).map((thread) => thread.id) };
  };

  it("lands exactly where it was dropped around a pinned conversation", () => {
    const rows = [row("a", "f"), row("pin", "h", true), row("b", "m"), row("c", "t")];
    expect(move(rows, [], "c", "b", "before").order).toEqual(["a", "pin", "c", "b"]);
    expect(move(rows, [], "c", "pin", "before").order).toEqual(["a", "c", "pin", "b"]);
    expect(move(rows, [], "pin", "c", "after").keys.size).toBe(0);
  });

  it("does not reuse the key of a conversation outside the list", () => {
    const rows = [row("a", "f"), row("b", "m"), row("c", "t")];
    const taken = [...move(rows, [], "c", "b", "before").keys.values()][0]!;
    const { keys, order } = move(rows, [row("hidden", taken)], "c", "b", "before");
    expect(order).toEqual(["a", "c", "b"]);
    expect([...keys.values()]).not.toContain(taken);
  });

  it("never writes a pinned conversation when every key must be reassigned", () => {
    const rows = [row("a", "m"), row("b", "m"), row("c", "m"), row("pin", "m", true)];
    const { keys, order } = move(rows, [], "c", "b", "before");
    expect(keys.has("env-a:pin")).toBe(false);
    expect(order.filter((id) => id !== "pin")).toEqual(["a", "c", "b"]);
  });
});
