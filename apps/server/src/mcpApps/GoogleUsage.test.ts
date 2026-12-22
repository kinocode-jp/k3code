import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeEvents from "node:events";
import type * as NodeHttp2 from "node:http2";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { vi } from "vite-plus/test";
import { ServerConfig } from "../config.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { ExternalLauncher } from "../process/externalLauncher.ts";
import { workspace } from "./GoogleWorkspace.ts";
import { expect, it } from "@effect/vitest";
import { GoogleUsageRequest } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import {
  buildProcessQueryWire,
  buildUserStatusRequest,
  decodeGeminiSubscriptionTier,
  decodeGeminiUsageInfo,
  decodeProcessQueryFrame,
  detectImageInfo,
  encodeLengthDelimited,
  encodeVarintField,
  frameGrpcMessage,
  gemini,
  geminiTool,
  GrpcFrameReader,
  normalizePublicYouTubeUrl,
  parseGeminiOAuthClientJson,
  validateGeneratedImageUrl,
} from "./GoogleGemini.ts";
import { renderGoogleOAuthHtml, resolveOAuthLocale } from "./googleOAuthHtml.ts";
import { creditRows } from "./googleCredits.ts";

it("付与時の金額を残高と取り違えず、ゼロと取得不能を区別する", () => {
  expect(
    creditRows([
      ["Credit name", "Original value", "End date"],
      ["Promo", "$50", "Dec"],
    ]),
  ).toEqual([]);
  expect(
    creditRows([
      ["Credit name", "Original value", "End date", "Remaining value", "Scope"],
      ["Promo", "$50", "Dec", "$0", "AI"],
    ]),
  ).toEqual([{ label: "Promo", remaining: "$0", scope: "AI", until: "Dec", status: "" }]);
});

function encodeFloat32Field(fieldNumber: number, value: number): Buffer {
  const buf = Buffer.alloc(4);
  buf.writeFloatLE(value, 0);
  return Buffer.concat([Buffer.from([(fieldNumber << 3) | 5]), buf]);
}

function createMockHttp2Connector(responses: Readonly<Record<string, Buffer>>) {
  return () => {
    const session = new NodeEvents.EventEmitter() as NodeHttp2.ClientHttp2Session &
      NodeEvents.EventEmitter;
    session.destroy = vi.fn();
    session.request = ((headers: NodeHttp2.OutgoingHttpHeaders) => {
      const stream = new NodeEvents.EventEmitter() as NodeHttp2.ClientHttp2Stream &
        NodeEvents.EventEmitter;
      const rpcPath = String(headers[":path"] ?? "");
      stream.close = vi.fn();
      stream.end = (() => {
        queueMicrotask(() => {
          const payload = responses[rpcPath];
          if (!payload) {
            stream.emit("response", { ":status": 200, "grpc-status": "5" });
            stream.emit("end");
            return;
          }
          const framed = frameGrpcMessage(payload);
          stream.emit("response", { ":status": 200 });
          stream.emit("data", framed.subarray(0, 3));
          stream.emit("data", framed.subarray(3));
          stream.emit("trailers", { "grpc-status": "0" });
          stream.emit("end");
        });
        return stream;
      }) as NodeHttp2.ClientHttp2Stream["end"];
      return stream;
    }) as NodeHttp2.ClientHttp2Session["request"];
    return session;
  };
}

it("OAuth 完了画面の Accept-Language を 11 言語へ解決し、多言語 HTML を生成する", () => {
  expect(resolveOAuthLocale("ja-JP,ja;q=0.9,en-US;q=0.8")).toBe("ja");
  expect(resolveOAuthLocale("fr;q=0.5, ko-KR;q=0.9")).toBe("ko");
  expect(resolveOAuthLocale("zh-HK,zh;q=0.9")).toBe("zh");
  expect(resolveOAuthLocale("pt-BR,pt;q=0.8")).toBe("pt-BR");
  expect(resolveOAuthLocale("it-IT")).toBe("en");
  expect(resolveOAuthLocale(undefined)).toBe("en");

  const jaHtml = renderGoogleOAuthHtml("success", "ja-JP");
  expect(jaHtml).toContain('<html lang="ja">');
  expect(jaHtml).toContain("Google サインインが完了しました");
  expect(jaHtml).not.toContain("zh-HK");

  const enDeclined = renderGoogleOAuthHtml("declined", "en-US");
  expect(enDeclined).toContain('<html lang="en">');
  expect(enDeclined).toContain("Google sign-in was not completed");
});

it("Gemini の Protobuf クォータ・契約ティア・gRPC フレームを正確にデコードする", () => {
  const ts = encodeVarintField(1, 1_760_000_000);
  const rowWithPct = Buffer.concat([
    encodeLengthDelimited(1, ts),
    encodeFloat32Field(2, 0.62),
    encodeLengthDelimited(3, Buffer.from("Weekly", "utf8")),
  ]);
  const rowWithoutPct = encodeLengthDelimited(3, Buffer.from("Daily", "utf8"));
  const group = Buffer.concat([
    encodeVarintField(1, 1),
    encodeLengthDelimited(2, rowWithPct),
    encodeLengthDelimited(2, rowWithoutPct),
  ]);
  const usagePayload = encodeLengthDelimited(3, group);

  expect(decodeGeminiUsageInfo(usagePayload)).toEqual([
    {
      label: "Weekly",
      remaining: "38%",
      until: "2025-10-09T08:53:20.000Z",
      scope: "",
      status: "",
    },
    { label: "Daily", remaining: "N/A", until: "", scope: "", status: "" },
  ]);

  const invalidPctRow = encodeLengthDelimited(
    3,
    encodeLengthDelimited(2, encodeFloat32Field(2, 1.5)),
  );
  expect(() => decodeGeminiUsageInfo(invalidPctRow)).toThrow();

  expect(decodeGeminiSubscriptionTier(encodeVarintField(21, 2))).toBe("AI Pro");
  expect(decodeGeminiSubscriptionTier(encodeVarintField(21, 1))).toBe("Free");
  expect(decodeGeminiSubscriptionTier(Buffer.alloc(0))).toBe("");
  expect(buildUserStatusRequest().length).toBeGreaterThan(0);

  const framed = frameGrpcMessage(Buffer.from("hello", "utf8"));
  const reader = new GrpcFrameReader();
  expect(reader.push(framed.subarray(0, 2))).toEqual([]);
  expect(reader.push(framed.subarray(2, 7))).toEqual([]);
  expect(reader.push(framed.subarray(7))).toEqual([Buffer.from("hello", "utf8")]);
  expect(() => reader.finish()).not.toThrow();

  expect(
    parseGeminiOAuthClientJson(
      JSON.stringify({ installed: { client_id: "id-1", client_secret: "sec-1" } }),
    ),
  ).toEqual({ clientId: "id-1", clientSecret: "sec-1" });
  expect(parseGeminiOAuthClientJson(JSON.stringify({ clientId: "id-2" }))).toEqual({
    clientId: "id-2",
    clientSecret: "",
  });
  expect(parseGeminiOAuthClientJson("not-json")).toBeNull();

  const wire = buildProcessQueryWire({
    userText: "hello gemini",
    modeCategory: 3,
    thinkingLevel: 2,
    smartModelSelection: false,
    allowNativeTools: true,
    imageGeneration: false,
    clientInstanceId: "00000000-0000-0000-0000-000000000001",
  });
  const wireReader = new GrpcFrameReader();
  expect(wireReader.push(wire)).toHaveLength(3);
  expect(() => wireReader.finish()).not.toThrow();

  expect(normalizePublicYouTubeUrl("https://youtu.be/dQw4w9WgXcQ")).toBe(
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  );
  expect(normalizePublicYouTubeUrl("https://www.youtube.com/shorts/dQw4w9WgXcQ")).toBe(
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  );
  expect(normalizePublicYouTubeUrl("https://evil.example/watch?v=dQw4w9WgXcQ")).toBeNull();

  expect(
    validateGeneratedImageUrl("https://lh3.googleusercontent.com/gg-dl/AbCdEfGhIjKlMnOpQrStUvWx"),
  ).toBe("https://lh3.googleusercontent.com/gg-dl/AbCdEfGhIjKlMnOpQrStUvWx=s0");
  expect(
    validateGeneratedImageUrl("https://evil.example/gg-dl/AbCdEfGhIjKlMnOpQrStUvWx"),
  ).toBeNull();

  const samplePng = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(samplePng, 0);
  samplePng.writeUInt32BE(640, 16);
  samplePng.writeUInt32BE(480, 20);
  expect(detectImageInfo(samplePng)).toEqual({
    mimeType: "image/png",
    extension: "png",
    width: 640,
    height: 480,
  });

  const sourceWebAction = encodeLengthDelimited(
    1,
    Buffer.from("https://example.com/article", "utf8"),
  );
  const unsafeWebAction = encodeLengthDelimited(1, Buffer.from("http://127.0.0.1/secret", "utf8"));
  const safeSource = Buffer.concat([
    encodeLengthDelimited(5, Buffer.from("Example Article", "utf8")),
    encodeLengthDelimited(8, sourceWebAction),
  ]);
  const unsafeSource = Buffer.concat([
    encodeLengthDelimited(5, Buffer.from("Local", "utf8")),
    encodeLengthDelimited(8, unsafeWebAction),
  ]);
  const generatedImgNode = encodeLengthDelimited(
    1,
    encodeLengthDelimited(
      21,
      encodeLengthDelimited(
        1,
        encodeLengthDelimited(
          1,
          Buffer.from("https://lh3.googleusercontent.com/gg-dl/AbCdEfGhIjKlMnOpQrStUvWx", "utf8"),
        ),
      ),
    ),
  );
  const modelMsg = Buffer.concat([
    encodeLengthDelimited(2, encodeLengthDelimited(1, Buffer.from("Answer text", "utf8"))),
    encodeLengthDelimited(5, generatedImgNode),
    encodeLengthDelimited(14, safeSource),
    encodeLengthDelimited(14, unsafeSource),
  ]);
  const innerResp = Buffer.concat([
    encodeLengthDelimited(1, modelMsg),
    encodeVarintField(9, 1),
    encodeLengthDelimited(52, Buffer.from("Gemini Pro", "utf8")),
  ]);
  const outerFrame = encodeLengthDelimited(1003, encodeLengthDelimited(1, innerResp));
  expect(decodeProcessQueryFrame(outerFrame)).toEqual({
    text: "Answer text",
    model: "Gemini Pro",
    completed: true,
    sources: [{ title: "Example Article", url: "https://example.com/article" }],
    generatedImageUrls: ["https://lh3.googleusercontent.com/gg-dl/AbCdEfGhIjKlMnOpQrStUvWx"],
  });
});

it.effect("Gemini Web は最小スコープで自前 OAuth 接続・残高照会・切断を行える", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const config = yield* ServerConfig;
    const originalFetch = globalThis.fetch;
    const launcher = Layer.succeed(ExternalLauncher, {
      resolveAvailableEditors: () => Effect.succeed([]),
      resolveSettledAvailableEditors: () => Effect.succeed([]),
      resolveFileManagerRevealKind: () => Effect.undefined,
      resolveSettledFileManagerRevealKind: () => Effect.undefined,
      launchEditor: () => Effect.die("エディターは使用しません"),
      launchBrowser: (href) =>
        Effect.promise(async () => {
          const authUrl = new URL(href);
          expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");
          expect(authUrl.searchParams.get("scope")).toBe(
            "https://www.googleapis.com/auth/flexible-api",
          );
          expect(authUrl.searchParams.get("login_hint")).toBe("user@example.com");
          const callbackUrl = new URL(authUrl.searchParams.get("redirect_uri") ?? "");
          expect(callbackUrl.hostname).toBe("localhost");
          callbackUrl.searchParams.set("code", "auth-code-1");
          callbackUrl.searchParams.set("state", authUrl.searchParams.get("state") ?? "");
          // oxlint-disable-next-line effecttsgo/global-fetch-in-effect -- ローカル OAuth コールバックの応答 HTML を実 HTTP で検証する。
          const res = await originalFetch(callbackUrl, {
            headers: { "Accept-Language": "ja-JP,ja;q=0.9" },
          });
          expect(res.status).toBe(200);
          expect(res.headers.get("content-type")).toContain("text/html");
          expect(await res.text()).toContain("Google サインインが完了しました");
        }),
    });
    const runGemini = (...args: Parameters<typeof gemini>) =>
      gemini(...args).pipe(Effect.provide(launcher));

    expect(yield* runGemini({ action: "gemini" })).toEqual({ kind: "error", reason: "missing" });
    yield* fs.writeFileString(
      path.join(config.secretsDir, "google-oauth.json"),
      JSON.stringify({ installed: { client_id: "shared", client_secret: "test" } }),
    );
    // 共通クライアントは残量確認に使えないので、専用クライアントがなければ未設定のまま。
    expect(yield* runGemini({ action: "geminiStatus" })).toMatchObject({
      configured: false,
      signedIn: false,
    });

    expect(yield* runGemini({ action: "saveGeminiClient", clientJson: "not-json" })).toEqual({
      kind: "error",
      reason: "invalid",
    });
    expect(
      yield* runGemini({
        action: "saveGeminiClient",
        clientJson: JSON.stringify({ installed: { client_id: "gemini-test-id" } }),
      }),
    ).toEqual({ kind: "error", reason: "invalid" });
    expect(
      yield* runGemini({
        action: "saveGeminiClient",
        clientJson: `\uFEFF${JSON.stringify({
          installed: { client_id: "gemini-test-id", client_secret: "gemini-sec" },
        })}`,
      }),
    ).toMatchObject({ kind: "geminiStatus", configured: true });

    yield* fs.writeFileString(
      path.join(config.secretsDir, "gemini-oauth.json"),
      JSON.stringify({ installed: { client_id: "gemini-test-id", client_secret: "gemini-sec" } }),
    );
    expect(yield* runGemini({ action: "gemini" })).toEqual({ kind: "error", reason: "auth" });

    const samplePng = Buffer.alloc(24);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(samplePng, 0);
    samplePng.writeUInt32BE(512, 16);
    samplePng.writeUInt32BE(512, 20);
    const generatedImageUrl = "https://lh3.googleusercontent.com/gg-dl/AbCdEfGhIjKlMnOpQrStUvWx";

    const requestedRefreshScopes: string[] = [];
    using _mockFetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      const target = String(url);
      if (target === `${generatedImageUrl}=s0`) {
        return new Response(samplePng, {
          status: 200,
          headers: { "content-type": "image/png" },
        });
      }
      expect(target).toBe("https://www.googleapis.com/oauth2/v4/token");
      const body =
        init?.body instanceof URLSearchParams
          ? init.body
          : new URLSearchParams(String(init?.body ?? ""));
      if (body.get("grant_type") === "authorization_code") {
        return Response.json({
          access_token: "initial-access",
          refresh_token: "stored-refresh",
          expires_in: 3600,
        });
      }
      if (body.get("grant_type") === "refresh_token") {
        requestedRefreshScopes.push(body.get("scope") ?? "");
        return Response.json({
          access_token: "scoped-access",
          expires_in: 3600,
        });
      }
      throw new Error("予期しないトークン要求");
    });

    const usageRow = Buffer.concat([
      encodeFloat32Field(2, 0.25),
      encodeLengthDelimited(3, Buffer.from("Pro", "utf8")),
    ]);
    const processQueryResponse = encodeLengthDelimited(
      1003,
      encodeLengthDelimited(
        1,
        Buffer.concat([
          encodeLengthDelimited(
            1,
            Buffer.concat([
              encodeLengthDelimited(
                2,
                encodeLengthDelimited(1, Buffer.from("Gemini reply", "utf8")),
              ),
              encodeLengthDelimited(
                5,
                encodeLengthDelimited(
                  1,
                  encodeLengthDelimited(
                    21,
                    encodeLengthDelimited(
                      1,
                      encodeLengthDelimited(1, Buffer.from(generatedImageUrl, "utf8")),
                    ),
                  ),
                ),
              ),
              encodeLengthDelimited(
                14,
                Buffer.concat([
                  encodeLengthDelimited(5, Buffer.from("Docs", "utf8")),
                  encodeLengthDelimited(
                    8,
                    encodeLengthDelimited(1, Buffer.from("https://example.com/docs", "utf8")),
                  ),
                ]),
              ),
            ]),
          ),
          encodeVarintField(9, 1),
          encodeLengthDelimited(52, Buffer.from("Gemini Pro", "utf8")),
        ]),
      ),
    );
    const connect = createMockHttp2Connector({
      "/assistant.mobile.robin.RobinService/GetUsageInfo": encodeLengthDelimited(
        3,
        encodeLengthDelimited(2, usageRow),
      ),
      "/assistant.mobile.robin.RobinService/GetUserStatus": encodeVarintField(21, 2),
      "/assistant.mobile.robin.RobinService/ProcessQuery": processQueryResponse,
    });

    const connected = yield* runGemini(
      { action: "connectGemini", email: "user@example.com" },
      { connect },
    );
    expect(connected).toEqual({
      kind: "balances",
      account: "AI Pro",
      rows: [{ label: "Pro", remaining: "75%", until: "", scope: "", status: "" }],
    });
    expect(requestedRefreshScopes).toEqual([
      "https://www.googleapis.com/auth/assistant https://www.googleapis.com/auth/gemini",
    ]);

    const profile = path.join(config.stateDir, "gemini-chat-browser");
    yield* fs.makeDirectory(profile, { recursive: true });
    yield* fs.writeFileString(path.join(profile, "k3-chat-enabled"), "1");
    expect(
      yield* runGemini({
        action: "geminiTool",
        operation: { op: "ask", prompt: "hello", chat: true },
      }),
    ).toEqual({ kind: "error", reason: "permission" });
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    const unreadable = Effect.provideService(ServerSecretStore.ServerSecretStore, {
      ...secrets,
      get: () =>
        Effect.fail(
          new ServerSecretStore.SecretStoreReadError({ resource: "token", cause: "denied" }),
        ),
    });
    expect(yield* runGemini({ action: "geminiStatus" }).pipe(unreadable)).toMatchObject({
      chat: true,
    });
    expect(yield* runGemini({ action: "forgetGeminiChat" }).pipe(unreadable)).toEqual({
      kind: "done",
    });
    expect(yield* fs.exists(profile)).toBe(false);

    const cached = yield* runGemini({ action: "gemini" }, { connect });
    expect(cached).toEqual(connected);

    // 初期状態ではエージェント利用は拒否される
    expect(
      yield* geminiTool({ op: "ask", prompt: "hello" }, { connect }).pipe(Effect.provide(launcher)),
    ).toEqual({ kind: "error", reason: "permission" });

    // エージェント許可 ON（YouTube はまだ OFF）
    expect(yield* runGemini({ action: "updateGeminiAccess", agent: true, youtube: false })).toEqual(
      {
        kind: "geminiStatus",
        configured: true,
        signedIn: true,
        agent: true,
        youtube: false,
      },
    );
    expect(
      yield* geminiTool({ op: "ask", prompt: "hello" }, { connect }).pipe(Effect.provide(launcher)),
    ).toEqual({ kind: "gemini", text: "Gemini reply", model: "Gemini Pro" });
    expect(
      yield* geminiTool({ op: "ask", prompt: "hello", chat: true }).pipe(Effect.provide(launcher)),
    ).toEqual({ kind: "error", reason: "permission" });
    for (const action of ["connectGeminiChat", "forgetGeminiChat"] as const) {
      expect(yield* runGemini({ action }, { agent: true })).toEqual({
        kind: "error",
        reason: "permission",
      });
    }
    expect(
      yield* geminiTool({ op: "search", query: "K3 Code" }, { connect }).pipe(
        Effect.provide(launcher),
      ),
    ).toEqual({
      kind: "gemini",
      text: "Gemini reply",
      model: "Gemini Pro",
      sources: [{ title: "Docs", url: "https://example.com/docs" }],
    });
    expect(
      yield* geminiTool({ op: "youtube", url: "https://youtu.be/dQw4w9WgXcQ" }, { connect }).pipe(
        Effect.provide(launcher),
      ),
    ).toEqual({ kind: "error", reason: "permission" });

    // YouTube オプトイン ON + 画像生成保存確認
    expect(yield* runGemini({ action: "updateGeminiAccess", agent: true, youtube: true })).toEqual({
      kind: "geminiStatus",
      configured: true,
      signedIn: true,
      agent: true,
      youtube: true,
    });
    expect(
      yield* geminiTool({ op: "youtube", url: "https://youtu.be/dQw4w9WgXcQ" }, { connect }).pipe(
        Effect.provide(launcher),
      ),
    ).toEqual({
      kind: "gemini",
      text: "Gemini reply",
      model: "Gemini Pro",
      sources: [{ title: "Docs", url: "https://example.com/docs" }],
    });
    const generated = yield* geminiTool(
      { op: "generateImage", prompt: "a cat", aspectRatio: "1:1" },
      { connect },
    ).pipe(Effect.provide(launcher));
    expect(generated).toMatchObject({
      kind: "gemini",
      model: "Gemini Pro",
      images: [{ mimeType: "image/png", width: 512, height: 512 }],
    });
    if (generated.kind === "gemini" && generated.images?.[0]) {
      expect(yield* fs.exists(generated.images[0].path)).toBe(true);
    }

    // 相対パスは入力・出力とも拒否される
    expect(
      yield* geminiTool(
        { op: "generateImage", prompt: "a cat", outputPath: "relative.png" },
        { connect },
      ).pipe(Effect.provide(launcher)),
    ).toEqual({ kind: "error", reason: "failed" });
    expect(
      yield* geminiTool(
        { op: "ask", prompt: "check", imagePaths: ["relative.png"] },
        { connect },
      ).pipe(Effect.provide(launcher)),
    ).toEqual({ kind: "error", reason: "failed" });

    // 生成コミット後のダウンロード 401 再試行失敗で画像生成 RPC を再実行しない
    let processQueryCalls = 0;
    const countingConnect: typeof connect = () => {
      const session = connect();
      const origRequest = session.request.bind(session);
      session.request = ((
        headers?: NodeHttp2.OutgoingHttpHeaders,
        options?: NodeHttp2.ClientSessionRequestOptions,
      ) => {
        if (
          headers &&
          !Array.isArray(headers) &&
          String(headers[":path"] ?? "") === "/assistant.mobile.robin.RobinService/ProcessQuery"
        ) {
          processQueryCalls += 1;
        }
        return origRequest(headers, options);
      }) as typeof session.request;
      return session;
    };
    using _failDownloadFetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url, init) => {
        if (String(url) === `${generatedImageUrl}=s0`) {
          return new Response(null, { status: 401 });
        }
        const body =
          init?.body instanceof URLSearchParams
            ? init.body
            : new URLSearchParams(String(init?.body ?? ""));
        if (body.get("grant_type") === "refresh_token") {
          return Response.json({ access_token: "refreshed-access", expires_in: 3600 });
        }
        throw new Error("予期しないトークン要求");
      });
    expect(
      yield* geminiTool(
        { op: "generateImage", prompt: "no replay" },
        { connect: countingConnect },
      ).pipe(Effect.provide(launcher)),
    ).toEqual({ kind: "error", reason: "unavailable" });
    expect(processQueryCalls).toBe(1);

    expect(yield* runGemini({ action: "forgetGemini" }, { connect })).toEqual({ kind: "done" });
    expect(yield* runGemini({ action: "gemini" }, { connect })).toEqual({
      kind: "error",
      reason: "auth",
    });
  }).pipe(
    Effect.provide(
      ServerSecretStore.layer.pipe(
        Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "k3-gemini-test-" })),
        Layer.provideMerge(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
      ),
    ),
  ),
);

it("API 変更のプロジェクトとサービスを単一の識別子に制限する", () => {
  const valid = Schema.is(GoogleUsageRequest);
  const request = {
    action: "disable",
    project: "sample-project",
    service: "compute.googleapis.com",
  };
  expect(valid(request)).toBe(true);
  expect(valid({ ...request, project: "--quiet" })).toBe(false);
  expect(valid({ ...request, service: "compute.googleapis.com --force" })).toBe(false);
});

it.effect("Google が許可した範囲だけを保存し、エージェントへの共有と切断を適用する", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const config = yield* ServerConfig;
    yield* fs.writeFileString(
      path.join(config.secretsDir, "google-oauth.json"),
      JSON.stringify({ installed: { client_id: "test", client_secret: "test" } }),
    );
    const original = globalThis.fetch;
    const launcher = Layer.succeed(ExternalLauncher, {
      resolveAvailableEditors: () => Effect.succeed([]),
      resolveSettledAvailableEditors: () => Effect.succeed([]),
      resolveFileManagerRevealKind: () => Effect.undefined,
      resolveSettledFileManagerRevealKind: () => Effect.undefined,
      launchEditor: () => Effect.die("エディターは使用しません"),
      launchBrowser: (href) =>
        Effect.promise(async () => {
          const params = new URL(href).searchParams;
          expect(params.get("code_challenge_method")).toBe("S256");
          const target = new URL(params.get("redirect_uri") ?? "");
          expect(target.hostname).toBe("127.0.0.1");
          target.searchParams.set("code", "test-code");
          // oxlint-disable-next-line effecttsgo/global-fetch-in-effect -- Google の応答を模擬しながら、ローカルのコールバックだけを実際に呼び出す。
          expect((await original(target)).status).toBe(404);
          target.searchParams.set("state", params.get("state") ?? "");
          // oxlint-disable-next-line effecttsgo/global-fetch-in-effect -- Google の応答を模擬しながら、ローカルのコールバックだけを実際に呼び出す。
          expect((await original(target)).status).toBe(200);
        }),
    });
    using mock = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (String(url) === "https://oauth2.googleapis.com/token")
        return Response.json({
          access_token: "test-access",
          refresh_token: "test-refresh",
          scope: "openid email https://www.googleapis.com/auth/drive",
        });
      if (String(url) === "https://openidconnect.googleapis.com/v1/userinfo")
        return Response.json({ email: "test@example.com", sub: "123", email_verified: true });
      if (String(url).startsWith("https://www.googleapis.com/drive/v3/files?"))
        return Response.json({ files: [{ id: "id", name: "test.txt" }] });
      if (String(url).startsWith("https://www.googleapis.com/drive/v3/about?"))
        return Response.json({ storageQuota: { usage: "10" } });
      throw new Error("予期しない接続先");
    });
    const run = (...args: Parameters<typeof workspace>) =>
      workspace(...args).pipe(Effect.provide(launcher));
    const connect = {
      action: "connectWorkspace",
      services: ["drive", "gmail"],
      agent: false,
    } as const;
    const data = yield* run(connect);
    expect(data).toEqual({
      kind: "accounts",
      configured: true,
      accounts: [{ id: "123", email: "test@example.com", agent: false, services: ["drive"] }],
    });
    const request = {
      action: "workspace",
      account: "123",
      operation: { op: "drive", query: "" },
    } as const;
    expect(yield* run(request, true)).toEqual({ kind: "error", reason: "permission" });
    expect(yield* run({ ...request, operation: { op: "gmail", query: "" } })).toEqual({
      kind: "error",
      reason: "permission",
    });
    expect(mock).toHaveBeenCalledTimes(2);
    yield* run({ ...connect, agent: true });
    expect(yield* run(request, true)).toMatchObject({
      kind: "workspace",
      used: "10",
      items: [{ title: "test.txt" }],
    });
    yield* run({ action: "forgetWorkspace", account: "123" });
    expect(yield* run(request, true)).toEqual({ kind: "error", reason: "permission" });
  }).pipe(
    Effect.provide(
      ServerSecretStore.layer.pipe(
        Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "k3-workspace-test-" })),
        Layer.provideMerge(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
      ),
    ),
  ),
);
