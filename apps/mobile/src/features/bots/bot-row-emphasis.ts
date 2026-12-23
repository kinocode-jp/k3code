import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
  shouldRecedeThreadListRow,
} from "@t3tools/client-runtime/state/thread-status";

import { cn } from "../../lib/cn";
import { shouldFadeThreadRow } from "../threads/thread-row-emphasis";
import { resolveThreadListWokeAt } from "../threads/threadList";

export function botRowEmphasis(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  options: { readonly now: string; readonly selected: boolean; readonly syncing: boolean },
) {
  const { now, selected, syncing } = options;
  let unread = false;
  let strong = selected;
  let muted = !selected && !syncing;
  let faded = threads.length > 0;
  for (const thread of threads) {
    const status = resolveThreadListRowStatus(thread);
    const isUnread =
      thread.settledOverride !== "settled" && status === "ready" && hasUnseenCompletion(thread);
    const recede = shouldRecedeThreadListRow({
      status,
      isUnread,
      isWoke: status === "ready" && resolveThreadListWokeAt(thread, { now }) !== null,
      isActive: false,
      isSelected: selected,
    });
    if (isUnread && !syncing) unread = true;
    if (!recede) strong = true;
    if (!recede || status !== "ready" || thread.titleRegeneration != null) muted = false;
    if (!shouldFadeThreadRow({ status, selected })) faded = false;
  }
  return {
    unread,
    faded,
    titleClassName: cn(
      strong && "font-t3-medium",
      muted ? "text-foreground-muted" : "text-foreground",
    ),
  };
}
