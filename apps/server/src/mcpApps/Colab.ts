import {
  ColabReport,
  ProviderMcpSignInError,
  type ColabDashboard,
  type ColabRequest,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Option from "effect/Option";
import { readClient } from "./GoogleWorkspace.ts";
import * as Schema from "effect/Schema";

import { ServerConfig } from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";

declare const __K3CODE_COLAB_SCRIPT__: string;

class Colab extends Context.Service<
  Colab,
  {
    readonly dashboard: (
      request: ColabRequest,
    ) => Effect.Effect<ColabDashboard, ProviderMcpSignInError>;
  }
>()("t3/mcpApps/Colab") {}

const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(ColabReport));
const encodeClient = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const isSpawnError = Schema.is(ProcessRunner.ProcessSpawnError);

export const make = Effect.fn("Colab.make")(function* () {
  const config = yield* ServerConfig;
  const clientContext = yield* Effect.context<Effect.Services<typeof readClient>>();
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.make();
  const windows = yield* HostProcess.isWindows;
  const home = yield* HostProcess.HomeDirectory;
  const environment = yield* HostProcess.Environment;
  const localUv = path.join(home, ".local", "bin", windows ? "uv.exe" : "uv");
  const crypto = yield* Digest.Digest;

  const dashboard = Effect.fn("Colab.dashboard")(
    function* (request: ColabRequest) {
      const dir = path.join(config.stateDir, "colab");
      const script = path.join(dir, "colab-gpu.py");
      const upload = request.storage?.mode === "upload";
      const folder = upload ? request.storage?.directory.trim() : undefined;
      if (upload && (!folder || folder.length > 120 || /[\\/\p{Cc}]/u.test(folder)))
        return yield* Effect.fail("setup");
      if (!upload && ["connectDrive", "retryDrive"].includes(request.action))
        return yield* Effect.fail("setup");
      const configured =
        (upload ? undefined : request.storage?.directory.trim()) ??
        environment.K3_COLAB_HOME?.trim();
      if (configured && !path.isAbsolute(configured)) return yield* Effect.fail("setup");
      if (!upload && request.storage && !configured) return yield* Effect.fail("setup");
      const cache = environment.UV_CACHE_DIR;
      const heavy =
        windows && cache && path.isAbsolute(cache)
          ? path.join(path.parse(cache).root, "_heavy_cache")
          : undefined;
      let directory = configured || path.join(dir, "data");
      if (request.storage?.mode === "drive") {
        if (!(yield* fs.exists(directory))) return yield* Effect.fail("setup");
        directory = path.join(directory, "K3 Colab");
      }
      if (!configured && heavy && !(yield* fs.exists(directory)) && (yield* fs.exists(heavy))) {
        const digest = yield* crypto.digest(
          Digest.sha256,
          new TextEncoder().encode(config.stateDir),
        );
        directory = path.join(heavy, "k3code-colab", "instances", Hex.encode(digest).slice(0, 24));
      }
      const command = (yield* fs.exists(localUv)) ? localUv : "uv";
      const args = ["run", "--no-config", "--no-project", "--script", script];
      const env: Record<string, string> = { K3_COLAB_HOME: directory };
      if (folder) env.K3_COLAB_DRIVE_FOLDER = folder;
      if (request.storage) env.K3_COLAB_STORAGE = request.storage.mode;
      if (request.storage?.mode === "drive")
        env.K3_COLAB_DRIVE_ROOT = request.storage.directory.trim();

      // 実行ファイルと引数はホストで決め、ユーザーが編集できる MCP 設定のコマンドは実行しない。
      const source =
        typeof __K3CODE_COLAB_SCRIPT__ === "string"
          ? __K3CODE_COLAB_SCRIPT__
          : yield* fs.readFileString(
              path.resolve(import.meta.dirname, "../../../../integrations/colab/server.py"),
            );
      yield* fs.makeDirectory(dir, { recursive: true });
      if (!(yield* fs.exists(script)) || (yield* fs.readFileString(script)) !== source) {
        yield* fs.writeFileString(script, source);
      }
      const action = "jobId" in request ? request.action + ":" + request.jobId : request.action;
      const signingIn = request.action === "connectDrive" || request.action === "login";
      const client = signingIn
        ? Option.getOrNull(yield* readClient.pipe(Effect.provide(clientContext)))
        : null;
      const stdin = signingIn ? yield* encodeClient(client) : undefined;
      const result = yield* runner.run({
        command,
        args: [...args, "--dashboard", action],
        ...(stdin ? { stdin: stdin + "\n" } : {}),
        env,
        cwd: dir,
        // 初回は uv が Python と CLI の依存関係を展開する。残量照会には別途スクリプト側の制限がある。
        timeout: "15 minutes",
        maxOutputBytes: 32_768,
      });
      if (result.code !== 0) return yield* Effect.fail("setup");
      const report = yield* decode(result.stdout);
      return {
        ...report,
        windows,
        directory,
        transport: {
          type: "stdio" as const,
          command,
          args,
          env: Object.entries(env).map(([name, value]) => ({ name, value, sensitive: false })),
        },
      };
    },
    Effect.mapError(
      (cause) =>
        new ProviderMcpSignInError({
          server: "colab-gpu",
          detail: isSpawnError(cause) ? "uv-unavailable" : "colab-setup-failed",
        }),
    ),
  );
  return Colab.of({ dashboard });
});
