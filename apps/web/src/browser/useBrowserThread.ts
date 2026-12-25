import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";

import { useComposerDraftStore } from "~/composerDraftStore";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useScratchProject } from "~/hooks/useScratchProject";
import { resolveThreadRouteTarget } from "~/threadRoutes";

export function routeThreadRef(
  routeParams: Record<string, string | undefined>,
): ScopedThreadRef | null {
  const target = resolveThreadRouteTarget(routeParams);
  if (target === null) return null;
  if (target.kind === "server") return target.threadRef;
  const session = useComposerDraftStore.getState().getDraftSession(target.draftId);
  if (!session || session.promotedTo) return null;
  return scopeThreadRef(session.environmentId, session.threadId);
}

/** スレッドに属さないページのために、scratch プロジェクトの下書きを開く。 */
export function useBrowserThread() {
  const { scratchEnvironmentId, scratchWorkspaceRootFor, openScratchProject } = useScratchProject();
  const openThread = useNewThreadHandler();

  const hasBrowserThread = (environmentId: EnvironmentId) =>
    scratchWorkspaceRootFor(environmentId) !== null;

  const browserEnvironmentId = (
    preferred: EnvironmentId | null,
    fallback: EnvironmentId | null,
  ): EnvironmentId | null =>
    preferred !== null && hasBrowserThread(preferred) ? preferred : scratchEnvironmentId(fallback);

  /** scratch プロジェクトの失敗を通知済みなら null。下書きを開けないときは reject する。 */
  const openBrowserThread = async (
    environmentId: EnvironmentId,
    failureTitle: string,
    /** 下書きを開く直前に呼ぶ。開き先のペインの用意に使う。 */
    beforeOpen?: () => void,
  ): Promise<ScopedThreadRef | null> => {
    const project = await openScratchProject(environmentId, failureTitle);
    if (!project) return null;
    beforeOpen?.();
    const opened = await openThread(scopeProjectRef(project.environmentId, project.id));
    if (!opened) throw new Error("The scratch draft did not open.");
    return scopeThreadRef(project.environmentId, opened.threadId);
  };

  return { hasBrowserThread, browserEnvironmentId, openBrowserThread };
}
