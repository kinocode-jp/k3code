import type { LegendListRef } from "@legendapp/list/react-native";
import { LIVE_ACTIVITY_ROW_ID } from "@t3tools/client-runtime/work-log/thread-feed";

export interface ThreadWorkGroupScrollPosition {
  readonly rowId: string;
  readonly offsetWithinRow: number;
  readonly scrollOffset: number;
}

export function resolveThreadWorkGroupInitialScroll(
  rows: ReadonlyArray<{ readonly id: string }>,
  position: ThreadWorkGroupScrollPosition | undefined,
) {
  const index = position ? rows.findIndex((row) => row.id === position.rowId) : -1;
  return index >= 0 && position ? { index, viewOffset: -position.offsetWithinRow } : undefined;
}

function isOwnMessage(row: { readonly message?: object }): boolean {
  const message = row.message;
  if (!message || !("role" in message) || message.role !== "user") return false;
  return (
    !("createdBy" in message) || message.createdBy === undefined || message.createdBy === "user"
  );
}

// A finished answer is news when it grew after the visit. A streaming one that was already there is
// being followed, so only its start counts and reopening does not pull back to its top.
function lastChangedAt(row: { readonly createdAt: string; readonly message?: object }): string {
  const message = row.message;
  return message &&
    "role" in message &&
    message.role === "assistant" &&
    "updatedAt" in message &&
    !("streaming" in message && message.streaming === true)
    ? String(message.updatedAt)
    : row.createdAt;
}

/**
 * The first row the user has not seen: created after the visit watermark the thread opened with.
 * An answer that kept growing after the visit counts too. The user's own messages and the live
 * thinking row are not news.
 */
export function resolveThreadFeedUnreadRowId(
  rows: ReadonlyArray<{
    readonly id: string;
    readonly type: string;
    readonly createdAt: string;
    readonly pendingMessage?: unknown;
    readonly message?: object;
  }>,
  lastVisitedAt: string | null | undefined,
): string | null {
  const visitedAtMs = lastVisitedAt ? Date.parse(lastVisitedAt) : NaN;
  if (Number.isNaN(visitedAtMs)) return null;
  const row = rows.find(
    (candidate) =>
      candidate.type !== "guest-pending" &&
      candidate.type !== "pending-fold" &&
      candidate.type !== "thinking" &&
      // One id for whatever is running now, so a divider on it would move to the next run.
      candidate.id !== LIVE_ACTIVITY_ROW_ID &&
      candidate.pendingMessage === undefined &&
      !isOwnMessage(candidate) &&
      Date.parse(lastChangedAt(candidate)) > visitedAtMs,
  );
  return row?.id ?? null;
}

export function resolveThreadFeedSubmissionAnchor<AnchorId>(input: {
  readonly currentAnchorMessageId: AnchorId | null;
  readonly submittedMessageId: AnchorId;
  readonly hasStartedTurn: boolean;
  readonly hasUserMessage: boolean;
  readonly queuedMessageCount: number;
  readonly deliveryDeferred: boolean;
}): AnchorId | null {
  // Keeping the first message's anchor holds a short thread in place; a follow-up never anchors.
  if (input.currentAnchorMessageId !== null) {
    return input.currentAnchorMessageId;
  }

  if (input.deliveryDeferred || input.hasStartedTurn || input.hasUserMessage) {
    return null;
  }

  return input.queuedMessageCount > 0 ? null : input.submittedMessageId;
}

export interface ThreadFeedReflowAnchor {
  readonly key: string;
  /** How far into the row the reading line falls, as a fraction of its height. */
  readonly ratio: number;
  readonly size: number;
}

/** The visible row under the reading line (in item positions) and the line's place in it. */
export function resolveThreadFeedReflowAnchor(
  rows: ReadonlyArray<{ readonly id: string }>,
  state: Pick<
    ReturnType<LegendListRef["getState"]>,
    "start" | "end" | "positionAtIndex" | "sizeAtIndex"
  >,
  readingLine: number,
): ThreadFeedReflowAnchor | undefined {
  for (let index = state.start; index <= state.end; index++) {
    const row = rows[index];
    const position = state.positionAtIndex(index);
    const size = state.sizeAtIndex(index);
    if (!row || position === undefined || !size) continue;
    if (readingLine >= position && readingLine < position + size) {
      return { key: row.id, ratio: (readingLine - position) / size, size };
    }
  }
  return undefined;
}
