import { makeProviderFailure } from "@t3tools/provider-core/server/failure";
import * as Schema from "effect/Schema";
import { AcpRequestError } from "effect-acp/errors";

const isRequestError = Schema.is(AcpRequestError);
// 内蔵の gemini-app-run が返す終了コード。画面では client-runtime の geminiDockCopy が翻訳する。
const reasons: Readonly<Record<string, string>> = {
  10: "Allow K3 Code under Accessibility in System Settings on the Mac, then try again.",
  11: "K3 Code could not open the Gemini window. Unlock the Mac, open Gemini, then try again.",
  12: "Gemini could not start a new task. Check on the Mac that tasks are available in Gemini.",
  13: "Gemini could not use this project's folder. Check that Gemini management lists it as connected.",
  14: "Gemini could not switch models or send the request.",
  15: "The GeminiDock helper did not run on the Mac.",
  16: "Gemini stopped partway through the task.",
  17: "Gemini is waiting for your confirmation. Open Gemini on the Mac.",
  19: "This task's conversation is no longer in Gemini.",
  124: "The task did not finish in time. It may still be running in Gemini.",
};

// 13 はフォルダの設定のほか、順番待ちの時間切れなど、送信前に終わった場合にも使われる。
const beforeSending = [
  [
    /is not in Gemini's folder list|Gemini's folder list is empty/u,
    "Gemini did not list this project's folder. If it is on an external drive, the drive may be busy. Wait, then try again. If this continues, quit and reopen Gemini on the Mac.",
  ],
  [
    /^\(exit 13\) (?:Another task was still being sent|Could not prepare a Gemini conversation|Gemini was closed|Interrupted before sending)/u,
    "This task was not sent to Gemini. Wait a moment, then try again.",
  ],
] as const;

export const geminiDockPromptFailure = (cause: unknown) => {
  if (!isRequestError(cause)) return undefined;
  const detail = cause.errorMessage.trim();
  const reason =
    beforeSending.find(([pattern]) => pattern.test(detail))?.[1] ??
    reasons[/\bexit (\d+)\b/u.exec(detail)?.[1] ?? ""];
  return makeProviderFailure({
    class: "provider_error",
    message: reason ? `${reason}\n\n${detail}` : detail || undefined,
  });
};
