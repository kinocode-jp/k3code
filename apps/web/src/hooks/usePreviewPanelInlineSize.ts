import { useState } from "react";

import { type ResizableWidthHandlers, useResizableWidth } from "./useResizableWidth";
import { observeResize } from "../lib/observeResize";

export interface PreviewPanelInlineSize {
  readonly width: number;
  readonly handlers: ResizableWidthHandlers;
  /** Ref-callback body for the panel host: measures the row the panel shares. */
  readonly observeRow: (host: HTMLElement) => () => void;
}

const PREVIEW_PANEL_WIDTH_STORAGE_KEY = "k3code:preview-panel-width";
const PREVIEW_PANEL_MIN_WIDTH = 360;
const PREVIEW_PANEL_COMPACT_MIN_WIDTH = 220;
const PREVIEW_PANEL_MAX_WIDTH_FRACTION = 0.7;
/** Below this, the sibling chat column's composer overflows. */
const SIBLING_COLUMN_MIN_WIDTH = 360;
const SIBLING_COLUMN_COMPACT_MIN_WIDTH = 220;
const PREVIEW_PANEL_DEFAULT_WIDTH = 540;

export function usePreviewPanelInlineSize(
  options: {
    readonly enabled?: boolean | undefined;
    readonly widthStorageKey?: string | undefined;
    readonly defaultWidth?: number | undefined;
    readonly container?: HTMLElement | null | undefined;
  } = {},
): PreviewPanelInlineSize {
  const enabled = options.enabled ?? true;
  const container = options.container;
  const [bounds, setBounds] = useState(() =>
    getPreviewPanelWidthBounds(typeof window === "undefined" ? 1280 : window.innerWidth),
  );
  const { width, handlers } = useResizableWidth({
    storageKey: options.widthStorageKey ?? PREVIEW_PANEL_WIDTH_STORAGE_KEY,
    defaultWidth: options.defaultWidth ?? PREVIEW_PANEL_DEFAULT_WIDTH,
    minWidth: bounds.minWidth,
    maxWidth: bounds.maxWidth,
    edge: "left",
  });
  const observeRow = (host: HTMLElement) => {
    const row = container ?? (enabled ? host.parentElement : null) ?? null;
    // The panel's own window: a thread pop-out has its own width.
    const view = host.ownerDocument.defaultView ?? window;
    // Ref callbacks run before paint, so the width is clamped without an over-wide
    // flash on mount. Only the derived bounds are stored so unchanged bounds skip re-renders.
    const measure = () => {
      const next = getPreviewPanelWidthBounds(view.innerWidth, row?.clientWidth);
      setBounds((current) =>
        current.minWidth === next.minWidth && current.maxWidth === next.maxWidth ? current : next,
      );
    };
    measure();
    let frame = 0;
    const onResize = () => {
      if (frame !== 0) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    };
    view.addEventListener("resize", onResize);
    const stopObserving = row ? observeResize(row, measure) : undefined;
    return () => {
      view.removeEventListener("resize", onResize);
      if (frame !== 0) window.cancelAnimationFrame(frame);
      stopObserving?.();
    };
  };
  return { width, handlers, observeRow };
}

function getPreviewPanelWidthBounds(
  viewportWidth: number,
  containerWidth?: number,
): { readonly minWidth: number; readonly maxWidth: number } {
  const effectiveContainer =
    containerWidth !== undefined && containerWidth > 0 ? Math.floor(containerWidth) : undefined;
  const isCompactContainer =
    effectiveContainer !== undefined &&
    effectiveContainer < PREVIEW_PANEL_MIN_WIDTH + SIBLING_COLUMN_MIN_WIDTH;
  const minWidth = isCompactContainer
    ? Math.max(
        PREVIEW_PANEL_COMPACT_MIN_WIDTH,
        Math.min(PREVIEW_PANEL_MIN_WIDTH, Math.floor(effectiveContainer * 0.4)),
      )
    : PREVIEW_PANEL_MIN_WIDTH;
  const siblingMin = isCompactContainer
    ? Math.min(
        SIBLING_COLUMN_MIN_WIDTH,
        Math.max(SIBLING_COLUMN_COMPACT_MIN_WIDTH, Math.floor(effectiveContainer * 0.4)),
      )
    : SIBLING_COLUMN_MIN_WIDTH;
  const fractionCap = Math.floor(
    (effectiveContainer ?? viewportWidth) * PREVIEW_PANEL_MAX_WIDTH_FRACTION,
  );
  const containerCap =
    effectiveContainer === undefined ? Infinity : effectiveContainer - siblingMin;
  // Keep max >= min; an inverted clamp would overwrite the saved width on drag end.
  return {
    minWidth,
    maxWidth: Math.max(minWidth, Math.min(fractionCap, containerCap)),
  };
}
