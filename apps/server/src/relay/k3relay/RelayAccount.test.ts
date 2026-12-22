import * as NodeServices from "@effect/platform-node/NodeServices";
import { it as effectIt } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import { pkceChallenge } from "@t3tools/shared/relay";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { expect, it } from "vite-plus/test";

import * as ServerSettingsService from "../../serverSettings.ts";
import { accountForSession, removeIssuedKinocodeApi } from "./RelayAccount.ts";

it("keeps the directory and desktop exchange private to the local administrator", () => {
  const state = {
    directory: { hosts: [], devices: [{ alias: "abcdefghijklmnop", deviceId: null }] },
    desktopCode: { code: "one-time", challenge: "challenge" },
    signedIn: true,
    accountId: "owner",
    signedInAt: 1,
    signInPending: false,
    provider: null,
    availableProviders: [],
    lastError: null,
    requireApproval: true,
    approvalOptOutAt: null,
    pendingDevice: null,
  };
  expect(accountForSession(state, true)).toBe(state);
  const remote = accountForSession(state, false);
  expect(remote.signedIn).toBe(true);
  expect(remote).not.toHaveProperty("directory");
  expect(remote).not.toHaveProperty("desktopCode");
});

effectIt.effect("ログアウトでは自動発行したキーだけを消し、差し替えたキーは残す", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const marker = path.join(yield* fs.makeTempDirectoryScoped(), "issued-api-key");
    const settings = yield* ServerSettingsService.ServerSettingsService;
    const instanceId = ProviderInstanceId.make("api_kinocode");
    const signOutWith = (key: string, issued: string | undefined) =>
      Effect.gen(function* () {
        yield* settings.updateProviderInstance({
          operation: "upsert",
          instanceId,
          instance: {
            driver: ProviderDriverKind.make("opencode"),
            environment: [{ name: "K3_API_SERVICE_KEY", value: key, sensitive: true }],
          },
        });
        if (issued !== undefined) yield* fs.writeFileString(marker, pkceChallenge(issued));
        yield* removeIssuedKinocodeApi(fs, settings, marker);
        return instanceId in (yield* settings.getSettings).providerInstances;
      });

    expect(yield* signOutWith("manual-key", undefined)).toBe(true);
    expect(yield* signOutWith("replaced-key", "issued-key")).toBe(true);
    expect(yield* signOutWith("issued-key", "issued-key")).toBe(false);
    expect(yield* fs.exists(marker)).toBe(false);
  }).pipe(
    Effect.scoped,
    Effect.provide(ServerSettingsService.layerTest().pipe(Layer.provideMerge(NodeServices.layer))),
  ),
);
