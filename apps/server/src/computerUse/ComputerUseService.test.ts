import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";

import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ComputerUseService from "./ComputerUseService.ts";
import * as ComputerUseToolchain from "./ComputerUseToolchain.ts";

function makeTestLayer(options?: {
  readonly initialInstalled?: boolean;
  readonly initialEnabled?: boolean;
  readonly lockedByPolicy?: boolean;
  readonly onInstall?: () => void;
}) {
  return Effect.gen(function* () {
    const installedRef = yield* Ref.make<
      Option.Option<ComputerUseToolchain.InstalledComputerUseDriver>
    >(
      options?.initialInstalled
        ? Option.some({
            version: "0.73.1",
            binaryPath: "/fake/cua-driver",
            installDir: "/fake",
          })
        : Option.none(),
    );

    const toolchainLayer = Layer.succeed(
      ComputerUseToolchain.ComputerUseToolchain,
      ComputerUseToolchain.ComputerUseToolchain.of({
        targetVersion: "0.73.1",
        resolveAsset: () => ({
          platformKey: "win32-x64",
          filename: "cua-driver.zip",
          url: "https://example.invalid/cua-driver.zip",
          sha256: "abc",
          format: "zip",
          binaryName: "cua-driver.exe",
        }),
        getInstalled: () => Ref.get(installedRef),
        install: () =>
          Effect.gen(function* () {
            options?.onInstall?.();
            const installed = {
              version: "0.73.1",
              binaryPath: "/fake/cua-driver",
              installDir: "/fake",
            };
            yield* Ref.set(installedRef, Option.some(installed));
            return installed;
          }),
        uninstall: () => Ref.set(installedRef, Option.none()),
      }),
    );

    const processRunnerLayer = Layer.succeed(
      ProcessRunner.ProcessRunner,
      ProcessRunner.ProcessRunner.of({
        run: () =>
          Effect.succeed({
            stdout: JSON.stringify({
              ok: true,
              probes: [{ label: "UI Automation", status: "ok", message: "ok" }],
            }),
            stderr: "",
            code: 0 as never,
            timedOut: false,
            stdoutTruncated: false,
            stderrTruncated: false,
            stdoutInvalidUtf8: false,
            stderrInvalidUtf8: false,
          }),
      }),
    );

    return ComputerUseService.layer.pipe(
      Layer.provide(toolchainLayer),
      Layer.provide(processRunnerLayer),
      Layer.provideMerge(
        ServerSettings.layerTest(
          { enableComputerUse: options?.initialEnabled ?? false },
          options?.lockedByPolicy
            ? {
                organization: "Acme Corp",
                lockedSettings: ["enableComputerUse"],
              }
            : undefined,
        ),
      ),
    );
  });
}

describe("ComputerUseService", () => {
  it.effect("guides the agent to call computer_use_request_enable while disabled", () =>
    Effect.gen(function* () {
      const layer = yield* makeTestLayer();
      yield* Effect.gen(function* () {
        const service = yield* ComputerUseService.ComputerUseService;
        const status = yield* service.getMcpStatus({});
        expect(status.enabled).toBe(false);
        expect(status.ready).toBe(false);
        expect(status.guidance).toContain("computer_use_request_enable");

        const callResult = yield* Effect.result(service.callTool({ tool: "list_windows" }));
        expect(callResult._tag).toBe("Failure");
        if (callResult._tag === "Failure") {
          expect(callResult.failure.code).toBe("disabled");
          expect(callResult.failure.message).toContain("computer_use_request_enable");
        }
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("installs on first enable, updates settings, and cleans up on uninstall", () =>
    Effect.gen(function* () {
      const layer = yield* makeTestLayer({ initialInstalled: false });
      yield* Effect.gen(function* () {
        const service = yield* ComputerUseService.ComputerUseService;
        const settings = yield* ServerSettings.ServerSettingsService;

        const before = yield* service.getState;
        expect(before.enabled).toBe(false);
        expect(before.installState).toBe("not_installed");

        const enabled = yield* service.setEnabled(true);
        expect(enabled.enabled).toBe(true);
        expect(enabled.installState).toBe("installed");
        expect(enabled.installedVersion).toBe("0.73.1");
        expect(enabled.permissions?.accessibility).toBe("granted");
        expect((yield* settings.getSettings).enableComputerUse).toBe(true);

        const disabled = yield* service.setEnabled(false);
        expect(disabled.enabled).toBe(false);
        expect(disabled.installState).toBe("installed");
        expect((yield* settings.getSettings).enableComputerUse).toBe(false);

        const removed = yield* service.uninstall();
        expect(removed.enabled).toBe(false);
        expect(removed.installState).toBe("not_installed");
        expect(removed.installedVersion).toBeNull();
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("keeps getMcpStatus strictly read-only without triggering downloads", () =>
    Effect.gen(function* () {
      let installCalls = 0;
      const layer = yield* makeTestLayer({
        initialEnabled: true,
        initialInstalled: false,
        onInstall: () => {
          installCalls += 1;
        },
      });
      yield* Effect.gen(function* () {
        const service = yield* ComputerUseService.ComputerUseService;
        const status = yield* service.getMcpStatus({});
        expect(status.enabled).toBe(true);
        expect(status.ready).toBe(false);
        expect(installCalls).toBe(0);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("blocks setEnabled(true) before downloading when locked by managed policy", () =>
    Effect.gen(function* () {
      let installCalls = 0;
      const layer = yield* makeTestLayer({
        initialEnabled: false,
        initialInstalled: false,
        lockedByPolicy: true,
        onInstall: () => {
          installCalls += 1;
        },
      });
      yield* Effect.gen(function* () {
        const service = yield* ComputerUseService.ComputerUseService;
        const result = yield* Effect.result(service.setEnabled(true));
        expect(result._tag).toBe("Failure");
        if (result._tag === "Failure") {
          expect(result.failure.code).toBe("settings_error");
        }
        expect(installCalls).toBe(0);
      }).pipe(Effect.provide(layer));
    }),
  );
});
