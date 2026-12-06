import { Columns2Icon } from "lucide-react";

import { usePaneDragState, type PaneDropPreview } from "./paneDrag";

function computeDropPreviewBox(preview: PaneDropPreview): {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
} {
  const { rect, position } = preview;
  const inset = 6;
  switch (position) {
    case "left":
      return {
        left: rect.left + inset,
        top: rect.top + inset,
        width: Math.max(24, rect.width / 2 - inset * 1.5),
        height: Math.max(24, rect.height - inset * 2),
      };
    case "right":
      return {
        left: rect.left + rect.width / 2 + inset / 2,
        top: rect.top + inset,
        width: Math.max(24, rect.width / 2 - inset * 1.5),
        height: Math.max(24, rect.height - inset * 2),
      };
    case "top":
      return {
        left: rect.left + inset,
        top: rect.top + inset,
        width: Math.max(24, rect.width - inset * 2),
        height: Math.max(24, rect.height / 2 - inset * 1.5),
      };
    case "bottom":
      return {
        left: rect.left + inset,
        top: rect.top + rect.height / 2 + inset / 2,
        width: Math.max(24, rect.width - inset * 2),
        height: Math.max(24, rect.height / 2 - inset * 1.5),
      };
    case "center":
      return {
        left: rect.left + inset,
        top: rect.top + inset,
        width: Math.max(24, rect.width - inset * 2),
        height: Math.max(24, rect.height - inset * 2),
      };
  }
}

export function PaneDropOverlay() {
  const drag = usePaneDragState();
  if (!drag) return null;

  const box = drag.preview ? computeDropPreviewBox(drag.preview) : null;

  return (
    <>
      {box ? (
        <div
          aria-hidden="true"
          data-pane-drop-preview={drag.preview?.position}
          className="pointer-events-none fixed z-[140] rounded-lg border-2 border-primary/70 bg-primary/14 shadow-sm"
          style={{
            left: box.left,
            top: box.top,
            width: box.width,
            height: box.height,
          }}
        />
      ) : null}
      {drag.showGhost ? (
        <div
          aria-hidden="true"
          data-pane-drag-ghost
          className="pointer-events-none fixed z-[150] flex max-w-64 items-center gap-1.5 rounded-md border border-border bg-popover/95 px-2.5 py-1 text-xs font-medium text-popover-foreground shadow-md backdrop-blur-xs"
          style={{
            left: drag.point.x + 12,
            top: drag.point.y + 12,
          }}
        >
          <Columns2Icon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">{drag.label}</span>
        </div>
      ) : null}
    </>
  );
}
