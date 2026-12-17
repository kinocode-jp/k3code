import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import { notificationRequestKey } from "@t3tools/shared/notify";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import * as Notifications from "expo-notifications";
import { msg } from "gt-react-native";

import { connectedEnvironmentIdsAtom } from "../../state/presentation";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { setThreadComposerError } from "../../state/thread-composer-error";
import { environmentCatalog } from "../../connection/catalog";
import {
  acknowledgeNotificationReply,
  pendingNotificationReplies,
  saveNotificationReplyRoute,
  type StoredNotificationReply,
  type InlineNotificationReply,
} from "./androidNotifications";
import { m } from "../../i18n/messages";
import { openReplyEnvelope } from "./replyEnvelope";
import {
  createReplyDelivery,
  inlineQuestionId,
  inlineAnswer,
  replyDestination,
  replyNeedsPairing,
  retryReplyDecryption,
  runReplyCommand,
} from "./replyDelivery";
import { recheckProtectedDataAvailability } from "../../lib/protectedData";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";

export const AGENT_INPUT_REPLY_CATEGORY = "agent_input_reply";
export const AGENT_REPLY_ACTION_ID = "reply";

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
          isAuthenticationRequired: true,
        },
      },
    ]);
  } catch (error) {
    console.warn("[notifications] failed to register inline reply category", error);
  }
}

async function recoverReply(
  input: { replyId: string; text: string },
  destination?: { environmentId: EnvironmentId; threadId: ThreadId },
) {
  const message = m(msg("The message could not be sent."));
  if (destination) {
    const { mergeComposerDraftContent } = await import("../../state/use-composer-drafts");
    const key = scopedThreadKey(destination.environmentId, destination.threadId);
    await mergeComposerDraftContent(key, {
      text: input.text,
      attachments: [],
      sourceShareId: `notification:${input.replyId}`,
    });
    setThreadComposerError(key, message);
  } else {
    const { recoverUnroutableReply } = await import("../sharing/IncomingShareProvider");
    await recoverUnroutableReply(input.replyId, input.text, message);
  }
  await Notifications.scheduleNotificationAsync({
    identifier: `reply-failure:${input.replyId}`,
    content: {
      title: message,
      data: destination ?? {},
    },
    trigger: null,
  }).catch(() => {});
  return true;
}

const deliver = createReplyDelivery({
  acknowledge: acknowledgeNotificationReply,
  async prepare(input, ids, onCleanup) {
    const environmentId = EnvironmentId.make(input.environmentId);
    const threadId = ThreadId.make(input.threadId);
    const ref = { environmentId, threadId };
    let requestId = input.requestId ? RuntimeRequestId.make(input.requestId) : undefined;
    let questionId = input.questionId;
    let answer: string | ReadonlyArray<string> = input.text;
    let requestedConnection = false;
    let checkedQuestion = false;
    const destination = replyDestination(input);
    const needsQuestion = destination === "question";
    const detail = environmentThreadDetails.stateAtom(ref);
    const connection = environmentCatalog.stateAtom(environmentId);
    onCleanup(appAtomRegistry.mount(environmentCatalog.catalogValueAtom));
    onCleanup(appAtomRegistry.mount(connection));
    // 削除・権限変更による拒否も含むため、送信を拒否された本文は元の画面に依存せず開けるようにする。
    const recover = () => recoverReply(input);
    return async () => {
      const catalog = appAtomRegistry.get(environmentCatalog.catalogValueAtom);
      if (!catalog.isReady) return false;
      if (!catalog.entries.get(environmentId)?.enabled) return recoverReply(input);
      const current = appAtomRegistry.get(connection);
      if (AsyncResult.isSuccess(current) && replyNeedsPairing(current.value))
        return recoverReply(input);
      if (destination === "draft") {
        const state = appAtomRegistry.get(detail);
        return recoverReply(
          input,
          state.status === "live" && !state.awaitingResume ? ref : undefined,
        );
      }
      if (!requestedConnection) {
        requestedConnection = true;
        if (needsQuestion) onCleanup(appAtomRegistry.mount(detail));
        await Effect.runPromiseExit(
          environmentCatalog.retryNow.run(appAtomRegistry, environmentId),
        );
      }
      if (needsQuestion && !checkedQuestion) {
        if (!requestId && !input.requestKey) return recoverReply(input, ref);
        const state = appAtomRegistry.get(detail);
        if (state.status === "deleted" || (state.authorizationDenied && Option.isSome(state.error)))
          return recoverReply(input);
        if (state.status !== "live" || state.awaitingResume) return false;
        const pending = appAtomRegistry.get(environmentThreadDetails.pendingRequestsAtom(ref));
        const target = pending?.userInputs.find((item) =>
          requestId
            ? item.requestId === requestId
            : notificationRequestKey(item.requestId) === input.requestKey,
        );
        const matched = inlineQuestionId(target, questionId);
        const matchedRequest = requestId ?? target?.requestId;
        if (!matched || !matchedRequest) return recoverReply(input, ref);
        const question = target?.questions.find((item) => item.id === matched);
        if (question) {
          const resolved = inlineAnswer(question, input.text);
          if (resolved === null) return recoverReply(input, ref);
          answer = resolved;
        }
        if (!requestId || !questionId) {
          await saveNotificationReplyRoute(input.replyId, {
            requestId: matchedRequest,
            questionId: matched,
          });
        }
        requestId = matchedRequest;
        questionId = matched;
        checkedQuestion = true;
      }
      if (needsQuestion) {
        if (!requestId || !questionId) return recoverReply(input, ref);
        // 返信済みで確認だけが失われた場合も、同じ操作 ID ならサーバーの受領記録を取得できる。
        return runReplyCommand(
          threadEnvironment.respondToUserInput.run(appAtomRegistry, {
            environmentId,
            input: {
              threadId,
              commandId: ids.command,
              requestId,
              answers: { [questionId]: answer },
            },
          }),
          recover,
        );
      }
      return runReplyCommand(
        threadEnvironment.startTurn.run(appAtomRegistry, {
          environmentId,
          input: {
            threadId,
            commandId: ids.command,
            creationSource: "mobile",
            message: { messageId: ids.message, role: "user", text: input.text, attachments: [] },
            runtimeMode: "approval-required",
            interactionMode: "default",
            // 実行開始をまたいで再送しても、後続の返信が先行するキューを追い越さないようにする。
            dispatchMode: "queue",
            resendAfterSocketLoss: false,
          },
        }),
        recover,
      );
    };
  },
});

function sendPending(input: InlineNotificationReply) {
  return deliver({ ...input, replyId: input.replyId ?? uuidv4() });
}

async function resolveStoredReply(
  item: Exclude<StoredNotificationReply, InlineNotificationReply>,
): Promise<InlineNotificationReply | "recovered" | null> {
  const opened = item.k3
    ? await openReplyEnvelope(item.k3).catch(() => ({ ok: false, reason: "unavailable" }) as const)
    : null;
  if (!opened?.ok || !opened.payload.thread) {
    if (retryReplyDecryption(opened?.ok ? undefined : opened?.reason, item.receivedAt, Date.now()))
      return null;
    await recoverReply(item);
    acknowledgeNotificationReply(item.replyId);
    return "recovered";
  }
  const { env, thread, kind, requestId, questionId } = opened.payload;
  const route = {
    environmentId: env,
    threadId: thread,
    kind,
    ...(requestId ? { requestId } : {}),
    ...(questionId ? { questionId } : {}),
  };
  await saveNotificationReplyRoute(item.replyId, route);
  return { ...route, text: item.text, replyId: item.replyId };
}

// 復号が必要な先行の返信も、保存順にスレッドの送信列へ加える。
let routing = Promise.resolve();
function drain(event?: InlineNotificationReply) {
  const deliveries: Array<Promise<boolean>> = [];
  routing = routing
    .then(async () => {
      let included = false;
      const pending = pendingNotificationReplies();
      if (pending.length > 0 || event) recheckProtectedDataAvailability();
      for (const item of pending) {
        const input = "environmentId" in item ? item : await resolveStoredReply(item);
        if (input === null) {
          deliveries.push(Promise.resolve(false));
          return;
        }
        if (input === "recovered") continue;
        deliveries.push(sendPending(input));
        if (event?.replyId && event.replyId === item.replyId) {
          included = true;
          break;
        }
      }
      if (event && !included) deliveries.push(sendPending(event));
    })
    .catch(() => {
      deliveries.push(Promise.resolve(false));
    });
  return routing.then(() => Promise.all(deliveries));
}

export async function submitAgentNotificationReply(
  input: InlineNotificationReply,
): Promise<boolean> {
  return (await drain(input)).at(-1) ?? false;
}

export async function flushNotificationReplies(): Promise<void> {
  await drain();
}

export function observeReplyConnectivity(): () => void {
  let disposed = false;
  let last = new Set(appAtomRegistry.get(connectedEnvironmentIdsAtom));
  const retry = async () => {
    // 復旧と最後の試行が競合した場合は、実行中の送信が終わった後に一度だけ確認する。
    const results = await drain();
    if (!disposed && results.includes(false)) await flushNotificationReplies();
  };
  const stopNetwork = appAtomRegistry.subscribe(
    environmentCatalog.networkStatusValueAtom,
    (status) => {
      if (status === "online") void retry();
    },
  );
  const stopConnections = appAtomRegistry.subscribe(connectedEnvironmentIdsAtom, (ids) => {
    const added = ids.some((id) => !last.has(id));
    last = new Set(ids);
    if (added) void retry();
  });
  return () => {
    disposed = true;
    stopNetwork();
    stopConnections();
  };
}
