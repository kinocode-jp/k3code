import { useAtomValue } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/reactivity";
import { connectedEnvironmentIdsAtom } from "../../../state/presentation";
import { serverEnvironment } from "../../../state/server";
import { useMemo } from "react";

import { environmentThreadShells } from "../../../state/threads";
import * as DateTime from "effect/DateTime";

import { useThreadListNow } from "../../threads/use-thread-list-now";
import { resolveWorkspaceTabBadges, type WorkspaceTabBadges } from "./tab-badges";

const notificationThreadsAtom = Atom.make((get) => {
  const threads = get(environmentThreadShells.visibleThreadShellsAtom);
  return threads.map((thread) => {
    if (!thread.pendingSubagentRequest) return thread;
    const children = get(
      environmentThreadShells.childThreadInputsAtom({
        environmentId: thread.environmentId,
        threadId: thread.id,
      }),
    );
    let childRequestAt = 0;
    for (const child of children) {
      const request = child.source.pendingRuntimeRequest;
      childRequestAt = Math.max(
        childRequestAt,
        request ? DateTime.toEpochMillis(request.createdAt) : 0,
        child.pendingUserInputAt ? Date.parse(child.pendingUserInputAt) : 0,
      );
    }
    return { ...thread, childRequestAt };
  });
});

export function useNotificationThreads() {
  return useAtomValue(notificationThreadsAtom);
}
const botProjectsAtom = Atom.make((get) => {
  const keys = new Set<string>();
  for (const environmentId of get(connectedEnvironmentIdsAtom)) {
    const result = get(serverEnvironment.botsLive({ environmentId, input: {} }));
    const bots = AsyncResult.getOrElse(result, () => null)?.bots;
    for (const bot of bots ?? []) keys.add(environmentId + ":" + bot.projectId);
  }
  return keys;
});

export function useNotificationBotProjects() {
  return useAtomValue(botProjectsAtom);
}

export function useWorkspaceTabBadges(): WorkspaceTabBadges {
  const threads = useNotificationThreads();
  const now = useThreadListNow(threads);
  const projects = useNotificationBotProjects();
  return useMemo(() => resolveWorkspaceTabBadges(threads, now, projects), [threads, now, projects]);
}
