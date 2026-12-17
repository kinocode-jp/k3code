import {
  MessageId,
  NodeId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  extractNotificationContent,
  isThreadStillWorkingForNotification,
} from "./notificationContent.ts";

const NOW = DateTime.makeUnsafe("2026-12-11T12:00:00.000Z");

const baseProjection = (
  overrides: Partial<OrchestrationV2ThreadProjection> = {},
): OrchestrationV2ThreadProjection =>
  ({
    runs: [],
    messages: [],
    turnItems: [],
    ...overrides,
  }) as unknown as OrchestrationV2ThreadProjection;

describe("isThreadStillWorkingForNotification", () => {
  it("returns true while a queued/running run, streaming message, or non-PR monitor is active", () => {
    expect(
      isThreadStillWorkingForNotification(
        {
          pendingBackgroundTasks: [{ taskId: "m1", kind: "monitor" }],
          pendingRuntimeRequest: null,
        },
        baseProjection(),
      ),
    ).toBe(true);

    expect(
      isThreadStillWorkingForNotification(
        { pendingBackgroundTasks: [], pendingRuntimeRequest: null },
        baseProjection({
          runs: [{ id: RunId.make("run-2"), status: "queued" }] as never,
        }),
      ),
    ).toBe(true);

    expect(
      isThreadStillWorkingForNotification(
        { pendingBackgroundTasks: [], pendingRuntimeRequest: null },
        baseProjection({
          messages: [
            {
              id: MessageId.make("m-1"),
              threadId: ThreadId.make("t-1"),
              runId: null,
              nodeId: null,
              role: "assistant",
              text: "Working on it...",
              attachments: [],
              streaming: true,
              createdAt: NOW,
              updatedAt: NOW,
            },
          ] as never,
        }),
      ),
    ).toBe(true);
  });

  it("returns false once all runs, streams, and background tasks are done", () => {
    expect(
      isThreadStillWorkingForNotification(
        { pendingBackgroundTasks: [], pendingRuntimeRequest: null },
        baseProjection({
          runs: [{ id: RunId.make("run-1"), status: "completed" }] as never,
          messages: [
            {
              id: MessageId.make("m-1"),
              role: "assistant",
              text: "All done!",
              streaming: false,
            },
          ] as never,
        }),
      ),
    ).toBe(false);
  });
});

describe("extractNotificationContent", () => {
  it("秘密情報のカードと回答先不明の入力待ちに過去の質問を転用しない", () => {
    const id = RuntimeRequestId.make("secret-card");
    const projection = baseProjection({
      turnItems: [{ type: "user_input_request", requestId: id, questions: [] }] as never,
    });
    for (const pendingRuntimeRequest of [
      null,
      { id, kind: "user_input" as const, createdAt: NOW, userOnly: true },
    ]) {
      expect(
        extractNotificationContent(
          "input",
          { title: "ログイン", pendingRuntimeRequest },
          projection,
        ),
      ).toEqual({ title: "ログイン" });
    }
  });
  it("extracts thread title and markdown-stripped assistant summary on completion", () => {
    const content = extractNotificationContent(
      "completed",
      { title: "Fix mobile upload", pendingRuntimeRequest: null },
      baseProjection({
        messages: [
          {
            id: MessageId.make("m-1"),
            role: "assistant",
            text: "## Done\n\n- Fixed `attachmentUpload.ts` with **foreground** sessions.",
            streaming: false,
          },
        ] as never,
      }),
    );
    expect(content.title).toBe("Fix mobile upload");
    expect(content.text).toBe("Done Fixed attachmentUpload.ts with foreground sessions.");
  });

  it("extracts question text, options, requestId, and questionId when waiting for user input", () => {
    const reqId = RuntimeRequestId.make("req-42");
    const content = extractNotificationContent(
      "input",
      {
        title: "Deploy release",
        pendingRuntimeRequest: { id: reqId, kind: "user_input", createdAt: NOW },
      },
      baseProjection({
        turnItems: [
          {
            id: TurnItemId.make("item-1"),
            nodeId: NodeId.make("node-1"),
            type: "user_input_request",
            requestId: reqId,
            questions: [
              {
                id: "target_env",
                header: "Environment",
                question: "Deploy to staging or production?",
                options: [
                  { label: "Staging", description: "Staging env" },
                  { label: "Production", description: "Prod env" },
                ],
              },
            ],
          },
        ] as never,
      }),
    );
    expect(content).toEqual({
      title: "Deploy release",
      text: "[Environment] Deploy to staging or production? (Staging / Production)",
      requestId: reqId,
      questionId: "target_env",
    });
  });
});
