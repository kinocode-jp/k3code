import * as Semaphore from "effect/Semaphore";
import * as Clock from "effect/Clock";
import * as Fiber from "effect/Fiber";
import { ProviderDriverKind } from "@t3tools/contracts";
import { ProviderAdapterProtocolError } from "@t3tools/provider-core/server/ProviderAdapter";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveCommandPath, resolveSpawnCommand } from "@t3tools/shared/shell";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import type { OpenDesignSettings } from "./settings.ts";
import { resolveOpenDesignLaunch, type OpenDesignLaunch } from "./install.ts";
import { openDesignDaemonUsageUnavailable, readOpenDesignDaemonUsage } from "./usage.ts";

export const driver = ProviderDriverKind.make("opendesign");
export const problem = (detail: string) => new ProviderAdapterProtocolError({ driver, detail });
const id = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_][a-zA-Z0-9_-]*$/));
const isId = Schema.is(id);
const isProtocolError = Schema.is(ProviderAdapterProtocolError);
const project = Schema.fromJsonString(
  Schema.Struct({ project: Schema.Struct({ id }), conversationId: id }),
);
const run = Schema.fromJsonString(Schema.Struct({ runId: id }));
const runs = Schema.fromJsonString(
  Schema.Struct({
    runs: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        clientRequestId: Schema.optional(Schema.NullOr(Schema.String)),
        conversationId: Schema.optional(Schema.NullOr(Schema.String)),
        projectId: Schema.optional(Schema.NullOr(Schema.String)),
      }),
    ),
  }),
);
const event = Schema.fromJsonString(Schema.Struct({ event: Schema.String, data: Schema.Unknown }));
const invalid = () => problem("OpenDesign CLI の応答を読み取れませんでした。");

export const DEFAULT_MODEL_SLUG = "default";
const DEFAULT_DAEMON_URL = "http://127.0.0.1:7456";
const choiceId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_][A-Za-z0-9_ @./():+-]*$/));
const isChoiceId = Schema.is(choiceId);
const agentEntry = Schema.Struct({
  id: Schema.String,
  name: Schema.optional(Schema.String),
  available: Schema.optional(Schema.Boolean),
  models: Schema.optional(
    Schema.Array(Schema.Struct({ id: Schema.String, label: Schema.optional(Schema.String) })),
  ),
});
export type OpenDesignAgent = typeof agentEntry.Type;
export interface OpenDesignAgents {
  readonly agents: ReadonlyArray<OpenDesignAgent>;
  /** 一部または全部を読めなかった。前回のモデル一覧を残す判断に使う。 */
  readonly incomplete: boolean;
}
export interface OpenDesignModelChoice {
  readonly agentId: string | undefined;
  readonly modelId: string;
}
/** 一覧の形が変わっても、壊れた要素だけを捨てて読める分は使う。 */
const agentsBody = Schema.Struct({ agents: Schema.Array(Schema.Unknown) });
export function parseAgents(payload: typeof agentsBody.Type): OpenDesignAgents {
  const agents = payload.agents.filter(Schema.is(agentEntry));
  return { agents, incomplete: agents.length !== payload.agents.length };
}
export const isOpenDesignModelId = isChoiceId;

// エージェント間でモデル ID が重複するため、選択は `agent:model` で表す。
export const openDesignModelSlug = (agentId: string, modelId: string) => `${agentId}:${modelId}`;

export function parseOpenDesignModelSlug(slug: string): OpenDesignModelChoice {
  const separator = slug.indexOf(":");
  return separator <= 0
    ? { agentId: undefined, modelId: slug }
    : { agentId: slug.slice(0, separator), modelId: slug.slice(separator + 1) };
}

// `default` は「CLI の設定に任せる」の意味なので、モデルとして送らない。
export function startArgs(input: {
  readonly projectId: string;
  readonly conversationId: string;
  readonly requestId: string;
  readonly agentId: string | undefined;
  readonly modelId: string;
}): string[] {
  return [
    "run",
    "start",
    "--project",
    input.projectId,
    "--conversation",
    input.conversationId,
    "--client-request-id",
    input.requestId,
    "--prompt-file",
    "-",
    "--json",
    ...(input.agentId ? ["--agent", input.agentId] : []),
    ...(input.modelId === DEFAULT_MODEL_SLUG ? [] : ["--model", input.modelId]),
  ];
}

/** デーモン未起動だけで起きる失敗。起動を待って再試行する価値がある。 */
export const isDaemonUnreachable = (detail: string) =>
  /ECONNREFUSED|fetch failed|ENOTFOUND|ECONNRESET|UND_ERR_SOCKET|EPIPE|ローカルのデーモンに接続できません/i.test(
    detail,
  );

// CLI の出力には認証情報や入力本文が含まれ得るため、既知の原因だけを表示する。
export function diagnostic(detail: string) {
  if (/\b401\b|unauthorized|invalid[_ -]api[_ -]key|authentication[_ -]required/i.test(detail))
    return "OpenDesign の認証に失敗しました。ログイン状態と API キーを確認してください。";
  if (/\b402\b|quota|insufficient[_ -](credits|balance)/i.test(detail))
    return "OpenDesign の利用枠またはクレジット残高を確認してください。";
  if (/\b403\b|forbidden|capabilities-required/i.test(detail))
    return "OpenDesign で実行権限が不足しています。";
  if (/\b429\b|rate[_ -]limit/i.test(detail))
    return "OpenDesign のリクエスト上限に達しました。時間を置いてください。";
  if (isDaemonUnreachable(detail))
    return "Open Design を起動してから更新してください。ローカルのデーモンに接続できません。";
  if (/\b5\d\d\b/.test(detail)) return "OpenDesign のサーバーでエラーが発生しました。";
  return undefined;
}

// Windows 版は起動ごとに空きポートを使う。デスクトップ本体の別の待受には接続しない。
const findDesktopPort = String.raw`
$ErrorActionPreference = 'Stop'
$timer = [Diagnostics.Stopwatch]::StartNew()
$launches = 0
do {
  $apps = @(Get-CimInstance Win32_Process -Filter "Name='Open Design.exe'" |
    Where-Object { $_.SessionId -eq [Diagnostics.Process]::GetCurrentProcess().SessionId })
  $daemons = @($apps | Where-Object { $_.CommandLine -like '*\prebundled\daemon\daemon-sidecar.mjs"*' })
  $web = @($apps | Where-Object { $_.CommandLine -like '*\prebundled\web-sidecar.mjs"*' })
  if ($daemons.Count -eq 1 -and (!$env:K3_OD_DESKTOP -or $web.Count -eq 1)) {
    $ports = @(Get-NetTCPConnection -State Listen -LocalAddress 127.0.0.1 -OwningProcess $daemons[0].ProcessId -ErrorAction SilentlyContinue)
    if ($ports.Count -eq 1) {
      if (!$env:K3_OD_DESKTOP) { $ports[0].LocalPort; exit 0 }
      $ready = Get-NetTCPConnection -State Listen -LocalAddress 127.0.0.1 -OwningProcess $web[0].ProcessId -ErrorAction SilentlyContinue
      if ($ready) { $ports[0].LocalPort; exit 0 }
    }
  }
  if (!$env:K3_OD_DESKTOP) { exit 1 }
  if (!($apps | Where-Object { $_.CommandLine -notlike '*daemon-cli.mjs*' })) {
    if ($launches -ge 2) { exit 1 }
    Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
    Start-Process -FilePath $env:K3_OD_DESKTOP -WindowStyle Hidden
    $launches++
  }
  Start-Sleep -Milliseconds 1500
} while ($timer.Elapsed.TotalSeconds -lt 150)
exit 1`;
export function desktopDaemonUrl(output: string) {
  const port = output.trim();
  return /^[1-9][0-9]{0,4}$/.test(port) && Number(port) <= 65535
    ? "http://127.0.0.1:" + port
    : undefined;
}

export const makeCli = Effect.fn("OpenDesign.makeCli")(function* (
  config: OpenDesignSettings,
  env: NodeJS.ProcessEnv,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const platform = yield* HostProcess.Platform;
  const windows = platform === "win32";
  const name = windows && config.binaryPath === "od" ? "od.cmd" : config.binaryPath;
  // macOS と Linux の `od` は 8 進ダンプなので、既定の名前では PATH を見ずにインストール先を探す。
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // ラッパーだけが別のポートを選ぶと、CLI は成功してもモデル一覧の HTTP 接続が失敗する。
  const useDesktop = windows && config.binaryPath === "od" && !env.OD_DAEMON_URL;
  let daemonUrl = useDesktop ? DEFAULT_DAEMON_URL : env.OD_DAEMON_URL;
  const gate = yield* Semaphore.make(1);
  const discover = Effect.fn("OpenDesign.discover")(
    function* (launch: boolean) {
      const desktop = launch
        ? yield* resolveOpenDesignLaunch({ env, platform }).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.provideService(Path.Path, path),
          )
        : undefined;
      const child = yield* spawner.spawn(
        ChildProcess.make(
          "powershell.exe",
          ["-NoProfile", "-NonInteractive", "-Command", findDesktopPort],
          {
            stdin: "ignore",
            stderr: "ignore",
            stdout: "pipe",
            extendEnv: true,
            env: { K3_OD_DESKTOP: desktop?.command ?? "" },
          },
        ),
      );
      const output = yield* child.stdout.pipe(
        Stream.decodeText(),
        Stream.runFold(
          () => "",
          (a, b) => a + b,
        ),
      );
      return (yield* child.exitCode) === 0 ? desktopDaemonUrl(output) : undefined;
    },
    Effect.scoped,
    (effect, launch) =>
      effect.pipe(
        Effect.timeout(launch ? "155 seconds" : "6 seconds"),
        Effect.orElseSucceed(() => undefined),
      ),
  );
  const fromPath = () =>
    config.binaryPath === "od" && !windows
      ? Effect.succeed(null)
      : resolveCommandPath(name, { env });
  let resolved:
    | { readonly command: string; readonly launch: OpenDesignLaunch | undefined }
    | undefined;
  // 未解決の間は毎回探し直す。Open Design を後から導入しても再起動なしで復旧させる。
  const resolveTarget = Effect.gen(function* () {
    if (resolved) return resolved;
    const executable = yield* fromPath();
    const launch =
      executable === null
        ? config.binaryPath === "od"
          ? yield* resolveOpenDesignLaunch({ env, platform })
          : undefined
        : yield* resolveOpenDesignLaunch({ env, platform, executable });
    const command = launch?.command ?? executable;
    if (command === null || command === undefined) return undefined;
    resolved = { command, launch };
    return resolved;
  }).pipe(Effect.provideService(FileSystem.FileSystem, fs), Effect.provideService(Path.Path, path));
  const execute = Effect.fn("OpenDesign.execute")(
    function* (
      args: string[],
      prompt: string | undefined,
      onLine: (line: string) => Effect.Effect<void, ProviderAdapterProtocolError>,
    ) {
      const target = yield* resolveTarget;
      if (!target)
        return yield* problem(
          "OpenDesign CLI が見つかりません。Open Design を導入するか、実行ファイルのパスを指定してください。",
        );
      const spawnEnv = {
        ...env,
        ...target.launch?.env,
        ...(daemonUrl ? { OD_DAEMON_URL: daemonUrl } : {}),
      };
      const spawn = yield* resolveSpawnCommand(
        target.command,
        [...(target.launch?.args ?? []), ...args],
        { env: spawnEnv },
      );
      const child = yield* spawner.spawn(
        ChildProcess.make(spawn.command, spawn.args, {
          env: spawnEnv,
          extendEnv: false,
          shell: spawn.shell,
          stderr: "pipe",
          stdin: prompt === undefined ? "ignore" : Stream.make(new TextEncoder().encode(prompt)),
        }),
      );
      const errors = yield* child.stderr.pipe(
        Stream.decodeText(),
        Stream.runFold(
          () => "",
          (buffer, chunk) => (buffer + chunk).slice(-4096),
        ),
        Effect.forkScoped,
      );
      yield* child.stdout.pipe(
        Stream.decodeText(),
        Stream.splitLines,
        Stream.filter((line) => line.trim().length > 0),
        Stream.runForEach(onLine),
      );
      const code = yield* child.exitCode;
      if (code !== 0)
        return yield* problem(
          diagnostic(yield* Fiber.join(errors)) ??
            "OpenDesign CLI の実行に失敗しました。終了コード " + code,
        );
    },
    Effect.scoped,
    Effect.mapError((cause) =>
      isProtocolError(cause) ? cause : problem("OpenDesign CLI と通信できませんでした。"),
    ),
  );
  const call = Effect.fn("OpenDesign.call")(function* (args: string[], prompt?: string) {
    let result = "";
    yield* execute(args, prompt, (line) =>
      Effect.sync(() => {
        result += line + "\n";
      }),
    ).pipe(
      Effect.timeoutOrElse({
        duration: "20 seconds",
        orElse: () => Effect.fail(problem("OpenDesign CLI が応答しません。")),
      }),
    );
    return result;
  });
  const identify = Effect.gen(function* () {
    const help = yield* call(["run", "--help"]);
    if (
      !help.includes("od run start --project") ||
      !help.includes("--prompt-file") ||
      !help.includes("--client-request-id") ||
      !help.includes("od run watch")
    )
      return yield* problem("OpenDesign の od コマンドを指定してください。");
  });
  const list = Effect.fn("OpenDesign.list")(function* (projectId: string) {
    const json = yield* call(["run", "list", "--project", projectId, "--json"]);
    return (yield* Schema.decodeEffect(runs)(json).pipe(Effect.mapError(invalid))).runs;
  });
  const probe = list("k3-connectivity-probe");
  // 定期確認では閉じたアプリを開かない。利用時の復旧だけを直列化する。
  const connect = Effect.fn("OpenDesign.connect")(function* (launch: boolean) {
    if (config.agentId && !isId(config.agentId))
      return yield* problem("エージェント ID を確認してください。");
    const previous = daemonUrl;
    const result = yield* Effect.result(probe);
    if (result._tag === "Success") return;
    const error = result.failure;
    if (!useDesktop || !isDaemonUnreachable(error.detail)) return yield* error;
    const recover = Effect.gen(function* () {
      if (previous !== daemonUrl && (yield* Effect.result(probe))._tag === "Success") return;
      const url = yield* discover(launch);
      if (!url) return yield* error;
      daemonUrl = url;
      yield* probe;
    });
    yield* launch ? gate.withPermits(1)(recover) : recover;
  });
  const ensureDesktop = useDesktop ? connect(true) : Effect.void;
  // od にはエージェント一覧のコマンドがないため、デーモンの HTTP API を読む。
  const agents = Effect.gen(function* () {
    const base = (daemonUrl ?? DEFAULT_DAEMON_URL).replace(/\/+$/, "");
    const body = yield* HttpClient.get(`${base}/api/agents`).pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap(HttpClientResponse.schemaBodyJson(agentsBody)),
      Effect.mapError(() => problem("OpenDesign のエージェント一覧を取得できませんでした。")),
    );
    return parseAgents(body);
  }).pipe(
    Effect.timeoutOrElse({
      duration: "20 seconds",
      orElse: () => Effect.fail(problem("OpenDesign のエージェント一覧を取得できませんでした。")),
    }),
    Effect.provide(FetchHttpClient.layer),
    Effect.orElseSucceed(() => ({ agents: [], incomplete: true }) as OpenDesignAgents),
  );
  // 利用枠もデーモンの HTTP API から読む。古いデーモンや未起動では取得できない旨を返す。
  const usage = Effect.gen(function* () {
    const base = (daemonUrl ?? DEFAULT_DAEMON_URL).replace(/\/+$/, "");
    return yield* readOpenDesignDaemonUsage(base);
  }).pipe(
    Effect.timeoutOrElse({
      duration: "12 seconds",
      orElse: () => openDesignDaemonUsageUnavailable,
    }),
    Effect.provide(FetchHttpClient.layer),
  );
  return {
    identify,
    connect: connect(false),
    reconnect: ensureDesktop,
    useDesktop,
    agents,
    usage,
    probe: Effect.andThen(identify, connect(true)),
    create: Effect.gen(function* () {
      yield* ensureDesktop;
      const json = yield* call([
        "project",
        "create",
        "--name",
        "K3-Code-" + (yield* Clock.currentTimeMillis).toString(36),
        "--json",
      ]);
      const data = yield* Schema.decodeEffect(project)(json).pipe(Effect.mapError(invalid));
      return data.project.id + ":" + data.conversationId;
    }),
    start: Effect.fn("OpenDesign.start")(function* (
      ref: string,
      prompt: string,
      runId: string,
      selection: OpenDesignModelChoice,
    ) {
      const [projectId, conversationId, ...rest] = ref.split(":");
      if (!isId(projectId) || !isId(conversationId) || rest.length) return yield* invalid();
      const agentId = selection.agentId ?? config.agentId;
      if ((agentId && !isChoiceId(agentId)) || !isChoiceId(selection.modelId))
        return yield* problem("OpenDesign のエージェントまたはモデルを確認してください。");
      const digest = yield* Effect.promise(() =>
        crypto.subtle.digest("SHA-256", new TextEncoder().encode(ref + ":" + runId)),
      );
      const requestId = Buffer.from(digest).toString("hex");
      yield* ensureDesktop;
      const response = yield* call(
        startArgs({ projectId, conversationId, requestId, agentId, modelId: selection.modelId }),
        prompt,
      ).pipe(
        Effect.flatMap(Schema.decodeEffect(run)),
        Effect.mapError((cause) => (isProtocolError(cause) ? cause : invalid())),
        Effect.result,
      );
      if (response._tag === "Success") return response.success.runId;
      // 受付後に応答だけが失われても、新しい実行を作らず既存の監視へ戻る。
      if (useDesktop && isDaemonUnreachable(response.failure.detail))
        yield* ensureDesktop.pipe(Effect.ignore);
      const lookup = yield* Effect.result(list(projectId));
      if (lookup._tag === "Success") {
        const accepted = lookup.success.find(
          (item) =>
            item.clientRequestId === requestId &&
            item.conversationId === conversationId &&
            item.projectId === projectId,
        );
        if (accepted && isId(accepted.id)) return accepted.id;
      }
      return yield* problem(
        response.failure.detail +
          " 受付を確認できません。再送前に OpenDesign の実行履歴を確認してください。",
      );
    }),
    watch: (runId: string, receive: (item: typeof event.Type) => Effect.Effect<void>) =>
      execute(["run", "watch", runId], undefined, (line) =>
        Schema.decodeEffect(event)(line).pipe(Effect.mapError(invalid), Effect.flatMap(receive)),
      ),
    cancel: (runId: string) => call(["run", "cancel", runId]).pipe(Effect.asVoid),
  };
});
export type Cli = Effect.Success<ReturnType<typeof makeCli>>;
