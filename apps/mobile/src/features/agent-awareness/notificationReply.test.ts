import { k3relayConnectionError } from "@t3tools/client-runtime/k3relay";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import { afterEach, expect, it, vi } from "vite-plus/test";
import {
  createReplyDelivery,
  inlineQuestionId,
  inlineAnswer,
  replyDestination,
  replyNeedsPairing,
  retryReplyDecryption,
  shouldRetryReply,
  runReplyCommand,
} from "./replyDelivery";

it("選択肢の回答を値に変換し、曖昧な回答や選択数不足を送信しない", () => {
  const choice = {
    id: "q",
    allowCustomAnswer: false,
    options: [
      { label: "赤", value: "r" },
      { label: "青", value: "b" },
    ],
  };
  expect(inlineAnswer(choice, "赤")).toBe("r");
  expect(inlineAnswer(choice, "b")).toBe("b");
  expect(inlineAnswer(choice, "緑")).toBeNull();
  expect(
    inlineAnswer({ ...choice, options: [...choice.options, { label: "青", value: "c" }] }, "青"),
  ).toBeNull();
  const multi = { ...choice, multiSelect: true };
  expect(inlineAnswer(multi, "赤")).toEqual(["r"]);
  expect(inlineAnswer({ ...multi, minSelections: 2 }, "赤\n赤")).toBeNull();
  expect(inlineAnswer({ ...multi, minSelections: 2 }, "赤\n青")).toEqual(["r", "b"]);
  expect(inlineAnswer({ ...choice, allowCustomAnswer: true }, "自由回答")).toBe("自由回答");
});

it("複数選択で許された自由記述を受け付け、選択必須や一部だけ一致する回答は保留する", () => {
  const question = {
    id: "q",
    multiSelect: true,
    allowCustomAnswer: true,
    options: [{ label: "赤", value: "r" }],
  };
  expect(inlineAnswer(question, "別の色")).toBe("別の色");
  expect(inlineAnswer(question, "赤\n別の色")).toBeNull();
  expect(inlineAnswer({ ...question, required: true, minSelections: 1 }, "別の色")).toBeNull();
  expect(inlineAnswer({ ...question, allowCustomAnswer: false }, "別の色")).toBeNull();
});

it("応答前の切断は割り込みだけでも再送し、権限やコマンドの拒否は下書きに戻す", () => {
  expect(shouldRetryReply(Cause.interrupt())).toBe(true);
  expect(shouldRetryReply(Cause.fail({ _tag: "RpcClientError" }))).toBe(true);
  expect(shouldRetryReply(Cause.fail({ _tag: "EnvironmentAuthorizationError" }))).toBe(false);
  expect(shouldRetryReply(Cause.fail({ _tag: "OrchestrationDispatchCommandError" }))).toBe(false);
});

it("ペアリングが失効した場合のみ返信を退避し、再接続中や一時的なホスト停止では待つ", () => {
  const revoked = k3relayConnectionError("revoked", "host");
  expect(replyNeedsPairing({ phase: "blocked", lastFailure: revoked })).toBe(true);
  expect(replyNeedsPairing({ phase: "connecting", lastFailure: revoked })).toBe(false);
  expect(replyNeedsPairing({ phase: "connected", lastFailure: revoked })).toBe(false);
  expect(
    replyNeedsPairing({
      phase: "backoff",
      lastFailure: k3relayConnectionError("host-offline", "host"),
    }),
  ).toBe(false);
});

const reply = { environmentId: "env", threadId: "thread", replyId: "event", text: " 続けて " };

it("復号鍵を一時的に読めない間だけ後続を待たせ、無効な通知や期限切れは下書きに戻す", () => {
  expect(retryReplyDecryption("unknown-key", "100", 101)).toBe(true);
  expect(retryReplyDecryption("unavailable", "100", 101)).toBe(true);
  expect(retryReplyDecryption("unknown-key", "100", 86400100)).toBe(false);
  expect(retryReplyDecryption("malformed", "100", 101)).toBe(false);
  expect(retryReplyDecryption("wrong-environment", "100", 101)).toBe(false);
});

it("回答だけ応答が途絶えても同じ操作IDで再試行し、後続の返信を送れる", async () => {
  vi.useFakeTimers();
  const calls: string[] = [];
  const acknowledged: string[] = [];
  const recover = vi.fn(async () => true);
  const deliver = createReplyDelivery({
    prepare: async (_input, ids) => async () => {
      calls.push(ids.command);
      return runReplyCommand(calls.length === 1 ? Effect.never : Effect.void, recover);
    },
    acknowledge: (id) => acknowledged.push(id),
  });
  const pending = Promise.all([deliver(reply), deliver({ ...reply, replyId: "next" })]);
  await vi.advanceTimersByTimeAsync(11_000);
  expect(await pending).toEqual([true, true]);
  expect(calls).toEqual(["notification:event", "notification:event", "notification:next"]);
  expect(acknowledged).toEqual(["event", "next"]);
  expect(recover).not.toHaveBeenCalled();
});

afterEach(() => {
  vi.useRealTimers();
});

it("画面復帰と同時に受け取っても一度だけ送信し、プロセス再起動後も同一の操作IDを使う", async () => {
  const commands: string[] = [];
  const messages: string[] = [];
  const acknowledged: string[] = [];
  const start = () =>
    createReplyDelivery({
      prepare: async (input, ids) => async () => {
        expect(input.text).toBe("続けて");
        commands.push(ids.command);
        messages.push(ids.message);
        return true;
      },
      acknowledge: (id) => acknowledged.push(id),
    });
  const deliver = start();
  await Promise.all([deliver(reply), deliver(reply)]);
  expect(acknowledged).toEqual(["event"]);
  await start()(reply);
  expect(commands).toHaveLength(2);
  expect(commands[0]).toBe(commands[1]);
  expect(messages[0]).toBe(messages[1]);
  await deliver({ ...reply, replyId: "another" });
  expect(commands[2]).not.toBe(commands[0]);
});

it("再接続待ちの返信は削除せず、送信が成功したときだけ確認済みにする", async () => {
  vi.useFakeTimers();
  let connected = false;
  const acknowledged: string[] = [];
  const deliver = createReplyDelivery({
    prepare: async () => async () => connected,
    acknowledge: (id) => acknowledged.push(id),
  });
  const failed = deliver(reply);
  await vi.advanceTimersByTimeAsync(15000);
  expect(await failed).toBe(false);
  expect(acknowledged).toEqual([]);
  const pending = deliver(reply);
  await vi.advanceTimersByTimeAsync(0);
  connected = true;
  await vi.advanceTimersByTimeAsync(500);
  expect(await pending).toBe(true);
  expect(acknowledged).toEqual(["event"]);
});

it("同一スレッドの再試行中に後続が追い越さず、別スレッドは待たない", async () => {
  vi.useFakeTimers();
  const sent: string[] = [];
  let first = true;
  const send = createReplyDelivery({
    prepare: async (input) => async () => {
      if (input.replyId === "A" && first) {
        first = false;
        return false;
      }
      return true;
    },
    acknowledge: (id) => sent.push(id),
  });
  const a = send({ ...reply, replyId: "A" });
  const b = send({ ...reply, replyId: "B" });
  await send({ ...reply, threadId: "other", replyId: "C" });
  expect(sent).toEqual(["C"]);
  await vi.advanceTimersByTimeAsync(500);
  await Promise.all([a, b]);
  expect(sent).toEqual(["C", "A", "B"]);
});

it("再試行を使い切った先頭とその後続は次の再送に残す", async () => {
  vi.useFakeTimers();
  const sent: string[] = [];
  const release = vi.fn();
  let offline = true;
  const send = createReplyDelivery({
    prepare: async (input, _ids, onCleanup) => {
      onCleanup(release);
      return async () => !offline || input.replyId === "B";
    },
    acknowledge: (id) => sent.push(id),
  });
  const flush = () => Promise.all(["A", "B"].map((replyId) => send({ ...reply, replyId })));
  const pending = flush();
  await vi.advanceTimersByTimeAsync(15000);
  expect(await pending).toEqual([false, false]);
  expect(sent).toEqual([]);
  expect(release).toHaveBeenCalledOnce();
  offline = false;
  expect(await flush()).toEqual([true, true]);
  expect(sent).toEqual(["A", "B"]);
});

it("旧キューやリンクだけの返信ではスレッドに新しい指示を送らない", () => {
  const { replyId, ...link } = reply;
  expect(replyDestination(reply)).toBe("draft");
  expect(replyDestination(link)).toBe("draft");
  expect(replyDestination({ ...link, kind: "input" })).toBe("draft");
  expect(replyDestination({ ...link, requestId: replyId })).toBe("question");
  expect(replyDestination({ ...link, kind: "input", requestKey: "key" })).toBe("question");
  expect(replyDestination({ ...link, kind: "completed" })).toBe("message");
  expect(replyDestination({ ...link, kind: "message" })).toBe("message");
  expect(replyDestination({ ...link, kind: "approval" })).toBe("draft");
});

it("質問IDを補完し、複数必須の質問や別の質問には自動回答しない", () => {
  const first = { id: "q" };
  const input = { responseCapability: "message", questions: [first] };
  expect(inlineQuestionId(input)).toBe("q");
  expect(inlineQuestionId(input, "other")).toBeUndefined();
  expect(inlineQuestionId(undefined)).toBeUndefined();
  expect(inlineQuestionId({ ...input, questions: [first, { id: "second" }] })).toBeUndefined();
  expect(
    inlineQuestionId({ ...input, questions: [first, { id: "second", required: false }] }),
  ).toBe("q");
  expect(inlineQuestionId({ ...input, responseCapability: "not_resumable" })).toBeUndefined();
});
