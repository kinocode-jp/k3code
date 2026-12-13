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

const isMuslLinux = (platform: NodeJS.Platform): boolean => {
  if (platform !== "linux") return false;
  const report = process.report?.getReport?.() as
    | { readonly header?: { readonly glibcVersionRuntime?: string } }
    | undefined;
  return !report?.header?.glibcVersionRuntime;
};

export const resolveOpenCode2NpmPackage = (
  platform: NodeJS.Platform,
  arch: string,
  musl: boolean = isMuslLinux(platform),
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
    return url.protocol === "https:" && url.hostname === "registry.npmjs.org";
  } catch {
    return false;
  }
};

const runtimeError = (operation: string, detail: string, cause?: unknown) =>
  new OpenCodeRuntimeError({ operation, detail, ...(cause === undefined ? {} : { cause }) });

const inFlightInstalls = new Map<string, Deferred.Deferred<string, OpenCodeRuntimeError>>();

const performInstall = Effect.fn("ManagedOpenCode2.performInstall")(function* (input: {
  readonly paths: ManagedOpenCode2Paths;
  readonly environment: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly arch: string;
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

  const packageName = resolveOpenCode2NpmPackage(input.platform, input.arch);
  if (packageName === null) {
    return yield* runtimeError(
      "managedOpenCode2.platform",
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
          "managedOpenCode2.metadata",
          "OpenCode 2 のダウンロード情報を取得できませんでした。ネットワーク接続を確認してください。",
          cause,
        ),
      ),
    );
  if (metadataResponse.status < 200 || metadataResponse.status >= 300) {
    return yield* runtimeError(
      "managedOpenCode2.metadata",
      `OpenCode 2 のダウンロード情報を取得できませんでした（HTTP ${metadataResponse.status}）。`,
    );
  }
  const metadataJson = yield* metadataResponse.json.pipe(
    Effect.timeout(METADATA_TIMEOUT),
    Effect.mapError((cause) =>
      runtimeError(
        "managedOpenCode2.metadata",
        "OpenCode 2 のダウンロード情報の解析に失敗しました。",
        cause,
      ),
    ),
  );
  const metadata = yield* decodeNpmLatestMetadata(metadataJson).pipe(
    Effect.mapError((cause) =>
      runtimeError(
        "managedOpenCode2.metadata",
        "OpenCode 2 のダウンロード情報の形式が不正です。",
        cause,
      ),
    ),
  );
  if (!isAllowedTarballUrl(metadata.dist.tarball)) {
    return yield* runtimeError(
      "managedOpenCode2.metadata",
      "OpenCode 2 のダウンロード先 URL が許可されていません。",
    );
  }

  const expectedSha512 = metadata.dist.integrity?.startsWith("sha512-")
    ? metadata.dist.integrity.slice("sha512-".length)
    : undefined;
  const expectedSha1 = expectedSha512 === undefined ? metadata.dist.shasum : undefined;
  if (!expectedSha512 && !expectedSha1) {
    return yield* runtimeError(
      "managedOpenCode2.metadata",
      "OpenCode 2 の検証用ハッシュが取得できませんでした。",
    );
  }

  const token = NodeCrypto.randomBytes(8).toString("hex");
  const stagingDir = pathService.join(input.paths.rootDir, `.staging-${token}`);
  const archivePath = pathService.join(stagingDir, "archive.tgz");

  yield* fileSystem
    .makeDirectory(stagingDir, { recursive: true })
    .pipe(
      Effect.mapError((cause) =>
        runtimeError(
          "managedOpenCode2.prepare",
          "OpenCode 2 の作業フォルダを作成できませんでした。",
          cause,
        ),
      ),
    );

  return yield* Effect.gen(function* () {
    const archiveResponse = yield* httpClient
      .execute(HttpClientRequest.get(metadata.dist.tarball))
      .pipe(
        Effect.timeout(DOWNLOAD_TIMEOUT),
        Effect.mapError((cause) =>
          runtimeError(
            "managedOpenCode2.download",
            "OpenCode 2 のダウンロードに失敗しました。ネットワーク接続を確認してください。",
            cause,
          ),
        ),
      );
    if (archiveResponse.status < 200 || archiveResponse.status >= 300) {
      return yield* runtimeError(
        "managedOpenCode2.download",
        `OpenCode 2 のダウンロードに失敗しました（HTTP ${archiveResponse.status}）。`,
      );
    }

    const hash = NodeCrypto.createHash(expectedSha512 ? "sha512" : "sha1");
    let totalBytes = 0;

    yield* archiveResponse.stream.pipe(
      Stream.mapEffect((chunk) => {
        totalBytes += chunk.byteLength;
        if (totalBytes > MAX_ARCHIVE_BYTES) {
          return runtimeError(
            "managedOpenCode2.download",
            "OpenCode 2 のアーカイブサイズが上限を超えました。",
          );
        }
        hash.update(chunk);
        return Effect.succeed(chunk);
      }),
      Stream.run(fileSystem.sink(archivePath)),
      Effect.timeout(DOWNLOAD_TIMEOUT),
      Effect.mapError((cause) =>
        isOpenCodeRuntimeError(cause)
          ? cause
          : runtimeError("managedOpenCode2.download", "OpenCode 2 の保存に失敗しました。", cause),
      ),
    );

    if (expectedSha512) {
      const actual = hash.digest("base64");
      if (actual !== expectedSha512) {
        return yield* runtimeError(
          "managedOpenCode2.verify",
          "OpenCode 2 のダウンロード検証（SHA-512）に失敗しました。",
        );
      }
    } else if (expectedSha1) {
      const actual = hash.digest("hex");
      if (actual.toLowerCase() !== expectedSha1.toLowerCase()) {
        return yield* runtimeError(
          "managedOpenCode2.verify",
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
        Effect.mapError((cause) =>
          runtimeError("managedOpenCode2.extract", "OpenCode 2 の展開に失敗しました。", cause),
        ),
      );
    if (Number(exitCode) !== 0) {
      return yield* runtimeError(
        "managedOpenCode2.extract",
        `OpenCode 2 の展開に失敗しました（exit ${String(exitCode)}）。`,
      );
    }

    const extractedBinary = pathService.join(
      stagingDir,
      "package",
      "bin",
      input.platform === "win32" ? "opencode.exe" : "opencode",
    );
    const extractedExists = yield* fileSystem
      .exists(extractedBinary)
      .pipe(Effect.orElseSucceed(() => false));
    if (!extractedExists) {
      return yield* runtimeError(
        "managedOpenCode2.extract",
        "展開した OpenCode 2 アーカイブに実行ファイルが見つかりませんでした。",
      );
    }

    if (input.platform !== "win32") {
      yield* fileSystem.chmod(extractedBinary, 0o755).pipe(Effect.ignore);
    }

    yield* fileSystem
      .makeDirectory(input.paths.binDir, { recursive: true })
      .pipe(
        Effect.mapError((cause) =>
          runtimeError(
            "managedOpenCode2.install",
            "OpenCode 2 の配置先フォルダを作成できませんでした。",
            cause,
          ),
        ),
      );
    if (input.platform === "win32") {
      yield* fileSystem.remove(input.paths.binaryPath, { force: true }).pipe(Effect.ignore);
    }
    yield* fileSystem
      .rename(extractedBinary, input.paths.binaryPath)
      .pipe(
        Effect.mapError((cause) =>
          runtimeError("managedOpenCode2.install", "OpenCode 2 の配置に失敗しました。", cause),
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

  const deferred = yield* Deferred.make<string, OpenCodeRuntimeError>();
  inFlightInstalls.set(paths.rootDir, deferred);

  // Run installation uninterruptibly so snapshot refresh interruptions do not abort an in-progress download.
  const exit = yield* performInstall({
    paths,
    environment: input.environment,
    platform: input.platform,
    arch: input.arch,
  }).pipe(
    Effect.exit,
    Effect.uninterruptible,
    Effect.ensuring(
      Effect.sync(() => {
        if (inFlightInstalls.get(paths.rootDir) === deferred) {
          inFlightInstalls.delete(paths.rootDir);
        }
      }),
    ),
  );

  yield* Deferred.done(deferred, exit);
  return yield* Exit.match(exit, {
    onSuccess: Effect.succeed,
    onFailure: Effect.failCause,
  });
});
