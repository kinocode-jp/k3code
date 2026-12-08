import {
  IsoDateTime,
  type ProjectId,
  SPEND_LIMIT_REACHED_ERROR_CODE,
  SpendLimitError,
  type SpendLimitsSettings,
  type SpendLimitScope,
  type SpendLimitSource,
  type SpendLimitWindowStatus,
  type ThreadId,
  type ExtendThreadSpendLimitInput,
  type ExtendThreadSpendLimitResult,
  type ThreadSpendStatusInput,
  type ThreadSpendStatusResult,
  type UsageDay,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as UsageService from "./UsageService.ts";
import { createOverrideRateTable, priceUsage, type RateTable } from "./usagePricing.ts";

const WARNING_RATIO = 0.8;

export class SpendLimitReachedError extends Schema.TaggedError<SpendLimitReachedError>()(
  "SpendLimitReachedError",
  {
    code: Schema.Literal(SPEND_LIMIT_REACHED_ERROR_CODE),
    threadId: Schema.String,
    scope: Schema.Literals(["session", "day", "month"]),
    source: Schema.Literals(["global", "project"]),
    limitUsd: Schema.Number,
    spentUsd: Schema.Number,
    canExtendSession: Schema.Boolean,
  },
) {
  override get message(): string {
    const scopeLabel =
      this.scope === "session" ? "session" : this.scope === "day" ? "daily" : "monthly";
    const suffix = this.canExtendSession
      ? " Extend this session by 25% (minimum $1) to continue."
      : "";
    return `Spend limit reached (${scopeLabel} cap $${this.limitUsd.toFixed(2)}, spent $${this.spentUsd.toFixed(2)}).${suffix}`;
  }
}

export class SpendLimitService extends Context.Service<
  SpendLimitService,
  {
    readonly getThreadSpendStatus: (
      input: ThreadSpendStatusInput,
    ) => Effect.Effect<ThreadSpendStatusResult, SpendLimitError>;
    readonly extendSessionSpendLimit: (
      input: ExtendThreadSpendLimitInput,
    ) => Effect.Effect<ExtendThreadSpendLimitResult, SpendLimitError>;
    readonly assertAllowedForThread: (
      threadId: ThreadId,
    ) => Effect.Effect<void, SpendLimitReachedError>;
  }
>()("t3/usage/SpendLimitService") {}

interface ExtensionRow {
  readonly extra_usd: number;
}

function utcDays(millis: number): { readonly today: UsageDay; readonly monthStart: UsageDay } {
  const isoDate = DateTime.formatIsoDateUtc(DateTime.makeUnsafe(millis));
  return {
    today: isoDate as UsageDay,
    monthStart: `${isoDate.slice(0, 8)}01` as UsageDay,
  };
}

function priceThreadTurns(
  turns: ProjectionStore.ProjectionRecords<"providerTurns">["providerTurns"],
  fallbackModel: string,
  rates: RateTable,
  overrides: RateTable,
): number {
  let total = 0;
  for (const turn of turns) {
    const model = turn.turnTokenUsage?.models?.[0] ?? turn.model ?? fallbackModel;
    if (turn.turnTokenUsage !== undefined) {
      const inputTokens = turn.turnTokenUsage.inputTokens ?? 0;
      const outputTokens = turn.turnTokenUsage.outputTokens ?? 0;
      const otherInput = turn.turnTokenUsage.otherUsage?.inputTokens ?? 0;
      const otherOutput = turn.turnTokenUsage.otherUsage?.outputTokens ?? 0;
      total += priceUsage(
        rates,
        {
          model,
          reportedCostUsd: null,
          speed: "standard",
          totals: {
            uncachedInputTokens: inputTokens + otherInput,
            cachedInputTokens: turn.turnTokenUsage.cachedInputTokens ?? 0,
            cacheCreationTokens: turn.turnTokenUsage.cacheCreationTokens ?? 0,
            outputTokens: outputTokens + otherOutput,
            reasoningTokens: turn.turnTokenUsage.reasoningTokens ?? 0,
          },
        },
        overrides,
      ).costUsd;
      continue;
    }
    if (turn.tokenUsage !== undefined) {
      const input = turn.tokenUsage.inputTokens ?? turn.tokenUsage.usedTokens;
      const output = turn.tokenUsage.outputTokens ?? 0;
      total += priceUsage(
        rates,
        {
          model,
          reportedCostUsd: null,
          speed: "standard",
          totals: {
            uncachedInputTokens: input,
            cachedInputTokens: turn.tokenUsage.cachedInputTokens ?? 0,
            cacheCreationTokens: 0,
            outputTokens: output,
            reasoningTokens: turn.tokenUsage.reasoningOutputTokens ?? 0,
          },
        },
        overrides,
      ).costUsd;
    }
  }
  return total;
}

function collectConfiguredCaps(
  globalCaps: SpendLimitsSettings,
  projectCaps: Partial<SpendLimitsSettings> | undefined,
): ReadonlyArray<{
  readonly scope: SpendLimitScope;
  readonly source: SpendLimitSource;
  readonly baseLimitUsd: number;
}> {
  const entries: Array<{
    readonly scope: SpendLimitScope;
    readonly source: SpendLimitSource;
    readonly baseLimitUsd: number;
  }> = [];
  const push = (
    scope: SpendLimitScope,
    source: SpendLimitSource,
    value: number | null | undefined,
  ) => {
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      entries.push({ scope, source, baseLimitUsd: value });
    }
  };
  push("session", "global", globalCaps.perSessionUsd);
  push("day", "global", globalCaps.perDayUsd);
  push("month", "global", globalCaps.perMonthUsd);
  if (projectCaps !== undefined) {
    push("session", "project", projectCaps.perSessionUsd);
    push("day", "project", projectCaps.perDayUsd);
    push("month", "project", projectCaps.perMonthUsd);
  }
  return entries;
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const usageService = yield* UsageService.UsageService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;

  const readExtensionUsd = (threadId: ThreadId) =>
    sql<ExtensionRow>`
      SELECT extra_usd FROM thread_spend_extensions WHERE thread_id = ${threadId}
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.map((rows) => Math.max(0, rows[0]?.extra_usd ?? 0)),
      Effect.orElseSucceed(() => 0),
    );

  const evaluateThreadSpend = Effect.fn("SpendLimitService.evaluateThreadSpend")(function* (
    threadId: ThreadId,
  ) {
    const [settings, projection, extensionUsd, nowMillis] = yield* Effect.all(
      [
        serverSettings.getSettings.pipe(
          Effect.mapError(
            (cause) =>
              new SpendLimitError({
                reason: "failed",
                detail: "Could not read spend limit settings.",
                cause,
              }),
          ),
        ),
        projections.getThreadRecords(threadId, ["providerTurns"]).pipe(
          Effect.mapError(
            (cause) =>
              new SpendLimitError({
                reason: "threadNotFound",
                detail: `Thread '${threadId}' was not found.`,
                cause,
              }),
          ),
        ),
        readExtensionUsd(threadId),
        Clock.currentTimeMillis,
      ],
      { concurrency: "unbounded" },
    );

    if (projection.thread.deletedAt !== null) {
      return yield* new SpendLimitError({
        reason: "threadNotFound",
        detail: `Thread '${threadId}' was deleted.`,
      });
    }

    const projectId: ProjectId | null = projection.thread.projectId;
    const projectOverrides = settings.projectSettingsOverrides[projectId];
    const configured = collectConfiguredCaps(settings.spendLimits, projectOverrides?.spendLimits);
    const evaluatedAt = DateTime.formatIso(DateTime.makeUnsafe(nowMillis)) as IsoDateTime;

    if (configured.length === 0) {
      return {
        threadId,
        projectId,
        status: "ok",
        sessionSpentUsd: 0,
        daySpentUsd: 0,
        monthSpentUsd: 0,
        extensionUsd,
        activeCaps: [],
        canExtendSession: false,
        nextSessionCapUsd: null,
        evaluatedAt,
      } satisfies ThreadSpendStatusResult;
    }

    const needsSession = configured.some((entry) => entry.scope === "session");
    const needsWindow = configured.some(
      (entry) => entry.scope === "day" || entry.scope === "month",
    );

    const readRateTable = (): Effect.Effect<RateTable> =>
      usageService.getRateTable === undefined
        ? Effect.succeed(new Map())
        : usageService.getRateTable.pipe(Effect.orElseSucceed((): RateTable => new Map()));

    const sessionSpentUsd = needsSession
      ? yield* Effect.gen(function* () {
          const rates = yield* readRateTable();
          const overrides = createOverrideRateTable(settings.usagePriceOverrides);
          return priceThreadTurns(
            projection.providerTurns,
            projection.thread.modelSelection.model,
            rates,
            overrides,
          );
        })
      : 0;

    let daySpentUsd = 0;
    let monthSpentUsd = 0;
    if (needsWindow) {
      const { today, monthStart } = utcDays(nowMillis);
      const summary = yield* usageService
        .readSummary({
          sinceDay: monthStart,
          untilDay: today,
          timeZone: "UTC",
          provisional: true,
          maxStaleMs: 15_000,
        })
        .pipe(Effect.orElseSucceed(() => null));
      if (summary !== null) {
        for (const bucket of summary.buckets) {
          monthSpentUsd += bucket.costUsd;
          if (bucket.day === today) {
            daySpentUsd += bucket.costUsd;
          }
        }
      }
    }

    const activeCaps: Array<SpendLimitWindowStatus> = configured.map((entry) => {
      const effectiveLimit =
        entry.scope === "session" ? entry.baseLimitUsd + extensionUsd : entry.baseLimitUsd;
      const spentUsd =
        entry.scope === "session"
          ? sessionSpentUsd
          : entry.scope === "day"
            ? daySpentUsd
            : monthSpentUsd;
      const ratio = effectiveLimit > 0 ? spentUsd / effectiveLimit : 0;
      return {
        scope: entry.scope,
        source: entry.source,
        limitUsd: effectiveLimit,
        spentUsd,
        ratio,
        warning: ratio >= WARNING_RATIO,
        exceeded: ratio >= 1,
      };
    });
    activeCaps.sort((a, b) => b.ratio - a.ratio || a.limitUsd - b.limitUsd);

    const anyExceeded = activeCaps.some((cap) => cap.exceeded);
    const anyWarning = activeCaps.some((cap) => cap.warning);
    const status = anyExceeded ? "blocked" : anyWarning ? "warning" : "ok";
    const nonSessionExceeded = activeCaps.some((cap) => cap.scope !== "session" && cap.exceeded);
    const sessionCaps = activeCaps.filter((cap) => cap.scope === "session");
    const minSessionCap =
      sessionCaps.length === 0 ? null : Math.min(...sessionCaps.map((cap) => cap.limitUsd));
    const canExtendSession = !nonSessionExceeded && minSessionCap !== null;
    const nextSessionCapUsd =
      canExtendSession && minSessionCap !== null
        ? minSessionCap + Math.max(1, minSessionCap * 0.25)
        : null;

    return {
      threadId,
      projectId,
      status,
      sessionSpentUsd,
      daySpentUsd,
      monthSpentUsd,
      extensionUsd,
      activeCaps,
      canExtendSession,
      nextSessionCapUsd,
      evaluatedAt,
    } satisfies ThreadSpendStatusResult;
  });

  const getThreadSpendStatus: SpendLimitService["Service"]["getThreadSpendStatus"] = Effect.fn(
    "SpendLimitService.getThreadSpendStatus",
  )((input) => evaluateThreadSpend(input.threadId));

  const extendSessionSpendLimit: SpendLimitService["Service"]["extendSessionSpendLimit"] =
    Effect.fn("SpendLimitService.extendSessionSpendLimit")(function* (input) {
      const current = yield* evaluateThreadSpend(input.threadId);
      const sessionCaps = current.activeCaps.filter((cap) => cap.scope === "session");
      if (!current.canExtendSession || sessionCaps.length === 0) {
        return yield* new SpendLimitError({
          reason: "notExtendable",
          detail:
            "Session extension is only available when a per-session cap is configured and daily/monthly caps are not exceeded.",
        });
      }
      const lowestLimit = Math.min(...sessionCaps.map((cap) => cap.limitUsd));
      const addedUsd = Math.max(1, Math.round(lowestLimit * 0.25 * 100) / 100);
      const now = DateTime.formatIso(
        DateTime.makeUnsafe(yield* Clock.currentTimeMillis),
      ) as IsoDateTime;

      yield* sql`
        INSERT INTO thread_spend_extensions (thread_id, extra_usd, updated_at)
        VALUES (${input.threadId}, ${addedUsd}, ${now})
        ON CONFLICT (thread_id) DO UPDATE SET
          extra_usd = thread_spend_extensions.extra_usd + excluded.extra_usd,
          updated_at = excluded.updated_at
      `.pipe(
        Effect.mapError(
          (cause) =>
            new SpendLimitError({
              reason: "failed",
              detail: "Could not persist session spend extension.",
              cause,
            }),
        ),
      );

      const updated = yield* evaluateThreadSpend(input.threadId);
      return {
        threadId: input.threadId,
        addedUsd,
        status: updated,
      } satisfies ExtendThreadSpendLimitResult;
    });

  const assertAllowedForThread: SpendLimitService["Service"]["assertAllowedForThread"] = Effect.fn(
    "SpendLimitService.assertAllowedForThread",
  )(function* (threadId) {
    const status = yield* evaluateThreadSpend(threadId).pipe(Effect.orElseSucceed(() => null));
    if (status === null || status.status !== "blocked") return;
    const breached = status.activeCaps.find((cap) => cap.exceeded);
    if (breached === undefined) return;
    return yield* new SpendLimitReachedError({
      code: SPEND_LIMIT_REACHED_ERROR_CODE,
      threadId,
      scope: breached.scope,
      source: breached.source,
      limitUsd: breached.limitUsd,
      spentUsd: breached.spentUsd,
      canExtendSession: status.canExtendSession,
    });
  });

  return SpendLimitService.of({
    getThreadSpendStatus,
    extendSessionSpendLimit,
    assertAllowedForThread,
  });
});

export const layer = Layer.effect(SpendLimitService, make);
