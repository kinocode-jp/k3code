import { isSetupGuide, visibleBotRows } from "@t3tools/shared/k3GuideBot";
import { menuWithSettings, settingTarget, threadSettings } from "~/settingTargets";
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

import { msg, T, useGT, useMessages } from "gt-react";
import {
  ChevronDownIcon,
  Columns2Icon,
  EllipsisIcon,
  LayoutGridIcon,
  MessageSquareIcon,
  MonitorIcon,
  PanelTopIcon,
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
  type EnvironmentId,
  type ContextMenuSource,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import { SidebarBotsLayout } from "@t3tools/contracts/settings";

import { outsideWindow } from "~/popoutLayout";
import { popOutThread, showPopout } from "~/threadPopoutActions";
import { threadPopoutsSupported } from "~/threadPopoutStore";
import { getClientSettings, updateClientSettings, useClientSettings } from "~/hooks/useSettings";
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
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import { useDelegatedUnderParent, useQuietThreadShells } from "~/state/entities";
import { botOfThread, useBotSidebarScope } from "~/state/bots";
import { useEnvironment } from "~/state/environments";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { buildThreadRouteParams } from "~/threadRoutes";
import { useThreadSelectionStore } from "~/threadSelectionStore";
import {
  openBotIconDialog,
  openDeleteBotDialog,
  openEditBotDialog,
  openNewBotDialog,
  openNewBotFromBotDialog,
} from "../bots/BotDialogs";
import { BotAvatar } from "../bots/BotAvatar";
import { BotGlyphIcon } from "../bots/BotGlyphIcon";
import { useBotActions } from "../bots/useBotActions";
import { runtimeModeConfig } from "../chat/runtimeModeConfig";
import { Button } from "../ui/button";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "../ui/menu";
import { useSidebar } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { isAppModalPage } from "./mainAppLocation";

const botPinSchema = Schema.Array(Schema.String);
const BOTS_EXPANDED_KEY = "t3-sidebar-bots-expanded";
const BOT_COLLAPSED_KEY = "k3code:sidebar:bot-collapsed";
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
export function botActivity(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): "waiting" | "working" | null {
  if (threads.some((thread) => thread.hasPendingApprovals || thread.hasPendingUserInput)) {
    return "waiting";
  }
  return threads.some((thread) => threadRuntimeIsActive(thread.runtime)) ? "working" : null;
}

export function useBotNavigation() {
  const router = useRouter();
  const { isMobile, setOpenMobile } = useSidebar();
  const { shownTarget: routeTarget } = useShownThreadRouteTarget();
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
    host: EnvironmentId,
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

  return { handleBotThreadClick, openBotThreadInSplit };
}

function useGuideHost() {
  return useLocalStorage("k3code:setup-guide-host:v1", "", Schema.String);
}

function GuideHostItem({ environmentId, bot }: { environmentId: EnvironmentId; bot: Bot }) {
  const environment = useEnvironment(environmentId);
  const [, setHost] = useGuideHost();
  const actions = useBotActions(environmentId);
  return (
    <MenuItem
      onClick={() => {
        setHost(environmentId);
        actions.openThread(bot.homeThreadId);
      }}
    >
      {environment?.label ?? environmentId}
    </MenuItem>
  );
}

export function GuideHostMenu({ inline = false }: { inline?: boolean }) {
  const { botsByEnvironment } = useBotSidebarScope();
  const gt = useGT();
  const hosts = Array.from(botsByEnvironment).flatMap(([environmentId, bots]) => {
    const bot = bots.find(isSetupGuide);
    return bot ? [{ environmentId, bot }] : [];
  });
  if (hosts.length < 2) return null;
  const items = (
    <MenuGroup>
      <MenuGroupLabel>{gt`Environment`}</MenuGroupLabel>
      {hosts.map(({ environmentId, bot }) => (
        <GuideHostItem key={environmentId} environmentId={environmentId} bot={bot} />
      ))}
    </MenuGroup>
  );
  if (inline) return items;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button size="icon-xs" variant="ghost-muted" aria-label={gt`Environment`}>
            <MonitorIcon className="size-3.5" aria-hidden />
          </Button>
        }
      />
      <MenuPopup align="end">{items}</MenuPopup>
    </Menu>
  );
}

export function useSidebarBotData(now: string, scopedProjectKeys: ReadonlySet<string> | null) {
  const shells = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const { botsByEnvironment, botProjectKeys } = useBotSidebarScope();
  const [host] = useGuideHost();
  const primary = useAtomValue(primaryEnvironmentIdAtom);
  const selected = Array.from(botsByEnvironment.keys()).find((id) => id === host);
  const rows = visibleBotRows(botsByEnvironment, primary, selected);
  const groups = new Map<EnvironmentId, Map<string, EnvironmentThreadShell[]>>();
  const attention: EnvironmentThreadShell[] = [];
  let botAttentionCount = 0;
  let botWorkingCount = 0;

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
    const threadNeedsAttention =
      (!scopedProjectKeys ||
        scopedProjectKeys.has(thread.environmentId + ":" + thread.projectId)) &&
      threadAttention(thread, now) !== null;
    if (threadNeedsAttention) attention.push(thread);
    const bots = botsByEnvironment.get(thread.environmentId);
    if (!bots) continue;
    const bot = botOfThread(bots, thread);
    if (!bot) continue;
    if (threadAttention(thread, now) !== null) {
      botAttentionCount += 1;
    } else if (
      threadRuntimeIsActive(thread.runtime) &&
      !thread.hasPendingUserInput &&
      !thread.hasPendingApprovals
    ) {
      botWorkingCount += 1;
    }
    let threadsByBotId = groups.get(thread.environmentId);
    if (!threadsByBotId) {
      threadsByBotId = new Map();
      groups.set(thread.environmentId, threadsByBotId);
    }
    const threads = threadsByBotId.get(bot.id);
    if (threads === undefined) threadsByBotId.set(bot.id, [thread]);
    else threads.push(thread);
  }

  return {
    groups,
    attention,
    botAttentionCount,
    botWorkingCount,
    botsByEnvironment,
    rows,
    botProjectKeys,
  };
}

export function SidebarAttentionSection({
  now,
  scopedProjectKeys,
}: {
  readonly now: string;
  readonly scopedProjectKeys: ReadonlySet<string> | null;
}) {
  const gt = useGT();
  const [inbox, setInbox] = useState(false);
  const { handleBotThreadClick } = useBotNavigation();
  const { attention, botsByEnvironment } = useSidebarBotData(now, scopedProjectKeys);

  if (attention.length === 0) return null;

  return (
    <section className="mb-1 border-b border-sidebar-border/60 pb-1">
      <CollapsibleSectionHeader
        id="sidebar-attention"
        expanded={inbox}
        onClick={() => setInbox(!inbox)}
        accessory={<span className="text-warning">{attention.length}</span>}
      >{gt`Needs attention`}</CollapsibleSectionHeader>
      {inbox
        ? attention.map((thread) => {
            const bot = botOfThread(botsByEnvironment.get(thread.environmentId) ?? [], thread);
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
                    environmentId={thread.environmentId}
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
  );
}

const SIDEBAR_BOTS_LAYOUT_LABELS: Record<SidebarBotsLayout, string> = {
  inline: msg("Sidebar section"),
  switcher: msg("Sidebar switcher"),
  "bar-top": msg("Top bookmark bar"),
  "bar-bottom": msg("Bottom bookmark bar"),
};

export function BotDisplayLayoutMenu({ side = "bottom" }: { readonly side?: "top" | "bottom" }) {
  const gt = useGT();
  const resolve = useMessages();
  const layout = useClientSettings((settings) => settings.sidebarBotsLayout);

  return (
    <Menu>
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={
                <Button size="icon-xs" variant="ghost-muted" aria-label={gt`Switch bot layout`}>
                  <PanelTopIcon className="size-3.5" aria-hidden />
                </Button>
              }
            />
          }
        />
        <TooltipPopup side={side === "top" ? "top" : "bottom"}>
          <T>Switch bot layout</T>
        </TooltipPopup>
      </Tooltip>
      <MenuPopup side={side} align="end">
        <MenuGroup>
          <MenuGroupLabel>
            <T>Bot display</T>
          </MenuGroupLabel>
          <MenuRadioGroup
            value={layout}
            onValueChange={(value) => {
              if (
                value === "inline" ||
                value === "switcher" ||
                value === "bar-top" ||
                value === "bar-bottom"
              ) {
                updateClientSettings({ sidebarBotsLayout: value });
              }
            }}
          >
            {SidebarBotsLayout.literals.map((option) => (
              <MenuRadioItem key={option} value={option}>
                {resolve(SIDEBAR_BOTS_LAYOUT_LABELS[option])}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}

export type SidebarPaneMode = "threads" | "bots";

export function SidebarModeSwitcher({
  activeMode,
  onSelectMode,
  now,
  scopedProjectKeys,
}: {
  readonly activeMode: SidebarPaneMode;
  readonly onSelectMode: (mode: SidebarPaneMode) => void;
  readonly now: string;
  readonly scopedProjectKeys: ReadonlySet<string> | null;
}) {
  const gt = useGT();
  const { botAttentionCount, botWorkingCount, botProjectKeys } = useSidebarBotData(
    now,
    scopedProjectKeys,
  );

  return (
    <div
      className="mb-1.5 flex items-center gap-1"
      {...settingTarget("sidebar-bots-layout", "bots")}
    >
      <div
        role="tablist"
        aria-label={gt`Sidebar view`}
        className="grid min-w-0 flex-1 grid-cols-2 gap-0.5 rounded-lg border border-sidebar-border/60 bg-muted/40 p-0.5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeMode === "threads"}
          onClick={() => onSelectMode("threads")}
          className={cn(
            "flex cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium transition-colors",
            activeMode === "threads"
              ? "bg-background text-sidebar-foreground shadow-xs"
              : "text-sidebar-muted-foreground hover:text-sidebar-foreground",
          )}
        >
          <MessageSquareIcon className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">
            <T>Threads</T>
          </span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeMode === "bots"}
          onClick={() => onSelectMode("bots")}
          className={cn(
            "flex cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium transition-colors",
            activeMode === "bots"
              ? "bg-background text-sidebar-foreground shadow-xs"
              : "text-sidebar-muted-foreground hover:text-sidebar-foreground",
          )}
        >
          <BotGlyphIcon className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">
            <T>Bots</T>
          </span>
          {botAttentionCount > 0 ? (
            <span
              className="size-1.5 shrink-0 rounded-full bg-warning"
              aria-label={gt`Needs attention`}
            />
          ) : botWorkingCount > 0 ? (
            <span className="size-1.5 shrink-0 rounded-full bg-info" aria-label={gt`Working`} />
          ) : botProjectKeys.size > 0 ? (
            <span className="text-2xs tabular-nums text-sidebar-muted-foreground">
              {botProjectKeys.size}
            </span>
          ) : null}
        </button>
      </div>
      <BotDisplayLayoutMenu side="bottom" />
    </div>
  );
}

/**
 * A bot is a thread tagged `bot:<id>`. A bot with a single conversation links straight to it;
 * once it has two or more conversations, it becomes a collapsible group listing all of them.
 */
export function SidebarBotsSection({
  now,
  scopedProjectKeys,
  mode = "inline",
  includeAttention = true,
}: {
  readonly now: string;
  readonly scopedProjectKeys: ReadonlySet<string> | null;
  readonly mode?: "inline" | "standalone";
  readonly includeAttention?: boolean;
}) {
  const router = useRouter();
  const { isMobile, setOpenMobile } = useSidebar();
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  const [expanded, setExpanded] = useState(readExpanded);
  const {
    groups,
    attention,
    rows: botsByEnvironment,
    botProjectKeys,
  } = useSidebarBotData(now, scopedProjectKeys);

  const needsAttention = new Set(attention);
  const isStandalone = mode === "standalone";
  const showBotsList = isStandalone || expanded;
  const toggle = () => {
    const next = !expanded;
    setExpanded(next);
    try {
      window.localStorage.setItem(BOTS_EXPANDED_KEY, String(next));
    } catch {
      // A blocked localStorage still toggles this session.
    }
  };

  return (
    <>
      {includeAttention ? (
        <SidebarAttentionSection now={now} scopedProjectKeys={scopedProjectKeys} />
      ) : null}
      <section
        aria-labelledby="sidebar-bots-heading"
        className={cn(!isStandalone && "border-b border-sidebar-border/60 pb-2")}
      >
        <div
          className="group/bots-header relative"
          {...settingTarget("sidebar-bots-layout", "bots")}
        >
          {isStandalone ? (
            <div
              id="sidebar-bots-heading"
              className="flex items-center justify-between gap-2 px-2 py-1 text-2xs font-medium text-sidebar-muted-foreground"
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <BotGlyphIcon className="size-3.5 shrink-0" aria-hidden />
                <T>Bots</T>
                {botProjectKeys.size > 0 ? (
                  <span className="tabular-nums text-sidebar-muted-foreground/80">
                    {botProjectKeys.size}
                  </span>
                ) : null}
              </span>
              <span className="flex items-center">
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
          ) : (
            <>
              <CollapsibleSectionHeader
                id="sidebar-bots-heading"
                expanded={expanded}
                onClick={toggle}
                accessory={
                  botProjectKeys.size > 0 ? (
                    <span className="text-2xs tabular-nums text-sidebar-muted-foreground group-hover/bots-header:invisible group-focus-within/bots-header:invisible pointer-coarse:invisible">
                      {botProjectKeys.size}
                    </span>
                  ) : undefined
                }
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <BotGlyphIcon className="size-3.5 shrink-0" aria-hidden />
                  <T>Bots</T>
                </span>
              </CollapsibleSectionHeader>
              <span className="absolute inset-y-0 right-6 flex items-center opacity-0 focus-within:opacity-100 group-hover/bots-header:opacity-100 pointer-coarse:opacity-100">
                <BotDisplayLayoutMenu side="bottom" />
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
            </>
          )}
        </div>
        {showBotsList ? (
          botsByEnvironment.size > 0 ? (
            Array.from(botsByEnvironment, ([id, bots]) => (
              <EnvironmentBotRows
                key={id}
                environmentId={id}
                remote={id !== environmentId}
                bots={bots}
                threadsByBotId={groups.get(id) ?? new Map()}
                needsAttention={needsAttention}
                showAllByDefault={isStandalone}
              />
            ))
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

function EnvironmentBotRows({
  environmentId,
  remote,
  bots,
  threadsByBotId,
  needsAttention,
  showAllByDefault = false,
}: {
  readonly environmentId: EnvironmentId;
  readonly remote: boolean;
  readonly bots: ReadonlyArray<Bot>;
  readonly threadsByBotId: ReadonlyMap<string, EnvironmentThreadShell[]>;
  readonly needsAttention: ReadonlySet<EnvironmentThreadShell>;
  readonly showAllByDefault?: boolean;
}) {
  const environment = useEnvironment(environmentId);
  const { handleBotThreadClick, openBotThreadInSplit } = useBotNavigation();
  const [pins, setPins] = useLocalStorage("k3code:sidebar:bot-pins", [], botPinSchema);
  const [collapsedBots, setCollapsedBots] = useLocalStorage(BOT_COLLAPSED_KEY, [], botPinSchema);
  const gt = useGT();
  const resolve = useMessages();
  const router = useRouter();
  const { isMobile, setOpenMobile } = useSidebar();
  const { shownTarget: routeTarget } = useShownThreadRouteTarget();
  const actions = useBotActions(environmentId);
  const { settleThread, unsettleThread, archiveThread } = useThreadActions();
  const confirmThreadArchive = useClientSettings((s) => s.confirmThreadArchive);
  const openPaneThreadKeys = usePaneStore(selectOpenPaneThreadKeys);
  const isActivePaneEmptyInStore = usePaneStore(
    (state) => state.root.kind === "split" && selectActivePaneLeaf(state)?.target === null,
  );

  const [showAll, setShowAll] = useState(showAllByDefault);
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

  const isActivePaneEmpty = !isMobile && isActivePaneEmptyInStore;
  const activeRouteThreadKey =
    !isActivePaneEmpty && routeTarget?.kind === "server"
      ? scopedThreadKey(routeTarget.threadRef)
      : null;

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
  const effectiveShowAll = showAllByDefault || showAll;
  const visibleBots = sidebarBots(bots, threadsByBotId, pins, environmentId, effectiveShowAll);
  const toggleBotCollapsed = (key: string) => {
    setCollapsedBots((keys) =>
      keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key],
    );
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
    const isNested = threads.length >= 2;
    const isCollapsed = isNested && collapsedBots.includes(pinKey);
    const isExpanded = isNested && !isCollapsed;
    const count = threads.filter((t) => needsAttention.has(t)).length;
    const unreadCount = threads.filter(
      (t) => !needsAttention.has(t) && !threadRuntimeIsActive(t.runtime) && hasUnseenCompletion(t),
    ).length;
    const sortedThreads = isExpanded ? sortActiveThreadsByOrderKey(threads) : [];
    const activeThreads = sortedThreads.filter((thread) => thread.settledOverride !== "settled");
    const settledThreads = sortedThreads.filter((thread) => thread.settledOverride === "settled");
    const settledExpanded = expandedSettledBotIds.has(bot.id);
    const visibleSettledThreads = settledExpanded
      ? settledThreads
      : settledThreads.filter(
          (thread) =>
            scopedThreadKey(scopeThreadRef(environmentId, thread.id)) === activeRouteThreadKey,
        );
    const activity = threads.some(
      (t) => threadRuntimeIsActive(t.runtime) && !t.hasPendingUserInput && !t.hasPendingApprovals,
    );
    const menuOpen = menuTarget?.kind === "bot" && menuTarget.botId === bot.id;
    const directThreadId = threads.length === 1 ? threads[0]!.id : bot.homeThreadId;
    const directThreadRef = scopeThreadRef(environmentId, directThreadId);
    const directThreadKey = scopedThreadKey(directThreadRef);
    const isDirectActive = activeRouteThreadKey === directThreadKey;
    const isDirectOpenInOtherPane =
      !isMobile && !isDirectActive && openPaneThreadKeys.has(directThreadKey);
    const hasActiveChild = threads.some(
      (t) => scopedThreadKey(scopeThreadRef(environmentId, t.id)) === activeRouteThreadKey,
    );

    const openBotMenu = (position: { x: number; y: number }, source: ContextMenuSource) => {
      void (async () => {
        const api = readLocalApi();
        if (!api) return;
        setMenuTarget({ kind: "bot", botId: bot.id });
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
            position,
            source,
          ),
        );
        setMenuTarget(null);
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

    const renderNestedThread = (thread: EnvironmentThreadShell) => {
      const threadRef = scopeThreadRef(environmentId, thread.id);
      const threadKey = scopedThreadKey(threadRef);
      const isThreadActive = activeRouteThreadKey === threadKey;
      const isThreadOpenInOtherPane =
        !isMobile && !isThreadActive && openPaneThreadKeys.has(threadKey);
      const isThreadSettled = thread.settledOverride === "settled";
      const canArchiveThread = threadRuntimeCanArchive(thread.runtime);
      const threadMenuOpen = menuTarget?.kind === "thread" && menuTarget.threadId === thread.id;
      const threadActivity = botActivity([thread]);
      const displayTitle = thread.title.trim() || bot.name;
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
            onPointerDown={(event) => handleBotThreadPointerDown(event, threadRef, displayTitle)}
            onClick={(event) => handleBotThreadClick(event, thread.id, environmentId)}
            onAuxClick={(event) => handleBotThreadAuxClick(event, thread.id)}
            className={cn(
              "flex min-w-0 flex-1 select-none items-center gap-1.5 rounded-md py-1 ps-6 pe-2 text-2xs text-sidebar-muted-foreground hover:text-sidebar-foreground",
              isThreadSettled && "opacity-70",
              isThreadActive && "text-sidebar-foreground opacity-100",
            )}
          >
            <span className="min-w-0 flex-1 truncate">{displayTitle}</span>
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
            ) : hasUnseenCompletion(thread) ? (
              <span
                role="img"
                aria-label={gt`Unread`}
                className="size-1.5 shrink-0 rounded-full bg-primary"
              />
            ) : null}
          </Link>
          <button
            type="button"
            aria-label={gt`Actions for ${{ name: displayTitle }}`}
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
            (!isNested && isDirectActive) || (isCollapsed && hasActiveChild)
              ? "bg-sidebar-row-active"
              : undefined,
          )}
          data-setting-menu=""
          onContextMenu={(event) => {
            event.preventDefault();
            openBotMenu({ x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
          }}
        >
          {isNested ? (
            <button
              type="button"
              aria-expanded={isExpanded}
              onClick={() => toggleBotCollapsed(pinKey)}
              className="flex min-w-0 flex-1 cursor-pointer select-none items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs text-sidebar-foreground"
            >
              <ChevronDownIcon
                aria-hidden
                className={cn(
                  "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
                  isCollapsed && "-rotate-90",
                )}
              />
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
              {count ? (
                <span className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-warning px-1 text-2xs font-semibold tabular-nums text-warning-foreground">
                  {count}
                </span>
              ) : unreadCount > 0 ? (
                <span
                  aria-label={gt`Unread`}
                  className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-2xs font-semibold tabular-nums text-primary-foreground"
                >
                  {unreadCount}
                </span>
              ) : activity ? (
                <span className="text-2xs text-info">{gt`Working`}</span>
              ) : (
                <span className="text-2xs tabular-nums text-sidebar-muted-foreground">
                  {threads.length}
                </span>
              )}
            </button>
          ) : (
            <Link
              to="/$environmentId/$threadId"
              params={buildThreadRouteParams(directThreadRef)}
              aria-current={isDirectActive ? "page" : undefined}
              draggable={false}
              onPointerDown={(event) =>
                handleBotThreadPointerDown(event, directThreadRef, bot.name)
              }
              onClick={(event) => handleBotThreadClick(event, directThreadId, environmentId)}
              onAuxClick={(event) => handleBotThreadAuxClick(event, directThreadId)}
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
              {isDirectOpenInOtherPane ? (
                <Columns2Icon
                  className="size-3 shrink-0 text-primary/70"
                  aria-label={gt`Open in another pane`}
                />
              ) : null}
              {count ? (
                <span className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-warning px-1 text-2xs font-semibold tabular-nums text-warning-foreground">
                  {count}
                </span>
              ) : unreadCount > 0 ? (
                <span
                  aria-label={gt`Unread`}
                  className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-2xs font-semibold tabular-nums text-primary-foreground"
                >
                  {unreadCount}
                </span>
              ) : activity ? (
                <span className="text-2xs text-info">{gt`Working`}</span>
              ) : null}
            </Link>
          )}
          {isSetupGuide(bot) ? <GuideHostMenu /> : null}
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
        {isExpanded ? (
          <div className="relative before:pointer-events-none before:absolute before:inset-y-1 before:left-3.5 before:w-px before:bg-sidebar-border/60">
            {activeThreads.map(renderNestedThread)}
            {settledThreads.length > 0 ? (
              <>
                <button
                  type="button"
                  aria-expanded={settledExpanded}
                  onClick={() => toggleBotSettled(bot.id)}
                  className="flex w-full cursor-pointer items-center gap-1.5 rounded-md py-0.5 ps-6 pe-2 text-2xs text-sidebar-muted-foreground/80 hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
                >
                  <ChevronDownIcon
                    aria-hidden
                    className={cn(
                      "size-2.5 shrink-0 transition-transform",
                      !settledExpanded && "-rotate-90",
                    )}
                  />
                  <span className="truncate">{gt({ context: "sidebar section" })`Settled`}</span>
                  <span className="tabular-nums">{settledThreads.length}</span>
                </button>
                {visibleSettledThreads.map(renderNestedThread)}
              </>
            ) : null}
          </div>
        ) : null}
      </li>
    );
  };

  return (
    <>
      {remote ? (
        <div className="truncate px-2 pt-1 text-2xs text-sidebar-muted-foreground">
          {environment?.label ?? environmentId}
        </div>
      ) : null}
      <ul role="list" className="m-0 flex list-none flex-col gap-px p-0">
        {visibleBots.map(botRow)}
        {!showAllByDefault && (showAll || visibleBots.length < bots.length) ? (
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
    </>
  );
}
