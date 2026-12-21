import { makeForegroundWorkTracker } from "../../orchestration-v2/foregroundWork.ts";
import {
  type Bot,
  botDefaultIcon,
  type EnvironmentId,
  isListedThreadLineage,
  type Project,
  type ThreadId,
} from "@t3tools/contracts";
import { type AgentAwarenessPhase, projectThreadAwarenessV2 } from "@t3tools/shared/agentAwareness";
import {
  botNotificationImageTag,
  NOTIFY_BOT_NAME_MAX_CHARS,
  type NotifyBot,
  type NotifyKind,
} from "@t3tools/shared/notify";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { BotService } from "../../bots/BotService.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import type { AgentAwarenessThread } from "../../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import { forkParked } from "../../serverActivation.ts";
import {
  makeAgentAwarenessPublishWorker,
  shouldPublishAgentAwarenessEvent,
  snoozedCompletion,
} from "../AgentAwarenessRelay.ts";
import {
  extractNotificationContent,
  isThreadStillWorkingForNotification,
} from "../notificationContent.ts";
import * as RelayNotifier from "./RelayNotifier.ts";

/** A run can end moments before its continuation or subagent wake starts; a completion must hold this long. */
const COMPLETION_CONFIRM_MS = 10_000;
/** Caps completion rechecks while streaming or non-evented background work settles. */
const MAX_WORKING_RECHECKS = 12;

type AlertKind = Exclude<NotifyKind, "test" | "device" | "activity">;

export const notifyKindOfPhase = (phase: AgentAwarenessPhase): AlertKind | null => {
  switch (phase) {
    case "waiting_for_approval":
      return "approval";
    case "waiting_for_input":
      return "input";
    case "completed":
      return "completed";
    case "failed":
      return "failed";
    default:
      return null;
  }
};

/** One alert per request or per run: the same wait seen twice is one notification. */
export const alertKeyOf = (kind: AlertKind, thread: AgentAwarenessThread): string =>
  kind === "approval" || kind === "input"
    ? `${kind}:${thread.pendingRuntimeRequest?.id ?? DateTime.formatIso(thread.updatedAt)}`
    : `${kind}:${thread.latestRunId ?? ""}`;

function truncateBotName(name: string, fallback: string): string {
  const normalized = name.replace(/\s+/gu, " ").trim();
  if (normalized.length === 0) return fallback;
  const chars = [...normalized];
  if (chars.length <= NOTIFY_BOT_NAME_MAX_CHARS) return normalized;
  return `${chars
    .slice(0, Math.max(1, NOTIFY_BOT_NAME_MAX_CHARS - 1))
    .join("")
    .trimEnd()}…`;
}

const RASTER_FAVICON_PATTERN = /\.(?:png|jpe?g|webp|gif)$/i;

export function buildNotifyBot(
  bot: Pick<Bot, "id" | "name">,
  project: Pick<Project, "projectIcon" | "faviconPath"> | null,
): NotifyBot {
  const name = truncateBotName(bot.name, bot.id);
  const icon = project?.projectIcon ?? null;
  if (icon?.kind === "lucide") {
    return {
      id: bot.id,
      name,
      icon: icon.name,
      color: icon.color,
      ...(icon.eyeColor === undefined ? {} : { eyeColor: icon.eyeColor }),
      ...(icon.bodyColor === undefined ? {} : { bodyColor: icon.bodyColor }),
    };
  }
  if (icon?.kind === "emoji") {
    return { id: bot.id, name, emoji: icon.emoji };
  }
  if (icon?.kind === "monogram") {
    return { id: bot.id, name, monogram: icon.text, color: icon.color };
  }
  const preset = botDefaultIcon(bot.id);
  const faviconPath = project?.faviconPath ?? null;
  const imageTag =
    faviconPath && RASTER_FAVICON_PATTERN.test(faviconPath)
      ? botNotificationImageTag(faviconPath)
      : undefined;
  return {
    id: bot.id,
    name,
    icon: preset.name,
    color: preset.color,
    ...(imageTag === undefined ? {} : { imageTag }),
  };
}

/**
 * Turns thread events into K3 relay notifications: approval or input needed, a run completed or
 * failed. Top-level threads only, once per request or run, completions confirmed after a short
 * hold, snoozed completions silent, and nothing for work that ended before this server started.
 */
export class RelayNotifyWatcher extends Context.Service<
  RelayNotifyWatcher,
  {
    readonly start: Effect.Effect<void, never, Scope.Scope>;
    readonly evaluate: (threadId: ThreadId) => Effect.Effect<void>;
  }
>()("t3/relay/k3relay/RelayNotifyWatcher") {}

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;
  const notifier = yield* RelayNotifier.RelayNotifier;
  const botService = Option.getOrUndefined(yield* Effect.serviceOption(BotService));
  const environmentId: EnvironmentId = yield* (yield* ServerEnvironment.ServerEnvironment)
    .getEnvironmentId;
  const startedAt = yield* Clock.currentTimeMillis;
  const alerted = new Map<ThreadId, string>();
  const pendingCompletion = new Map<
    ThreadId,
    { readonly key: string; readonly due: number; readonly rechecks: number }
  >();
  let enqueue: (threadId: ThreadId) => Effect.Effect<void> = () => Effect.void;

  const evaluateUnsafe = Effect.fn("RelayNotifyWatcher.evaluate")(function* (threadId: ThreadId) {
    const snapshot = yield* threads.getAgentAwarenessSnapshot(threadId);
    const thread = snapshot.threads[0] ?? null;
    if (thread === null || thread.archivedAt !== null || !isListedThreadLineage(thread.lineage)) {
      alerted.delete(threadId);
      pendingCompletion.delete(threadId);
      return;
    }
    const project = yield* projects.getById(thread.projectId);
    if (Option.isNone(project)) return;
    const state = projectThreadAwarenessV2({ environmentId, project: project.value, thread });
    const kind = state === null ? null : notifyKindOfPhase(state.phase);
    if (kind === null || (kind === "completed" && snoozedCompletion(thread, state))) {
      if (kind === null) alerted.delete(threadId);
      pendingCompletion.delete(threadId);
      return;
    }
    const key = alertKeyOf(kind, thread);
    if (alerted.get(threadId) === key) return;
    if (
      (kind === "completed" || kind === "failed") &&
      (thread.latestRunCompletedAt == null ||
        DateTime.toEpochMillis(thread.latestRunCompletedAt) <= startedAt)
    ) {
      // Ended before this server started: already told, or too late to matter.
      alerted.set(threadId, key);
      return;
    }
    if (kind === "completed") {
      const now = yield* Clock.currentTimeMillis;
      const pending = pendingCompletion.get(threadId);
      if (pending === undefined || pending.key !== key) {
        pendingCompletion.set(threadId, {
          key,
          due: now + COMPLETION_CONFIRM_MS,
          rechecks: 0,
        });
        yield* Effect.sleep(COMPLETION_CONFIRM_MS).pipe(
          Effect.andThen(Effect.suspend(() => enqueue(threadId))),
          Effect.forkDetach,
        );
        return;
      }
      if (now < pending.due) return;
    }
    const projection =
      typeof threads.getThreadProjection === "function"
        ? yield* threads
            .getThreadProjection(threadId)
            .pipe(Effect.catchCause(() => Effect.succeed(null)))
        : null;
    if (kind === "completed" && isThreadStillWorkingForNotification(thread, projection)) {
      // Queued follow-up, streaming output, monitor, or subagent work is still active.
      // Schedule a bounded recheck so completion is never permanently dropped if only
      // non-awareness events (e.g. message.updated streaming=false) finish the work.
      const current = pendingCompletion.get(threadId);
      const nextRechecks = (current?.rechecks ?? 0) + 1;
      if (nextRechecks <= MAX_WORKING_RECHECKS) {
        const now = yield* Clock.currentTimeMillis;
        pendingCompletion.set(threadId, {
          key,
          due: now + COMPLETION_CONFIRM_MS,
          rechecks: nextRechecks,
        });
        yield* Effect.sleep(COMPLETION_CONFIRM_MS).pipe(
          Effect.andThen(Effect.suspend(() => enqueue(threadId))),
          Effect.forkDetach,
        );
      } else {
        pendingCompletion.delete(threadId);
      }
      return;
    }
    pendingCompletion.delete(threadId);
    alerted.set(threadId, key);
    const content = extractNotificationContent(kind, thread, projection);
    const resolvedBot =
      botService === undefined ? null : yield* botService.resolveBotForThread(threadId);
    const botProject =
      resolvedBot === null
        ? null
        : resolvedBot.projectId === project.value.id
          ? project.value
          : Option.getOrNull(yield* projects.getById(resolvedBot.projectId));
    const bot = resolvedBot === null ? undefined : buildNotifyBot(resolvedBot, botProject);
    yield* notifier.notify({
      kind,
      threadId,
      projectId: resolvedBot?.projectId ?? thread.projectId,
      ...(content.title === undefined ? {} : { title: content.title }),
      ...(content.text === undefined ? {} : { text: content.text }),
      ...(content.requestId === undefined ? {} : { requestId: content.requestId }),
      ...(content.questionId === undefined ? {} : { questionId: content.questionId }),
      ...(bot === undefined ? {} : { bot }),
    });
  });

  const evaluate = (threadId: ThreadId) =>
    evaluateUnsafe(threadId).pipe(
      Effect.catchCause((cause) =>
        Effect.logDebug("K3 relay notification check failed", { threadId, cause }),
      ),
    );

  const worker = yield* makeAgentAwarenessPublishWorker(evaluate);
  enqueue = worker.enqueue;

  const isForegroundItem = makeForegroundWorkTracker();
  const start = forkParked(
    Stream.runForEach(threads.streamDomainEvents, (event) =>
      shouldPublishAgentAwarenessEvent(event, isForegroundItem(event))
        ? worker.enqueue(event.threadId)
        : Effect.void,
    ),
  );

  return RelayNotifyWatcher.of({
    start,
    evaluate: Effect.fn("RelayNotifyWatcher.evaluateNow")(function* (threadId: ThreadId) {
      yield* evaluate(threadId);
      yield* worker.drain;
    }),
  });
});

export const layer = Layer.effect(RelayNotifyWatcher, make);
