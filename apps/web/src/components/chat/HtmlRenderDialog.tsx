import type { ScopedThreadRef } from "@t3tools/contracts";
import {
  HTML_RENDER_COLUMN_WIDTH,
  htmlRenderFrameHeight,
  type HtmlRenderReference,
} from "@t3tools/shared/htmlRender";
import { useGT } from "gt-react";
import { MinusIcon, PlusIcon, XIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";

import { observeResize } from "~/lib/observeResize";
import { textDirection } from "~/textDirection";

import { HtmlRenderDocument } from "../files/BrowserDocumentFrame";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";

export function HtmlRenderDialog(props: {
  readonly src: string;
  readonly existingFrame?: React.RefObject<HTMLIFrameElement | null> | undefined;
  readonly existingHeight?: number | undefined;
  readonly htmlRender: HtmlRenderReference;
  readonly threadRef?: ScopedThreadRef | undefined;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { title } = props.htmlRender;
  const [zoom, setZoom] = useState(1);
  const fallbackRef = useRef<HTMLIFrameElement>(null);
  const { existingFrame } = props;
  const previewRef = existingFrame ?? fallbackRef;
  const originalParent = useRef<HTMLElement | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ポータルの削除前に iframe を元の位置に戻す。
  useLayoutEffect(
    () => () => {
      const frame = existingFrame?.current;
      const parent = originalParent.current;
      if (frame?.isConnected && parent?.isConnected) parent.moveBefore(frame, parent.firstChild);
    },
    [existingFrame],
  );
  // iframe を再読み込みせず、ページの入力内容と表示状態を維持する。
  const moveFrame = (box: HTMLDivElement | null) => {
    if (!box) return;
    const frame = existingFrame?.current;
    const parent = frame?.parentElement;
    if (!frame || !parent || parent === box) return;
    originalParent.current = parent;
    box.moveBefore(frame, null);
  };
  const [width, setWidth] = useState(HTML_RENDER_COLUMN_WIDTH);
  // A callback ref, since the popup can mount after this component's first commit.
  const measureBox = (box: HTMLDivElement) => {
    setWidth(box.clientWidth);
    return observeResize(box, ([entry]) => {
      // Rounded like clientWidth, so the two writes agree at fractional widths.
      if (entry) setWidth(Math.round(entry.contentRect.width));
    });
  };
  const [contentHeight, setContentHeight] = useState<number>();
  // Zoom divides the page's layout width, so the page reflows to fill the card
  // at every level, and the frame is as tall as the page so only the card scrolls.
  const height = htmlRenderFrameHeight(
    props.htmlRender,
    width / zoom,
    props.existingHeight ?? contentHeight,
  );
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup
        variant="media"
        showCloseButton={false}
        bottomStickOnMobile={false}
        className="row-start-1"
        initialFocus={previewRef}
      >
        <DialogTitle className="sr-only">{gt`Expanded ${{ title }} preview`}</DialogTitle>
        {/* 1144px is the widest the server measures a page; pages are written for the reply column and stretch badly beyond it. */}
        <div className="relative w-[min(92vw,1176px)]">
          <Button
            aria-label={gt`Close`}
            size="icon-xs"
            variant="media-close"
            className="absolute right-0 -top-10 z-20"
            onClick={props.onClose}
          >
            <XIcon />
          </Button>
          {/* Keep the measured width fixed when a page reflows just enough to toggle the scrollbar. */}
          <div className="max-h-[min(86vh,calc(100vh-160px))] scrollbar-gutter-stable overflow-y-auto overscroll-contain rounded-lg bg-background p-4 shadow-2xl ring-1 ring-border/70">
            <div ref={measureBox}>
              <div style={{ zoom, height }} ref={moveFrame}>
                {existingFrame ? null : (
                  <HtmlRenderDocument
                    frameRef={previewRef}
                    src={props.src}
                    title={title}
                    threadRef={props.threadRef}
                    className="block size-full outline-none"
                    onContentHeight={setContentHeight}
                    onUnhandledEscape={props.onClose}
                  />
                )}
              </div>
            </div>
          </div>
          <div className="mt-2 flex min-w-0 items-center justify-center gap-3 text-xs text-white/80">
            <span className="truncate" dir={textDirection(title)}>
              {title}
            </span>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                aria-label={gt`Zoom out`}
                size="icon-sm"
                variant="overlay"
                disabled={zoom === 0.5}
                onClick={() => setZoom((value) => value - 0.25)}
              >
                <MinusIcon />
              </Button>
              <Button
                aria-label={gt`Reset zoom`}
                size="sm"
                variant="overlay"
                onClick={() => setZoom(1)}
              >
                {Math.round(zoom * 100)}%
              </Button>
              <Button
                aria-label={gt`Zoom in`}
                size="icon-sm"
                variant="overlay"
                disabled={zoom === 2}
                onClick={() => setZoom((value) => value + 0.25)}
              >
                <PlusIcon />
              </Button>
            </div>
          </div>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
