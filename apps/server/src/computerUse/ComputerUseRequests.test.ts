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
import * as Context from "effect/Context";
import * as Option from "effect/Option";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ComputerUseToolchain from "./ComputerUseToolchain.ts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

import type { McpInvocationScope } from "../mcp/McpInvocationContext.ts";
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
    const installed = { version: "0.73.1", binaryPath: "/fake/cua-driver", installDir: "/fake" };
    const installedRef = yield* Ref.make<
      Option.Option<ComputerUseToolchain.InstalledComputerUseDriver>
    >(options?.initiallyEnabled ? Option.some(installed) : Option.none());
    const dispatchesRef = yield* Ref.make<Array<OrchestrationV2InternalCommand>>([]);
    const cardsRef = yield* Ref.make<Array<OrchestrationV2TurnItem>>([]);
    const now = yield* DateTime.now;

    // 本物の ComputerUseService を、ドライバーの導入と実行だけ差し替えて組み立てる。
    const computerUseContext = yield* Layer.build(
      ComputerUseService.layer.pipe(
        Layer.provide(
          Layer.succeed(
            ComputerUseToolchain.ComputerUseToolchain,
            ComputerUseToolchain.ComputerUseToolchain.of({
              targetVersion: installed.version,
              resolveAsset: () => ({
                platformKey: "win32-x64",
                filename: "cua-driver.zip",
                url: "https://example.invalid/cua-driver.zip",
                sha256: "abc",
                format: "zip",
                binaryName: "cua-driver.exe",
              }),
              getInstalled: () => Ref.get(installedRef),
              install: () =>
                Ref.set(installedRef, Option.some(installed)).pipe(Effect.as(installed)),
              uninstall: () => Ref.set(installedRef, Option.none()),
            }),
          ),
        ),
        Layer.provide(
          Layer.succeed(
            ProcessRunner.ProcessRunner,
            ProcessRunner.ProcessRunner.of({
              run: () =>
                Effect.succeed({
                  stdout: JSON.stringify({ ok: true, probes: [] }),
                  stderr: "",
                  code: 0 as never,
                  timedOut: false,
                  stdoutTruncated: false,
                  stderrTruncated: false,
                  stdoutInvalidUtf8: false,
                  stderrInvalidUtf8: false,
                }),
            }),
          ),
        ),
        Layer.provide(
          ServerSettings.layerTest({ enableComputerUse: options?.initiallyEnabled ?? false }),
        ),
      ),
    );
    const computerUse = Context.get(computerUseContext, ComputerUseService.ComputerUseService);
    const readEnabled = computerUse.getState.pipe(Effect.map((state) => state.enabled));

    const requests = ComputerUseRequests.make({
      threadManagement: {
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
      },
    });

    const layer = Layer.effect(ComputerUseRequests.ComputerUseRequests, requests).pipe(
      Layer.provide(Layer.succeed(ComputerUseService.ComputerUseService, computerUse)),
      Layer.provide(NodeCrypto.layer),
    );

    return { layer, dispatchesRef, readEnabled };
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
      const { layer, dispatchesRef, readEnabled } = yield* makeHarness({ initiallyEnabled: false });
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

      expect(yield* readEnabled).toBe(true);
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
      const { layer, dispatchesRef, readEnabled } = yield* makeHarness({ initiallyEnabled: false });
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

      expect(yield* readEnabled).toBe(false);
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
