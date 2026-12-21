import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import {
  botRunInput,
  botRunLabels,
  isBotAutomation,
} from "@t3tools/client-runtime/state/thread-list";
import { orchestrationEnvironment } from "~/state/orchestration";
import { msg, T, useGT, useMessages, useLocale } from "gt-react";
import {
  ChevronDownIcon,
  CalendarPlusIcon,
  EllipsisIcon,
  FileTextIcon,
  FolderCogIcon,
  GlobeIcon,
  HomeIcon,
  ListIcon,
  MessageSquarePlusIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  TelescopeIcon,
  Trash2Icon,
  UserIcon,
  UsersIcon,
  WrenchIcon,
} from "lucide-react";
import { useEffect, useId, useState, type ReactElement, type ReactNode } from "react";
import {
  AuthPreviewOperateScope,
  BOT_LOOK_AROUND_EVERY_MS,
  BOT_MEMORY_PATH,
  BOT_REFLECT_EVERY_MS,
  BOT_SOUL_PATH,
  BOT_USER_PATH,
  type Bot,
  type BotId,
  type BotSkillSummary,
  type EnvironmentId,
  ScheduledTaskId,
  type ThreadId,
  botLookAroundTaskId,
  botReflectTaskId,
} from "@t3tools/contracts";

import { useBrowserDefaults } from "~/browser/browserDefaults";
import { applyPreviewServerSnapshot } from "~/previewStateStore";
import { rightPanelHostRef, useRightPanelStore } from "~/rightPanelStore";
import { botOfThread, useEnvironmentBots } from "~/state/bots";
import { useBotCompletionsQuiet, useBotNotificationStore } from "~/state/botNotifications";
import {
  useEnvironmentSupportsServerBrowser,
  useProjects,
  useQuietThreadShells,
} from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { previewEnvironment } from "~/state/preview";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { cn } from "~/lib/utils";
import { openGuestShareDialog } from "../chat/guestShareDialogState";
import { ThreadAutomationsPanel } from "../chat/ThreadAutomationsPanel";
import { ThreadDetailsSection } from "../chat/ThreadDetailsSection";
import { ThreadDetailsControl } from "../chat/ThreadDetailsControl";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS,
} from "../chat/threadDetailsPanelStyles";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { Switch } from "../ui/switch";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { Button } from "../ui/button";
import { BotAvatar } from "./BotAvatar";
import {
  openBotFileDialog,
  openBotIconDialog,
  openBotSkillDialog,
  openDeleteBotDialog,
  openEditBotDialog,
} from "./BotDialogs";
import { useBotActions } from "./useBotActions";

/** Card rows truncate in a narrow panel, so hovering shows the whole text. */
const FULL_TEXT_TOOLTIP_DELAY_MS = 150;

function FullTextTooltip(props: {
  readonly label: ReactNode;
  readonly render: ReactElement;
  readonly children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger delay={FULL_TEXT_TOOLTIP_DELAY_MS} render={props.render}>
        {props.children}
      </TooltipTrigger>
      <TooltipPopup side="top" align="start" className="max-w-72 whitespace-normal">
        {props.label}
      </TooltipPopup>
    </Tooltip>
  );
}

const LOOK_AROUND_TITLE = msg("Look around");
const LOOK_AROUND_PROMPT = msg(
  "Look around. Check the folders you work in and what you were last asked to do. If something is waiting on your owner or looks stuck, say so in at most three short points, each with the next step you suggest. If nothing needs attention, answer only that nothing needs attention. Do not change anything.",
);

const REFLECT_TITLE = msg("Reflect & improve");
const REFLECT_PROMPT = msg(
  "Run a self-improvement reflection over your recent conversations. Use t3_thread_list and t3_thread_read to review recent wins, mistakes, and owner feedback across your threads. Then: (1) use t3_bot_memory to deduplicate and refine MEMORY.md, move long details to memory/<topic>.md, and update USER.md with owner preferences; (2) use t3_bot_skill to capture recurring multi-step workflows as SKILL.md playbooks or patch pitfalls in existing skills; (3) never overwrite SOUL.md; if you recommend changing SOUL.md, propose the exact diff and reason here for owner approval. End with a brief summary of what you learned.",
);

/** One per bot, so the switch finds its own task whatever the task is renamed to. */
function lookAroundTaskId(bot: Bot): ScheduledTaskId {
  return ScheduledTaskId.make(botLookAroundTaskId(bot.id));
}

function reflectTaskId(bot: Bot): ScheduledTaskId {
  return ScheduledTaskId.make(botReflectTaskId(bot.id));
}

function BotScreen(props: {
  readonly bot: Bot;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly section: "memory" | "settings";
}) {
  const { bot } = props;
  const gt = useGT();
  const actions = useBotActions(props.environmentId);
  const headingIdPrefix = useId();
  const isHome = bot.homeThreadId === props.threadId;
  return (
    <>
      {props.section !== "memory" ? (
        <ThreadDetailsSection headingId={`${headingIdPrefix}-bot`} title={gt`Bot`}>
          <div
            className={cn(
              "flex items-start gap-2.5 py-1.5",
              THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS,
            )}
          >
            <button
              type="button"
              aria-label={gt`Change bot icon`}
              disabled={!actions.canOperate}
              onClick={() => openBotIconDialog(props.environmentId, bot.id)}
              className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-60"
            >
              <BotAvatar
                environmentId={props.environmentId}
                bot={bot}
                className={THREAD_DETAILS_PANEL_ICON_CLASS}
              />
            </button>
            <div className="min-w-0 flex-1">
              <FullTextTooltip
                label={bot.name}
                render={<p className="truncate text-sm font-medium text-foreground/80" />}
              >
                {bot.name}
              </FullTextTooltip>
              <p className="mt-0.5 line-clamp-3 text-2xs leading-snug text-muted-foreground">
                {bot.purpose ?? <T>No purpose written yet.</T>}
              </p>
            </div>
            <ThreadDetailsControl
              size="icon-xs"
              variant="ghost"
              part="icon"
              aria-label={gt`Edit bot`}
              disabled={!actions.canOperate}
              onClick={() => openEditBotDialog(props.environmentId, bot.id)}
            >
              <PencilIcon className="size-3.5" />
            </ThreadDetailsControl>
            <BotMoreMenu environmentId={props.environmentId} bot={bot} isHome={isHome} />
          </div>
          {bot.browserProfileId !== undefined ? (
            <BotBrowserProfileRow
              environmentId={props.environmentId}
              threadId={props.threadId}
              bot={bot}
            />
          ) : null}
        </ThreadDetailsSection>
      ) : null}

      {props.section === "settings" ? null : (
        <ThreadDetailsSection headingId={`${headingIdPrefix}-memory`} title={gt`What it remembers`}>
          <ul className="m-0 flex list-none flex-col p-0">
            <li>
              <FullTextTooltip
                label={
                  <>
                    <T>Who it is</T> ({BOT_SOUL_PATH})
                  </>
                }
                render={
                  <ThreadDetailsControl
                    variant="ghost"
                    onClick={() => openBotFileDialog(props.environmentId, bot.id, BOT_SOUL_PATH)}
                  />
                }
              >
                <FileTextIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
                <span className="min-w-0 flex-1 truncate">
                  <T>Who it is</T>
                </span>
                <span className="ms-2 shrink-0 font-mono text-2xs text-muted-foreground">
                  {BOT_SOUL_PATH}
                </span>
              </FullTextTooltip>
            </li>
            <li>
              <FullTextTooltip
                label={
                  <>
                    <T>About you</T> ({BOT_USER_PATH})
                  </>
                }
                render={
                  <ThreadDetailsControl
                    variant="ghost"
                    onClick={() => openBotFileDialog(props.environmentId, bot.id, BOT_USER_PATH)}
                  />
                }
              >
                <UserIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
                <span className="min-w-0 flex-1 truncate">
                  <T>About you</T>
                </span>
                <span className="ms-2 shrink-0 font-mono text-2xs text-muted-foreground">
                  {BOT_USER_PATH}
                </span>
              </FullTextTooltip>
            </li>
            <li>
              <FullTextTooltip
                label={
                  <>
                    <T>Facts it keeps</T> ({BOT_MEMORY_PATH})
                  </>
                }
                render={
                  <ThreadDetailsControl
                    variant="ghost"
                    onClick={() => openBotFileDialog(props.environmentId, bot.id, BOT_MEMORY_PATH)}
                  />
                }
              >
                <ListIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
                <span className="min-w-0 flex-1 truncate">
                  <T>Facts it keeps</T>
                </span>
                <span className="ms-2 shrink-0 font-mono text-2xs text-muted-foreground">
                  {BOT_MEMORY_PATH}
                </span>
              </FullTextTooltip>
            </li>
          </ul>
        </ThreadDetailsSection>
      )}
      {props.section === "settings" ? null : (
        <BotSkillsSection environmentId={props.environmentId} bot={bot} />
      )}
    </>
  );
}

function BotSkillsSection(props: { readonly environmentId: EnvironmentId; readonly bot: Bot }) {
  const { environmentId, bot } = props;
  const gt = useGT();
  const actions = useBotActions(environmentId);
  const headingId = useId();
  const listSkills = useAtomCommand(serverEnvironment.listBotSkills, {
    label: "bot list skills",
    reportFailure: false,
  });
  const [skills, setSkills] = useState<ReadonlyArray<BotSkillSummary> | null>(null);

  const refresh = () => {
    void listSkills({ environmentId, input: { botId: bot.id } }).then((result) => {
      setSkills(result._tag === "Success" ? result.value.skills : []);
    });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads bot skills from the server when opening memory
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
    <ThreadDetailsSection headingId={headingId} title={gt`Skills`}>
      <ul className="m-0 flex list-none flex-col p-0">
        {skills === null ? (
          <li className="px-2 py-1 text-2xs text-muted-foreground">
            <T>Loading…</T>
          </li>
        ) : skills.length === 0 ? (
          <li className="px-2 py-1 text-2xs text-muted-foreground">
            <T>No skills yet. Bots create and refine skills as they learn.</T>
          </li>
        ) : (
          skills.map((skill) => (
            <li key={`${skill.scope}:${skill.name}`}>
              <FullTextTooltip
                label={skill.description ? `${skill.name}: ${skill.description}` : skill.name}
                render={
                  <ThreadDetailsControl
                    variant="ghost"
                    onClick={() =>
                      openBotSkillDialog(environmentId, bot.id, {
                        name: skill.name,
                        scope: skill.scope,
                        onChanged: refresh,
                      })
                    }
                  />
                }
              >
                <WrenchIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
                <span className="min-w-0 flex-1 truncate">{skill.name}</span>
                {skill.scope === "shared" ? (
                  <span className="ms-2 shrink-0 text-2xs text-muted-foreground">
                    <T>Shared</T>
                  </span>
                ) : null}
              </FullTextTooltip>
            </li>
          ))
        )}
        <li>
          <ThreadDetailsControl
            variant="ghost"
            disabled={!actions.canOperate}
            onClick={() => openBotSkillDialog(environmentId, bot.id, { onChanged: refresh })}
          >
            <PlusIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
            <span className="min-w-0 flex-1 truncate">
              <T>New skill</T>
            </span>
          </ThreadDetailsControl>
        </li>
      </ul>
    </ThreadDetailsSection>
  );
}

function BotMoreMenu(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly isHome: boolean;
}) {
  const { environmentId, bot } = props;
  const gt = useGT();
  const navigate = useNavigate();
  const actions = useBotActions(environmentId);
  const project = useProjects().find(
    (candidate) => candidate.environmentId === environmentId && candidate.id === bot.projectId,
  );
  const quiet = useBotCompletionsQuiet(environmentId, bot.projectId);
  const setQuiet = useBotNotificationStore((state) => state.setQuiet);
  // Folders someone gave the bot, not the ones found inside its own home.
  const hasFolders = (project?.trackedFolders ?? []).some((folder) => folder.discovered !== true);

  return (
    <Menu>
      <MenuTrigger
        render={
          <ThreadDetailsControl
            size="icon-xs"
            variant="ghost"
            part="icon"
            aria-label={gt`More bot actions`}
          />
        }
      >
        <EllipsisIcon className="size-3.5" />
      </MenuTrigger>
      <MenuPopup align="end">
        {props.isHome ? null : (
          <MenuItem onClick={() => actions.openThread(bot.homeThreadId)}>
            <HomeIcon aria-hidden />
            <T>Go to its home thread</T>
          </MenuItem>
        )}
        <MenuItem
          disabled={!actions.canOperate}
          onClick={() => openBotIconDialog(environmentId, bot.id)}
        >
          <PencilIcon aria-hidden />
          <T>Change icon</T>
        </MenuItem>
        <MenuItem
          onClick={() =>
            void navigate({
              to: "/settings/scheduled-tasks",
              search: { environmentId, botId: bot.id },
            })
          }
        >
          <CalendarPlusIcon aria-hidden />
          <T>Schedule work for this bot or react to a webhook</T>
        </MenuItem>
        <MenuItem
          onClick={() =>
            void navigate({
              to: "/settings/projects",
              search: { project: undefined, machine: undefined, checkout: undefined },
            })
          }
        >
          <FolderCogIcon aria-hidden />
          {hasFolders ? <T>Change its folders</T> : <T>Give it a folder to work in</T>}
        </MenuItem>
        <MenuItem
          onClick={() => openGuestShareDialog(scopeThreadRef(environmentId, bot.homeThreadId))}
        >
          <UsersIcon aria-hidden />
          <T>Let someone else ask it</T>
        </MenuItem>
        <MenuCheckboxItem
          checked={!quiet}
          onCheckedChange={(notify) => setQuiet(environmentId, bot.projectId, !notify)}
        >
          <T>Tell me when it finishes</T>
        </MenuCheckboxItem>
        <MenuSeparator />
        <MenuItem
          variant="destructive"
          disabled={!actions.canOperate}
          onClick={() => openDeleteBotDialog(props.environmentId, bot.id)}
        >
          <Trash2Icon aria-hidden />
          <T>Delete bot</T>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function BotLookAroundRow(props: { readonly environmentId: EnvironmentId; readonly bot: Bot }) {
  const { environmentId, bot } = props;
  const gt = useGT();
  const resolve = useMessages();
  const actions = useBotActions(environmentId);
  const tasks = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
    resolve,
  );
  const upsertTask = useAtomCommand(serverEnvironment.upsertScheduledTask, {
    label: "bot look around create",
  });
  const setTaskEnabled = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    label: "bot look around toggle",
  });
  const [busy, setBusy] = useState(false);

  const taskId = lookAroundTaskId(bot);
  const task = (tasks.data?.tasks ?? []).find((candidate) => candidate.id === taskId) ?? null;

  const toggle = async (enabled: boolean) => {
    if (busy || !actions.canOperate) return;
    setBusy(true);
    await (task !== null
      ? setTaskEnabled({ environmentId, input: { id: taskId, enabled } })
      : upsertTask({
          environmentId,
          input: {
            id: taskId,
            title: resolve(LOOK_AROUND_TITLE),
            prompt: resolve(LOOK_AROUND_PROMPT),
            enabled: true,
            schedule: { type: "interval", everyMs: BOT_LOOK_AROUND_EVERY_MS },
            projectId: bot.projectId,
            threadId: bot.homeThreadId,
            workspaceStrategy: { type: "root" },
            modelSelection: bot.modelSelection,
            runtimeMode: bot.runtimeMode,
            interactionMode: bot.interactionMode,
          },
        }));
    // The commands report their own failures.
    setBusy(false);
  };

  return (
    <div className={cn("flex items-center py-1.5", THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS)}>
      <TelescopeIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
      <FullTextTooltip
        label={
          <>
            <T>Look around</T>
            {": "}
            <T>Checks every few hours for anything waiting on you.</T>
          </>
        }
        render={<div className="min-w-0 flex-1" />}
      >
        <span className="block truncate text-sm font-medium text-foreground/80">
          <T>Look around</T>
        </span>
        <p className="truncate text-2xs text-muted-foreground">
          <T>Checks every few hours for anything waiting on you.</T>
        </p>
      </FullTextTooltip>
      <Switch
        checked={task?.enabled === true}
        disabled={busy || !actions.canOperate}
        aria-label={gt`Look around`}
        onCheckedChange={(enabled) => void toggle(enabled)}
      />
    </div>
  );
}

/**
 * Opens the bot's pinned persistent profile directly in the server's headless Chromium so logins
 * and cookies saved interactively are shared with unattended background runs even when Desktop is
 * closed.
 */
function BotBrowserProfileRow(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly bot: Bot;
}) {
  const { environmentId, threadId, bot } = props;
  const profileId = bot.browserProfileId;
  const browserDefaults = useBrowserDefaults();
  const supportsServerBrowser = useEnvironmentSupportsServerBrowser(environmentId);
  const canOperatePreview = useEnvironmentScope(environmentId, AuthPreviewOperateScope);
  const openPreview = useAtomCommand(previewEnvironment.open, {
    label: "bot open background browser",
  });
  const [opening, setOpening] = useState(false);

  if (profileId === undefined || !supportsServerBrowser) return null;
  const profileName =
    browserDefaults.profiles.find((candidate) => candidate.id === profileId)?.name ?? profileId;

  const openServerBrowser = async () => {
    if (opening || !canOperatePreview) return;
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
    if (result._tag === "Success") {
      const hostRef = rightPanelHostRef(scopeThreadRef(environmentId, threadId));
      applyPreviewServerSnapshot(hostRef, result.value);
      useRightPanelStore.getState().openBrowser(hostRef, result.value.tabId);
    }
  };

  return (
    <FullTextTooltip
      label={
        <>
          <T>Open background browser</T>
          {` (${profileName})`}
        </>
      }
      render={
        <ThreadDetailsControl
          variant="ghost"
          disabled={opening || !canOperatePreview}
          onClick={() => void openServerBrowser()}
        />
      }
    >
      <GlobeIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
      <span className="min-w-0 flex-1 truncate">
        <T>Open background browser</T>
      </span>
      <span className="ms-2 max-w-28 shrink-0 truncate font-mono text-2xs text-muted-foreground">
        {profileName}
      </span>
    </FullTextTooltip>
  );
}

export type BotWorkspacePage = "home" | "history" | "automations" | "memory" | "settings";

const OPEN_BOT_PAGE = "k3:open-bot-page";
// ホームを開けなかったときに残った指定が、あとで別の操作で開いたときに効かないよう期限を切る。
const PENDING_BOT_PAGE_MS = 5_000;
let pendingBotPage: {
  readonly botId: BotId;
  readonly page: BotWorkspacePage;
  readonly at: number;
} | null = null;

/** ボットのホームを開いたあと、上部のタブを指定のページにする。まだ表示前なら表示時に使う。 */
export function requestBotPage(botId: BotId, page: BotWorkspacePage) {
  pendingBotPage = { botId, page, at: Date.now() };
  window.dispatchEvent(new Event(OPEN_BOT_PAGE));
}

function takeBotPage(botId: BotId): BotWorkspacePage | null {
  if (pendingBotPage?.botId !== botId) return null;
  const { page, at } = pendingBotPage;
  pendingBotPage = null;
  return Date.now() - at <= PENDING_BOT_PAGE_MS ? page : null;
}

export function ComposerBotBadge({
  bot,
  environmentId,
  canEdit,
}: {
  readonly bot: Bot;
  readonly environmentId: EnvironmentId;
  readonly canEdit: boolean;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm-pill"
      title={bot.name}
      data-setting-menu="hold"
      onClick={() => {
        if (canEdit) openEditBotDialog(environmentId, bot.id);
        else requestBotPage(bot.id, "settings");
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        requestBotPage(bot.id, "settings");
      }}
    >
      <BotAvatar environmentId={environmentId} bot={bot} className="size-3.5" />
      <span className="max-w-[min(9rem,24vw)] truncate">{bot.name}</span>
    </Button>
  );
}

export function BotWorkspace({
  bot,
  environmentId,
  threadId,
}: {
  readonly bot: Bot;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const gt = useGT();
  const actions = useBotActions(environmentId);
  const [page, setPage] = useState<BotWorkspacePage>(() => takeBotPage(bot.id) ?? "home");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- サイドバーのメニューは別のツリーから、表示中のボットのタブを切り替える。
  useEffect(() => {
    const open = () => {
      const requested = takeBotPage(bot.id);
      if (requested) setPage(requested);
    };
    window.addEventListener(OPEN_BOT_PAGE, open);
    return () => window.removeEventListener(OPEN_BOT_PAGE, open);
  }, [bot.id]);
  const tabs = [
    ["home", gt`Home`],
    ["history", gt`Run history`],
    ["automations", gt`Automations`],
    ["memory", gt`Memory`],
    ["settings", gt`Settings`],
  ] as const;
  return (
    <div className="shrink-0 border-b border-border/60">
      <div className="flex gap-3 overflow-x-auto px-4">
        {tabs.map(([id, title]) => (
          <button
            key={id}
            type="button"
            aria-pressed={id === page && (id !== "home" || bot.homeThreadId === threadId)}
            className="shrink-0 border-b-2 border-transparent py-2 text-xs text-muted-foreground hover:text-foreground aria-pressed:border-primary aria-pressed:text-foreground"
            onClick={() => {
              if (id === "home" && threadId !== bot.homeThreadId)
                actions.openThread(bot.homeThreadId);
              setPage(page === id ? "home" : id);
            }}
          >
            {title}
          </button>
        ))}
      </div>
      {page !== "home" ? (
        <div className="max-h-[32dvh] overflow-y-auto px-3 py-1">
          {page === "history" ? (
            <BotHistory
              environmentId={environmentId}
              bot={bot}
              current={threadId}
              close={() => setPage("home")}
            />
          ) : page === "automations" ? (
            <BotAutomations environmentId={environmentId} bot={bot} />
          ) : (
            <BotScreen bot={bot} environmentId={environmentId} threadId={threadId} section={page} />
          )}
        </div>
      ) : null}
    </div>
  );
}

function useBotConversations(environmentId: EnvironmentId, bot: Bot) {
  const { bots } = useEnvironmentBots(environmentId);
  return useQuietThreadShells()
    .filter(
      (t) =>
        t.environmentId === environmentId && !t.archivedAt && botOfThread(bots, t)?.id === bot.id,
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function BotReflectRow(props: { readonly environmentId: EnvironmentId; readonly bot: Bot }) {
  const { environmentId, bot } = props;
  const gt = useGT();
  const resolve = useMessages();
  const actions = useBotActions(environmentId);
  const tasks = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
    resolve,
  );
  const upsertTask = useAtomCommand(serverEnvironment.upsertScheduledTask, {
    label: "bot reflect create",
  });
  const setTaskEnabled = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    label: "bot reflect toggle",
  });
  const [busy, setBusy] = useState(false);

  const taskId = reflectTaskId(bot);
  const task = (tasks.data?.tasks ?? []).find((candidate) => candidate.id === taskId) ?? null;

  const toggle = async (enabled: boolean) => {
    if (busy || !actions.canOperate) return;
    setBusy(true);
    await (task !== null
      ? setTaskEnabled({ environmentId, input: { id: taskId, enabled } })
      : upsertTask({
          environmentId,
          input: {
            id: taskId,
            title: resolve(REFLECT_TITLE),
            prompt: resolve(REFLECT_PROMPT),
            enabled: true,
            schedule: { type: "interval", everyMs: BOT_REFLECT_EVERY_MS },
            projectId: bot.projectId,
            threadId: bot.homeThreadId,
            workspaceStrategy: { type: "root" },
            modelSelection: bot.modelSelection,
            runtimeMode: bot.runtimeMode,
            interactionMode: bot.interactionMode,
          },
        }));
    setBusy(false);
  };

  return (
    <div className={cn("flex items-center py-1.5", THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS)}>
      <RefreshCwIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
      <FullTextTooltip
        label={
          <>
            <T>Reflect &amp; improve</T>
            {": "}
            <T>Reviews recent conversations daily to distill memory and refine skills.</T>
          </>
        }
        render={<div className="min-w-0 flex-1" />}
      >
        <span className="block truncate text-sm font-medium text-foreground/80">
          <T>Reflect &amp; improve</T>
        </span>
        <p className="truncate text-2xs text-muted-foreground">
          <T>Reviews recent conversations daily to distill memory and refine skills.</T>
        </p>
      </FullTextTooltip>
      <Switch
        checked={task?.enabled === true}
        disabled={busy || !actions.canOperate}
        aria-label={gt`Reflect & improve`}
        onCheckedChange={(enabled) => void toggle(enabled)}
      />
    </div>
  );
}

export function BotAutomations({
  environmentId,
  bot,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
}) {
  const ids = new Set(useBotConversations(environmentId, bot).map((t) => t.id));
  return (
    <>
      <BotLookAroundRow environmentId={environmentId} bot={bot} />
      <BotReflectRow environmentId={environmentId} bot={bot} />
      <ThreadAutomationsPanel
        environmentId={environmentId}
        threadId={bot.homeThreadId}
        matchesTask={(task) =>
          task.id !== lookAroundTaskId(bot) &&
          task.id !== reflectTaskId(bot) &&
          isBotAutomation(task, bot, ids)
        }
      />
    </>
  );
}

function BotHistory({
  environmentId,
  bot,
  current,
  close,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly current: ThreadId;
  readonly close: () => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const locale = useLocale();
  const actions = useBotActions(environmentId);
  const threads = useBotConversations(environmentId, bot);
  const [selected, setSelected] = useState<ThreadId | null>(current);
  const thread = threads.find((t) => t.id === selected);
  const runs = useEnvironmentQuery(
    thread ? orchestrationEnvironment.botRuns({ environmentId, input: botRunInput(thread) }) : null,
  );
  const time = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "medium" });
  return (
    <>
      <ThreadDetailsControl
        variant="ghost"
        disabled={!actions.canOperate}
        onClick={() => void actions.startConversation(bot)}
      >
        <MessageSquarePlusIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} />
        {gt`New conversation`}
      </ThreadDetailsControl>
      {threads.map((t) => (
        <div key={t.id}>
          <div className="flex items-center">
            <ThreadDetailsControl
              variant="ghost"
              aria-expanded={t.id === selected}
              onClick={() => setSelected(selected === t.id ? null : t.id)}
            >
              <ChevronDownIcon className={cn("size-3", selected !== t.id && "-rotate-90")} />
              <span className="min-w-0 flex-1 truncate">{t.title}</span>
            </ThreadDetailsControl>
            <ThreadDetailsControl
              variant="ghost"
              size="xs"
              part="meta"
              onClick={() => {
                close();
                actions.openThread(t.id);
              }}
            >{gt`Open thread`}</ThreadDetailsControl>
          </div>
          {selected === t.id ? (
            <div className="ps-6 text-xs text-muted-foreground">
              {runs.error ? (
                <ThreadDetailsControl variant="ghost" onClick={runs.refresh}>
                  {gt`Retry`} · {runs.error}
                </ThreadDetailsControl>
              ) : runs.data === null ? (
                gt`Loading…`
              ) : runs.data.length === 0 ? (
                gt`No runs yet`
              ) : (
                runs.data.map((run) => (
                  <div
                    key={run.id}
                    className="flex items-center justify-between gap-2 py-1 pe-2 tabular-nums"
                  >
                    <span>
                      #{run.ordinal} · {time.format(run.at)}
                    </span>
                    <span className={cn(run.status === "failed" && "text-destructive")}>
                      {resolve(botRunLabels[run.status])}
                    </span>
                  </div>
                ))
              )}
            </div>
          ) : null}
        </div>
      ))}
    </>
  );
}
