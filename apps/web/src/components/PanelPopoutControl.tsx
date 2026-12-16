import { settingTarget } from "~/settingTargets";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { AppWindowIcon } from "lucide-react";
import { useClientSettings } from "~/hooks/useSettings";
import {
  useThreadPopoutStore,
  threadPopoutsSupported,
  closePopout,
  openPopout,
} from "~/threadPopoutStore";
import { destinationKey } from "~/popoutLayout";
import {
  useRightPanelStore,
  type RightPanelSurface,
  selectThreadRightPanelState,
} from "~/rightPanelStore";
import { Button } from "./ui/button";
import { toastManager } from "./ui/toast";

export function usePanelWindow(
  threadRef: ScopedThreadRef | null,
  surface: RightPanelSurface | null,
) {
  const key =
    threadRef && surface
      ? destinationKey({ kind: "panel", threadRef, surfaceId: surface.id })
      : null;
  return useThreadPopoutStore((s) => s.tools.find((p) => p.key === key));
}

export function PanelPopoutControl({
  threadRef,
  surface,
}: {
  threadRef: ScopedThreadRef;
  surface: RightPanelSurface;
}) {
  const gt = useGT();
  const enabled = useClientSettings((s) => s.threadPopoutWindowsEnabled);
  const popout = usePanelWindow(threadRef, surface);
  if (
    !threadPopoutsSupported ||
    (!enabled && !popout) ||
    !(
      surface.kind === "terminal" ||
      surface.kind === "diff" ||
      (surface.kind === "file" && !surface.attachment)
    )
  )
    return null;
  const label = popout ? gt`Return to main window` : gt`Pop out into window`;
  const detach = async () => {
    if (popout) {
      closePopout(popout.name);
      return;
    }
    const panel = useRightPanelStore.getState();
    if (surface.kind === "file") panel.keepFile(threadRef, surface.relativePath);
    const destination = { kind: "panel", surfaceId: surface.id, threadRef } as const;
    const opened = await openPopout(destination).catch(() => false);
    if (!opened) {
      toastManager.add({ type: "error", title: gt`Could not update window` });
      return;
    }
    if (!useThreadPopoutStore.getState().tools.some((p) => p.key === destinationKey(destination)))
      return;
    const current = selectThreadRightPanelState(
      useRightPanelStore.getState().byThreadKey,
      threadRef,
    );
    if (current.activeSurfaceId === surface.id) panel.close(threadRef);
  };
  return (
    <Button
      size="icon-xs"
      variant="ghost-muted"
      title={label}
      {...settingTarget("thread-popout-windows", "panel-animations")}
      aria-label={label}
      onClick={() => void detach()}
    >
      <AppWindowIcon />
    </Button>
  );
}
