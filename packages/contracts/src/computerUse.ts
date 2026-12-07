import * as Schema from "effect/Schema";

import { ThreadId, TrimmedNonEmptyString, TurnItemId } from "./baseSchemas.ts";

export const ComputerUseInstallState = Schema.Literals([
  "not_installed",
  "installing",
  "installed",
  "error",
]);
export type ComputerUseInstallState = typeof ComputerUseInstallState.Type;

export const ComputerUsePermissionStatus = Schema.Literals([
  "granted",
  "denied",
  "unknown",
  "not_applicable",
]);
export type ComputerUsePermissionStatus = typeof ComputerUsePermissionStatus.Type;

export const ComputerUsePermissions = Schema.Struct({
  accessibility: ComputerUsePermissionStatus,
  screenRecording: ComputerUsePermissionStatus,
  interactiveDesktop: ComputerUsePermissionStatus,
  guidance: Schema.optional(Schema.String),
});
export type ComputerUsePermissions = typeof ComputerUsePermissions.Type;

export const ComputerUseState = Schema.Struct({
  enabled: Schema.Boolean,
  installState: ComputerUseInstallState,
  installedVersion: Schema.NullOr(Schema.String),
  targetVersion: Schema.String,
  driverRunning: Schema.Boolean,
  platform: Schema.String,
  arch: Schema.String,
  supported: Schema.Boolean,
  lastError: Schema.NullOr(Schema.String),
  permissions: Schema.NullOr(ComputerUsePermissions),
});
export type ComputerUseState = typeof ComputerUseState.Type;

export const DEFAULT_COMPUTER_USE_STATE: ComputerUseState = {
  enabled: false,
  installState: "not_installed",
  installedVersion: null,
  targetVersion: "",
  driverRunning: false,
  platform: "",
  arch: "",
  supported: true,
  lastError: null,
  permissions: null,
};

export const ComputerUseSetEnabledInput = Schema.Struct({
  enabled: Schema.Boolean,
});
export type ComputerUseSetEnabledInput = typeof ComputerUseSetEnabledInput.Type;

export const ComputerUseRequestStatus = Schema.Literals([
  "pending",
  "enabled",
  "declined",
  "failed",
  "cancelled",
]);
export type ComputerUseRequestStatus = typeof ComputerUseRequestStatus.Type;

export const ComputerUseRequestAnswerInput = Schema.Struct({
  threadId: ThreadId,
  turnItemId: TurnItemId,
  answer: Schema.Literals(["enable", "decline"]),
});
export type ComputerUseRequestAnswerInput = typeof ComputerUseRequestAnswerInput.Type;

export const ComputerUseRequestFailureReason = Schema.Literals([
  "not_found",
  "not_pending",
  "enable_failed",
  "record_failed",
]);
export type ComputerUseRequestFailureReason = typeof ComputerUseRequestFailureReason.Type;

export class ComputerUseRequestError extends Schema.TaggedError<ComputerUseRequestError>()(
  "ComputerUseRequestError",
  {
    reason: ComputerUseRequestFailureReason,
    detail: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "not_found":
        return "That desktop automation request no longer exists.";
      case "not_pending":
        return "That desktop automation request has already been answered.";
      case "enable_failed":
        return this.detail ?? "Could not enable desktop automation.";
      case "record_failed":
        return "Could not save the answer to that desktop automation request.";
    }
  }
}

export const ComputerUseErrorCode = Schema.Literals([
  "disabled",
  "unsupported_platform",
  "install_failed",
  "driver_unavailable",
  "tool_failed",
  "settings_error",
]);
export type ComputerUseErrorCode = typeof ComputerUseErrorCode.Type;

export class ComputerUseError extends Schema.TaggedError<ComputerUseError>()("ComputerUseError", {
  code: ComputerUseErrorCode,
  detail: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}

export const ComputerUseToolSummary = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
});
export type ComputerUseToolSummary = typeof ComputerUseToolSummary.Type;

export const ComputerUseMcpStatusInput = Schema.Struct({
  tool: Schema.optional(
    TrimmedNonEmptyString.annotate({
      description: "Optional cua-driver tool name to inspect its full JSON inputSchema.",
    }),
  ),
});
export type ComputerUseMcpStatusInput = typeof ComputerUseMcpStatusInput.Type;

export const ComputerUseMcpStatusResult = Schema.Struct({
  enabled: Schema.Boolean,
  ready: Schema.Boolean,
  installState: ComputerUseInstallState,
  installedVersion: Schema.NullOr(Schema.String),
  targetVersion: Schema.String,
  platform: Schema.String,
  supported: Schema.Boolean,
  permissions: Schema.NullOr(ComputerUsePermissions),
  guidance: Schema.optional(Schema.String),
  tools: Schema.optional(Schema.Array(ComputerUseToolSummary)),
  toolSchema: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
});
export type ComputerUseMcpStatusResult = typeof ComputerUseMcpStatusResult.Type;

export const ComputerUseMcpRequestEnableInput = Schema.Struct({
  reason: TrimmedNonEmptyString.annotate({
    description:
      "Short plain-language reason shown to the user on the confirmation card, e.g. what desktop app or action you need to perform.",
  }),
  clientRequestId: Schema.optional(
    TrimmedNonEmptyString.annotate({
      description: "Optional idempotency key for retrying the same enable request.",
    }),
  ),
});
export type ComputerUseMcpRequestEnableInput = typeof ComputerUseMcpRequestEnableInput.Type;

export const ComputerUseMcpRequestEnableResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("already_enabled"),
    ready: Schema.Boolean,
    message: Schema.String,
  }),
  Schema.Struct({
    status: Schema.Literal("pending"),
    turnItemId: TurnItemId,
    needsDownload: Schema.Boolean,
    message: Schema.String,
  }),
  Schema.Struct({
    status: Schema.Literals(["enabled", "declined", "cancelled", "failed"]),
    message: Schema.optional(Schema.String),
  }),
]);
export type ComputerUseMcpRequestEnableResult = typeof ComputerUseMcpRequestEnableResult.Type;

export const ComputerUseMcpCallInput = Schema.Struct({
  tool: TrimmedNonEmptyString.annotate({
    description:
      "Name of the cua-driver tool to call (e.g. list_windows, get_window_state, run_steps, get_desktop_state). Inspect names via computer_use_status.",
  }),
  arguments: Schema.optional(
    Schema.Record(Schema.String, Schema.Unknown).annotate({
      description: "JSON arguments object for the cua-driver tool.",
    }),
  ),
});
export type ComputerUseMcpCallInput = typeof ComputerUseMcpCallInput.Type;

export const ComputerUseMcpImage = Schema.Struct({
  data: Schema.String,
  mimeType: Schema.String,
});
export type ComputerUseMcpImage = typeof ComputerUseMcpImage.Type;

export const ComputerUseMcpCallResult = Schema.Struct({
  text: Schema.String,
  images: Schema.Array(ComputerUseMcpImage),
  isError: Schema.Boolean,
});
export type ComputerUseMcpCallResult = typeof ComputerUseMcpCallResult.Type;
