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
import {
  botThreadToOpen,
  threadAttention,
  toggleBotPin,
} from "@t3tools/client-runtime/state/thread-list";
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
import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";

import { contextMenuSourceOf } from "~/contextMenuSource";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useNowMinute } from "~/hooks/useNowMinute";
import { getClientSettings } from "~/hooks/useSettings";
import { useShownThreadRouteTarget } from "~/hooks/useShownThreadRouteTarget";
import { cn } from "~/lib/utils";
import { requestWorkspaceContentFocus } from "~/lib/workspaceFocus";
import { readLocalApi } from "~/localApi";
import { getPaneDragState } from "~/panes/paneDrag";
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
import { ExternalBotChips, ExternalBotsMenu } from "../bots/ExternalBots";
import { useExternalBotList } from "../bots/useExternalBotList";
import {
  openBotIconDialog,
  openDeleteBotDialog,
  openEditBotDialog,
  openNewBotDialog,
  openNewBotFromBotDialog,
} from "../bots/BotDialogs";
import { BOT_MENU_PAGES, useBotActions } from "../bots/useBotActions";
import { useBotCopy } from "../bots/useBotCopy";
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
import { BotThreadDropLine, botThreadRowProps, useBotThreadDrag } from "./botThreadDrag";
import { isAppModalPage } from "./mainAppLocation";
import {
  botActivity,
  BotDisplayLayoutMenu,
  GuideHostMenu,
  useBotNavigation,
  useSidebarBotData,
} from "./SidebarBotsSection";

const botPinSchema = Schema.Array(Schema.String);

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
    const moved = next.values();
    const merged = order.map((key) => (visible.has(key) ? moved.next().value! : key));
    setOrder([...merged, ...moved]);
  };
  const hasExternalBots = useExternalBotList().added.length > 0;
  const hasAnyBots = ids.length > 0 || hasExternalBots;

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
        className="flex min-w-0 items-center gap-1 overflow-x-auto overflow-y-hidden py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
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
            <ExternalBotChips
              onOpen={() => {
                if (isMobile) setOpenMobile(false);
              }}
            />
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
      {hasAnyBots ? (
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
      ) : null}
      <div className="ms-auto flex shrink-0 items-center gap-0.5 border-l border-sidebar-border/60 pl-1.5">
        <ExternalBotsMenu
          side={position === "top" ? "bottom" : "top"}
          onOpen={() => {
            if (isMobile) setOpenMobile(false);
          }}
        />
        <BotDisplayLayoutMenu side={position === "top" ? "bottom" : "top"} />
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
  const botCopy = useBotCopy(environmentId);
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
            ...botCopy.items,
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
        case "copy-bot-info":
        case "copy-bot-id":
          botCopy.copy(bot, clicked.value);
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
          actions.openSettings(bot.id, BOT_MENU_PAGES[clicked.value]);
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
  const unreadCount = activeThreads.filter(
    (t) => !needsAttention.has(t) && !threadRuntimeIsActive(t.runtime) && hasUnseenCompletion(t),
  ).length;
  const working = threads.some(
    (t) => threadRuntimeIsActive(t.runtime) && !t.hasPendingUserInput && !t.hasPendingApprovals,
  );
  const directThreadId = botThreadToOpen(threads, now)?.id ?? bot.homeThreadId;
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
      directThreadId={directThreadId}
      canDrag={!isMobile}
      onOpenThread={openThread}
      onStartConversation={() => {
        if (isMobile) setOpenMobile(false);
        void actions.startConversation(bot);
      }}
      onOpenSettings={() => {
        if (isMobile) setOpenMobile(false);
        actions.openSettings(bot.id);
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
  /** タブのクリックで開く会話。 */
  readonly directThreadId: ThreadId;
  readonly canDrag: boolean;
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
    directThreadId,
    canDrag,
    onOpenThread,
    onStartConversation,
    onOpenSettings,
    onContextMenu,
  } = props;
  const gt = useGT();
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const prevCountsRef = useRef<{ attention: number; unread: number } | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 新着が増えたら、タブの DOM でアニメーションを流し直して見える位置へ寄せる。
  useEffect(() => {
    const prev = prevCountsRef.current;
    prevCountsRef.current = { attention: attentionCount, unread: unreadCount };
    const button = buttonRef.current;
    if (!button) return;
    if (attentionCount === 0 && unreadCount === 0) {
      button.removeAttribute("data-bot-notify-pulse");
    }
    if (prev === null) return;
    const kind =
      attentionCount > prev.attention ? "warning" : unreadCount > prev.unread ? "unread" : null;
    if (kind === null) return;
    // 属性を付け直して、アニメーションを最初から流す。ボタンを作り直すとホバーで開かなくなる。
    button.removeAttribute("data-bot-notify-pulse");
    void button.offsetWidth;
    button.setAttribute("data-bot-notify-pulse", kind);
    button.scrollIntoView({ behavior: "smooth", inline: "nearest", block: "nearest" });
  }, [attentionCount, unreadCount]);

  const { setNodeRef, setActivatorNodeRef, listeners, transform, transition, isDragging, active } =
    useSortable({ id: environmentId + ":" + bot.id });

  const [menuOpen, setMenuOpen] = useState(false);
  const [openedByHover, setOpenedByHover] = useState(false);
  const [settledExpanded, setSettledExpanded] = useState(false);
  const focusBeforeHoverRef = useRef<Element | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const touchRef = useRef(false);
  const threadDraggingRef = useRef(false);
  // 右クリックのあともマウスはタブの上に残るので、右クリックメニューに一覧を重ねない。
  const hoverHeldRef = useRef(false);
  const openedByClickRef = useRef(false);
  const threadDrag = useBotThreadDrag(environmentId);
  const closeMenu = () => {
    openedByClickRef.current = false;
    setMenuOpen(false);
  };

  const startThreadDrag = (
    event: ReactPointerEvent<HTMLElement>,
    threadId: ThreadId,
    label: string,
    ordered?: ReadonlyArray<EnvironmentThreadShell>,
  ) => {
    if (!canDrag) return;
    threadDrag.start(event, scopeThreadRef(environmentId, threadId), label, {
      ...(canOperate && ordered ? { ordered } : {}),
      onStart: () => {
        threadDraggingRef.current = true;
        if (!ordered) closeMenu();
      },
      onMove: ({ x, y }) => {
        const rect = popupRef.current?.getBoundingClientRect();
        if (!rect) return;
        // この余白より外ならペインへのドラッグなので、隠さないよう一覧を閉じる。
        const margin = 24;
        if (
          x < rect.left - margin ||
          x > rect.right + margin ||
          y < rect.top - margin ||
          y > rect.bottom + margin
        ) {
          closeMenu();
        }
      },
      onEnd: (outcome) => {
        threadDraggingRef.current = false;
        if (outcome !== "reordered") closeMenu();
      },
    });
  };
  // 開いている会話は、折りたたんでいても見えるように残す。
  const visibleSettledThreads = settledExpanded
    ? settledThreads
    : settledThreads.filter(
        (thread) =>
          threadAttention(thread, now) !== null ||
          scopedThreadKey(scopeThreadRef(environmentId, thread.id)) === activeRouteThreadKey,
      );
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
        modal={false}
        open={menuOpen}
        onOpenChange={(open, details) => {
          // 断るときは必ず cancel する。しないと Base UI が開いたつもりになり、以後ホバーで開かない。
          if (threadDraggingRef.current) return details.cancel();
          if (details.reason === "trigger-press") {
            // マウスのクリックは会話を開く。指ではホバーできないので、タップで一覧を出す。
            if (!touchRef.current) return details.cancel();
            if (open && threads.length === 1) onOpenThread(directThreadId);
          }
          // クリックで開いた会話の入力欄にフォーカスが移っても、一覧は残す。
          if (!open && details.reason === "focus-out" && openedByClickRef.current) {
            return details.cancel();
          }
          if (open && details.reason === "trigger-hover") {
            // ドラッグ中に通りかかったタブの一覧は、落とし先を隠してしまう。
            if (hoverHeldRef.current || active !== null || getPaneDragState() !== null) {
              return details.cancel();
            }
            focusBeforeHoverRef.current = document.activeElement;
          }
          if (open) setOpenedByHover(details.reason === "trigger-hover");
          if (!open) openedByClickRef.current = false;
          setMenuOpen(open);
        }}
        onOpenChangeComplete={(open) => {
          if (!open) setSettledExpanded(false);
          // 行の上を通るとフォーカスが移り、閉じるとその行ごと消える。
          const before = focusBeforeHoverRef.current;
          const focused = document.activeElement;
          const lost = focused === document.body || popupRef.current?.contains(focused);
          if (open || !openedByHover || !lost) return;
          if (before instanceof HTMLElement) before.focus({ preventScroll: true });
          // クリックで開いた一覧は戻し先を持たないので、開いた会話へ戻す。
          else requestWorkspaceContentFocus();
        }}
      >
        <MenuTrigger
          openOnHover
          delay={120}
          closeDelay={150}
          render={
            <button
              ref={buttonRef}
              type="button"
              aria-current={isBotActive ? "true" : undefined}
              data-setting-menu=""
              onPointerDown={(event) => {
                touchRef.current = event.pointerType === "touch";
                startThreadDrag(event, directThreadId, bot.name);
              }}
              onPointerEnter={() => {
                hoverHeldRef.current = false;
              }}
              onKeyDown={() => {
                touchRef.current = false;
              }}
              onClick={(event) => {
                if (touchRef.current) return;
                onOpenThread(directThreadId);
                // キーボードの Enter は会話を開くだけにする。
                if (event.detail === 0) return closeMenu();
                // ホバーで開かないときも一覧へ行けるように、クリックでも開く。もう一度で閉じる。
                const close = menuOpen && openedByClickRef.current;
                openedByClickRef.current = !close;
                // 閉じた直後にマウスが少し動いても、ホバーで開き直さない。
                hoverHeldRef.current = close;
                focusBeforeHoverRef.current = null;
                setOpenedByHover(true);
                setMenuOpen(!close);
              }}
              onContextMenu={(event) => {
                hoverHeldRef.current = true;
                closeMenu();
                onContextMenu(event);
              }}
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
              ) : activeThreads.length >= 2 ? (
                <span className="text-2xs tabular-nums text-sidebar-muted-foreground">
                  {activeThreads.length}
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
          ref={popupRef}
          // 入力中にタブの上を通っても、入力欄からフォーカスを奪わない。
          {...(openedByHover ? { initialFocus: false, finalFocus: false } : {})}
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
                  const threadRef = scopeThreadRef(environmentId, thread.id);
                  const threadKey = scopedThreadKey(threadRef);
                  const title = thread.title.trim() || bot.name;
                  const isCurrent = activeRouteThreadKey === threadKey;
                  const reason = threadAttention(thread, now);
                  const threadActivity = botActivity([thread]);
                  const isUnread =
                    reason === null && threadActivity === null && hasUnseenCompletion(thread);
                  return (
                    <div key={thread.id} className="relative" {...botThreadRowProps(threadRef)}>
                      <BotThreadDropLine target={threadDrag.dropTarget} threadRef={threadRef} />
                      <MenuItem
                        onPointerDown={(event) =>
                          startThreadDrag(event, thread.id, title, activeThreads)
                        }
                        onClick={() => onOpenThread(thread.id)}
                      >
                        <span
                          className={cn(
                            "min-w-0 flex-1 truncate",
                            (reason !== null || isUnread) && "font-medium",
                          )}
                        >
                          {title}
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
                    </div>
                  );
                })}
                {settledThreads.length > 0 ? (
                  <>
                    {activeThreads.length > 0 ? <MenuSeparator /> : null}
                    <MenuItem
                      closeOnClick={false}
                      aria-expanded={settledExpanded}
                      onClick={() => setSettledExpanded((expanded) => !expanded)}
                    >
                      <ChevronDownIcon
                        className={cn(
                          "size-3 shrink-0 text-muted-foreground transition-transform",
                          !settledExpanded && "-rotate-90",
                        )}
                        aria-hidden
                      />
                      <span className="min-w-0 truncate text-muted-foreground">
                        {gt({ context: "sidebar section" })`Settled`}
                      </span>
                      <span className="text-2xs tabular-nums text-muted-foreground">
                        {settledThreads.length}
                      </span>
                    </MenuItem>
                    {visibleSettledThreads.map((thread) => {
                      const threadKey = scopedThreadKey(scopeThreadRef(environmentId, thread.id));
                      const isCurrent = activeRouteThreadKey === threadKey;
                      return (
                        <MenuItem
                          key={thread.id}
                          onPointerDown={(event) =>
                            startThreadDrag(event, thread.id, thread.title.trim() || bot.name, [])
                          }
                          onClick={() => onOpenThread(thread.id)}
                        >
                          <span className="min-w-0 flex-1 truncate text-muted-foreground">
                            {thread.title.trim() || bot.name}
                          </span>
                          {threadAttention(thread, now) !== null ? (
                            <span className="shrink-0 text-2xs font-medium text-warning">
                              {gt`Needs attention`}
                            </span>
                          ) : null}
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
