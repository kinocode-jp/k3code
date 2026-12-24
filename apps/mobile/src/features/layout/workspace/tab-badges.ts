import * as DateTime from "effect/DateTime";
import { isBotThread, isListedThreadLineage } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { effectiveSnoozed, threadWokeAt } from "@t3tools/client-runtime/state/thread-settled";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
} from "@t3tools/client-runtime/state/thread-status";

import { resolveThreadListWokeAt } from "../../threads/threadList";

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

/** The notice the Settings tab carries while a newer K3 Code release is out. */
export const APP_UPDATE_TAB_BADGE: WorkspaceTabBadge = { count: 1, attention: true };

export function notificationTab(
  thread: EnvironmentThreadShell,
  projects?: ReadonlySet<string>,
): keyof WorkspaceTabBadges {
  return isBotThread(thread, projects) ? "bots" : "threads";
}

type NotificationThread = EnvironmentThreadShell & { readonly childRequestAt?: number };

export function pendingThreadReason(thread: NotificationThread, now: string) {
  if (
    thread.archivedAt !== null ||
    thread.settledOverride === "settled" ||
    !isListedThreadLineage(thread.lineage) ||
    effectiveSnoozed(thread, { now }) ||
    isThreadWorking(thread)
  )
    return null;
  const status = resolveThreadListRowStatus(thread);
  // 待っている用件がない会話は、一覧の行と同じ基準で数える。中断や知らせのない定期実行は未読にしない。
  if (
    (status === "ready" ||
      status === "connecting" ||
      status === "reconnecting" ||
      status === "offline") &&
    !hasUnseenCompletion(thread) &&
    resolveThreadListWokeAt(thread, { now }) === null
  )
    return null;
  if (thread.lastVisitedAt) {
    const visited = Date.parse(thread.lastVisitedAt);
    const request = thread.source.pendingRuntimeRequest;
    const message = thread.source.latestVisibleMessage;
    const woke = threadWokeAt(thread, { now });
    const activity = Math.max(
      thread.childRequestAt ?? 0,
      Date.parse(thread.createdAt),
      thread.latestRun?.completedAt ? Date.parse(thread.latestRun.completedAt) : 0,
      message ? DateTime.toEpochMillis(message.updatedAt) : 0,
      request ? DateTime.toEpochMillis(request.createdAt) : 0,
      thread.pendingUserInputAt ? Date.parse(thread.pendingUserInputAt) : 0,
      woke ? Date.parse(woke) : 0,
    );
    if (visited >= activity) return null;
  }
  return status;
}

export function resolveWorkspaceTabBadges(
  threads: ReadonlyArray<NotificationThread>,
  now: string,
  projects?: ReadonlySet<string>,
): WorkspaceTabBadges {
  const counts = { threads: 0, bots: 0 };
  for (const thread of threads) {
    if (pendingThreadReason(thread, now)) counts[notificationTab(thread, projects)] += 1;
  }
  if (counts.threads === 0 && counts.bots === 0) return NO_WORKSPACE_TAB_BADGES;
  return {
    threads: { count: counts.threads, attention: counts.threads > 0 },
    bots: { count: counts.bots, attention: counts.bots > 0 },
  };
}

/** The text a tab bar draws: a bar has room for two digits, so a longer count is capped. */
export function tabBadgeLabel(badge: WorkspaceTabBadge): string | null {
  if (badge.count <= 0) return null;
  return badge.count > 99 ? "99+" : String(badge.count);
}

/** The notification a navigation tab shows: its pending threads, or the update notice on Settings. */
export function workspaceTabBadge(
  badges: WorkspaceTabBadges,
  tab: string,
  appUpdateAvailable = false,
): WorkspaceTabBadge | null {
  if (tab === "threads") return badges.threads;
  if (tab === "bots") return badges.bots;
  return tab === "settings" && appUpdateAvailable ? APP_UPDATE_TAB_BADGE : null;
}
