import { describe, expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  type OrchestrationV2ThreadShell,
  ProjectId,
  ProviderInstanceId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts";
import { NOTIFY_ACTIVITY_MAX_ROWS } from "@t3tools/shared/notify";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import {
  ACTIVITY_INTERVAL_PER_DEVICE_MS,
  ACTIVITY_MIN_INTERVAL_MS,
  ACTIVITY_REFRESH_MS,
  ACTIVITY_UNREACHABLE_RETRIES,
  buildRelayActivity,
  deliverRelayActivity,
  makeActivityThrottle,
} from "./RelayActivityWatcher.ts";
import type { RelayNotifyDelivery } from "./RelayNotifier.ts";

const PROJECT_ID = ProjectId.make("project");
const STARTED = "2026-11-29T12:00:00.000Z";
const startedAt = DateTime.toEpochMillis(DateTime.makeUnsafe(STARTED));
const at = (offsetMs: number) => DateTime.makeUnsafe(startedAt + offsetMs);

function shell(
  id: string,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell {
  const threadId = ThreadId.make(id);
  return {
    id: threadId,
    projectId: PROJECT_ID,
    title: `Secret title ${id}`,
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test-model" },
    runtimeMode: "full-access",
    interactionMode: "default",
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    activeRunId: null,
    latestVisibleMessage: null,
    hasActionableProposedPlan: false,
    itemCount: 0,
    visibleItemCount: 0,
    lastVisitedAt: null,
    deletedAt: null,
    branch: null,
    linkedPullRequest: null,
    status: "running",
    activityRunStatus: null,
    pendingRuntimeRequest: null,
    pendingBackgroundTasks: [],
    latestRunId: null,
    latestRunRequestedAt: null,
    latestRunStartedAt: null,
    latestRunCompletedAt: null,
    latestUserMessageAt: null,
    createdAt: at(0),
    updatedAt: at(1_000),
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    ...overrides,
  };
}

const build = (threads: ReadonlyArray<OrchestrationV2ThreadShell>, now = startedAt + 60_000) =>
  buildRelayActivity({
    environmentId: EnvironmentId.make("env"),
    startedAt,
    now,
    projects: [{ id: PROJECT_ID, title: "Project" }],
    threads,
  });

describe("作業状況の集約", () => {
  it("人を待つもの・失敗・動いているもの・完了の順に並べ、件数を数え、題名は入れない", () => {
    const built = build([
      shell("running"),
      shell("done", {
        status: "completed",
        latestRunCompletedAt: at(30_000),
        updatedAt: at(30_000),
      }),
      shell("old-done", { status: "completed", latestRunCompletedAt: at(-1_000) }),
      shell("approval", {
        pendingRuntimeRequest: {
          id: RuntimeRequestId.make("request"),
          kind: "command",
          createdAt: at(0),
        },
      }),
      shell("failed", { status: "failed", latestRunCompletedAt: at(20_000) }),
      shell("idle", { status: "idle" }),
      shell("archived", { archivedAt: at(0) }),
      shell("child", {
        lineage: {
          rootThreadId: ThreadId.make("running"),
          parentThreadId: ThreadId.make("running"),
          relationshipToParent: "subagent",
        },
      }),
    ]);
    expect(built.activity).toEqual({
      active: 1,
      attention: 1,
      rows: [
        { thread: "approval", phase: "waiting_for_approval" },
        { thread: "failed", phase: "failed" },
        { thread: "running", phase: "running" },
        { thread: "done", phase: "completed" },
      ],
    });
    expect(built.threadId).toBe("approval");
    expect(built.recheckAt).toBeNull();
    expect(JSON.stringify(built)).not.toContain("Secret title");
  });

  it("終わったばかりの完了は 5 秒たつまで動いているものとし、その時刻に見直す", () => {
    const completedAt = startedAt + 58_000;
    const threads = [
      shell("done", {
        status: "completed",
        latestRunCompletedAt: DateTime.makeUnsafe(completedAt),
      }),
    ];
    const early = build(threads, startedAt + 60_000);
    expect(early.activity).toMatchObject({ active: 1, rows: [{ phase: "running" }] });
    expect(early.recheckAt).toBe(completedAt + 5_000);
    const later = build(threads, completedAt + 5_000);
    expect(later.activity).toMatchObject({ active: 0, rows: [{ phase: "completed" }] });
    expect(later.recheckAt).toBeNull();
  });

  it("行は上限で切り、件数は全体を数える", () => {
    const threads = Array.from({ length: NOTIFY_ACTIVITY_MAX_ROWS + 3 }, (_, index) =>
      shell(`t-${index}`),
    );
    const built = build(threads);
    expect(built.activity.active).toBe(NOTIFY_ACTIVITY_MAX_ROWS + 3);
    expect(built.activity.rows).toHaveLength(NOTIFY_ACTIVITY_MAX_ROWS);
  });

  it("サブエージェントの承認待ちを、親のスレッドの待ちとして数える", () => {
    const built = buildRelayActivity({
      environmentId: EnvironmentId.make("env"),
      startedAt,
      now: startedAt + 60_000,
      projects: [{ id: PROJECT_ID, title: "Project" }],
      threads: [shell("parent")],
      pendingSubagentRequests: new Map([
        [
          "parent",
          {
            requestId: RuntimeRequestId.make("child-request"),
            updatedAt: at(2_000),
            waitsForInput: false,
          },
        ],
      ]),
    });
    expect(built.activity).toEqual({
      active: 0,
      attention: 1,
      rows: [{ thread: "parent", phase: "waiting_for_approval" }],
    });
  });

  it("作業が無ければ、件数 0 で行も無い（端末は常時表示の通知を消す）", () => {
    expect(build([shell("idle", { status: "idle" })])).toEqual({
      threadId: undefined,
      activity: { active: 0, attention: 0, rows: [] },
      recheckAt: null,
    });
  });
});

const LIVE = { active: 1, attention: 0, rows: [{ thread: "t", phase: "running" as const }] };
const IDLE = { active: 0, attention: 0, rows: [] };

describe("端末ごとの間引き", () => {
  it("同じ状態は送らず、変わっても最短の間隔まで待たせ、その時刻を返す", () => {
    const throttle = makeActivityThrottle();
    const devices = ["phone", "tablet"];
    expect(throttle.nextAllowedAt(devices, 0)).toBeNull();
    expect(throttle.plan(devices, "a", IDLE, 0)).toEqual({ send: devices, retryAt: null });
    for (const device of devices) throttle.record(device, "a", 0, "sent");

    expect(throttle.plan(devices, "a", IDLE, 1_000)).toEqual({ send: [], retryAt: null });
    expect(throttle.nextAllowedAt(devices, 1_000)).toBe(ACTIVITY_MIN_INTERVAL_MS);
    expect(throttle.plan(devices, "b", IDLE, 1_000)).toEqual({
      send: [],
      retryAt: ACTIVITY_MIN_INTERVAL_MS,
    });
    expect(throttle.plan(devices, "b", IDLE, ACTIVITY_MIN_INTERVAL_MS)).toEqual({
      send: devices,
      retryAt: null,
    });
  });

  it("作業が続く間は、同じ状態でも送り直しの間隔で送る", () => {
    const throttle = makeActivityThrottle();
    throttle.record("phone", "a", 0, "sent");
    expect(throttle.plan(["phone"], "a", LIVE, 60_000)).toEqual({
      send: [],
      retryAt: ACTIVITY_REFRESH_MS,
    });
    expect(throttle.plan(["phone"], "a", LIVE, ACTIVITY_REFRESH_MS)).toEqual({
      send: ["phone"],
      retryAt: null,
    });
    // 作業が無ければ、送り直さない。
    expect(throttle.plan(["phone"], "a", IDLE, ACTIVITY_REFRESH_MS)).toEqual({
      send: [],
      retryAt: null,
    });
  });

  it("届かなかった状態は覚えず、間隔を倍にしながらやり直す", () => {
    const throttle = makeActivityThrottle();
    throttle.record("phone", "a", 0, "sent");
    expect(throttle.record("phone", "b", 20_000, "retry")).toBe(20_000 + ACTIVITY_MIN_INTERVAL_MS);
    expect(throttle.plan(["phone"], "b", IDLE, 25_000).send).toEqual([]);
    expect(throttle.plan(["phone"], "b", IDLE, 30_000).send).toEqual(["phone"]);
    expect(throttle.record("phone", "b", 30_000, "retry")).toBe(
      30_000 + 2 * ACTIVITY_MIN_INTERVAL_MS,
    );
    // 届いている状態に戻ったなら、送らなくてよい。
    expect(throttle.plan(["phone"], "a", IDLE, 60_000).send).toEqual([]);
  });

  it("新しく望んだ端末にはすぐ送り、望まなくなった端末と登録し直した端末は忘れる", () => {
    const throttle = makeActivityThrottle();
    throttle.record("phone", "a", 0, "sent");
    expect(throttle.nextAllowedAt(["phone", "tablet"], 1_000)).toBeNull();
    expect(throttle.plan(["phone", "tablet"], "a", IDLE, 1_000)).toEqual({
      send: ["tablet"],
      retryAt: null,
    });
    throttle.retain([]);
    expect(throttle.plan(["phone"], "a", IDLE, 2_000)).toEqual({ send: ["phone"], retryAt: null });
    throttle.record("phone", "a", 2_000, "sent");
    throttle.forget("phone");
    expect(throttle.nextAllowedAt(["phone"], 3_000)).toBeNull();
    expect(throttle.plan(["phone"], "a", IDLE, 3_000).send).toEqual(["phone"]);
  });

  it("届け先が無い端末は、数回だけ短くやり直してから、登録し直されるまで止める", () => {
    const throttle = makeActivityThrottle();
    let now = 0;
    for (let attempt = 1; attempt <= ACTIVITY_UNREACHABLE_RETRIES; attempt++) {
      const retryAt = throttle.record("phone", "a", now, "unreachable");
      expect(retryAt).toBe(now + ACTIVITY_MIN_INTERVAL_MS * 2 ** (attempt - 1));
      now = retryAt!;
      expect(throttle.plan(["phone"], "a", LIVE, now).send).toEqual(["phone"]);
    }
    expect(throttle.record("phone", "a", now, "unreachable")).toBeNull();
    // 止めた端末には、作業が続いても、中身が変わっても送らない。
    const later = now + 60 * 60_000;
    expect(throttle.reachable(["phone", "tablet"])).toEqual(["tablet"]);
    expect(throttle.nextAllowedAt(["phone"], later)).toBeNull();
    expect(throttle.plan(["phone"], "b", LIVE, later)).toEqual({ send: [], retryAt: null });
    // 登録し直したら、また送る。
    throttle.forget("phone");
    expect(throttle.reachable(["phone"])).toEqual(["phone"]);
    expect(throttle.plan(["phone"], "b", LIVE, later).send).toEqual(["phone"]);
  });

  it("届け先が無い回数は、一時的な失敗を挟むと数え直し、続けて無いときだけ止める", () => {
    const throttle = makeActivityThrottle();
    let now = 0;
    for (let round = 0; round < 3; round++) {
      for (let attempt = 0; attempt < ACTIVITY_UNREACHABLE_RETRIES; attempt++) {
        now = throttle.record("phone", "a", now, "unreachable")!;
        expect(now).not.toBeNull();
      }
      now = throttle.record("phone", "a", now, "retry")!;
      expect(now).not.toBeNull();
    }
    expect(throttle.reachable(["phone"])).toEqual(["phone"]);
    for (let attempt = 0; attempt < ACTIVITY_UNREACHABLE_RETRIES; attempt++) {
      now = throttle.record("phone", "a", now, "unreachable")!;
    }
    expect(throttle.record("phone", "a", now, "unreachable")).toBeNull();
    expect(throttle.reachable(["phone"])).toEqual([]);
  });

  it("一時的な失敗（429 / 5xx）は、何度でも間隔をあけてやり直す", () => {
    const throttle = makeActivityThrottle();
    let now = 0;
    for (let attempt = 0; attempt < ACTIVITY_UNREACHABLE_RETRIES + 3; attempt++) {
      const retryAt = throttle.record("phone", "a", now, "retry");
      expect(retryAt).not.toBeNull();
      now = retryAt!;
    }
    expect(throttle.reachable(["phone"])).toEqual(["phone"]);
    expect(throttle.plan(["phone"], "a", LIVE, now).send).toEqual(["phone"]);
  });

  it("端末が多いと、作業状況がホストの上限の半分を超えないよう、最短の間隔を広げる", () => {
    const throttle = makeActivityThrottle();
    const devices = Array.from({ length: 10 }, (_, index) => `device-${index}`);
    throttle.retain(devices);
    for (const device of devices) throttle.record(device, "a", 0, "sent");
    const interval = devices.length * ACTIVITY_INTERVAL_PER_DEVICE_MS;
    expect(interval).toBeGreaterThan(ACTIVITY_MIN_INTERVAL_MS);
    expect(throttle.nextAllowedAt(devices, 1_000)).toBe(interval);
    expect(throttle.plan(devices, "b", IDLE, ACTIVITY_MIN_INTERVAL_MS).send).toEqual([]);
    expect(throttle.plan(devices, "b", IDLE, interval).send).toEqual(devices);
    // 1 分あたりの送信は、ホストの上限（60 通）の半分まで。
    expect((devices.length * 60_000) / interval).toBeLessThanOrEqual(30);
  });
});

describe("作業状況を送る", () => {
  const finished = {
    threadId: undefined,
    activity: { active: 0, attention: 0, rows: [] },
    recheckAt: null,
  };

  it.effect("最後の 0 件が送れなかったら、間隔をあけて送り直す", () =>
    Effect.gen(function* () {
      const throttle = makeActivityThrottle();
      const responses: RelayNotifyDelivery[] = ["failed", "sent"];
      const sent: Array<{ readonly deviceId: string; readonly activity: unknown }> = [];
      const send = (deviceId: string, input: { readonly activity: unknown }) =>
        Effect.sync(() => {
          sent.push({ deviceId, activity: input.activity });
          return responses.shift() ?? "sent";
        });
      const deliver = (now: number) =>
        deliverRelayActivity({ throttle, deviceIds: ["phone"], built: finished, now, send });

      const retryAt = yield* deliver(0);
      expect(retryAt).toBe(ACTIVITY_MIN_INTERVAL_MS);
      expect(yield* deliver(1_000)).toBe(ACTIVITY_MIN_INTERVAL_MS);
      expect(sent).toHaveLength(1);

      expect(yield* deliver(ACTIVITY_MIN_INTERVAL_MS)).toBeNull();
      expect(sent).toEqual([
        { deviceId: "phone", activity: finished.activity },
        { deviceId: "phone", activity: finished.activity },
      ]);
      // 届いたあとは、同じ状態を送らない。
      expect(yield* deliver(ACTIVITY_MIN_INTERVAL_MS * 3)).toBeNull();
      expect(sent).toHaveLength(2);
    }),
  );

  it.effect("届け先が無ければ、短いやり直しのあとは見直しの予定を入れない", () =>
    Effect.gen(function* () {
      const throttle = makeActivityThrottle();
      let calls = 0;
      const deliver = (now: number) =>
        deliverRelayActivity({
          throttle,
          deviceIds: throttle.reachable(["phone"]),
          built: { threadId: "t", activity: LIVE, recheckAt: null },
          now,
          send: () =>
            Effect.sync(() => {
              calls += 1;
              return "no-target" as const;
            }),
        });
      let now = 0;
      for (let attempt = 0; attempt < ACTIVITY_UNREACHABLE_RETRIES; attempt++) {
        const next = yield* deliver(now);
        expect(next).not.toBeNull();
        now = next!;
      }
      expect(yield* deliver(now)).toBeNull();
      expect(calls).toBe(ACTIVITY_UNREACHABLE_RETRIES + 1);
      expect(yield* deliver(now + ACTIVITY_REFRESH_MS)).toBeNull();
      expect(calls).toBe(ACTIVITY_UNREACHABLE_RETRIES + 1);
    }),
  );

  it.effect("作業が続いて届いたら、送り直しの時刻に見直す", () =>
    Effect.gen(function* () {
      const throttle = makeActivityThrottle();
      const retryAt = yield* deliverRelayActivity({
        throttle,
        deviceIds: ["phone"],
        built: { threadId: "t", activity: LIVE, recheckAt: null },
        now: 0,
        send: () => Effect.succeed("sent" as const),
      });
      expect(retryAt).toBe(ACTIVITY_REFRESH_MS);
    }),
  );
});
