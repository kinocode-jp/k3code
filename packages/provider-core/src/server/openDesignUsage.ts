import type { ServerProviderUsageLimits, ServerProviderUsageWindow } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { clampPercent, makeUnavailableUsageLimits, makeUsageLimits } from "./usageLimits.ts";

const OPENDESIGN_API_URL = "https://amr-api.open-design.ai";

export const OPENDESIGN_EXTERNAL_USAGE = {
  label: "OpenDesign Cloud",
  url: "https://open-design.ai/cloud",
} as const;

const WorkspaceCurrentResponse = Schema.Struct({
  workspaceId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  activeWorkspaceId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  id: Schema.optionalKey(Schema.NullOr(Schema.String)),
  workspace: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        workspaceId: Schema.optionalKey(Schema.NullOr(Schema.String)),
        id: Schema.optionalKey(Schema.NullOr(Schema.String)),
      }),
    ),
  ),
});

export const OpenDesignPreflightWindow = Schema.Struct({
  durationSeconds: Schema.Number,
  usedCredits: Schema.Union([Schema.String, Schema.Number]),
  limitCredits: Schema.Union([Schema.String, Schema.Number]),
  resetsAt: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

export const OpenDesignPreflightResponse = Schema.Struct({
  workspaceId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  balanceUsd: Schema.optionalKey(Schema.NullOr(Schema.Union([Schema.String, Schema.Number]))),
  codingPlan: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        eligible: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
        tier: Schema.optionalKey(Schema.NullOr(Schema.String)),
        windows: Schema.optionalKey(Schema.NullOr(Schema.Array(OpenDesignPreflightWindow))),
      }),
    ),
  ),
});
export type OpenDesignPreflightResponse = typeof OpenDesignPreflightResponse.Type;

const decodeWorkspaceCurrent = HttpClientResponse.schemaBodyJson(WorkspaceCurrentResponse);
const decodePreflight = HttpClientResponse.schemaBodyJson(OpenDesignPreflightResponse);

function trimNonEmpty(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function titleCaseTier(tier: string): string {
  const trimmed = tier.trim();
  if (!trimmed) return "";
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/** クレジット残高を、整数または非負整数から数値へ変換する。 */
function openDesignCreditAmount(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && Number.isInteger(raw) && raw >= 0 ? raw : null;
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

/** 秒数に応じたウィンドウ種別と表示ラベルを返す。 */
function openDesignWindowPresentation(durationSeconds: number): {
  readonly kind: ServerProviderUsageWindow["kind"];
  readonly label: string;
} {
  if (durationSeconds === 18_000) return { kind: "session", label: "OpenDesign · 5-hour" };
  if (durationSeconds === 604_800) return { kind: "weekly", label: "OpenDesign · 7-day" };
  if (durationSeconds % 86_400 === 0) {
    return { kind: "other", label: `OpenDesign · ${durationSeconds / 86_400}-day` };
  }
  if (durationSeconds % 3_600 === 0) {
    return { kind: "other", label: `OpenDesign · ${durationSeconds / 3_600}-hour` };
  }
  return {
    kind: "other",
    label: `OpenDesign · ${Math.max(1, Math.round(durationSeconds / 60))}m`,
  };
}

function parseBalanceUsd(raw: string | number | null | undefined): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

// 残高が僅かに負でも、丸めると `$-0.00` になるため 0 以上に丸めて表示する。
function formatOpenDesignBalance(balanceUsd: number | null): string | undefined {
  return balanceUsd !== null ? `$${Math.max(0, balanceUsd).toFixed(2)}` : undefined;
}

function formatOpenDesignPlanLabel(tier: string | undefined, balanceUsd: number | null): string {
  const tierLabel = tier ? titleCaseTier(tier) : undefined;
  const balanceText = formatOpenDesignBalance(balanceUsd);
  const parts = ["OpenDesign", tierLabel, balanceText].filter(Boolean);
  return parts.join(" · ");
}

/** API レスポンス形式の揺れを吸収するため候補フィールドを優先順に辿る。 */
function extractOpenDesignWorkspaceId(
  data: typeof WorkspaceCurrentResponse.Type,
): string | undefined {
  return (
    trimNonEmpty(data.workspaceId) ??
    trimNonEmpty(data.activeWorkspaceId) ??
    trimNonEmpty(data.workspace?.workspaceId) ??
    trimNonEmpty(data.workspace?.id) ??
    trimNonEmpty(data.id)
  );
}

/** `billing/preflight` レスポンスを T3 Code の使用量上限構造へ変換する。 */
export function parseOpenDesignPreflight(
  data: OpenDesignPreflightResponse,
  expectedWorkspaceId: string,
  options: {
    readonly checkedAt: string;
    readonly credentialFingerprint?: string;
  },
): {
  readonly limits: ServerProviderUsageLimits;
  readonly planLabel: string;
  readonly balanceUsd: number | null;
} {
  const actualWorkspaceId = trimNonEmpty(data.workspaceId);
  if (actualWorkspaceId !== undefined && actualWorkspaceId !== expectedWorkspaceId) {
    throw new Error("OpenDesign preflight returned mismatched workspace.");
  }

  const balanceUsd = parseBalanceUsd(data.balanceUsd);
  const tier = trimNonEmpty(data.codingPlan?.tier);
  const planLabel = formatOpenDesignPlanLabel(tier, balanceUsd);
  const fingerprintPatch =
    options.credentialFingerprint === undefined
      ? {}
      : { credentialFingerprint: options.credentialFingerprint };

  const validWindows = (data.codingPlan?.windows ?? [])
    .flatMap((window) => {
      if (!Number.isFinite(window.durationSeconds) || window.durationSeconds <= 0) return [];
      const limit = openDesignCreditAmount(window.limitCredits);
      const used = openDesignCreditAmount(window.usedCredits);
      if (limit === null || limit <= 0 || used === null || used < 0) return [];
      const durationSeconds = Math.round(window.durationSeconds);
      const { kind, label } = openDesignWindowPresentation(durationSeconds);
      const resetParsed = trimNonEmpty(window.resetsAt)
        ? DateTime.make(window.resetsAt!.trim())
        : Option.none();
      const resetsAt = Option.isSome(resetParsed)
        ? DateTime.formatIso(resetParsed.value)
        : undefined;
      return [
        {
          durationSeconds,
          window: {
            id: `opendesign_${durationSeconds}`,
            kind,
            label,
            providerIds: ["open-design"],
            windowDurationMins: Math.max(1, Math.round(durationSeconds / 60)),
            usedPercent: clampPercent((used / limit) * 100),
            ...(resetsAt === undefined ? {} : { resetsAt }),
          } satisfies ServerProviderUsageWindow,
        },
      ];
    })
    .toSorted((left, right) => left.durationSeconds - right.durationSeconds)
    .map((entry) => entry.window);

  if (validWindows.length === 0) {
    const balanceText = formatOpenDesignBalance(balanceUsd);
    return {
      planLabel,
      balanceUsd,
      limits: {
        ...makeUnavailableUsageLimits({
          checkedAt: options.checkedAt,
          reason: "unsupported",
          message:
            balanceText !== undefined
              ? `OpenDesign wallet balance: ${balanceText}`
              : "No active OpenDesign coding plan windows.",
        }),
        ...fingerprintPatch,
        externalUsage: OPENDESIGN_EXTERNAL_USAGE,
      },
    };
  }

  return {
    planLabel,
    balanceUsd,
    limits: {
      ...makeUsageLimits({ checkedAt: options.checkedAt, windows: validWindows }),
      ...fingerprintPatch,
      externalUsage: OPENDESIGN_EXTERNAL_USAGE,
    },
  };
}

function resolveOpenDesignApiBaseUrl(environment?: NodeJS.ProcessEnv, override?: string): string {
  const raw = trimNonEmpty(override) ?? trimNonEmpty(environment?.OPENDESIGN_API_URL);
  return (raw ?? OPENDESIGN_API_URL).replace(/\/+$/, "");
}

export interface OpenDesignUsageResult {
  readonly limits: ServerProviderUsageLimits;
  readonly planLabel: string;
  readonly workspaceId?: string;
}

/** OpenDesign ワークスペースとコーディングプラン使用量を読み取る。 */
export const readOpenDesignUsageLimits = Effect.fn("readOpenDesignUsageLimits")(function* (input: {
  readonly controlKey: string;
  readonly environment?: NodeJS.ProcessEnv;
  readonly apiBaseUrl?: string;
}): Effect.fn.Return<OpenDesignUsageResult, never, HttpClient.HttpClient | Digest.Digest> {
  const checkedAt = DateTime.formatIso(yield* DateTime.now);
  const baseUrl = resolveOpenDesignApiBaseUrl(input.environment, input.apiBaseUrl);
  const httpClient = yield* HttpClient.HttpClient;
  const digest = yield* Digest.Digest;

  const getJson = Effect.fn("getJson")(function* (
    url: string,
    extraHeaders?: Record<string, string>,
  ) {
    let req = HttpClientRequest.get(url).pipe(
      HttpClientRequest.bearerToken(input.controlKey),
      HttpClientRequest.setHeader("Accept", "application/json"),
    );
    if (extraHeaders) {
      for (const [key, value] of Object.entries(extraHeaders)) {
        req = HttpClientRequest.setHeader(req, key, value);
      }
    }
    const res = yield* httpClient.execute(req);
    if (res.status === 401 || res.status === 403) {
      return yield* Effect.fail({
        kind: "unauthorized" as const,
        status: res.status,
      });
    }
    return yield* HttpClientResponse.filterStatusOk(res);
  });

  return yield* Effect.gen(function* () {
    const workspaceRes = yield* getJson(`${baseUrl}/api/v1/workspaces/current`);
    const current = yield* decodeWorkspaceCurrent(workspaceRes);
    const workspaceId = extractOpenDesignWorkspaceId(current);
    if (!workspaceId) {
      return {
        planLabel: "OpenDesign",
        limits: {
          ...makeUnavailableUsageLimits({
            checkedAt,
            reason: "probeFailed",
            message: "OpenDesign returned no active workspace.",
          }),
          externalUsage: OPENDESIGN_EXTERNAL_USAGE,
        },
      } as OpenDesignUsageResult;
    }

    const preflightRes = yield* getJson(
      `${baseUrl}/api/v1/workspaces/${encodeURIComponent(workspaceId)}/billing/preflight`,
      { "x-vela-workspace-id": workspaceId },
    );
    const preflight = yield* decodePreflight(preflightRes);
    const rawFingerprint = yield* digest.digest(
      Digest.sha256,
      new TextEncoder().encode(`opendesign\0${workspaceId}`),
    );
    const credentialFingerprint = Hex.encode(rawFingerprint);
    const parsed = parseOpenDesignPreflight(preflight, workspaceId, {
      checkedAt,
      credentialFingerprint,
    });
    return {
      limits: parsed.limits,
      planLabel: parsed.planLabel,
      workspaceId,
    } as OpenDesignUsageResult;
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.catch((error) => {
      const unauthorized =
        typeof error === "object" &&
        error !== null &&
        "kind" in error &&
        error.kind === "unauthorized";
      return Effect.succeed<OpenDesignUsageResult>({
        planLabel: "OpenDesign",
        limits: {
          ...makeUnavailableUsageLimits({
            checkedAt,
            reason: "probeFailed",
            message: unauthorized
              ? "OpenDesign sign-in expired. Sign in again."
              : "OpenDesign usage request failed.",
          }),
          externalUsage: OPENDESIGN_EXTERNAL_USAGE,
        },
      });
    }),
  );
});
