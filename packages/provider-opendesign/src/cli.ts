import * as Clock from "effect/Clock";
import * as Fiber from "effect/Fiber";
import { ProviderDriverKind } from "@t3tools/contracts";
import { ProviderAdapterProtocolError } from "@t3tools/provider-core/server/ProviderAdapter";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveCommandPath, resolveSpawnCommand } from "@t3tools/shared/shell";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import type { OpenDesignSettings } from "./settings.ts";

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
  if (/ECONNREFUSED|fetch failed|ENOTFOUND|ECONNRESET/i.test(detail))
    return "OpenDesign 本体に接続できません。起動状態と接続先を確認してください。";
  if (/\b5\d\d\b/.test(detail)) return "OpenDesign のサーバーでエラーが発生しました。";
  return undefined;
}

export const makeCli = Effect.fn("OpenDesign.makeCli")(function* (
  config: OpenDesignSettings,
  env: NodeJS.ProcessEnv,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const windows = (yield* HostProcess.Platform) === "win32";
  const name = windows && config.binaryPath === "od" ? "od.cmd" : config.binaryPath;
  const command = yield* resolveCommandPath(name, { env });
  const execute = Effect.fn("OpenDesign.execute")(
    function* (
      args: string[],
      prompt: string | undefined,
      onLine: (line: string) => Effect.Effect<void, ProviderAdapterProtocolError>,
    ) {
      if (!command)
        return yield* problem(
          "OpenDesign CLI が見つかりません。実行ファイルのパスを確認してください。",
        );
      const spawn = yield* resolveSpawnCommand(command, args, { env });
      const child = yield* spawner.spawn(
        ChildProcess.make(spawn.command, spawn.args, {
          env,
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
  const connect = Effect.gen(function* () {
    if (config.agentId && !isId(config.agentId))
      return yield* problem("エージェント ID を確認してください。");
    yield* list("k3-connectivity-probe");
  });
  return {
    identify,
    connect,
    probe: Effect.andThen(identify, connect),
    create: Effect.gen(function* () {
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
    start: Effect.fn("OpenDesign.start")(function* (ref: string, prompt: string, runId: string) {
      const [projectId, conversationId, ...rest] = ref.split(":");
      if (!isId(projectId) || !isId(conversationId) || rest.length) return yield* invalid();
      const digest = yield* Effect.promise(() =>
        crypto.subtle.digest("SHA-256", new TextEncoder().encode(ref + ":" + runId)),
      );
      const requestId = Buffer.from(digest).toString("hex");
      const response = yield* call(
        [
          "run",
          "start",
          "--project",
          projectId,
          "--conversation",
          conversationId,
          "--client-request-id",
          requestId,
          "--prompt-file",
          "-",
          "--json",
          ...(config.agentId ? ["--agent", config.agentId] : []),
        ],
        prompt,
      ).pipe(
        Effect.flatMap(Schema.decodeEffect(run)),
        Effect.mapError((cause) => (isProtocolError(cause) ? cause : invalid())),
        Effect.result,
      );
      if (response._tag === "Success") return response.success.runId;
      // 受付後に応答だけが失われても、新しい実行を作らず既存の監視へ戻る。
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
