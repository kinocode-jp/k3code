import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { Columns2Icon, MessageSquareIcon, PlusIcon, SearchIcon } from "lucide-react";
import { useState } from "react";

import { isElectron } from "../env";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { cn } from "../lib/utils";
import { requestWorkspaceContentFocus, workspaceAreaProps } from "../lib/workspaceFocus";
import { useProjects, useQuietThreadShells } from "../state/entities";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "../workspaceTitlebar";
import { ProjectFavicon } from "../components/ProjectFavicon";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { usePaneViewContext } from "./paneContext";
import { PaneSplitControls } from "./PaneSplitControls";
import { selectOpenPaneThreadKeys, usePaneStore } from "./paneStore";
import type { PaneId } from "./paneTree.logic";

const MAX_RECENT_THREADS = 12;

export function EmptyPaneView({ paneId }: { readonly paneId: PaneId }) {
  const gt = useGT();
  const pane = usePaneViewContext();
  const threads = useQuietThreadShells();
  const projects = useProjects();
  const { defaultProjectRef, handleNewThread } = useHandleNewThread();
  const [query, setQuery] = useState("");
  const openKeys = usePaneStore(selectOpenPaneThreadKeys);

  const projectByKey = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project]),
  );

  const normalizedQuery = query.trim().toLowerCase();
  const recentThreads = threads
    .filter((thread) => thread.archivedAt === null && thread.deletedAt === null)
    .filter((thread) => {
      if (normalizedQuery.length === 0) return true;
      const project = projectByKey.get(`${thread.environmentId}:${thread.projectId}`);
      return (
        thread.title.toLowerCase().includes(normalizedQuery) ||
        (project?.title.toLowerCase().includes(normalizedQuery) ?? false)
      );
    })
    .toSorted((left, right) => {
      const leftTs = Date.parse(left.updatedAt || left.createdAt) || 0;
      const rightTs = Date.parse(right.updatedAt || right.createdAt) || 0;
      return rightTs - leftTs;
    })
    .slice(0, MAX_RECENT_THREADS);

  const isTop = !pane || pane.edges.atTop;
  const isTopLeft = !pane || (pane.edges.atTop && pane.edges.atLeft);
  const isTopRight = !pane || (pane.edges.atTop && pane.edges.atRight);

  const openThreadHere = (threadRef: ScopedThreadRef) => {
    usePaneStore
      .getState()
      .setPaneTarget(paneId, { kind: "server", threadRef }, { activate: true });
    requestWorkspaceContentFocus();
  };

  const createNewThreadHere = () => {
    usePaneStore.getState().setActivePane(paneId);
    if (defaultProjectRef) {
      void handleNewThread(defaultProjectRef, {
        forceNew: true,
      });
    }
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <header
        data-pane-empty-header
        onPointerDown={pane?.onHeaderPointerDown}
        className={cn(
          "relative flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] shrink-0 items-center justify-between gap-2 border-b border-border/50 bg-background px-3",
          isElectron && isTop && "drag-region",
          isTopLeft && COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
          isElectron && isTopRight && "wco:pr-(--workspace-native-controls-inset)",
        )}
      >
        <div className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
          <Columns2Icon className="size-3.5 shrink-0" />
          <span className="truncate font-medium">{gt("Open thread in pane")}</span>
        </div>
        <PaneSplitControls />
      </header>

      <main
        {...workspaceAreaProps("empty-pane", 1, gt("Open thread in pane"))}
        className="scrollbar-gutter-both flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto p-6 outline-hidden"
      >
        <div className="flex w-full max-w-md flex-col gap-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-medium text-foreground">
                {gt("Choose a thread for this pane")}
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {gt("Select a thread from the sidebar, drop one here, or pick below.")}
              </p>
            </div>
            {defaultProjectRef ? (
              <Button size="sm" variant="outline" onClick={createNewThreadHere}>
                <PlusIcon className="size-3.5" />
                <span>{gt("New thread")}</span>
              </Button>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <Input
              type="search"
              size="compact"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={gt("Filter threads…")}
              aria-label={gt("Filter threads")}
              data-workspace-focus-default=""
            />
          </div>

          <div className="flex max-h-80 flex-col gap-0.5 overflow-y-auto rounded-lg border border-border/60 bg-card/40 p-1">
            {recentThreads.length === 0 ? (
              <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                {gt("No matching threads.")}
              </p>
            ) : (
              recentThreads.map((thread) => {
                const threadRef = scopeThreadRef(thread.environmentId, thread.id);
                const key = scopedThreadKey(threadRef);
                const project = projectByKey.get(`${thread.environmentId}:${thread.projectId}`);
                const alreadyOpen = openKeys.has(key);
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => openThreadHere(threadRef)}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm transition-colors hover:bg-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    {project ? (
                      <ProjectFavicon project={project} className="size-3.5 shrink-0" />
                    ) : (
                      <MessageSquareIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    )}
                    <span className="min-w-0 flex-1 truncate text-foreground">
                      {thread.title.trim() || gt("Untitled thread")}
                    </span>
                    {project && !project.isScratch ? (
                      <span className="max-w-28 shrink-0 truncate text-xs text-muted-foreground">
                        {project.title}
                      </span>
                    ) : null}
                    {alreadyOpen ? (
                      <Badge variant="outline" size="sm">
                        {gt("Open")}
                      </Badge>
                    ) : null}
                  </button>
                );
              })
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
