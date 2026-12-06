import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { T, useGT, useMessages } from "gt-react";
import {
  BotIcon,
  Columns2Icon,
  EllipsisIcon,
  MessageSquarePlusIcon,
  PencilIcon,
  PlusIcon,
  Rows2Icon,
  Trash2Icon,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Link, useRouter } from "@tanstack/react-router";
import { type Bot, type BotId, type ScopedThreadRef, type ThreadId } from "@t3tools/contracts";

import { useShownThreadRouteTarget } from "~/hooks/useShownThreadRouteTarget";
import { cn } from "~/lib/utils";
import { requestWorkspaceContentFocus } from "~/lib/workspaceFocus";
import { clearPaneDrag, getPaneDragState, updatePaneDrag } from "~/panes/paneDrag";
import { selectActivePaneLeaf, selectOpenPaneThreadKeys, usePaneStore } from "~/panes/paneStore";
import type { SplitDirection } from "~/panes/paneTree.logic";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useThreadShells } from "~/state/entities";
import { botOfThread, useEnvironmentBots } from "~/state/bots";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { buildThreadRouteParams } from "~/threadRoutes";
import { useThreadSelectionStore } from "~/threadSelectionStore";
import { openDeleteBotDialog, openEditBotDialog, openNewBotDialog } from "../bots/BotDialogs";
import { BotAvatar } from "../bots/BotAvatar";
import { useBotActions } from "../bots/useBotActions";
import { runtimeModeConfig } from "../chat/runtimeModeConfig";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { useSidebar } from "../ui/sidebar";
import { isAppModalPage } from "./mainAppLocation";

const BOTS_EXPANDED_KEY = "t3-sidebar-bots-expanded";
const BOT_DRAG_ACTIVATION_DISTANCE_PX = 6;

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
export function SidebarBotsSection() {
  const gt = useGT();
  const resolve = useMessages();
  const router = useRouter();
  const { isMobile, setOpenMobile } = useSidebar();
  const { shownTarget: routeTarget } = useShownThreadRouteTarget();
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  const { bots } = useEnvironmentBots(environmentId);
  const actions = useBotActions(environmentId);
  const shells = useThreadShells();
  const openPaneThreadKeys = usePaneStore(selectOpenPaneThreadKeys);
  const isActivePaneEmptyInStore = usePaneStore(
    (state) => state.root.kind === "split" && selectActivePaneLeaf(state)?.target === null,
  );
  const [expanded, setExpanded] = useState(readExpanded);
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

  const handleBotThreadClick = (event: ReactMouseEvent<HTMLAnchorElement>, threadId: ThreadId) => {
    if (event.defaultPrevented || event.button !== 0) return;
    const threadRef = scopeThreadRef(environmentId, threadId);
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

  const threadsByBotId = new Map<string, Array<EnvironmentThreadShell>>();
  for (const thread of shells) {
    if (thread.environmentId !== environmentId) continue;
    const bot = botOfThread(bots, thread);
    if (bot === null) continue;
    const threads = threadsByBotId.get(bot.id);
    if (threads === undefined) threadsByBotId.set(bot.id, [thread]);
    else threads.push(thread);
  }

  const toggle = () => {
    const next = !expanded;
    setExpanded(next);
    try {
      window.localStorage.setItem(BOTS_EXPANDED_KEY, String(next));
    } catch {
      // A blocked localStorage still toggles this session.
    }
  };

  const botRow = (bot: Bot) => {
    const threads = threadsByBotId.get(bot.id) ?? [];
    const others = threads.filter((thread) => thread.id !== bot.homeThreadId);
    const activity = botActivity(threads);
    const menuOpen = menuTarget?.kind === "bot" && menuTarget.botId === bot.id;
    const homeThreadRef = scopeThreadRef(environmentId, bot.homeThreadId);
    const homeThreadKey = scopedThreadKey(homeThreadRef);
    const isHomeActive = activeRouteThreadKey === homeThreadKey;
    const isHomeOpenInOtherPane =
      !isMobile && !isHomeActive && openPaneThreadKeys.has(homeThreadKey);
    return (
      <li key={bot.id} className="list-none">
        <div
          className={cn(
            "group/bot relative flex items-center rounded-md hover:bg-sidebar-row-hover",
            isHomeActive && "bg-sidebar-row-active",
          )}
          onContextMenu={(event) => {
            event.preventDefault();
            setMenuTarget({ kind: "bot", botId: bot.id });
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
            <BotAvatar
              environmentId={environmentId}
              bot={bot}
              className="size-3.5 shrink-0 text-sidebar-muted-foreground"
            />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate font-medium">{bot.name}</span>
              <span className="truncate text-2xs text-sidebar-muted-foreground">
                {bot.modelSelection.model} · {resolve(runtimeModeConfig[bot.runtimeMode].label)}
              </span>
            </span>
            {isHomeOpenInOtherPane ? (
              <Columns2Icon
                className="size-3 shrink-0 text-primary/70"
                aria-label={gt("Open in another pane")}
              />
            ) : null}
            {activity !== null ? (
              <span
                role="img"
                aria-label={activity === "waiting" ? gt("Waiting for you") : gt("Working")}
                className={cn(
                  "size-1.5 shrink-0 rounded-full",
                  activity === "waiting" ? "bg-warning" : "bg-info",
                )}
              />
            ) : null}
          </Link>
          <Menu
            open={menuOpen}
            onOpenChange={(next) => setMenuTarget(next ? { kind: "bot", botId: bot.id } : null)}
          >
            <MenuTrigger
              render={
                <button
                  type="button"
                  aria-label={gt("Actions for {name}", { name: bot.name })}
                  className={cn(
                    "me-1 inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-muted-foreground hover:text-sidebar-foreground focus-visible:opacity-100",
                    menuOpen ? "opacity-100" : "opacity-0 group-hover/bot:opacity-100",
                  )}
                />
              }
            >
              <EllipsisIcon className="size-3.5" aria-hidden />
            </MenuTrigger>
            <MenuPopup align="start">
              {!isMobile ? (
                <>
                  <MenuItem onClick={() => openBotThreadInSplit(homeThreadRef, "horizontal")}>
                    <Columns2Icon aria-hidden />
                    {gt("Open in split right")}
                  </MenuItem>
                  <MenuItem onClick={() => openBotThreadInSplit(homeThreadRef, "vertical")}>
                    <Rows2Icon aria-hidden />
                    {gt("Open in split down")}
                  </MenuItem>
                  <MenuSeparator />
                </>
              ) : null}
              <MenuItem
                disabled={!actions.canOperate}
                onClick={() => {
                  if (isMobile) setOpenMobile(false);
                  void actions.startConversation(bot);
                }}
              >
                <MessageSquarePlusIcon aria-hidden />
                <T>New conversation</T>
              </MenuItem>
              <MenuItem
                disabled={!actions.canOperate}
                onClick={() => openEditBotDialog(environmentId, bot.id)}
              >
                <PencilIcon aria-hidden />
                <T>Edit bot</T>
              </MenuItem>
              <MenuSeparator />
              <MenuItem
                variant="destructive"
                disabled={!actions.canOperate}
                onClick={() => openDeleteBotDialog(environmentId, bot.id)}
              >
                <Trash2Icon aria-hidden />
                <T>Delete bot</T>
              </MenuItem>
            </MenuPopup>
          </Menu>
        </div>
        {others.map((thread) => {
          const threadRef = scopeThreadRef(environmentId, thread.id);
          const threadKey = scopedThreadKey(threadRef);
          const isThreadActive = activeRouteThreadKey === threadKey;
          const isThreadOpenInOtherPane =
            !isMobile && !isThreadActive && openPaneThreadKeys.has(threadKey);
          const threadMenuOpen = menuTarget?.kind === "thread" && menuTarget.threadId === thread.id;
          return (
            <div
              key={thread.id}
              className={cn(
                "group/bot-thread relative flex items-center rounded-md hover:bg-sidebar-row-hover",
                isThreadActive && "bg-sidebar-row-active",
              )}
              onContextMenu={(event) => {
                if (isMobile) return;
                event.preventDefault();
                setMenuTarget({ kind: "thread", threadId: thread.id });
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
                  "flex min-w-0 flex-1 select-none items-center gap-2 rounded-md py-1 ps-7 pe-2 text-2xs text-sidebar-muted-foreground hover:text-sidebar-foreground",
                  isThreadActive && "text-sidebar-foreground",
                )}
              >
                <span className="min-w-0 flex-1 truncate">{thread.title}</span>
                {isThreadOpenInOtherPane ? (
                  <Columns2Icon
                    className="size-3 shrink-0 text-primary/70"
                    aria-label={gt("Open in another pane")}
                  />
                ) : null}
              </Link>
              {!isMobile ? (
                <Menu
                  open={threadMenuOpen}
                  onOpenChange={(next) =>
                    setMenuTarget(next ? { kind: "thread", threadId: thread.id } : null)
                  }
                >
                  <MenuTrigger
                    render={
                      <button
                        type="button"
                        aria-label={gt("Actions for {name}", { name: thread.title || bot.name })}
                        className={cn(
                          "me-1 inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-muted-foreground hover:text-sidebar-foreground focus-visible:opacity-100",
                          threadMenuOpen
                            ? "opacity-100"
                            : "opacity-0 group-hover/bot-thread:opacity-100",
                        )}
                      />
                    }
                  >
                    <EllipsisIcon className="size-3" aria-hidden />
                  </MenuTrigger>
                  <MenuPopup align="start">
                    <MenuItem onClick={() => openBotThreadInSplit(threadRef, "horizontal")}>
                      <Columns2Icon aria-hidden />
                      {gt("Open in split right")}
                    </MenuItem>
                    <MenuItem onClick={() => openBotThreadInSplit(threadRef, "vertical")}>
                      <Rows2Icon aria-hidden />
                      {gt("Open in split down")}
                    </MenuItem>
                  </MenuPopup>
                </Menu>
              ) : null}
            </div>
          );
        })}
      </li>
    );
  };

  return (
    <section aria-labelledby="sidebar-bots-heading" className="px-1">
      <CollapsibleSectionHeader
        id="sidebar-bots-heading"
        expanded={expanded}
        onClick={toggle}
        accessory={
          bots.length > 0 ? (
            <span className="text-2xs text-sidebar-muted-foreground">{bots.length}</span>
          ) : undefined
        }
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <BotIcon className="size-3.5 shrink-0" aria-hidden />
          <T>Bots</T>
        </span>
      </CollapsibleSectionHeader>
      {expanded ? (
        <>
          {bots.length > 0 ? (
            <ul role="list" className="m-0 flex list-none flex-col gap-px p-0">
              {bots.map(botRow)}
            </ul>
          ) : null}
          <div className="pb-1">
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
          </div>
        </>
      ) : null}
    </section>
  );
}
