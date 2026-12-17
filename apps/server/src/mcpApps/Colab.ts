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
const isSpawnError = Schema.is(ProcessRunner.ProcessSpawnError);

export const make = Effect.fn("Colab.make")(function* () {
  const config = yield* ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.make();
  const windows = yield* HostProcess.isWindows;
  const home = yield* HostProcess.HomeDirectory;
  const localUv = path.join(home, ".local", "bin", windows ? "uv.exe" : "uv");
  const crypto = yield* Digest.Digest;

  const dashboard = Effect.fn("Colab.dashboard")(
    function* (request: ColabRequest) {
      const dir = path.join(config.stateDir, "colab");
      const script = path.join(dir, "colab-gpu.py");
      const heavy = windows && (yield* fs.exists("D:/_heavy_cache"));
      let directory = path.join(dir, "data");
      if (heavy) {
        const digest = yield* crypto.digest(
          Digest.sha256,
          new TextEncoder().encode(config.stateDir),
        );
        directory = path.join(
          "D:/_heavy_cache/k3code-colab/instances",
          Hex.encode(digest).slice(0, 24),
        );
      }
      const command = (yield* fs.exists(localUv)) ? localUv : "uv";
      const args = ["run", "--no-config", "--no-project", "--script", script];
      const env: Record<string, string> = { K3_COLAB_HOME: directory };
      if (heavy) env.UV_CACHE_DIR = "D:/_heavy_cache/uv-cache";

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
      const action = request.action === "stop" ? "stop:" + request.jobId : request.action;
      const result = yield* runner.run({
        command,
        args: [...args, "--dashboard", action],
        env,
        cwd: dir,
        timeout: "150 seconds",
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
