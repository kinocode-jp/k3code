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

export const DEFAULT_SKYDIVE_SHORTCUT = "Control+Space";
export const MAX_SKYDIVE_SHORTCUT_LENGTH = 64;
export const MAX_SKYDIVE_PROMPT_LENGTH = 16_384;

export type SkydiveShortcutModifier = "control" | "option" | "shift" | "command";

export interface ParsedSkydiveShortcut {
  readonly keyCode: number;
  readonly modifiers: ReadonlyArray<SkydiveShortcutModifier>;
  readonly normalized: string;
}

const SKYDIVE_MODIFIER_SPECS: ReadonlyArray<{
  readonly aliases: ReadonlyArray<string>;
  readonly modifier: SkydiveShortcutModifier;
  readonly label: string;
}> = [
  { aliases: ["control", "ctrl", "^"], modifier: "control", label: "Control" },
  { aliases: ["option", "opt", "alt", "⌥"], modifier: "option", label: "Option" },
  { aliases: ["shift", "⇧"], modifier: "shift", label: "Shift" },
  { aliases: ["command", "cmd", "meta", "super", "⌘"], modifier: "command", label: "Command" },
];

const SKYDIVE_KEY_SPECS: Readonly<
  Record<string, { readonly keyCode: number; readonly label: string }>
> = {
  space: { keyCode: 49, label: "Space" },
  return: { keyCode: 36, label: "Return" },
  enter: { keyCode: 36, label: "Return" },
  tab: { keyCode: 48, label: "Tab" },
  escape: { keyCode: 53, label: "Escape" },
  esc: { keyCode: 53, label: "Escape" },
  delete: { keyCode: 51, label: "Delete" },
  backspace: { keyCode: 51, label: "Delete" },
  left: { keyCode: 123, label: "Left" },
  right: { keyCode: 124, label: "Right" },
  down: { keyCode: 125, label: "Down" },
  up: { keyCode: 126, label: "Up" },
  a: { keyCode: 0, label: "A" },
  s: { keyCode: 1, label: "S" },
  d: { keyCode: 2, label: "D" },
  f: { keyCode: 3, label: "F" },
  h: { keyCode: 4, label: "H" },
  g: { keyCode: 5, label: "G" },
  z: { keyCode: 6, label: "Z" },
  x: { keyCode: 7, label: "X" },
  c: { keyCode: 8, label: "C" },
  v: { keyCode: 9, label: "V" },
  b: { keyCode: 11, label: "B" },
  q: { keyCode: 12, label: "Q" },
  w: { keyCode: 13, label: "W" },
  e: { keyCode: 14, label: "E" },
  r: { keyCode: 15, label: "R" },
  y: { keyCode: 16, label: "Y" },
  t: { keyCode: 17, label: "T" },
  "1": { keyCode: 18, label: "1" },
  "2": { keyCode: 19, label: "2" },
  "3": { keyCode: 20, label: "3" },
  "4": { keyCode: 21, label: "4" },
  "6": { keyCode: 22, label: "6" },
  "5": { keyCode: 23, label: "5" },
  equal: { keyCode: 24, label: "Equal" },
  "=": { keyCode: 24, label: "Equal" },
  "9": { keyCode: 25, label: "9" },
  "7": { keyCode: 26, label: "7" },
  minus: { keyCode: 27, label: "Minus" },
  "-": { keyCode: 27, label: "Minus" },
  "8": { keyCode: 28, label: "8" },
  "0": { keyCode: 29, label: "0" },
  bracketright: { keyCode: 30, label: "]" },
  "]": { keyCode: 30, label: "]" },
  o: { keyCode: 31, label: "O" },
  u: { keyCode: 32, label: "U" },
  bracketleft: { keyCode: 33, label: "[" },
  "[": { keyCode: 33, label: "[" },
  i: { keyCode: 34, label: "I" },
  p: { keyCode: 35, label: "P" },
  l: { keyCode: 37, label: "L" },
  j: { keyCode: 38, label: "J" },
  quote: { keyCode: 39, label: "'" },
  "'": { keyCode: 39, label: "'" },
  k: { keyCode: 40, label: "K" },
  semicolon: { keyCode: 41, label: ";" },
  ";": { keyCode: 41, label: ";" },
  backslash: { keyCode: 42, label: "\\" },
  "\\": { keyCode: 42, label: "\\" },
  comma: { keyCode: 43, label: "," },
  ",": { keyCode: 43, label: "," },
  slash: { keyCode: 44, label: "/" },
  "/": { keyCode: 44, label: "/" },
  n: { keyCode: 45, label: "N" },
  m: { keyCode: 46, label: "M" },
  period: { keyCode: 47, label: "." },
  ".": { keyCode: 47, label: "." },
  backquote: { keyCode: 50, label: "`" },
  "`": { keyCode: 50, label: "`" },
  f1: { keyCode: 122, label: "F1" },
  f2: { keyCode: 120, label: "F2" },
  f3: { keyCode: 99, label: "F3" },
  f4: { keyCode: 118, label: "F4" },
  f5: { keyCode: 96, label: "F5" },
  f6: { keyCode: 97, label: "F6" },
  f7: { keyCode: 98, label: "F7" },
  f8: { keyCode: 100, label: "F8" },
  f9: { keyCode: 101, label: "F9" },
  f10: { keyCode: 109, label: "F10" },
  f11: { keyCode: 103, label: "F11" },
  f12: { keyCode: 111, label: "F12" },
};

export function parseSkydiveShortcut(raw: string): ParsedSkydiveShortcut | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_SKYDIVE_SHORTCUT_LENGTH) return null;

  const tokens = trimmed
    .split("+")
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length > 0);
  if (tokens.length < 2) return null;

  const matchedModifiers = new Set<SkydiveShortcutModifier>();
  let keySpec: { readonly keyCode: number; readonly label: string } | null = null;

  for (const token of tokens) {
    const mod = SKYDIVE_MODIFIER_SPECS.find((spec) => spec.aliases.includes(token));
    if (mod) {
      matchedModifiers.add(mod.modifier);
      continue;
    }
    const candidate = Object.hasOwn(SKYDIVE_KEY_SPECS, token)
      ? SKYDIVE_KEY_SPECS[token]
      : undefined;
    if (!candidate || keySpec !== null) return null;
    keySpec = candidate;
  }

  if (keySpec === null || matchedModifiers.size === 0) return null;

  const orderedModifiers: Array<SkydiveShortcutModifier> = [];
  const labels: Array<string> = [];
  for (const spec of SKYDIVE_MODIFIER_SPECS) {
    if (matchedModifiers.has(spec.modifier)) {
      orderedModifiers.push(spec.modifier);
      labels.push(spec.label);
    }
  }
  labels.push(keySpec.label);

  return {
    keyCode: keySpec.keyCode,
    modifiers: orderedModifiers,
    normalized: labels.join("+"),
  };
}

export const SkydiveShortcutValue = TrimmedNonEmptyString.check(
  Schema.isMaxLength(MAX_SKYDIVE_SHORTCUT_LENGTH),
);
export type SkydiveShortcutValue = typeof SkydiveShortcutValue.Type;

export const SkydiveShortcutPatchValue = SkydiveShortcutValue.check(
  Schema.makeFilter(
    (value) =>
      parseSkydiveShortcut(value) !== null ||
      "Invalid Skydive shortcut. Use a modifier plus a key such as Control+Space.",
  ),
);
export type SkydiveShortcutPatchValue = typeof SkydiveShortcutPatchValue.Type;

export const SkydiveErrorCode = Schema.Literals([
  "unsupported_platform",
  "not_installed",
  "accessibility_denied",
  "invalid_shortcut",
  "launch_failed",
]);
export type SkydiveErrorCode = typeof SkydiveErrorCode.Type;

export class SkydiveError extends Schema.TaggedError<SkydiveError>()("SkydiveError", {
  code: SkydiveErrorCode,
  detail: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}

export const SkydiveState = Schema.Struct({
  supported: Schema.Boolean,
  installed: Schema.Boolean,
  chatGptAppPath: Schema.NullOr(Schema.String),
  skydiveVersion: Schema.NullOr(Schema.String),
  shortcut: Schema.String,
  platform: Schema.String,
});
export type SkydiveState = typeof SkydiveState.Type;

export const DEFAULT_SKYDIVE_STATE: SkydiveState = {
  supported: false,
  installed: false,
  chatGptAppPath: null,
  skydiveVersion: null,
  shortcut: DEFAULT_SKYDIVE_SHORTCUT,
  platform: "",
};

export const SkydiveLaunchInput = Schema.Struct({
  prompt: Schema.optional(
    Schema.String.check(Schema.isMaxLength(MAX_SKYDIVE_PROMPT_LENGTH)).annotate({
      description: "Optional prompt copied to the host clipboard before launch.",
    }),
  ),
});
export type SkydiveLaunchInput = typeof SkydiveLaunchInput.Type;

export const SkydiveLaunchResult = Schema.Struct({
  launched: Schema.Boolean,
  promptCopied: Schema.Boolean,
  shortcut: Schema.String,
  message: Schema.String,
});
export type SkydiveLaunchResult = typeof SkydiveLaunchResult.Type;
