import {
  botRunInput,
  botRunLabels,
  isBotAutomation,
} from "@t3tools/client-runtime/state/thread-list";
import { orchestrationEnvironment } from "~/state/orchestration";
import { msg, T, useGT, useMessages, useLocale } from "gt-react";
import { ChevronDownIcon, MessageSquarePlusIcon, RefreshCwIcon, TelescopeIcon } from "lucide-react";
import { useState, type ReactElement, type ReactNode } from "react";
import {
  BOT_LOOK_AROUND_EVERY_MS,
  BOT_REFLECT_EVERY_MS,
  type Bot,
  type EnvironmentId,
  ScheduledTaskId,
  type ThreadId,
  botLookAroundTaskId,
  botReflectTaskId,
} from "@t3tools/contracts";

import { botOfThread, useEnvironmentBots } from "~/state/bots";
import { useQuietThreadShells } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { cn } from "~/lib/utils";
import { ThreadAutomationsPanel } from "../chat/ThreadAutomationsPanel";
import { ThreadDetailsControl } from "../chat/ThreadDetailsControl";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS,
} from "../chat/threadDetailsPanelStyles";
import { Switch } from "../ui/switch";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { Button } from "../ui/button";
import { BotAvatar } from "./BotAvatar";
import { openEditBotDialog } from "./BotDialogs";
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

export function ComposerBotBadge({
  bot,
  environmentId,
  canEdit,
}: {
  readonly bot: Bot;
  readonly environmentId: EnvironmentId;
  readonly canEdit: boolean;
}) {
  const actions = useBotActions(environmentId);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm-pill"
      title={bot.name}
      data-setting-menu="hold"
      onClick={() => {
        if (canEdit) openEditBotDialog(environmentId, bot.id);
        else actions.openSettings(bot.id);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        actions.openSettings(bot.id);
      }}
    >
      <BotAvatar environmentId={environmentId} bot={bot} className="size-3.5" />
      <span className="max-w-[min(9rem,24vw)] truncate">{bot.name}</span>
    </Button>
  );
}

/** 会話の上部のタブ。各ページの中身は設定画面の、このボットのページにある。 */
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
  const isHome = bot.homeThreadId === threadId;
  const pages = [
    ["history", gt`Run history`],
    ["automations", gt`Automations`],
    ["memory", gt`Memory`],
    ["settings", gt`Settings`],
  ] as const;
  const tabClassName =
    "shrink-0 border-b-2 border-transparent py-2 text-xs text-muted-foreground hover:text-foreground aria-[current=page]:border-primary aria-[current=page]:text-foreground";
  return (
    <div className="flex shrink-0 gap-3 overflow-x-auto border-b border-border/60 px-4">
      <button
        type="button"
        aria-current={isHome ? "page" : undefined}
        className={tabClassName}
        onClick={() => {
          if (!isHome) actions.openThread(bot.homeThreadId);
        }}
      >
        <T>Home</T>
      </button>
      {pages.map(([page, title]) => (
        <button
          key={page}
          type="button"
          className={tabClassName}
          onClick={() => actions.openSettings(bot.id, page)}
        >
          {title}
        </button>
      ))}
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

export function BotHistory({
  environmentId,
  bot,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const locale = useLocale();
  const actions = useBotActions(environmentId);
  const threads = useBotConversations(environmentId, bot);
  const [selected, setSelected] = useState<ThreadId | null>(bot.homeThreadId);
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
              onClick={() => actions.openThread(t.id)}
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
