/**
 * Shows an inline confirmation card without blocking the MCP call (provider CLIs abandon
 * long calls); answering applies the choice and wakes the thread via notification.
 */
import {
  CommandId,
  type ComputerUseMcpRequestEnableInput,
  type ComputerUseMcpRequestEnableResult,
  type ComputerUseRequestAnswerInput,
  ComputerUseRequestError,
  type ComputerUseRequestStatus,
  MessageId,
  type NodeId,
  type OrchestrationV2Notification,
  type OrchestrationV2TurnItem,
  OrchestratorMcpFailure,
  type RunId,
  type ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ComputerUseService from "./ComputerUseService.ts";

type ComputerUseRequestItem = Extract<
  OrchestrationV2TurnItem,
  { readonly type: "computer_use_request" }
>;

type ComputerUseRequestAsk = Pick<
  ComputerUseRequestItem,
  "id" | "threadId" | "reason" | "needsDownload"
> & {
  readonly runId: RunId;
  readonly nodeId: NodeId;
};

type ComputerUseRequestOutcome = {
  readonly computerUseStatus: ComputerUseRequestStatus;
  readonly failure?: string;
};

type ComputerUseRequestWake = {
  readonly messageId: MessageId;
  readonly text: string;
  readonly notification: OrchestrationV2Notification;
};

const cardId = (threadId: ThreadId, requestNamespace: string, key: string) =>
  TurnItemId.make(
    `turn-item:computer-use-request:${encodeURIComponent(threadId)}:${encodeURIComponent(requestNamespace)}:${encodeURIComponent(key)}`,
  );

const pendingResult = (
  turnItemId: TurnItemId,
  needsDownload: boolean,
): ComputerUseMcpRequestEnableResult => ({
  status: "pending",
  turnItemId,
  needsDownload,
  message:
    "Asked the user via an inline confirmation card to enable Desktop Automation. End your turn and wait; K3 Code will wake this thread once they answer.",
});

const resultOf = (card: ComputerUseRequestItem): ComputerUseMcpRequestEnableResult => {
  switch (card.computerUseStatus) {
    case "pending":
      return pendingResult(card.id, card.needsDownload);
    case "enabled":
      return {
        status: "enabled",
        message:
          "Desktop Automation is enabled and ready. Call `computer_use_status` or `computer_use_call`.",
      };
    case "failed":
      return {
        status: "failed",
        message: card.failure ?? "Could not enable Desktop Automation.",
      };
    case "declined":
    case "cancelled":
      return { status: card.computerUseStatus };
  }
};

const outcomeNotice = (
  outcome: ComputerUseRequestOutcome,
  installedVersion?: string | null,
): Omit<ComputerUseRequestWake, "messageId"> => {
  switch (outcome.computerUseStatus) {
    case "enabled": {
      const suffix = installedVersion ? ` (cua-driver v${installedVersion})` : "";
      return {
        text: `The user approved and enabled Desktop Automation${suffix}. You can now call \`computer_use_status\` and \`computer_use_call\` to continue your task.`,
        notification: {
          source: { kind: "background_task" },
          outcome: "completed",
          summary: "Enabled Desktop Automation",
        },
      };
    }
    case "failed":
      return {
        text: `Enabling Desktop Automation failed: ${outcome.failure ?? "setup error"}. Inform the user or retry later.`,
        notification: {
          source: { kind: "background_task" },
          outcome: "failed",
          summary: "Could not enable Desktop Automation",
        },
      };
    default:
      return {
        text: "The user declined enabling Desktop Automation. Do not attempt desktop automation unless they ask again.",
        notification: {
          source: { kind: "background_task" },
          outcome: "cancelled",
          summary: "Declined Desktop Automation",
        },
      };
  }
};

export class ComputerUseRequests extends Context.Service<
  ComputerUseRequests,
  {
    readonly requestEnable: (
      scope: McpInvocationContext.McpInvocationScope,
      input: ComputerUseMcpRequestEnableInput,
    ) => Effect.Effect<ComputerUseMcpRequestEnableResult, OrchestratorMcpFailure>;
    readonly answer: (
      input: ComputerUseRequestAnswerInput,
    ) => Effect.Effect<void, ComputerUseRequestError>;
  }
>()("t3/computerUse/ComputerUseRequests") {}

export const make = Effect.fnUntraced(function* ({
  threadManagement,
}: {
  readonly threadManagement: Pick<
    ThreadManagementService.ThreadManagementService["Service"],
    "getThreadRecords" | "dispatch"
  >;
}) {
  const computerUse = yield* ComputerUseService.ComputerUseService;
  const random = yield* SecureRandom.SecureRandom;
  const answerLocks = yield* KeyedLock.make<TurnItemId>();

  const readCard = (threadId: ThreadId, turnItemId: TurnItemId) =>
    threadManagement
      .getThreadRecords(threadId, ["turnItems"], {
        turnItemTypes: ["computer_use_request"],
        messageRoles: [],
      })
      .pipe(
        Effect.map((records) => {
          const item = records.turnItems.find((candidate) => candidate.id === turnItemId);
          return item?.type === "computer_use_request" && records.thread.deletedAt === null
            ? item
            : undefined;
        }),
      );

  const record = (
    card: ComputerUseRequestAsk,
    outcome: ComputerUseRequestOutcome,
    commandId: CommandId,
    wake?: ComputerUseRequestWake,
  ) =>
    threadManagement.dispatch({
      type: "computer_use_request.record",
      commandId,
      threadId: card.threadId,
      runId: card.runId,
      nodeId: card.nodeId,
      turnItemId: card.id,
      reason: card.reason,
      needsDownload: card.needsDownload,
      computerUseStatus: outcome.computerUseStatus,
      ...(outcome.failure === undefined ? {} : { failure: outcome.failure }),
      ...(wake === undefined ? {} : { wake }),
    });

  const closeAsEnabled = (threadId: ThreadId, turnItemId: TurnItemId) =>
    answerLocks.withLock(
      turnItemId,
      Effect.gen(function* () {
        const card = yield* readCard(threadId, turnItemId);
        if (
          card === undefined ||
          card.computerUseStatus !== "pending" ||
          card.runId === null ||
          card.nodeId === null
        ) {
          return;
        }
        yield* record(
          {
            id: card.id,
            threadId: card.threadId,
            runId: card.runId,
            nodeId: card.nodeId,
            reason: card.reason,
            needsDownload: card.needsDownload,
          },
          { computerUseStatus: "enabled" },
          CommandId.make(`computer-use-request:${card.id}:enabled-on-retry`),
        );
      }),
    );

  const requestEnable: ComputerUseRequests["Service"]["requestEnable"] = Effect.fn(
    "ComputerUseRequests.requestEnable",
  )(function* (scope, input) {
    const threadScope = yield* McpInvocationContext.requireThreadScope(
      scope,
      "computer_use_request_enable",
    );
    const threadId = threadScope.thread.threadId;

    const currentState = yield* computerUse.getState;
    if (!currentState.supported) {
      return yield* new OrchestratorMcpFailure({
        code: "capability_denied",
        message: `Desktop Automation is not supported on ${currentState.platform}/${currentState.arch}.`,
      });
    }
    if (currentState.enabled && currentState.installState === "installed") {
      if (input.clientRequestId !== undefined) {
        yield* closeAsEnabled(
          threadId,
          cardId(threadId, scope.requestNamespace, input.clientRequestId),
        ).pipe(Effect.ignore);
      }
      return {
        status: "already_enabled" as const,
        ready: true,
        message:
          "Desktop Automation is already enabled and ready. Call `computer_use_status` or `computer_use_call`.",
      };
    }

    const unreadable = () =>
      new OrchestratorMcpFailure({
        code: "orchestration_error",
        message: "Unable to read the desktop automation confirmation request.",
      });

    const key = input.clientRequestId ?? (yield* random.uuidV4());
    const turnItemId = cardId(threadId, scope.requestNamespace, key);
    if (input.clientRequestId !== undefined) {
      const existing = yield* readCard(threadId, turnItemId).pipe(Effect.mapError(unreadable));
      if (existing !== undefined) return resultOf(existing);
    }

    const parent = yield* threadManagement
      .getThreadRecords(threadId, ["runs"], { messageRoles: [] })
      .pipe(Effect.mapError(unreadable));
    const run = ThreadManagementService.latestActiveRun(parent);
    if (
      run === undefined ||
      run.rootNodeId === null ||
      run.providerInstanceId !== threadScope.thread.providerInstanceId
    ) {
      return yield* new OrchestratorMcpFailure({
        code: "parent_not_active",
        message:
          "Requesting Desktop Automation requires an active run owned by this MCP provider session.",
      });
    }

    const needsDownload = currentState.installState !== "installed";
    yield* record(
      {
        id: turnItemId,
        threadId,
        runId: run.id,
        nodeId: run.rootNodeId,
        reason: input.reason,
        needsDownload,
      },
      { computerUseStatus: "pending" },
      CommandId.make(
        `command:mcp:${encodeURIComponent(scope.requestNamespace)}:computer-use-pending:${encodeURIComponent(key)}`,
      ),
    ).pipe(
      Effect.tapError((error) =>
        Effect.logWarning("自動操作の確認カードを記録できませんでした", error._tag),
      ),
      Effect.mapError(
        () =>
          new OrchestratorMcpFailure({
            code: "orchestration_error",
            message: "Could not show the desktop automation confirmation card.",
          }),
      ),
    );

    return pendingResult(turnItemId, needsDownload);
  });

  const answer: ComputerUseRequests["Service"]["answer"] = Effect.fn("ComputerUseRequests.answer")(
    function* (input) {
      const card = yield* readCard(input.threadId, input.turnItemId).pipe(
        Effect.mapError((cause) => new ComputerUseRequestError({ reason: "record_failed", cause })),
      );
      if (card === undefined || card.runId === null || card.nodeId === null) {
        return yield* new ComputerUseRequestError({ reason: "not_found" });
      }
      if (card.computerUseStatus !== "pending") {
        return yield* new ComputerUseRequestError({ reason: "not_pending" });
      }

      let outcome: ComputerUseRequestOutcome;
      let installedVersion: string | null | undefined;
      if (input.answer === "decline") {
        outcome = { computerUseStatus: "declined" };
      } else {
        const enabledResult = yield* Effect.result(computerUse.setEnabled(true));
        // If the thread was stopped/archived while downloading, revert the global toggle and stop.
        const afterCard = yield* readCard(input.threadId, input.turnItemId).pipe(
          Effect.orElseSucceed(() => undefined),
        );
        if (afterCard === undefined || afterCard.computerUseStatus !== "pending") {
          if (enabledResult._tag === "Success") {
            yield* computerUse.setEnabled(false).pipe(Effect.ignore);
          }
          return yield* new ComputerUseRequestError({ reason: "not_pending" });
        }
        if (enabledResult._tag === "Success") {
          outcome = { computerUseStatus: "enabled" };
          installedVersion = enabledResult.success.installedVersion;
        } else {
          outcome = {
            computerUseStatus: "failed",
            failure: enabledResult.failure.message,
          };
        }
      }

      const wake: ComputerUseRequestWake = {
        messageId: MessageId.make(`msg:computer-use-request:${yield* random.uuidV7()}`),
        ...outcomeNotice(outcome, installedVersion),
      };

      yield* record(
        {
          id: card.id,
          threadId: card.threadId,
          runId: card.runId,
          nodeId: card.nodeId,
          reason: card.reason,
          needsDownload: card.needsDownload,
        },
        outcome,
        CommandId.make(`computer-use-request:${card.id}:answer`),
        wake,
      ).pipe(
        Effect.mapError((cause) => new ComputerUseRequestError({ reason: "record_failed", cause })),
      );

      if (outcome.computerUseStatus === "failed") {
        return yield* new ComputerUseRequestError({
          reason: "enable_failed",
          ...(outcome.failure === undefined ? {} : { detail: outcome.failure }),
        });
      }
    },
    (effect, input) => effect.pipe((inner) => answerLocks.withLock(input.turnItemId, inner)),
  );

  return ComputerUseRequests.of({ requestEnable, answer });
});

export const layer = Layer.effect(
  ComputerUseRequests,
  Effect.gen(function* () {
    return yield* make({
      threadManagement: yield* ThreadManagementService.ThreadManagementService,
    });
  }),
);
