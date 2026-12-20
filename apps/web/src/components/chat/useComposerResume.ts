import { useMessages } from "gt-react";
import { msg } from "gt-react";
import { MANUAL_PROVIDER_FALLBACK_CONTINUATION_PROMPT } from "@t3tools/shared/serverSettings";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";

import {
  type EnvironmentId,
  type ModelSelection,
  type ProviderInstanceId,
  type ProviderInteractionMode,
  type RunId,
  type RuntimeMode,
} from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { useState } from "react";
import { newMessageId } from "~/lib/utils";
import type { ComposerHandleRef } from "../../composerHandleContext";
import { DEFAULT_INTERACTION_MODE } from "../../types";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import type { makeThreadErrorSetter } from "../ChatView.logic";
import { draftSendState } from "./chatViewSend";
import type { useTimelineFollow } from "./useTimelineFollow";
import type { useUsageLimitsPanel } from "./useUsageLimitsPanel";

interface ComposerResumeInput {
  readonly environmentId: EnvironmentId;
  readonly routeThreadKey: string;
  readonly currentRouteThreadKeyRef: { readonly current: string | null };
  readonly activeThread: EnvironmentThreadShell | undefined;
  readonly resumableRunId: RunId | null;
  readonly hasHeldQueuedRuns: boolean;
  readonly heldQueuedUserRuns?: ReadonlyArray<{
    readonly runId: RunId;
    readonly text: string;
    readonly instanceId: ProviderInstanceId | null;
  }>;
  readonly canResume: boolean;
  readonly canRetryFallback?: boolean;
  readonly isSendBusy: boolean;
  readonly isRevertingCheckpoint: boolean;
  readonly threadDetailLoading: boolean;
  readonly activeEnvironmentUnavailable: boolean;
  readonly runtimeMode: RuntimeMode;
  readonly localCheckoutBranchMismatch: { readonly currentBranch: string } | null;
  readonly composerRef: ComposerHandleRef;
  readonly persistThreadSettingsForNextTurn: (input: {
    threadId: EnvironmentThreadShell["id"];
    createdAt: string;
    branch?: string;
    modelSelection?: ModelSelection;
    runtimeMode: RuntimeMode;
    interactionMode: ProviderInteractionMode;
  }) => Promise<AtomCommandResult<void, unknown>>;
  readonly clearUsageLimitsFor: ReturnType<typeof useUsageLimitsPanel>["clearFor"];
  readonly scrollToEnd: ReturnType<typeof useTimelineFollow>["scrollToEnd"];
  readonly setThreadError: ReturnType<typeof makeThreadErrorSetter>;
}

/**
 * Resumes an interrupted run and/or releases the turns held
 * in its queue. Shares the per-route send lock with the composer's send paths.
 */
export function useComposerResume(input: ComposerResumeInput) {
  const m = useMessages();
  const {
    environmentId,
    routeThreadKey,
    currentRouteThreadKeyRef,
    activeThread,
    resumableRunId,
    hasHeldQueuedRuns,
    heldQueuedUserRuns = [],
    canResume,
    canRetryFallback = canResume,
    isSendBusy,
    isRevertingCheckpoint,
    threadDetailLoading,
    activeEnvironmentUnavailable,
    runtimeMode,
    localCheckoutBranchMismatch,
    composerRef,
    persistThreadSettingsForNextTurn,
    clearUsageLimitsFor,
    scrollToEnd,
    setThreadError,
  } = input;
  const startThreadTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });
  const resumeThreadQueue = useOrchestrationCommand(threadEnvironment.resumeThreadQueue, {
    reportFailure: false,
  });
  const editQueuedRun = useOrchestrationCommand(threadEnvironment.editQueuedRun, {
    reportFailure: false,
  });
  const [resumingThreadKeys, setResumingThreadKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const isResuming = resumingThreadKeys.has(routeThreadKey);
  const { sendInFlight: sendInFlightRef } = draftSendState(routeThreadKey);

  const onResume = async (options?: {
    readonly modelSelection?: ModelSelection;
    readonly failedInstanceId?: ProviderInstanceId;
    readonly fallbackContinue?: boolean;
  }) => {
    const canFallbackTurn = options?.fallbackContinue === true && canRetryFallback;
    if (
      !activeThread ||
      (!canResume && !canFallbackTurn) ||
      isSendBusy ||
      isResuming ||
      isRevertingCheckpoint ||
      threadDetailLoading ||
      activeEnvironmentUnavailable ||
      sendInFlightRef.current
    ) {
      return;
    }
    const threadId = activeThread.id;
    sendInFlightRef.current = true;
    setResumingThreadKeys((current) => new Set(current).add(routeThreadKey));
    setThreadError(threadId, null);
    const retargetHeldQueuedRuns = async (
      nextSelection: ModelSelection,
      failedInstanceId: ProviderInstanceId | undefined,
    ) => {
      for (const queued of heldQueuedUserRuns) {
        if (
          failedInstanceId !== undefined &&
          queued.instanceId !== null &&
          queued.instanceId !== failedInstanceId
        ) {
          continue;
        }
        if (queued.text.trim().length === 0) continue;
        const edited = await editQueuedRun({
          environmentId,
          input: {
            threadId,
            runId: queued.runId,
            text: queued.text,
            modelSelection: nextSelection,
          },
        });
        if (edited._tag === "Failure") return edited;
      }
      return null;
    };
    // Commands settle into a result, so this always runs.
    const resume = async () => {
      // Read before the first await: the composer follows the route, so after the user switches
      // threads it holds the other thread's model.
      const modelSelection =
        options?.modelSelection ?? composerRef.current?.getSendContext().selectedModelSelection;
      if (resumableRunId === null && !canFallbackTurn) {
        if (options?.modelSelection !== undefined) {
          const settingsResult = await persistThreadSettingsForNextTurn({
            threadId,
            createdAt: new Date().toISOString(),
            ...(localCheckoutBranchMismatch
              ? { branch: localCheckoutBranchMismatch.currentBranch }
              : {}),
            modelSelection: options.modelSelection,
            runtimeMode,
            interactionMode: DEFAULT_INTERACTION_MODE,
          });
          if (settingsResult._tag === "Failure") return settingsResult;
          const retargetResult = await retargetHeldQueuedRuns(
            options.modelSelection,
            options.failedInstanceId,
          );
          if (retargetResult !== null) return retargetResult;
        }
        return resumeThreadQueue({ environmentId, input: { threadId } });
      }
      const createdAt = new Date().toISOString();
      const settingsResult = await persistThreadSettingsForNextTurn({
        threadId,
        createdAt,
        ...(localCheckoutBranchMismatch
          ? { branch: localCheckoutBranchMismatch.currentBranch }
          : {}),
        ...(options?.modelSelection ? { modelSelection: options.modelSelection } : {}),
        runtimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
      });
      if (settingsResult._tag === "Failure") return settingsResult;
      const turnResult = await startThreadTurn({
        environmentId,
        input: {
          threadId,
          ...(resumableRunId !== null ? { manualContinuationOfRunId: resumableRunId } : {}),
          ...(modelSelection ? { modelSelection } : {}),
          message: {
            messageId: newMessageId(),
            role: "user",
            text: resumableRunId === null ? MANUAL_PROVIDER_FALLBACK_CONTINUATION_PROMPT : "",
            attachments: [],
          },
          runtimeMode,
          interactionMode: DEFAULT_INTERACTION_MODE,
          dispatchMode: "start",
        },
      });
      if (turnResult._tag === "Failure" || !hasHeldQueuedRuns) return turnResult;
      clearUsageLimitsFor(routeThreadKey);
      if (options?.modelSelection !== undefined) {
        const retargetResult = await retargetHeldQueuedRuns(
          options.modelSelection,
          options.failedInstanceId,
        );
        if (retargetResult !== null) return retargetResult;
      }
      return resumeThreadQueue({ environmentId, input: { threadId } });
    };
    const result = await resume();
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        setThreadError(
          threadId,
          thrownErrorMessage(error, m) ?? m(msg("Could not resume thread.")),
        );
      }
    } else {
      clearUsageLimitsFor(routeThreadKey);
      if (currentRouteThreadKeyRef.current === routeThreadKey) scrollToEnd();
    }
    sendInFlightRef.current = false;
    setResumingThreadKeys((current) => {
      const next = new Set(current);
      next.delete(routeThreadKey);
      return next;
    });
  };

  return { onResume, isResuming };
}
