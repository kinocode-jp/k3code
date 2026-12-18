import { it as effectIt } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { describe, expect, it } from "vite-plus/test";

import {
  apiServiceConfigContent,
  apiServiceModel,
  apiServiceStartEnvironment,
  isAllowedApiServiceUrl,
  parseApiServiceModels,
  takeApiServiceKey,
  withinEnvironmentLimit,
} from "./apiService.ts";
import {
  resolveOpenCode2NpmPackage,
  withManagedOpenCode2FallbackPath,
  withManagedOpenCode2Path,
} from "./managedOpenCode2.ts";

describe("parseApiServiceModels", () => {
  it("サービスごとに違う上限と対応機能の項目を読む", () => {
    const models = parseApiServiceModels({
      data: [
        {
          id: "od",
          context_limit: 1_000_000,
          output_budget: 32_000,
          architecture: { input_modalities: ["text", "image"] },
        },
        { id: "mistral", max_context_length: 256_000, capabilities: { vision: true } },
        {
          id: "router",
          context_length: 64_000,
          top_provider: { max_completion_tokens: 4_000 },
          supported_parameters: ["temperature"],
        },
        { id: "plain" },
      ],
    });
    expect(models).toEqual([
      apiServiceModel("od", { context: 1_000_000, output: 32_000, vision: true }),
      apiServiceModel("mistral", { context: 256_000, vision: true }),
      apiServiceModel("router", { context: 64_000, output: 4_000, tools: false }),
      apiServiceModel("plain"),
    ]);
  });

  it("会話に使えないモデルと壊れた行は除く", () => {
    expect(
      parseApiServiceModels([
        { id: "text-embedding-3" },
        { id: "ocr", capabilities: { completion_chat: false } },
        { id: "painter", architecture: { output_modalities: ["image"] } },
        { name: "no-id" },
        null,
      ]),
    ).toEqual([]);
    expect(parseApiServiceModels({ error: "unauthorized" })).toEqual([]);
  });

  it("別名で重なる行は 1 つにまとめ、-latest の名前を残す", () => {
    const group = ["medium-2604", "medium-latest", "medium"];
    const rows = group.map((id) => ({ id, aliases: group.filter((other) => other !== id) }));
    const models = parseApiServiceModels([
      ...rows,
      { id: "large-2512", aliases: [] },
      // 別名が片方にしか書かれていなくても、同じモデルとみなす。
      { id: "small-2603" },
      { id: "small-latest", aliases: ["small-2603"] },
    ]);
    expect(models.map((model) => model.id)).toEqual([
      "medium-latest",
      "large-2512",
      "small-latest",
    ]);
  });
});

describe("apiServiceConfigContent", () => {
  it("中継へ向け、このサービスだけを使わせる", () => {
    const config = JSON.parse(
      apiServiceConfigContent({
        name: "Example",
        relay: { url: "http://127.0.0.1:1", token: "pass" },
        models: [apiServiceModel("m1")],
      }),
    );
    expect(config.providers["k3-api"].settings).toEqual({
      baseURL: "http://127.0.0.1:1",
      apiKey: "pass",
    });
    expect(Object.keys(config.providers["k3-api"].models)).toEqual(["m1"]);
    expect(config.policies).toEqual([
      { action: "provider.use", resource: "*", effect: "deny" },
      { action: "provider.use", resource: "k3-api", effect: "allow" },
    ]);
  });
});

describe("isAllowedApiServiceUrl", () => {
  it("https と手元の http だけを許す", () => {
    expect(isAllowedApiServiceUrl("https://api.example.com/v1")).toBe(true);
    expect(isAllowedApiServiceUrl("http://127.0.0.1:1234/v1")).toBe(true);
    expect(isAllowedApiServiceUrl("http://api.example.com/v1")).toBe(false);
    expect(isAllowedApiServiceUrl("not a url")).toBe(false);
  });
});

describe("apiServiceStartEnvironment", () => {
  const relay = { url: "http://127.0.0.1:1", token: "pass" };
  const start = (input: {
    readonly status: number;
    readonly customModels?: ReadonlyArray<string>;
    readonly baseUrl?: string;
    readonly requests?: string[];
    readonly listed?: ReadonlyArray<string>;
  }) =>
    apiServiceStartEnvironment({
      service: { name: "Example", baseUrl: input.baseUrl ?? "https://api.example.com/v1" },
      customModels: input.customModels ?? [],
      key: "secret",
      relay,
      environment: {},
    }).pipe(
      Effect.map((environment) =>
        Object.keys(JSON.parse(environment.OPENCODE_CONFIG_CONTENT!).providers["k3-api"].models),
      ),
      Effect.mapError((error) => error.detail),
      Effect.result,
      Effect.provideService(
        HttpClient.HttpClient,
        HttpClient.make((request) => {
          input.requests?.push(request.url);
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              new Response(
                JSON.stringify({ data: (input.listed ?? ["listed"]).map((id) => ({ id })) }),
                { status: input.status },
              ),
            ),
          );
        }),
      ),
    );

  effectIt.effect("キノコードでは固定候補のうち利用できるモデルだけを使う", () =>
    Effect.gen(function* () {
      const service = {
        status: 200,
        baseUrl: "https://ai-runner.kinocode.jp/v1",
        customModels: ["mine", "k3-api/gpt-6.1-sol"],
      };
      const listed = [
        "gpt-6.1-sol",
        "gpt-6.2-sol",
        "new-model",
        "gpt-6.3-astra",
        "gpt-6-luna",
        "gpt-5.6-luna",
        "claude-sonnet-5-5-low",
        "claude-sonnet-5-5",
        "claude-haiku-5-5",
        "claude-opus-5.5",
        "command-code/moonshotai/kimi-k3",
        "gemini-4-carbon-low",
        "gemini-4-neon-low",
        "gemini-4-hydrogen-low",
        "deepseek-v4-1-flash-1017",
        "deepseek-v4.1-flash",
        "z-ai/glm-5.3-flash",
        "qwen/qwen3.8-max",
        "xai/grok-4.6",
      ];
      expect(yield* start({ ...service, listed })).toMatchObject({
        success: [
          "gpt-6.3-astra",
          "gpt-6.2-sol",
          "gpt-6-luna",
          "claude-sonnet-5-5",
          "claude-haiku-5-5",
          "claude-opus-5.5",
          "gemini-4-carbon-low",
          "gemini-4-neon-low",
          "gemini-4-hydrogen-low",
          "deepseek-v4.1-flash",
        ],
      });
      expect(yield* start({ ...service, listed: ["gpt-6.2-sol"] })).toMatchObject({
        success: ["gpt-6.2-sol"],
      });
      expect(yield* start({ ...service, listed: ["gpt-6.1-sol"] })).toHaveProperty("failure");
      expect(yield* start({ ...service, listed: ["new-model"] })).toHaveProperty("failure");
      expect(yield* start({ status: 200, listed })).toMatchObject({ success: listed });
    }),
  );

  effectIt.effect("起動する OpenCode の環境変数と設定には、キーが入らない", () =>
    apiServiceStartEnvironment({
      service: { name: "Example", baseUrl: "https://api.example.com/v1" },
      customModels: ["mine"],
      key: "secret-key",
      relay,
      environment: { K3_API_SERVICE_KEY: "secret-key", k3_api_service_key: "secret-key" },
    }).pipe(
      Effect.map((environment) => {
        expect(JSON.stringify(environment)).not.toContain("secret-key");
        expect(environment.NO_PROXY).toBe("127.0.0.1");
      }),
      Effect.provideService(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.succeed(HttpClientResponse.fromWeb(request, new Response("{}", { status: 404 }))),
        ),
      ),
    ),
  );

  effectIt.effect("認証に失敗したら起動せず、理由を返す。手で足したモデルがあっても同じ", () =>
    Effect.gen(function* () {
      expect(yield* start({ status: 401, customModels: ["mine"] })).toMatchObject({
        failure: "Example: API キーが認証されませんでした（HTTP 401）。",
      });
    }),
  );

  effectIt.effect("一覧がないサービスは、手で足したモデルだけで動かす", () =>
    Effect.gen(function* () {
      expect(yield* start({ status: 404, customModels: ["mine", "k3-api/other"] })).toMatchObject({
        success: ["mine", "other"],
      });
    }),
  );

  effectIt.effect("一覧も手で足したモデルもなければ起動しない", () =>
    Effect.gen(function* () {
      expect(yield* start({ status: 404 })).toMatchObject({
        failure: "Example: 使えるモデルがありません。モデル名を手で追加してください。",
      });
    }),
  );

  effectIt.effect("許可しない URL にはキーを送らない", () =>
    Effect.gen(function* () {
      const requests: string[] = [];
      expect(
        yield* start({ status: 200, baseUrl: "http://api.example.com/v1", requests }),
      ).toHaveProperty("failure");
      expect(requests).toEqual([]);
    }),
  );
});

describe("takeApiServiceKey", () => {
  it("キーだけを抜き取り、ほかの環境変数は残す", () => {
    expect(takeApiServiceKey({ PATH: "/bin", K3_API_SERVICE_KEY: "secret" })).toEqual({
      key: "secret",
      environment: { PATH: "/bin" },
    });
  });
});

describe("withinEnvironmentLimit", () => {
  it("モデルが多いサービスでも、設定が環境変数の上限を超えない", () => {
    const models = Array.from({ length: 2_000 }, (_, index) =>
      apiServiceModel(`vendor/very-long-model-name-${index}`),
    );
    const kept = withinEnvironmentLimit(models);
    expect(kept.length).toBeGreaterThan(300);
    expect(
      apiServiceConfigContent({
        name: "A",
        relay: { url: "http://127.0.0.1:1", token: "pass" },
        models: kept,
      }).length,
    ).toBeLessThan(128 * 1024);
  });
});

describe("managedOpenCode2", () => {
  it("resolves platform-specific @opencode/cli packages", () => {
    expect(resolveOpenCode2NpmPackage("darwin", "arm64")).toBe("@opencode/cli-darwin-arm64");
    expect(resolveOpenCode2NpmPackage("win32", "x64")).toBe("@opencode/cli-windows-x64");
    expect(resolveOpenCode2NpmPackage("linux", "x64", false)).toBe("@opencode/cli-linux-x64");
    expect(resolveOpenCode2NpmPackage("linux", "x64", true)).toBe("@opencode/cli-linux-x64-musl");
    expect(resolveOpenCode2NpmPackage("freebsd", "x64")).toBeNull();
  });

  it("prepends managed bin directory to PATH without duplicating", () => {
    expect(
      withManagedOpenCode2Path({ PATH: "/usr/bin:/bin" }, "/tools/opencode2/bin", "darwin"),
    ).toEqual({
      PATH: "/tools/opencode2/bin:/usr/bin:/bin",
    });
    expect(
      withManagedOpenCode2Path(
        { Path: "C:\\Windows\\System32" },
        "C:\\k3\\opencode2\\bin",
        "win32",
      ),
    ).toEqual({
      Path: "C:\\k3\\opencode2\\bin;C:\\Windows\\System32",
    });
  });

  it("appends managed bin directory as fallback PATH without overriding user installs", () => {
    expect(
      withManagedOpenCode2FallbackPath({ PATH: "/usr/bin:/bin" }, "/tools/opencode2/bin", "darwin"),
    ).toEqual({
      PATH: "/usr/bin:/bin:/tools/opencode2/bin",
    });
  });
});
