import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { planBotThreadMove } from "@t3tools/client-runtime/state/thread-order";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";

import { getClientSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { requestWorkspaceContentFocus } from "~/lib/workspaceFocus";
import { clearPaneDrag, getPaneDragState, updatePaneDrag } from "~/panes/paneDrag";
import { usePaneStore } from "~/panes/paneStore";
import { outsideWindow } from "~/popoutLayout";
import { readThreadShells } from "~/state/entities";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { showPopout } from "~/threadPopoutActions";
import { threadPopoutsSupported } from "~/threadPopoutStore";
import { stackedThreadToast, toastManager } from "../ui/toast";

const BOT_DRAG_ACTIVATION_DISTANCE_PX = 6;
const ROW_ATTR = "data-bot-thread-row";

interface Point {
  readonly x: number;
  readonly y: number;
}

interface BotThreadDropTarget {
  readonly key: string;
  readonly placement: "before" | "after";
}

interface BotThreadDragHandlers {
  readonly onStart: () => void;
  readonly onMove: (point: Point) => void;
  /** 同じ一覧の行に落としたときは true。ペインには置かない。 */
  readonly onDrop: (point: Point) => boolean;
  readonly onEnd: (outcome: "reordered" | "dropped" | "cancelled") => void;
}

export interface BotThreadDragOptions {
  /** 並べ替えもできるドラッグのとき、一覧に出ているボットの会話。 */
  readonly ordered?: ReadonlyArray<EnvironmentThreadShell>;
  readonly onStart?: () => void;
  readonly onMove?: (point: Point) => void;
  readonly onEnd?: BotThreadDragHandlers["onEnd"];
}

export function botThreadRowProps(threadRef: ScopedThreadRef) {
  return { [ROW_ATTR]: scopedThreadKey(threadRef) };
}

/** ドラッグ中の会話が入る位置を示す線。置く行は `relative` にする。 */
export function BotThreadDropLine(props: {
  readonly target: BotThreadDropTarget | null;
  readonly threadRef: ScopedThreadRef;
}) {
  if (props.target?.key !== scopedThreadKey(props.threadRef)) return null;
  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded-full bg-primary",
        props.target.placement === "before" ? "top-0" : "bottom-0",
      )}
    />
  );
}

function startBotThreadPaneDrag(
  event: ReactPointerEvent<HTMLElement>,
  threadRef: ScopedThreadRef,
  label: string,
  registerCleanup: (cleanup: (() => void) | null) => void,
  options: BotThreadDragHandlers,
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
      options.onEnd("cancelled");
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
      options.onStart();
      window.getSelection()?.removeAllRanges();
      document.addEventListener("selectionchange", clearSelectionDuringDrag);
    }
    moveEvent.preventDefault();
    options.onMove({ x: moveEvent.clientX, y: moveEvent.clientY });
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
    if (options.onDrop({ x: upEvent.clientX, y: upEvent.clientY })) {
      options.onEnd("reordered");
      return;
    }
    options.onEnd("dropped");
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

/** ボットの会話を、ペイン・ウィンドウの外・同じ一覧の行の間へドラッグする。 */
export function useBotThreadDrag(environmentId: EnvironmentId) {
  const gt = useGT();
  const m = useMessages();
  const reorderActive = useOrchestrationCommand(threadEnvironment.reorderActive, {
    reportFailure: false,
  });
  const [dropTarget, setDropTarget] = useState<BotThreadDropTarget | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 一覧が消えたら、途中のドラッグを中止する
  useEffect(() => () => cleanupRef.current?.(), []);

  const reorder = async (
    ordered: ReadonlyArray<EnvironmentThreadShell>,
    movedKey: string,
    target: BotThreadDropTarget,
  ) => {
    const assignments = planBotThreadMove({
      ordered,
      allThreads: readThreadShells(),
      environmentId,
      movedId: movedKey,
      targetId: target.key,
      placement: target.placement,
    });
    for (const { id, orderKey } of assignments ?? []) {
      const thread = ordered.find((row) => scopedThreadKey(refOf(row)) === id);
      if (!thread) continue;
      const result = await reorderActive({
        environmentId,
        input: { threadId: thread.id, orderKey },
      });
      if (result._tag === "Success") continue;
      if (!isAtomCommandInterrupted(result)) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Failed to reorder active threads`,
            description:
              thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`,
          }),
        );
      }
      return;
    }
  };

  const start = (
    event: ReactPointerEvent<HTMLElement>,
    threadRef: ScopedThreadRef,
    label: string,
    options: BotThreadDragOptions = {},
  ) => {
    // 指でのドラッグは一覧のスクロールに使う。
    if (event.pointerType === "touch") return;
    const movedKey = scopedThreadKey(threadRef);
    const ordered = options.ordered ?? [];
    const keys = new Set(ordered.map((thread) => scopedThreadKey(refOf(thread))));
    // ピン留めした会話の位置は、サーバーが変更を断る。
    const canReorder = ordered.some(
      (thread) => thread.pinnedAt == null && scopedThreadKey(refOf(thread)) === movedKey,
    );
    const targetAt = (point: Point): BotThreadDropTarget | null => {
      if (!canReorder) return null;
      const row = document
        .elementFromPoint(point.x, point.y)
        ?.closest<HTMLElement>(`[${ROW_ATTR}]`);
      const key = row?.getAttribute(ROW_ATTR);
      if (!row || !key || key === movedKey || !keys.has(key)) return null;
      const rect = row.getBoundingClientRect();
      return { key, placement: point.y < rect.top + rect.height / 2 ? "before" : "after" };
    };
    cleanupRef.current?.();
    startBotThreadPaneDrag(
      event,
      threadRef,
      label,
      (cleanup) => {
        cleanupRef.current = cleanup;
      },
      {
        onStart: () => options.onStart?.(),
        onMove: (point) => {
          const next = targetAt(point);
          setDropTarget((current) =>
            current?.key === next?.key && current?.placement === next?.placement ? current : next,
          );
          options.onMove?.(point);
        },
        onDrop: (point) => {
          const target = targetAt(point);
          if (target) void reorder(ordered, movedKey, target);
          return target !== null;
        },
        onEnd: (outcome) => {
          setDropTarget(null);
          options.onEnd?.(outcome);
        },
      },
    );
  };

  return { dropTarget, start };
}

function refOf(thread: EnvironmentThreadShell): ScopedThreadRef {
  return { environmentId: thread.environmentId, threadId: thread.id };
}
