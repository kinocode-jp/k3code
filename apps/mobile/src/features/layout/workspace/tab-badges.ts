import { isBotThread } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { threadAttention } from "@t3tools/client-runtime/state/thread-list";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
} from "@t3tools/client-runtime/state/thread-status";

/** What a tab shows for the threads behind it. A count of 0 draws nothing. */
export interface WorkspaceTabBadge {
  readonly count: number;
  /** A thread waits on the user: an approval, a question, or a failure they have not opened. */
  readonly attention: boolean;
}

export interface WorkspaceTabBadges {
  readonly threads: WorkspaceTabBadge;
  readonly bots: WorkspaceTabBadge;
}

const NO_BADGE: WorkspaceTabBadge = { count: 0, attention: false };
export const NO_WORKSPACE_TAB_BADGES: WorkspaceTabBadges = { threads: NO_BADGE, bots: NO_BADGE };

/**
 * Notifications per tab: threads that wait on the user or finished unseen. A running thread is
 * not a notification, and a snoozed or archived one stays quiet until it comes back.
 */
export function resolveWorkspaceTabBadges(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  now: string,
): WorkspaceTabBadges {
  let threadCount = 0;
  let threadWaits = false;
  let botCount = 0;
  let botWaits = false;
  for (const thread of threads) {
    if (thread.archivedAt !== null) continue;
    const waits = threadAttention(thread, now) !== null;
    const unread =
      !waits &&
      !effectiveSnoozed(thread, { now }) &&
      resolveThreadListRowStatus(thread) === "ready" &&
      hasUnseenCompletion(thread);
    if (!waits && !unread) continue;
    if (isBotThread(thread)) {
      botCount += 1;
      botWaits ||= waits;
    } else {
      threadCount += 1;
      threadWaits ||= waits;
    }
  }
  if (threadCount === 0 && botCount === 0) return NO_WORKSPACE_TAB_BADGES;
  return {
    threads: { count: threadCount, attention: threadWaits },
    bots: { count: botCount, attention: botWaits },
  };
}

/** The text a tab bar draws: a bar has room for two digits, so a longer count is capped. */
export function tabBadgeLabel(badge: WorkspaceTabBadge): string | null {
  if (badge.count <= 0) return null;
  return badge.count > 99 ? "99+" : String(badge.count);
}

/** The notification a navigation tab shows, if its section keeps threads. */
export function workspaceTabBadge(
  badges: WorkspaceTabBadges,
  tab: string,
): WorkspaceTabBadge | null {
  if (tab === "threads") return badges.threads;
  return tab === "bots" ? badges.bots : null;
}
