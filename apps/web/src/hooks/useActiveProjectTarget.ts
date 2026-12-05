import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";

import { useProjects } from "~/state/entities";

import { selectActivePaneLeaf, usePaneStore } from "../panes/paneStore";
import { useHandleNewThread } from "./useHandleNewThread";
import { useMediaQuery } from "./useMediaQuery";

export interface ActiveProjectTarget {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly projectName: string;
  readonly threadRef: ScopedThreadRef;
}

export function useActiveProjectTarget(): ActiveProjectTarget | null {
  const isNarrowViewport = useMediaQuery("max-md");
  const isActivePaneEmptyInStore = usePaneStore(
    (state) => state.root.kind === "split" && selectActivePaneLeaf(state)?.target === null,
  );
  const { activeDraftThread, activeThread } = useHandleNewThread();
  const projects = useProjects();
  if (!isNarrowViewport && isActivePaneEmptyInStore) return null;
  const thread = activeThread ?? activeDraftThread;
  const threadId = activeThread?.id ?? activeDraftThread?.threadId;
  const project = thread
    ? projects.find(
        (candidate) =>
          candidate.environmentId === thread.environmentId && candidate.id === thread.projectId,
      )
    : null;
  const cwd = thread?.worktreePath ?? project?.workspaceRoot;

  if (!thread || !threadId || !project || !cwd) return null;

  return {
    environmentId: project.environmentId,
    cwd,
    projectName: project.title,
    threadRef: scopeThreadRef(thread.environmentId, threadId),
  };
}
