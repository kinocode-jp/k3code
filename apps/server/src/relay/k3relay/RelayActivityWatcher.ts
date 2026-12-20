import { makeForegroundWorkTracker } from "../../orchestration-v2/foregroundWork.ts";
import { type EnvironmentId, isListedThreadLineage, type Project } from "@t3tools/contracts";
import {
  projectThreadAwarenessV2,
  type SubagentRequestAwareness,
  subagentUserWait,
} from "@t3tools/shared/agentAwareness";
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
import * as FiberHandle from "effect/FiberHandle";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import type { AgentAwarenessThread } from "../../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as ServerSettingsService from "../../serverSettings.ts";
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
/**
 * 端末 1 台あたりに足す間隔。リレーのホストごとの上限（1 分 60 通）は承認の知らせと同じ枠なので、
 * 端末が多くても、作業状況はその半分（1 分 30 通）を超えないようにする。
 */
export const ACTIVITY_INTERVAL_PER_DEVICE_MS = 60_000 / 30;
/**
 * 作業が続く間は、中身が同じでもこの間隔で送り直す。iOS のウィジェットは 10 分で「古い」と出して
 * 15 分で行を消し、Android のカードは届いてから 15 分で消えるので、その手前で新しくする。
 */
export const ACTIVITY_REFRESH_MS = 5 * 60_000;
/** 送れなかったときのやり直しの間隔の上限（最短の間隔から倍にしていく）。 */
const ACTIVITY_RETRY_MAX_MS = 5 * 60_000;
/**
 * 届け先が無い（`no-target` など）ときに、止める前に短くやり直す回数。古いアプリは鍵をホストに
 * 登録してから push のトークンをリレーに登録するので、最初の 1 通はほぼ必ず届け先が無い。
 */
export const ACTIVITY_UNREACHABLE_RETRIES = 3;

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
  /** 親のスレッドごとの、動いているサブエージェントの承認・入力待ち。 */
  readonly pendingSubagentRequests?: ReadonlyMap<string, SubagentRequestAwareness>;
}): RelayActivitySnapshot {
  const projectById = new Map(input.projects.map((project) => [project.id, project]));
  const pendingSubagentRequests = input.pendingSubagentRequests ?? new Map();
  const activeIds = new Set<string>(resolveAgentAwarenessRelayActiveThreadIds(input));
  for (const threadId of pendingSubagentRequests.keys()) activeIds.add(threadId);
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
      pendingSubagentRequest: pendingSubagentRequests.get(thread.id) ?? null,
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

/** 作業が続いていて、届いた状態を新しくし続ける必要があるか。 */
const isLive = (activity: NotifyActivity) => activity.active > 0 || activity.attention > 0;

/**
 * 送った結果の分け方。`retry` はリレーや APNs / FCM の一時的な失敗（`429` / `5xx` など）で、
 * `unreachable` は届け先が無い（`no-target` / `gone` / 失効した端末など）。
 */
export type ActivityOutcome = "sent" | "retry" | "unreachable";

const activityOutcomeOf = (delivery: RelayNotifier.RelayNotifyDelivery): ActivityOutcome =>
  delivery === "sent" ? "sent" : delivery === "failed" ? "retry" : "unreachable";

interface ThrottleEntry {
  /** 端末に届いた最後の状態。まだ届いていなければ null。 */
  readonly identity: string | null;
  readonly deliveredAt: number | null;
  /** 最後に送ろうとした時刻（届かなかったときも）。 */
  readonly attemptAt: number;
  /** 続けて届かなかった回数。やり直しの間隔を倍にしていく。 */
  readonly failures: number;
  /** 続けて届け先が無かった回数。一時的な失敗や届いたときに 0 に戻す。 */
  readonly unreachable: number;
  /** 届け先が無く、登録し直されるまで送らない。 */
  readonly parked: boolean;
}

/**
 * 端末ごとの間引き。同じ状態は送らず（作業中は ACTIVITY_REFRESH_MS ごとに送り直す）、変わっても
 * 最短の間隔（端末が多いほど広い）を待つ。一時的な失敗は間隔を倍にしてやり直し、続けて届け先が
 * 無い端末は数回で止める（一時的な失敗を挟めば数え直す）。次に見直す時刻を返す。
 */
export function makeActivityThrottle(input?: {
  readonly minIntervalMs?: number;
  readonly refreshMs?: number;
  readonly retryMaxMs?: number;
}) {
  const baseIntervalMs = input?.minIntervalMs ?? ACTIVITY_MIN_INTERVAL_MS;
  const refreshMs = input?.refreshMs ?? ACTIVITY_REFRESH_MS;
  const retryMaxMs = input?.retryMaxMs ?? ACTIVITY_RETRY_MAX_MS;
  const sent = new Map<string, ThrottleEntry>();
  let minIntervalMs = baseIntervalMs;
  const allowedAt = (entry: ThrottleEntry) =>
    entry.attemptAt +
    (entry.failures === 0
      ? minIntervalMs
      : Math.min(minIntervalMs * 2 ** (entry.failures - 1), retryMaxMs));
  const earliest = (left: number | null, right: number) =>
    left === null ? right : Math.min(left, right);
  return {
    /** 届け先が無くて止めた端末を除く。 */
    reachable: (deviceIds: ReadonlyArray<string>) =>
      deviceIds.filter((deviceId) => sent.get(deviceId)?.parked !== true),
    /** 今すぐ集約を作っても送れる端末が無いとき、その最も早い時刻。 */
    nextAllowedAt: (deviceIds: ReadonlyArray<string>, now: number): number | null => {
      let next: number | null = null;
      for (const deviceId of deviceIds) {
        const last = sent.get(deviceId);
        if (last?.parked === true) continue;
        const at = last === undefined ? now : allowedAt(last);
        if (at <= now) return null;
        next = earliest(next, at);
      }
      return next;
    },
    plan: (
      deviceIds: ReadonlyArray<string>,
      identity: string,
      activity: NotifyActivity,
      now: number,
    ) => {
      const send: string[] = [];
      let retryAt: number | null = null;
      for (const deviceId of deviceIds) {
        const last = sent.get(deviceId);
        if (last === undefined) {
          send.push(deviceId);
          continue;
        }
        if (last.parked) continue;
        const dueAt =
          last.identity !== identity
            ? allowedAt(last)
            : isLive(activity) && last.deliveredAt !== null
              ? Math.max(allowedAt(last), last.deliveredAt + refreshMs)
              : null;
        if (dueAt === null) continue;
        if (dueAt <= now) send.push(deviceId);
        else retryAt = earliest(retryAt, dueAt);
      }
      return { send, retryAt };
    },
    /**
     * 送った結果を覚える。届いたときだけ、その状態を「届いた」とする。やり直すときは、その時刻を
     * 返す（止めたときと届いたときは null）。
     */
    record: (deviceId: string, identity: string, now: number, outcome: ActivityOutcome) => {
      if (outcome === "sent") {
        sent.set(deviceId, {
          identity,
          deliveredAt: now,
          attemptAt: now,
          failures: 0,
          unreachable: 0,
          parked: false,
        });
        return null;
      }
      const last = sent.get(deviceId);
      const unreachable = outcome === "unreachable" ? (last?.unreachable ?? 0) + 1 : 0;
      const entry: ThrottleEntry = {
        identity: last?.identity ?? null,
        deliveredAt: last?.deliveredAt ?? null,
        attemptAt: now,
        failures: (last?.failures ?? 0) + 1,
        unreachable,
        parked: unreachable > ACTIVITY_UNREACHABLE_RETRIES,
      };
      sent.set(deviceId, entry);
      return entry.parked ? null : allowedAt(entry);
    },
    /**
     * 見直しのときに、作業状況を望まなくなった端末を忘れる。望み直した端末は、次の見直しで
     * 新しい端末として、すぐに今の状態を送る（登録し直したときは `forget` で忘れる）。
     * 端末の数から、最短の間隔も決め直す。
     */
    retain: (deviceIds: ReadonlyArray<string>) => {
      const keep = new Set(deviceIds);
      for (const deviceId of sent.keys()) if (!keep.has(deviceId)) sent.delete(deviceId);
      minIntervalMs = Math.max(baseIntervalMs, deviceIds.length * ACTIVITY_INTERVAL_PER_DEVICE_MS);
    },
    /** 端末が作業状況を望んで登録し直した。端末の表示は消えているかもしれないので、送り直す。 */
    forget: (deviceId: string) => {
      sent.delete(deviceId);
    },
  };
}

export type ActivityThrottle = ReturnType<typeof makeActivityThrottle>;

/**
 * 集約を、送ってよい端末に送る。届いたものだけを覚え、届かなかった端末と、作業が続く間の
 * 送り直しのために、次に見直す時刻を返す。
 */
export const deliverRelayActivity = Effect.fn("RelayActivityWatcher.deliver")(function* (input: {
  readonly throttle: ActivityThrottle;
  readonly deviceIds: ReadonlyArray<string>;
  readonly built: RelayActivitySnapshot;
  readonly now: number;
  readonly send: (
    deviceId: string,
    input: { readonly threadId: string | undefined; readonly activity: NotifyActivity },
  ) => Effect.Effect<RelayNotifier.RelayNotifyDelivery>;
}) {
  const { throttle, built, now } = input;
  const identity = activityIdentity(built);
  const plan = throttle.plan(input.deviceIds, identity, built.activity, now);
  const results = yield* Effect.forEach(
    plan.send,
    (deviceId) =>
      input.send(deviceId, { threadId: built.threadId, activity: built.activity }).pipe(
        Effect.map((delivery) => ({
          delivery,
          retryAt: throttle.record(deviceId, identity, now, activityOutcomeOf(delivery)),
        })),
      ),
    { concurrency: 4 },
  );
  if (results.length > 0) {
    yield* Effect.logDebug("K3 relay activity", {
      results: results.map((result) => result.delivery),
    });
  }
  // 届いたあと作業が続くなら、送り直しの時刻にも見直す。
  const refreshAt =
    isLive(built.activity) && results.some((result) => result.delivery === "sent")
      ? now + ACTIVITY_REFRESH_MS
      : null;
  const next = [plan.retryAt, refreshAt, ...results.map((result) => result.retryAt)].filter(
    (at): at is number => at !== null,
  );
  return next.length === 0 ? null : Math.min(...next);
});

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
  const settingsService = yield* ServerSettingsService.ServerSettingsService;
  const environmentId: EnvironmentId = yield* (yield* ServerEnvironment.ServerEnvironment)
    .getEnvironmentId;
  const startedAt = yield* Clock.currentTimeMillis;
  const throttle = makeActivityThrottle();
  let queued = false;
  let scheduledAt: number | null = null;
  let enqueue: Effect.Effect<void> = Effect.void;
  // 次の見直しの予定は 1 本だけ持つ。早い予定に入れ替えるときは前の予定を止め、サービスの
  // スコープが閉じたら一緒に止まる。
  const schedule = yield* FiberHandle.make<void>();

  const scheduleAt = (at: number, now: number) =>
    Effect.suspend(() => {
      if (scheduledAt !== null && scheduledAt <= at) return Effect.void;
      scheduledAt = at;
      return FiberHandle.run(
        schedule,
        Effect.sleep(Math.max(0, at - now)).pipe(
          Effect.andThen(
            Effect.suspend(() => {
              if (scheduledAt === at) scheduledAt = null;
              return enqueue;
            }),
          ),
        ),
      ).pipe(Effect.asVoid);
    });

  const readAwarenessThread = (threadId: AgentAwarenessThread["id"]) =>
    threads
      .getAgentAwarenessSnapshot(threadId)
      .pipe(Effect.map((snapshot) => snapshot.threads[0] ?? null));

  /**
   * 動いているサブエージェントの承認・入力待ちを、いちばん上の親ごとにまとめる。子は一覧に
   * 載らないので、AgentAwarenessRelay と同じく、動いている子を読んで親をたどる。
   */
  const pendingSubagentRequestsFor = Effect.fnUntraced(function* (
    listed: ReadonlyArray<AgentAwarenessThread>,
  ) {
    const pending = new Map<string, SubagentRequestAwareness>();
    const liveChildIds = (yield* threads.listActiveShellIndex())
      .filter((thread) => thread.lineage.relationshipToParent === "subagent" && thread.mayBeLive)
      .map((thread) => thread.id);
    if (liveChildIds.length === 0) return pending;
    const byId = new Map<string, AgentAwarenessThread>(listed.map((thread) => [thread.id, thread]));
    const read = Effect.fnUntraced(function* (threadId: AgentAwarenessThread["id"]) {
      const known = byId.get(threadId);
      if (known !== undefined) return known;
      const thread = yield* readAwarenessThread(threadId);
      if (thread !== null) byId.set(thread.id, thread);
      return thread;
    });
    for (const childId of liveChildIds) {
      const child = yield* read(childId);
      const wait = child !== null && child.archivedAt === null ? subagentUserWait(child) : null;
      if (child === null || wait === null) continue;
      const seen = new Set<string>([child.id]);
      let current: AgentAwarenessThread | null = child;
      while (
        current !== null &&
        (current.lineage.relationshipToParent === "subagent" || current.lineage.sideChat === true)
      ) {
        const parentId: AgentAwarenessThread["id"] | null = current.lineage.parentThreadId;
        if (parentId === null || seen.has(parentId)) {
          current = null;
          break;
        }
        seen.add(parentId);
        current = yield* read(parentId);
      }
      if (current === null) continue;
      const previous = pending.get(current.id);
      // いちばん新しい待ちを出す。
      if (previous === undefined || DateTime.isGreaterThan(child.updatedAt, previous.updatedAt)) {
        pending.set(current.id, {
          requestId: wait.id,
          updatedAt: child.updatedAt,
          waitsForInput: wait.waitsForInput,
        });
      }
    }
    return pending;
  });

  const evaluateUnsafe = Effect.fn("RelayActivityWatcher.evaluate")(function* () {
    const wanted = yield* notifier.activityDeviceIds;
    throttle.retain(wanted);
    const deviceIds = throttle.reachable(wanted);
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
      pendingSubagentRequests: yield* pendingSubagentRequestsFor(snapshot.threads),
    });
    const retryAt = yield* deliverRelayActivity({
      throttle,
      deviceIds,
      built,
      now,
      send: notifier.sendActivity,
    });
    const next = [retryAt, built.recheckAt].filter((at): at is number => at !== null);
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

  const isForegroundItem = makeForegroundWorkTracker();
  const start = Effect.gen(function* () {
    // 起動の直後に一度送り、前の起動で残った常時表示の通知を今の状態に合わせる。
    yield* enqueue;
    yield* forkParked(
      Stream.runForEach(threads.streamDomainEvents, (event) =>
        shouldPublishAgentAwarenessEvent(event, isForegroundItem(event)) ? enqueue : Effect.void,
      ),
    );
    // ホストで K3 Relay や通知をオン・オフしたら、送り先を決め直す（オンにした端末へすぐ送る）。
    yield* forkParked(
      settingsService.streamChanges.pipe(
        Stream.map(({ relay }) => `${relay.enabled}:${relay.notifications}:${relay.url}`),
        Stream.changes,
        Stream.runForEach(() => enqueue),
      ),
    );
    // 作業状況を望んで登録した端末（新しい端末や、オンにし直した端末）には、次の出来事を待たずに送る。
    yield* forkParked(
      Stream.runForEach(notifier.activityRegistrations, (deviceId) =>
        Effect.sync(() => throttle.forget(deviceId)).pipe(Effect.andThen(enqueue)),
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
