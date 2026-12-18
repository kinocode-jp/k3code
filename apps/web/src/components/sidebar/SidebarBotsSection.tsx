import { menuWithSettings, threadSettings } from "~/settingTargets";
import { requestBotPage } from "../bots/BotScreen";
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  threadRuntimeCanArchive,
  threadRuntimeIsActive,
} from "@t3tools/client-runtime/state/models";
import { isAtomCommandInterrupted, settlePromise } from "@t3tools/client-runtime/state/runtime";
import { isShownUnderParent } from "@t3tools/client-runtime/state/threads";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import {
  threadAttention,
  sidebarBots,
  toggleBotPin,
} from "@t3tools/client-runtime/state/thread-list";

import { T, useGT, useMessages } from "gt-react";
import {
  BotIcon,
  ChevronDownIcon,
  Columns2Icon,
  EllipsisIcon,
  LayoutGridIcon,
  PinIcon,
  PlusIcon,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Link, useRouter } from "@tanstack/react-router";
import {
  type Bot,
  type BotId,
  type ContextMenuSource,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";

import { outsideWindow } from "~/popoutLayout";
import { popOutThread, showPopout } from "~/threadPopoutActions";
import { threadPopoutsSupported } from "~/threadPopoutStore";
import { getClientSettings, useClientSettings } from "~/hooks/useSettings";
import { useShownThreadRouteTarget } from "~/hooks/useShownThreadRouteTarget";
import { useThreadActions } from "~/hooks/useThreadActions";
import { contextMenuSourceOf } from "~/contextMenuSource";
import { readLocalApi } from "~/localApi";
import { cn } from "~/lib/utils";
import { requestWorkspaceContentFocus } from "~/lib/workspaceFocus";
import { clearPaneDrag, getPaneDragState, updatePaneDrag } from "~/panes/paneDrag";
import { selectActivePaneLeaf, selectOpenPaneThreadKeys, usePaneStore } from "~/panes/paneStore";
import type { SplitDirection } from "~/panes/paneTree.logic";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { sortActiveThreadsByOrderKey } from "@t3tools/client-runtime/state/thread-sort";
import { useDelegatedUnderParent, useQuietThreadShells } from "~/state/entities";
import { botOfThread, useEnvironmentBots } from "~/state/bots";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { buildThreadRouteParams } from "~/threadRoutes";
import { useThreadSelectionStore } from "~/threadSelectionStore";
import { openDeleteBotDialog, openEditBotDialog, openNewBotDialog } from "../bots/BotDialogs";
import { BotAvatar } from "../bots/BotAvatar";
import { useBotActions } from "../bots/useBotActions";
import { runtimeModeConfig } from "../chat/runtimeModeConfig";
import { Button } from "../ui/button";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { useSidebar } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { isAppModalPage } from "./mainAppLocation";

const botPinSchema = Schema.Array(Schema.String);
const BOTS_EXPANDED_KEY = "t3-sidebar-bots-expanded";
const BOT_DRAG_ACTIVATION_DISTANCE_PX = 6;

const BOT_MENU_PAGES = {
  "page:settings": "settings",
  "page:history": "history",
  "page:automations": "automations",
  "page:memory": "memory",
} as const;

function startBotThreadPaneDrag(
  event: ReactPointerEvent<HTMLElement>,
  threadRef: ScopedThreadRef,
  label: string,
  registerCleanup: (cleanup: (() => void) | null) => void,
): void {
  if (!event.isPrimary || event.button !== 0) return;

  const pointerId = event.pointerId;
  const startX = event.clientX;
  const startY = event.clientY;
  let dragging = false;
  let cleanedUp = false;
  let cleanupClickSuppression: (() => void) | null = null;

  const syncRegisteredCleanup = () => {
    registerCleanup(cleanedUp && cleanupClickSuppression === null ? null : teardown);
  };

  const suppressPendingClick = (afterPointerUp: boolean) => {
    cleanupClickSuppression?.();
    let timeoutId: number | null = null;
    const clear = () => {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
        timeoutId = null;
      }
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("pointerdown", clear, true);
      window.removeEventListener("pointerup", onReleased, true);
      window.removeEventListener("pointercancel", clear, true);
      window.removeEventListener("keydown", clear, true);
      window.removeEventListener("blur", clear);
      document.removeEventListener("visibilitychange", clear);
      if (cleanupClickSuppression === clear) {
        cleanupClickSuppression = null;
      }
      syncRegisteredCleanup();
    };
    const onClick = (clickEvent: MouseEvent) => {
      clickEvent.preventDefault();
      clickEvent.stopPropagation();
      clear();
    };
    const onReleased = () => {
      if (timeoutId !== null) return;
      timeoutId = window.setTimeout(clear, 0);
    };
    cleanupClickSuppression = clear;
    syncRegisteredCleanup();
    window.addEventListener("click", onClick, true);
    window.addEventListener("pointerdown", clear, true);
    window.addEventListener("pointercancel", clear, true);
    window.addEventListener("keydown", clear, true);
    window.addEventListener("blur", clear);
    document.addEventListener("visibilitychange", clear);
    if (afterPointerUp) {
      timeoutId = window.setTimeout(clear, 0);
    } else {
      window.addEventListener("pointerup", onReleased, true);
    }
  };

  const clearSelectionDuringDrag = () => {
    if (dragging) {
      window.getSelection()?.removeAllRanges();
    }
  };

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    window.removeEventListener("pointermove", onPointerMove, true);
    window.removeEventListener("pointerup", onPointerUp, true);
    window.removeEventListener("pointercancel", onPointerCancel, true);
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("blur", onAbort);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    document.removeEventListener("selectionchange", clearSelectionDuringDrag);
    syncRegisteredCleanup();
  };

  const abort = (suppressClick: boolean) => {
    const wasDragging = dragging;
    cleanup();
    if (wasDragging) {
      clearPaneDrag();
      if (suppressClick) {
        suppressPendingClick(false);
      }
    }
  };

  const teardown = () => {
    abort(false);
    cleanupClickSuppression?.();
  };

  const onPointerMove = (moveEvent: PointerEvent) => {
    if (moveEvent.pointerId !== pointerId) return;
    if ((moveEvent.buttons & 1) === 0) {
      abort(false);
      return;
    }
    const dx = moveEvent.clientX - startX;
    const dy = moveEvent.clientY - startY;
    if (!dragging) {
      if (Math.hypot(dx, dy) < BOT_DRAG_ACTIVATION_DISTANCE_PX) return;
      dragging = true;
      window.getSelection()?.removeAllRanges();
      document.addEventListener("selectionchange", clearSelectionDuringDrag);
    }
    moveEvent.preventDefault();
    updatePaneDrag({
      source: { kind: "target", target: { kind: "server", threadRef } },
      label,
      point: { x: moveEvent.clientX, y: moveEvent.clientY },
      showGhost: true,
    });
  };

  const onPointerUp = (upEvent: PointerEvent) => {
    if (upEvent.pointerId !== pointerId) return;
    const wasDragging = dragging;
    cleanup();
    if (!wasDragging) return;
    suppressPendingClick(true);
    const current = getPaneDragState();
    clearPaneDrag();
    if (
      threadPopoutsSupported &&
      getClientSettings().threadPopoutWindowsEnabled &&
      outsideWindow({ x: upEvent.clientX, y: upEvent.clientY })
    ) {
      showPopout({ kind: "project", threadRef }, upEvent);
      return;
    }
    if (current?.preview) {
      usePaneStore.getState().dropOnPane({
        source: { kind: "target", target: { kind: "server", threadRef } },
        targetPaneId: current.preview.targetPaneId,
        position: current.preview.position,
      });
      requestWorkspaceContentFocus();
    }
  };

  const onPointerCancel = (cancelEvent: PointerEvent) => {
    if (cancelEvent.pointerId !== pointerId) return;
    abort(false);
  };

  const onKeyDown = (keyEvent: KeyboardEvent) => {
    if (keyEvent.key !== "Escape") return;
    if (dragging) keyEvent.preventDefault();
    abort(true);
  };

  const onAbort = () => abort(false);
  const onVisibilityChange = () => {
    if (document.hidden) abort(false);
  };

  registerCleanup(teardown);
  window.addEventListener("pointermove", onPointerMove, true);
  window.addEventListener("pointerup", onPointerUp, true);
  window.addEventListener("pointercancel", onPointerCancel, true);
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("blur", onAbort);
  document.addEventListener("visibilitychange", onVisibilityChange);
}

function readExpanded(): boolean {
  try {
    return window.localStorage.getItem(BOTS_EXPANDED_KEY) !== "false";
  } catch {
    return true;
  }
}

/** What a bot is doing right now, read from all of its conversations at once. */
function botActivity(threads: ReadonlyArray<EnvironmentThreadShell>): "waiting" | "working" | null {
  if (threads.some((thread) => thread.hasPendingApprovals || thread.hasPendingUserInput)) {
    return "waiting";
  }
  return threads.some((thread) => threadRuntimeIsActive(thread.runtime)) ? "working" : null;
}

/**
 * A bot is a thread tagged `bot:<id>`. Its home thread opens its chat; its other conversations
 * list beneath it, so one bot's work stays together without a second conversation model.
 */
export function SidebarBotsSection({
  now,
  scopedProjectKeys,
}: {
  readonly now: string;
  readonly scopedProjectKeys: ReadonlySet<string> | null;
}) {
  const [pins, setPins] = useLocalStorage("k3code:sidebar:bot-pins", [], botPinSchema);
  const gt = useGT();
  const resolve = useMessages();
  const router = useRouter();
  const { isMobile, setOpenMobile } = useSidebar();
  const { shownTarget: routeTarget } = useShownThreadRouteTarget();
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  const { bots } = useEnvironmentBots(environmentId);
  const actions = useBotActions(environmentId);
  const { settleThread, unsettleThread, archiveThread } = useThreadActions();
  const confirmThreadArchive = useClientSettings((s) => s.confirmThreadArchive);
  const shells = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const openPaneThreadKeys = usePaneStore(selectOpenPaneThreadKeys);
  const isActivePaneEmptyInStore = usePaneStore(
    (state) => state.root.kind === "split" && selectActivePaneLeaf(state)?.target === null,
  );

  const [inbox, setInbox] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [history, setHistory] = useState<BotId | null>(null);
  const [expanded, setExpanded] = useState(readExpanded);
  const [expandedSettledBotIds, setExpandedSettledBotIds] = useState<ReadonlySet<BotId>>(
    () => new Set(),
  );
  const [menuTarget, setMenuTarget] = useState<
    | { readonly kind: "bot"; readonly botId: BotId }
    | { readonly kind: "thread"; readonly threadId: ThreadId }
    | null
  >(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- aborts any in-flight bot row pane drag if the sidebar section unmounts
  useEffect(() => () => dragCleanupRef.current?.(), []);

  if (environmentId === null) return null;

  const isActivePaneEmpty = !isMobile && isActivePaneEmptyInStore;
  const activeRouteThreadKey =
    !isActivePaneEmpty && routeTarget?.kind === "server"
      ? scopedThreadKey(routeTarget.threadRef)
      : null;

  const clearThreadMultiSelection = () => {
    if (useThreadSelectionStore.getState().selectedThreadKeys.size > 0) {
      useThreadSelectionStore.getState().clearSelection();
    }
  };

  const openBotThreadInSplit = (threadRef: ScopedThreadRef, direction: SplitDirection) => {
    clearThreadMultiSelection();
    if (isMobile) {
      setOpenMobile(false);
    }
    usePaneStore.getState().openTargetInSplit({ kind: "server", threadRef }, direction);
    requestWorkspaceContentFocus();
    if (routeTarget === null || isAppModalPage(router.state.location.pathname)) {
      void router.navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(threadRef),
      });
    }
  };

  const handleBotThreadClick = (
    event: ReactMouseEvent<HTMLAnchorElement>,
    threadId: ThreadId,
    host = environmentId,
  ) => {
    if (event.defaultPrevented || event.button !== 0) return;
    const threadRef = scopeThreadRef(host, threadId);
    if (!isMobile && event.altKey) {
      event.preventDefault();
      openBotThreadInSplit(threadRef, event.shiftKey ? "vertical" : "horizontal");
      return;
    }
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    clearThreadMultiSelection();
    if (isMobile) {
      setOpenMobile(false);
      return;
    }
    const modalOpen = isAppModalPage(router.state.location.pathname);
    const isSameRouteTarget =
      routeTarget?.kind === "server" &&
      scopedThreadKey(routeTarget.threadRef) === scopedThreadKey(threadRef);
    if (!modalOpen && isSameRouteTarget) {
      event.preventDefault();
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
  };

  const handleBotThreadAuxClick = (
    event: ReactMouseEvent<HTMLAnchorElement>,
    threadId: ThreadId,
  ) => {
    if (event.button !== 1 || isMobile) return;
    event.preventDefault();
    openBotThreadInSplit(
      scopeThreadRef(environmentId, threadId),
      event.shiftKey ? "vertical" : "horizontal",
    );
  };

  const handleBotThreadPointerDown = (
    event: ReactPointerEvent<HTMLAnchorElement>,
    threadRef: ScopedThreadRef,
    label: string,
  ) => {
    if (isMobile) return;
    dragCleanupRef.current?.();
    startBotThreadPaneDrag(event, threadRef, label, (cleanup) => {
      dragCleanupRef.current = cleanup;
    });
  };

  const attention: EnvironmentThreadShell[] = [];
  const threadsByBotId = new Map<string, Array<EnvironmentThreadShell>>();
  for (const thread of shells) {
    if (thread.archivedAt !== null) continue;
    if (
      isShownUnderParent(
        { environmentId: thread.environmentId, threadId: thread.id },
        thread.lineage,
        delegatedUnderParent,
      )
    ) {
      continue;
    }
    if (
      (!scopedProjectKeys ||
        scopedProjectKeys.has(thread.environmentId + ":" + thread.projectId)) &&
      threadAttention(thread, now)
    )
      attention.push(thread);
    if (thread.environmentId !== environmentId) continue;
    const bot = botOfThread(bots, thread);
    if (bot === null) continue;
    const threads = threadsByBotId.get(bot.id);
    if (threads === undefined) threadsByBotId.set(bot.id, [thread]);
    else threads.push(thread);
  }

  const needsAttention = new Set(attention);
  const visibleBots = sidebarBots(bots, threadsByBotId, pins, environmentId, showAll);
  const toggle = () => {
    const next = !expanded;
    setExpanded(next);
    try {
      window.localStorage.setItem(BOTS_EXPANDED_KEY, String(next));
    } catch {
      // A blocked localStorage still toggles this session.
    }
  };

  const toggleBotSettled = (botId: BotId) => {
    setExpandedSettledBotIds((current) => {
      const next = new Set(current);
      if (next.has(botId)) next.delete(botId);
      else next.add(botId);
      return next;
    });
  };

  const botRow = (bot: Bot) => {
    const threads = threadsByBotId.get(bot.id) ?? [];
    const pinKey = environmentId + ":" + bot.id;
    const pinned = pins.includes(pinKey);
    const hasHistory = threads.some((t) => t.id !== bot.homeThreadId);
    const count = threads.filter((t) => needsAttention.has(t)).length;
    const others = sortActiveThreadsByOrderKey(
      history === bot.id ? threads.filter((thread) => thread.id !== bot.homeThreadId) : [],
    );
    const activeOthers = others.filter((thread) => thread.settledOverride !== "settled");
    const settledOthers = others.filter((thread) => thread.settledOverride === "settled");
    const settledExpanded = expandedSettledBotIds.has(bot.id);
    const visibleSettledOthers = settledExpanded
      ? settledOthers
      : settledOthers.filter(
          (thread) =>
            scopedThreadKey(scopeThreadRef(environmentId, thread.id)) === activeRouteThreadKey,
        );
    const activity = threads.some(
      (t) => threadRuntimeIsActive(t.runtime) && !t.hasPendingUserInput && !t.hasPendingApprovals,
    );
    const menuOpen = menuTarget?.kind === "bot" && menuTarget.botId === bot.id;
    const homeThreadRef = scopeThreadRef(environmentId, bot.homeThreadId);
    const homeThreadKey = scopedThreadKey(homeThreadRef);
    const isHomeActive = activeRouteThreadKey === homeThreadKey;
    const isHomeOpenInOtherPane =
      !isMobile && !isHomeActive && openPaneThreadKeys.has(homeThreadKey);

    const openBotMenu = (position: { x: number; y: number }, source: ContextMenuSource) => {
      void (async () => {
        const api = readLocalApi();
        if (!api) return;
        setMenuTarget({ kind: "bot", botId: bot.id });
        const clicked = await settlePromise(() =>
          menuWithSettings(
            api.contextMenu,
            ["bots", "scheduled-tasks", "thread-popout-windows"],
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
                  { id: "edit" as const, label: gt`Edit bot`, disabled: !actions.canOperate },
                ],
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
            position,
            source,
          ),
        );
        setMenuTarget(null);
        if (clicked._tag === "Failure") return;
        switch (clicked.value) {
          case "popout-bot":
            popOutThread(homeThreadRef, true);
            break;
          case "split-right":
            openBotThreadInSplit(homeThreadRef, "horizontal");
            break;
          case "split-down":
            openBotThreadInSplit(homeThreadRef, "vertical");
            break;
          case "new-conversation":
            if (isMobile) setOpenMobile(false);
            void actions.startConversation(bot);
            break;
          case "pin":
            setPins((keys) => toggleBotPin(keys, pinKey));
            break;
          case "edit":
            openEditBotDialog(environmentId, bot.id);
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

    const handleToggleSettleThread = async (
      threadRef: ScopedThreadRef,
      currentlySettled: boolean,
    ) => {
      const result = currentlySettled
        ? await unsettleThread(threadRef)
        : await settleThread(threadRef);
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        toastManager.add({
          type: "error",
          title: currentlySettled ? gt`Failed to un-settle thread` : gt`Failed to settle thread`,
        });
      }
    };

    const handleArchiveBotThread = async (thread: EnvironmentThreadShell) => {
      if (!threadRuntimeCanArchive(thread.runtime)) return;
      if (confirmThreadArchive) {
        const api = readLocalApi();
        if (!api) return;
        const confirmed = await api.dialogs.confirm(
          gt`Archive thread "${{ title: thread.title }}"?`,
        );
        if (!confirmed) return;
      }
      const result = await archiveThread(scopeThreadRef(environmentId, thread.id));
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        toastManager.add({
          type: "error",
          title: gt`Failed to archive thread`,
        });
      }
    };

    const renderOtherThread = (thread: EnvironmentThreadShell) => {
      const threadRef = scopeThreadRef(environmentId, thread.id);
      const threadKey = scopedThreadKey(threadRef);
      const isThreadActive = activeRouteThreadKey === threadKey;
      const isThreadOpenInOtherPane =
        !isMobile && !isThreadActive && openPaneThreadKeys.has(threadKey);
      const isThreadSettled = thread.settledOverride === "settled";
      const canArchiveThread = threadRuntimeCanArchive(thread.runtime);
      const threadMenuOpen = menuTarget?.kind === "thread" && menuTarget.threadId === thread.id;
      const threadActivity = botActivity([thread]);
      const openThreadMenu = (position: { x: number; y: number }, source: ContextMenuSource) => {
        void (async () => {
          const api = readLocalApi();
          if (!api) return;
          setMenuTarget({ kind: "thread", threadId: thread.id });
          const clicked = await settlePromise(() =>
            menuWithSettings(api.contextMenu, threadSettings, environmentId)(
              [
                ...(!isMobile
                  ? [
                      {
                        id: "split-right" as const,
                        label: gt`Open in split right`,
                      },
                      {
                        id: "split-down" as const,
                        label: gt`Open in split down`,
                      },
                    ]
                  : []),
                {
                  id: "toggle-settle" as const,
                  label: isThreadSettled ? gt`Un-settle thread` : gt`Settle thread`,
                  disabled: !actions.canOperate,
                  separatorBefore: !isMobile,
                },
                {
                  id: "archive" as const,
                  label: gt`Archive`,
                  destructive: true,
                  disabled: !actions.canOperate || !canArchiveThread,
                },
              ],
              position,
              source,
            ),
          );
          setMenuTarget(null);
          if (clicked._tag === "Failure") return;
          switch (clicked.value) {
            case "split-right":
              openBotThreadInSplit(threadRef, "horizontal");
              break;
            case "split-down":
              openBotThreadInSplit(threadRef, "vertical");
              break;
            case "toggle-settle":
              void handleToggleSettleThread(threadRef, isThreadSettled);
              break;
            case "archive":
              void handleArchiveBotThread(thread);
              break;
          }
        })();
      };
      return (
        <div
          key={thread.id}
          className={cn(
            "group/bot-thread relative flex items-center rounded-md hover:bg-sidebar-row-hover",
            isThreadActive && "bg-sidebar-row-active",
          )}
          data-setting-menu=""
          onContextMenu={(event) => {
            event.preventDefault();
            openThreadMenu({ x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
          }}
        >
          <Link
            to="/$environmentId/$threadId"
            params={buildThreadRouteParams(threadRef)}
            aria-current={isThreadActive ? "page" : undefined}
            draggable={false}
            onPointerDown={(event) =>
              handleBotThreadPointerDown(event, threadRef, thread.title || bot.name)
            }
            onClick={(event) => handleBotThreadClick(event, thread.id)}
            onAuxClick={(event) => handleBotThreadAuxClick(event, thread.id)}
            className={cn(
              "flex min-w-0 flex-1 select-none items-center gap-1.5 rounded-md py-1 ps-5 pe-2 text-2xs text-sidebar-muted-foreground hover:text-sidebar-foreground",
              isThreadSettled && "opacity-70",
              isThreadActive && "text-sidebar-foreground opacity-100",
            )}
          >
            <BotAvatar environmentId={environmentId} bot={bot} className="size-3 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{thread.title}</span>
            {isThreadOpenInOtherPane ? (
              <Columns2Icon
                className="size-3 shrink-0 text-primary/70"
                aria-label={gt`Open in another pane`}
              />
            ) : null}
            {threadActivity !== null ? (
              <span
                role="img"
                aria-label={threadActivity === "waiting" ? gt`Waiting for you` : gt`Working`}
                className={cn(
                  "size-1.5 shrink-0 rounded-full",
                  threadActivity === "waiting" ? "bg-warning" : "bg-info",
                )}
              />
            ) : null}
          </Link>
          <button
            type="button"
            aria-label={gt`Actions for ${{ name: thread.title || bot.name }}`}
            onClick={(event) => {
              const bounds = event.currentTarget.getBoundingClientRect();
              openThreadMenu({ x: bounds.left, y: bounds.bottom }, contextMenuSourceOf(event));
            }}
            className={cn(
              "me-1 inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-muted-foreground hover:text-sidebar-foreground focus-visible:opacity-100",
              threadMenuOpen ? "opacity-100" : "opacity-0 group-hover/bot-thread:opacity-100",
            )}
          >
            <EllipsisIcon className="size-3" aria-hidden />
          </button>
        </div>
      );
    };

    return (
      <li key={bot.id} className="list-none">
        <div
          className={cn(
            "group/bot relative flex items-center rounded-md hover:bg-sidebar-row-hover",
            (isHomeActive ||
              (history !== bot.id &&
                threads.some(
                  (t) =>
                    scopedThreadKey(scopeThreadRef(environmentId, t.id)) === activeRouteThreadKey,
                ))) &&
              "bg-sidebar-row-active",
          )}
          data-setting-menu=""
          onContextMenu={(event) => {
            event.preventDefault();
            openBotMenu({ x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
          }}
        >
          <Link
            to="/$environmentId/$threadId"
            params={buildThreadRouteParams(homeThreadRef)}
            aria-current={isHomeActive ? "page" : undefined}
            draggable={false}
            onPointerDown={(event) => handleBotThreadPointerDown(event, homeThreadRef, bot.name)}
            onClick={(event) => handleBotThreadClick(event, bot.homeThreadId)}
            onAuxClick={(event) => handleBotThreadAuxClick(event, bot.homeThreadId)}
            className="flex min-w-0 flex-1 select-none items-center gap-2 rounded-md px-2 py-1.5 text-xs text-sidebar-foreground"
          >
            <BotAvatar environmentId={environmentId} bot={bot} className="size-3.5 shrink-0" />
            <Tooltip>
              <TooltipTrigger
                delay={150}
                render={<span className="flex min-w-0 flex-1 flex-col" />}
              >
                <span className="truncate font-medium">{bot.name}</span>
              </TooltipTrigger>
              <TooltipPopup side="right" align="start" className="max-w-72 whitespace-normal">
                <span className="block font-medium">{bot.name}</span>
                <span className="block">
                  {bot.modelSelection.model} · {resolve(runtimeModeConfig[bot.runtimeMode].label)}
                </span>
              </TooltipPopup>
            </Tooltip>
            {pinned ? (
              <PinIcon
                className="size-3 shrink-0 text-sidebar-muted-foreground"
                aria-label={gt`Pinned`}
              />
            ) : null}
            {isHomeOpenInOtherPane ? (
              <Columns2Icon
                className="size-3 shrink-0 text-primary/70"
                aria-label={gt`Open in another pane`}
              />
            ) : null}
            {count ? (
              <span className="text-2xs text-warning">
                {gt`Needs attention`} {count}
              </span>
            ) : activity ? (
              <span className="text-2xs text-info">{gt`Working`}</span>
            ) : null}
          </Link>
          {hasHistory ? (
            <button
              type="button"
              className="p-1 text-sidebar-muted-foreground hover:text-sidebar-foreground"
              aria-expanded={history === bot.id}
              aria-label={gt`Run history`}
              onClick={() => setHistory(history === bot.id ? null : bot.id)}
            >
              <ChevronDownIcon className={cn("size-3", history !== bot.id && "-rotate-90")} />
            </button>
          ) : null}
          <button
            type="button"
            aria-label={gt`Actions for ${{ name: bot.name }}`}
            onClick={(event) => {
              const bounds = event.currentTarget.getBoundingClientRect();
              openBotMenu({ x: bounds.left, y: bounds.bottom }, contextMenuSourceOf(event));
            }}
            className={cn(
              "me-1 inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-muted-foreground hover:text-sidebar-foreground focus-visible:opacity-100",
              menuOpen ? "opacity-100" : "opacity-0 group-hover/bot:opacity-100",
            )}
          >
            <EllipsisIcon className="size-3.5" aria-hidden />
          </button>
        </div>
        {activeOthers.map(renderOtherThread)}
        {settledOthers.length > 0 ? (
          <>
            <button
              type="button"
              aria-expanded={settledExpanded}
              onClick={() => toggleBotSettled(bot.id)}
              className="flex w-full cursor-pointer items-center gap-1.5 rounded-md py-0.5 ps-7 pe-2 text-2xs text-sidebar-muted-foreground/80 hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
            >
              <ChevronDownIcon
                aria-hidden
                className={cn(
                  "size-2.5 shrink-0 transition-transform",
                  !settledExpanded && "-rotate-90",
                )}
              />
              <span className="truncate">{gt({ context: "sidebar section" })`Settled`}</span>
              <span className="tabular-nums">{settledOthers.length}</span>
            </button>
            {visibleSettledOthers.map(renderOtherThread)}
          </>
        ) : null}
      </li>
    );
  };

  return (
    <>
      {attention.length > 0 ? (
        <section className="mb-1 border-b border-sidebar-border/60 pb-1">
          <CollapsibleSectionHeader
            id="sidebar-attention"
            expanded={inbox}
            onClick={() => setInbox(!inbox)}
            accessory={<span className="text-warning">{attention.length}</span>}
          >{gt`Needs attention`}</CollapsibleSectionHeader>
          {inbox
            ? attention.map((thread) => {
                const bot =
                  thread.environmentId === environmentId ? botOfThread(bots, thread) : null;
                const reason = threadAttention(thread, now);
                return (
                  <Link
                    key={scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))}
                    to="/$environmentId/$threadId"
                    params={buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id))}
                    onClick={(e) => handleBotThreadClick(e, thread.id, thread.environmentId)}
                    className="flex items-center gap-2 rounded-md px-2 py-1 text-xs hover:bg-sidebar-row-hover"
                  >
                    {bot ? (
                      <BotAvatar
                        bot={bot}
                        environmentId={environmentId}
                        className="size-3.5 shrink-0"
                      />
                    ) : null}
                    <span className="min-w-0 flex-1 truncate">
                      {bot ? bot.name + " / " : null}
                      {thread.title}
                    </span>
                    <span className="text-2xs text-warning">
                      {reason === "approval"
                        ? gt`Approval`
                        : reason === "question"
                          ? gt`Question`
                          : gt`Failed`}
                    </span>
                  </Link>
                );
              })
            : null}
        </section>
      ) : null}
      <section
        aria-labelledby="sidebar-bots-heading"
        className="border-b border-sidebar-border/60 pb-2"
      >
        <div className="group/bots-header relative">
          <CollapsibleSectionHeader
            id="sidebar-bots-heading"
            expanded={expanded}
            onClick={toggle}
            accessory={
              bots.length > 0 ? (
                <span className="text-2xs tabular-nums text-sidebar-muted-foreground group-hover/bots-header:invisible group-focus-within/bots-header:invisible pointer-coarse:invisible">
                  {bots.length}
                </span>
              ) : undefined
            }
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <BotIcon className="size-3.5 shrink-0" aria-hidden />
              <T>Bots</T>
            </span>
          </CollapsibleSectionHeader>
          <span className="absolute inset-y-0 right-6 flex items-center opacity-0 focus-within:opacity-100 group-hover/bots-header:opacity-100 pointer-coarse:opacity-100">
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
              <TooltipPopup side="top">
                <T>Manage bots</T>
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
              <TooltipPopup side="top">
                <T>New bot</T>
              </TooltipPopup>
            </Tooltip>
          </span>
        </div>
        {expanded ? (
          bots.length > 0 ? (
            <ul role="list" className="m-0 flex list-none flex-col gap-px p-0">
              {visibleBots.map(botRow)}
              {showAll || visibleBots.length < bots.length ? (
                <li>
                  <button
                    type="button"
                    className="w-full px-2 py-1 text-start text-2xs text-sidebar-muted-foreground hover:text-sidebar-foreground"
                    onClick={() => setShowAll(!showAll)}
                  >
                    {showAll ? gt`Show less` : gt`All bots`}
                  </button>
                </li>
              ) : null}
            </ul>
          ) : (
            <button
              type="button"
              onClick={() => {
                if (isMobile) setOpenMobile(false);
                openNewBotDialog();
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-2xs text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
            >
              <PlusIcon className="size-3.5" aria-hidden />
              <T>New bot</T>
            </button>
          )
        ) : null}
      </section>
    </>
  );
}
