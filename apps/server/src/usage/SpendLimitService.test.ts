import { describe, expect, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProjectId, ProviderInstanceId, ThreadId, UsageDay } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as SpendLimitService from "./SpendLimitService.ts";
import * as UsageService from "./UsageService.ts";
import type { RateTable } from "./usagePricing.ts";

const threadId = ThreadId.make("thread-spend-test");
const projectId = ProjectId.make("project-spend-test");

function makeHarness(input: {
  readonly globalPerSessionUsd?: number | null;
  readonly globalPerDayUsd?: number | null;
  readonly projectPerSessionUsd?: number | null;
  readonly inputTokens: number;
  readonly cachedInputTokens?: number;
  readonly outputTokens: number;
  readonly dayCostUsd?: number;
}) {
  const rateTable: RateTable = new Map([
    [
      "claude-sonnet-4-6",
      {
        inputCostPerToken: 0.001,
        outputCostPerToken: 0.001,
        cacheReadCostPerToken: 0,
        cacheCreationCostPerToken: 0,
        cacheCreation1hCostPerToken: 0,
        fast: null,
        ultrafast: null,
        contextTiers: [],
      },
    ],
  ]);

  const projection = {
    thread: {
      id: threadId,
      projectId,
      deletedAt: null,
      modelSelection: {
        instanceId: ProviderInstanceId.make("claudeAgent"),
        model: "claude-sonnet-4-6",
      },
    },
    providerTurns: [
      {
        model: "claude-sonnet-4-6",
        turnTokenUsage: {
          models: ["claude-sonnet-4-6"],
          inputTokens: input.inputTokens,
          ...(input.cachedInputTokens !== undefined
            ? { cachedInputTokens: input.cachedInputTokens }
            : {}),
          outputTokens: input.outputTokens,
        },
      },
    ],
  };

  return SpendLimitService.layer.pipe(
    Layer.provide(
      Layer.mock(ProjectionStore.ProjectionStoreV2)({
        getThreadRecords: () => Effect.succeed(projection as never),
      }),
    ),
    Layer.provide(
      Layer.mock(UsageService.UsageService)({
        getRateTable: Effect.succeed(rateTable as never),
        readSummary: ({ untilDay }) =>
          Effect.succeed({
            buckets:
              (input.dayCostUsd ?? 0) > 0
                ? [{ day: untilDay as UsageDay, costUsd: input.dayCostUsd ?? 0 }]
                : [],
          } as never),
      }),
    ),
    Layer.provide(
      ServerSettings.ServerSettingsService.layerTest({
        spendLimits: {
          perSessionUsd: input.globalPerSessionUsd ?? null,
          perDayUsd: input.globalPerDayUsd ?? null,
          perMonthUsd: null,
        },
        projectSettingsOverrides:
          input.projectPerSessionUsd !== undefined
            ? {
                [projectId]: {
                  spendLimits: {
                    perSessionUsd: input.projectPerSessionUsd,
                    perDayUsd: null,
                    perMonthUsd: null,
                  },
                },
              }
            : {},
      }),
    ),
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
}

describe("SpendLimitService", () => {
  it.effect("warns at 80% without blocking and honors tighter project cap over global cap", () =>
    Effect.gen(function* () {
      const spend = yield* SpendLimitService.SpendLimitService;
      // 8,500 input tokens at $1,000 / 1M = $8.50 spent vs project cap $10 (85%) < global $20.
      const status = yield* spend.getThreadSpendStatus({ threadId });
      expect(status.status).toBe("warning");
      expect(status.sessionSpentUsd).toBeCloseTo(8.5, 4);
      expect(status.activeCaps[0]?.limitUsd).toBe(10);
      expect(status.activeCaps[0]?.source).toBe("project");
      yield* spend.assertAllowedForThread(threadId);
    }).pipe(
      Effect.provide(
        makeHarness({
          globalPerSessionUsd: 20,
          projectPerSessionUsd: 10,
          inputTokens: 8_500,
          outputTokens: 0,
        }),
      ),
    ),
  );

  it.effect("blocks at 100% and persistently unlocks after +25% (min $1) session extension", () =>
    Effect.gen(function* () {
      const spend = yield* SpendLimitService.SpendLimitService;
      // 4,500 tokens at $1,000 / 1M = $4.50 spent >= $4.00 cap.
      const blockedExit = yield* Effect.exit(spend.assertAllowedForThread(threadId));
      expect(Exit.isFailure(blockedExit)).toBe(true);

      const extended = yield* spend.extendSessionSpendLimit({ threadId });
      // 25% of $4 = $1.00 (minimum extension $1) -> new cap $5.00.
      expect(extended.addedUsd).toBe(1);
      expect(extended.status.status).toBe("warning");
      expect(extended.status.activeCaps[0]?.limitUsd).toBe(5);
      yield* spend.assertAllowedForThread(threadId);
    }).pipe(
      Effect.provide(
        makeHarness({
          globalPerSessionUsd: 4,
          inputTokens: 4_500,
          outputTokens: 0,
        }),
      ),
    ),
  );

  it.effect("never lets session extension bypass an exceeded daily cap", () =>
    Effect.gen(function* () {
      const spend = yield* SpendLimitService.SpendLimitService;
      const status = yield* spend.getThreadSpendStatus({ threadId });
      expect(status.status).toBe("blocked");
      expect(status.canExtendSession).toBe(false);

      const exit = yield* Effect.exit(spend.extendSessionSpendLimit({ threadId }));
      expect(Exit.isFailure(exit)).toBe(true);
    }).pipe(
      Effect.provide(
        makeHarness({
          globalPerSessionUsd: 10,
          globalPerDayUsd: 50,
          inputTokens: 1_000,
          outputTokens: 0,
          dayCostUsd: 55,
        }),
      ),
    ),
  );

  it.effect("does not double-count cached input tokens when pricing session spend", () =>
    Effect.gen(function* () {
      const spend = yield* SpendLimitService.SpendLimitService;
      const status = yield* spend.getThreadSpendStatus({ threadId });
      // 4,000 total input with 3,000 cached ($0/tok cache read) -> only 1,000 uncached billed ($1.00).
      expect(status.sessionSpentUsd).toBeCloseTo(1.0, 4);
      expect(status.status).toBe("ok");
      yield* spend.assertAllowedForProject(projectId);
    }).pipe(
      Effect.provide(
        makeHarness({
          globalPerSessionUsd: 2,
          inputTokens: 4_000,
          cachedInputTokens: 3_000,
          outputTokens: 0,
        }),
      ),
    ),
  );
});
