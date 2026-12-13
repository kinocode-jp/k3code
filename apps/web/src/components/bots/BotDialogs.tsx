import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  BOT_SOUL_PATH,
  type Bot,
  type BotFilePath,
  type BotId,
  type BotMemoryVersion,
  type BrowserProfileId,
  type EnvironmentId,
  type ModelSelection,
  type RuntimeMode,
} from "@t3tools/contracts";
import { pickModelSelection } from "@t3tools/shared/model";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { msg, T, useGT, useLocale, useMessages, Var } from "gt-react";
import { useState } from "react";
import { create } from "zustand";

import { useBrowserDefaults } from "../../browser/browserDefaults";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { m } from "../../i18n/messages";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useEnvironmentBots } from "../../state/bots";
import { useProjects } from "../../state/entities";
import { useEnvironmentProviders } from "../../state/environments";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { runtimeModeConfig, runtimeModeOptions } from "../chat/runtimeModeConfig";
import { resolveDefaultModelSettingsPresentation } from "../settings/ProjectDefaultsSettings.logic";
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
import { Textarea } from "../ui/textarea";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  BOT_TEMPLATES,
  templateSoul,
  useCustomBotTemplates,
  type BotTemplate,
} from "./botTemplates";
import { useBotActions } from "./useBotActions";

type BotDialogRequest =
  | { readonly kind: "create" }
  | { readonly kind: "edit"; readonly environmentId: EnvironmentId; readonly botId: BotId }
  | { readonly kind: "delete"; readonly environmentId: EnvironmentId; readonly botId: BotId }
  | {
      readonly kind: "file";
      readonly environmentId: EnvironmentId;
      readonly botId: BotId;
      readonly path: BotFilePath;
    };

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
}>(() => ({
  request: null,
  session: 0,
  file: { status: "loading" },
}));

function open(request: BotDialogRequest) {
  useRequest.setState((state) => ({ request, session: state.session + 1 }));
}
function close() {
  useRequest.setState({ request: null });
}

export const openNewBotDialog = () => open({ kind: "create" });
export const openEditBotDialog = (environmentId: EnvironmentId, botId: BotId) =>
  open({ kind: "edit", environmentId, botId });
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

/** One host for every bot dialog, so the sidebar, a bot's home and Settings open the same ones. */
export function BotDialogHost() {
  const request = useRequest((state) => state.request);
  const session = useRequest((state) => state.session);
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  // A new bot goes to the primary environment. The others open for the environment whose bot
  // was asked about, which a thread on a remote environment can be.
  const environmentId =
    request === null || request.kind === "create" ? primaryEnvironmentId : request.environmentId;
  const { bots } = useEnvironmentBots(environmentId);
  if (request === null || environmentId === null) return null;
  if (request.kind === "create") {
    return <BotFormDialog key={session} environmentId={environmentId} bot={null} />;
  }
  const bot = bots.find((candidate) => candidate.id === request.botId) ?? null;
  if (bot === null) return null;
  if (request.kind === "edit") {
    return <BotFormDialog key={session} environmentId={environmentId} bot={bot} />;
  }
  if (request.kind === "delete") {
    return <BotDeleteDialog key={session} environmentId={environmentId} bot={bot} />;
  }
  return (
    <BotFileDialog key={session} environmentId={environmentId} bot={bot} path={request.path} />
  );
}

const NO_FOLDER = "none";
const NO_TEMPLATE = "blank";
const NO_BROWSER_PROFILE = "";

function BotFormDialog(props: { readonly environmentId: EnvironmentId; readonly bot: Bot | null }) {
  const { environmentId, bot } = props;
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
  // A bot's own project is its home, not somewhere another bot works.
  const workProjects = useProjects().filter(
    (project) =>
      project.environmentId === environmentId &&
      project.isScratch !== true &&
      !bots.some((candidate) => candidate.projectId === project.id),
  );

  const [name, setName] = useState(bot?.name ?? "");
  const [purpose, setPurpose] = useState(bot?.purpose ?? "");
  const [templateId, setTemplateId] = useState<string>(NO_TEMPLATE);
  const [workProjectId, setWorkProjectId] = useState<string>(NO_FOLDER);
  const [browserProfileId, setBrowserProfileId] = useState<string>(
    bot?.browserProfileId ?? NO_BROWSER_PROFILE,
  );
  const [pickedModel, setPickedModel] = useState<ModelSelection | null>(
    bot?.modelSelection ?? null,
  );
  const [pickedRuntimeMode, setPickedRuntimeMode] = useState<RuntimeMode | null>(
    bot?.runtimeMode ?? null,
  );
  const [busy, setBusy] = useState(false);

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
  const model = pickedModel ?? defaultModel;
  const runtimeMode = pickedRuntimeMode ?? resolved.defaultRuntimeMode;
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

  const template = allTemplates.find((candidate) => candidate.id === templateId) ?? null;
  const trimmedName = name.trim();
  const trimmedPurpose = purpose.trim();
  const ready = trimmedName.length > 0 && model !== null;

  const submit = async () => {
    if (!ready || busy || model === null) return;
    setBusy(true);
    const resolvedBrowserProfileId =
      browserProfileId === NO_BROWSER_PROFILE ? null : (browserProfileId as BrowserProfileId);
    const done =
      bot !== null
        ? await actions.update(bot, {
            name: trimmedName,
            purpose: trimmedPurpose.length === 0 ? null : trimmedPurpose,
            modelSelection: model,
            runtimeMode,
            browserProfileId: resolvedBrowserProfileId,
          })
        : (await actions.create({
            name: trimmedName,
            purpose: trimmedPurpose.length === 0 ? null : trimmedPurpose,
            modelSelection: model,
            runtimeMode,
            ...(resolvedBrowserProfileId === null
              ? {}
              : { browserProfileId: resolvedBrowserProfileId }),
            ...(template === null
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
          })) !== null;
    setBusy(false);
    if (done) close();
  };

  return (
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
            <DialogDescription>
              <T>
                A bot has a home folder of its own, where it keeps who it is and what it remembers.
                Every conversation with it starts there.
              </T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              {bot === null ? (
                <div className="flex flex-col gap-1.5">
                  <Label>
                    <T>Start from</T>
                  </Label>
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
                      { value: NO_TEMPLATE, label: gt`Create new` },
                      ...allTemplates.map((t) => ({ value: t.id, label: templateLabel(t) })),
                    ]}
                  >
                    <SelectTrigger size="sm" aria-label={gt`Start from`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value={NO_TEMPLATE}>
                        <T>Create new</T>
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
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="bot-name">
                  <T>Name</T>
                </Label>
                <Input
                  id="bot-name"
                  value={name}
                  autoFocus
                  maxLength={80}
                  placeholder={gt`Release helper`}
                  onChange={(event) => setName(event.target.value)}
                />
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
              {bot === null ? (
                <div className="flex flex-col gap-1.5">
                  <Label>
                    <T>Works in</T>
                  </Label>
                  <Select
                    value={workProjectId}
                    onValueChange={(value) => {
                      if (value) {
                        setWorkProjectId(value);
                        setPickedModel(null);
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
                        The bot can read and change this project's folder. Add or remove folders
                        later under Settings, Projects.
                      </T>
                    </p>
                  )}
                </div>
              ) : null}
              {model !== null ? (
                <div className="flex flex-col gap-1.5">
                  <Label>
                    <T>Model</T>
                  </Label>
                  <div>
                    <ProviderModelPicker
                      environmentId={environmentId}
                      activeInstanceId={model.instanceId}
                      model={model.model}
                      lockedProvider={null}
                      instanceEntries={entries}
                      modelOptionsByInstance={modelOptions}
                      triggerAriaLabel={gt`Model`}
                      popupAlign="start"
                      onInstanceModelChange={(instanceId, nextModel) =>
                        setPickedModel(pickModelSelection(model, instanceId, nextModel))
                      }
                    />
                  </div>
                  <p className="text-muted-foreground text-xs">
                    <T>New conversations with this bot start on this model.</T>
                  </p>
                </div>
              ) : null}
              <div className="flex flex-col gap-1.5">
                <Label>
                  <T>Browser profile</T>
                </Label>
                <Select
                  value={browserProfileId}
                  onValueChange={(value) => {
                    if (value !== null) setBrowserProfileId(value);
                  }}
                  items={[
                    { value: NO_BROWSER_PROFILE, label: gt`Unpinned (switch profiles freely)` },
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
                    Pin one persistent profile per account for background posting (recommended), or
                    leave unpinned to manage multiple accounts from one bot.
                  </T>
                </p>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label>
                  <T>Permissions</T>
                </Label>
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
                      This applies to new conversations. A conversation already open keeps its own
                      setting.
                    </T>
                  )}
                </p>
              </div>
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

/** `MEMORY-2026-12-03T11-05-26-812Z.md` as the moment it names, in the reader's own format. */
function versionLabel(name: string): string {
  const stamp = /^MEMORY-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})/.exec(name);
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
