import * as NodeServices from "@effect/platform-node/NodeServices";
import { afterEach, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import {
  DEFAULT_SERVER_SETTINGS,
  ProviderInstanceId,
  ProviderSessionId,
  ThreadId,
} from "@t3tools/contracts";
import { noCompatibilityPolicy } from "@t3tools/provider-core/server/compatibility";
import * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import { ProviderAdapterRuntimePolicy } from "@t3tools/provider-core/server/ProviderAdapter";
import * as Option from "effect/Option";
import { makeAdapter, runEnd } from "./adapter.ts";
import {
  desktopDaemonUrl,
  DEFAULT_MODEL_SLUG,
  makeCli,
  diagnostic,
  openDesignModelSlug,
  parseAgents,
  parseOpenDesignModelSlug,
  startArgs,
} from "./cli.ts";
import {
  openDesignLaunchCandidates,
  openDesignLaunchForExecutable,
  resolveOpenDesignLaunch,
} from "./install.ts";
import { OpenDesignDriver, openDesignModels, openDesignSubProviders } from "./server.ts";

it.effect("切り替え先の仮スレッドに会話を割り当て、次回は同じ会話を使う", () =>
  Effect.gen(function* () {
    const instanceId = ProviderInstanceId.make("opendesign");
    const threadId = ThreadId.make("handoff");
    const providerSessionId = ProviderSessionId.make("od-session");
    const runtimePolicy = ProviderAdapterRuntimePolicy.make({
      runtimeMode: "full-access",
      interactionMode: "default",
      cwd: null,
    });
    const input = {
      threadId,
      providerSessionId,
      runtimePolicy,
      modelSelection: { instanceId, model: "amr:example" },
    };
    let created = 0;
    const cli = yield* makeCli(OpenDesignDriver.defaultConfig(), {});
    const adapter = makeAdapter(instanceId, {
      ...cli,
      probe: Effect.undefined,
      create: Effect.sync(() => "project:chat-" + ++created),
    });
    const session = yield* adapter.openSession(input);
    const first = yield* session.ensureThread(input);
    const pending = { ...first, nativeThreadRef: null };
    const adopted = yield* session.ensureThread({ ...input, existingProviderThread: pending });
    expect(adopted.id).toBe(pending.id);
    expect(adopted.nativeThreadRef?.nativeId).toBe("project:chat-2");
    const resumed = yield* session.ensureThread({ ...input, existingProviderThread: adopted });
    expect(resumed.nativeThreadRef).toEqual(adopted.nativeThreadRef);
    expect(created).toBe(2);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it("デスクトップの待受が一つのときだけローカル接続先に使う", () => {
  expect(desktopDaemonUrl("52787\r\n")).toBe("http://127.0.0.1:52787");
  for (const output of ["", "0", "65536", "52787\n52788", "http://example.org"]) {
    expect(desktopDaemonUrl(output)).toBeUndefined();
  }
});

it("連続タスクの途中の成功を確定せず、中止先を次の実行に切り替える", () => {
  const first = runEnd("r1", {
    status: "succeeded",
    strategyTask: { terminal: false, activeRunId: "r2" },
  });
  expect(first).toEqual({ run: "r2", status: undefined });
  const second = runEnd(first.run, {
    status: "succeeded",
    strategyTask: { terminal: false, activeRunId: "r2", nextRunId: "r3" },
  });
  expect(second).toEqual({ run: "r3", status: undefined });
  expect(runEnd(second.run, { status: "failed", strategyTask: { terminal: true } }).status).toBe(
    "failed",
  );
  expect(
    runEnd("r1", {
      status: "succeeded",
      strategyTask: { terminal: false, activeRunId: "x & echo" },
    }),
  ).toEqual({ run: "r1", status: undefined });
});

it("個別の実行が成功してもタスク全体の停止と中止を優先する", () => {
  for (const outcome of ["blocked", "canceled"]) {
    expect(
      runEnd("r1", { status: "succeeded", strategyTask: { terminal: true, outcome } }).status,
    ).toBe(outcome);
  }
});

it("壊れた要素だけを捨てて、読めたエージェントは使う", () => {
  const parsed = parseAgents({
    agents: [
      { id: "claude", name: "Claude Code", available: true, models: [{ id: "sonnet" }] },
      { unexpected: true },
    ],
  });
  expect(parsed.agents.map((agent) => agent.id)).toEqual(["claude"]);
  expect(parsed.incomplete).toBe(true);
  expect(parseAgents({ agents: [{ id: "claude" }] }).incomplete).toBe(false);
});

it.effect("デーモンに届かない一覧は incomplete として前回のモデル保持に回す", () =>
  Effect.gen(function* () {
    const cli = yield* makeCli(
      { ...OpenDesignDriver.defaultConfig(), enabled: true },
      { OD_DAEMON_URL: "http://127.0.0.1:1" },
    );
    expect(yield* cli.agents).toEqual({ agents: [], incomplete: true });
  }).pipe(Effect.provide(NodeServices.layer)),
);

it("送信できない文字を含むモデル ID と重複したエージェント見出しを落とす", () => {
  const agents = [
    { id: "a", name: "Same", available: true, models: [{ id: "sonnet" }, { id: "opus[1m]" }] },
    { id: "b", name: "Same", available: true, models: [{ id: "k3" }] },
  ];
  expect(openDesignModels(agents).map((model) => model.slug)).toEqual([
    DEFAULT_MODEL_SLUG,
    "a:sonnet",
    "b:k3",
  ]);
  expect(openDesignSubProviders(agents)).toEqual([{ name: "Same" }]);
});

it.effect("macOS では PATH 上の od（8 進ダンプ）を OpenDesign と見なさない", () =>
  Effect.gen(function* () {
    let spawns = 0;
    const spawner = ChildProcessSpawner.make(() =>
      Effect.sync(() => {
        spawns++;
        return ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(1),
          exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
          exitStatus: Effect.never,
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          unref: Effect.succeed(Effect.void),
          stdin: Sink.drain,
          stdout: Stream.empty,
          stderr: Stream.empty,
          all: Stream.empty,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
        });
      }),
    );
    const cli = yield* makeCli(
      { ...OpenDesignDriver.defaultConfig(), enabled: true },
      { PATH: "/usr/bin" },
    ).pipe(
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.provideService(HostProcess.Platform, "darwin"),
    );
    const identified = yield* Effect.result(cli.identify);
    expect(spawns).toBe(0);
    expect(identified._tag).toBe("Failure");
  }).pipe(Effect.provide(NodeServices.layer)),
);

it("診断には認証情報や本文を含めない", () => {
  expect(diagnostic("401 unauthorized token=secret")).toContain("認証");
  expect(diagnostic("insufficient_quota secret")).toContain("利用枠");
  expect(diagnostic("401 unauthorized token=secret")).not.toContain("secret");
  expect(diagnostic("unexpected secret")).toBeUndefined();
});

it("デーモン未起動は何をすればよいかを伝える", () => {
  expect(diagnostic("fetch failed: connect ECONNREFUSED 127.0.0.1:7456")).toContain(
    "Open Design を起動",
  );
});

it("od が無い環境では Open Design のインストール先から起動先を組み立てる", () => {
  const join = (...segments: string[]) => segments.join("/");
  const dirname = (path: string) => path.slice(0, path.lastIndexOf("/"));
  const windows = openDesignLaunchCandidates({
    env: { LOCALAPPDATA: "C:/Users/u/AppData/Local" },
    platform: "win32",
    join,
    dirname,
  });
  expect(windows[0]?.command).toBe("C:/Users/u/AppData/Local/Programs/Open Design/Open Design.exe");
  expect(windows[0]?.cli).toBe(
    "C:/Users/u/AppData/Local/Programs/Open Design/resources/app/prebundled/daemon/daemon-cli.mjs",
  );
  const macos = openDesignLaunchCandidates({ env: {}, platform: "darwin", join, dirname });
  expect(macos[0]?.command).toBe("/Applications/Open Design.app/Contents/MacOS/Open Design");
  const explicit = openDesignLaunchCandidates({
    env: { OD_ELECTRON: "/x/Open Design.exe", OD_CLI: "/x/daemon-cli.mjs" },
    platform: "win32",
    join,
    dirname,
  });
  expect(explicit[0]).toEqual({ command: "/x/Open Design.exe", cli: "/x/daemon-cli.mjs" });
});

it("実行ファイルに Open Design 本体を指定されたら隣の daemon-cli を使う", () => {
  const join = (...segments: string[]) => segments.join("/");
  const dirname = (path: string) => path.slice(0, path.lastIndexOf("/"));
  const windows = openDesignLaunchForExecutable({
    executable: "C:/Apps/Open Design/Open Design.exe",
    platform: "win32",
    join,
    dirname,
  });
  expect(windows[0]?.cli).toBe(
    "C:/Apps/Open Design/resources/app/prebundled/daemon/daemon-cli.mjs",
  );
  const macos = openDesignLaunchForExecutable({
    executable: "/Applications/Open Design.app/Contents/MacOS/Open Design",
    platform: "darwin",
    join,
    dirname,
  });
  expect(macos[0]?.cli).toBe(
    "/Applications/Open Design.app/Contents/Resources/app/prebundled/daemon/daemon-cli.mjs",
  );
});

it.effect("見つけた Open Design 本体を Node として起動する", () =>
  Effect.gen(function* () {
    const launch = yield* resolveOpenDesignLaunch({
      env: { OD_ELECTRON: process.execPath, OD_CLI: process.execPath },
      platform: "win32",
    });
    expect(launch?.command).toBe(process.execPath);
    expect(launch?.args).toEqual([process.execPath]);
    expect(launch?.env).toEqual({ ELECTRON_RUN_AS_NODE: "1" });
    const missing = yield* resolveOpenDesignLaunch({
      env: { LOCALAPPDATA: "C:/nonexistent-open-design" },
      platform: "win32",
    });
    expect(missing).toBeUndefined();
  }).pipe(Effect.provide(NodeServices.layer)),
);

it("エージェントとモデルの選択を agent:model で往復させる", () => {
  expect(parseOpenDesignModelSlug(DEFAULT_MODEL_SLUG)).toEqual({
    agentId: undefined,
    modelId: DEFAULT_MODEL_SLUG,
  });
  expect(parseOpenDesignModelSlug("claude:sonnet")).toEqual({
    agentId: "claude",
    modelId: "sonnet",
  });
  expect(parseOpenDesignModelSlug(openDesignModelSlug("pi", "anthropic/claude-haiku-4-5"))).toEqual(
    { agentId: "pi", modelId: "anthropic/claude-haiku-4-5" },
  );
});

it("既定のモデルでは --model を渡さず、選択したエージェントとモデルだけを送る", () => {
  const base = { projectId: "p1", conversationId: "c1", requestId: "r" };
  const fallback = startArgs({ ...base, agentId: undefined, modelId: DEFAULT_MODEL_SLUG });
  expect(fallback).not.toContain("--agent");
  expect(fallback).not.toContain("--model");
  const chosen = startArgs({ ...base, agentId: "claude", modelId: "sonnet" });
  expect(chosen[chosen.indexOf("--agent") + 1]).toBe("claude");
  expect(chosen[chosen.indexOf("--model") + 1]).toBe("sonnet");
});

it("利用できるエージェントのモデルだけを、エージェント名でまとめて並べる", () => {
  const models = openDesignModels([
    { id: "amr", name: "AMR", available: false, models: [{ id: "unavailable" }] },
    {
      id: "claude",
      name: "Claude Code",
      available: true,
      models: [{ id: "sonnet", label: "Sonnet (alias)" }, { id: DEFAULT_MODEL_SLUG }],
    },
  ]);
  expect(models.map((model) => model.slug)).toEqual([
    DEFAULT_MODEL_SLUG,
    "claude:sonnet",
    "claude:default",
  ]);
  expect(models[1]?.name).toBe("Sonnet (alias)");
  expect(models[1]?.subProvider).toBe("Claude Code");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it.effect("デーモンから利用枠を読み取り、届かなければ取得できない旨を返す", () =>
  Effect.gen(function* () {
    const requests: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: Parameters<typeof fetch>[0]) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        requests.push(url);
        if (!url.startsWith("http://127.0.0.1:7456/")) throw new TypeError("fetch failed");
        const body = url.endsWith("/api/workspace/directory")
          ? { items: [{ workspaceId: "ws_live", isDefault: true }] }
          : url.endsWith("/api/workspace/billing/preflight?workspaceId=ws_live")
            ? {
                preflight: {
                  workspaceId: "ws_live",
                  balanceUsd: "2",
                  codingPlan: {
                    tier: "pro",
                    windows: [{ durationSeconds: 18_000, usedCredits: "25", limitCredits: "100" }],
                  },
                },
              }
            : undefined;
        return body === undefined
          ? new Response("{}", { status: 404, headers: { "content-type": "application/json" } })
          : new Response(JSON.stringify(body), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
      }),
    );
    const cli = yield* makeCli(
      { ...OpenDesignDriver.defaultConfig(), enabled: true },
      { OD_DAEMON_URL: "http://127.0.0.1:7456" },
    );
    const usage = yield* cli.usage;
    expect(usage.authStatus).toBe("authenticated");
    expect(usage.workspaceId).toBe("ws_live");
    expect(usage.planLabel).toBe("OpenDesign · Pro · $2.00");
    expect(usage.limits.windows[0]?.id).toBe("opendesign_18000");
    expect(usage.limits.windows[0]?.usedPercent).toBe(25);
    expect(requests).toEqual([
      "http://127.0.0.1:7456/api/workspace/directory",
      "http://127.0.0.1:7456/api/workspace/billing/preflight?workspaceId=ws_live",
    ]);

    const unreachable = yield* makeCli(
      { ...OpenDesignDriver.defaultConfig(), enabled: true },
      { OD_DAEMON_URL: "http://127.0.0.1:1" },
    );
    const fallback = yield* unreachable.usage;
    expect(fallback.authStatus).toBe("unknown");
    expect(fallback.limits.unavailable?.message).toBe("OpenDesign の利用枠を取得できません。");
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("準備完了したスナップショットに利用枠と認証状態を載せる", () =>
  Effect.gen(function* () {
    let directoryFailure: "none" | "serverError" | "unauthorized" = "none";
    let preflightStatus = 200;
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: Parameters<typeof fetch>[0]) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url.endsWith("/api/agents")) return json({ agents: [] });
        if (url.endsWith("/api/workspace/directory")) {
          if (directoryFailure === "serverError") return json({}, 500);
          if (directoryFailure === "unauthorized") return json({}, 401);
          return json({ items: [{ workspaceId: "ws_live", isDefault: true }] });
        }
        if (preflightStatus !== 200) return json({}, preflightStatus);
        return json({
          preflight: {
            workspaceId: "ws_live",
            balanceUsd: "2",
            codingPlan: {
              tier: "pro",
              windows: [{ durationSeconds: 18_000, usedCredits: "25", limitCredits: "100" }],
            },
          },
        });
      }),
    );
    const spawner = ChildProcessSpawner.make((command) =>
      Effect.sync(() => {
        if (!ChildProcess.isStandardCommand(command)) throw new Error("標準コマンドが必要です");
        const args = command.args.map(String);
        const output = args.includes("--help")
          ? "od run start --project p --prompt-file - --client-request-id r\nod run watch r\n"
          : JSON.stringify({ runs: [] });
        return ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(123),
          exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
          exitStatus: Effect.never,
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          unref: Effect.succeed(Effect.void),
          stdin: Sink.drain,
          stdout: Stream.make(new TextEncoder().encode(output)),
          stderr: Stream.empty,
          all: Stream.empty,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
        });
      }),
    );
    const host = ProviderHost.ProviderHost.of({
      compatibility: noCompatibilityPolicy,
      paths: {
        cwd: process.cwd(),
        baseDir: process.cwd(),
        stateDir: process.cwd(),
        providerStatusCacheDir: process.cwd(),
        attachmentsDir: process.cwd(),
      },
      settings: {
        get: Effect.succeed(DEFAULT_SERVER_SETTINGS),
        withSnapshot: (use) => use(DEFAULT_SERVER_SETTINGS),
        changes: Stream.empty,
        subscribe: Effect.succeed(Stream.empty),
      },
      shouldRunBackgroundWork: () => Effect.succeed(true),
      resolveAttachmentPath: () => null,
      credentials: (namespace, bindingId) =>
        Effect.sync(() => ({
          binding: { owner: "t3" as const, key: `${namespace}:${bindingId}` },
          get: Effect.succeed(Option.none<Uint8Array>()),
          set: () => Effect.void,
          remove: Effect.void,
        })),
    });
    const provider = yield* OpenDesignDriver.create({
      instanceId: ProviderInstanceId.make("opendesign-snapshot-test"),
      displayName: undefined,
      environment: [{ name: "OD_DAEMON_URL", value: "http://127.0.0.1:7456", sensitive: false }],
      enabled: true,
      config: { ...OpenDesignDriver.defaultConfig(), binaryPath: process.execPath, enabled: true },
    }).pipe(
      Effect.provideService(ProviderHost.ProviderHost, host),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    );
    const snapshot = yield* provider.snapshot.refresh;
    expect(snapshot.auth).toMatchObject({
      status: "authenticated",
      type: "opendesign",
      label: "OpenDesign · Pro · $2.00",
      workspaceId: "ws_live",
    });
    expect(snapshot.usageLimits?.unavailable).toBeUndefined();
    expect(snapshot.usageLimits?.windows[0]?.id).toBe("opendesign_18000");
    expect(snapshot.usageLimits?.windows[0]?.usedPercent).toBe(25);

    preflightStatus = 500;
    const preflightFailed = yield* provider.snapshot.refresh;
    expect(preflightFailed.auth).toMatchObject({
      status: "authenticated",
      type: "opendesign",
      label: "OpenDesign · Pro · $2.00",
      workspaceId: "ws_live",
    });
    expect(preflightFailed.usageLimits?.windows[0]?.id).toBe("opendesign_18000");

    preflightStatus = 200;
    directoryFailure = "serverError";
    const transientlyFailed = yield* provider.snapshot.refresh;
    expect(transientlyFailed.auth).toMatchObject({
      status: "authenticated",
      type: "opendesign",
      label: "OpenDesign · Pro · $2.00",
      workspaceId: "ws_live",
    });

    directoryFailure = "unauthorized";
    const signedOut = yield* provider.snapshot.refresh;
    expect(signedOut.auth).toMatchObject({ status: "unauthenticated", type: "opendesign" });
    expect(signedOut.auth.workspaceId).toBeUndefined();

    directoryFailure = "none";
    const signedIn = yield* provider.snapshot.refresh;
    expect(signedIn.auth).toMatchObject({
      status: "authenticated",
      type: "opendesign",
      label: "OpenDesign · Pro · $2.00",
      workspaceId: "ws_live",
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("Windows の定期確認では起動せず、利用開始とポート変更時に接続を復旧する", () =>
  Effect.gen(function* () {
    const launches: string[] = [];
    let port = "52701";
    const spawner = ChildProcessSpawner.make((command) =>
      Effect.sync(() => {
        if (!ChildProcess.isStandardCommand(command)) throw new Error("標準コマンドが必要です");
        const env = command.options.env;
        const discovery = command.command === "powershell.exe";
        if (discovery) launches.push(String(env?.K3_OD_DESKTOP ?? ""));
        const connected = env?.OD_DAEMON_URL === "http://127.0.0.1:" + port;
        const ok = discovery ? !!env?.K3_OD_DESKTOP : connected;
        const output = discovery ? port : JSON.stringify({ runs: [] });
        const bytes = (value: string) => Stream.make(new TextEncoder().encode(value));
        return ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(123),
          exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(ok ? 0 : 1)),
          exitStatus: Effect.never,
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          unref: Effect.succeed(Effect.void),
          stdin: Sink.drain,
          stdout: ok ? bytes(output) : Stream.empty,
          stderr: ok ? Stream.empty : bytes("ECONNREFUSED"),
          all: Stream.empty,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
        });
      }),
    );
    const cli = yield* makeCli(OpenDesignDriver.defaultConfig(), {
      PATH: "",
      OD_ELECTRON: process.execPath,
      OD_CLI: process.execPath,
    }).pipe(
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.provideService(HostProcess.Platform, "win32"),
    );
    expect((yield* Effect.result(cli.connect))._tag).toBe("Failure");
    expect(launches).toEqual([""]);
    yield* Effect.all([cli.reconnect, cli.reconnect], { concurrency: "unbounded" });
    port = "63038";
    yield* cli.reconnect;
    yield* cli.connect;
    expect(launches).toEqual(["", process.execPath, process.execPath]);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("開始応答が消失したとき同一依頼の実行だけを復元し、再送しない", () =>
  Effect.gen(function* () {
    let requestId = "";
    let starts = 0;
    const spawner = ChildProcessSpawner.make((command) =>
      Effect.sync(() => {
        if (!ChildProcess.isStandardCommand(command)) throw new Error("標準コマンドが必要です");
        const args = command.args.map(String);
        const start = args.includes("start");
        if (start) {
          starts++;
          requestId = args[args.indexOf("--client-request-id") + 1] ?? "";
        }
        const match = {
          id: "accepted",
          clientRequestId: requestId,
          projectId: "p1",
          conversationId: "c1",
        };
        const output = JSON.stringify({
          runs: [
            { ...match, id: "other", conversationId: "c2" },
            { ...match, id: "older", clientRequestId: "old" },
            match,
          ],
        });
        return ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(123),
          exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(start ? 1 : 0)),
          exitStatus: Effect.never,
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          unref: Effect.succeed(Effect.void),
          stdin: Sink.drain,
          stdout: start ? Stream.empty : Stream.make(new TextEncoder().encode(output)),
          stderr: Stream.empty,
          all: Stream.empty,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
        });
      }),
    );
    const cli = yield* makeCli(
      { ...OpenDesignDriver.defaultConfig(), binaryPath: process.execPath },
      {},
    ).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner));
    expect(
      yield* cli.start("p1:c1", "test", "run-1", {
        agentId: undefined,
        modelId: DEFAULT_MODEL_SLUG,
      }),
    ).toBe("accepted");
    expect(starts).toBe(1);
    expect(requestId).toMatch(/^[a-f0-9]{64}$/);
  }).pipe(Effect.provide(NodeServices.layer)),
);
