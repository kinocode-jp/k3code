import { describe, expect, it } from "@effect/vitest";
import {
  DEFAULT_SKYDIVE_STATE,
  EnvironmentId,
  ProviderInstanceId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { McpSchema, McpServer } from "effect/ai";

import * as ComputerUseRequests from "../computerUse/ComputerUseRequests.ts";
import * as ComputerUseService from "../computerUse/ComputerUseService.ts";
import * as SkydiveService from "../computerUse/SkydiveService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as McpHttpServer from "./McpHttpServer.ts";
import * as McpInvocationContext from "./McpInvocationContext.ts";
import * as McpToolAccessTestkit from "./McpToolAccess.testkit.ts";

const ENVIRONMENT_ID = EnvironmentId.make("environment-cu-mcp-1");
const THREAD_ID = ThreadId.make("thread-cu-mcp-1");
const PROVIDER_ID = ProviderInstanceId.make("codex");

const SCOPE: McpInvocationContext.McpInvocationScope = {
  environmentId: ENVIRONMENT_ID,
  requestNamespace: "ns-cu-mcp-1",
  thread: {
    threadId: THREAD_ID,
    providerSessionId: "session-cu-mcp-1",
    providerInstanceId: PROVIDER_ID,
  },
  client: undefined,
  capabilities: new Set(),
  issuedAt: 1,
};

const CLIENT = McpSchema.McpServerClient.of({
  clientId: 1,
  clientCapabilities: {},
  clientInfo: { name: "mcp-test", version: "1.0.0" },
  protocolVersion: "2025-06-18",
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "mcp-test", version: "1.0.0" },
  },
  getClient: Effect.die("unused"),
});

const unexpected = () => Effect.die("Unexpected desktop automation call");
const computerLayer = (
  overrides: Pick<Partial<ComputerUseService.ComputerUseService["Service"]>, "callTool">,
) =>
  Layer.succeed(ComputerUseService.ComputerUseService, {
    getState: unexpected(),
    streamState: Stream.empty,
    setEnabled: unexpected,
    uninstall: unexpected,
    diagnose: unexpected,
    getMcpStatus: unexpected,
    callTool: unexpected,
    ...overrides,
  });
const requestsLayer = (
  overrides: Pick<Partial<ComputerUseRequests.ComputerUseRequests["Service"]>, "requestEnable">,
) =>
  Layer.succeed(ComputerUseRequests.ComputerUseRequests, {
    requestEnable: unexpected,
    answer: unexpected,
    ...overrides,
  });

const NOOP_SKYDIVE_LAYER = Layer.succeed(
  SkydiveService.SkydiveService,
  SkydiveService.SkydiveService.of({
    getState: Effect.succeed(DEFAULT_SKYDIVE_STATE),
    launch: () =>
      Effect.succeed({
        launched: true,
        promptCopied: false,
        shortcut: "Control+Space",
        message: "Opened OpenAI Skydive.",
      }),
  }),
);

describe("McpComputerUseToolkit", () => {
  it.effect("returns text and native MCP image blocks from computer_use_call", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const server = yield* McpServer.McpServer;
        const names = server.tools.map(({ tool }) => tool.name).toSorted();
        expect(names).toEqual([
          "computer_use_call",
          "computer_use_request_enable",
          "computer_use_status",
          "skydive_launch",
          "skydive_status",
        ]);

        const pngBase64 = Buffer.from("fake-png-bytes").toString("base64");
        const result = yield* server
          .callTool({
            name: "computer_use_call",
            arguments: { tool: "get_window_state", arguments: { pid: 123 } },
          })
          .pipe(
            Effect.provideService(McpInvocationContext.McpInvocationContext, SCOPE),
            Effect.provideService(McpSchema.McpServerClient, CLIENT),
          );
        expect(result.isError, JSON.stringify(result.content)).toBe(false);
        expect(result.content).toHaveLength(2);
        expect(result.content[0]).toEqual({ type: "text", text: "[1] Button Save" });
        expect(result.content[1]).toMatchObject({
          type: "image",
          mimeType: "image/png",
        });
        if (result.content[1]?.type === "image") {
          expect(Buffer.from(result.content[1].data).toString("base64")).toBe(pngBase64);
        }
      }).pipe(
        Effect.provide(
          McpHttpServer.layerComputerUseToolkit.pipe(
            Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
            Layer.provide(McpToolAccessTestkit.liveThreadsLayer),
            Layer.provide(
              computerLayer({
                callTool: () =>
                  Effect.succeed({
                    text: "[1] Button Save",
                    images: [
                      {
                        data: Buffer.from("fake-png-bytes").toString("base64"),
                        mimeType: "image/png",
                      },
                    ],
                    isError: false,
                  }),
              }),
            ),
            Layer.provide(requestsLayer({})),
            Layer.provide(NOOP_SKYDIVE_LAYER),
          ),
        ),
      ),
    ),
  );

  it.effect("exposes computer_use_request_enable for autonomous confirmation flow", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const server = yield* McpServer.McpServer;
        const result = yield* server
          .callTool({
            name: "computer_use_request_enable",
            arguments: { reason: "Click Save in Notepad" },
          })
          .pipe(
            Effect.provideService(McpInvocationContext.McpInvocationContext, SCOPE),
            Effect.provideService(McpSchema.McpServerClient, CLIENT),
          );
        expect(result.isError, JSON.stringify(result.content)).toBe(false);
        const first = result.content[0];
        expect(first?.type).toBe("text");
        if (first?.type === "text") {
          const parsed = JSON.parse(first.text) as { status: string; needsDownload: boolean };
          expect(parsed.status).toBe("pending");
          expect(parsed.needsDownload).toBe(true);
        }
      }).pipe(
        Effect.provide(
          McpHttpServer.layerComputerUseToolkit.pipe(
            Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
            Layer.provide(McpToolAccessTestkit.liveThreadsLayer),
            Layer.provide(computerLayer({})),
            Layer.provide(
              requestsLayer({
                requestEnable: () =>
                  Effect.succeed({
                    status: "pending" as const,
                    turnItemId: TurnItemId.make("turn-item:cu-1"),
                    needsDownload: true,
                    message: "Asked user",
                  }),
              }),
            ),
            Layer.provide(NOOP_SKYDIVE_LAYER),
          ),
        ),
      ),
    ),
  );

  it.effect("rejects computer_use_call in plan mode and restricted runtime modes", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const server = yield* McpServer.McpServer;
        const result = yield* server
          .callTool({
            name: "computer_use_call",
            arguments: { tool: "list_windows" },
          })
          .pipe(
            Effect.provideService(McpInvocationContext.McpInvocationContext, SCOPE),
            Effect.provideService(McpSchema.McpServerClient, CLIENT),
          );
        expect(result.isError).toBe(true);
      }).pipe(
        Effect.provide(
          McpHttpServer.layerComputerUseToolkit.pipe(
            Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
            Layer.updateService(ThreadManagement.ThreadManagementService, (service) => ({
              ...service,
              getThreadShell: (id) =>
                Effect.succeed(
                  McpToolAccessTestkit.liveThreadShell(id, {
                    runtimeMode: "approval-required",
                    interactionMode: "plan",
                  }),
                ),
            })),
            Layer.provide(McpToolAccessTestkit.liveThreadsLayer),
            Layer.provide(computerLayer({})),
            Layer.provide(requestsLayer({})),
            Layer.provide(NOOP_SKYDIVE_LAYER),
          ),
        ),
      ),
    ),
  );

  it.effect("truncates oversized text and caps image count from computer_use_call", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const server = yield* McpServer.McpServer;
        const result = yield* server
          .callTool({
            name: "computer_use_call",
            arguments: { tool: "get_desktop_state" },
          })
          .pipe(
            Effect.provideService(McpInvocationContext.McpInvocationContext, SCOPE),
            Effect.provideService(McpSchema.McpServerClient, CLIENT),
          );
        expect(result.isError, JSON.stringify(result.content)).toBe(false);
        expect(result.content).toHaveLength(3);
        expect(result.content[0]?.type).toBe("text");
        if (result.content[0]?.type === "text") {
          expect(result.content[0].text).toContain("[truncated to 20000 bytes]");
        }
        expect(result.content[1]?.type).toBe("image");
        expect(result.content[2]?.type).toBe("image");
      }).pipe(
        Effect.provide(
          McpHttpServer.layerComputerUseToolkit.pipe(
            Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
            Layer.provide(McpToolAccessTestkit.liveThreadsLayer),
            Layer.provide(
              computerLayer({
                callTool: () =>
                  Effect.succeed({
                    text: "x".repeat(30_000),
                    images: [
                      {
                        data: `data:image/png;base64,${Buffer.from("png1").toString("base64")}`,
                        mimeType: "image/png",
                      },
                      {
                        data: Buffer.from("png2").toString("base64"),
                        mimeType: "image/png",
                      },
                      {
                        data: Buffer.from("png3").toString("base64"),
                        mimeType: "image/png",
                      },
                    ],
                    isError: false,
                  }),
              }),
            ),
            Layer.provide(requestsLayer({})),
            Layer.provide(NOOP_SKYDIVE_LAYER),
          ),
        ),
      ),
    ),
  );

  it.effect("exposes skydive_status and skydive_launch through the computer-use toolkit", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const server = yield* McpServer.McpServer;
        const result = yield* server
          .callTool({
            name: "skydive_launch",
            arguments: { prompt: "Summarize the open chart" },
          })
          .pipe(
            Effect.provideService(McpInvocationContext.McpInvocationContext, SCOPE),
            Effect.provideService(McpSchema.McpServerClient, CLIENT),
          );
        expect(result.isError, JSON.stringify(result.content)).toBe(false);
        const first = result.content[0];
        expect(first?.type).toBe("text");
        if (first?.type === "text") {
          const parsed = JSON.parse(first.text) as { launched: boolean; promptCopied: boolean };
          expect(parsed.launched).toBe(true);
          expect(parsed.promptCopied).toBe(true);
        }
      }).pipe(
        Effect.provide(
          McpHttpServer.layerComputerUseToolkit.pipe(
            Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
            Layer.provide(McpToolAccessTestkit.liveThreadsLayer),
            Layer.provide(computerLayer({})),
            Layer.provide(requestsLayer({})),
            Layer.provide(
              Layer.succeed(
                SkydiveService.SkydiveService,
                SkydiveService.SkydiveService.of({
                  getState: Effect.succeed(DEFAULT_SKYDIVE_STATE),
                  launch: (input) =>
                    Effect.succeed({
                      launched: true,
                      promptCopied: Boolean(input.prompt?.trim()),
                      shortcut: "Control+Space",
                      message: "Opened OpenAI Skydive.",
                    }),
                }),
              ),
            ),
          ),
        ),
      ),
    ),
  );
});
