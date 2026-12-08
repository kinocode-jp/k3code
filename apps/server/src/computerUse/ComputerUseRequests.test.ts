import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { describe, expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  NodeId,
  type OrchestrationV2InternalCommand,
  type OrchestrationV2TurnItem,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

import type { McpInvocationScope } from "../mcp/McpInvocationContext.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ComputerUseRequests from "./ComputerUseRequests.ts";
import * as ComputerUseService from "./ComputerUseService.ts";

const THREAD_ID = ThreadId.make("thread-cu-1");
const RUN_ID = RunId.make("run-cu-1");
const NODE_ID = NodeId.make("node-cu-1");
const PROVIDER_ID = ProviderInstanceId.make("provider-cu-1");

const THREAD_SCOPE: McpInvocationScope = {
  environmentId: EnvironmentId.make("env-cu-1"),
  thread: {
    threadId: THREAD_ID,
    providerSessionId: "session-cu-1",
    providerInstanceId: PROVIDER_ID,
  },
  client: undefined,
  requestNamespace: "ns-cu-1",
  capabilities: new Set(),
  issuedAt: 1,
};

function makeHarness(options?: { readonly initiallyEnabled?: boolean }) {
  return Effect.gen(function* () {
    const enabledRef = yield* Ref.make(options?.initiallyEnabled ?? false);
    const installedRef = yield* Ref.make(options?.initiallyEnabled ?? false);
    const dispatchesRef = yield* Ref.make<Array<OrchestrationV2InternalCommand>>([]);
    const cardsRef = yield* Ref.make<Array<OrchestrationV2TurnItem>>([]);
    const now = yield* DateTime.now;

    const computerUseLayer = Layer.succeed(
      ComputerUseService.ComputerUseService,
      ComputerUseService.ComputerUseService.of({
        getState: Effect.gen(function* () {
          const enabled = yield* Ref.get(enabledRef);
          const installed = yield* Ref.get(installedRef);
          return {
            enabled,
            installState: installed ? "installed" : "not_installed",
            installedVersion: installed ? "0.73.1" : null,
            targetVersion: "0.73.1",
            driverRunning: false,
            platform: "win32",
            arch: "x64",
            supported: true,
            lastError: null,
            permissions: null,
          };
        }),
        streamState: undefined as never,
        setEnabled: (enabled) =>
          Effect.gen(function* () {
            yield* Ref.set(enabledRef, enabled);
            if (enabled) yield* Ref.set(installedRef, true);
            return {
              enabled,
              installState: "installed" as const,
              installedVersion: "0.73.1",
              targetVersion: "0.73.1",
              driverRunning: false,
              platform: "win32",
              arch: "x64",
              supported: true,
              lastError: null,
              permissions: null,
            };
          }),
        uninstall: () => Effect.die("unused"),
        diagnose: () => Effect.die("unused"),
        getMcpStatus: () => Effect.die("unused"),
        callTool: () => Effect.die("unused"),
      }),
    );

    const threadManagementLayer = Layer.mock(ThreadManagementService.ThreadManagementService)({
      getThreadRecords: (_threadId, _tables) =>
        Effect.gen(function* () {
          const turnItems = yield* Ref.get(cardsRef);
          return {
            thread: { id: THREAD_ID, deletedAt: null },
            runs: [
              {
                id: RUN_ID,
                rootNodeId: NODE_ID,
                providerInstanceId: PROVIDER_ID,
                status: "running",
                createdAt: now,
              },
            ],
            turnItems,
          } as never;
        }),
      dispatch: (command) =>
        Effect.gen(function* () {
          const cmd = command as OrchestrationV2InternalCommand;
          yield* Ref.update(dispatchesRef, (list) => [...list, cmd]);
          if (cmd.type === "computer_use_request.record") {
            const card: OrchestrationV2TurnItem = {
              id: cmd.turnItemId,
              threadId: cmd.threadId,
              runId: cmd.runId,
              nodeId: cmd.nodeId,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 1,
              status: cmd.computerUseStatus === "pending" ? "waiting" : "completed",
              title: "Enable Desktop Automation",
              startedAt: now,
              completedAt: cmd.computerUseStatus === "pending" ? null : now,
              updatedAt: now,
              type: "computer_use_request",
              reason: cmd.reason,
              needsDownload: cmd.needsDownload,
              computerUseStatus: cmd.computerUseStatus,
              ...(cmd.failure === undefined ? {} : { failure: cmd.failure }),
            };
            yield* Ref.update(cardsRef, (items) => [
              ...items.filter((item) => item.id !== card.id),
              card,
            ]);
          }
          return undefined as never;
        }),
    });

    const layer = ComputerUseRequests.layer.pipe(
      Layer.provide(computerUseLayer),
      Layer.provide(threadManagementLayer),
      Layer.provide(NodeCrypto.layer),
    );

    return { layer, dispatchesRef, enabledRef };
  });
}

describe("ComputerUseRequests", () => {
  it.effect("returns already_enabled when desktop automation is already on and installed", () =>
    Effect.gen(function* () {
      const { layer, dispatchesRef } = yield* makeHarness({ initiallyEnabled: true });
      const result = yield* Effect.gen(function* () {
        const requests = yield* ComputerUseRequests.ComputerUseRequests;
        return yield* requests.requestEnable(THREAD_SCOPE, { reason: "Open Notepad" });
      }).pipe(Effect.provide(layer));

      expect(result.status).toBe("already_enabled");
      expect((yield* Ref.get(dispatchesRef)).length).toBe(0);
    }),
  );

  it.effect("records confirmation card, enables driver on approval, and wakes the thread", () =>
    Effect.gen(function* () {
      const { layer, dispatchesRef, enabledRef } = yield* makeHarness({ initiallyEnabled: false });
      yield* Effect.gen(function* () {
        const requests = yield* ComputerUseRequests.ComputerUseRequests;
        const ask = yield* requests.requestEnable(THREAD_SCOPE, {
          reason: "Inspect and click the Save button in Notepad",
          clientRequestId: "req-1",
        });
        expect(ask.status).toBe("pending");
        if (ask.status !== "pending") return;
        expect(ask.needsDownload).toBe(true);

        yield* requests.answer({
          threadId: THREAD_ID,
          turnItemId: ask.turnItemId,
          answer: "enable",
        });
      }).pipe(Effect.provide(layer));

      expect(yield* Ref.get(enabledRef)).toBe(true);
      const dispatches = yield* Ref.get(dispatchesRef);
      expect(dispatches.length).toBe(2);
      const answered = dispatches[1];
      expect(answered?.type).toBe("computer_use_request.record");
      if (answered?.type === "computer_use_request.record") {
        expect(answered.computerUseStatus).toBe("enabled");
        expect(answered.wake?.text).toContain("approved and enabled Desktop Automation");
        expect(answered.wake?.notification.outcome).toBe("completed");
      }
    }),
  );

  it.effect("declines card without enabling driver and notifies the agent", () =>
    Effect.gen(function* () {
      const { layer, dispatchesRef, enabledRef } = yield* makeHarness({ initiallyEnabled: false });
      yield* Effect.gen(function* () {
        const requests = yield* ComputerUseRequests.ComputerUseRequests;
        const ask = yield* requests.requestEnable(THREAD_SCOPE, {
          reason: "Automate Excel",
          clientRequestId: "req-decline",
        });
        expect(ask.status).toBe("pending");
        if (ask.status !== "pending") return;

        yield* requests.answer({
          threadId: THREAD_ID,
          turnItemId: ask.turnItemId,
          answer: "decline",
        });
      }).pipe(Effect.provide(layer));

      expect(yield* Ref.get(enabledRef)).toBe(false);
      const dispatches = yield* Ref.get(dispatchesRef);
      const answered = dispatches[1];
      expect(answered?.type).toBe("computer_use_request.record");
      if (answered?.type === "computer_use_request.record") {
        expect(answered.computerUseStatus).toBe("declined");
        expect(answered.wake?.text).toContain("declined");
        expect(answered.wake?.notification.outcome).toBe("cancelled");
      }
    }),
  );

  it.effect("rejects answering a missing card with not_found", () =>
    Effect.gen(function* () {
      const { layer } = yield* makeHarness({ initiallyEnabled: false });
      const result = yield* Effect.gen(function* () {
        const requests = yield* ComputerUseRequests.ComputerUseRequests;
        return yield* Effect.result(
          requests.answer({
            threadId: THREAD_ID,
            turnItemId: TurnItemId.make("turn-item:missing"),
            answer: "enable",
          }),
        );
      }).pipe(Effect.provide(layer));

      expect(result._tag).toBe("Failure");
      if (result._tag === "Failure") {
        expect(result.failure.reason).toBe("not_found");
      }
    }),
  );
});
