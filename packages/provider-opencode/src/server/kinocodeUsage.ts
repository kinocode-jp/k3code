import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import {
  clampPercent,
  makeUnavailableUsageLimits,
  makeUsageLimits,
} from "@t3tools/provider-core/server/usageLimits";

export const DEFAULT_KINOCODE_USAGE_URL = "https://api.kinocode.jp/api/oauth/k3/ai-runner/usage";

const KinocodeUsageApiResponse = Schema.Struct({
  plan: Schema.String,
  unlimited: Schema.Boolean,
  monthly: Schema.Struct({
    used_tokens: Schema.Number,
    reserved_tokens: Schema.Number,
    limit_tokens: Schema.NullOr(Schema.Number),
    remaining_tokens: Schema.NullOr(Schema.Number),
    window_start: Schema.String,
    window_end: Schema.String,
  }),
});

export function formatCompactTokenCount(tokens: number): string {
  const safe = Math.max(0, Math.round(tokens));
  if (safe >= 1_000_000) {
    const m = safe / 1_000_000;
    return `${m >= 100 ? Math.round(m) : Number(m.toFixed(1))}M`;
  }
  if (safe >= 1_000) {
    const k = safe / 1_000;
    return `${k >= 100 ? Math.round(k) : Number(k.toFixed(1))}K`;
  }
  return String(safe);
}

export function isKinocodeApiService(
  apiService: { readonly id?: string; readonly baseUrl?: string } | undefined,
): boolean {
  if (!apiService) return false;
  if (apiService.id === "kinocode") return true;
  if (typeof apiService.baseUrl === "string") {
    try {
      return new URL(apiService.baseUrl).hostname === "ai-runner.kinocode.jp";
    } catch {
      return false;
    }
  }
  return false;
}

export const readKinocodeUsageLimits = Effect.fn("readKinocodeUsageLimits")(function* (input: {
  readonly enabled: boolean;
  readonly apiKey: string | undefined;
  readonly url?: string;
}) {
  const checkedAt = DateTime.formatIso(yield* DateTime.now);
  const apiKey = input.apiKey?.trim();
  if (!input.enabled || !apiKey) {
    return makeUnavailableUsageLimits({ checkedAt, reason: "unsupported" });
  }

  return yield* Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient;
    const response = yield* http.execute(
      HttpClientRequest.get(input.url ?? DEFAULT_KINOCODE_USAGE_URL).pipe(
        HttpClientRequest.setHeader("authorization", `Bearer ${apiKey}`),
        HttpClientRequest.setHeader("accept", "application/json"),
      ),
    );
    if (response.status < 200 || response.status >= 300) {
      return makeUnavailableUsageLimits({ checkedAt, reason: "probeFailed" });
    }
    const decoded = yield* HttpClientResponse.schemaBodyJson(KinocodeUsageApiResponse)(response);
    const usedTotal = Math.max(0, decoded.monthly.used_tokens + decoded.monthly.reserved_tokens);
    const limit = decoded.monthly.limit_tokens;
    const isUnlimited = decoded.unlimited || limit === null;
    const usedPercent = isUnlimited
      ? 0
      : limit <= 0
        ? 100
        : clampPercent((usedTotal / limit) * 100);
    const label = isUnlimited
      ? `Monthly (${formatCompactTokenCount(usedTotal)} tokens · Unlimited)`
      : `Monthly (${formatCompactTokenCount(usedTotal)} / ${formatCompactTokenCount(Math.max(0, limit))} tokens)`;

    const startMs = Date.parse(decoded.monthly.window_start);
    const endMs = Date.parse(decoded.monthly.window_end);
    const windowDurationMins =
      Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs
        ? Math.max(1, Math.round((endMs - startMs) / 60_000))
        : undefined;

    const window: ServerProviderUsageWindow = {
      id: "kinocode_monthly",
      kind: "monthly",
      label,
      usedPercent,
      ...(Number.isFinite(endMs) ? { resetsAt: decoded.monthly.window_end } : {}),
      ...(windowDurationMins !== undefined ? { windowDurationMins } : {}),
    };

    return makeUsageLimits({
      checkedAt,
      windows: [window],
    });
  }).pipe(
    Effect.timeout(Duration.seconds(8)),
    Effect.orElseSucceed(() => makeUnavailableUsageLimits({ checkedAt, reason: "probeFailed" })),
  );
});
