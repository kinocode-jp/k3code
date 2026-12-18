import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import {
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  SettingsIcon,
  Trash2Icon,
  ZapIcon,
} from "lucide-react";
import * as Schema from "effect/Schema";
import { msg, T, useGT, useMessages, type Msg } from "gt-react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import type { MessageResolver } from "../../i18n/messages";
import { openContextMenuFromKeyboard } from "../../contextMenuSource";
import { Dialog, DialogPopup, DialogTitle, DialogHeader, DialogPanel } from "../ui/dialog";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

export const QuickPromptEntrySchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  prompt: Schema.String,
  enabled: Schema.Boolean,
});
export type QuickPromptEntry = typeof QuickPromptEntrySchema.Type;

const StoredQuickPromptsSchema = Schema.NullOr(Schema.Array(QuickPromptEntrySchema));

interface BuiltinQuickPromptPreset {
  readonly id: string;
  readonly label: string | Msg;
  readonly prompt: string | Msg;
}

const DEFAULT_QUICK_PROMPTS: ReadonlyArray<BuiltinQuickPromptPreset> = [
  {
    id: "continue",
    label: msg("Continue"),
    prompt: msg("Continue with the next step."),
  },
  {
    id: "tests",
    label: msg("Run tests"),
    prompt: msg("Run the tests and report any failures."),
  },
  {
    id: "diff",
    label: msg("Summarize diff"),
    prompt: msg("Summarize the current changes and git diff."),
  },
  {
    id: "fix",
    label: msg("Fix error"),
    prompt: msg("Investigate the latest error and fix the root cause."),
  },
  {
    id: "commit",
    label: msg("Review & commit"),
    prompt: msg("Review the changes, run checks, and prepare a clean commit."),
  },
];

function createQuickPromptId(now = Date.now(), suffix = Math.random()): string {
  const token = Math.floor(suffix * 1_000_000)
    .toString(36)
    .padStart(4, "0");
  return `quick-prompt-${now.toString(36)}-${token}`;
}

function buildDefaultQuickPrompts(
  resolve: MessageResolver,
  legacyText: string,
): ReadonlyArray<QuickPromptEntry> {
  const builtins: QuickPromptEntry[] = DEFAULT_QUICK_PROMPTS.map((preset) => ({
    id: preset.id,
    label: resolve(preset.label),
    prompt: resolve(preset.prompt),
    enabled: true,
  }));
  const legacyLines = [
    ...new Set(
      legacyText
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
    ),
  ];
  const legacyEntries: QuickPromptEntry[] = legacyLines.map((line, index) => ({
    id: `legacy-${index}`,
    label: line.length > 28 ? `${line.slice(0, 28)}…` : line,
    prompt: line,
    enabled: true,
  }));
  return [...legacyEntries, ...builtins];
}

function useQuickPromptsEnabled() {
  return useLocalStorage("k3code:quick-prompts-enabled:v1", true, Schema.Boolean);
}

function useQuickPromptEntries() {
  const resolve = useMessages();
  const [legacyText] = useLocalStorage("k3code:quick-prompts:v1", "", Schema.String);
  const [stored, setStored] = useLocalStorage(
    "k3code:quick-prompts-items:v2",
    null,
    StoredQuickPromptsSchema,
  );
  const items = stored ?? buildDefaultQuickPrompts(resolve, legacyText);
  const updateItems = (
    updater:
      | ReadonlyArray<QuickPromptEntry>
      | ((current: ReadonlyArray<QuickPromptEntry>) => ReadonlyArray<QuickPromptEntry>),
  ) => {
    setStored((prev) => {
      const current = prev ?? buildDefaultQuickPrompts(resolve, legacyText);
      return typeof updater === "function" ? updater(current) : updater;
    });
  };
  const resetToDefaults = () => {
    setStored(null);
  };
  return { items, updateItems, resetToDefaults, isCustomized: stored !== null };
}

interface QuickPromptDraft {
  readonly id: string | null;
  readonly label: string;
  readonly prompt: string;
}

const EMPTY_DRAFT: QuickPromptDraft = { id: null, label: "", prompt: "" };

function useQuickPromptDraft(updateItems: ReturnType<typeof useQuickPromptEntries>["updateItems"]) {
  const [draft, setDraft] = useState<QuickPromptDraft | null>(null);

  const saveDraft = () => {
    if (draft === null) return;
    const label = draft.label.trim();
    const prompt = draft.prompt.trim();
    if (!label || !prompt) return;
    updateItems((current) => {
      if (draft.id !== null && current.some((item) => item.id === draft.id)) {
        return current.map((item) => (item.id === draft.id ? { ...item, label, prompt } : item));
      }
      return [
        ...current,
        {
          id: createQuickPromptId(),
          label,
          prompt,
          enabled: true,
        },
      ];
    });
    setDraft(null);
  };

  return { draft, setDraft, saveDraft };
}

function QuickPromptFields({
  draft,
  setDraft,
  saveDraft,
  rows,
}: {
  draft: QuickPromptDraft;
  setDraft: (draft: QuickPromptDraft | null) => void;
  saveDraft: () => void;
  rows: number;
}) {
  const gt = useGT();
  return (
    <>
      <div className="space-y-1">
        <Label htmlFor="quick-prompt-label">
          <T>Label</T>
        </Label>
        <Input
          id="quick-prompt-label"
          value={draft.label}
          placeholder={gt`e.g. Run tests`}
          onChange={(event) => setDraft({ ...draft, label: event.currentTarget.value })}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="quick-prompt-body">
          <T>Prompt text</T>
        </Label>
        <Textarea
          id="quick-prompt-body"
          rows={rows}
          value={draft.prompt}
          placeholder={gt`Enter the prompt inserted into the composer`}
          onChange={(event) => setDraft({ ...draft, prompt: event.currentTarget.value })}
        />
      </div>
      <div className="flex items-center gap-2">
        <Button
          size="xs"
          disabled={!draft.label.trim() || !draft.prompt.trim()}
          onClick={saveDraft}
        >
          <T>Save</T>
        </Button>
        <Button size="xs" variant="ghost" onClick={() => setDraft(null)}>
          <T>Cancel</T>
        </Button>
      </div>
    </>
  );
}

export function QuickPromptsSettingsPage() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const [enabled, setEnabled] = useQuickPromptsEnabled();
  const { items, updateItems, resetToDefaults, isCustomized } = useQuickPromptEntries();
  const { draft, setDraft, saveDraft } = useQuickPromptDraft(updateItems);

  return (
    <SettingsPageContainer>
      <SettingsSection id="prompt-presets" title={gt`Quick prompts`}>
        <SettingsRow
          {...setting("quick-prompts")}
          devicePreference
          control={
            <Switch
              aria-label={gt`Show quick prompts`}
              checked={enabled}
              onCheckedChange={setEnabled}
            />
          }
          description={gt`Show quick prompt chips above the composer in a chat. Toggle individual prompts on or off, or create your own.`}
        />

        {items.length === 0 ? (
          <p className="px-3 py-3 text-sm text-muted-foreground sm:px-4">
            <T>No quick prompts yet.</T>
          </p>
        ) : (
          items.map((item) => (
            <div key={item.id} className="flex items-center gap-3 px-3 py-3 sm:px-4">
              <div className="min-w-0 flex-1 space-y-0.5">
                <p
                  className={
                    item.enabled
                      ? "truncate text-sm font-medium text-foreground"
                      : "truncate text-sm font-medium text-muted-foreground line-through"
                  }
                >
                  {item.label}
                </p>
                <p className="truncate text-xs text-muted-foreground">{item.prompt}</p>
              </div>
              <Switch
                aria-label={gt`Toggle ${{ label: item.label }}`}
                checked={item.enabled}
                onCheckedChange={(checked) =>
                  updateItems((current) =>
                    current.map((entry) =>
                      entry.id === item.id ? { ...entry, enabled: checked } : entry,
                    ),
                  )
                }
              />
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Edit ${{ label: item.label }}`}
                onClick={() => setDraft({ id: item.id, label: item.label, prompt: item.prompt })}
              >
                <PencilIcon className="size-3.5" />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Delete ${{ label: item.label }}`}
                onClick={() => {
                  updateItems((current) => current.filter((entry) => entry.id !== item.id));
                  if (draft?.id === item.id) setDraft(null);
                }}
              >
                <Trash2Icon className="size-3.5" />
              </Button>
            </div>
          ))
        )}

        {draft !== null ? (
          <div className="px-3 py-3 sm:px-4">
            <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-3">
              <QuickPromptFields draft={draft} setDraft={setDraft} saveDraft={saveDraft} rows={3} />
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2 px-3 py-3 sm:px-4">
            <Button size="xs" variant="outline" onClick={() => setDraft(EMPTY_DRAFT)}>
              <PlusIcon className="size-3.5" />
              <T>New prompt</T>
            </Button>
            {isCustomized ? (
              <Button size="xs" variant="ghost" onClick={resetToDefaults}>
                <RotateCcwIcon className="size-3.5" />
                <T>Reset defaults</T>
              </Button>
            ) : null}
          </div>
        )}
      </SettingsSection>
    </SettingsPageContainer>
  );
}

export function QuickPromptChips({ onInsert }: { readonly onInsert: (text: string) => void }) {
  const { items, updateItems } = useQuickPromptEntries();
  const { draft, setDraft, saveDraft } = useQuickPromptDraft(updateItems);
  const [enabled, setEnabled] = useQuickPromptsEnabled();
  const [options, setOptions] = useState(false);
  const gt = useGT();
  const navigate = useNavigate();
  const [collapsed, setCollapsed] = useLocalStorage(
    "k3code:quick-prompts-collapsed:v1",
    true,
    Schema.Boolean,
  );
  const visiblePrompts = items.filter((item) => item.enabled && item.prompt.trim().length > 0);
  if (!enabled || visiblePrompts.length === 0) return null;
  return (
    <div className="flex w-fit min-w-0 max-w-full items-center gap-2">
      <Button
        variant="outline"
        size="icon-sm-pill"
        title={gt`Quick prompts`}
        aria-label={gt`Quick prompts`}
        aria-expanded={!collapsed}
        data-setting-menu="hold"
        onContextMenu={(event) => {
          event.preventDefault();
          setOptions(true);
        }}
        onClick={() => {
          if (options) setOptions(false);
          else setCollapsed(!collapsed);
        }}
      >
        <ZapIcon />
      </Button>
      {options ? (
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-sm">
            {gt`Show quick prompts`}
            <Switch
              checked={enabled}
              onCheckedChange={(next) => {
                setOptions(false);
                setEnabled(next);
              }}
            />
          </label>
          <Button
            variant="ghost"
            size="xs"
            onClick={() => {
              setOptions(false);
              void navigate({ to: "/settings/quick-prompts" });
            }}
          >
            <SettingsIcon />
            {gt`Open settings`}
          </Button>
        </div>
      ) : (
        !collapsed && (
          <div className="flex min-w-0 gap-2 overflow-x-auto">
            {visiblePrompts.map((item) => (
              <Button
                key={item.id}
                variant="outline"
                size="sm"
                title={item.prompt}
                data-setting-menu="hold"
                aria-haspopup="dialog"
                onKeyDown={openContextMenuFromKeyboard}
                onContextMenu={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  setDraft(item);
                }}
                onClick={() => onInsert(item.prompt)}
              >
                <span className="max-w-52 truncate">{item.label}</span>
              </Button>
            ))}
          </div>
        )
      )}
      {draft && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setDraft(null);
          }}
        >
          <DialogPopup className="sm:max-w-lg" onContextMenu={(event) => event.stopPropagation()}>
            <DialogHeader>
              <DialogTitle>
                <span className="block truncate pe-8">{gt`Edit ${{ label: items.find((item) => item.id === draft.id)?.label ?? draft.label }}`}</span>
              </DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <QuickPromptFields draft={draft} setDraft={setDraft} saveDraft={saveDraft} rows={6} />
            </DialogPanel>
          </DialogPopup>
        </Dialog>
      )}
    </div>
  );
}
