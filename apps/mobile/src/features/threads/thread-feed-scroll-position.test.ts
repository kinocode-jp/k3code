import { describe, expect, it } from "vite-plus/test";
import {
  resolveThreadFeedReflowAnchor,
  resolveThreadFeedSubmissionAnchor,
  resolveThreadFeedUnreadRowId,
} from "./thread-feed-scroll-position";

describe("resolveThreadFeedUnreadRowId", () => {
  const rows = [
    { id: "old", type: "message", createdAt: "2026-12-11T01:00:00.000Z" },
    { id: "fold", type: "run-fold", createdAt: "2026-12-11T01:30:00.000Z" },
    { id: "reply", type: "message", createdAt: "2026-12-11T02:30:00.000Z" },
    { id: "thinking", type: "thinking", createdAt: "2026-12-11T02:40:00.000Z" },
  ];

  it("finds the first row created after the last visit", () => {
    expect(resolveThreadFeedUnreadRowId(rows, "2026-12-11T02:00:00.000Z")).toBe("reply");
  });

  it("counts an answer that kept growing after the last visit", () => {
    const growing = [
      {
        id: "answer",
        type: "message",
        createdAt: "2026-12-11T01:00:00.000Z",
        message: { role: "assistant", updatedAt: "2026-12-11T02:30:00.000Z" },
      },
    ];
    expect(resolveThreadFeedUnreadRowId(growing, "2026-12-11T02:00:00.000Z")).toBe("answer");
  });

  it("does not pull back to a streaming answer that was already there", () => {
    const streaming = [
      {
        id: "answer",
        type: "message",
        createdAt: "2026-12-11T01:00:00.000Z",
        message: { role: "assistant", streaming: true, updatedAt: "2026-12-11T02:30:00.000Z" },
      },
    ];
    expect(resolveThreadFeedUnreadRowId(streaming, "2026-12-11T02:00:00.000Z")).toBeNull();
  });

  it("does not count the user's own sent message", () => {
    const sent = [
      {
        id: "mine",
        type: "message",
        createdAt: "2026-12-11T02:10:00.000Z",
        message: { role: "user", createdBy: "user" },
      },
      rows[2]!,
    ];
    expect(resolveThreadFeedUnreadRowId(sent, "2026-12-11T02:00:00.000Z")).toBe("reply");
  });

  it("marks nothing for a thread never visited or already read", () => {
    expect(resolveThreadFeedUnreadRowId(rows, null)).toBeNull();
    expect(resolveThreadFeedUnreadRowId(rows, "2026-12-11T03:00:00.000Z")).toBeNull();
  });

  it("does not count this device's unsent message or the live thinking row", () => {
    const pending = [
      rows[0]!,
      { ...rows[2]!, pendingMessage: {} },
      { id: "guest", type: "guest-pending", createdAt: "2026-12-11T02:35:00.000Z" },
      rows[3]!,
    ];
    expect(resolveThreadFeedUnreadRowId(pending, "2026-12-11T02:00:00.000Z")).toBeNull();
  });
});

describe("resolveThreadFeedSubmissionAnchor", () => {
  it("anchors the first user message in a thread", () => {
    expect(
      resolveThreadFeedSubmissionAnchor({
        currentAnchorMessageId: null,
        submittedMessageId: "first-message",
        hasStartedTurn: false,
        hasUserMessage: false,
        deliveryDeferred: false,
        queuedMessageCount: 0,
      }),
    ).toBe("first-message");
  });

  // regression: #7897 stop pushing follow-up messages to the top
  it("does not anchor a thread that has already started a turn", () => {
    expect(
      resolveThreadFeedSubmissionAnchor({
        currentAnchorMessageId: null,
        submittedMessageId: "second-message",
        hasStartedTurn: true,
        hasUserMessage: false,
        deliveryDeferred: false,
        queuedMessageCount: 0,
      }),
    ).toBeNull();
  });
});

describe("resolveThreadFeedReflowAnchor", () => {
  const rows = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const positions = [0, 100, 2100];
  const sizes = [100, 2000, 50];
  const state = {
    start: 0,
    end: 2,
    positionAtIndex: (index: number) => positions[index]!,
    sizeAtIndex: (index: number) => sizes[index]!,
  };

  // regression: #45206 width changes anchor the passage under the reading line, not a row's top
  it("anchors the reading line's place inside a long row whose top is off screen", () => {
    expect(resolveThreadFeedReflowAnchor(rows, state, 1600)).toEqual({
      key: "b",
      ratio: 0.75,
      size: 2000,
    });
  });

  it("finds no anchor when the reading line is past the visible rows", () => {
    expect(resolveThreadFeedReflowAnchor(rows, state, 2150)).toBeUndefined();
  });
});
