import type { ExternalBot } from "@t3tools/client-runtime/external-bots";
import { type PointerEvent as ReactPointerEvent, useEffect, useRef } from "react";

import { clearPaneDrag, getPaneDragState, updatePaneDrag } from "~/panes/paneDrag";
import { useSidebar } from "../ui/sidebar";
import { useOpenExternalBot } from "./useOpenExternalBot";

const DRAG_ACTIVATION_DISTANCE_PX = 6;

/** 一覧の外部ボットを、ペインへドラッグして開く。 */
export function useExternalBotDrag() {
  const { canOpenInPane, openExternalBot } = useOpenExternalBot();
  const { isMobile } = useSidebar();
  const cleanupRef = useRef<(() => void) | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 一覧が消えたら、途中のドラッグを中止する
  useEffect(() => () => cleanupRef.current?.(), []);

  return (bot: ExternalBot, event: ReactPointerEvent<HTMLElement>) => {
    // 指でのドラッグは一覧のスクロールに使う。
    if (isMobile || event.pointerType === "touch" || !canOpenInPane(bot)) return;
    if (!event.isPrimary || event.button !== 0) return;
    const { pointerId, clientX: startX, clientY: startY } = event;
    let dragging = false;
    let cancelled = false;

    const cleanup = () => {
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", cleanup, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", cleanup);
      cleanupRef.current = null;
      if (dragging) clearPaneDrag();
    };
    const onMove = (move: PointerEvent) => {
      if (move.pointerId !== pointerId || cancelled) return;
      if ((move.buttons & 1) === 0) return cleanup();
      if (!dragging) {
        const distance = Math.hypot(move.clientX - startX, move.clientY - startY);
        if (distance < DRAG_ACTIVATION_DISTANCE_PX) return;
        dragging = true;
        window.getSelection()?.removeAllRanges();
      }
      move.preventDefault();
      updatePaneDrag({
        source: { kind: "new" },
        label: bot.name,
        point: { x: move.clientX, y: move.clientY },
        showGhost: true,
      });
    };
    const onUp = (up: PointerEvent) => {
      if (up.pointerId !== pointerId) return;
      const preview = cancelled ? null : (getPaneDragState()?.preview ?? null);
      const dragged = dragging;
      cleanup();
      if (!dragged) return;
      // 元の行の上で離すと click も出るので、そのまま開かないように止める。
      const swallow = (click: MouseEvent) => {
        click.preventDefault();
        click.stopPropagation();
      };
      window.addEventListener("click", swallow, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener("click", swallow, true), 0);
      if (preview) {
        openExternalBot(bot, { paneId: preview.targetPaneId, position: preview.position });
      }
    };
    const onKeyDown = (key: KeyboardEvent) => {
      if (key.key !== "Escape" || !dragging) return;
      key.preventDefault();
      cancelled = true;
      clearPaneDrag();
    };

    cleanupRef.current?.();
    cleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", cleanup, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", cleanup);
  };
}
