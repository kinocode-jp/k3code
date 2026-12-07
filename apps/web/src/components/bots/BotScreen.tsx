import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  BellRingIcon,
  CalendarPlusIcon,
  EllipsisIcon,
  FileTextIcon,
  FolderCogIcon,
  GlobeIcon,
  HomeIcon,
  ListIcon,
  MessageSquarePlusIcon,
  PencilIcon,
  TelescopeIcon,
  Trash2Icon,
  UsersIcon,
} from "lucide-react";
import { useId, useState, type ReactElement, type ReactNode } from "react";
import {
  AuthPreviewOperateScope,
  BOT_LOOK_AROUND_EVERY_MS,
  BOT_MEMORY_PATH,
  BOT_SOUL_PATH,
  type Bot,
  type EnvironmentId,
  ScheduledTaskId,
  type ThreadId,
  botLookAroundTaskId,
} from "@t3tools/contracts";

import { useBrowserDefaults } from "~/browser/browserDefaults";
import { applyPreviewServerSnapshot } from "~/previewStateStore";
import { rightPanelHostRef, useRightPanelStore } from "~/rightPanelStore";
import { botOfThread, useEnvironmentBots } from "~/state/bots";
import { useBotCompletionsQuiet, useBotNotificationStore } from "~/state/botNotifications";
import {
  useEnvironmentSupportsServerBrowser,
  useProjects,
  useQuietThreadShell,
  useThreadShells,
} from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { previewEnvironment } from "~/state/preview";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { cn } from "~/lib/utils";
import { openGuestShareDialog } from "../chat/guestShareDialogState";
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
import { BotAvatar } from "./BotAvatar";
import { openBotFileDialog, openDeleteBotDialog, openEditBotDialog } from "./BotDialogs";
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

/** One per bot, so the switch finds its own task whatever the task is renamed to. */
function lookAroundTaskId(bot: Bot): ScheduledTaskId {
  return ScheduledTaskId.make(botLookAroundTaskId(bot.id));
}

/**
 * A bot's card beside its conversation: what needs its owner, who it is, what it does on its own
 * and what it remembers. It draws with the thread details panel's own rows so it reads as part of
 * that panel.
 */
export function BotScreen(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** The card is short of room: keep who the bot is and its menu, and leave the rest out. */
  readonly compact?: boolean;
}) {
  const gt = useGT();
  const headingIdPrefix = useId();
  const { bots } = useEnvironmentBots(props.environmentId);
  const actions = useBotActions(props.environmentId);
  const shell = useQuietThreadShell({
    environmentId: props.environmentId,
    threadId: props.threadId,
  });
  const shells = useThreadShells();

  const bot = shell === null ? null : botOfThread(bots, shell);
  if (bot === null) return null;

  const isHome = bot.homeThreadId === props.threadId;
  // The conversation on screen shows its own request; the card points at the bot's others.
  const waiting = shells.filter(
    (thread) =>
      thread.environmentId === props.environmentId &&
      thread.id !== props.threadId &&
      botOfThread(bots, thread)?.id === bot.id &&
      (thread.hasPendingApprovals || thread.hasPendingUserInput),
  );

  return (
    <>
      {waiting.length > 0 && props.compact !== true ? (
        <ThreadDetailsSection
          data-bot-needs-you-section
          headingId={`${headingIdPrefix}-needs-you`}
          title={gt("Needs you")}
        >
          <ul className="m-0 flex list-none flex-col p-0">
            {waiting.map((thread) => (
              <li key={thread.id}>
                <FullTextTooltip
                  label={thread.title}
                  render={
                    <ThreadDetailsControl
                      variant="ghost"
                      onClick={() => actions.openThread(thread.id)}
                    />
                  }
                >
                  <BellRingIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{thread.title}</span>
                  <span className="ms-2 shrink-0 text-2xs text-muted-foreground">
                    {thread.hasPendingApprovals ? <T>Approval</T> : <T>Question</T>}
                  </span>
                </FullTextTooltip>
              </li>
            ))}
          </ul>
        </ThreadDetailsSection>
      ) : null}

      <ThreadDetailsSection headingId={`${headingIdPrefix}-bot`} title={gt("Bot")}>
        <div
          className={cn("flex items-start gap-2.5 py-1.5", THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS)}
        >
          <BotAvatar
            environmentId={props.environmentId}
            bot={bot}
            className={cn(THREAD_DETAILS_PANEL_ICON_CLASS, "mt-0.5")}
          />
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
            aria-label={gt("Edit bot")}
            disabled={!actions.canOperate}
            onClick={() => openEditBotDialog(props.environmentId, bot.id)}
          >
            <PencilIcon className="size-3.5" />
          </ThreadDetailsControl>
          <BotMoreMenu environmentId={props.environmentId} bot={bot} isHome={isHome} />
        </div>
        {props.compact === true ? null : (
          <>
            <FullTextTooltip
              label={<T>New conversation</T>}
              render={
                <ThreadDetailsControl
                  variant="ghost"
                  disabled={!actions.canOperate}
                  onClick={() => void actions.startConversation(bot)}
                />
              }
            >
              <MessageSquarePlusIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
              <span className="min-w-0 flex-1 truncate">
                <T>New conversation</T>
              </span>
            </FullTextTooltip>
            <BotLookAroundRow environmentId={props.environmentId} bot={bot} />
            {bot.browserProfileId !== undefined ? (
              <BotBrowserProfileRow
                environmentId={props.environmentId}
                threadId={props.threadId}
                bot={bot}
              />
            ) : null}
          </>
        )}
      </ThreadDetailsSection>

      {props.compact === true ? null : (
        <ThreadDetailsSection
          headingId={`${headingIdPrefix}-memory`}
          title={gt("What it remembers")}
        >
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
    </>
  );
}

/**
 * Everything about a bot that is not wanted every day. The details card falls back to a shorter
 * layout when it cannot fit, which would hide the whole bot, so the card keeps only what is used
 * most and the rest opens from here.
 */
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
            aria-label={gt("More bot actions")}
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
          onClick={() =>
            void navigate({ to: "/settings/scheduled-tasks", search: { environmentId } })
          }
        >
          <CalendarPlusIcon aria-hidden />
          <T>Schedule work or react to a webhook</T>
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

/**
 * Look around is an ordinary scheduled task on the bot's home thread, made the first time the
 * switch goes on. Once it exists it lists with the thread's other automations, where its schedule
 * and prompt can be changed.
 */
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
        aria-label={gt("Look around")}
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
    try {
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
      if (result._tag === "Success") {
        const hostRef = rightPanelHostRef(scopeThreadRef(environmentId, threadId));
        applyPreviewServerSnapshot(hostRef, result.value);
        useRightPanelStore.getState().openBrowser(hostRef, result.value.tabId);
      }
    } finally {
      setOpening(false);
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
