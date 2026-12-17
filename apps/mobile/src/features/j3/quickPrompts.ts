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
