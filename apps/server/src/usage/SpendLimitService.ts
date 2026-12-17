import {
  IsoDateTime,
  OrchestrationV2ProviderTurnJson,
  type ProjectId,
  type ServerSettings as ServerSettingsValue,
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
import { resolveModelAliases } from "./usageAggregation.ts";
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
    readonly assertAllowedForProject: (
      projectId: ProjectId,
    ) => Effect.Effect<void, SpendLimitReachedError>;
  }
>()("t3/usage/SpendLimitService") {}

interface ExtensionRow {
  readonly extra_usd: number;
}

interface ProjectTurnSpendRow {
  readonly turn_payload_json: string;
  readonly fallback_model: string | null;
}

const decodeProviderTurnJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(OrchestrationV2ProviderTurnJson),
);

function localTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function formatDayInTimeZone(millis: number, timeZone: string): UsageDay {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(millis);
    if (/^\d{4}-\d{2}-\d{2}$/.test(parts)) {
      return parts as UsageDay;
    }
  } catch {
    // Fall back to UTC formatting if ICU does not recognize host timezone.
  }
  return DateTime.formatIsoDateUtc(DateTime.makeUnsafe(millis)) as UsageDay;
}

function localUsageWindow(millis: number): {
  readonly timeZone: string;
  readonly today: UsageDay;
  readonly monthStart: UsageDay;
  readonly querySinceIso: string;
} {
  const timeZone = localTimeZone();
  const today = formatDayInTimeZone(millis, timeZone);
  const monthStart = `${today.slice(0, 8)}01` as UsageDay;
  // Query 2 days earlier in UTC so timezone offsets never miss turns near month start.
  const querySinceIso = DateTime.formatIso(
    DateTime.makeUnsafe(Math.max(0, millis - 34 * 86_400_000)),
  );
  return { timeZone, today, monthStart, querySinceIso };
}

function priceThreadTurn(
  turn: Pick<
    ProjectionStore.ProjectionRecords<"providerTurns">["providerTurns"][number],
    "model" | "turnTokenUsage" | "tokenUsage"
  >,
  fallbackModel: string,
  rates: RateTable,
  overrides: RateTable,
  aliases: ReadonlyMap<string, string>,
): number {
  if (turn.turnTokenUsage?.localCommand === true) {
    return 0;
  }
  const rawModel = turn.turnTokenUsage?.models?.[0] ?? turn.model ?? fallbackModel;
  const model = aliases.get(rawModel) ?? rawModel;
  if (turn.turnTokenUsage !== undefined) {
    const cached = turn.turnTokenUsage.cachedInputTokens ?? 0;
    const creation = turn.turnTokenUsage.cacheCreationTokens ?? 0;
    const uncachedInput = Math.max(0, (turn.turnTokenUsage.inputTokens ?? 0) - cached - creation);
    const otherInput = turn.turnTokenUsage.otherUsage?.inputTokens ?? 0;
    const outputTokens = turn.turnTokenUsage.outputTokens ?? 0;
    const otherOutput = turn.turnTokenUsage.otherUsage?.outputTokens ?? 0;
    return priceUsage(
      rates,
      {
        model,
        reportedCostUsd: null,
        speed: "standard",
        totals: {
          uncachedInputTokens: uncachedInput + otherInput,
          cachedInputTokens: cached,
          cacheCreationTokens: creation,
          outputTokens: outputTokens + otherOutput,
          reasoningTokens: turn.turnTokenUsage.reasoningTokens ?? 0,
        },
      },
      overrides,
    ).costUsd;
  }
  if (turn.tokenUsage !== undefined) {
    const output = turn.tokenUsage.outputTokens ?? 0;
    const totalInput =
      turn.tokenUsage.inputTokens ?? Math.max(0, turn.tokenUsage.usedTokens - output);
    const cached = turn.tokenUsage.cachedInputTokens ?? 0;
    const uncachedInput = Math.max(0, totalInput - cached);
    return priceUsage(
      rates,
      {
        model,
        reportedCostUsd: null,
        speed: "standard",
        totals: {
          uncachedInputTokens: uncachedInput,
          cachedInputTokens: cached,
          cacheCreationTokens: 0,
          outputTokens: output,
          reasoningTokens: turn.tokenUsage.reasoningOutputTokens ?? 0,
        },
      },
      overrides,
    ).costUsd;
  }
  return 0;
}

function priceThreadTurns(
  turns: ProjectionStore.ProjectionRecords<"providerTurns">["providerTurns"],
  fallbackModel: string,
  rates: RateTable,
  overrides: RateTable,
  aliases: ReadonlyMap<string, string>,
): number {
  let total = 0;
  for (const turn of turns) {
    total += priceThreadTurn(turn, fallbackModel, rates, overrides, aliases);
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

export const make = Effect.fnUntraced(function* ({
  projections,
  usageService,
}: {
  readonly projections: Pick<ProjectionStore.ProjectionStoreV2["Service"], "getThreadRecords">;
  readonly usageService: Pick<UsageService.UsageService["Service"], "getRateTable" | "readSummary">;
}) {
  const sql = yield* SqlClient.SqlClient;
  const serverSettings = yield* ServerSettings.ServerSettingsService;

  const readExtensionUsd = (threadId: ThreadId) =>
    sql<ExtensionRow>`
      SELECT extra_usd FROM thread_spend_extensions WHERE thread_id = ${threadId}
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.map((rows) => Math.max(0, rows[0]?.extra_usd ?? 0)),
      Effect.orElseSucceed(() => 0),
    );

  const readRateTable = (): Effect.Effect<RateTable> =>
    usageService.getRateTable === undefined
      ? Effect.succeed(new Map())
      : usageService.getRateTable.pipe(Effect.orElseSucceed((): RateTable => new Map()));

  const computeWindowSpend = Effect.fnUntraced(function* (input: {
    readonly projectId: ProjectId;
    readonly settings: ServerSettingsValue;
    readonly fallbackModel: string;
    readonly nowMillis: number;
    readonly needsGlobalWindow: boolean;
    readonly needsProjectWindow: boolean;
  }) {
    const { timeZone, today, monthStart, querySinceIso } = localUsageWindow(input.nowMillis);
    let globalDayUsd = 0;
    let globalMonthUsd = 0;
    if (input.needsGlobalWindow) {
      const summary = yield* usageService
        .readSummary({
          sinceDay: monthStart,
          untilDay: today,
          timeZone,
          provisional: true,
          maxStaleMs: 15_000,
        })
        .pipe(Effect.orElseSucceed(() => null));
      if (summary !== null) {
        for (const bucket of summary.buckets) {
          globalMonthUsd += bucket.costUsd;
          if (bucket.day === today) {
            globalDayUsd += bucket.costUsd;
          }
        }
      }
    }
    let projectDayUsd = 0;
    let projectMonthUsd = 0;
    if (input.needsProjectWindow) {
      const [rates, turnRows] = yield* Effect.all(
        [
          readRateTable(),
          sql<ProjectTurnSpendRow>`
            SELECT
              turn.payload_json AS turn_payload_json,
              json_extract(thread.payload_json, '$.modelSelection.model') AS fallback_model
            FROM orchestration_v2_projection_provider_turns AS turn
            INNER JOIN orchestration_v2_projection_threads AS thread
              ON thread.thread_id = turn.thread_id
            WHERE thread.project_id = ${input.projectId}
              AND COALESCE(turn.started_at, turn.completed_at, '') >= ${querySinceIso}
          `.pipe(
            NodeSqliteClient.readOnly,
            Effect.orElseSucceed(() => [] as ReadonlyArray<ProjectTurnSpendRow>),
          ),
        ],
        { concurrency: "unbounded" },
      );
      const overrides = createOverrideRateTable(input.settings.usagePriceOverrides);
      const aliases = resolveModelAliases(input.settings.usageModelAliases);
      for (const row of turnRows) {
        const decoded = decodeProviderTurnJson(row.turn_payload_json);
        if (decoded._tag !== "Some") continue;
        const turn = decoded.value;
        const stamp = turn.completedAt ?? turn.startedAt;
        if (stamp === null) continue;
        const day = formatDayInTimeZone(DateTime.toEpochMillis(stamp), timeZone);
        if (day < monthStart || day > today) continue;
        const cost = priceThreadTurn(
          turn,
          row.fallback_model ?? input.fallbackModel,
          rates,
          overrides,
          aliases,
        );
        projectMonthUsd += cost;
        if (day === today) {
          projectDayUsd += cost;
        }
      }
    }
    return { globalDayUsd, globalMonthUsd, projectDayUsd, projectMonthUsd };
  });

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

    const sessionSpentUsd = needsSession
      ? priceThreadTurns(
          projection.providerTurns,
          projection.thread.modelSelection.model,
          yield* readRateTable(),
          createOverrideRateTable(settings.usagePriceOverrides),
          resolveModelAliases(settings.usageModelAliases),
        )
      : 0;

    const needsGlobalWindow = configured.some(
      (entry) => entry.source === "global" && (entry.scope === "day" || entry.scope === "month"),
    );
    const needsProjectWindow = configured.some(
      (entry) => entry.source === "project" && (entry.scope === "day" || entry.scope === "month"),
    );
    const windowSpend =
      needsGlobalWindow || needsProjectWindow
        ? yield* computeWindowSpend({
            projectId,
            settings,
            fallbackModel: projection.thread.modelSelection.model,
            nowMillis,
            needsGlobalWindow,
            needsProjectWindow,
          })
        : { globalDayUsd: 0, globalMonthUsd: 0, projectDayUsd: 0, projectMonthUsd: 0 };

    const activeCaps: Array<SpendLimitWindowStatus> = configured.map((entry) => {
      const effectiveLimit =
        entry.scope === "session" ? entry.baseLimitUsd + extensionUsd : entry.baseLimitUsd;
      const spentUsd =
        entry.scope === "session"
          ? sessionSpentUsd
          : entry.source === "project"
            ? entry.scope === "day"
              ? windowSpend.projectDayUsd
              : windowSpend.projectMonthUsd
            : entry.scope === "day"
              ? windowSpend.globalDayUsd
              : windowSpend.globalMonthUsd;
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

    const daySpentUsd = Math.max(windowSpend.globalDayUsd, windowSpend.projectDayUsd);
    const monthSpentUsd = Math.max(windowSpend.globalMonthUsd, windowSpend.projectMonthUsd);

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

  const assertAllowedForProject: SpendLimitService["Service"]["assertAllowedForProject"] =
    Effect.fn("SpendLimitService.assertAllowedForProject")(function* (projectId) {
      const [settings, nowMillis] = yield* Effect.all(
        [
          serverSettings.getSettings.pipe(Effect.orElseSucceed(() => null)),
          Clock.currentTimeMillis,
        ],
        { concurrency: "unbounded" },
      );
      if (settings === null) return;
      const projectOverrides = settings.projectSettingsOverrides[projectId];
      const windowCaps = collectConfiguredCaps(
        settings.spendLimits,
        projectOverrides?.spendLimits,
      ).filter((entry) => entry.scope === "day" || entry.scope === "month");
      if (windowCaps.length === 0) return;

      const windowSpend = yield* computeWindowSpend({
        projectId,
        settings,
        fallbackModel:
          settings.defaultModelSelection?.model ?? settings.textGenerationModelSelection.model,
        nowMillis,
        needsGlobalWindow: windowCaps.some((entry) => entry.source === "global"),
        needsProjectWindow: windowCaps.some((entry) => entry.source === "project"),
      });

      for (const cap of windowCaps) {
        const spentUsd =
          cap.source === "project"
            ? cap.scope === "day"
              ? windowSpend.projectDayUsd
              : windowSpend.projectMonthUsd
            : cap.scope === "day"
              ? windowSpend.globalDayUsd
              : windowSpend.globalMonthUsd;
        if (spentUsd >= cap.baseLimitUsd) {
          return yield* new SpendLimitReachedError({
            code: SPEND_LIMIT_REACHED_ERROR_CODE,
            threadId: projectId,
            scope: cap.scope,
            source: cap.source,
            limitUsd: cap.baseLimitUsd,
            spentUsd,
            canExtendSession: false,
          });
        }
      }
    });

  return SpendLimitService.of({
    getThreadSpendStatus,
    extendSessionSpendLimit,
    assertAllowedForThread,
    assertAllowedForProject,
  });
});

export const layer = Layer.effect(
  SpendLimitService,
  Effect.gen(function* () {
    return yield* make({
      projections: yield* ProjectionStore.ProjectionStoreV2,
      usageService: yield* UsageService.UsageService,
    });
  }),
);
