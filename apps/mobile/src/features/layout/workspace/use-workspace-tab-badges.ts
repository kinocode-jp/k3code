import { useMemo } from "react";

import { useVisibleThreadShells } from "../../../state/entities";
import { useThreadListNow } from "../../threads/use-thread-list-now";
import { resolveWorkspaceTabBadges, type WorkspaceTabBadges } from "./tab-badges";

/** What the Chat and Bot tabs announce: threads waiting on the user, and runs finished unseen. */
export function useWorkspaceTabBadges(): WorkspaceTabBadges {
  const threads = useVisibleThreadShells();
  const now = useThreadListNow(threads);
  return useMemo(() => resolveWorkspaceTabBadges(threads, now), [threads, now]);
}
