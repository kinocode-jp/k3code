import { useNavigate } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useState } from "react";
import { QuickPromptEntrySchema, QuickPromptSync } from "@t3tools/contracts/settings";
import {
  confirmQuickPrompt,
  pendingQuickPrompt,
  queueQuickPrompt,
  quickPromptHost,
  quickPromptView,
} from "@t3tools/shared/serverSettings";
import { useEnvironments } from "../../state/environments";
import { useAtomCommand } from "../../state/use-atom-command";
import { serverEnvironment } from "../../state/server";

import {
  CircleCheckIcon,
  CodeXmlIcon,
  FileDiffIcon,
  FileTextIcon,
  FlaskConicalIcon,
  GitCommitHorizontalIcon,
  HammerIcon,
  PlayIcon,
  RotateCwIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  StarIcon,
  TerminalIcon,
  WrenchIcon,
  type LucideIcon,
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

export { QuickPromptEntrySchema };
export type QuickPromptEntry = typeof QuickPromptEntrySchema.Type;

const StoredQuickPromptsSchema = Schema.NullOr(Schema.Array(QuickPromptEntrySchema));

const promptIcons = new Map<string, LucideIcon>([
  ["bolt.circle", ZapIcon],
  ["play", PlayIcon],
  ["flask", FlaskConicalIcon],
  ["file.diff", FileDiffIcon],
  ["wrench.and.screwdriver", WrenchIcon],
  ["git.commit", GitCommitHorizontalIcon],
  ["terminal", TerminalIcon],
  ["doc.text", FileTextIcon],
  ["magnifyingglass", SearchIcon],
  ["hammer", HammerIcon],
  ["checkmark.circle", CircleCheckIcon],
  ["star", StarIcon],
  ["arrow.clockwise", RotateCwIcon],
  ["chevron.left.forwardslash.chevron.right", CodeXmlIcon],
]);

const defaultIcons = new Map([
  ["continue", "play"],
  ["tests", "flask"],
  ["diff", "file.diff"],
  ["fix", "wrench.and.screwdriver"],
  ["commit", "git.commit"],
]);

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

function usePromptStorage() {
  const resolve = useMessages();
  const [legacyText, setLegacyText] = useLocalStorage("k3code:quick-prompts:v1", "", Schema.String);
  const [stored, setStored] = useLocalStorage(
    "k3code:quick-prompts-items:v2",
    null,
    StoredQuickPromptsSchema,
  );
  const [sync, setSync] = useLocalStorage<QuickPromptSync, typeof QuickPromptSync.Encoded>(
    "k3code:quick-prompt-sync:v1",
    {},
    QuickPromptSync,
  );
  const { environments } = useEnvironments();
  const local =
    stored ?? (legacyText.trim() ? buildDefaultQuickPrompts(resolve, legacyText) : null);
  const clearLegacy = () => {
    setLegacyText("");
    setStored(null);
  };
  return { sync, setSync, environments, local, clearLegacy, setStored };
}

export function PendingQuickPrompts() {
  const { sync, setSync, environments, local, clearLegacy } = usePromptStorage();
  const work = pendingQuickPrompt(environments, sync, local);
  const persist = useAtomCommand(serverEnvironment.updateSettings, {
    label: "quick prompts update",
    reportFailure: true,
  });
  const flush = useEffectEvent(async () => {
    if (!work) return;
    const {
      host: { environmentId },
      edit,
      legacy,
    } = work;
    const result = await persist({ environmentId, input: { patch: { editQuickPrompts: edit } } });
    if (result._tag !== "Success" || (edit.next !== null && result.value.quickPrompts == null))
      return;
    if (legacy) {
      setSync((current) => ({ host: environmentId, ...current }));
      clearLegacy();
    } else setSync((current) => confirmQuickPrompt(current, environmentId, edit));
  });
  const key = work?.key;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 接続が戻ったホストに端末の未送信分を順に反映する。
  useEffect(() => {
    if (key) void flush();
  }, [key]);
  return null;
}

function useQuickPromptEntries() {
  const resolve = useMessages();
  const { sync, setSync, environments, local, clearLegacy, setStored } = usePromptStorage();
  const host = quickPromptHost(environments, sync.host);
  const environmentId = host?.environmentId ?? sync.host;
  const remote = host?.serverConfig?.settings.quickPrompts ?? null;
  const merged = quickPromptView(sync, environmentId, remote, local);
  const items = merged ?? buildDefaultQuickPrompts(resolve, "");
  const selectHost = (id: string) => setSync((current) => ({ ...current, host: id }));
  const save = (next: ReadonlyArray<QuickPromptEntry> | null, base = local ? remote : merged) => {
    if (!environmentId) {
      clearLegacy();
      setStored(next);
      return;
    }
    setSync((current) => queueQuickPrompt(current, environmentId, { base, next }));
    if (local) clearLegacy();
  };
  const updateItems = (
    updater:
      | ReadonlyArray<QuickPromptEntry>
      | ((current: ReadonlyArray<QuickPromptEntry>) => ReadonlyArray<QuickPromptEntry>),
    original?: QuickPromptEntry,
  ) => {
    const base = local ? remote : merged;
    const atOpen =
      original && base ? base.map((entry) => (entry.id === original.id ? original : entry)) : base;
    save(typeof updater === "function" ? updater(items) : updater, atOpen);
  };
  return {
    items,
    updateItems,
    selectHost,
    environments,
    environmentId,
    resetToDefaults: () => save(null),
    isCustomized: merged !== null,
  };
}

interface QuickPromptDraft {
  readonly original?: QuickPromptEntry;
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
    }, draft.original);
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
  const {
    items,
    updateItems,
    resetToDefaults,
    isCustomized,
    environments,
    environmentId,
    selectHost,
  } = useQuickPromptEntries();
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

        {environments.length > 1 && (
          <SettingsRow
            title={gt`Environment`}
            control={
              <div className="flex flex-wrap gap-1">
                {environments.map((host) => (
                  <Button
                    key={host.environmentId}
                    size="xs"
                    variant={environmentId === host.environmentId ? "outline" : "ghost"}
                    aria-pressed={environmentId === host.environmentId}
                    onClick={() => {
                      setDraft(null);
                      selectHost(host.environmentId);
                    }}
                  >
                    {host.label}
                  </Button>
                ))}
              </div>
            }
          />
        )}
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
                onClick={() => setDraft({ ...item, original: item })}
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

export function QuickPromptChips({ onSend }: { readonly onSend: (text: string) => void }) {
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
    <div className="flex min-w-0 flex-1 items-center gap-1.5">
      <Button
        variant="chip"
        size="chip-icon"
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
        <ZapIcon className="size-4" />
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
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto overflow-y-hidden pe-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {visiblePrompts.map((item) => {
              const Icon = promptIcons.get(item.icon ?? defaultIcons.get(item.id) ?? "") ?? ZapIcon;
              return (
                <Button
                  key={item.id}
                  variant="chip"
                  size="chip"
                  title={item.prompt}
                  data-setting-menu="hold"
                  aria-haspopup="dialog"
                  onKeyDown={openContextMenuFromKeyboard}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setDraft({ ...item, original: item });
                  }}
                  onClick={() => onSend(item.prompt)}
                >
                  <Icon className="size-3" />
                  <span className="max-w-52 truncate">{item.label}</span>
                </Button>
              );
            })}
            <Button
              variant="chip"
              size="chip-icon"
              aria-label={gt`Open settings`}
              title={gt`Open settings`}
              onClick={() => void navigate({ to: "/settings/quick-prompts" })}
            >
              <SlidersHorizontalIcon className="size-3" />
            </Button>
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
