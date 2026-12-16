import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { getClientSettings } from "../hooks/useSettings";
import { outsideWindow } from "../popoutLayout";
import { showPopout } from "../threadPopoutActions";
import { threadPopoutsSupported } from "../threadPopoutStore";
import { isCommandPaletteOpen } from "../commandPaletteBus";
import { cn } from "../lib/utils";
import { requestWorkspaceContentFocus } from "../lib/workspaceFocus";
import { registerCommands, registerMenuAction } from "../shortcuts/dispatcher";
import { readThreadShell } from "../state/entities";
import {
  buildDraftThreadRouteParams,
  buildThreadRouteParams,
  type ThreadRouteTarget,
} from "../threadRoutes";
import { ThreadPaneContent } from "../components/ThreadRouteView";
import { SidebarInset } from "../components/ui/sidebar";
import { EmptyPaneView } from "./EmptyPaneView";
import { PaneViewContext, type PaneViewContextValue } from "./paneContext";
import {
  clearPaneDrag,
  getPaneDragState,
  PANE_DROP_ELEMENT_ATTR,
  PANE_EMPTY_ATTR,
  updatePaneDrag,
} from "./paneDrag";
import { PaneDropOverlay } from "./PaneDropOverlay";
import { selectActivePaneLeaf, selectIsMultiPane, usePaneStore } from "./paneStore";
import {
  clampSplitRatio,
  computePaneGeometry,
  countPaneLeaves,
  DEFAULT_SPLIT_RATIO,
  MAX_PANES,
  MAX_SPLIT_RATIO,
  MIN_SPLIT_RATIO,
  paneTargetKey,
  type PaneEdges,
  type PaneId,
  type PaneLeafNode,
  type PaneRect,
  type PaneSplitHandleLayout,
} from "./paneTree.logic";

const DRAG_ACTIVATION_DISTANCE_PX = 6;
const KEYBOARD_RESIZE_STEP = 0.05;
const INTERACTIVE_HEADER_SELECTOR =
  'button, input, textarea, select, a, [role="button"], [role="menuitem"], [data-pane-controls], [data-panel-layout-controls]';

function isKeybindingCaptureTarget(event: KeyboardEvent): boolean {
  return (
    event.target instanceof HTMLElement &&
    event.target.closest("[data-keybinding-capture]") !== null
  );
}

function resolvePaneLabel(leaf: PaneLeafNode, fallback: string): string {
  if (leaf.target === null) return fallback;
  if (leaf.target.kind === "server") {
    const title = readThreadShell(leaf.target.threadRef)?.title.trim();
    if (title) return title;
  }
  return fallback;
}

function startPaneHeaderDrag(
  event: ReactPointerEvent<HTMLElement>,
  leaf: PaneLeafNode,
  label: string,
  registerCleanup: (cleanup: (() => void) | null) => void,
): void {
  if (!event.isPrimary || event.button !== 0) return;
  if (event.target instanceof Element && event.target.closest(INTERACTIVE_HEADER_SELECTOR)) {
    return;
  }

  const paneId = leaf.id;
  const pointerId = event.pointerId;
  const startX = event.clientX;
  const startY = event.clientY;
  let dragging = false;
  let cleanedUp = false;
  // ドラッグ中はペインの文字が選択されないようにする（pointermove の preventDefault では止まらない）。
  let previousUserSelect: string | null = null;
  const lockTextSelection = () => {
    previousUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = "none";
    window.getSelection()?.removeAllRanges();
  };
  const unlockTextSelection = () => {
    if (previousUserSelect === null) return;
    document.body.style.userSelect = previousUserSelect;
    previousUserSelect = null;
  };

  const suppressNextClick = () => {
    const onClick = (clickEvent: MouseEvent) => {
      clickEvent.preventDefault();
      clickEvent.stopPropagation();
    };
    window.addEventListener("click", onClick, { capture: true, once: true });
    window.setTimeout(() => {
      window.removeEventListener("click", onClick, true);
    }, 0);
  };

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    unlockTextSelection();
    window.removeEventListener("pointermove", onPointerMove, true);
    window.removeEventListener("pointerup", onPointerUp, true);
    window.removeEventListener("pointercancel", onPointerCancel, true);
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("blur", onAbort);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    registerCleanup(null);
  };

  const abort = () => {
    const wasDragging = dragging;
    cleanup();
    if (wasDragging) clearPaneDrag();
  };

  const onPointerMove = (moveEvent: PointerEvent) => {
    if (moveEvent.pointerId !== pointerId) return;
    const dx = moveEvent.clientX - startX;
    const dy = moveEvent.clientY - startY;
    if (!dragging) {
      if (Math.hypot(dx, dy) < DRAG_ACTIVATION_DISTANCE_PX) return;
      dragging = true;
      lockTextSelection();
    }
    moveEvent.preventDefault();
    updatePaneDrag({
      source: { kind: "pane", paneId },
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
    suppressNextClick();
    const current = getPaneDragState();
    clearPaneDrag();
    if (
      leaf.target?.kind === "server" &&
      threadPopoutsSupported &&
      getClientSettings().threadPopoutWindowsEnabled &&
      outsideWindow({ x: upEvent.clientX, y: upEvent.clientY })
    ) {
      showPopout({ kind: "thread", threadRef: leaf.target.threadRef }, upEvent);
      return;
    }
    if (current?.preview) {
      usePaneStore.getState().dropOnPane({
        source: { kind: "pane", paneId },
        targetPaneId: current.preview.targetPaneId,
        position: current.preview.position,
      });
    }
  };

  const onPointerCancel = (cancelEvent: PointerEvent) => {
    if (cancelEvent.pointerId !== pointerId) return;
    abort();
  };

  const onKeyDown = (keyEvent: KeyboardEvent) => {
    if (keyEvent.key !== "Escape") return;
    if (dragging) keyEvent.preventDefault();
    abort();
  };

  const onAbort = () => abort();
  const onVisibilityChange = () => {
    if (document.hidden) abort();
  };

  registerCleanup(abort);
  window.addEventListener("pointermove", onPointerMove, true);
  window.addEventListener("pointerup", onPointerUp, true);
  window.addEventListener("pointercancel", onPointerCancel, true);
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("blur", onAbort);
  document.addEventListener("visibilitychange", onVisibilityChange);
}

function PaneResizeHandle({
  handle,
  workspaceRef,
  onLiveRatioChange,
}: {
  readonly handle: PaneSplitHandleLayout;
  readonly workspaceRef: React.RefObject<HTMLDivElement | null>;
  readonly onLiveRatioChange: (
    override: { readonly splitId: string; readonly ratio: number } | null,
  ) => void;
}) {
  const gt = useGT();
  const [dragging, setDragging] = useState(false);
  const activeCleanupRef = useRef<(() => void) | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ensures pointer listeners and live drag state are cleaned up if the handle unmounts mid-drag
  useEffect(() => () => activeCleanupRef.current?.(), []);

  const isHorizontal = handle.direction === "horizontal";

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || event.button !== 0) return;
    const workspace = workspaceRef.current;
    if (!workspace) return;
    event.preventDefault();
    event.stopPropagation();

    const workspaceRect = workspace.getBoundingClientRect();
    const branchLeft = workspaceRect.left + handle.containerRect.left * workspaceRect.width;
    const branchTop = workspaceRect.top + handle.containerRect.top * workspaceRect.height;
    const branchSize = isHorizontal
      ? handle.containerRect.width * workspaceRect.width
      : handle.containerRect.height * workspaceRect.height;
    if (branchSize <= 0) return;

    const pointerId = event.pointerId;
    const element = event.currentTarget;
    activeCleanupRef.current?.();
    element.setPointerCapture(pointerId);
    setDragging(true);

    let latestRatio = handle.ratio;
    let rafId = 0;
    let finished = false;

    const computeRatio = (clientX: number, clientY: number) => {
      const offset = isHorizontal ? clientX - branchLeft : clientY - branchTop;
      return clampSplitRatio(offset / branchSize);
    };

    const finish = (commit: boolean) => {
      if (finished) return;
      finished = true;
      if (rafId !== 0) cancelAnimationFrame(rafId);
      element.removeEventListener("pointermove", onMove);
      element.removeEventListener("pointerup", onUp);
      element.removeEventListener("pointercancel", onCancel);
      element.removeEventListener("lostpointercapture", onCancel);
      window.removeEventListener("blur", onCancel);
      activeCleanupRef.current = null;
      if (element.hasPointerCapture(pointerId)) {
        element.releasePointerCapture(pointerId);
      }
      setDragging(false);
      onLiveRatioChange(null);
      if (commit) {
        usePaneStore.getState().setSplitRatio(handle.splitId, latestRatio);
      }
    };

    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      latestRatio = computeRatio(moveEvent.clientX, moveEvent.clientY);
      if (rafId !== 0) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        onLiveRatioChange({ splitId: handle.splitId, ratio: latestRatio });
      });
    };

    const onUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      finish(true);
    };
    const onCancel = () => finish(false);

    activeCleanupRef.current = () => finish(false);
    element.addEventListener("pointermove", onMove);
    element.addEventListener("pointerup", onUp);
    element.addEventListener("pointercancel", onCancel);
    element.addEventListener("lostpointercapture", onCancel);
    window.addEventListener("blur", onCancel);
  };

  const onDoubleClick = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    onLiveRatioChange(null);
    usePaneStore.getState().setSplitRatio(handle.splitId, DEFAULT_SPLIT_RATIO);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    let nextRatio: number | null = null;
    if (isHorizontal) {
      if (event.key === "ArrowLeft") nextRatio = handle.ratio - KEYBOARD_RESIZE_STEP;
      else if (event.key === "ArrowRight") nextRatio = handle.ratio + KEYBOARD_RESIZE_STEP;
    } else {
      if (event.key === "ArrowUp") nextRatio = handle.ratio - KEYBOARD_RESIZE_STEP;
      else if (event.key === "ArrowDown") nextRatio = handle.ratio + KEYBOARD_RESIZE_STEP;
    }
    if (event.key === "Home") nextRatio = MIN_SPLIT_RATIO;
    else if (event.key === "End") nextRatio = MAX_SPLIT_RATIO;
    else if (event.key === "Enter" || event.key === "0") nextRatio = DEFAULT_SPLIT_RATIO;

    if (nextRatio === null) return;
    event.preventDefault();
    event.stopPropagation();
    usePaneStore.getState().setSplitRatio(handle.splitId, nextRatio);
  };

  const style: CSSProperties = isHorizontal
    ? {
        left: `calc(${handle.linePos * 100}% - 2.5px)`,
        top: `${handle.start * 100}%`,
        width: "5px",
        height: `${handle.length * 100}%`,
        zIndex: 30 - Math.min(handle.depth, 10),
      }
    : {
        top: `calc(${handle.linePos * 100}% - 2.5px)`,
        left: `${handle.start * 100}%`,
        height: "5px",
        width: `${handle.length * 100}%`,
        zIndex: 30 - Math.min(handle.depth, 10),
      };

  return (
    <div
      role="separator"
      aria-orientation={isHorizontal ? "vertical" : "horizontal"}
      aria-label={isHorizontal ? gt`Resize horizontal split` : gt`Resize vertical split`}
      aria-valuenow={Math.round(handle.ratio * 100)}
      aria-valuemin={Math.round(MIN_SPLIT_RATIO * 100)}
      aria-valuemax={Math.round(MAX_SPLIT_RATIO * 100)}
      tabIndex={0}
      data-pane-resize-handle={handle.direction}
      style={style}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
      onKeyDown={onKeyDown}
      className={cn(
        "group absolute select-none outline-none after:pointer-events-none after:absolute after:bg-border/80 after:transition-colors after:content-[''] hover:after:bg-primary/60 focus-visible:after:bg-primary",
        dragging && "after:bg-primary/80",
        isHorizontal
          ? "cursor-col-resize after:inset-y-0 after:left-1/2 after:w-px after:-translate-x-1/2"
          : "cursor-row-resize after:inset-x-0 after:top-1/2 after:h-px after:-translate-y-1/2",
      )}
    />
  );
}

function PaneLeafView({
  leaf,
  rect,
  visualOrder,
  fallbackTarget,
  preferLeafTarget,
  activePaneId,
  isMultiPane,
  canSplitMore,
  edges,
  modalOpen,
  onFocusActivePane,
}: {
  readonly leaf: PaneLeafNode;
  readonly rect: PaneRect;
  readonly visualOrder: number;
  readonly fallbackTarget: ThreadRouteTarget | null;
  readonly preferLeafTarget: boolean;
  readonly activePaneId: PaneId;
  readonly isMultiPane: boolean;
  readonly canSplitMore: boolean;
  readonly edges: PaneEdges;
  readonly modalOpen: boolean;
  readonly onFocusActivePane: () => void;
}) {
  const gt = useGT();
  const isActive = leaf.id === activePaneId;
  const effectiveTarget =
    isMultiPane || preferLeafTarget ? leaf.target : (fallbackTarget ?? leaf.target);
  const label = resolvePaneLabel(leaf, gt`Pane`);
  const headerDragCleanupRef = useRef<(() => void) | null>(null);
  const layoutVersion = `${rect.left.toFixed(4)}:${rect.top.toFixed(4)}:${rect.width.toFixed(4)}:${rect.height.toFixed(4)}`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- aborts any in-flight header drag if this pane unmounts
  useEffect(() => () => headerDragCleanupRef.current?.(), []);

  const paneContext: PaneViewContextValue = {
    paneId: leaf.id,
    isMultiPane,
    isActivePane: isActive,
    canSplitMore,
    edges,
    layoutVersion,
    onSplitPane: (direction) => {
      usePaneStore.getState().splitPane(leaf.id, direction);
      onFocusActivePane();
    },
    onClosePane: () => {
      usePaneStore.getState().closePane(leaf.id);
      onFocusActivePane();
    },
    onEqualizePanes: () => usePaneStore.getState().equalizeSplits(),
    onCloseOtherPanes: () => {
      usePaneStore.getState().closeOtherPanes(leaf.id);
      onFocusActivePane();
    },
    ...(isMultiPane
      ? {
          onHeaderPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
            headerDragCleanupRef.current?.();
            startPaneHeaderDrag(event, leaf, label, (cleanup) => {
              headerDragCleanupRef.current = cleanup;
            });
          },
        }
      : {}),
  };

  const activateIfNeeded = (event: { readonly target: EventTarget | null }) => {
    if (isActive) return;
    if (event.target instanceof Element && event.target.closest("[data-pane-controls]")) {
      return;
    }
    usePaneStore.getState().setActivePane(leaf.id);
  };

  const boxStyle: CSSProperties = isMultiPane
    ? {
        left: `${rect.left * 100}%`,
        top: `${rect.top * 100}%`,
        width: `${rect.width * 100}%`,
        height: `${rect.height * 100}%`,
      }
    : {
        left: 0,
        top: 0,
        width: "100%",
        height: "100%",
      };

  return (
    <div
      {...{
        [PANE_DROP_ELEMENT_ATTR]: leaf.id,
        [PANE_EMPTY_ATTR]: effectiveTarget === null ? "true" : "false",
      }}
      data-pane-active={isActive ? "true" : "false"}
      data-pane-order={visualOrder}
      onPointerDownCapture={activateIfNeeded}
      onFocusCapture={activateIfNeeded}
      style={boxStyle}
      className="absolute flex min-h-0 min-w-0 flex-col overflow-hidden bg-background"
    >
      {isMultiPane && isActive ? (
        <div
          aria-hidden="true"
          data-pane-active-indicator
          className="pointer-events-none absolute inset-x-0 top-0 z-40 h-0.5 bg-primary/75"
        />
      ) : null}
      <PaneViewContext value={paneContext}>
        {effectiveTarget !== null ? (
          <ThreadPaneContent
            target={effectiveTarget}
            background={modalOpen || !isActive}
            hidden={modalOpen}
            paneId={leaf.id}
          />
        ) : (
          <EmptyPaneView paneId={leaf.id} />
        )}
      </PaneViewContext>
    </div>
  );
}

/**
 * Isolated subscriber so `navigationRevision` updates never re-render the pane workspace tree.
 */
function PaneRouterSync({
  routeTarget,
  background,
  workspaceRef,
}: {
  readonly routeTarget: ThreadRouteTarget | null;
  readonly background: boolean;
  readonly workspaceRef: React.RefObject<HTMLDivElement | null>;
}) {
  const navigate = useNavigate();
  const navigationRevision = usePaneStore((state) => state.navigationRevision);
  const isSingleEmptyPane = usePaneStore(
    (state) => state.root.kind === "leaf" && state.root.target === null,
  );
  const routeTargetKey = paneTargetKey(routeTarget);
  const lastObservedRouteKeyRef = useRef<string | null>(null);
  const lastHandledNavRevisionRef = useRef(navigationRevision);
  const hasSyncedInitialRouteRef = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronizes external router navigations and collapsed empty single panes into the active pane without overwriting pane-initiated focus changes
  useEffect(() => {
    if (routeTarget === null || routeTargetKey === null) return;
    if (lastObservedRouteKeyRef.current === routeTargetKey && !isSingleEmptyPane) return;
    const isInitialSync = !hasSyncedInitialRouteRef.current;
    hasSyncedInitialRouteRef.current = true;
    lastObservedRouteKeyRef.current = routeTargetKey;
    const previousPaneId = usePaneStore.getState().activePaneId;
    usePaneStore.getState().syncRouteTarget(routeTarget, { preferEmptyPane: isInitialSync });
    const nextPaneId = usePaneStore.getState().activePaneId;
    if (!background && !isInitialSync && nextPaneId !== previousPaneId) {
      const activeEl = document.activeElement;
      if (!(activeEl instanceof HTMLElement && activeEl.matches("[data-sidebar-row] input"))) {
        focusActivePaneContent(workspaceRef.current, { requestWorkspaceFocus: false });
      }
    }
  }, [background, isSingleEmptyPane, routeTarget, routeTargetKey, workspaceRef]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronizes pane-initiated focus/split/drop changes back into the URL router once modal overlays are closed
  useEffect(() => {
    if (background) return;
    if (navigationRevision === lastHandledNavRevisionRef.current) return;
    lastHandledNavRevisionRef.current = navigationRevision;
    const state = usePaneStore.getState();
    const activeLeaf = selectActivePaneLeaf(state);
    const nextTarget = activeLeaf?.target ?? null;
    if (nextTarget === null) return;
    const nextKey = paneTargetKey(nextTarget);
    if (nextKey === routeTargetKey) {
      state.clearPendingSinglePaneRouteKey();
      return;
    }
    lastObservedRouteKeyRef.current = nextKey;
    if (nextTarget.kind === "server") {
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(nextTarget.threadRef),
        replace: true,
      });
    } else {
      void navigate({
        to: "/draft/$draftId",
        params: buildDraftThreadRouteParams(nextTarget.draftId),
        replace: true,
      });
    }
  }, [background, navigate, navigationRevision, routeTargetKey]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears pending single-pane route sync once the router catches up or the workspace unmounts
  useEffect(() => {
    const pendingKey = usePaneStore.getState().pendingSinglePaneRouteKey;
    if (pendingKey !== null && pendingKey === routeTargetKey) {
      usePaneStore.getState().clearPendingSinglePaneRouteKey();
    }
  }, [routeTargetKey]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears pending single-pane route sync on unmount so a later mount never renders a stale collapsed target
  useEffect(() => () => usePaneStore.getState().clearPendingSinglePaneRouteKey(), []);

  return null;
}

const PANE_FOCUS_FALLBACK_SELECTORS = [
  '[data-testid="composer-editor"]',
  "[data-workspace-focus-default]",
  '[data-workspace-area="panel"] [data-right-panel-surface-content] button, [data-workspace-area="panel"] [data-right-panel-surface-content] input, [data-workspace-area="panel"] [data-right-panel-surface-content] [tabindex="0"]',
  '[data-workspace-area="panel"]',
  'input[type="search"]',
  "button",
] as const;

function isFocusablePaneControl(element: HTMLElement): boolean {
  return (
    element.isConnected &&
    element.closest(
      '[inert], [hidden], [aria-hidden="true"], [data-chat-column-maximized-away="true"]',
    ) === null &&
    !element.matches(":disabled")
  );
}

function focusActivePaneContent(
  workspace: HTMLElement | null,
  options?: { readonly requestWorkspaceFocus?: boolean },
) {
  if (options?.requestWorkspaceFocus !== false) {
    requestWorkspaceContentFocus();
  }
  if (!workspace) return;
  window.requestAnimationFrame(() => {
    const activePane = workspace.querySelector<HTMLElement>('[data-pane-active="true"]');
    if (!activePane) return;
    if (document.activeElement && activePane.contains(document.activeElement)) return;
    for (const selector of PANE_FOCUS_FALLBACK_SELECTORS) {
      for (const candidate of activePane.querySelectorAll<HTMLElement>(selector)) {
        if (isFocusablePaneControl(candidate)) {
          candidate.focus({ preventScroll: true });
          return;
        }
      }
    }
  });
}

export function PaneWorkspace({
  routeTarget,
  background = false,
}: {
  readonly routeTarget: ThreadRouteTarget | null;
  readonly background?: boolean;
}) {
  const root = usePaneStore((state) => state.root);
  const activePaneId = usePaneStore((state) => state.activePaneId);
  const hasPendingSinglePaneRouteSync = usePaneStore(
    (state) =>
      state.root.kind === "leaf" &&
      state.root.target !== null &&
      state.pendingSinglePaneRouteKey !== null &&
      paneTargetKey(state.root.target) === state.pendingSinglePaneRouteKey,
  );
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const [liveSplitOverride, setLiveSplitOverride] = useState<{
    readonly splitId: string;
    readonly ratio: number;
  } | null>(null);

  const isMultiPane = selectIsMultiPane({ root, activePaneId });
  const leafCount = countPaneLeaves(root);
  const canSplitMore = leafCount < MAX_PANES;
  const geometry = computePaneGeometry(root, liveSplitOverride);
  const visualOrderById = new Map<PaneId, number>();
  for (const [index, entry] of geometry.leaves.entries()) {
    visualOrderById.set(entry.leaf.id, index);
  }
  // Keep DOM order invariant across splits, collapses, and swaps so ChatViews stay mounted.
  const orderedLeaves = [...geometry.leaves].toSorted((left, right) =>
    left.leaf.id.localeCompare(right.leaf.id),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers global keyboard shortcuts and Electron menu actions for split panes
  useEffect(() => {
    const splitHorizontal = () => {
      usePaneStore.getState().splitActivePane("horizontal");
      focusActivePaneContent(workspaceRef.current);
    };
    const splitVertical = () => {
      usePaneStore.getState().splitActivePane("vertical");
      focusActivePaneContent(workspaceRef.current);
    };
    const closePane = () => {
      const state = usePaneStore.getState();
      if (!selectIsMultiPane(state)) return false;
      state.closeActivePane();
      focusActivePaneContent(workspaceRef.current);
      return true;
    };
    const focusNext = () => {
      const state = usePaneStore.getState();
      if (!selectIsMultiPane(state)) return false;
      state.cycleActivePane(1);
      focusActivePaneContent(workspaceRef.current);
      return true;
    };
    const focusPrevious = () => {
      const state = usePaneStore.getState();
      if (!selectIsMultiPane(state)) return false;
      state.cycleActivePane(-1);
      focusActivePaneContent(workspaceRef.current);
      return true;
    };
    const equalize = () => {
      const state = usePaneStore.getState();
      if (!selectIsMultiPane(state)) return false;
      state.equalizeSplits();
      return true;
    };

    const runShortcut = (fn: () => boolean | void) => (event: KeyboardEvent) => {
      if (event.repeat || isCommandPaletteOpen()) return false;
      const result = fn();
      if (result === false) return false;
      event.preventDefault();
      event.stopPropagation();
      return true;
    };

    const disposers = [
      registerCommands(
        {
          "pane.splitHorizontal": runShortcut(splitHorizontal),
          "pane.splitVertical": runShortcut(splitVertical),
          "pane.close": runShortcut(closePane),
          "pane.focusNext": runShortcut(focusNext),
          "pane.focusPrevious": runShortcut(focusPrevious),
          "pane.equalize": runShortcut(equalize),
        },
        {
          when: (event) => !background && !isKeybindingCaptureTarget(event),
        },
      ),
      registerMenuAction("pane.splitHorizontal", () => {
        if (!background) splitHorizontal();
      }),
      registerMenuAction("pane.splitVertical", () => {
        if (!background) splitVertical();
      }),
      registerMenuAction("pane.close", () => {
        if (!background) closePane();
      }),
      registerMenuAction("pane.focusNext", () => {
        if (!background) focusNext();
      }),
      registerMenuAction("pane.focusPrevious", () => {
        if (!background) focusPrevious();
      }),
      registerMenuAction("pane.equalize", () => {
        if (!background) equalize();
      }),
    ];

    return () => {
      for (const dispose of disposers) dispose();
    };
  }, [background]);

  return (
    <SidebarInset
      className="h-svh min-h-0 overflow-hidden overscroll-y-none md:h-dvh"
      inert={background}
    >
      <PaneRouterSync
        routeTarget={routeTarget}
        background={background}
        workspaceRef={workspaceRef}
      />
      <div
        ref={workspaceRef}
        className="relative min-h-0 min-w-0 flex-1 overflow-hidden"
        data-pane-workspace={isMultiPane ? "multi" : "single"}
      >
        {orderedLeaves.map(({ leaf, rect, edges }) => (
          <PaneLeafView
            key={leaf.id}
            leaf={leaf}
            rect={rect}
            visualOrder={visualOrderById.get(leaf.id) ?? 0}
            fallbackTarget={routeTarget}
            preferLeafTarget={hasPendingSinglePaneRouteSync}
            activePaneId={activePaneId}
            isMultiPane={isMultiPane}
            canSplitMore={canSplitMore}
            edges={edges}
            modalOpen={background}
            onFocusActivePane={() => focusActivePaneContent(workspaceRef.current)}
          />
        ))}
        {geometry.handles.map((handle) => (
          <PaneResizeHandle
            key={handle.splitId}
            handle={handle}
            workspaceRef={workspaceRef}
            onLiveRatioChange={setLiveSplitOverride}
          />
        ))}
      </div>
      <PaneDropOverlay />
    </SidebarInset>
  );
}
