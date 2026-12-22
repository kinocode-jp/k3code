import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  AuthPreviewOperateScope,
  BOT_MEMORY_PATH,
  BOT_SOUL_PATH,
  BOT_USER_PATH,
  type Bot,
  BotCollaborationPolicy,
  type BotId,
  type BotSkillSummary,
  type EnvironmentId,
  resolveEnvironmentMachineKind,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  ChevronRightIcon,
  FileTextIcon,
  ListIcon,
  type LucideIcon,
  PlusIcon,
  UserIcon,
  WrenchIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { useBrowserDefaults } from "../../browser/browserDefaults";
import { applyPreviewServerSnapshot } from "../../previewStateStore";
import { rightPanelHostRef, useRightPanelStore } from "../../rightPanelStore";
import { useEnvironmentBots } from "../../state/bots";
import { useBotCompletionsQuiet, useBotNotificationStore } from "../../state/botNotifications";
import { useEnvironmentSupportsServerBrowser, useProjects } from "../../state/entities";
import type { EnvironmentPresentation } from "../../state/environments";
import { previewEnvironment } from "../../state/preview";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { textDirection } from "../../textDirection";
import { BotAvatar } from "../bots/BotAvatar";
import {
  COLLABORATION_POLICY_LABELS,
  openBotFileDialog,
  openBotIconDialog,
  openBotSkillDialog,
  openDeleteBotDialog,
  openEditBotDialog,
  openNewBotFromBotDialog,
} from "../bots/BotDialogs";
import { BotAutomations, BotHistory } from "../bots/BotScreen";
import { type BotSettingsPage, useBotActions } from "../bots/useBotActions";
import { useBotContextMenu } from "../bots/useBotContextMenu";
import { openGuestShareDialog } from "../chat/guestShareDialogState";
import { runtimeModeConfig, runtimeModeOptions } from "../chat/runtimeModeConfig";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";

/** 設定画面の中の、ボット 1 つだけのページ。 */
export function BotDetailSettings({
  environment,
  botId,
  page,
}: {
  readonly environment: EnvironmentPresentation;
  readonly botId: BotId;
  readonly page: BotSettingsPage;
}) {
  const { environmentId, label } = environment;
  const gt = useGT();
  const navigate = useNavigate();
  const actions = useBotActions(environmentId);
  const openMenu = useBotContextMenu(environmentId);
  const connected = environment.connection.phase === "connected";
  const { bots, loaded, error } = useEnvironmentBots(connected ? environmentId : null);
  const bot = bots.find((candidate) => candidate.id === botId);
  const pages: ReadonlyArray<readonly [BotSettingsPage, string]> = [
    ["settings", gt`Settings`],
    ["history", gt`Run history`],
    ["automations", gt`Automations`],
    ["memory", gt`Memory`],
  ];
  const openPage = (next: BotSettingsPage) =>
    void navigate({
      to: "/settings/bots",
      search: { botHost: environmentId, botId, page: next },
      replace: true,
    });

  return (
    <SettingsPageContainer scopeSentence={false}>
      <div className="space-y-4">
        <Button size="xs" variant="ghost" onClick={() => void navigate({ to: "/settings/bots" })}>
          <ArrowLeftIcon className="size-3.5" />
          <T>All bots</T>
        </Button>
        {bot === undefined ? null : (
          <div
            className="flex flex-wrap items-center gap-3 px-3 sm:px-4"
            onContextMenu={(event) => openMenu(bot, event)}
          >
            <button
              type="button"
              aria-label={gt`Change icon for ${{ name: bot.name }}`}
              disabled={!actions.canOperate}
              onClick={() => openBotIconDialog(environmentId, bot.id)}
              className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border transition-colors hover:bg-muted disabled:pointer-events-none"
            >
              <BotAvatar environmentId={environmentId} bot={bot} className="size-6" />
            </button>
            <div className="min-w-[min(100%,10rem)] flex-1">
              <h1 className="truncate text-lg font-semibold" dir={textDirection(bot.name)}>
                {bot.name}
              </h1>
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <EnvironmentMachineIcon
                  kind={resolveEnvironmentMachineKind(environment.serverConfig)}
                  className="size-3 shrink-0"
                />
                <span className="truncate" dir={textDirection(label)}>
                  {label}
                </span>
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => actions.openThread(bot.homeThreadId)}
            >
              <T>Open its home thread</T>
            </Button>
          </div>
        )}
        {bot === undefined ? null : (
          <ToggleGroup
            aria-label={gt`Bot settings`}
            value={[page]}
            onValueChange={(next) => {
              const selected = pages.find(([id]) => id === next[0]);
              if (selected) openPage(selected[0]);
            }}
          >
            {pages.map(([id, title]) => (
              <Toggle key={id} value={id}>
                {title}
              </Toggle>
            ))}
          </ToggleGroup>
        )}
      </div>
      {bot === undefined ? (
        <p className="px-3 text-sm text-muted-foreground sm:px-4" role="status">
          {!connected
            ? gt`Reconnect ${{ label }} to see its bots.`
            : (error ?? (loaded ? gt`This bot is no longer available.` : gt`Loading bots…`))}
        </p>
      ) : page === "history" ? (
        <SettingsSection title={gt`Run history`}>
          <div className="p-2">
            <BotHistory environmentId={environmentId} bot={bot} />
          </div>
        </SettingsSection>
      ) : page === "automations" ? (
        <SettingsSection
          title={gt`Automations`}
          headerAction={
            <Button
              size="xs"
              variant="outline"
              onClick={() =>
                void navigate({
                  to: "/settings/scheduled-tasks",
                  search: { environmentId, botId: bot.id },
                })
              }
            >
              <PlusIcon className="size-3.5" />
              <T>New task</T>
            </Button>
          }
        >
          <div className="p-2">
            <BotAutomations environmentId={environmentId} bot={bot} />
          </div>
        </SettingsSection>
      ) : page === "memory" ? (
        <BotMemorySections environmentId={environmentId} bot={bot} />
      ) : (
        <BotSettingsSections environmentId={environmentId} bot={bot} />
      )}
    </SettingsPageContainer>
  );
}

interface BotProps {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
}

function BotSettingsSections({ environmentId, bot }: BotProps) {
  const gt = useGT();
  const resolve = useMessages();
  const navigate = useNavigate();
  const actions = useBotActions(environmentId);
  const project = useProjects().find(
    (candidate) => candidate.environmentId === environmentId && candidate.id === bot.projectId,
  );
  const quiet = useBotCompletionsQuiet(environmentId, bot.projectId);
  const setQuiet = useBotNotificationStore((state) => state.setQuiet);
  const [saving, setSaving] = useState(false);
  const locked = saving || !actions.canOperate;
  const save = async (patch: Parameters<typeof actions.update>[1]) => {
    setSaving(true);
    await actions.update(bot, patch);
    setSaving(false);
  };
  const edit = () => openEditBotDialog(environmentId, bot.id);
  // ボットの家の中で見つかったものを除き、人が渡したフォルダーだけを数える。
  const hasFolders = (project?.trackedFolders ?? []).some((folder) => folder.discovered !== true);

  return (
    <>
      <SettingsSection title={gt`Bot`}>
        <SettingsRow
          title={gt`Name and purpose`}
          description={bot.purpose ?? gt`No purpose written yet.`}
          control={
            <Button size="sm" variant="outline" disabled={!actions.canOperate} onClick={edit}>
              <T>Edit bot</T>
            </Button>
          }
        />
        <SettingsRow
          title={gt`Model`}
          description={bot.modelSelection.model}
          control={
            <Button size="sm" variant="outline" disabled={!actions.canOperate} onClick={edit}>
              <T>Change</T>
            </Button>
          }
        />
        <SettingsRow
          title={gt`Permissions`}
          description={resolve(runtimeModeConfig[bot.runtimeMode].description)}
          control={
            <Select
              value={bot.runtimeMode}
              disabled={locked}
              onValueChange={(value) => {
                if (value) void save({ runtimeMode: value });
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Permissions`}>
                <SelectValue>{resolve(runtimeModeConfig[bot.runtimeMode].label)}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {runtimeModeOptions.map((mode) => (
                  <SelectItem hideIndicator key={mode} value={mode}>
                    {resolve(runtimeModeConfig[mode].label)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
        <SettingsRow
          title={gt`Bot-to-bot collaboration`}
          description={
            <T>Controls which other bots on this host can ask this bot for help via t3_bot_ask.</T>
          }
          control={
            <Select
              value={bot.collaborationPolicy}
              disabled={locked}
              onValueChange={(value) => {
                // 許可するボットを選ぶ欄は編集画面にある。
                if (value === "allowlist") edit();
                else if (value) void save({ collaborationPolicy: value });
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Bot-to-bot collaboration`}>
                <SelectValue>
                  {resolve(COLLABORATION_POLICY_LABELS[bot.collaborationPolicy])}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {BotCollaborationPolicy.literals.map((policy) => (
                  <SelectItem hideIndicator key={policy} value={policy}>
                    {resolve(COLLABORATION_POLICY_LABELS[policy])}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
        <SettingsRow
          title={gt`Shared bot skills`}
          description={
            <T>Automatically load reusable skills from this host&apos;s shared bot skill pool.</T>
          }
          control={
            <Switch
              checked={bot.sharedSkillsEnabled}
              disabled={locked}
              aria-label={gt`Shared bot skills`}
              onCheckedChange={(sharedSkillsEnabled) => void save({ sharedSkillsEnabled })}
            />
          }
        />
        <BotBrowserProfileRow environmentId={environmentId} bot={bot} />
      </SettingsSection>
      <SettingsSection title={gt`Access and notifications`}>
        <SettingsRow
          title={gt`Tell me when it finishes`}
          description={gt`It still tells you when it needs an approval or an answer.`}
          control={
            <Switch
              checked={!quiet}
              aria-label={gt`Tell me when it finishes`}
              onCheckedChange={(notify) => setQuiet(environmentId, bot.projectId, !notify)}
            />
          }
        />
        <LinkRow
          title={hasFolders ? gt`Change its folders` : gt`Give it a folder to work in`}
          onClick={() =>
            void navigate({
              to: "/settings/projects",
              search: { project: undefined, machine: undefined, checkout: undefined },
            })
          }
        />
        <LinkRow
          title={gt`Let someone else ask it`}
          onClick={() => openGuestShareDialog(scopeThreadRef(environmentId, bot.homeThreadId))}
        />
        <LinkRow
          title={gt`Create bot from this one`}
          disabled={!actions.canOperate}
          onClick={() => openNewBotFromBotDialog(environmentId, bot.id)}
        />
      </SettingsSection>
      <div className="px-3 sm:px-4">
        <Button
          size="sm"
          variant="destructive-outline"
          disabled={!actions.canOperate}
          onClick={() => openDeleteBotDialog(environmentId, bot.id)}
        >
          <T>Delete bot</T>
        </Button>
      </div>
    </>
  );
}

function BotMemorySections({ environmentId, bot }: BotProps) {
  const gt = useGT();
  const actions = useBotActions(environmentId);
  const listSkills = useAtomCommand(serverEnvironment.listBotSkills, {
    label: "bot list skills",
    reportFailure: false,
  });
  const [skills, setSkills] = useState<ReadonlyArray<BotSkillSummary> | null>(null);

  const refresh = () => {
    void listSkills({ environmentId, input: { botId: bot.id } }).then((result) => {
      if (result._tag === "Success") setSkills(result.value.skills);
    });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 記憶のページを開いたとき、サーバーからスキルを読む
  useEffect(() => {
    let cancelled = false;
    void listSkills({ environmentId, input: { botId: bot.id } }).then((result) => {
      if (cancelled) return;
      setSkills(result._tag === "Success" ? result.value.skills : []);
    });
    return () => {
      cancelled = true;
    };
  }, [bot.id, environmentId, listSkills]);

  return (
    <>
      <SettingsSection title={gt`What it remembers`}>
        <LinkRow
          icon={FileTextIcon}
          title={gt`Who it is`}
          detail={BOT_SOUL_PATH}
          onClick={() => openBotFileDialog(environmentId, bot.id, BOT_SOUL_PATH)}
        />
        <LinkRow
          icon={UserIcon}
          title={gt`About you`}
          detail={BOT_USER_PATH}
          onClick={() => openBotFileDialog(environmentId, bot.id, BOT_USER_PATH)}
        />
        <LinkRow
          icon={ListIcon}
          title={gt`Facts it keeps`}
          detail={BOT_MEMORY_PATH}
          onClick={() => openBotFileDialog(environmentId, bot.id, BOT_MEMORY_PATH)}
        />
      </SettingsSection>
      <SettingsSection
        title={gt`Skills`}
        headerAction={
          <Button
            size="xs"
            variant="outline"
            disabled={!actions.canOperate}
            onClick={() => openBotSkillDialog(environmentId, bot.id, { onChanged: refresh })}
          >
            <PlusIcon className="size-3.5" />
            <T>New skill</T>
          </Button>
        }
      >
        {skills === null || skills.length === 0 ? (
          <p className="px-3 py-3 text-sm text-muted-foreground sm:px-4">
            {skills === null
              ? gt`Loading…`
              : gt`No skills yet. Bots create and refine skills as they learn.`}
          </p>
        ) : (
          skills.map((skill) => (
            <LinkRow
              key={`${skill.scope}:${skill.name}`}
              icon={WrenchIcon}
              title={skill.name}
              description={skill.description}
              {...(skill.scope === "shared" ? { detail: gt`Shared` } : {})}
              onClick={() =>
                openBotSkillDialog(environmentId, bot.id, {
                  name: skill.name,
                  scope: skill.scope,
                  onChanged: refresh,
                })
              }
            />
          ))
        )}
      </SettingsSection>
    </>
  );
}

function LinkRow({
  icon: Icon,
  title,
  description,
  detail,
  disabled = false,
  onClick,
}: {
  readonly icon?: LucideIcon;
  readonly title: string;
  readonly description?: string | undefined;
  readonly detail?: string;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-start transition-colors hover:bg-muted/40 disabled:pointer-events-none disabled:opacity-64 sm:px-4"
    >
      {Icon ? <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden /> : null}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-foreground">{title}</span>
        {description ? (
          <span className="block truncate text-xs text-muted-foreground">{description}</span>
        ) : null}
      </span>
      {detail ? <span className="shrink-0 text-xs text-muted-foreground">{detail}</span> : null}
      <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  );
}

/**
 * ボット専用のプロファイルを、サーバー側の画面なし Chromium で直接開く。ここで保存したログインや
 * Cookie は、デスクトップアプリを閉じている間の自動実行でも使われる。
 */
function BotBrowserProfileRow({ environmentId, bot }: BotProps) {
  const gt = useGT();
  const threadId = bot.homeThreadId;
  const profileId = bot.browserProfileId;
  const actions = useBotActions(environmentId);
  const browserDefaults = useBrowserDefaults();
  const supportsServerBrowser = useEnvironmentSupportsServerBrowser(environmentId);
  const canOperatePreview = useEnvironmentScope(environmentId, AuthPreviewOperateScope);
  const openPreview = useAtomCommand(previewEnvironment.open, {
    label: "bot open background browser",
  });
  const [opening, setOpening] = useState(false);

  if (profileId === undefined || !supportsServerBrowser) return null;

  const openServerBrowser = async () => {
    setOpening(true);
    const result = await openPreview({
      environmentId,
      input: {
        threadId,
        profileId,
        runtime: "server",
        headless: true,
        viewport: browserDefaults.viewport,
        zoomFactor: browserDefaults.zoomFactor,
        colorScheme: browserDefaults.appearance,
        reveal: true,
      },
    });
    setOpening(false);
    if (result._tag !== "Success") return;
    const hostRef = rightPanelHostRef(scopeThreadRef(environmentId, threadId));
    applyPreviewServerSnapshot(hostRef, result.value);
    useRightPanelStore.getState().openBrowser(hostRef, result.value.tabId);
    // ブラウザーは会話の右パネルに出るので、設定画面を閉じてホームの会話へ移る。
    actions.openThread(threadId);
  };

  return (
    <LinkRow
      title={gt`Open background browser`}
      detail={
        browserDefaults.profiles.find((candidate) => candidate.id === profileId)?.name ?? profileId
      }
      disabled={opening || !canOperatePreview}
      onClick={() => void openServerBrowser()}
    />
  );
}
