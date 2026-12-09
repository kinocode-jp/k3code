import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import TOOL_VERSIONS from "./computerUseToolVersions.json" with { type: "json" };

export const CUA_DRIVER_VERSION = TOOL_VERSIONS.version;

export interface ComputerUsePlatformAsset {
  readonly platformKey: string;
  readonly filename: string;
  readonly url: string;
  readonly sha256: string;
  readonly format: "zip" | "tar.gz";
  readonly binaryName: string;
}

export interface InstalledComputerUseDriver {
  readonly version: string;
  readonly binaryPath: string;
  readonly installDir: string;
}

export class ComputerUseToolchainError extends Schema.TaggedError<ComputerUseToolchainError>()(
  "ComputerUseToolchainError",
  {
    step: Schema.String,
    detail: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Desktop automation setup failed while ${this.step}: ${this.detail}`;
  }
}

const SentinelSchema = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.String,
    binaryPath: Schema.String,
  }),
);
const decodeSentinel = Schema.decodeUnknownOption(SentinelSchema);
const encodeSentinel = Schema.encodeSync(SentinelSchema);

const EXTRACT_TIMEOUT = Duration.minutes(3);
const DOWNLOAD_TIMEOUT = Duration.minutes(2);

export const CUA_NO_TELEMETRY_ENV: Record<string, string> = {
  CUA_TELEMETRY: "0",
  DO_NOT_TRACK: "1",
};

export function sanitizeCuaEnv(baseEnv: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const sanitized: Record<string, string> = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value === undefined) continue;
    const upper = key.toUpperCase();
    if (
      upper.startsWith("K3CODE_") ||
      upper.startsWith("T3CODE_") ||
      upper.startsWith("T3_") ||
      upper.startsWith("J3CODE_") ||
      upper.startsWith("K3_RELAY_") ||
      upper.endsWith("_API_KEY") ||
      upper.endsWith("_SECRET") ||
      upper.endsWith("_TOKEN")
    ) {
      continue;
    }
    sanitized[key] = value;
  }
  return { ...sanitized, ...CUA_NO_TELEMETRY_ENV };
}

export function resolveComputerUseAsset(
  platform: string,
  arch: string,
): ComputerUsePlatformAsset | null {
  const key = `${platform}-${arch}` as keyof typeof TOOL_VERSIONS.assets;
  const entry = TOOL_VERSIONS.assets[key];
  if (!entry) return null;
  return {
    platformKey: key,
    filename: entry.filename,
    url: `${TOOL_VERSIONS.releaseBaseUrl}/${entry.filename}`,
    sha256: entry.sha256,
    format: entry.format === "zip" ? "zip" : "tar.gz",
    binaryName: entry.binaryName,
  };
}

export class ComputerUseToolchain extends Context.Service<
  ComputerUseToolchain,
  {
    readonly targetVersion: string;
    readonly resolveAsset: () => ComputerUsePlatformAsset | null;
    readonly getInstalled: () => Effect.Effect<Option.Option<InstalledComputerUseDriver>>;
    readonly install: () => Effect.Effect<InstalledComputerUseDriver, ComputerUseToolchainError>;
    readonly uninstall: () => Effect.Effect<void, ComputerUseToolchainError>;
  }
>()("t3/computerUse/ComputerUseToolchain") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const http = (yield* HttpClient.HttpClient).pipe(HttpClient.withScope);
  const processRunner = yield* ProcessRunner.ProcessRunner;
  const hostPlatform = yield* HostProcess.Platform;
  const hostArch = yield* HostProcess.Architecture;
  const hostEnv = yield* HostProcess.Environment;
  const installLock = Semaphore.makeUnsafe(1);

  const rootDir = path.join(config.stateDir, "tools", "cua-driver");
  const versionDir = path.join(rootDir, CUA_DRIVER_VERSION);
  const sentinelPath = path.join(versionDir, ".install-complete");

  // Recursive walk already runs inside installUnlocked's span.
  const findBinaryRecursive = Effect.fnUntraced(function* (
    dir: string,
    binaryName: string,
    depth = 0,
  ): Effect.fn.Return<string | null> {
    if (depth > 5) return null;
    const entries = yield* fs
      .readDirectory(dir)
      .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<string>));
    const subdirs: Array<string> = [];
    for (const name of entries) {
      const candidate = path.join(dir, name);
      const info = yield* fs.stat(candidate).pipe(Effect.orElseSucceed(() => null));
      if (info === null) continue;
      if (info.type === "File" && name === binaryName) {
        return candidate;
      }
      if (info.type === "Directory") {
        subdirs.push(candidate);
      }
    }
    for (const subdir of subdirs) {
      const found = yield* findBinaryRecursive(subdir, binaryName, depth + 1);
      if (found !== null) return found;
    }
    return null;
  });

  const getInstalled = Effect.fn("ComputerUseToolchain.getInstalled")(function* () {
    const raw = yield* fs.readFileString(sentinelPath).pipe(Effect.orElseSucceed(() => null));
    if (raw === null) return Option.none<InstalledComputerUseDriver>();
    const parsed = decodeSentinel(raw);
    if (Option.isNone(parsed) || parsed.value.version !== CUA_DRIVER_VERSION) {
      return Option.none<InstalledComputerUseDriver>();
    }
    const exists = yield* fs
      .exists(parsed.value.binaryPath)
      .pipe(Effect.orElseSucceed(() => false));
    if (!exists) return Option.none<InstalledComputerUseDriver>();
    return Option.some({
      version: parsed.value.version,
      binaryPath: parsed.value.binaryPath,
      installDir: versionDir,
    });
  });

  const extractArchive = Effect.fn("ComputerUseToolchain.extractArchive")(function* (
    archivePath: string,
    destinationDir: string,
    format: "zip" | "tar.gz",
  ) {
    if (format === "zip") {
      if (hostPlatform === "win32") {
        // PowerShell Expand-Archive is built into every supported Windows install.
        const script = `Expand-Archive -LiteralPath '${archivePath.replaceAll("'", "''")}' -DestinationPath '${destinationDir.replaceAll("'", "''")}' -Force`;
        const result = yield* processRunner
          .run({
            command: "powershell.exe",
            args: ["-NoProfile", "-NonInteractive", "-Command", script],
            timeout: EXTRACT_TIMEOUT,
          })
          .pipe(
            Effect.mapError(
              (cause) =>
                new ComputerUseToolchainError({
                  step: "extracting archive",
                  detail: "PowerShell failed to extract cua-driver.",
                  cause,
                }),
            ),
          );
        if (result.code !== 0) {
          return yield* new ComputerUseToolchainError({
            step: "extracting archive",
            detail: `Expand-Archive exited with code ${result.code ?? "unknown"}.`,
          });
        }
        return;
      }
      const result = yield* processRunner
        .run({
          command: "unzip",
          args: ["-oq", archivePath, "-d", destinationDir],
          timeout: EXTRACT_TIMEOUT,
        })
        .pipe(
          Effect.mapError(
            (cause) =>
              new ComputerUseToolchainError({
                step: "extracting archive",
                detail: "unzip failed to extract cua-driver.",
                cause,
              }),
          ),
        );
      if (result.code !== 0) {
        return yield* new ComputerUseToolchainError({
          step: "extracting archive",
          detail: `unzip exited with code ${result.code ?? "unknown"}.`,
        });
      }
      return;
    }

    const result = yield* processRunner
      .run({
        command: "tar",
        args: ["-xzf", archivePath, "-C", destinationDir],
        timeout: EXTRACT_TIMEOUT,
      })
      .pipe(
        Effect.mapError(
          (cause) =>
            new ComputerUseToolchainError({
              step: "extracting archive",
              detail: "tar failed to extract cua-driver.",
              cause,
            }),
        ),
      );
    if (result.code !== 0) {
      return yield* new ComputerUseToolchainError({
        step: "extracting archive",
        detail: `tar exited with code ${result.code ?? "unknown"}.`,
      });
    }
  });

  const installUnlocked = Effect.fn("ComputerUseToolchain.installUnlocked")(function* () {
    const existing = yield* getInstalled();
    if (Option.isSome(existing)) return existing.value;

    const asset = resolveComputerUseAsset(hostPlatform, hostArch);
    if (asset === null) {
      return yield* new ComputerUseToolchainError({
        step: "checking platform",
        detail: `Unsupported platform ${hostPlatform}/${hostArch}.`,
      });
    }

    yield* fs.makeDirectory(rootDir, { recursive: true }).pipe(
      Effect.mapError(
        (cause) =>
          new ComputerUseToolchainError({
            step: "preparing install directory",
            detail: "Could not create the tools directory.",
            cause,
          }),
      ),
    );

    const nowMs = yield* Clock.currentTimeMillis;
    const stagingDir = path.join(rootDir, `.staging-${nowMs}`);
    const archivePath = path.join(stagingDir, asset.filename);
    const extractDir = path.join(stagingDir, "extracted");

    const cleanupStaging = fs
      .remove(stagingDir, { recursive: true, force: true })
      .pipe(Effect.ignore);

    return yield* Effect.gen(function* () {
      yield* fs.makeDirectory(extractDir, { recursive: true }).pipe(
        Effect.mapError(
          (cause) =>
            new ComputerUseToolchainError({
              step: "preparing staging directory",
              detail: "Could not create staging directory.",
              cause,
            }),
        ),
      );

      const arrayBuffer = yield* Effect.scoped(
        http.get(asset.url).pipe(
          Effect.flatMap(HttpClientResponse.filterStatusOk),
          Effect.flatMap((response) => response.arrayBuffer),
          Effect.timeout(DOWNLOAD_TIMEOUT),
        ),
      ).pipe(
        Effect.mapError(
          (cause) =>
            new ComputerUseToolchainError({
              step: "downloading cua-driver",
              detail: `Could not download ${asset.filename}.`,
              cause,
            }),
        ),
      );
      const bytes = new Uint8Array(arrayBuffer);

      const actualDigest = yield* digest.digest(Digest.sha256, bytes).pipe(
        Effect.mapError(
          (cause) =>
            new ComputerUseToolchainError({
              step: "verifying download",
              detail: "Could not hash downloaded archive.",
              cause,
            }),
        ),
      );
      const actualSha256 = Hex.encode(actualDigest);
      if (actualSha256.toLowerCase() !== asset.sha256.toLowerCase()) {
        return yield* new ComputerUseToolchainError({
          step: "verifying download",
          detail: "Downloaded archive checksum did not match the pinned release.",
        });
      }

      yield* fs.writeFile(archivePath, bytes).pipe(
        Effect.mapError(
          (cause) =>
            new ComputerUseToolchainError({
              step: "saving archive",
              detail: "Could not write the downloaded archive to disk.",
              cause,
            }),
        ),
      );

      yield* extractArchive(archivePath, extractDir, asset.format);

      yield* fs.remove(versionDir, { recursive: true, force: true }).pipe(Effect.ignore);
      yield* fs.rename(extractDir, versionDir).pipe(
        Effect.mapError(
          (cause) =>
            new ComputerUseToolchainError({
              step: "finalizing install",
              detail: "Could not move extracted driver into place.",
              cause,
            }),
        ),
      );

      const discovered = yield* findBinaryRecursive(versionDir, asset.binaryName);
      if (discovered === null) {
        return yield* new ComputerUseToolchainError({
          step: "locating binary",
          detail: `Could not find ${asset.binaryName} in extracted release.`,
        });
      }
      const binaryPath = path.resolve(discovered);

      if (hostPlatform !== "win32") {
        yield* fs.chmod(binaryPath, 0o755).pipe(Effect.ignore);
      }

      // Disable Cua telemetry best-effort on first install so managed runs stay telemetry-free.
      yield* processRunner
        .run({
          command: binaryPath,
          args: ["telemetry", "disable"],
          env: sanitizeCuaEnv(hostEnv),
          timeout: Duration.seconds(10),
        })
        .pipe(Effect.ignore);

      yield* fs
        .writeFileString(sentinelPath, encodeSentinel({ version: CUA_DRIVER_VERSION, binaryPath }))
        .pipe(
          Effect.mapError(
            (cause) =>
              new ComputerUseToolchainError({
                step: "writing install marker",
                detail: "Could not save install completion marker.",
                cause,
              }),
          ),
        );

      return {
        version: CUA_DRIVER_VERSION,
        binaryPath,
        installDir: versionDir,
      };
    }).pipe(Effect.ensuring(cleanupStaging));
  });

  const install = () => installLock.withPermits(1)(installUnlocked());

  const uninstall = Effect.fn("ComputerUseToolchain.uninstall")(function* () {
    yield* installLock.withPermits(1)(
      fs.remove(rootDir, { recursive: true, force: true }).pipe(
        Effect.mapError(
          (cause) =>
            new ComputerUseToolchainError({
              step: "removing cua-driver",
              detail: "Could not delete the managed driver directory.",
              cause,
            }),
        ),
      ),
    );
  });

  return ComputerUseToolchain.of({
    targetVersion: CUA_DRIVER_VERSION,
    resolveAsset: () => resolveComputerUseAsset(hostPlatform, hostArch),
    getInstalled,
    install,
    uninstall,
  });
});

export const layer = Layer.effect(ComputerUseToolchain, make);
