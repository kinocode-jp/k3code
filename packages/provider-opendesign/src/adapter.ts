import type { ProviderInstanceId, ProviderTurnId } from "@t3tools/contracts";
import * as A from "@t3tools/provider-core/server/ProviderAdapter";
import { derive } from "@t3tools/provider-core/server/IdAllocator";
import { makeProviderFailure } from "@t3tools/provider-core/server/failure";
import { turnScopedSelectionTransition } from "@t3tools/provider-core/server/selectionTransition";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { capabilities } from "./capabilities.ts";
import {
  isDaemonUnreachable,
  diagnostic,
  driver,
  parseOpenDesignModelSlug,
  problem,
  type Cli,
} from "./cli.ts";

// od run watch は連続タスクの途中でも end を出してから次の実行を監視する。
export function runEnd(current: string, data: { status: unknown; strategyTask?: unknown }) {
  const task = data.strategyTask;
  if (task && typeof task === "object") {
    if ("terminal" in task && task.terminal === true) {
      const outcome = "outcome" in task ? task.outcome : undefined;
      if (outcome === "canceled") return { run: current, status: "canceled" };
      if (outcome === "blocked") return { run: current, status: "blocked" };
      return { run: current, status: data.status };
    }
    const next =
      "activeRunId" in task && task.activeRunId !== current
        ? task.activeRunId
        : "nextRunId" in task
          ? task.nextRunId
          : undefined;
    if (typeof next === "string" && next !== current && /^[a-zA-Z0-9_][a-zA-Z0-9_-]*$/.test(next))
      return { run: next, status: undefined };
    if (data.status === "succeeded") return { run: current, status: undefined };
  }
  return { run: current, status: data.status };
}

const unsupported = () => Effect.fail(problem("OpenDesign CLI ではこの操作を利用できません。"));
function checkPolicy(policy: A.ProviderAdapterRuntimePolicy) {
  return policy.runtimeMode === "full-access" && policy.interactionMode !== "plan"
    ? Effect.void
    : Effect.fail(problem("OpenDesign CLI はフルアクセスの通常モードで利用できます。"));
}

export function makeAdapter(instanceId: ProviderInstanceId, cli: Cli) {
  return A.ProviderAdapter.of({
    driver,
    instanceId,
    getCapabilities: Effect.fn("OpenDesign.getCapabilities")(function () {
      return Effect.succeed(capabilities);
    }),
    planSelectionTransition: Effect.fn("OpenDesign.planSelectionTransition")(function () {
      return Effect.succeed(turnScopedSelectionTransition());
    }),
    openSession: Effect.fn("OpenDesign.openSession")(function* (
      input: A.ProviderAdapterOpenSessionInput,
    ) {
      yield* checkPolicy(input.runtimePolicy);
      yield* cli.probe;
      const { providerSessionId } = input;
      const scope = yield* Effect.scope;
      const now = yield* DateTime.now;
      const events = yield* Queue.unbounded<A.ProviderAdapterEvent>();
      const emit = (event: A.ProviderAdapterEvent) =>
        Queue.offer(events, event).pipe(Effect.asVoid);
      let active: { id: ProviderTurnId; run: string } | undefined;
      const startTurn = Effect.fn("OpenDesign.startTurn")(function* (
        t: A.ProviderAdapterTurnInput,
      ) {
        yield* checkPolicy(t.runtimePolicy);
        if (active) return yield* problem("OpenDesign は実行中です。");
        if (t.message.attachments.length)
          return yield* problem("OpenDesign CLI はテキストのみ送信できます。");
        const ref = t.providerThread.nativeThreadRef?.nativeId;
        if (!ref) return yield* problem("OpenDesign の会話 ID がありません。");
        const run = yield* cli.start(
          ref,
          t.message.text,
          t.runId,
          parseOpenDesignModelSlug(t.modelSelection.model),
        );
        const id = derive.providerTurn({ driver, nativeTurnId: run });
        const running = { id, run };
        active = running;
        const startedAt = yield* DateTime.now;
        const providerThreadId = t.providerThread.id;
        yield* emit({
          type: "provider_turn.updated",
          driver,
          threadId: t.threadId,
          providerTurn: {
            id,
            providerThreadId,
            nodeId: t.rootNodeId,
            runAttemptId: t.attemptId,
            nativeTurnRef: { driver, nativeId: run, strength: "strong" },
            ordinal: t.providerTurnOrdinal,
            status: "running",
            startedAt,
            completedAt: null,
          },
        });
        let text = "";
        let status: unknown;
        let reason: string | undefined;
        const publish = Effect.fn("OpenDesign.publish")(function* (streaming: boolean) {
          if (!text) return;
          const key = { driver, nativeItemId: run };
          const nodeId = derive.nodeFromProviderItem(key);
          const messageId = derive.messageFromProviderItem(key);
          const updatedAt = yield* DateTime.now;
          const common = {
            threadId: t.threadId,
            runId: t.runId,
            providerThreadId,
            providerTurnId: id,
            nativeItemRef: { driver, nativeId: run, strength: "weak" },
            startedAt,
            status: streaming ? "running" : "completed",
            completedAt: streaming ? null : updatedAt,
          } as const;
          yield* emit({
            type: "node.updated",
            driver,
            node: {
              ...common,
              id: nodeId,
              parentNodeId: t.rootNodeId,
              rootNodeId: t.rootNodeId,
              kind: "assistant_message",
              countsForRun: false,
              runtimeRequestId: null,
              checkpointScopeId: null,
            },
          });
          yield* emit({
            type: "turn_item.updated",
            driver,
            turnItem: {
              ...common,
              id: derive.turnItemFromProviderItem(key),
              nodeId,
              parentItemId: null,
              ordinal: 1,
              updatedAt,
              title: null,
              type: "assistant_message",
              messageId,
              text,
              streaming,
            },
          });
          yield* emit({
            type: "message.updated",
            driver,
            message: {
              id: messageId,
              threadId: t.threadId,
              runId: t.runId,
              nodeId,
              role: "assistant",
              text,
              attachments: [],
              streaming,
              createdBy: "agent",
              creationSource: "provider",
              createdAt: startedAt,
              updatedAt,
            },
          });
        });
        // 再接続後の watch が返す履歴を本文に重ねない。
        let replay = "";
        const watch = cli.watch(run, ({ event, data }) => {
          if (event === "error") reason = diagnostic(JSON.stringify(data) ?? "") ?? reason;
          if (!data || typeof data !== "object") return Effect.void;
          if (
            event === "agent" &&
            "type" in data &&
            data.type === "text_delta" &&
            "delta" in data &&
            typeof data.delta === "string"
          ) {
            if (replay) {
              if (replay.startsWith(data.delta)) {
                replay = replay.slice(data.delta.length);
                return Effect.void;
              }
              replay = "";
            }
            text += data.delta;
            return publish(true);
          }
          if (event === "end" && "status" in data) {
            const end = runEnd(running.run, data);
            running.run = end.run;
            status = end.status;
            if (status === undefined) {
              reason = undefined;
              // 次の実行の出力が後ろに続くので、途中の実行の候補はここで除く。
              text = text.replace(/(^|\n)<k3-suggestions>\[.*\]<\/k3-suggestions>\s*$/, "$1");
            }
            if (status === "blocked")
              reason =
                "OpenDesign がタスクを続行できません。プロジェクトで停止理由を確認してください。";
            if ("failureDetail" in data)
              reason = diagnostic(JSON.stringify(data.failureDetail) ?? "") ?? reason;
            if ("artifactPaths" in data && Array.isArray(data.artifactPaths)) {
              const paths = data.artifactPaths.filter((path: unknown) => typeof path === "string");
              if (paths.length) {
                const list = "\n\nOpenDesign の生成ファイル\n" + paths.join("\n");
                // 次の入力の候補は本文の末尾でないと取り出せないので、一覧はその前に入れる。
                const tag = text.lastIndexOf("\n<k3-suggestions>");
                text = tag < 0 ? text + list : text.slice(0, tag) + list + text.slice(tag);
              }
            }
          }
          return Effect.void;
        });
        yield* Effect.gen(function* () {
          let result = yield* Effect.result(watch);
          // 終了イベントなしの EOF も切断とみなし、同じ実行 ID の監視だけを再開する。
          if (
            cli.useDesktop &&
            status === undefined &&
            (result._tag === "Success" || isDaemonUnreachable(result.failure.detail))
          ) {
            replay = text;
            result = yield* Effect.result(Effect.andThen(cli.reconnect, watch));
          }
          const cancelFailed =
            !status && (yield* Effect.result(cli.cancel(running.run)))._tag === "Failure";
          const terminal = {
            type: "turn.terminal",
            driver,
            providerThreadId,
            providerTurnId: id,
            runOrdinal: t.runOrdinal,
            threadDisposition: "reusable",
          } as const;
          if (result._tag === "Success" && status === "succeeded" && !text)
            text = "OpenDesign で処理が完了しました。";
          yield* publish(false);
          active = undefined;
          if (status === "canceled" || (result._tag === "Success" && status === "succeeded")) {
            yield* emit({
              ...terminal,
              status: status === "succeeded" ? "completed" : "interrupted",
              failure: null,
            });
          } else {
            const message =
              (reason ??
                (result._tag === "Failure"
                  ? result.failure.detail
                  : "OpenDesign の処理が完了しませんでした。プロジェクトを確認してください。")) +
              (cancelFailed
                ? " 中止を確認できません。OpenDesign で実行状態を確認してください。"
                : "");
            yield* emit({
              ...terminal,
              status: "failed",
              failureItemOrdinal: text ? 2 : 1,
              failure: makeProviderFailure({ message }),
            });
          }
        }).pipe(
          Effect.onInterrupt(() => cli.cancel(running.run).pipe(Effect.ignore)),
          Effect.interruptible,
          Effect.forkIn(scope),
        );
      }, Effect.uninterruptible);
      return {
        driver,
        instanceId,
        providerSessionId,
        providerSession: {
          id: providerSessionId,
          driver,
          providerInstanceId: instanceId,
          status: "ready",
          cwd: input.runtimePolicy.cwd ?? ".",
          model: input.modelSelection.model,
          capabilities,
          extensionStatuses: [],
          createdAt: now,
          updatedAt: now,
          lastError: null,
        },
        events: Stream.fromQueue(events),
        ensureThread: Effect.fn("OpenDesign.ensureThread")(function* ({
          threadId,
          existingProviderThread,
          forceNewNativeThread,
        }: A.ProviderAdapterEnsureThreadInput) {
          if (existingProviderThread?.nativeThreadRef?.nativeId && !forceNewNativeThread)
            return { ...existingProviderThread, providerSessionId };
          const nativeId = yield* cli.create;
          const nativeThreadRef = { driver, nativeId, strength: "strong" } as const;
          // 切り替え時に先に保存された行を引き継ぎ、引き継ぎ先の ID を変えない。
          if (existingProviderThread)
            return {
              ...existingProviderThread,
              providerSessionId,
              nativeThreadRef,
              nativeConversationHeadRef: null,
            };
          return {
            id: derive.providerThread({ driver, nativeThreadId: nativeId }),
            driver,
            providerInstanceId: instanceId,
            providerSessionId,
            appThreadId: threadId,
            ownerNodeId: null,
            nativeThreadRef,
            nativeConversationHeadRef: null,
            status: "idle",
            firstRunOrdinal: null,
            lastRunOrdinal: null,
            handoffIds: [],
            forkedFrom: null,
            pendingBackgroundTasks: [],
            createdAt: now,
            updatedAt: now,
          } as const;
        }),
        resumeThread: ({ providerThread }) =>
          Effect.succeed({ ...providerThread, providerSessionId }),
        startTurn,
        interruptTurn: ({ providerTurnId }) =>
          active?.id === providerTurnId ? cli.cancel(active.run) : Effect.void,
        steerTurn: unsupported,
        readThreadSnapshot: unsupported,
        respondToRuntimeRequest: unsupported,
        rollbackThread: unsupported,
        forkThread: unsupported,
      } satisfies A.ProviderAdapterSessionRuntime;
    }),
  });
}
