import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  BOT_SOUL_PATH,
  BOT_USER_PATH,
  BotCollaborationPolicy,
  BotSkillName,
  type Bot,
  type BotFilePath,
  type BotId,
  type BotInheritanceOptions,
  type BotMemoryVersion,
  type BotSkillScope,
  type BotSkillVersion,
  type BrowserProfileId,
  type EnvironmentId,
  type ModelSelection,
  type RuntimeMode,
  DEFAULT_BOT_COLLABORATION_POLICY,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { createModelSelection, pickModelSelection } from "@t3tools/shared/model";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { msg, T, useGT, useLocale, useMessages, Var } from "gt-react";
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, PencilIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { create } from "zustand";

import { useBrowserDefaults } from "../../browser/browserDefaults";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { m } from "../../i18n/messages";
import { getCustomModelOptionsByInstance, selectsPlanAgent } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useEnvironmentBots } from "../../state/bots";
import { useProjects } from "../../state/entities";
import { useEnvironmentProviders } from "../../state/environments";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import { runtimeModeConfig, runtimeModeOptions } from "../chat/runtimeModeConfig";
import { resolveDefaultModelSettingsPresentation } from "../settings/ProjectDefaultsSettings.logic";
import { HelpTooltip } from "../settings/settingsLayout";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  BOT_TEMPLATES,
  templateSoul,
  useCustomBotTemplates,
  type BotTemplate,
} from "./botTemplates";
import { BotAvatar, BotDraftAvatarPreview, type BotDraftIcon } from "./BotAvatar";
import { BotIconPickerDialog } from "./BotIconPickerDialog";
import { ExternalBotChoices } from "./ExternalBots";
import { useBotActions } from "./useBotActions";

type BotDialogRequest =
  | {
      readonly kind: "create";
      readonly environmentId?: EnvironmentId | undefined;
      readonly inheritFromBotId?: BotId | undefined;
    }
  | { readonly kind: "edit"; readonly environmentId: EnvironmentId; readonly botId: BotId }
  | { readonly kind: "icon"; readonly environmentId: EnvironmentId; readonly botId: BotId }
  | { readonly kind: "delete"; readonly environmentId: EnvironmentId; readonly botId: BotId }
  | {
      readonly kind: "file";
      readonly environmentId: EnvironmentId;
      readonly botId: BotId;
      readonly path: BotFilePath;
    }
  | {
      readonly kind: "skill";
      readonly environmentId: EnvironmentId;
      readonly botId: BotId;
      readonly name: BotSkillName | null;
      readonly scope: BotSkillScope;
      readonly onChanged?: (() => void) | undefined;
    };

type SkillFileState =
  | { readonly status: "loading" }
  | { readonly status: "failed"; readonly message: string }
  | {
      readonly status: "ready";
      readonly name: BotSkillName | null;
      readonly scope: BotSkillScope;
      readonly contents: string;
      readonly exists: boolean;
      readonly location: string;
      readonly versions: ReadonlyArray<BotSkillVersion>;
    };

const isSkillName = Schema.is(BotSkillName);

export const COLLABORATION_POLICY_LABELS: Record<BotCollaborationPolicy, string> = {
  all: msg("All bots on this host"),
  allowlist: msg("Selected bots only"),
  off: msg("Off (private)"),
};

const SKILL_TEMPLATE = `---
name: my-skill
description: "Short summary of when to use this skill"
---

# Procedure

1. Step one
2. Step two

## Pitfalls
- Record edge cases discovered in practice here.
`;

type FileState =
  | { readonly status: "loading" }
  | { readonly status: "failed"; readonly message: string }
  | {
      readonly status: "ready";
      readonly contents: string;
      readonly exists: boolean;
      readonly location: string;
      readonly versions: ReadonlyArray<BotMemoryVersion>;
    };

const useRequest = create<{
  request: BotDialogRequest | null;
  session: number;
  file: FileState;
  skill: SkillFileState;
}>(() => ({
  request: null,
  session: 0,
  file: { status: "loading" },
  skill: { status: "loading" },
}));

function open(request: BotDialogRequest) {
  useRequest.setState((state) => ({ request, session: state.session + 1 }));
}
function close() {
  useRequest.setState({ request: null });
}

/** 作る先の PC を省くと、主の PC に作る。 */
export const openNewBotDialog = (environmentId?: EnvironmentId) =>
  open({ kind: "create", environmentId });
export const openNewBotFromBotDialog = (environmentId: EnvironmentId, inheritFromBotId: BotId) =>
  open({ kind: "create", environmentId, inheritFromBotId });
export const openEditBotDialog = (environmentId: EnvironmentId, botId: BotId) =>
  open({ kind: "edit", environmentId, botId });
export const openBotIconDialog = (environmentId: EnvironmentId, botId: BotId) =>
  open({ kind: "icon", environmentId, botId });
export const openDeleteBotDialog = (environmentId: EnvironmentId, botId: BotId) =>
  open({ kind: "delete", environmentId, botId });
export function openBotFileDialog(environmentId: EnvironmentId, botId: BotId, path: BotFilePath) {
  open({ kind: "file", environmentId, botId, path });
  const session = useRequest.getState().session;
  useRequest.setState({ file: { status: "loading" } });
  void runAtomCommand(
    appAtomRegistry,
    serverEnvironment.readBotFile,
    { environmentId, input: { id: botId, path } },
    { label: "Read bot file", reportFailure: false },
  ).then((result) => {
    // A dialog opened since then owns the store now.
    if (useRequest.getState().session !== session) return;
    useRequest.setState({
      file:
        result._tag === "Failure"
          ? {
              status: "failed",
              message:
                thrownErrorMessage(squashAtomCommandFailure(result), m) ??
                m(msg("An error occurred.")),
            }
          : { status: "ready", ...result.value },
    });
  });
}

export function openBotSkillDialog(
  environmentId: EnvironmentId,
  botId: BotId,
  options?: {
    readonly name?: BotSkillName;
    readonly scope?: BotSkillScope;
    readonly onChanged?: () => void;
  },
) {
  const name = options?.name ?? null;
  const scope = options?.scope ?? "bot";
  open({ kind: "skill", environmentId, botId, name, scope, onChanged: options?.onChanged });
  const session = useRequest.getState().session;
  if (name === null) {
    useRequest.setState({
      skill: {
        status: "ready",
        name: null,
        scope,
        contents: SKILL_TEMPLATE,
        exists: false,
        location: "",
        versions: [],
      },
    });
    return;
  }
  useRequest.setState({ skill: { status: "loading" } });
  void runAtomCommand(
    appAtomRegistry,
    serverEnvironment.readBotSkill,
    { environmentId, input: { botId, name, scope } },
    { label: "Read bot skill", reportFailure: false },
  ).then((result) => {
    if (useRequest.getState().session !== session) return;
    useRequest.setState({
      skill:
        result._tag === "Failure"
          ? {
              status: "failed",
              message:
                thrownErrorMessage(squashAtomCommandFailure(result), m) ??
                m(msg("An error occurred.")),
            }
          : { status: "ready", ...result.value },
    });
  });
}

/** One host for every bot dialog, so the sidebar, a bot's home and Settings open the same ones. */
export function BotDialogHost() {
  const request = useRequest((state) => state.request);
  const session = useRequest((state) => state.session);
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  // A new bot goes to the primary environment. The others open for the environment whose bot
  // was asked about, which a thread on a remote environment can be.
  const environmentId =
    request === null
      ? primaryEnvironmentId
      : request.kind === "create"
        ? (request.environmentId ?? primaryEnvironmentId)
        : request.environmentId;
  const { bots } = useEnvironmentBots(environmentId);
  if (request === null || environmentId === null) return null;
  if (request.kind === "create") {
    return (
      <BotFormDialog
        key={session}
        environmentId={environmentId}
        bot={null}
        initialInheritFromBotId={request.inheritFromBotId ?? null}
      />
    );
  }
  const bot = bots.find((candidate) => candidate.id === request.botId) ?? null;
  if (bot === null) return null;
  if (request.kind === "edit") {
    return <BotFormDialog key={session} environmentId={environmentId} bot={bot} />;
  }
  if (request.kind === "icon") {
    return <BotIconDialog key={session} environmentId={environmentId} bot={bot} />;
  }
  if (request.kind === "delete") {
    return <BotDeleteDialog key={session} environmentId={environmentId} bot={bot} />;
  }
  if (request.kind === "skill") {
    return (
      <BotSkillDialog
        key={session}
        environmentId={environmentId}
        bot={bot}
        initialName={request.name}
        initialScope={request.scope}
        onChanged={request.onChanged}
      />
    );
  }
  return (
    <BotFileDialog key={session} environmentId={environmentId} bot={bot} path={request.path} />
  );
}

const NO_FOLDER = "none";
const NO_TEMPLATE = "blank";
const NO_INHERIT_BOT = "";
const NO_BROWSER_PROFILE = "";

type BotCreateMode = "blank" | "template" | "inherit";

function BotFormDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot | null;
  readonly initialInheritFromBotId?: BotId | null;
}) {
  const { environmentId, bot, initialInheritFromBotId = null } = props;
  const gt = useGT();
  const locale = useLocale();
  const resolve = useMessages();
  const actions = useBotActions(environmentId);
  const settings = useEnvironmentSettings(environmentId);
  const configuredBrowserProfiles = useBrowserDefaults().profiles.filter(
    (profile) => profile.kind !== "incognito",
  );
  const browserProfiles =
    bot?.browserProfileId !== undefined &&
    !configuredBrowserProfiles.some((profile) => profile.id === bot.browserProfileId)
      ? [
          ...configuredBrowserProfiles,
          { id: bot.browserProfileId, name: bot.browserProfileId, kind: "persistent" as const },
        ]
      : configuredBrowserProfiles;
  const providers = useEnvironmentProviders().get(environmentId) ?? EMPTY_SERVER_PROVIDERS;
  const { bots } = useEnvironmentBots(environmentId);
  const allProjects = useProjects();
  const botProject =
    bot === null
      ? null
      : (allProjects.find(
          (project) => project.environmentId === environmentId && project.id === bot.projectId,
        ) ?? null);
  // A bot's own project is its home, not somewhere another bot works.
  const workProjects = allProjects.filter(
    (project) =>
      project.environmentId === environmentId &&
      project.isScratch !== true &&
      !bots.some((candidate) => candidate.projectId === project.id),
  );

  const [name, setName] = useState(bot?.name ?? "");
  const [iconDraft, setIconDraft] = useState<BotDraftIcon | null>(null);
  const [iconReset, setIconReset] = useState(false);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [purpose, setPurpose] = useState(bot?.purpose ?? "");
  const [createMode, setCreateMode] = useState<BotCreateMode>(
    bot === null && initialInheritFromBotId !== null ? "inherit" : "blank",
  );
  const [templateId, setTemplateId] = useState<string>(NO_TEMPLATE);
  const [inheritFromBotId, setInheritFromBotId] = useState<string>(
    bot === null && initialInheritFromBotId !== null ? initialInheritFromBotId : NO_INHERIT_BOT,
  );
  const [inheritSkills, setInheritSkills] = useState<boolean>(true);
  const [inheritMemory, setInheritMemory] = useState<boolean>(true);
  const [inheritSoul, setInheritSoul] = useState<boolean>(true);
  const [advancedOpen, setAdvancedOpen] = useState<boolean>(false);
  const [workProjectId, setWorkProjectId] = useState<string>(NO_FOLDER);
  const [browserProfileId, setBrowserProfileId] = useState<string>(
    bot?.browserProfileId ?? NO_BROWSER_PROFILE,
  );
  const [pickedModel, setPickedModel] = useState<ModelSelection | null>(
    bot?.modelSelection ?? null,
  );
  // オプションだけを変えた場合はモデルを固定せず、同じモデルを表示している間だけ適用する。
  const [pickedOptions, setPickedOptions] = useState<ModelSelection | null>(null);
  const [pickedRuntimeMode, setPickedRuntimeMode] = useState<RuntimeMode | null>(
    bot?.runtimeMode ?? null,
  );
  const [collaborationPolicy, setCollaborationPolicy] = useState<BotCollaborationPolicy>(
    bot?.collaborationPolicy ?? DEFAULT_BOT_COLLABORATION_POLICY,
  );
  const [allowedCallerBotIds, setAllowedCallerBotIds] = useState<ReadonlyArray<BotId>>(
    bot?.allowedCallerBotIds ?? [],
  );
  const [pickedSharedSkillsEnabled, setPickedSharedSkillsEnabled] = useState<boolean | null>(
    bot?.sharedSkillsEnabled ?? null,
  );
  const [busy, setBusy] = useState(false);
  const otherBots = bots.filter((candidate) => candidate.id !== bot?.id);
  const inheritSourceBot =
    bot === null && createMode === "inherit"
      ? (bots.find((candidate) => candidate.id === inheritFromBotId) ?? bots[0] ?? null)
      : null;

  const workProject = workProjects.find((candidate) => candidate.id === workProjectId) ?? null;
  // A new bot starts from the defaults of the project it will work in; an existing one from its own.
  const settingsProjectId = bot?.projectId ?? workProject?.id ?? null;
  const resolved = resolveProjectSettings(
    settings,
    settingsProjectId,
    workProject ?? undefined,
  ).settings;
  const projectSettings = { ...settings, defaultModelSelection: resolved.defaultModelSelection };
  const entries = providerInstanceEntriesFor(providers, projectSettings, settingsProjectId);
  const defaultModel = resolveDefaultModelSettingsPresentation(
    { entries, providers, settings: projectSettings, projectId: settingsProjectId },
    resolve,
  ).selection;
  // 作業フォルダーの設定で使えないプロバイダーを選んでいたら、既定のモデルに戻す。
  const usablePickedModel =
    bot !== null ||
    entries.some((entry) => entry.instanceId === pickedModel?.instanceId && entry.enabled)
      ? pickedModel
      : null;
  const baseModel = usablePickedModel ?? inheritSourceBot?.modelSelection ?? defaultModel;
  const model =
    pickedOptions !== null &&
    pickedOptions.instanceId === baseModel?.instanceId &&
    pickedOptions.model === baseModel.model
      ? pickedOptions
      : baseModel;
  const modelEntry = entries.find((entry) => entry.instanceId === model?.instanceId);
  const runtimeMode =
    pickedRuntimeMode ?? inheritSourceBot?.runtimeMode ?? resolved.defaultRuntimeMode;
  const sharedSkillsEnabled =
    pickedSharedSkillsEnabled ?? inheritSourceBot?.sharedSkillsEnabled ?? true;
  const RuntimeModeIcon = runtimeModeConfig[runtimeMode].icon;
  const modelOptions = getCustomModelOptionsByInstance(
    projectSettings,
    providers,
    model?.instanceId,
    model?.model,
  );

  const [customTemplates] = useCustomBotTemplates();
  const allTemplates: ReadonlyArray<BotTemplate> = [
    ...customTemplates.map((entry) => ({ ...entry, isCustom: true as const })),
    ...BOT_TEMPLATES,
  ];
  const templateLabel = (candidate: BotTemplate) =>
    candidate.isCustom ? candidate.name : resolve(candidate.name);
  const templatePurpose = (candidate: BotTemplate) =>
    candidate.isCustom ? candidate.purpose : resolve(candidate.purpose);

  const template =
    bot === null && createMode === "template"
      ? (allTemplates.find((candidate) => candidate.id === templateId) ?? null)
      : null;
  const trimmedName = name.trim();
  const trimmedPurpose = purpose.trim();
  const ready = trimmedName.length > 0 && model !== null;
  const advancedSummary = [
    bot === null
      ? inheritSourceBot !== null
        ? gt`Defaults from ${{ name: inheritSourceBot.name }}`
        : workProject !== null
          ? workProject.title
          : gt`Only its own folder`
      : null,
    resolve(runtimeModeConfig[runtimeMode].label),
  ]
    .filter((item): item is string => Boolean(item))
    .join(" · ");

  const submit = async () => {
    if (!ready || busy || model === null) return;
    setBusy(true);
    const resolvedBrowserProfileId =
      browserProfileId === NO_BROWSER_PROFILE ? null : (browserProfileId as BrowserProfileId);
    let targetBot: Bot | null = bot;
    let done = false;
    if (bot !== null) {
      done = await actions.update(bot, {
        name: trimmedName,
        purpose: trimmedPurpose.length === 0 ? null : trimmedPurpose,
        modelSelection: model,
        runtimeMode,
        browserProfileId: resolvedBrowserProfileId,
        collaborationPolicy,
        allowedCallerBotIds,
        sharedSkillsEnabled,
      });
    } else {
      const inheritFrom: BotInheritanceOptions | undefined =
        inheritSourceBot !== null && (inheritSkills || inheritMemory || inheritSoul)
          ? {
              sourceBotId: inheritSourceBot.id,
              soul: inheritSoul,
              memory: inheritMemory,
              skills: inheritSkills,
            }
          : undefined;
      targetBot = await actions.create({
        name: trimmedName,
        purpose: trimmedPurpose.length === 0 ? null : trimmedPurpose,
        modelSelection: model,
        runtimeMode,
        ...(resolvedBrowserProfileId === null
          ? {}
          : { browserProfileId: resolvedBrowserProfileId }),
        collaborationPolicy,
        allowedCallerBotIds,
        sharedSkillsEnabled,
        ...(inheritFrom === undefined ? {} : { inheritFrom }),
        ...(template === null || inheritFrom?.soul === true
          ? {}
          : {
              soul: templateSoul(
                template,
                {
                  name: trimmedName,
                  purpose: trimmedPurpose.length === 0 ? null : trimmedPurpose,
                },
                resolve,
                locale,
              ),
            }),
        folders:
          workProject === null
            ? []
            : [{ path: workProject.workspaceRoot, name: workProject.title }],
      });
      done = targetBot !== null;
    }
    if (done && targetBot !== null) {
      if (iconDraft?.kind === "override") {
        await actions.setIcon(targetBot, iconDraft.icon, botProject?.workspaceRoot);
      } else if (iconDraft?.kind === "upload") {
        await actions.uploadIcon(
          targetBot,
          { filename: iconDraft.filename, contentBase64: iconDraft.contentBase64 },
          botProject?.workspaceRoot,
        );
      } else if (iconReset && bot !== null) {
        await actions.setIcon(targetBot, null, botProject?.workspaceRoot);
      }
    }
    setBusy(false);
    if (done) close();
  };

  return (
    <>
      <Dialog
        open
        onOpenChange={(next) => {
          if (!next) close();
        }}
      >
        <DialogPopup className="sm:max-w-lg">
          <form
            className="flex min-h-0 flex-col"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <DialogHeader>
              <DialogTitle>{bot === null ? <T>New bot</T> : <T>Edit bot</T>}</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <div className="flex flex-col gap-4">
                {bot === null ? (
                  <div className="flex flex-col gap-3">
                    <ExternalBotChoices environmentId={environmentId} onAdded={close} />
                    <div
                      role="tablist"
                      aria-label={gt`Start from`}
                      className="flex flex-wrap gap-1 rounded-lg border border-border bg-muted/50 p-1"
                    >
                      {(
                        [
                          { id: "blank" as const, label: gt`From scratch` },
                          { id: "template" as const, label: gt`Template` },
                          ...(bots.length > 0
                            ? [{ id: "inherit" as const, label: gt`Inherit from bot` }]
                            : []),
                        ] satisfies ReadonlyArray<{
                          readonly id: BotCreateMode;
                          readonly label: string;
                        }>
                      ).map((tab) => {
                        const active = createMode === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            onClick={() => {
                              setCreateMode(tab.id);
                              if (
                                tab.id === "inherit" &&
                                inheritFromBotId === NO_INHERIT_BOT &&
                                bots[0] !== undefined
                              ) {
                                setInheritFromBotId(bots[0].id);
                              }
                            }}
                            className={
                              active
                                ? "min-w-fit flex-1 whitespace-nowrap rounded-md bg-background px-2.5 py-1.5 text-xs font-medium text-foreground shadow-xs transition-colors"
                                : "min-w-fit flex-1 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                            }
                          >
                            {tab.label}
                          </button>
                        );
                      })}
                    </div>

                    {createMode === "template" ? (
                      <div className="flex flex-col gap-1.5">
                        <Select
                          value={templateId}
                          onValueChange={(value) => {
                            if (!value) return;
                            setTemplateId(value);
                            // Picking a template fills the form; the owner edits from there.
                            const picked = allTemplates.find((candidate) => candidate.id === value);
                            if (picked !== undefined) {
                              setName(templateLabel(picked));
                              setPurpose(templatePurpose(picked));
                            }
                          }}
                          items={[
                            { value: NO_TEMPLATE, label: gt`Choose a template` },
                            ...allTemplates.map((t) => ({ value: t.id, label: templateLabel(t) })),
                          ]}
                        >
                          <SelectTrigger size="sm" aria-label={gt`Template`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectPopup>
                            <SelectItem value={NO_TEMPLATE}>
                              <T>Choose a template</T>
                            </SelectItem>
                            {allTemplates.map((t) => (
                              <SelectItem key={t.id} value={t.id}>
                                {templateLabel(t)}
                              </SelectItem>
                            ))}
                          </SelectPopup>
                        </Select>
                      </div>
                    ) : null}

                    {createMode === "inherit" && bots.length > 0 ? (
                      <div className="flex flex-col gap-2.5">
                        <div className="grid max-h-36 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
                          {bots.map((candidate) => {
                            const selected = inheritSourceBot?.id === candidate.id;
                            return (
                              <button
                                key={candidate.id}
                                type="button"
                                aria-pressed={selected}
                                onClick={() => setInheritFromBotId(candidate.id)}
                                className={
                                  selected
                                    ? "flex items-center gap-2.5 rounded-lg border border-primary bg-primary/8 px-2.5 py-2 text-left transition-colors"
                                    : "flex items-center gap-2.5 rounded-lg border border-border bg-background px-2.5 py-2 text-left transition-colors hover:bg-muted/40"
                                }
                              >
                                <BotAvatar
                                  environmentId={environmentId}
                                  bot={candidate}
                                  className="size-5 shrink-0"
                                />
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate text-xs font-medium text-foreground">
                                    {candidate.name}
                                  </span>
                                  <span className="block truncate text-2xs text-muted-foreground">
                                    {candidate.modelSelection.model}
                                  </span>
                                </span>
                              </button>
                            );
                          })}
                        </div>

                        <div className="flex flex-col gap-1.5">
                          <div className="flex items-center gap-1">
                            <span className="text-xs font-medium text-muted-foreground">
                              <T>What to copy</T>
                            </span>
                            <HelpTooltip label={gt`About inheriting from a bot`}>
                              {gt`Choose what to clone into the new bot's own folder (changes stay independent afterward):
• Skills: reuse workflows and playbooks (SKILL.md) without carrying over old history.
• Memory: keep learned facts, preferences, and topic notes for a sister bot.
• Personality: keep the same tone and rules (SOUL.md).`}
                            </HelpTooltip>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {(
                              [
                                {
                                  key: "skills" as const,
                                  label: gt`Skills`,
                                  checked: inheritSkills,
                                  toggle: () => setInheritSkills((current) => !current),
                                },
                                {
                                  key: "memory" as const,
                                  label: gt`Memory`,
                                  checked: inheritMemory,
                                  toggle: () => setInheritMemory((current) => !current),
                                },
                                {
                                  key: "soul" as const,
                                  label: gt`Personality`,
                                  checked: inheritSoul,
                                  toggle: () => setInheritSoul((current) => !current),
                                },
                              ] as const
                            ).map((chip) => (
                              <button
                                key={chip.key}
                                type="button"
                                aria-pressed={chip.checked}
                                onClick={chip.toggle}
                                className={
                                  chip.checked
                                    ? "inline-flex items-center gap-1 rounded-full border border-primary bg-primary/12 px-2.5 py-1 text-xs font-medium text-primary transition-colors"
                                    : "inline-flex items-center gap-1 rounded-full border border-border bg-background px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                                }
                              >
                                {chip.checked ? (
                                  <CheckIcon className="size-3" aria-hidden />
                                ) : (
                                  <PlusIcon className="size-3" aria-hidden />
                                )}
                                {chip.label}
                              </button>
                            ))}
                          </div>
                          {!inheritSkills && !inheritMemory && !inheritSoul ? (
                            <p className="text-muted-foreground text-xs">
                              <T>Select at least one item to copy from this bot.</T>
                            </p>
                          ) : null}
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="bot-name">
                    <T>Name</T>
                  </Label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      aria-label={gt`Choose bot icon`}
                      onClick={() => setIconPickerOpen(true)}
                      className="relative flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/40 transition-colors hover:bg-muted"
                    >
                      {iconDraft !== null || iconReset || bot === null ? (
                        <BotDraftAvatarPreview
                          draft={iconDraft}
                          fallbackBotId={bot?.id ?? (name.trim() || "bot")}
                          className="size-5 text-base"
                        />
                      ) : (
                        <BotAvatar environmentId={environmentId} bot={bot} className="size-5" />
                      )}
                      <span
                        aria-hidden
                        className="absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-full border border-background bg-primary text-primary-foreground"
                      >
                        <PencilIcon className="size-2.5" />
                      </span>
                    </button>
                    <Input
                      id="bot-name"
                      value={name}
                      autoFocus
                      maxLength={80}
                      placeholder={gt`Release helper`}
                      onChange={(event) => setName(event.target.value)}
                    />
                  </div>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="bot-purpose">
                    <T>What it is for</T>
                  </Label>
                  <Textarea
                    id="bot-purpose"
                    value={purpose}
                    rows={2}
                    maxLength={300}
                    placeholder={gt`Checks open pull requests every morning and reports what is stuck.`}
                    onChange={(event) => setPurpose(event.target.value)}
                  />
                </div>
                {model !== null ? (
                  <div className="flex flex-col gap-1.5">
                    <Label>
                      <T>Model</T>
                    </Label>
                    <div className="flex flex-wrap items-center gap-2">
                      <ProviderModelPicker
                        environmentId={environmentId}
                        activeInstanceId={model.instanceId}
                        model={model.model}
                        lockedProvider={null}
                        instanceEntries={entries}
                        modelOptionsByInstance={modelOptions}
                        triggerAriaLabel={gt`Model`}
                        popupAlign="start"
                        onInstanceModelChange={(instanceId, nextModel) => {
                          setPickedModel(pickModelSelection(model, instanceId, nextModel));
                          setPickedOptions(null);
                        }}
                      />
                      {modelEntry ? (
                        <TraitsPicker
                          provider={modelEntry.driverKind}
                          models={modelEntry.models}
                          model={model.model}
                          modelOptions={model.options ?? []}
                          allowPromptInjectedEffort={false}
                          includePlanAgent={selectsPlanAgent(model.options)}
                          disabled={busy}
                          onModelOptionsChange={(options) =>
                            setPickedOptions(
                              createModelSelection(model.instanceId, model.model, options),
                            )
                          }
                        />
                      ) : null}
                    </div>
                    <p className="text-muted-foreground text-xs">
                      <T>New conversations with this bot start on this model.</T>
                    </p>
                  </div>
                ) : null}
                <button
                  type="button"
                  aria-expanded={advancedOpen}
                  onClick={() => setAdvancedOpen((current) => !current)}
                  className="flex items-center justify-between gap-3 rounded-lg border border-border/80 bg-muted/30 px-3 py-2 text-left transition-colors hover:bg-muted/50"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-medium text-foreground">
                      <T>Advanced settings</T>
                    </span>
                    <span className="block truncate text-2xs text-muted-foreground">
                      {advancedSummary}
                    </span>
                  </span>
                  {advancedOpen ? (
                    <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" />
                  ) : (
                    <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
                  )}
                </button>
                {advancedOpen ? (
                  <div className="flex flex-col gap-4">
                    {bot === null ? (
                      <div className="flex flex-col gap-1.5">
                        <div className="flex items-center gap-1">
                          <Label>
                            <T>Works in</T>
                          </Label>
                          <HelpTooltip label={gt`About working folder`}>
                            {gt`Choose whether this bot stays isolated or can edit a repository:
• Only its own folder: best for research, daily summaries, or personal assistant bots.
• Project folder: best when the bot should inspect code, run checks, or open PRs in that repo.`}
                          </HelpTooltip>
                        </div>
                        <Select
                          value={workProjectId}
                          onValueChange={(value) => {
                            if (value) {
                              setWorkProjectId(value);
                            }
                          }}
                          items={[
                            { value: NO_FOLDER, label: gt`Only its own folder` },
                            ...workProjects.map((p) => ({ value: p.id as string, label: p.title })),
                          ]}
                        >
                          <SelectTrigger size="sm" aria-label={gt`Works in`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectPopup>
                            <SelectItem value={NO_FOLDER}>
                              <T>Only its own folder</T>
                            </SelectItem>
                            {workProjects.map((p) => (
                              <SelectItem key={p.id} value={p.id}>
                                {p.title}
                              </SelectItem>
                            ))}
                          </SelectPopup>
                        </Select>
                        {workProject === null ? null : (
                          <p className="text-muted-foreground text-xs">
                            <T>
                              The bot can read and change this project's folder. Add or remove
                              folders later under Settings, Projects.
                            </T>
                          </p>
                        )}
                      </div>
                    ) : null}
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center gap-1">
                        <Label>
                          <T>Browser profile</T>
                        </Label>
                        <HelpTooltip label={gt`About browser profile`}>
                          {gt`Controls which logged-in browser session the bot uses:
• Pin a profile: ideal for bots that post to a specific X/SNS account or monitor a private dashboard in the background.
• Unpinned: useful if one bot switches across multiple accounts on demand.`}
                        </HelpTooltip>
                      </div>
                      <Select
                        value={browserProfileId}
                        onValueChange={(value) => {
                          if (value !== null) setBrowserProfileId(value);
                        }}
                        items={[
                          {
                            value: NO_BROWSER_PROFILE,
                            label: gt`Unpinned (switch profiles freely)`,
                          },
                          ...browserProfiles.map((profile) => ({
                            value: profile.id as string,
                            label: profile.name,
                          })),
                        ]}
                      >
                        <SelectTrigger size="sm" aria-label={gt`Browser profile`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectPopup>
                          <SelectItem value={NO_BROWSER_PROFILE}>
                            <T>Unpinned (switch profiles freely)</T>
                          </SelectItem>
                          {browserProfiles.map((profile) => (
                            <SelectItem key={profile.id} value={profile.id}>
                              {profile.name}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                      <p className="text-muted-foreground text-xs">
                        <T>
                          Pin one persistent profile per account for background posting
                          (recommended), or leave unpinned to manage multiple accounts from one bot.
                        </T>
                      </p>
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center gap-1">
                        <Label>
                          <T>Permissions</T>
                        </Label>
                        <HelpTooltip label={gt`About bot permissions`}>
                          {gt`Choose how much autonomy the bot has when running tools:
• Full access: best for scheduled morning checks or trusted automation that shouldn't pause for clicks.
• Approval required: best for bots touching production, external posts, or sensitive repositories.`}
                        </HelpTooltip>
                      </div>
                      <Select
                        value={runtimeMode}
                        onValueChange={(value) => {
                          if (value) setPickedRuntimeMode(value);
                        }}
                        items={runtimeModeOptions.map((mode) => ({
                          value: mode,
                          label: resolve(runtimeModeConfig[mode].label),
                        }))}
                      >
                        <SelectTrigger size="sm" aria-label={gt`Permissions`}>
                          <RuntimeModeIcon className="size-3.5 shrink-0 text-muted-foreground" />
                          <SelectValue />
                        </SelectTrigger>
                        <SelectPopup>
                          {runtimeModeOptions.map((mode) => (
                            <SelectItem key={mode} value={mode}>
                              {resolve(runtimeModeConfig[mode].label)}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                      <p className="text-muted-foreground text-xs">
                        {resolve(runtimeModeConfig[runtimeMode].description)}{" "}
                        {bot === null ? null : (
                          <T>
                            This applies to new conversations. A conversation already open keeps its
                            own setting.
                          </T>
                        )}
                      </p>
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center gap-1">
                        <Label>
                          <T>Bot-to-bot collaboration</T>
                        </Label>
                        <HelpTooltip label={gt`About bot-to-bot collaboration`}>
                          {gt`Lets other bots on this host delegate specialized questions to this bot (via t3_bot_ask):
• Example: a PR bot asks a Research bot for release notes before drafting an announcement.
• Set to Off if this bot handles private data or should only respond directly to you.`}
                        </HelpTooltip>
                      </div>
                      <Select
                        value={collaborationPolicy}
                        onValueChange={(value) => {
                          if (value === "all" || value === "allowlist" || value === "off") {
                            setCollaborationPolicy(value);
                          }
                        }}
                        items={BotCollaborationPolicy.literals.map((policy) => ({
                          value: policy,
                          label: resolve(COLLABORATION_POLICY_LABELS[policy]),
                        }))}
                      >
                        <SelectTrigger size="sm" aria-label={gt`Bot-to-bot collaboration`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectPopup>
                          {BotCollaborationPolicy.literals.map((policy) => (
                            <SelectItem key={policy} value={policy}>
                              {resolve(COLLABORATION_POLICY_LABELS[policy])}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                      <p className="text-muted-foreground text-xs">
                        <T>
                          Controls which other bots on this host can ask this bot for help via
                          t3_bot_ask.
                        </T>
                      </p>
                      {collaborationPolicy === "allowlist" ? (
                        otherBots.length === 0 ? (
                          <p className="text-muted-foreground text-xs">
                            <T>No other bots exist on this host yet.</T>
                          </p>
                        ) : (
                          <div className="mt-1 flex flex-wrap gap-1.5">
                            {otherBots.map((candidate) => {
                              const checked = allowedCallerBotIds.includes(candidate.id);
                              return (
                                <Button
                                  key={candidate.id}
                                  type="button"
                                  size="xs"
                                  variant={checked ? "secondary" : "outline"}
                                  aria-pressed={checked}
                                  onClick={() =>
                                    setAllowedCallerBotIds((current) =>
                                      current.includes(candidate.id)
                                        ? current.filter((id) => id !== candidate.id)
                                        : [...current, candidate.id],
                                    )
                                  }
                                >
                                  {candidate.name}
                                </Button>
                              );
                            })}
                          </div>
                        )
                      ) : null}
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1">
                          <Label htmlFor="bot-shared-skills-switch">
                            <T>Shared bot skills</T>
                          </Label>
                          <HelpTooltip label={gt`About shared bot skills`}>
                            {gt`Turn on when you want all your bots to share common house rules or checklists (like deploy steps or formatting guides).
Turn off when a bot should follow only its own dedicated skills.`}
                          </HelpTooltip>
                        </div>
                        <p className="text-muted-foreground text-xs">
                          <T>
                            Automatically load reusable skills from this host&apos;s shared bot
                            skill pool.
                          </T>
                        </p>
                      </div>
                      <Switch
                        id="bot-shared-skills-switch"
                        checked={sharedSkillsEnabled}
                        onCheckedChange={(checked) =>
                          setPickedSharedSkillsEnabled(Boolean(checked))
                        }
                        aria-label={gt`Shared bot skills`}
                      />
                    </div>
                  </div>
                ) : null}
              </div>
            </DialogPanel>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={close}>
                <T>Cancel</T>
              </Button>
              <Button type="submit" disabled={!ready || busy || !actions.canOperate}>
                {bot === null ? <T>Create bot</T> : <T>Save</T>}
              </Button>
            </DialogFooter>
          </form>
        </DialogPopup>
      </Dialog>
      <BotIconPickerDialog
        open={iconPickerOpen}
        onOpenChange={setIconPickerOpen}
        botName={name.trim() || bot?.name || "Bot"}
        fallbackBotId={bot?.id ?? (name.trim() || "bot")}
        currentIcon={
          iconDraft?.kind === "override"
            ? iconDraft.icon
            : iconReset
              ? null
              : (botProject?.projectIcon ?? null)
        }
        hasCustomImage={
          iconDraft?.kind === "upload" ||
          (!iconReset && iconDraft === null && botProject?.faviconPath != null)
        }
        onApplyOverride={(icon) => {
          setIconDraft({ kind: "override", icon });
          setIconReset(false);
        }}
        onUploadImage={(uploaded) => {
          setIconDraft({ kind: "upload", ...uploaded });
          setIconReset(false);
        }}
        onReset={() => {
          setIconDraft(null);
          setIconReset(true);
        }}
      />
    </>
  );
}

function BotIconDialog(props: { readonly environmentId: EnvironmentId; readonly bot: Bot }) {
  const { environmentId, bot } = props;
  const actions = useBotActions(environmentId);
  const project = useProjects().find(
    (candidate) => candidate.environmentId === environmentId && candidate.id === bot.projectId,
  );
  const [saving, setSaving] = useState(false);

  return (
    <BotIconPickerDialog
      open
      onOpenChange={(next) => {
        if (!next) close();
      }}
      botName={bot.name}
      fallbackBotId={bot.id}
      currentIcon={project?.projectIcon ?? null}
      hasCustomImage={project?.faviconPath != null}
      saving={saving}
      onApplyOverride={async (icon) => {
        setSaving(true);
        await actions.setIcon(bot, icon, project?.workspaceRoot);
        setSaving(false);
      }}
      onUploadImage={async (uploaded) => {
        setSaving(true);
        await actions.uploadIcon(
          bot,
          { filename: uploaded.filename, contentBase64: uploaded.contentBase64 },
          project?.workspaceRoot,
        );
        setSaving(false);
      }}
      onReset={async () => {
        setSaving(true);
        await actions.setIcon(bot, null, project?.workspaceRoot);
        setSaving(false);
      }}
    />
  );
}

function BotDeleteDialog(props: { readonly environmentId: EnvironmentId; readonly bot: Bot }) {
  const actions = useBotActions(props.environmentId);
  const [busy, setBusy] = useState(false);
  return (
    <AlertDialog
      open
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <T>
              Delete <Var>{props.bot.name}</Var>?
            </T>
          </AlertDialogTitle>
          <AlertDialogDescription>
            <T>
              Its conversations and its home folder stay, as an ordinary project. Only the bot
              itself is removed.
            </T>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" />}>
            <T>Cancel</T>
          </AlertDialogClose>
          <Button
            variant="destructive"
            disabled={busy || !actions.canOperate}
            onClick={() => {
              setBusy(true);
              void actions.remove(props.bot).then((removed) => {
                setBusy(false);
                if (removed) close();
              });
            }}
          >
            <T>Delete bot</T>
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

function BotFileDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly path: BotFilePath;
}) {
  const { bot, path } = props;
  const file = useRequest((state) => state.file);
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogPopup className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {path === BOT_SOUL_PATH ? (
              <T>
                Who <Var>{bot.name}</Var> is
              </T>
            ) : path === BOT_USER_PATH ? (
              <T>
                What <Var>{bot.name}</Var> knows about you
              </T>
            ) : (
              <T>
                What <Var>{bot.name}</Var> remembers
              </T>
            )}
          </DialogTitle>
          <DialogDescription>
            {path === BOT_SOUL_PATH ? (
              <T>
                The bot reads this at the start of every conversation. Write who it is and how it
                should work.
              </T>
            ) : path === BOT_USER_PATH ? (
              <T>
                Your preferences, communication style, and recurring habits. The bot updates this as
                it works with you.
              </T>
            ) : (
              <T>
                The bot reads this at the start of every conversation and adds to it as it learns.
                One line per fact, newest first.
              </T>
            )}
          </DialogDescription>
        </DialogHeader>
        {file.status === "ready" ? (
          <BotFileEditor {...props} file={file} />
        ) : (
          <>
            <DialogPanel>
              {file.status === "loading" ? (
                <p className="text-muted-foreground text-sm">
                  <T>Loading…</T>
                </p>
              ) : (
                <p className="text-destructive text-sm">{file.message}</p>
              )}
            </DialogPanel>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={close}>
                <T>Close</T>
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogPopup>
    </Dialog>
  );
}

const CURRENT_VERSION = "current";

/** `MEMORY-2026-12-03T11-05-26-812Z.md` / `USER-...` / `SKILL-...` as a local timestamp. */
function versionLabel(name: string): string {
  const stamp = /^(?:MEMORY|USER|SKILL)-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})/.exec(name);
  if (stamp === null) return name;
  const date = new Date(`${stamp[1]}T${stamp[2]}:${stamp[3]}:${stamp[4]}Z`);
  return Number.isNaN(date.getTime()) ? name : date.toLocaleString();
}

function BotFileEditor(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly path: BotFilePath;
  readonly file: Extract<FileState, { status: "ready" }>;
}) {
  const { environmentId, bot, path, file } = props;
  const gt = useGT();
  const actions = useBotActions(environmentId);
  const [contents, setContents] = useState(file.contents);
  const [saving, setSaving] = useState(false);
  const [version, setVersion] = useState<string>(CURRENT_VERSION);

  // Picking a copy only fills the editor; the memory changes when the owner saves.
  const showVersion = async (next: string) => {
    setVersion(next);
    if (next === CURRENT_VERSION) {
      setContents(file.contents);
      return;
    }
    const read = await runAtomCommand(
      appAtomRegistry,
      serverEnvironment.readBotFile,
      { environmentId, input: { id: bot.id, path, version: next as BotMemoryVersion } },
      { label: "Read bot file version", reportFailure: false },
    );
    if (read._tag === "Failure") {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not open that version`,
          description:
            thrownErrorMessage(squashAtomCommandFailure(read), m) ?? gt`An error occurred.`,
        }),
      );
      return;
    }
    setContents(read.value.contents);
  };

  const save = async () => {
    if (saving) return;
    setSaving(true);
    const written = await runAtomCommand(
      appAtomRegistry,
      serverEnvironment.writeBotFile,
      { environmentId, input: { id: bot.id, path, contents } },
      { label: "Write bot file", reportFailure: false },
    );
    setSaving(false);
    if (written._tag === "Failure") {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not save ${{ file: path }}`,
          description:
            thrownErrorMessage(squashAtomCommandFailure(written), m) ?? gt`An error occurred.`,
        }),
      );
      return;
    }
    close();
  };

  return (
    <>
      <DialogPanel>
        <div className="flex flex-col gap-2">
          {file.versions.length === 0 ? null : (
            <div className="flex flex-col gap-1.5">
              <Label>
                <T>Earlier versions</T>
              </Label>
              <Select
                value={version}
                onValueChange={(value) => {
                  if (value) void showVersion(value);
                }}
                items={[
                  { value: CURRENT_VERSION, label: gt`Now` },
                  ...file.versions.map((name) => ({ value: name, label: versionLabel(name) })),
                ]}
              >
                <SelectTrigger size="sm" aria-label={gt`Earlier versions`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value={CURRENT_VERSION}>
                    <T>Now</T>
                  </SelectItem>
                  {file.versions.map((name) => (
                    <SelectItem key={name} value={name}>
                      {versionLabel(name)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
              <p className="text-muted-foreground text-xs">
                <T>
                  A copy is kept before each turn that follows a change. Pick one to bring its text
                  back, then save.
                </T>
              </p>
            </div>
          )}
          <Textarea
            value={contents}
            rows={16}
            aria-label={path}
            onChange={(event) => setContents(event.target.value)}
          />
          <p className="text-muted-foreground text-xs">
            {file.exists ? null : (
              <>
                <T>This file does not exist yet. Saving creates it.</T>{" "}
              </>
            )}
            <T>
              Kept on the server at{" "}
              <code>
                <Var>{file.location}</Var>
              </code>
              .
            </T>
          </p>
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={close}>
          <T>Cancel</T>
        </Button>
        <Button disabled={saving || !actions.canOperate} onClick={() => void save()}>
          <T>Save</T>
        </Button>
      </DialogFooter>
    </>
  );
}

function BotSkillDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly initialName: BotSkillName | null;
  readonly initialScope: BotSkillScope;
  readonly onChanged?: (() => void) | undefined;
}) {
  const skill = useRequest((state) => state.skill);
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogPopup className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {props.initialName === null ? (
              <T>New bot skill</T>
            ) : (
              <T>
                Skill: <Var>{props.initialName}</Var>
              </T>
            )}
          </DialogTitle>
          <DialogDescription>
            <T>
              Procedural playbooks stored as SKILL.md and automatically loaded across providers.
              Bots can refine skills as they learn.
            </T>
          </DialogDescription>
        </DialogHeader>
        {skill.status === "ready" ? (
          <BotSkillEditor {...props} skill={skill} />
        ) : (
          <>
            <DialogPanel>
              {skill.status === "loading" ? (
                <p className="text-muted-foreground text-sm">
                  <T>Loading…</T>
                </p>
              ) : (
                <p className="text-destructive text-sm">{skill.message}</p>
              )}
            </DialogPanel>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={close}>
                <T>Close</T>
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogPopup>
    </Dialog>
  );
}

function BotSkillEditor(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly initialName: BotSkillName | null;
  readonly initialScope: BotSkillScope;
  readonly onChanged?: (() => void) | undefined;
  readonly skill: Extract<SkillFileState, { status: "ready" }>;
}) {
  const { environmentId, bot, initialName, skill } = props;
  const gt = useGT();
  const actions = useBotActions(environmentId);
  const [nameInput, setNameInput] = useState<string>(skill.name ?? "");
  const [scope, setScope] = useState<BotSkillScope>(skill.scope);
  const [contents, setContents] = useState<string>(skill.contents);
  const [version, setVersion] = useState<string>(CURRENT_VERSION);
  const [busy, setBusy] = useState(false);

  const normalizedName = nameInput.trim().toLowerCase();
  const validName = isSkillName(normalizedName);
  const isNew = initialName === null;

  const showVersion = async (next: string) => {
    setVersion(next);
    if (next === CURRENT_VERSION || initialName === null) {
      setContents(skill.contents);
      return;
    }
    const read = await runAtomCommand(
      appAtomRegistry,
      serverEnvironment.readBotSkill,
      {
        environmentId,
        input: {
          botId: bot.id,
          name: initialName,
          scope,
          version: next as BotSkillVersion,
        },
      },
      { label: "Read bot skill version", reportFailure: false },
    );
    if (read._tag === "Failure") {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not open that version`,
          description:
            thrownErrorMessage(squashAtomCommandFailure(read), m) ?? gt`An error occurred.`,
        }),
      );
      return;
    }
    setContents(read.value.contents);
  };

  const save = async () => {
    if (busy || !validName) return;
    setBusy(true);
    const saved = await runAtomCommand(
      appAtomRegistry,
      serverEnvironment.saveBotSkill,
      {
        environmentId,
        input: {
          botId: bot.id,
          name: normalizedName as BotSkillName,
          scope,
          contents,
        },
      },
      { label: "Save bot skill", reportFailure: false },
    );
    setBusy(false);
    if (saved._tag === "Failure") {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not save skill`,
          description:
            thrownErrorMessage(squashAtomCommandFailure(saved), m) ?? gt`An error occurred.`,
        }),
      );
      return;
    }
    props.onChanged?.();
    close();
  };

  const promote = async () => {
    if (busy || initialName === null || scope !== "bot") return;
    setBusy(true);
    const promoted = await runAtomCommand(
      appAtomRegistry,
      serverEnvironment.promoteBotSkill,
      { environmentId, input: { botId: bot.id, name: initialName } },
      { label: "Share bot skill", reportFailure: false },
    );
    setBusy(false);
    if (promoted._tag === "Failure") {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not share skill`,
          description:
            thrownErrorMessage(squashAtomCommandFailure(promoted), m) ?? gt`An error occurred.`,
        }),
      );
      return;
    }
    props.onChanged?.();
    close();
  };

  const remove = async () => {
    if (busy || initialName === null) return;
    setBusy(true);
    const deleted = await runAtomCommand(
      appAtomRegistry,
      serverEnvironment.deleteBotSkill,
      { environmentId, input: { botId: bot.id, name: initialName, scope } },
      { label: "Delete bot skill", reportFailure: false },
    );
    setBusy(false);
    if (deleted._tag === "Failure") {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not delete skill`,
          description:
            thrownErrorMessage(squashAtomCommandFailure(deleted), m) ?? gt`An error occurred.`,
        }),
      );
      return;
    }
    props.onChanged?.();
    close();
  };

  return (
    <>
      <DialogPanel>
        <div className="flex flex-col gap-3">
          {isNew ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="bot-skill-name">
                  <T>Skill name</T>
                </Label>
                <Input
                  id="bot-skill-name"
                  value={nameInput}
                  placeholder={gt`e.g. release-checklist`}
                  onChange={(event) => setNameInput(event.currentTarget.value)}
                />
                <p className="text-muted-foreground text-xs">
                  <T>Lowercase letters, numbers, hyphens, or underscores.</T>
                </p>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label>
                  <T>Scope</T>
                </Label>
                <Select
                  value={scope}
                  onValueChange={(value) => {
                    if (value === "bot" || value === "shared") setScope(value);
                  }}
                  items={[
                    { value: "bot", label: gt`This bot only` },
                    { value: "shared", label: gt`Shared across all bots` },
                  ]}
                >
                  <SelectTrigger size="sm" aria-label={gt`Scope`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value="bot">
                      <T>This bot only</T>
                    </SelectItem>
                    <SelectItem value="shared">
                      <T>Shared across all bots</T>
                    </SelectItem>
                  </SelectPopup>
                </Select>
              </div>
            </div>
          ) : null}
          {skill.versions.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              <Label>
                <T>Earlier versions</T>
              </Label>
              <Select
                value={version}
                onValueChange={(value) => {
                  if (value) void showVersion(value);
                }}
                items={[
                  { value: CURRENT_VERSION, label: gt`Now` },
                  ...skill.versions.map((name) => ({ value: name, label: versionLabel(name) })),
                ]}
              >
                <SelectTrigger size="sm" aria-label={gt`Earlier versions`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value={CURRENT_VERSION}>
                    <T>Now</T>
                  </SelectItem>
                  {skill.versions.map((name) => (
                    <SelectItem key={name} value={name}>
                      {versionLabel(name)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          ) : null}
          <Textarea
            value={contents}
            rows={15}
            aria-label={gt`Skill contents`}
            onChange={(event) => setContents(event.target.value)}
          />
          {skill.location ? (
            <p className="text-muted-foreground text-xs">
              <T>
                Kept on the server at{" "}
                <code>
                  <Var>{skill.location}</Var>
                </code>
                .
              </T>
            </p>
          ) : null}
        </div>
      </DialogPanel>
      <DialogFooter>
        {!isNew ? (
          <Button
            type="button"
            variant="destructive"
            disabled={busy || !actions.canOperate}
            onClick={() => void remove()}
          >
            <T>Delete</T>
          </Button>
        ) : null}
        {!isNew && scope === "bot" ? (
          <Button
            type="button"
            variant="outline"
            disabled={busy || !actions.canOperate}
            onClick={() => void promote()}
          >
            <T>Share with all bots</T>
          </Button>
        ) : null}
        <Button type="button" variant="outline" onClick={close}>
          <T>Cancel</T>
        </Button>
        <Button disabled={busy || !validName || !actions.canOperate} onClick={() => void save()}>
          <T>Save</T>
        </Button>
      </DialogFooter>
    </>
  );
}
