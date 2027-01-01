import type { EnvironmentId, OrchestrationV2Run, RunId, ServerProvider } from "@t3tools/contracts";
import { useRef, useSyncExternalStore } from "react";
import * as Effect from "effect/Effect";
import { runtime } from "../../lib/runtime";

import type { Thread } from "../../types";
import { useServerConfigs } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import { offeredPromptSuggestion } from "@t3tools/client-runtime/state/thread-activity-announcement";

// Dismissed suggestions, keyed by environment and run, shared by every mounted composer and kept
// across remounts. Run ids derive from thread ids, which can repeat across environments.
let dismissedKeys: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
const subscribeDismissed = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const readDismissed = () => dismissedKeys;
const dismissKey = (environmentId: EnvironmentId, runId: RunId) => `${environmentId}\u0000${runId}`;

// 受信時に下書きや承認画面があると候補はまだ見えない。実際に画面内に入った時だけ記録する。
function useSuggestionDisplay(runId: RunId | undefined) {
  const last = useRef<RunId | undefined>(undefined);
  return (element: HTMLElement | null) => {
    if (!element || !runId || last.current === runId) return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting) || !element.isConnected) return;
      observer.disconnect();
      if (last.current === runId) return;
      last.current = runId;
      runtime.runFork(
        Effect.void.pipe(
          Effect.withSpan("geminiWeb.prompt-suggestion.displayed", {
            attributes: { runId },
          }),
        ),
      );
    });
    observer.observe(element);
    return () => observer.disconnect();
  };
}

/**
 * The suggestion to insert when Tab or the hint accepts it. The hint unmounts a render after
 * typing starts, so a late accept must not prepend the suggestion to a draft that has text.
 */
export function promptSuggestionToAccept(suggestion: string | null, draft: string): string | null {
  return draft.length === 0 ? suggestion : null;
}

/**
 * The provider's predicted next prompt, while the run that produced it is the thread's latest
 * completed run and Escape has not dismissed it.
 */
export function usePromptSuggestion(
  environmentId: EnvironmentId,
  thread: Thread | undefined,
  runs: ReadonlyArray<OrchestrationV2Run>,
  providers: ReadonlyArray<ServerProvider>,
): {
  readonly displayRef: (element: HTMLElement | null) => void | (() => void);
  readonly suggestion: string | null;
  readonly alternatives: readonly string[];
  readonly dismiss: () => void;
} {
  // Older servers decode the missing setting as false, so true also proves the method exists.
  const enabled = useServerConfigs().get(environmentId)?.settings.promptSuggestionsEnabled === true;
  const { data } = useEnvironmentQuery(
    // A local draft has no run, and so no suggestion, until its first send.
    enabled && thread?.latestRun
      ? orchestrationEnvironment.v2.promptSuggestion({
          environmentId,
          input: { threadId: thread.id },
        })
      : null,
  );
  const dismissed = useSyncExternalStore(subscribeDismissed, readDismissed);
  const offered = offeredPromptSuggestion(data, thread?.latestRun, runs);
  const source = offered && runs.findLast((run) => run.id === offered.runId);
  const gemini =
    source &&
    providers.some(
      (provider) =>
        provider.instanceId === source.providerInstanceId && provider.driver === "geminiWeb",
    );
  const displayRef = useSuggestionDisplay(gemini ? offered?.runId : undefined);
  return {
    displayRef,
    suggestion:
      offered && !dismissed.has(dismissKey(environmentId, offered.runId)) ? offered.text : null,
    alternatives: offered?.alternatives ?? [],
    dismiss: () => {
      if (offered === null) return;
      dismissedKeys = new Set(dismissedKeys).add(dismissKey(environmentId, offered.runId));
      for (const listener of listeners) listener();
    },
  };
}
