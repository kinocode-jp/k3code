import { EnvironmentId, MessageId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Notifications from "expo-notifications";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  environmentThreadDetails,
  environmentThreadShells,
  threadEnvironment,
} from "../../state/threads";

export const AGENT_INPUT_REPLY_CATEGORY = "agent_input_reply";
export const AGENT_REPLY_ACTION_ID = "reply";

const RETRY_DELAYS_MS = [1_000, 2_000, 3_000] as const;

export interface InlineNotificationReplyInput {
  readonly environmentId: string;
  readonly threadId: string;
  readonly text: string;
  readonly requestId?: string | undefined;
  readonly questionId?: string | undefined;
}

/**
 * Registers the OS notification category that exposes an inline text-input reply action
 * for agent question / completion notifications (iOS `UNTextInputNotificationAction`).
 */
export async function registerAgentNotificationCategories(): Promise<void> {
  if (typeof Notifications.setNotificationCategoryAsync !== "function") return;
  try {
    await Notifications.setNotificationCategoryAsync(AGENT_INPUT_REPLY_CATEGORY, [
      {
        identifier: AGENT_REPLY_ACTION_ID,
        buttonTitle: m(msg("Reply")),
        textInput: {
          submitButtonTitle: m(msg("Send")),
          placeholder: m(msg("Type a reply…")),
        },
        options: {
          opensAppToForeground: false,
        },
      },
    ]);
  } catch (error) {
    console.warn("[notifications] failed to register inline reply category", error);
  }
}

function resolvePendingUserInputFromCache(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  preferredRequestId?: RuntimeRequestId,
): { readonly requestId: RuntimeRequestId; readonly questionId: string } | null {
  const pendingRequests = appAtomRegistry.get(
    environmentThreadDetails.pendingRequestsAtom({ environmentId, threadId }),
  );
  if (!pendingRequests || pendingRequests.userInputs.length === 0) return null;
  const match =
    preferredRequestId !== undefined
      ? pendingRequests.userInputs.find((item) => item.requestId === preferredRequestId)
      : pendingRequests.userInputs[0];
  const questionId = match?.questions[0]?.id;
  if (!match || !questionId) return null;
  return { requestId: match.requestId, questionId };
}

function isRequestAlreadyClosedCause(cause: Cause.Cause<unknown>): boolean {
  const message = String(Cause.squash(cause)).toLowerCase();
  return (
    message.includes("not found") ||
    message.includes("already resolved") ||
    message.includes("expired") ||
    message.includes("cancelled") ||
    message.includes("no pending")
  );
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Submits an inline notification reply: answers a pending `user_input` prompt (with reconnect retries)
 * or falls back to `startTurn` when no prompt is open or the prompt is already closed.
 */
export async function submitAgentNotificationReply(
  input: InlineNotificationReplyInput,
): Promise<boolean> {
  const trimmed = input.text.trim();
  if (trimmed.length === 0) return false;
  const environmentId = EnvironmentId.make(input.environmentId);
  const threadId = ThreadId.make(input.threadId);

  const explicitRequestId = input.requestId ? RuntimeRequestId.make(input.requestId) : undefined;
  const cachedQuestion = resolvePendingUserInputFromCache(
    environmentId,
    threadId,
    explicitRequestId,
  );
  const targetRequestId = explicitRequestId ?? cachedQuestion?.requestId;
  const targetQuestionId = input.questionId ?? cachedQuestion?.questionId;

  if (targetRequestId !== undefined && targetQuestionId !== undefined) {
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
      const answered = await Effect.runPromiseExit(
        threadEnvironment.respondToUserInput.run(appAtomRegistry, {
          environmentId,
          input: {
            threadId,
            requestId: targetRequestId,
            answers: { [targetQuestionId]: trimmed },
          },
        }),
      );
      if (answered._tag === "Success") {
        return true;
      }
      // If the prompt is already closed/resolved, fall through to send as a follow-up message.
      if (isRequestAlreadyClosedCause(answered.cause)) {
        break;
      }
      const waitMs = RETRY_DELAYS_MS[attempt];
      if (waitMs === undefined) {
        // Keep the error silent without double-sending a follow-up while disconnected.
        return false;
      }
      await delay(waitMs);
    }
  }

  const shell = appAtomRegistry.get(
    environmentThreadShells.threadShellAtom({ environmentId, threadId }),
  );
  const messageId = MessageId.make(uuidv4());
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    const sent = await Effect.runPromiseExit(
      threadEnvironment.startTurn.run(appAtomRegistry, {
        environmentId,
        input: {
          threadId,
          message: {
            messageId,
            role: "user",
            text: trimmed,
            attachments: [],
          },
          runtimeMode: shell?.runtimeMode ?? "full-access",
          interactionMode: shell?.interactionMode ?? "default",
          dispatchMode: "auto",
        },
      }),
    );
    if (sent._tag === "Success") {
      return true;
    }
    const waitMs = RETRY_DELAYS_MS[attempt];
    if (waitMs === undefined) return false;
    await delay(waitMs);
  }
  return false;
}
