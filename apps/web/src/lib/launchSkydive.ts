import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  MAX_SKYDIVE_PROMPT_LENGTH,
  type EnvironmentId,
} from "@t3tools/contracts";
import { msg } from "gt-react";

import { useComposerDraftStore } from "../composerDraftStore";
import { toastManager } from "../components/ui/toast";
import { m } from "../i18n/messages";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { computerUseEnvironment } from "../state/computerUse";
import { readPrimaryEnvironmentId } from "../state/environments";
import { formatEnvironmentQueryError } from "../state/query";
import { readEnvironmentScope } from "../state/session";
import type { ThreadRouteTarget } from "../threadRoutes";

function truncateSkydivePrompt(text: string): {
  readonly prompt: string;
  readonly truncated: boolean;
} {
  if (text.length <= MAX_SKYDIVE_PROMPT_LENGTH) {
    return { prompt: text, truncated: false };
  }
  let end = MAX_SKYDIVE_PROMPT_LENGTH;
  // Avoid splitting a UTF-16 surrogate pair at the truncation boundary.
  const lastCodeUnit = text.charCodeAt(end - 1);
  if (lastCodeUnit >= 0xd800 && lastCodeUnit <= 0xdbff) {
    end -= 1;
  }
  return { prompt: text.slice(0, end), truncated: true };
}

export async function launchSkydiveForEnvironment(input: {
  readonly environmentId: EnvironmentId | null;
  readonly prompt?: string | undefined;
}): Promise<boolean> {
  const environmentId = input.environmentId ?? readPrimaryEnvironmentId();
  if (environmentId === null) {
    toastManager.add({
      type: "error",
      title: m(msg("Could not launch OpenAI Skydive")),
      description: m(msg("Connect to an environment first.")),
    });
    return false;
  }

  if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
    toastManager.add({
      type: "error",
      title: m(msg("Could not launch OpenAI Skydive")),
      description: m(msg("You do not have permission to launch Skydive on this environment.")),
    });
    return false;
  }

  const trimmedPrompt = input.prompt?.trim() ?? "";
  const prepared =
    trimmedPrompt.length > 0
      ? truncateSkydivePrompt(trimmedPrompt)
      : { prompt: "", truncated: false };
  const result = await runAtomCommand(
    appAtomRegistry,
    computerUseEnvironment.launchSkydive,
    {
      environmentId,
      input: prepared.prompt.length > 0 ? { prompt: prepared.prompt } : {},
    },
    { label: "launch skydive", reportFailure: false },
  );

  if (result._tag === "Failure") {
    toastManager.add({
      type: "error",
      title: m(msg("Could not launch OpenAI Skydive")),
      description: formatEnvironmentQueryError(result.cause, m),
    });
    return false;
  }

  if (result._tag === "Success") {
    toastManager.add({
      type: "success",
      title: m(msg("Opened OpenAI Skydive")),
      ...(result.value.promptCopied
        ? {
            description: m(
              prepared.truncated
                ? msg(
                    "Draft was truncated to fit and copied to clipboard. Press Command+D then Command+V in Skydive to paste.",
                  )
                : msg(
                    "Prompt copied to clipboard. Press Command+D then Command+V in Skydive to paste.",
                  ),
            ),
          }
        : {}),
    });
    return true;
  }

  return false;
}

export async function launchSkydiveFromRouteTarget(
  routeTarget: ThreadRouteTarget | null,
  fallbackEnvironmentId: EnvironmentId | null = null,
): Promise<boolean> {
  const draftStore = useComposerDraftStore.getState();
  if (routeTarget?.kind === "server") {
    const prompt = draftStore.getComposerDraft(routeTarget.threadRef)?.prompt;
    return launchSkydiveForEnvironment({
      environmentId: routeTarget.threadRef.environmentId,
      prompt,
    });
  }
  if (routeTarget?.kind === "draft") {
    const draftSession = draftStore.getDraftSession(routeTarget.draftId);
    const prompt = draftStore.getComposerDraft(routeTarget.draftId)?.prompt;
    return launchSkydiveForEnvironment({
      environmentId: draftSession?.environmentId ?? fallbackEnvironmentId,
      prompt,
    });
  }
  return launchSkydiveForEnvironment({
    environmentId: fallbackEnvironmentId,
  });
}
