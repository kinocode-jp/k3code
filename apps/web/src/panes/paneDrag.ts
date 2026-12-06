import { useSyncExternalStore } from "react";

import type { PaneDropPosition, PaneDropSource, PaneId } from "./paneTree.logic";

export const PANE_DROP_ELEMENT_ATTR = "data-pane-id";
export const PANE_EMPTY_ATTR = "data-pane-empty";

export interface PaneDropPreview {
  readonly targetPaneId: PaneId;
  readonly position: PaneDropPosition;
  readonly rect: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  };
}

export interface PaneDragState {
  readonly source: PaneDropSource;
  readonly label: string;
  readonly point: { readonly x: number; readonly y: number };
  readonly preview: PaneDropPreview | null;
  /** True when the drag started from a pane header (renders our own ghost chip). */
  readonly showGhost: boolean;
}

let dragState: PaneDragState | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function usePaneDragState(): PaneDragState | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => dragState,
    () => null,
  );
}

export function getPaneDragState(): PaneDragState | null {
  return dragState;
}

/**
 * Splits a pane rect into 5 drop zones: left/right/top/bottom edges (25% band) and center.
 * Empty panes always accept into center so dropping anywhere fills them cleanly.
 */
export function resolvePaneDropPosition(
  point: { readonly x: number; readonly y: number },
  rect: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  },
  options?: { readonly isEmpty?: boolean },
): PaneDropPosition {
  if (options?.isEmpty) return "center";
  if (rect.width <= 0 || rect.height <= 0) return "center";
  const relX = (point.x - rect.left) / rect.width;
  const relY = (point.y - rect.top) / rect.height;
  const edgeThreshold = 0.25;
  const distLeft = relX;
  const distRight = 1 - relX;
  const distTop = relY;
  const distBottom = 1 - relY;
  const minDist = Math.min(distLeft, distRight, distTop, distBottom);
  if (minDist > edgeThreshold) return "center";
  if (minDist === distLeft) return "left";
  if (minDist === distRight) return "right";
  if (minDist === distTop) return "top";
  return "bottom";
}

function hitTestPaneDropTarget(
  point: { readonly x: number; readonly y: number },
  source: PaneDropSource,
  options?: { readonly ignoreComposerContextTarget?: boolean },
): PaneDropPreview | null {
  if (typeof document === "undefined") return null;
  const element = document.elementFromPoint(point.x, point.y);
  if (!(element instanceof Element)) return null;
  // Let sidebar thread drags over a composer keep attaching as chat context.
  if (options?.ignoreComposerContextTarget && element.closest("[data-thread-context-drop]")) {
    return null;
  }
  const paneElement = element.closest<HTMLElement>(`[${PANE_DROP_ELEMENT_ATTR}]`);
  if (!paneElement) return null;
  const targetPaneId = paneElement.getAttribute(PANE_DROP_ELEMENT_ATTR);
  if (!targetPaneId) return null;
  if (source.kind === "pane" && source.paneId === targetPaneId) return null;
  const domRect = paneElement.getBoundingClientRect();
  const rect = {
    left: domRect.left,
    top: domRect.top,
    width: domRect.width,
    height: domRect.height,
  };
  const isEmpty = paneElement.getAttribute(PANE_EMPTY_ATTR) === "true";
  const position = resolvePaneDropPosition(point, rect, {
    isEmpty: source.kind === "target" && isEmpty,
  });
  return { targetPaneId, position, rect };
}

export function updatePaneDrag(input: {
  readonly source: PaneDropSource;
  readonly label: string;
  readonly point: { readonly x: number; readonly y: number };
  readonly showGhost: boolean;
  readonly ignoreComposerContextTarget?: boolean;
}): PaneDropPreview | null {
  const preview = hitTestPaneDropTarget(
    input.point,
    input.source,
    input.ignoreComposerContextTarget !== undefined
      ? { ignoreComposerContextTarget: input.ignoreComposerContextTarget }
      : undefined,
  );
  dragState = {
    source: input.source,
    label: input.label,
    point: input.point,
    preview,
    showGhost: input.showGhost,
  };
  emit();
  return preview;
}

export function clearPaneDrag(): void {
  if (dragState === null) return;
  dragState = null;
  emit();
}
