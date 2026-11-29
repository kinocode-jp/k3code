import { type EnvironmentId, isListedThreadLineage, type Project } from "@t3tools/contracts";
import { projectThreadAwarenessV2 } from "@t3tools/shared/agentAwareness";
import { makeDrainableWorker } from "@t3tools/shared/DrainableWorker";
import {
  NOTIFY_ACTIVITY_MAX_ROWS,
  type NotifyActivity,
  type NotifyActivityPhase,
  type NotifyActivityRow,
} from "@t3tools/shared/notify";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import type { AgentAwarenessThread } from "../../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import { forkParked } from "../../serverActivation.ts";
import {
  resolveAgentAwarenessRelayActiveThreadIds,
  shouldPublishAgentAwarenessEvent,
  snoozedCompletion,
} from "../AgentAwarenessRelay.ts";
import * as RelayNotifier from "./RelayNotifier.ts";

/** 実行が終わってすぐ続きが始まることがある。完了は、この間だけ「動いている」とみなす。 */
const COMPLETION_CONFIRM_MS = 5_000;
/** 端末ごとの最短の間隔。リレーの上限（端末ごとに 1 分 10 通）より十分に少なくする。 */
export const ACTIVITY_MIN_INTERVAL_MS = 10_000;

const phaseRank = (phase: NotifyActivityPhase): number => {
  switch (phase) {
    case "waiting_for_approval":
    case "waiting_for_input":
      return 0;
    case "failed":
      return 1;
    case "starting":
    case "running":
      return 2;
    case "completed":
      return 3;
  }
};

export interface RelayActivitySnapshot {
  /** 先頭の行のスレッド。端末が通知やウィジェットを押したときの行き先。 */
  readonly threadId: string | undefined;
  readonly activity: NotifyActivity;
  /** 確定待ちの完了があるとき、もう一度集約し直す時刻。 */
  readonly recheckAt: number | null;
}

/**
 * ホストの中で、作業状況の集約を作る。T3 Connect の公開と同じく、`projectThreadAwarenessV2` で
 * 段階を決め、`resolveAgentAwarenessRelayActiveThreadIds` で載せるスレッドを選ぶ（終わった作業は
 * このサーバーが起動してからのものだけ）。完了は 5 秒たつまで確定させない。
 */
export function buildRelayActivity(input: {
  readonly environmentId: EnvironmentId;
  readonly startedAt: number;
  readonly now: number;
  readonly projects: ReadonlyArray<Pick<Project, "id" | "title">>;
  readonly threads: ReadonlyArray<AgentAwarenessThread>;
}): RelayActivitySnapshot {
  const projectById = new Map(input.projects.map((project) => [project.id, project]));
  const activeIds = new Set(resolveAgentAwarenessRelayActiveThreadIds(input));
  const rows: Array<NotifyActivityRow & { readonly updatedAt: number }> = [];
  let recheckAt: number | null = null;
  for (const thread of input.threads) {
    if (!activeIds.has(thread.id) || thread.archivedAt !== null) continue;
    if (!isListedThreadLineage(thread.lineage)) continue;
    const project = projectById.get(thread.projectId);
    if (project === undefined) continue;
    const state = projectThreadAwarenessV2({
      environmentId: input.environmentId,
      project,
      thread,
    });
    if (state === null || state.phase === "stale" || snoozedCompletion(thread, state)) continue;
    let phase: NotifyActivityPhase = state.phase;
    if (phase === "completed" && thread.latestRunCompletedAt != null) {
      const confirmedAt =
        DateTime.toEpochMillis(thread.latestRunCompletedAt) + COMPLETION_CONFIRM_MS;
      if (confirmedAt > input.now) {
        phase = "running";
        recheckAt = recheckAt === null ? confirmedAt : Math.min(recheckAt, confirmedAt);
      }
    }
    rows.push({ thread: thread.id, phase, updatedAt: DateTime.toEpochMillis(thread.updatedAt) });
  }
  rows.sort(
    (left, right) =>
      phaseRank(left.phase) - phaseRank(right.phase) || right.updatedAt - left.updatedAt,
  );
  const active = rows.filter((row) => row.phase === "starting" || row.phase === "running").length;
  const attention = rows.filter(
    (row) => row.phase === "waiting_for_approval" || row.phase === "waiting_for_input",
  ).length;
  return {
    threadId: rows[0]?.thread,
    activity: {
      active,
      attention,
      rows: rows
        .slice(0, NOTIFY_ACTIVITY_MAX_ROWS)
        .map((row) => ({ thread: row.thread, phase: row.phase })),
    },
    recheckAt,
  };
}

/** 前に送ったものと同じかを比べる鍵。 */
const activityIdentity = (built: RelayActivitySnapshot): string =>
  JSON.stringify([built.threadId ?? null, built.activity]);

/**
 * 端末ごとの間引き。前に送ったものと同じなら送らず、違っても前回から最短の間隔がたつまで待つ。
 * 待たせた端末があるときは、次に見直す時刻を返す。
 */
export function makeActivityThrottle(minIntervalMs = ACTIVITY_MIN_INTERVAL_MS) {
  const sent = new Map<string, { readonly identity: string; readonly at: number }>();
  return {
    /** 今すぐ集約を作っても送れる端末が無いとき、その最も早い時刻。 */
    nextAllowedAt: (deviceIds: ReadonlyArray<string>, now: number): number | null => {
      let earliest: number | null = null;
      for (const deviceId of deviceIds) {
        const last = sent.get(deviceId);
        const allowedAt = last === undefined ? now : last.at + minIntervalMs;
        if (allowedAt <= now) return null;
        earliest = earliest === null ? allowedAt : Math.min(earliest, allowedAt);
      }
      return earliest;
    },
    plan: (deviceIds: ReadonlyArray<string>, identity: string, now: number) => {
      const send: string[] = [];
      let retryAt: number | null = null;
      for (const deviceId of deviceIds) {
        const last = sent.get(deviceId);
        if (last?.identity === identity) continue;
        if (last === undefined || now - last.at >= minIntervalMs) {
          send.push(deviceId);
        } else {
          const at = last.at + minIntervalMs;
          retryAt = retryAt === null ? at : Math.min(retryAt, at);
        }
      }
      return { send, retryAt };
    },
    record: (deviceId: string, identity: string, now: number) => {
      sent.set(deviceId, { identity, at: now });
    },
    /** 作業状況を望まなくなった端末を忘れる。また望んだときは、すぐに今の状態を送る。 */
    retain: (deviceIds: ReadonlyArray<string>) => {
      const keep = new Set(deviceIds);
      for (const deviceId of sent.keys()) if (!keep.has(deviceId)) sent.delete(deviceId);
    },
  };
}

/**
 * 作業状況を、K3 Relay の E2E の通知（種類 `activity`）で端末へ届ける。端末は通知を出さず、
 * ウィジェットと常時表示の通知を描き直す。承認・入力・完了・失敗の知らせは RelayNotifyWatcher。
 */
export class RelayActivityWatcher extends Context.Service<
  RelayActivityWatcher,
  {
    readonly start: Effect.Effect<void, never, Scope.Scope>;
    /** 今すぐ見直し、送り終えるまで待つ（テスト用）。 */
    readonly evaluate: Effect.Effect<void>;
  }
>()("t3/relay/k3relay/RelayActivityWatcher") {}

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;
  const notifier = yield* RelayNotifier.RelayNotifier;
  const environmentId: EnvironmentId = yield* (yield* ServerEnvironment.ServerEnvironment)
    .getEnvironmentId;
  const startedAt = yield* Clock.currentTimeMillis;
  const throttle = makeActivityThrottle();
  let queued = false;
  let scheduledAt: number | null = null;
  let enqueue: Effect.Effect<void> = Effect.void;

  const scheduleAt = (at: number, now: number) =>
    Effect.suspend(() => {
      if (scheduledAt !== null && scheduledAt <= at) return Effect.void;
      scheduledAt = at;
      return Effect.sleep(Math.max(0, at - now)).pipe(
        Effect.andThen(
          Effect.suspend(() => {
            if (scheduledAt === at) scheduledAt = null;
            return enqueue;
          }),
        ),
        Effect.forkDetach,
        Effect.asVoid,
      );
    });

  const evaluateUnsafe = Effect.fn("RelayActivityWatcher.evaluate")(function* () {
    const deviceIds = yield* notifier.activityDeviceIds;
    throttle.retain(deviceIds);
    if (deviceIds.length === 0) return;
    const now = yield* Clock.currentTimeMillis;
    // 集約は全スレッドを読むので、どの端末にも送れない間は作らない。
    const waitUntil = throttle.nextAllowedAt(deviceIds, now);
    if (waitUntil !== null) return yield* scheduleAt(waitUntil, now);
    const [snapshot, projectSnapshot] = yield* Effect.all([
      threads.getAgentAwarenessSnapshot(),
      projects.snapshot,
    ]);
    const built = buildRelayActivity({
      environmentId,
      startedAt,
      now,
      projects: projectSnapshot.projects,
      threads: snapshot.threads,
    });
    const identity = activityIdentity(built);
    const plan = throttle.plan(deviceIds, identity, now);
    const results = yield* Effect.forEach(
      plan.send,
      (deviceId) =>
        notifier
          .sendActivity(deviceId, { threadId: built.threadId, activity: built.activity })
          .pipe(Effect.tap(() => Effect.sync(() => throttle.record(deviceId, identity, now)))),
      { concurrency: 4 },
    );
    if (results.length > 0) yield* Effect.logDebug("K3 relay activity", { results });
    const next = [plan.retryAt, built.recheckAt].filter((at): at is number => at !== null);
    if (next.length > 0) yield* scheduleAt(Math.min(...next), now);
  });

  const worker = yield* makeDrainableWorker((_: void) =>
    Effect.sync(() => {
      queued = false;
    }).pipe(
      Effect.andThen(evaluateUnsafe()),
      Effect.catchCause((cause) => Effect.logDebug("K3 relay activity check failed", { cause })),
    ),
  );
  enqueue = Effect.suspend(() => {
    if (queued) return Effect.void;
    queued = true;
    return worker.enqueue(undefined);
  }).pipe(Effect.uninterruptible);

  const start = Effect.gen(function* () {
    // 起動の直後に一度送り、前の起動で残った常時表示の通知を今の状態に合わせる。
    yield* enqueue;
    yield* forkParked(
      Stream.runForEach(threads.streamDomainEvents, (event) =>
        shouldPublishAgentAwarenessEvent(event) ? enqueue : Effect.void,
      ),
    );
  });

  return RelayActivityWatcher.of({
    start,
    evaluate: Effect.gen(function* () {
      yield* enqueue;
      yield* worker.drain;
    }),
  });
});

export const layer = Layer.effect(RelayActivityWatcher, make);
