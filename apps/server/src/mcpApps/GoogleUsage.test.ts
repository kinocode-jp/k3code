import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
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
