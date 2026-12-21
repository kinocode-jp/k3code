import { DndContext, PointerSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import { restrictToHorizontalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { isSetupGuide } from "@t3tools/shared/k3GuideBot";
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { threadAttention, toggleBotPin } from "@t3tools/client-runtime/state/thread-list";
import { sortActiveThreadsByOrderKey } from "@t3tools/client-runtime/state/thread-sort";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import type { Bot, ContextMenuSource, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  LayoutGridIcon,
  GripVerticalIcon,
  PlusIcon,
  SettingsIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type WheelEvent as ReactWheelEvent } from "react";

import { contextMenuSourceOf } from "~/contextMenuSource";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useNowMinute } from "~/hooks/useNowMinute";
import { getClientSettings } from "~/hooks/useSettings";
import { useShownThreadRouteTarget } from "~/hooks/useShownThreadRouteTarget";
import { cn } from "~/lib/utils";
import { requestWorkspaceContentFocus } from "~/lib/workspaceFocus";
import { readLocalApi } from "~/localApi";
import { selectActivePaneLeaf, usePaneStore } from "~/panes/paneStore";
import { menuWithSettings, settingTarget } from "~/settingTargets";
import { useEnvironment } from "~/state/environments";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { popOutThread } from "~/threadPopoutActions";
import { threadPopoutsSupported } from "~/threadPopoutStore";
import { buildThreadRouteParams } from "~/threadRoutes";
import { useThreadSelectionStore } from "~/threadSelectionStore";
import { BotAvatar } from "../bots/BotAvatar";
import { BotGlyphIcon } from "../bots/BotGlyphIcon";
import {
  openBotIconDialog,
  openDeleteBotDialog,
  openEditBotDialog,
  openNewBotDialog,
  openNewBotFromBotDialog,
} from "../bots/BotDialogs";
import { requestBotPage } from "../bots/BotScreen";
import { useBotActions } from "../bots/useBotActions";
import { Button } from "../ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { useSidebar } from "../ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { isAppModalPage } from "./mainAppLocation";
import {
  botActivity,
  BotDisplayLayoutMenu,
  GuideHostMenu,
  useBotNavigation,
  useSidebarBotData,
} from "./SidebarBotsSection";

const botPinSchema = Schema.Array(Schema.String);

const BOT_MENU_PAGES = {
  "page:settings": "settings",
  "page:history": "history",
  "page:automations": "automations",
  "page:memory": "memory",
} as const;

export function BotBookmarkBar({
  position,
  topSafeLeftInset = false,
  topSafeRightInset = false,
}: {
  readonly position: "top" | "bottom";
  readonly topSafeLeftInset?: boolean;
  readonly topSafeRightInset?: boolean;
}) {
  const gt = useGT();
  const router = useRouter();
  const { isMobile, setOpenMobile } = useSidebar();
  const now = useNowMinute();
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  const { groups, attention, rows: botsByEnvironment } = useSidebarBotData(now, null);
  const needsAttention = new Set(attention);
  const [pins, setPins] = useLocalStorage("k3code:sidebar:bot-pins", [], botPinSchema);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const handleWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    const container = scrollRef.current;
    if (!container || container.scrollWidth <= container.clientWidth) return;
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
    event.preventDefault();
    container.scrollLeft += event.deltaY;
  };

  const [order, setOrder] = useLocalStorage("k3code:bot-bar:order", [], botPinSchema);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const ranks = new Map(order.map((key, i) => [key, i]));
  const pinRanks = new Map(pins.map((key, i) => [key, i]));
  const entries = Array.from(botsByEnvironment, ([environmentId, bots]) =>
    bots.map((bot) => ({ environmentId, bot, key: environmentId + ":" + bot.id })),
  )
    .flat()
    .sort(
      (a, b) =>
        (ranks.get(a.key) ?? Infinity) - (ranks.get(b.key) ?? Infinity) ||
        (pinRanks.get(a.key) ?? Infinity) - (pinRanks.get(b.key) ?? Infinity) ||
        a.bot.createdAt.localeCompare(b.bot.createdAt) ||
        a.key.localeCompare(b.key),
    );
  const ids = entries.map((entry) => entry.key);
  const saveOrder = (next: string[]) => {
    const visible = new Set(next);
    let i = 0;
    const merged = order.map((key) => (visible.has(key) ? next[i++]! : key));
    setOrder([...merged, ...next.slice(i)]);
  };
  const hasAnyBots = ids.length > 0;

  return (
    <div
      role="navigation"
      aria-label={gt`Bots`}
      data-bot-bookmark-bar={position}
      data-safe-left={position === "top" && topSafeLeftInset ? "true" : undefined}
      data-safe-right={position === "top" && topSafeRightInset ? "true" : undefined}
      className={cn(
        "fixed inset-x-0 z-30 flex h-[var(--app-bot-bar-height)] items-center gap-1.5 bg-sidebar/95 px-2 backdrop-blur-sm [-webkit-app-region:no-drag]",
        position === "top"
          ? "top-0 border-b border-sidebar-border/70"
          : "bottom-0 border-t border-sidebar-border/70",
      )}
      {...settingTarget("sidebar-bots-layout", "bots")}
    >
      <div
        ref={scrollRef}
        onWheel={handleWheel}
        className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto overflow-y-hidden py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {hasAnyBots ? (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            modifiers={[restrictToHorizontalAxis]}
            onDragEnd={({ active, over }) => {
              if (!over || active.id === over.id) return;
              const from = ids.findIndex((id) => id === active.id);
              const to = ids.findIndex((id) => id === over.id);
              if (from >= 0 && to >= 0) saveOrder(arrayMove(ids, from, to));
            }}
          >
            <SortableContext items={ids} strategy={horizontalListSortingStrategy}>
              {entries.map(({ environmentId: envId, bot, key }) => (
                <BotBookmarkItem
                  key={key}
                  environmentId={envId}
                  remote={envId !== primaryEnvironmentId}
                  bot={bot}
                  onPin={(pinned) => {
                    const others = ids.filter((id) => id !== key);
                    saveOrder(pinned ? [...others, key] : [key, ...others]);
                  }}
                  threadsByBotId={groups.get(envId) ?? new Map()}
                  needsAttention={needsAttention}
                  pins={pins}
                  setPins={setPins}
                  position={position}
                  now={now}
                />
              ))}
            </SortableContext>
          </DndContext>
        ) : (
          <button
            type="button"
            onClick={() => {
              if (isMobile) setOpenMobile(false);
              openNewBotDialog();
            }}
            className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-xs text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
          >
            <BotGlyphIcon className="size-3.5 shrink-0" aria-hidden />
            <T>New bot</T>
          </button>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-0.5 border-l border-sidebar-border/60 pl-1.5">
        <BotDisplayLayoutMenu side={position === "top" ? "bottom" : "top"} />
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                onClick={() => {
                  if (isMobile) setOpenMobile(false);
                  openNewBotDialog();
                }}
              >
                <PlusIcon className="size-3.5" aria-hidden />
                <span className="sr-only">
                  <T>New bot</T>
                </span>
              </Button>
            }
          />
          <TooltipPopup side={position === "top" ? "bottom" : "top"}>
            <T>New bot</T>
          </TooltipPopup>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                onClick={() => {
                  if (isMobile) setOpenMobile(false);
                  void router.navigate({ to: "/bots" });
                }}
              >
                <LayoutGridIcon className="size-3.5" aria-hidden />
                <span className="sr-only">
                  <T>Manage bots</T>
                </span>
              </Button>
            }
          />
          <TooltipPopup side={position === "top" ? "bottom" : "top"}>
            <T>Manage bots</T>
          </TooltipPopup>
        </Tooltip>
      </div>
    </div>
  );
}

function BotBookmarkItem({
  environmentId,
  remote,
  bot,
  onPin,
  threadsByBotId,
  needsAttention,
  pins,
  setPins,
  position,
  now,
}: {
  readonly environmentId: EnvironmentId;
  readonly remote: boolean;
  readonly bot: Bot;
  readonly onPin: (pinned: boolean) => void;
  readonly threadsByBotId: ReadonlyMap<string, EnvironmentThreadShell[]>;
  readonly needsAttention: ReadonlySet<EnvironmentThreadShell>;
  readonly pins: ReadonlyArray<string>;
  readonly setPins: (updater: (keys: ReadonlyArray<string>) => string[]) => void;
  readonly position: "top" | "bottom";
  readonly now: string;
}) {
  const gt = useGT();
  const router = useRouter();
  const environment = useEnvironment(environmentId);
  const { isMobile, setOpenMobile } = useSidebar();
  const { shownTarget: routeTarget } = useShownThreadRouteTarget();
  const actions = useBotActions(environmentId);
  const { openBotThreadInSplit } = useBotNavigation();
  const isActivePaneEmptyInStore = usePaneStore(
    (state) => state.root.kind === "split" && selectActivePaneLeaf(state)?.target === null,
  );
  const isActivePaneEmpty = !isMobile && isActivePaneEmptyInStore;
  const activeRouteThreadKey =
    !isActivePaneEmpty && routeTarget?.kind === "server"
      ? scopedThreadKey(routeTarget.threadRef)
      : null;

  const openThread = (threadId: ThreadId) => {
    const threadRef = scopeThreadRef(environmentId, threadId);
    if (useThreadSelectionStore.getState().selectedThreadKeys.size > 0) {
      useThreadSelectionStore.getState().clearSelection();
    }
    if (isMobile) {
      setOpenMobile(false);
    }
    const modalOpen = isAppModalPage(router.state.location.pathname);
    const isSameRouteTarget =
      routeTarget?.kind === "server" &&
      scopedThreadKey(routeTarget.threadRef) === scopedThreadKey(threadRef);
    if (!modalOpen && isSameRouteTarget) {
      if (usePaneStore.getState().focusOrFillEmptyPane({ kind: "server", threadRef })) {
        requestWorkspaceContentFocus();
      }
      return;
    }
    if (modalOpen) {
      if (usePaneStore.getState().focusOrFillEmptyPane({ kind: "server", threadRef })) {
        requestWorkspaceContentFocus();
      }
    }
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
    });
  };

  const openBotContextMenu = (
    bot: Bot,
    directThreadId: ThreadId,
    positionPoint: { x: number; y: number },
    source: ContextMenuSource,
  ) => {
    const pinKey = environmentId + ":" + bot.id;
    const pinned = pins.includes(pinKey);
    const directThreadRef = scopeThreadRef(environmentId, directThreadId);
    void (async () => {
      const api = readLocalApi();
      if (!api) return;
      const clicked = await settlePromise(() =>
        menuWithSettings(
          api.contextMenu,
          ["sidebar-bots-layout", "bots", "scheduled-tasks", "thread-popout-windows"],
          environmentId,
        )(
          [
            ...(threadPopoutsSupported && getClientSettings().threadPopoutWindowsEnabled
              ? [{ id: "popout-bot" as const, label: gt`Open bot in new window` }]
              : []),
            ...(!isMobile
              ? [
                  { id: "split-right" as const, label: gt`Open in split right` },
                  { id: "split-down" as const, label: gt`Open in split down` },
                ]
              : []),
            {
              id: "new-conversation" as const,
              label: gt`New conversation`,
              disabled: !actions.canOperate,
              separatorBefore: !isMobile,
            },
            {
              id: "pin" as const,
              label: pinned
                ? gt({ context: "verb, thread action" })`Unpin`
                : gt({ context: "verb, thread action" })`Pin`,
            },
            {
              id: "bot-settings" as const,
              label: gt`Bot settings`,
              children: [
                { id: "page:settings" as const, label: gt`Settings` },
                { id: "page:history" as const, label: gt`Run history` },
                { id: "page:automations" as const, label: gt`Automations` },
                { id: "page:memory" as const, label: gt`Memory` },
                { id: "icon" as const, label: gt`Change icon`, disabled: !actions.canOperate },
                { id: "edit" as const, label: gt`Edit bot`, disabled: !actions.canOperate },
              ],
            },
            {
              id: "inherit" as const,
              label: gt`Create bot from this one`,
              disabled: !actions.canOperate,
            },
            { id: "manage" as const, label: gt`Manage bots` },
            {
              id: "delete" as const,
              label: gt`Delete bot`,
              destructive: true,
              disabled: !actions.canOperate,
              separatorBefore: true,
            },
          ],
          positionPoint,
          source,
        ),
      );
      if (clicked._tag === "Failure") return;
      switch (clicked.value) {
        case "popout-bot":
          popOutThread(directThreadRef, true);
          break;
        case "split-right":
          openBotThreadInSplit(directThreadRef, "horizontal");
          break;
        case "split-down":
          openBotThreadInSplit(directThreadRef, "vertical");
          break;
        case "new-conversation":
          if (isMobile) setOpenMobile(false);
          void actions.startConversation(bot);
          break;
        case "pin":
          setPins((keys) => toggleBotPin(keys, pinKey));
          onPin(pinned);
          break;
        case "icon":
          openBotIconDialog(environmentId, bot.id);
          break;
        case "edit":
          openEditBotDialog(environmentId, bot.id);
          break;
        case "inherit":
          openNewBotFromBotDialog(environmentId, bot.id);
          break;
        case "manage":
          if (isMobile) setOpenMobile(false);
          void router.navigate({ to: "/bots" });
          break;
        case "page:settings":
        case "page:history":
        case "page:automations":
        case "page:memory":
          if (isMobile) setOpenMobile(false);
          requestBotPage(bot.id, BOT_MENU_PAGES[clicked.value]);
          actions.openThread(bot.homeThreadId);
          break;
        case "delete":
          openDeleteBotDialog(environmentId, bot.id);
          break;
      }
    })();
  };

  const threads = sortActiveThreadsByOrderKey(threadsByBotId.get(bot.id) ?? []);
  const activeThreads = threads.filter((t) => t.settledOverride !== "settled");
  const settledThreads = threads.filter((t) => t.settledOverride === "settled");
  const attentionCount = threads.filter((t) => needsAttention.has(t)).length;
  const unreadCount = threads.filter(
    (t) => !needsAttention.has(t) && !threadRuntimeIsActive(t.runtime) && hasUnseenCompletion(t),
  ).length;
  const working = threads.some(
    (t) => threadRuntimeIsActive(t.runtime) && !t.hasPendingUserInput && !t.hasPendingApprovals,
  );
  const directThreadId = threads.length === 1 ? threads[0]!.id : bot.homeThreadId;
  const isBotActive =
    activeRouteThreadKey === scopedThreadKey(scopeThreadRef(environmentId, bot.homeThreadId)) ||
    threads.some(
      (t) => scopedThreadKey(scopeThreadRef(environmentId, t.id)) === activeRouteThreadKey,
    );

  return (
    <BotBookmarkChip
      hostLabel={remote ? (environment?.label ?? environmentId) : null}
      bot={bot}
      environmentId={environmentId}
      position={position}
      now={now}
      threads={threads}
      activeThreads={activeThreads}
      settledThreads={settledThreads}
      attentionCount={attentionCount}
      unreadCount={unreadCount}
      working={working}
      isBotActive={isBotActive}
      activeRouteThreadKey={activeRouteThreadKey}
      canOperate={actions.canOperate}
      onOpenThread={openThread}
      onStartConversation={() => {
        if (isMobile) setOpenMobile(false);
        void actions.startConversation(bot);
      }}
      onOpenSettings={() => {
        if (isMobile) setOpenMobile(false);
        requestBotPage(bot.id, "settings");
        actions.openThread(bot.homeThreadId);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        openBotContextMenu(
          bot,
          directThreadId,
          { x: event.clientX, y: event.clientY },
          contextMenuSourceOf(event),
        );
      }}
    />
  );
}

function BotBookmarkChip(props: {
  readonly hostLabel: string | null;
  readonly bot: Bot;
  readonly environmentId: EnvironmentId;
  readonly position: "top" | "bottom";
  readonly now: string;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly activeThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly settledThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly attentionCount: number;
  readonly unreadCount: number;
  readonly working: boolean;
  readonly isBotActive: boolean;
  readonly activeRouteThreadKey: string | null;
  readonly canOperate: boolean;
  readonly onOpenThread: (threadId: ThreadId) => void;
  readonly onStartConversation: () => void;
  readonly onOpenSettings: () => void;
  readonly onContextMenu: (event: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  const {
    bot,
    environmentId,
    position,
    now,
    threads,
    activeThreads,
    settledThreads,
    attentionCount,
    unreadCount,
    working,
    isBotActive,
    activeRouteThreadKey,
    canOperate,
    onOpenThread,
    onStartConversation,
    onOpenSettings,
    onContextMenu,
  } = props;
  const gt = useGT();
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const prevCountsRef = useRef<{ attention: number; unread: number } | null>(null);
  const [pulse, setPulse] = useState<{ kind: "warning" | "unread"; seq: number } | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Trigger a finite directional nudge and scroll the chip into view when a new bot notification arrives.
  useEffect(() => {
    const prev = prevCountsRef.current;
    prevCountsRef.current = { attention: attentionCount, unread: unreadCount };
    if (prev === null) return;
    if (attentionCount > prev.attention) {
      setPulse((current) => ({ kind: "warning", seq: (current?.seq ?? 0) + 1 }));
      buttonRef.current?.scrollIntoView({
        behavior: "smooth",
        inline: "nearest",
        block: "nearest",
      });
    } else if (unreadCount > prev.unread) {
      setPulse((current) => ({ kind: "unread", seq: (current?.seq ?? 0) + 1 }));
      buttonRef.current?.scrollIntoView({
        behavior: "smooth",
        inline: "nearest",
        block: "nearest",
      });
    }
  }, [attentionCount, unreadCount]);

  const { setNodeRef, setActivatorNodeRef, listeners, transform, transition, isDragging } =
    useSortable({ id: environmentId + ":" + bot.id });
  return (
    <div
      ref={setNodeRef}
      className={cn(
        "group/bot-tab relative flex shrink-0 items-center",
        isDragging && "z-10 bg-sidebar shadow-sm",
      )}
      style={{ transform: transform ? `translate3d(${transform.x}px,0,0)` : undefined, transition }}
    >
      <span
        ref={setActivatorNodeRef}
        {...listeners}
        aria-hidden
        className="flex h-7 w-3 touch-none cursor-grab items-center text-sidebar-muted-foreground opacity-50 group-hover/bot-tab:opacity-100 active:cursor-grabbing"
      >
        <GripVerticalIcon className="size-3" />
      </span>
      <Menu
        onOpenChange={(open) => {
          if (open && threads.length === 1) onOpenThread(threads[0]!.id);
        }}
      >
        <MenuTrigger
          render={
            <button
              ref={buttonRef}
              key={pulse ? `${bot.id}:${pulse.seq}` : bot.id}
              type="button"
              aria-current={isBotActive ? "true" : undefined}
              data-setting-menu=""
              data-bot-notify-pulse={
                pulse && (attentionCount > 0 || unreadCount > 0) ? pulse.kind : undefined
              }
              onContextMenu={onContextMenu}
              className={cn(
                "flex h-7 max-w-48 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-transparent px-2 text-xs text-sidebar-foreground transition-colors hover:bg-sidebar-row-hover data-popup-open:bg-sidebar-row-active",
                isBotActive
                  ? "border-info/70 bg-info/20 font-semibold text-sidebar-foreground hover:bg-info/25 data-popup-open:bg-info/20"
                  : attentionCount > 0
                    ? "border-warning/50 bg-warning/15 font-medium text-foreground hover:bg-warning/20"
                    : unreadCount > 0
                      ? "border-primary/40 bg-primary/10 font-medium text-foreground hover:bg-primary/15"
                      : undefined,
              )}
            >
              <BotAvatar environmentId={environmentId} bot={bot} className="size-3.5 shrink-0" />
              <span className="min-w-0 truncate">{bot.name}</span>
              {props.hostLabel ? (
                <span className="max-w-24 truncate text-2xs text-sidebar-muted-foreground">
                  {props.hostLabel}
                </span>
              ) : null}
              {attentionCount > 0 ? (
                <span
                  className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-warning px-1 text-2xs font-semibold tabular-nums text-warning-foreground"
                  aria-label={gt`Needs attention`}
                >
                  {attentionCount}
                </span>
              ) : unreadCount > 0 ? (
                <span
                  className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-2xs font-semibold tabular-nums text-primary-foreground"
                  aria-label={gt`Unread`}
                >
                  {unreadCount}
                </span>
              ) : working ? (
                <span className="size-1.5 shrink-0 rounded-full bg-info" aria-label={gt`Working`} />
              ) : threads.length >= 2 ? (
                <span className="text-2xs tabular-nums text-sidebar-muted-foreground">
                  {threads.length}
                </span>
              ) : null}
              <ChevronDownIcon
                className="size-3 shrink-0 text-sidebar-muted-foreground"
                aria-hidden
              />
            </button>
          }
        />
        <MenuPopup
          side={position === "top" ? "bottom" : "top"}
          align="start"
          className="min-w-56 max-w-80"
        >
          <MenuGroup>
            <MenuGroupLabel>{bot.name}</MenuGroupLabel>
            {threads.length === 0 ? (
              <MenuItem onClick={() => onOpenThread(bot.homeThreadId)}>
                <span className="min-w-0 flex-1 truncate">{bot.name}</span>
                {activeRouteThreadKey ===
                scopedThreadKey(scopeThreadRef(environmentId, bot.homeThreadId)) ? (
                  <CheckIcon className="size-3.5 shrink-0" aria-hidden />
                ) : null}
              </MenuItem>
            ) : (
              <>
                {activeThreads.map((thread) => {
                  const threadKey = scopedThreadKey(scopeThreadRef(environmentId, thread.id));
                  const isCurrent = activeRouteThreadKey === threadKey;
                  const reason = threadAttention(thread, now);
                  const threadActivity = botActivity([thread]);
                  const isUnread =
                    reason === null && threadActivity === null && hasUnseenCompletion(thread);
                  return (
                    <MenuItem key={thread.id} onClick={() => onOpenThread(thread.id)}>
                      <span
                        className={cn(
                          "min-w-0 flex-1 truncate",
                          (reason !== null || isUnread) && "font-medium",
                        )}
                      >
                        {thread.title.trim() || bot.name}
                      </span>
                      {reason === "approval" ? (
                        <span className="shrink-0 text-2xs font-medium text-warning">
                          {gt`Approval`}
                        </span>
                      ) : reason === "question" ? (
                        <span className="shrink-0 text-2xs font-medium text-warning">
                          {gt`Question`}
                        </span>
                      ) : reason === "failed" ? (
                        <span className="shrink-0 text-2xs font-medium text-destructive">
                          {gt`Failed`}
                        </span>
                      ) : threadActivity === "working" ? (
                        <span className="shrink-0 text-2xs text-info">{gt`Working`}</span>
                      ) : isUnread ? (
                        <span
                          className="size-2 shrink-0 rounded-full bg-primary"
                          aria-label={gt`Unread`}
                        />
                      ) : null}
                      {isCurrent ? <CheckIcon className="size-3.5 shrink-0" aria-hidden /> : null}
                    </MenuItem>
                  );
                })}
                {settledThreads.length > 0 ? (
                  <>
                    {activeThreads.length > 0 ? <MenuSeparator /> : null}
                    <MenuGroupLabel>{gt({ context: "sidebar section" })`Settled`}</MenuGroupLabel>
                    {settledThreads.map((thread) => {
                      const threadKey = scopedThreadKey(scopeThreadRef(environmentId, thread.id));
                      const isCurrent = activeRouteThreadKey === threadKey;
                      return (
                        <MenuItem key={thread.id} onClick={() => onOpenThread(thread.id)}>
                          <span className="min-w-0 flex-1 truncate text-muted-foreground">
                            {thread.title.trim() || bot.name}
                          </span>
                          {isCurrent ? (
                            <CheckIcon className="size-3.5 shrink-0" aria-hidden />
                          ) : null}
                        </MenuItem>
                      );
                    })}
                  </>
                ) : null}
              </>
            )}
          </MenuGroup>
          <MenuSeparator />
          {isSetupGuide(bot) ? <GuideHostMenu inline /> : null}
          <MenuItem disabled={!canOperate} onClick={onStartConversation}>
            <PlusIcon className="size-3.5 shrink-0" aria-hidden />
            <T>New conversation</T>
          </MenuItem>
          <MenuItem onClick={onOpenSettings}>
            <SettingsIcon className="size-3.5 shrink-0" aria-hidden />
            <T>Bot settings</T>
          </MenuItem>
        </MenuPopup>
      </Menu>
    </div>
  );
}
