import { settingTarget } from "~/settingTargets";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { useGT } from "gt-react";
import { GripVerticalIcon, PanelLeftIcon, PinIcon, PinOffIcon, Undo2Icon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useProject, useQuietThreadShells, useQuietThreadShell } from "~/state/entities";
import {
  closePopout,
  pinPopout,
  switchPopoutThread,
  type Popout,
  type ThreadPopout,
} from "~/threadPopoutStore";
import { useRightPanelStore } from "~/rightPanelStore";
import { buildThreadRouteParams } from "~/threadRoutes";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";
import { Button } from "./ui/button";
import { toastManager } from "./ui/toast";
import { cn } from "~/lib/utils";

const RETURN_FORMAT = "application/x-k3code-popout";
let pendingReturn: (() => void) | null = null;
export function listenForReturn() {
  const over = (event: DragEvent) => {
    if (!pendingReturn || !event.dataTransfer?.types.includes(RETURN_FORMAT)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
  };
  const drop = (event: DragEvent) => {
    if (!pendingReturn || !event.dataTransfer?.types.includes(RETURN_FORMAT)) return;
    over(event);
    const finish = pendingReturn;
    pendingReturn = null;
    finish();
  };
  window.addEventListener("dragover", over, true);
  window.addEventListener("drop", drop, true);
  return () => {
    pendingReturn = null;
    window.removeEventListener("dragover", over, true);
    window.removeEventListener("drop", drop, true);
  };
}

function ProjectRail({ popout }: { popout: ThreadPopout }) {
  const { threadRef } = popout;
  const shell = useQuietThreadShell(threadRef);
  const project = useProject(shell ? scopeProjectRef(shell.environmentId, shell.projectId) : null);
  const rows = useQuietThreadShells().filter(
    (t) =>
      t.environmentId === threadRef.environmentId &&
      t.projectId === shell?.projectId &&
      !t.archivedAt &&
      !t.deletedAt,
  );
  const gt = useGT();
  return (
    <aside className="w-48 max-w-[38%] shrink-0 overflow-y-auto border-r border-border bg-sidebar p-2 text-sidebar-foreground">
      <h2 className="truncate px-2 py-2 text-xs font-semibold">{project?.title}</h2>
      {rows.map((t) => (
        <button
          key={t.id}
          type="button"
          aria-label={t.title}
          aria-current={t.id === threadRef.threadId}
          className={cn(
            "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-sidebar-row-hover",
            t.id === threadRef.threadId && "bg-sidebar-row-selected font-medium",
          )}
          onClick={() => switchPopoutThread(popout.name, scopeThreadRef(t.environmentId, t.id))}
        >
          {t.hasPendingApprovals || t.hasPendingUserInput ? (
            <span className="size-1.5 shrink-0 rounded-full bg-warning" />
          ) : threadRuntimeIsActive(t.runtime) ? (
            <span className="size-1.5 shrink-0 rounded-full bg-success" />
          ) : null}
          <span className="truncate">{t.title || gt`Thread`}</span>
        </button>
      ))}
    </aside>
  );
}

export function PopoutChrome({
  popout,
  title,
  children,
}: {
  popout: Popout;
  title: string;
  children: ReactNode;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const showRail = expanded ?? popout.placement.destination.kind === "project";
  const pinned = popout.placement.pinned;
  const pinLabel = pinned ? gt`Unpin window` : gt`Always on top`;
  const returnLabel = gt`Return to main window`;
  const finish = () => {
    const target = popout.placement.destination;
    if (target.kind === "panel" && target.surfaceId !== "drawer")
      useRightPanelStore.getState().activateSurface(target.threadRef, target.surfaceId);
    closePopout(popout.name);
    void window.desktopBridge?.revealWindow();
    if ("threadRef" in target)
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(target.threadRef),
      });
  };
  return (
    <>
      <div className="flex h-[var(--workspace-topbar-height)] shrink-0 items-center gap-1 border-b border-border bg-muted/30 pr-(--workspace-controls-right) pl-(--workspace-controls-left) [-webkit-app-region:drag]">
        <div className="mx-1 flex items-center gap-0.5 [-webkit-app-region:no-drag]">
          <SharedTooltipTrigger
            label={gt`Drag back to the main window`}
            render={
              <span
                draggable
                className="cursor-grab px-1 text-muted-foreground active:cursor-grabbing"
                onDragStart={(event) => {
                  event.dataTransfer.setData(RETURN_FORMAT, popout.name);
                  event.dataTransfer.effectAllowed = "move";
                  pendingReturn = finish;
                }}
                onDragEnd={() => {
                  pendingReturn = null;
                }}
              />
            }
          >
            <GripVerticalIcon className="size-4" />
          </SharedTooltipTrigger>
          {"threadRef" in popout ? (
            <Button
              variant="ghost-muted"
              size="icon-xs"
              title={gt`Project threads`}
              aria-label={gt`Project threads`}
              aria-pressed={showRail}
              onClick={() => setExpanded(!showRail)}
            >
              <PanelLeftIcon />
            </Button>
          ) : null}
          <Button
            size="icon-xs"
            variant={pinned ? "secondary" : "ghost-muted"}
            title={pinLabel}
            {...settingTarget("thread-popout-windows")}
            aria-label={pinLabel}
            aria-pressed={pinned}
            onClick={() =>
              void pinPopout(popout.name, !pinned).catch(() =>
                toastManager.add({ type: "error", title: gt`Could not update window` }),
              )
            }
          >
            {pinned ? <PinOffIcon /> : <PinIcon />}
          </Button>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            title={returnLabel}
            {...settingTarget("thread-popout-windows")}
            aria-label={returnLabel}
            onClick={finish}
          >
            <Undo2Icon />
          </Button>
        </div>
        <span className="truncate pr-3 text-xs font-medium text-muted-foreground">{title}</span>
      </div>
      <div className="flex min-h-0 flex-1">
        {"threadRef" in popout && showRail ? <ProjectRail popout={popout} /> : null}
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
      </div>
    </>
  );
}
