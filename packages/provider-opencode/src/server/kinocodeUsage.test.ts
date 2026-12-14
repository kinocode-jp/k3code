import { describe, expect, it } from "@effect/vitest";
import { resolveKinocodeModelWeight, type K3RelayKinocodeModelWeight } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { takeApiServiceKey } from "./apiService.ts";
import {
  formatCompactTokenCount,
  isKinocodeApiService,
  readKinocodeUsageLimits,
} from "./kinocodeUsage.ts";

describe("kinocodeUsage", () => {
  it.effect("extracts K3_API_SERVICE_KEY via takeApiServiceKey and reads monthly limits", () =>
    Effect.gen(function* () {
      let seenAuth = "";
      const fakeHttp = HttpClient.make((request) => {
        seenAuth = request.headers.authorization ?? "";
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            new Response(
              JSON.stringify({
                plan: "pro",
                unlimited: false,
                monthly: {
                  used_tokens: 250_000,
                  reserved_tokens: 50_000,
                  limit_tokens: 1_000_000,
                  remaining_tokens: 700_000,
                  window_start: "2026-12-01T00:00:00Z",
                  window_end: "2027-01-01T00:00:00Z",
                },
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            ),
          ),
        );
      });

      const { key: apiServiceKey, environment: strippedEnv } = takeApiServiceKey({
        PATH: "/usr/bin",
        K3_API_SERVICE_KEY: "kino_test_key_123",
      });
      expect(strippedEnv.K3_API_SERVICE_KEY).toBeUndefined();
      expect(apiServiceKey).toBe("kino_test_key_123");

      const limits = yield* readKinocodeUsageLimits({
        enabled: true,
        apiKey: apiServiceKey,
        url: "https://api.kinocode.jp/api/oauth/k3/ai-runner/usage",
      }).pipe(Effect.provideService(HttpClient.HttpClient, fakeHttp));

      expect(seenAuth).toBe("Bearer kino_test_key_123");
      expect(limits.unavailable).toBeUndefined();
      expect(limits.windows).toHaveLength(1);
      expect(limits.windows[0]?.usedPercent).toBe(30);
      expect(limits.windows[0]?.label).toContain("300K / 1M tokens");
    }),
  );

  it.effect("returns unsupported when apiKey is empty", () =>
    Effect.gen(function* () {
      const fakeHttp = HttpClient.make(() => Effect.die("should not be called"));
      const limits = yield* readKinocodeUsageLimits({ enabled: true, apiKey: "" }).pipe(
        Effect.provideService(HttpClient.HttpClient, fakeHttp),
      );
      expect(limits.unavailable?.reason).toBe("unsupported");
    }),
  );

  it("detects Kinocode API services and formats compact counts", () => {
    expect(isKinocodeApiService({ id: "kinocode" })).toBe(true);
    expect(isKinocodeApiService({ baseUrl: "https://ai-runner.kinocode.jp/v1" })).toBe(true);
    expect(isKinocodeApiService({ id: "other", baseUrl: "https://example.com/v1" })).toBe(false);
    expect(formatCompactTokenCount(950)).toBe("950");
    expect(formatCompactTokenCount(12_500)).toBe("12.5K");
    expect(formatCompactTokenCount(1_250_000)).toBe("1.3M");
  });

  it("prefers longer specific auto key over shorter manual prefix", () => {
    const weights: ReadonlyArray<K3RelayKinocodeModelWeight> = [
      { modelKey: "glm-5-3", weight: 9, note: "", source: "manual", updatedAt: "" },
      { modelKey: "glm-5-3-pro", weight: 30, note: "", source: "auto", updatedAt: "" },
    ];
    expect(resolveKinocodeModelWeight("glm-5-3-pro-20260101", weights, 75).weight).toBe(30);
    expect(resolveKinocodeModelWeight("glm-5-3-mini", weights, 75).weight).toBe(9);
  });
});
