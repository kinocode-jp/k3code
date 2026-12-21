import { assert, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { OPENDESIGN_EXTERNAL_USAGE } from "@t3tools/provider-core/server/openDesignUsage";
import { readOpenDesignDaemonUsage, selectOpenDesignWorkspaceId } from "./usage.ts";

const jsonResponse = (
  request: Parameters<typeof HttpClientResponse.fromWeb>[0],
  status: number,
  body: unknown,
) =>
  HttpClientResponse.fromWeb(
    request,
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );

const directoryBody = {
  items: [
    { workspaceId: "ws_live", isDefault: true, lifecycleState: "active", memberStatus: "active" },
  ],
  activeWorkspaceId: null,
};

const preflightBody = {
  preflight: {
    schemaVersion: 1,
    workspaceId: "ws_live",
    generatedAt: "2026-12-21T00:55:26.503Z",
    balanceUsd: "12.5",
    codingPlan: {
      workspaceId: "ws_live",
      eligible: true,
      tier: "pro",
      windows: [
        {
          durationSeconds: 604_800,
          usedCredits: "26307",
          limitCredits: "450000",
          resetsAt: "2026-12-23T20:55:22.870Z",
        },
        { durationSeconds: 18_000, usedCredits: "10", limitCredits: "100" },
      ],
    },
  },
};

it("使用量の読み取り先ワークスペースを決める", () => {
  expect(
    selectOpenDesignWorkspaceId({
      activeWorkspaceId: "ws_active",
      items: [{ workspaceId: "ws_default", isDefault: true }],
    }),
  ).toBe("ws_active");
  expect(
    selectOpenDesignWorkspaceId({
      items: [{ workspaceId: "ws_other" }, { workspaceId: "ws_default", isDefault: true }],
    }),
  ).toBe("ws_default");
  expect(
    selectOpenDesignWorkspaceId({
      items: [
        { workspaceId: "ws_archived", lifecycleState: "archived" },
        { workspaceId: "ws_live", lifecycleState: "active" },
      ],
    }),
  ).toBe("ws_live");
  expect(selectOpenDesignWorkspaceId({ items: [{ nope: true }, { workspaceId: "ws_ok" }] })).toBe(
    "ws_ok",
  );
  expect(selectOpenDesignWorkspaceId({ items: [] })).toBeUndefined();
  expect(selectOpenDesignWorkspaceId({ activeWorkspaceId: "  ", items: [] })).toBeUndefined();
});

it.effect("デーモンの preflight から利用枠と認証状態を組み立てる", () =>
  Effect.gen(function* () {
    const requests: string[] = [];
    const client = HttpClient.make((request) => {
      requests.push(request.url);
      if (request.url.endsWith("/api/workspace/directory")) {
        return Effect.succeed(jsonResponse(request, 200, directoryBody));
      }
      return Effect.succeed(jsonResponse(request, 200, preflightBody));
    });

    const usage = yield* readOpenDesignDaemonUsage("http://127.0.0.1:62465").pipe(
      Effect.provideService(HttpClient.HttpClient, client),
    );

    assert.strictEqual(usage.authStatus, "authenticated");
    assert.strictEqual(usage.workspaceId, "ws_live");
    assert.strictEqual(usage.planLabel, "OpenDesign · Pro · $12.50");
    assert.deepStrictEqual(requests, [
      "http://127.0.0.1:62465/api/workspace/directory",
      "http://127.0.0.1:62465/api/workspace/billing/preflight?workspaceId=ws_live",
    ]);
    assert.strictEqual(usage.limits.unavailable, undefined);
    assert.isString(usage.limits.credentialFingerprint);
    assert.deepStrictEqual(usage.limits.externalUsage, OPENDESIGN_EXTERNAL_USAGE);
    assert.deepStrictEqual(
      usage.limits.windows.map((window) => ({
        id: window.id,
        kind: window.kind,
        label: window.label,
        usedPercent: Math.round(window.usedPercent * 100) / 100,
        resetsAt: window.resetsAt,
        providerIds: window.providerIds,
      })),
      [
        {
          id: "opendesign_18000",
          kind: "session",
          label: "OpenDesign · 5-hour",
          usedPercent: 10,
          resetsAt: undefined,
          providerIds: ["open-design"],
        },
        {
          id: "opendesign_604800",
          kind: "weekly",
          label: "OpenDesign · 7-day",
          usedPercent: 5.85,
          resetsAt: "2026-12-23T20:55:22.870Z",
          providerIds: ["open-design"],
        },
      ],
    );
  }),
);

it.effect("負の残高は $-0.00 ではなく $0.00 と表示する", () =>
  Effect.gen(function* () {
    const client = HttpClient.make((request) =>
      Effect.succeed(
        jsonResponse(
          request,
          200,
          request.url.endsWith("/api/workspace/directory")
            ? directoryBody
            : {
                preflight: {
                  workspaceId: "ws_live",
                  balanceUsd: "-0.0039",
                  codingPlan: {
                    eligible: true,
                    tier: "pro",
                    windows: [{ durationSeconds: 604_800, usedCredits: "1", limitCredits: "100" }],
                  },
                },
              },
        ),
      ),
    );
    const usage = yield* readOpenDesignDaemonUsage("http://127.0.0.1:62465").pipe(
      Effect.provideService(HttpClient.HttpClient, client),
    );
    assert.strictEqual(usage.planLabel, "OpenDesign · Pro · $0.00");
  }),
);

it.effect("古いデーモンで利用枠の API が無いときは取得できない旨を返す", () =>
  Effect.gen(function* () {
    const client = HttpClient.make((request) =>
      Effect.succeed(jsonResponse(request, 404, { error: "not found" })),
    );
    const usage = yield* readOpenDesignDaemonUsage("http://127.0.0.1:62465").pipe(
      Effect.provideService(HttpClient.HttpClient, client),
    );
    assert.strictEqual(usage.authStatus, "unknown");
    assert.isUndefined(usage.workspaceId);
    assert.strictEqual(usage.limits.unavailable?.reason, "probeFailed");
    assert.strictEqual(usage.limits.unavailable?.message, "OpenDesign の利用枠を取得できません。");
    assert.deepStrictEqual(usage.limits.externalUsage, OPENDESIGN_EXTERNAL_USAGE);
  }),
);

it.effect("preflight だけ失敗してもワークスペースが分かれば認証済みとして扱う", () =>
  Effect.gen(function* () {
    const client = HttpClient.make((request) =>
      Effect.succeed(
        jsonResponse(
          request,
          200,
          request.url.endsWith("/api/workspace/directory") ? directoryBody : {},
        ),
      ),
    );
    const usage = yield* readOpenDesignDaemonUsage("http://127.0.0.1:62465").pipe(
      Effect.provideService(HttpClient.HttpClient, client),
    );
    assert.strictEqual(usage.authStatus, "authenticated");
    assert.strictEqual(usage.workspaceId, "ws_live");
    assert.isUndefined(usage.planLabel);
    assert.strictEqual(usage.limits.unavailable?.message, "OpenDesign の利用枠を取得できません。");
  }),
);

it.effect("ワークスペースが無いときは認証済みのまま利用枠を取得できない旨を返す", () =>
  Effect.gen(function* () {
    const client = HttpClient.make((request) =>
      Effect.succeed(jsonResponse(request, 200, { items: [] })),
    );
    const usage = yield* readOpenDesignDaemonUsage("http://127.0.0.1:62465").pipe(
      Effect.provideService(HttpClient.HttpClient, client),
    );
    assert.strictEqual(usage.authStatus, "authenticated");
    assert.strictEqual(usage.limits.unavailable?.message, "OpenDesign の利用枠を取得できません。");
  }),
);

it.effect("デーモンが 401 を返したときは未認証として扱う", () =>
  Effect.gen(function* () {
    const client = HttpClient.make((request) =>
      Effect.succeed(jsonResponse(request, 401, { error: "unauthorized" })),
    );
    const usage = yield* readOpenDesignDaemonUsage("http://127.0.0.1:62465").pipe(
      Effect.provideService(HttpClient.HttpClient, client),
    );
    assert.strictEqual(usage.authStatus, "unauthenticated");
    assert.isUndefined(usage.workspaceId);
    assert.strictEqual(usage.limits.unavailable?.message, "OpenDesign の利用枠を取得できません。");
  }),
);
