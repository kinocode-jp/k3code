import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts";

export type ComputerUseRequestItem = Extract<
  OrchestrationV2TurnItem,
  { readonly type: "computer_use_request" }
>;

export type ComputerUseRequestDisplay =
  | { readonly kind: "pending" }
  /** Inherited by a fork: only the thread that asked can answer it. */
  | { readonly kind: "pending-elsewhere"; readonly label: string }
  | {
      readonly kind: "answered";
      readonly outcome: "enabled" | "declined" | "failed";
      readonly label: string;
    };

export function computerUseRequestDisplay(
  item: Pick<ComputerUseRequestItem, "computerUseStatus" | "failure">,
  visibility: "local" | "inherited" | "synthetic",
  resolve: MFunctionType = mFallback,
): ComputerUseRequestDisplay {
  switch (item.computerUseStatus) {
    case "pending":
      return visibility === "local"
        ? { kind: "pending" }
        : { kind: "pending-elsewhere", label: resolve(msg("Waiting in the original thread")) };
    case "enabled":
      return { kind: "answered", outcome: "enabled", label: resolve(msg("Enabled")) };
    case "failed":
      return {
        kind: "answered",
        outcome: "failed",
        label: item.failure ?? resolve(msg("Could not enable")),
      };
    case "declined":
      return { kind: "answered", outcome: "declined", label: resolve(msg("Declined")) };
    case "cancelled":
      return {
        kind: "answered",
        outcome: "declined",
        label: resolve(msg("Closed without enabling")),
      };
  }
}

export function computerUseRequestFailureMessage(
  failure: unknown,
  resolve: MFunctionType = mFallback,
): string {
  return typeof failure === "object" &&
    failure !== null &&
    "_tag" in failure &&
    (failure._tag === "ComputerUseRequestError" || failure._tag === "ComputerUseError") &&
    "message" in failure &&
    typeof failure.message === "string"
    ? failure.message
    : resolve(msg("Could not enable Desktop Automation. Try again."));
}
