import { describe, expect, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import type * as McpInvocationContext from "./McpInvocationContext.ts";
import * as ScratchpadService from "./ScratchpadService.ts";

const rootA = ThreadId.make("thread-root-a");
const childA1 = ThreadId.make("thread-child-a1");
const childA2 = ThreadId.make("thread-child-a2");
const rootB = ThreadId.make("thread-root-b");

const makeScope = (threadId: ThreadId): McpInvocationContext.McpInvocationScope => ({
  environmentId: EnvironmentId.make("env-scratchpad"),
  requestNamespace: `ns-${threadId}`,
  thread: {
    threadId,
    providerSessionId: `ps-${threadId}`,
    providerInstanceId: ProviderInstanceId.make("claudeAgent"),
  },
  client: undefined,
  capabilities: new Set<McpInvocationContext.McpCapability>(["orchestration"]),
  issuedAt: 1,
});

function makeHarness() {
  const shells = new Map<
    ThreadId,
    { id: ThreadId; deletedAt: null; lineage: { rootThreadId: ThreadId } }
  >([
    [rootA, { id: rootA, deletedAt: null, lineage: { rootThreadId: rootA } }],
    [childA1, { id: childA1, deletedAt: null, lineage: { rootThreadId: rootA } }],
    [childA2, { id: childA2, deletedAt: null, lineage: { rootThreadId: rootA } }],
    [rootB, { id: rootB, deletedAt: null, lineage: { rootThreadId: rootB } }],
  ]);

  return ScratchpadService.layer.pipe(
    Layer.provide(
      Layer.mock(ThreadManagementService.ThreadManagementService)({
        getThreadShell: (id: ThreadId) => Effect.succeed((shells.get(id) ?? null) as never),
      }),
    ),
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
}

describe("ScratchpadService", () => {
  it.effect(
    "shares entries across parent and sibling child threads while isolating other roots",
    () =>
      Effect.gen(function* () {
        const scratchpad = yield* ScratchpadService.ScratchpadService;

        const write1 = yield* scratchpad.write(makeScope(childA1), {
          key: "plan/api",
          content: "step 1",
        });
        expect(write1.scopeThreadId).toBe(rootA);

        yield* scratchpad.write(makeScope(childA2), {
          key: "plan/api",
          content: "step 2",
          append: true,
        });
        yield* scratchpad.write(makeScope(rootA), {
          key: "notes/other",
          content: "keep calm",
        });

        const readAll = yield* scratchpad.read(makeScope(childA1), {});
        expect(readAll.scopeThreadId).toBe(rootA);
        expect(readAll.entries.map((e) => [e.key, e.content])).toEqual([
          ["notes/other", "keep calm"],
          ["plan/api", "step 1\nstep 2"],
        ]);

        const prefixFiltered = yield* scratchpad.read(makeScope(rootA), { prefix: "plan/" });
        expect(prefixFiltered.entries).toHaveLength(1);
        expect(prefixFiltered.entries[0]?.key).toBe("plan/api");

        const otherRoot = yield* scratchpad.read(makeScope(rootB), {});
        expect(otherRoot.scopeThreadId).toBe(rootB);
        expect(otherRoot.entries).toEqual([]);
      }).pipe(Effect.provide(makeHarness())),
  );

  it.effect("serializes concurrent append writes so no lines are lost", () =>
    Effect.gen(function* () {
      const scratchpad = yield* ScratchpadService.ScratchpadService;
      yield* Effect.forEach(
        [1, 2, 3, 4],
        (index) =>
          scratchpad.write(makeScope(index % 2 === 0 ? childA1 : childA2), {
            key: "log/concurrent",
            content: `line-${index}`,
            append: true,
          }),
        { concurrency: "unbounded" },
      );
      const readBack = yield* scratchpad.read(makeScope(rootA), { key: "log/concurrent" });
      const lines = (readBack.entries[0]?.content ?? "").split("\n").toSorted();
      expect(lines).toEqual(["line-1", "line-2", "line-3", "line-4"]);
    }).pipe(Effect.provide(makeHarness())),
  );
});
