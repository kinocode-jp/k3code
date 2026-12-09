import type {
  ModelSelection,
  ServerProvider,
  ServerProviderUsageWindow,
  UsageLimitSourceSnapshots,
} from "@t3tools/contracts";
import { collectProviderUsageLimits, remainingPercent } from "@t3tools/shared/usageLimits";
import { msg, type Msg } from "gt-react-native";

import type { AppSymbolName } from "../../components/ui/AppSymbol";
import { m, type MessageResolver } from "../../i18n/messages";
import type { QuickPromptPreference } from "../../persistence/mobile-preferences";

export const QUICK_PROMPT_ICONS = [
  "bolt.circle",
  "play",
  "flask",
  "file.diff",
  "wrench.and.screwdriver",
  "git.commit",
  "terminal",
  "doc.text",
  "magnifyingglass",
  "hammer",
  "checkmark.circle",
  "star",
  "arrow.clockwise",
  "chevron.left.forwardslash.chevron.right",
] as const satisfies ReadonlyArray<Extract<AppSymbolName, string>>;

export type QuickPromptIcon = (typeof QUICK_PROMPT_ICONS)[number];

export const DEFAULT_QUICK_PROMPT_ICON: QuickPromptIcon = "bolt.circle";

export interface QuickPromptItem {
  readonly id: string;
  readonly icon: QuickPromptIcon;
  readonly label: string;
  readonly prompt: string;
  readonly enabled: boolean;
  readonly isBuiltin: boolean;
}

interface BuiltinQuickPromptPreset {
  readonly id: string;
  readonly icon: QuickPromptIcon;
  readonly label: string | Msg;
  readonly prompt: string | Msg;
}

const DEFAULT_QUICK_PROMPTS: ReadonlyArray<BuiltinQuickPromptPreset> = [
  {
    id: "continue",
    icon: "play",
    label: msg("Continue"),
    prompt: msg("Continue with the next step."),
  },
  {
    id: "tests",
    icon: "flask",
    label: msg("Run tests"),
    prompt: msg("Run the tests and report any failures."),
  },
  {
    id: "diff",
    icon: "file.diff",
    label: msg("Summarize diff"),
    prompt: msg("Summarize the current changes and git diff."),
  },
  {
    id: "fix",
    icon: "wrench.and.screwdriver",
    label: msg("Fix error"),
    prompt: msg("Investigate the latest error and fix the root cause."),
  },
  {
    id: "commit",
    icon: "git.commit",
    label: msg("Review & commit"),
    prompt: msg("Review the changes, run checks, and prepare a clean commit."),
  },
];

const BUILTIN_QUICK_PROMPT_IDS = new Set(DEFAULT_QUICK_PROMPTS.map((preset) => preset.id));
const QUICK_PROMPT_ICON_SET = new Set<string>(QUICK_PROMPT_ICONS);

export function normalizeQuickPromptIcon(icon: string | undefined): QuickPromptIcon {
  if (icon && QUICK_PROMPT_ICON_SET.has(icon)) {
    return icon as QuickPromptIcon;
  }
  return DEFAULT_QUICK_PROMPT_ICON;
}

export function resolveQuickPrompts(
  saved: ReadonlyArray<QuickPromptPreference> | undefined,
  resolve: MessageResolver = m,
): ReadonlyArray<QuickPromptItem> {
  if (saved === undefined) {
    return DEFAULT_QUICK_PROMPTS.map((preset) => ({
      id: preset.id,
      icon: preset.icon,
      label: resolve(preset.label),
      prompt: resolve(preset.prompt),
      enabled: true,
      isBuiltin: true,
    }));
  }

  return saved.map((entry) => ({
    id: entry.id,
    icon: normalizeQuickPromptIcon(entry.icon),
    label: entry.label,
    prompt: entry.prompt,
    enabled: entry.enabled,
    isBuiltin: BUILTIN_QUICK_PROMPT_IDS.has(entry.id),
  }));
}

export function resolveVisibleQuickPrompts(
  quickPromptsEnabled: boolean | undefined,
  saved: ReadonlyArray<QuickPromptPreference> | undefined,
  resolve: MessageResolver = m,
): ReadonlyArray<QuickPromptItem> {
  if (quickPromptsEnabled === false) return [];
  return resolveQuickPrompts(saved, resolve).filter((item) => item.enabled);
}

export function toStoredQuickPrompts(
  items: ReadonlyArray<QuickPromptItem>,
): ReadonlyArray<QuickPromptPreference> {
  return items.map((item) => ({
    id: item.id,
    label: item.label,
    prompt: item.prompt,
    icon: item.icon,
    enabled: item.enabled,
  }));
}

export function createCustomQuickPromptId(now = Date.now(), suffix = Math.random()): string {
  const token = Math.floor(suffix * 1_000_000)
    .toString(36)
    .padStart(4, "0");
  return `custom-${now.toString(36)}-${token}`;
}

export function setQuickPromptEnabled(
  items: ReadonlyArray<QuickPromptItem>,
  id: string,
  enabled: boolean,
): ReadonlyArray<QuickPromptItem> {
  return items.map((item) => (item.id === id ? { ...item, enabled } : item));
}

export function upsertQuickPrompt(
  items: ReadonlyArray<QuickPromptItem>,
  input: {
    readonly id?: string;
    readonly label: string;
    readonly prompt: string;
    readonly icon: QuickPromptIcon;
    readonly enabled?: boolean;
  },
  fallbackId?: string,
): ReadonlyArray<QuickPromptItem> {
  const label = input.label.trim();
  const prompt = input.prompt.trim();
  if (!label || !prompt) return items;

  const icon = normalizeQuickPromptIcon(input.icon);
  const targetId = input.id?.trim();
  if (targetId && items.some((item) => item.id === targetId)) {
    return items.map((item) =>
      item.id === targetId
        ? {
            ...item,
            label,
            prompt,
            icon,
            enabled: input.enabled ?? item.enabled,
          }
        : item,
    );
  }

  const nextId = targetId || fallbackId || createCustomQuickPromptId();
  return [
    ...items,
    {
      id: nextId,
      icon,
      label,
      prompt,
      enabled: input.enabled ?? true,
      isBuiltin: BUILTIN_QUICK_PROMPT_IDS.has(nextId),
    },
  ];
}

export function deleteQuickPrompt(
  items: ReadonlyArray<QuickPromptItem>,
  id: string,
): ReadonlyArray<QuickPromptItem> {
  return items.filter((item) => item.id !== id);
}

export interface SelectedModelUsageSummary {
  readonly remainingPercent: number;
  readonly windowLabel: string;
  readonly windowId: string;
  readonly resetsAt?: string;
  readonly tone: "normal" | "low" | "critical";
}

function isWindowActiveAt(window: ServerProviderUsageWindow, now: number): boolean {
  if (!window.resetsAt) return true;
  const resetAt = Date.parse(window.resetsAt);
  return !Number.isFinite(resetAt) || resetAt > now;
}

function matchingWindowsForModel(
  driver: ServerProvider["driver"],
  windows: readonly ServerProviderUsageWindow[],
  model: string | null,
  selectedProvider: ServerProvider | undefined,
): readonly ServerProviderUsageWindow[] {
  const base = windows.filter(
    (window) =>
      (model === null || window.modelIds === undefined || window.modelIds.includes(model)) &&
      (model === null ||
        window.providerIds === undefined ||
        window.providerIds.includes(model.split("/")[0] ?? "")),
  );
  if (base.length === 0) return [];
  if (model === null) return base;

  switch (driver) {
    case "cursor": {
      const autoModel = /^(auto|default|grok|composer)/.test(model);
      const filtered = base.filter((window) =>
        autoModel
          ? window.id === "autoPercentUsed" || window.id === "apiPercentUsed"
          : window.id === "apiPercentUsed",
      );
      return filtered.length > 0 ? filtered : base;
    }
    case "antigravity": {
      const slug =
        selectedProvider?.models.find((entry) => entry.aliases?.includes(model))?.slug ?? model;
      const family = slug.match(/^(gemini|claude|gpt)-/)?.[1];
      const filtered = base.filter((window) => {
        const pool = window.id.match(/^(gemini|3p)-/)?.[1];
        return (
          pool === undefined ||
          family === undefined ||
          (pool === "gemini") === (family === "gemini")
        );
      });
      return filtered.length > 0 ? filtered : base;
    }
    case "codex": {
      const planWindows = base.filter(
        (window) => window.id === "primary" || window.id === "secondary",
      );
      return planWindows.length > 0 ? planWindows : base;
    }
    case "opencode": {
      const filtered = base.filter(
        (window) =>
          (!window.id.startsWith("go_") || model.startsWith("opencode-go/")) &&
          (!window.id.startsWith("opendesign_") || model.startsWith("open-design/")),
      );
      return filtered.length > 0 ? filtered : base;
    }
    default:
      return base;
  }
}

export function resolveSelectedModelUsageSummary(input: {
  readonly selection: ModelSelection;
  readonly providers: readonly ServerProvider[];
  readonly sources: UsageLimitSourceSnapshots;
  readonly now: number;
}): SelectedModelUsageSummary | null {
  const report = collectProviderUsageLimits(
    input.selection.instanceId,
    input.providers,
    input.sources,
    input.now,
    input.selection.model,
  );
  if (!report || report.accounts.length === 0) return null;

  const selectedProvider = input.providers.find(
    (provider) => provider.instanceId === input.selection.instanceId,
  );
  const candidates: Array<SelectedModelUsageSummary> = [];

  for (const account of report.accounts) {
    if (
      account.limits.unavailable?.reason === "unsupported" ||
      account.limits.unavailable?.reason === "probeFailed" ||
      account.limits.windows.length === 0
    ) {
      continue;
    }
    const matched = matchingWindowsForModel(
      account.driver,
      account.limits.windows,
      input.selection.model,
      selectedProvider,
    );
    if (matched.length === 0) continue;

    const active = matched.filter((window) => isWindowActiveAt(window, input.now));
    const pool = active.length > 0 ? active : matched;
    // The tightest window determines remaining headroom before hitting a limit.
    let tightestWindow = pool[0]!;
    let tightestRemaining = remainingPercent(tightestWindow);
    for (const window of pool.slice(1)) {
      const remaining = remainingPercent(window);
      if (remaining < tightestRemaining) {
        tightestRemaining = remaining;
        tightestWindow = window;
      }
    }

    candidates.push({
      remainingPercent: tightestRemaining,
      windowLabel: tightestWindow.label,
      windowId: tightestWindow.id,
      ...(tightestWindow.resetsAt !== undefined ? { resetsAt: tightestWindow.resetsAt } : {}),
      tone: tightestRemaining <= 10 ? "critical" : tightestRemaining <= 30 ? "low" : "normal",
    });
  }

  if (candidates.length === 0) return null;
  // Across routed accounts for the same model, show the account with the most headroom.
  return candidates.reduce((best, candidate) =>
    candidate.remainingPercent > best.remainingPercent ? candidate : best,
  );
}
