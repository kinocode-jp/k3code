import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ComputerUseToolchain from "./ComputerUseToolchain.ts";

describe("ComputerUseToolchain", () => {
  it("resolves official release assets for all supported platforms", () => {
    const winX64 = ComputerUseToolchain.resolveComputerUseAsset("win32", "x64");
    expect(winX64?.format).toBe("zip");
    expect(winX64?.binaryName).toBe("cua-driver.exe");
    expect(winX64?.filename).toContain("windows-x86_64-binary.zip");

    const macArm = ComputerUseToolchain.resolveComputerUseAsset("darwin", "arm64");
    expect(macArm?.format).toBe("tar.gz");
    expect(macArm?.binaryName).toBe("cua-driver");
    // macOS must use the full universal tarball so the signed app bundle is present for TCC.
    expect(macArm?.filename).toContain("darwin-universal.tar.gz");

    const linuxX64 = ComputerUseToolchain.resolveComputerUseAsset("linux", "x64");
    expect(linuxX64?.format).toBe("tar.gz");
    expect(linuxX64?.filename).toContain("linux-x86_64-binary.tar.gz");

    expect(ComputerUseToolchain.resolveComputerUseAsset("freebsd", "x64")).toBeNull();
  });

  it.effect("detects installed driver via sentinel and cleans up on uninstall", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const toolchain = yield* ComputerUseToolchain.ComputerUseToolchain;

      expect(Option.isNone(yield* toolchain.getInstalled())).toBe(true);

      const versionDir = path.join(
        config.stateDir,
        "tools",
        "cua-driver",
        ComputerUseToolchain.CUA_DRIVER_VERSION,
      );
      const binaryPath = path.join(versionDir, "cua-driver.exe");
      yield* fs.makeDirectory(versionDir, { recursive: true });
      yield* fs.writeFileString(binaryPath, "fake-binary");
      yield* fs.writeFileString(
        path.join(versionDir, ".install-complete"),
        JSON.stringify({ version: ComputerUseToolchain.CUA_DRIVER_VERSION, binaryPath }),
      );

      const installed = yield* toolchain.getInstalled();
      expect(Option.isSome(installed)).toBe(true);
      if (Option.isSome(installed)) {
        expect(installed.value.version).toBe(ComputerUseToolchain.CUA_DRIVER_VERSION);
        expect(installed.value.binaryPath).toBe(binaryPath);
      }

      yield* toolchain.uninstall();
      expect(Option.isNone(yield* toolchain.getInstalled())).toBe(true);
    }).pipe(
      Effect.provide(
        ComputerUseToolchain.layer.pipe(
          Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-cu-toolchain-" })),
          Layer.provide(
            Layer.succeed(
              HttpClient.HttpClient,
              HttpClient.make((request) =>
                Effect.succeed(HttpClientResponse.fromWeb(request, new Response("bad-bytes"))),
              ),
            ),
          ),
          Layer.provide(Layer.mock(ProcessRunner.ProcessRunner)({})),
          Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
        ),
      ),
    ),
  );

  it.effect("rejects checksum mismatch during install", () =>
    Effect.gen(function* () {
      const toolchain = yield* ComputerUseToolchain.ComputerUseToolchain;
      const result = yield* Effect.result(toolchain.install());
      expect(result._tag).toBe("Failure");
      if (result._tag === "Failure") {
        expect(result.failure.step).toBe("verifying download");
      }
      expect(Option.isNone(yield* toolchain.getInstalled())).toBe(true);
    }).pipe(
      Effect.provide(
        ComputerUseToolchain.layer.pipe(
          Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-cu-sha-" })),
          Layer.provide(
            Layer.succeed(
              HttpClient.HttpClient,
              HttpClient.make((request) =>
                Effect.succeed(
                  HttpClientResponse.fromWeb(request, new Response("corrupted-archive-bytes")),
                ),
              ),
            ),
          ),
          Layer.provide(Layer.mock(ProcessRunner.ProcessRunner)({})),
          Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
        ),
      ),
    ),
  );
});
