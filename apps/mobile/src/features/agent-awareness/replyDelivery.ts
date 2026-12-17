import {
  resolvePendingUserInputAnswer,
  type PendingUserInputQuestion,
} from "@t3tools/client-runtime/state/pending-user-input";
import type { SupervisorConnectionState } from "@t3tools/client-runtime/connection";
import { k3relayNeedsRepair } from "@t3tools/client-runtime/k3relay";
import { shouldRetryThreadOutboxDelivery } from "@t3tools/client-runtime/state/thread-outbox";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { CommandId, MessageId } from "@t3tools/contracts";
import { NOTIFY_MAX_AGE_MS } from "@t3tools/shared/notify";
import type { InlineNotificationReply } from "./androidNotifications";

const retryDelays = [500, 1000, 2000, 4000, 6000] as const;

export function createReplyDelivery(options: {
  readonly prepare: (
    input: InlineNotificationReply & { readonly replyId: string },
    ids: {
      readonly command: CommandId;
      readonly message: MessageId;
    },
    onCleanup: (release: () => void) => void,
  ) => Promise<() => Promise<boolean>>;
  readonly acknowledge: (id: string) => void;
}) {
  const sending = new Map<string, Promise<boolean>>();
  const tails = new Map<string, Promise<boolean>>();

  async function send(input: InlineNotificationReply, id: string) {
    const text = input.text.trim();
    if (!text) return false;
    // 応答を受け取る前にプロセスが終了しても、サーバー側で同じ操作と判定できるようにする。
    const releases: Array<() => void> = [];
    try {
      const attempt = await options.prepare(
        { ...input, replyId: id, text },
        {
          command: CommandId.make(`notification:${id}`),
          message: MessageId.make(`reply:${id}`),
        },
        (release) => releases.push(release),
      );
      for (let i = 0; ; i++) {
        if (await attempt()) {
          options.acknowledge(id);
          return true;
        }
        const delay = retryDelays[i];
        if (delay === undefined) return false;
        await new Promise<void>((resolve) => setTimeout(resolve, delay));
      }
    } finally {
      for (const release of releases) release();
    }
  }

  return (input: InlineNotificationReply & { readonly replyId: string }) => {
    const { replyId } = input;
    const existing = sending.get(replyId);
    if (existing) return existing;
    const key = JSON.stringify([input.environmentId, input.threadId]);
    // 先頭が送れない場合は後続も端末に残し、次の再送で先頭から処理する。
    const previous = tails.get(key) ?? Promise.resolve(true);
    const delivery = previous
      .then((ok) => ok && send(input, replyId))
      .catch(() => false)
      .finally(() => {
        sending.delete(replyId);
        if (tails.get(key) === delivery) tails.delete(key);
      });
    sending.set(replyId, delivery);
    tails.set(key, delivery);
    return delivery;
  };
}

export function replyNeedsPairing({
  phase,
  lastFailure,
}: Pick<SupervisorConnectionState, "phase" | "lastFailure">) {
  if (phase !== "blocked" || !lastFailure) return false;
  const { k3relayReason, failureCause } = lastFailure;
  if (k3relayReason) return k3relayNeedsRepair(k3relayReason) || k3relayReason === "key-mismatch";
  return (
    failureCause === "session_revoked" ||
    failureCause === "missing_credential" ||
    failureCause === "session_expired"
  );
}

export async function runReplyCommand<A, E>(
  command: Effect.Effect<A, E>,
  recover: () => Promise<boolean>,
) {
  // ハートビートだけが届く場合も、同じ操作 ID のまま再送し、後続の返信を永久に待たせない。
  const result = await Effect.runPromiseExit(command.pipe(Effect.timeoutOption("10 seconds")));
  if (result._tag === "Success") return Option.isSome(result.value);
  return shouldRetryReply(result.cause) ? false : recover();
}

export function shouldRetryReply(cause: Cause.Cause<unknown>) {
  // ソケットの切断時、通信エラーより先に割り込みだけが届くことがある。
  return Cause.hasInterruptsOnly(cause) || shouldRetryThreadOutboxDelivery(Cause.squash(cause));
}

export function retryReplyDecryption(
  reason: string | undefined,
  receivedAt: string | undefined,
  now: number,
) {
  return (
    (reason === "unknown-key" || reason === "unavailable") &&
    now - Number(receivedAt) < NOTIFY_MAX_AGE_MS
  );
}

export function replyDestination(input: InlineNotificationReply) {
  if (input.kind === "input" || input.requestId || input.questionId || input.requestKey) {
    return input.requestId || input.requestKey ? "question" : "draft";
  }
  // 旧版のキューやディープリンクだけでは、質問への回答と次の指示を区別できない。
  return input.kind === "completed" || input.kind === "message" ? "message" : "draft";
}

export function inlineAnswer(question: PendingUserInputQuestion, text: string) {
  const match = (entry: string) =>
    question.options.filter((option) => option.label === entry || option.value === entry);
  const exact = match(text);
  if (exact.length === 0 && !question.multiSelect) {
    return question.allowCustomAnswer === false ? null : text;
  }
  const selections =
    exact.length > 0 ? [exact] : text.split(/\r?\n/).map((line) => match(line.trim()));
  if (selections.every((options) => options.length === 0)) {
    if (question.allowCustomAnswer === false) return null;
    return resolvePendingUserInputAnswer(question, { customAnswer: text });
  }
  if (selections.some((options) => options.length !== 1)) return null;
  return resolvePendingUserInputAnswer(question, {
    selectedOptionValues: selections.map(([option]) => option!.value ?? option!.label),
  });
}

export function inlineQuestionId(
  target:
    | {
        readonly questions: ReadonlyArray<{
          readonly id: string;
          readonly required?: boolean | undefined;
        }>;
        readonly responseCapability: string;
      }
    | undefined,
  provided?: string,
): string | undefined {
  // サーバーに受領記録があるかもしれないので、回答後でも元の質問IDがあれば再照会する。
  if (!target) return provided;
  const id = provided ?? target.questions[0]?.id;
  if (
    !id ||
    target.responseCapability === "not_resumable" ||
    !target.questions.some((question) => question.id === id) ||
    target.questions.some((question) => question.id !== id && question.required !== false)
  )
    return undefined;
  return id;
}
