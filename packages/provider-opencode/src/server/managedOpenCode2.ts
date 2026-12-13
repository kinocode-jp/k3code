// oxlint-disable effecttsgo/node-builtin-import -- Effect has no incremental digest.
import { cliArchiveTarCommand } from "@t3tools/shared/cliRelease";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientRequest } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as NodeCrypto from "node:crypto";

import { OpenCodeRuntimeError } from "./OpenCodeRuntime.ts";

const NPM_REGISTRY_ORIGIN = "https://registry.npmjs.org";
const METADATA_TIMEOUT = "30 seconds";
const DOWNLOAD_TIMEOUT = "5 minutes";
const EXTRACT_TIMEOUT = "2 minutes";
const MAX_ARCHIVE_BYTES = 512 * 1024 * 1024;

const NpmLatestMetadata = Schema.Struct({
  version: Schema.String,
  dist: Schema.Struct({
    tarball: Schema.String,
    integrity: Schema.optionalKey(Schema.String),
    shasum: Schema.optionalKey(Schema.String),
  }),
});
const decodeNpmLatestMetadata = Schema.decodeUnknownEffect(NpmLatestMetadata);
const isOpenCodeRuntimeError = Schema.is(OpenCodeRuntimeError);

export interface ManagedOpenCode2Paths {
  readonly rootDir: string;
  readonly binDir: string;
  readonly binaryPath: string;
  readonly versionFilePath: string;
}

export const managedOpenCode2Paths = (
  pathService: Path.Path,
  baseDir: string,
  platform: NodeJS.Platform,
): ManagedOpenCode2Paths => {
  const rootDir = pathService.join(baseDir, "tools", "opencode2");
  const binDir = pathService.join(rootDir, "bin");
  const binaryName = platform === "win32" ? "opencode.exe" : "opencode";
  return {
    rootDir,
    binDir,
    binaryPath: pathService.join(binDir, binaryName),
    versionFilePath: pathService.join(rootDir, "version.txt"),
  };
};

export const withManagedOpenCode2Path = (
  environment: NodeJS.ProcessEnv,
  binDir: string,
  platform: NodeJS.Platform,
): NodeJS.ProcessEnv => {
  const delimiter = platform === "win32" ? ";" : ":";
  const pathKey =
    platform === "win32"
      ? (Object.keys(environment).find((key) => key.toUpperCase() === "PATH") ?? "Path")
      : "PATH";
  const current = environment[pathKey] ?? "";
  const segments = current.split(delimiter).filter((segment) => segment.length > 0);
  if (segments[0] === binDir) return environment;
  const nextPath = [binDir, ...segments.filter((segment) => segment !== binDir)].join(delimiter);
  return { ...environment, [pathKey]: nextPath };
};

export const withManagedOpenCode2FallbackPath = (
  environment: NodeJS.ProcessEnv,
  binDir: string,
  platform: NodeJS.Platform,
): NodeJS.ProcessEnv => {
  const delimiter = platform === "win32" ? ";" : ":";
  const pathKey =
    platform === "win32"
      ? (Object.keys(environment).find((key) => key.toUpperCase() === "PATH") ?? "Path")
      : "PATH";
  const current = environment[pathKey] ?? "";
  const segments = current.split(delimiter).filter((segment) => segment.length > 0);
  if (segments.includes(binDir)) return environment;
  const nextPath = [...segments, binDir].join(delimiter);
  return { ...environment, [pathKey]: nextPath };
};

const inFlightInstalls = new Map<string, Deferred.Deferred<string, OpenCodeRuntimeError>>();
const installListeners = new Map<string, Set<() => void>>();

const notifyInstallListeners = (rootDir: string): void => {
  const listeners = installListeners.get(rootDir);
  if (!listeners) return;
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore individual listener errors.
    }
  }
};

export const subscribeManagedOpenCode2Installed = (
  pathService: Path.Path,
  baseDir: string,
  platform: NodeJS.Platform,
  listener: () => void,
): (() => void) => {
  const { rootDir } = managedOpenCode2Paths(pathService, baseDir, platform);
  let set = installListeners.get(rootDir);
  if (!set) {
    set = new Set();
    installListeners.set(rootDir, set);
  }
  set.add(listener);
  return () => {
    const current = installListeners.get(rootDir);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) {
      installListeners.delete(rootDir);
    }
  };
};

export const awaitInFlightManagedOpenCode2 = (
  pathService: Path.Path,
  baseDir: string,
  platform: NodeJS.Platform,
): Effect.Effect<void> => {
  const { rootDir } = managedOpenCode2Paths(pathService, baseDir, platform);
  const existing = inFlightInstalls.get(rootDir);
  return existing === undefined ? Effect.void : Deferred.await(existing).pipe(Effect.ignoreCause);
};

export const resolveOpenCode2NpmPackage = (
  platform: NodeJS.Platform,
  arch: string,
  musl = false,
): string | null => {
  if (platform === "darwin" && arch === "arm64") return "@opencode/cli-darwin-arm64";
  if (platform === "darwin" && arch === "x64") return "@opencode/cli-darwin-x64";
  if (platform === "win32" && arch === "x64") return "@opencode/cli-windows-x64";
  if (platform === "win32" && arch === "arm64") return "@opencode/cli-windows-arm64";
  if (platform === "linux" && arch === "x64") {
    return musl ? "@opencode/cli-linux-x64-musl" : "@opencode/cli-linux-x64";
  }
  if (platform === "linux" && arch === "arm64") {
    return musl ? "@opencode/cli-linux-arm64-musl" : "@opencode/cli-linux-arm64";
  }
  return null;
};

const isAllowedTarballUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    return url.origin === NPM_REGISTRY_ORIGIN && !url.username && !url.password;
  } catch {
    return false;
  }
};

const runtimeError = (operation: string, detail: string, cause?: unknown) =>
  new OpenCodeRuntimeError({
    operation: `apiService.managedOpenCode2.${operation}`,
    detail,
    ...(cause === undefined ? {} : { cause }),
  });

const performInstall = Effect.fn("ManagedOpenCode2.performInstall")(function* (input: {
  readonly paths: ManagedOpenCode2Paths;
  readonly environment: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  readonly musl: boolean;
}): Effect.fn.Return<
  string,
  OpenCodeRuntimeError,
  | FileSystem.FileSystem
  | Path.Path
  | HttpClient.HttpClient
  | ChildProcessSpawner.ChildProcessSpawner
> {
  const fileSystem = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const httpClient = yield* HttpClient.HttpClient;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  if (yield* fileSystem.exists(input.paths.binaryPath).pipe(Effect.orElseSucceed(() => false))) {
    return input.paths.binaryPath;
  }

  const packageName = resolveOpenCode2NpmPackage(input.platform, input.arch, input.musl);
  if (packageName === null) {
    return yield* runtimeError(
      "platform",
      `この環境（${input.platform}/${input.arch}）では OpenCode 2 の自動セットアップに対応していません。`,
    );
  }

  const metadataUrl = `${NPM_REGISTRY_ORIGIN}/${encodeURIComponent(packageName)}/latest`;
  const metadataResponse = yield* httpClient
    .execute(HttpClientRequest.get(metadataUrl).pipe(HttpClientRequest.acceptJson))
    .pipe(
      Effect.timeout(METADATA_TIMEOUT),
      Effect.mapError((cause) =>
        runtimeError(
          "metadata",
          "OpenCode 2 のダウンロード情報を取得できませんでした。ネットワーク接続を確認してください。",
          cause,
        ),
      ),
    );
  if (metadataResponse.status < 200 || metadataResponse.status >= 300) {
    return yield* runtimeError(
      "metadata",
      `OpenCode 2 のダウンロード情報を取得できませんでした（HTTP ${metadataResponse.status}）。`,
    );
  }
  const metadataJson = yield* metadataResponse.json.pipe(
    Effect.timeout(METADATA_TIMEOUT),
    Effect.mapError((cause) =>
      runtimeError("metadata", "OpenCode 2 のダウンロード情報の解析に失敗しました。", cause),
    ),
  );
  const metadata = yield* decodeNpmLatestMetadata(metadataJson).pipe(
    Effect.mapError((cause) =>
      runtimeError("metadata", "OpenCode 2 のダウンロード情報の形式が不正です。", cause),
    ),
  );
  if (!isAllowedTarballUrl(metadata.dist.tarball)) {
    return yield* runtimeError(
      "metadata",
      "OpenCode 2 のダウンロード先 URL が許可されていません。",
    );
  }

  const expectedSha512 = metadata.dist.integrity?.startsWith("sha512-")
    ? metadata.dist.integrity.slice("sha512-".length)
    : undefined;
  const expectedSha1 = expectedSha512 === undefined ? metadata.dist.shasum : undefined;
  if (!expectedSha512 && !expectedSha1) {
    return yield* runtimeError("metadata", "OpenCode 2 の検証用ハッシュが取得できませんでした。");
  }

  const token = NodeCrypto.randomBytes(8).toString("hex");
  const stagingDir = pathService.join(input.paths.rootDir, `.staging-${token}`);
  const archivePath = pathService.join(stagingDir, "archive.tgz");

  yield* fileSystem
    .makeDirectory(stagingDir, { recursive: true })
    .pipe(
      Effect.mapError((cause) =>
        runtimeError("prepare", "OpenCode 2 の作業フォルダを作成できませんでした。", cause),
      ),
    );

  return yield* Effect.gen(function* () {
    const archiveResponse = yield* httpClient
      .execute(HttpClientRequest.get(metadata.dist.tarball))
      .pipe(
        Effect.timeout(DOWNLOAD_TIMEOUT),
        Effect.mapError((cause) =>
          runtimeError(
            "download",
            "OpenCode 2 のダウンロードに失敗しました。ネットワーク接続を確認してください。",
            cause,
          ),
        ),
      );
    if (archiveResponse.status < 200 || archiveResponse.status >= 300) {
      return yield* runtimeError(
        "download",
        `OpenCode 2 のダウンロードに失敗しました（HTTP ${archiveResponse.status}）。`,
      );
    }

    const hash = NodeCrypto.createHash(expectedSha512 ? "sha512" : "sha1");
    let totalBytes = 0;

    yield* archiveResponse.stream.pipe(
      Stream.mapEffect((chunk) => {
        totalBytes += chunk.byteLength;
        if (totalBytes > MAX_ARCHIVE_BYTES) {
          return runtimeError("download", "OpenCode 2 のアーカイブサイズが上限を超えました。");
        }
        hash.update(chunk);
        return Effect.succeed(chunk);
      }),
      Stream.run(fileSystem.sink(archivePath)),
      Effect.timeout(DOWNLOAD_TIMEOUT),
      Effect.mapError((cause) =>
        isOpenCodeRuntimeError(cause)
          ? cause
          : runtimeError("download", "OpenCode 2 の保存に失敗しました。", cause),
      ),
    );

    if (expectedSha512) {
      const actual = hash.digest("base64");
      if (actual !== expectedSha512) {
        return yield* runtimeError(
          "verify",
          "OpenCode 2 のダウンロード検証（SHA-512）に失敗しました。",
        );
      }
    } else if (expectedSha1) {
      const actual = hash.digest("hex");
      if (actual.toLowerCase() !== expectedSha1.toLowerCase()) {
        return yield* runtimeError(
          "verify",
          "OpenCode 2 のダウンロード検証（SHA-1）に失敗しました。",
        );
      }
    }

    const tarCommand = cliArchiveTarCommand(input.platform, input.environment);
    const exitCode = yield* spawner
      .exitCode(
        ChildProcess.make(tarCommand, ["-xzf", archivePath, "-C", stagingDir], {
          env: input.environment,
          stdout: "ignore",
          stderr: "ignore",
        }),
      )
      .pipe(
        Effect.scoped,
        Effect.timeout(EXTRACT_TIMEOUT),
        Effect.mapError((cause) =>
          runtimeError("extract", "OpenCode 2 の展開に失敗しました。", cause),
        ),
      );
    if (Number(exitCode) !== 0) {
      return yield* runtimeError(
        "extract",
        `OpenCode 2 の展開に失敗しました（exit ${String(exitCode)}）。`,
      );
    }

    const extractedBinary = pathService.join(
      stagingDir,
      "package",
      "bin",
      input.platform === "win32" ? "opencode.exe" : "opencode",
    );
    const extractedStat = yield* fileSystem
      .stat(extractedBinary)
      .pipe(Effect.orElseSucceed(() => null));
    if (extractedStat === null || extractedStat.type !== "File") {
      return yield* runtimeError(
        "extract",
        "展開した OpenCode 2 アーカイブに実行ファイルが見つかりませんでした。",
      );
    }

    if (input.platform !== "win32") {
      yield* fileSystem
        .chmod(extractedBinary, 0o755)
        .pipe(
          Effect.mapError((cause) =>
            runtimeError("install", "OpenCode 2 に実行権限を付与できませんでした。", cause),
          ),
        );
    }

    yield* fileSystem
      .makeDirectory(input.paths.binDir, { recursive: true })
      .pipe(
        Effect.mapError((cause) =>
          runtimeError("install", "OpenCode 2 の配置先フォルダを作成できませんでした。", cause),
        ),
      );
    if (input.platform === "win32") {
      yield* fileSystem.remove(input.paths.binaryPath, { force: true }).pipe(Effect.ignore);
    }
    yield* fileSystem
      .rename(extractedBinary, input.paths.binaryPath)
      .pipe(
        Effect.mapError((cause) =>
          runtimeError("install", "OpenCode 2 の配置に失敗しました。", cause),
        ),
      );
    yield* fileSystem
      .writeFileString(input.paths.versionFilePath, `${metadata.version}\n`)
      .pipe(Effect.ignore);

    return input.paths.binaryPath;
  }).pipe(
    Effect.ensuring(
      fileSystem.remove(stagingDir, { recursive: true, force: true }).pipe(Effect.ignore),
    ),
  );
});

/**
 * Ensures K3 Code's managed OpenCode 2 binary exists under `<baseDir>/tools/opencode2/bin`.
 * Concurrent callers for the same baseDir share a single in-flight installation.
 */
export const ensureManagedOpenCode2 = Effect.fn("ManagedOpenCode2.ensure")(function* (input: {
  readonly baseDir: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  readonly musl?: boolean;
}): Effect.fn.Return<
  string,
  OpenCodeRuntimeError,
  | FileSystem.FileSystem
  | Path.Path
  | HttpClient.HttpClient
  | ChildProcessSpawner.ChildProcessSpawner
> {
  const fileSystem = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const paths = managedOpenCode2Paths(pathService, input.baseDir, input.platform);

  if (yield* fileSystem.exists(paths.binaryPath).pipe(Effect.orElseSucceed(() => false))) {
    return paths.binaryPath;
  }

  const existing = inFlightInstalls.get(paths.rootDir);
  if (existing !== undefined) {
    return yield* Deferred.await(existing);
  }

  // Acquire the slot synchronously and complete the Deferred + remove the map entry inside one
  // uninterruptible block so waiter fibers can never deadlock if the leader is interrupted.
  return yield* Effect.uninterruptible(
    Effect.gen(function* () {
      const raced = inFlightInstalls.get(paths.rootDir);
      if (raced !== undefined) {
        return yield* Deferred.await(raced);
      }
      const deferred = Deferred.makeUnsafe<string, OpenCodeRuntimeError>();
      inFlightInstalls.set(paths.rootDir, deferred);

      const exit = yield* performInstall({
        paths,
        environment: input.environment,
        platform: input.platform,
        arch: input.arch,
        musl: input.musl ?? false,
      }).pipe(Effect.exit);

      if (inFlightInstalls.get(paths.rootDir) === deferred) {
        inFlightInstalls.delete(paths.rootDir);
      }
      yield* Deferred.done(deferred, exit);
      if (Exit.isSuccess(exit)) {
        notifyInstallListeners(paths.rootDir);
      }
      return yield* Exit.match(exit, {
        onSuccess: Effect.succeed,
        onFailure: Effect.failCause,
      });
    }),
  );
});
