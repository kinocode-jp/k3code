import {
  ProviderAdapterProtocolError,
  type ProviderAdapterSessionRuntime,
} from "@t3tools/provider-core/server/ProviderAdapter";
import { type ServerProvider, TextGenerationError } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveSelfInvocation } from "@t3tools/shared/nodeRuntime";
import { createModelCapabilities } from "@t3tools/shared/model";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { AcpRequestError } from "effect-acp/errors";
import {
  AcpProviderCapabilities as base,
  makeAcpAdapter,
} from "@t3tools/provider-acp/server/adapter";
import * as Runtime from "@t3tools/provider-acp/server/AcpSessionRuntime";
import {
  defaultProviderContinuationIdentity,
  type ProviderDriver,
} from "@t3tools/provider-core/server/driver";
import { ProviderDriverError } from "@t3tools/provider-core/server/errors";
import { withInstanceIdentity } from "@t3tools/provider-core/server/instanceIdentity";
import { makeManagedServerProvider } from "@t3tools/provider-core/server/managedProvider";
import { makeManualOnlyProviderMaintenanceCapabilities } from "@t3tools/provider-core/server/maintenanceResolver";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { windowsHost, windowsProbe, windowsSpawn } from "./windows.ts";
import { setupReport } from "./setup.ts";
import { buildServerProvider, spawnAndCollect } from "@t3tools/provider-core/server/snapshotProbe";
import {
  haveProviderSnapshotSettingsChanged,
  makeProviderSnapshotSettingsSource,
} from "@t3tools/provider-core/server/snapshotSettings";
import type { ProviderTextGeneration } from "@t3tools/provider-core/server/textGeneration";
import { GeminiDockSettings, kind } from "./settings.ts";
import { prepareRuntime } from "./runtime.ts";
import { bridge } from "./bridge.ts";
import { appModels, defaultModel } from "./models.ts";
import { geminiDockPromptFailure } from "./failure.ts";
const decodeWindowsReport = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      step: Schema.Literals(["open", "folder", "ready", "error"]),
      folders: Schema.optional(Schema.Array(Schema.String)),
    }),
  ),
);
const encodeHostEnvironment = Schema.encodeSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
);
const unsupportedTextGeneration: ProviderTextGeneration = (() => {
  const unsupported = (operation: string) =>
    Effect.fail(
      new TextGenerationError({
        operation,
        detail: "Gemini Web does not provide application text generation.",
      }),
    );
  return {
    generateCommitMessage: () => unsupported("generateCommitMessage"),
    generatePrContent: () => unsupported("generatePrContent"),
    generateBranchName: () => unsupported("generateBranchName"),
    generateThreadTitle: () => unsupported("generateThreadTitle"),
    generateReviewGuide: () => unsupported("generateReviewGuide"),
    generateTranscriptionPostProcessing: () => unsupported("generateTranscriptionPostProcessing"),
  };
})();
const capabilities = {
  ...base,
  threads: { ...base.threads, canRollbackThread: false },
  turns: { ...base.turns, supportsSteeringByInterruptRestart: false },
  streaming: {
    ...base.streaming,
    streamsReasoning: false,
    streamsToolOutput: false,
  },
  approvals: {
    ...base.approvals,
    supportsCommandApproval: false,
    supportsFileReadApproval: false,
    supportsFileChangeApproval: false,
  },
  planning: {
    ...base.planning,
    emitsPlanUpdated: false,
    emitsTodoList: false,
    supportsStructuredQuestions: true,
  },
  context: { ...base.context, canGenerateSummaries: false },
};
type MakeInput = Parameters<ProviderDriver<GeminiDockSettings, never>["create"]>[0];
const create = Effect.fn("GeminiDock.create")(function* (input: MakeInput) {
  const { instanceId, enabled, displayName, accentColor } = input;
  const home = yield* HostProcess.HomeDirectory;
  const fs = yield* FileSystem.FileSystem;
  const platform = yield* HostProcess.Platform;
  const env = yield* HostProcess.Environment;
  const windows = platform === "win32" ? windowsHost(env, home) : undefined;
  const supported =
    windows !== undefined ||
    (platform === "darwin" &&
      (yield* HostProcess.Architecture) === "arm64" &&
      Number.parseInt(yield* HostProcess.KernelRelease, 10) >= 24);
  const bundled = env.K3CODE_GEMINIDOCK_DIR;
  const python =
    !windows &&
    !bundled &&
    (yield* fs.exists("/opt/homebrew/bin/python3").pipe(Effect.orElseSucceed(() => false)))
      ? "/opt/homebrew/bin/python3"
      : "/usr/bin/python3";
  const binaries = windows
    ? [windows.command]
    : bundled
      ? [bundled + "/k3-geminidock", bundled + "/gemini-ax-helper"]
      : [python, "/usr/bin/swiftc"];
  const continuationIdentity = defaultProviderContinuationIdentity({
    instanceId,
    driverKind: kind,
  });
  const stamp = withInstanceIdentity({
    instanceId,
    driverKind: kind,
    displayName,
    accentColor,
    continuationGroupKey: continuationIdentity.continuationKey,
  });
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const run = (file: string, args: string[]) =>
    spawnAndCollect(file, ChildProcess.make(file, args)).pipe(
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.timeout("20 seconds"),
    );
  const exists = (file: string) => fs.exists(file).pipe(Effect.orElseSucceed(() => false));
  const inspect = Effect.gen(function* () {
    if (windows) {
      const probe = windowsProbe(windows);
      const report = yield* run(probe.command, probe.args);
      const state = yield* decodeWindowsReport(report.stdout);
      // 初回に既に開いていた場合も記録し、後の定期確認では開き直さない。
      const dir = windows.env.LOCALAPPDATA + "\\K3 Code\\GeminiDock";
      return yield* Effect.gen(function* () {
        yield* fs.makeDirectory(dir, { recursive: true });
        yield* fs.makeDirectory(dir + "\\setup-open");
        if (state.step !== "open") return state;
        const launch = windowsProbe(windows, true);
        return yield* decodeWindowsReport((yield* run(launch.command, launch.args)).stdout);
      }).pipe(Effect.orElseSucceed(() => state));
    }
    const root = bundled ?? (yield* prepareRuntime(fs, home));
    const helper = root + "/gemini-ax-helper";
    if (!bundled && !(yield* exists(helper))) {
      yield* run(python, ["-I", root + "/gemini-app-run", "check"]);
    }
    const report = yield* run(helper, ["check"]);
    const { step, folders } = yield* setupReport(report.stdout);
    if (step === "accessibility" || step === "open") {
      // Reserve each first-run action exclusively across restarts and concurrent probes.
      const dir = home + "/Library/Application Support/K3 Code/GeminiDock";
      yield* Effect.gen(function* () {
        yield* fs.makeDirectory(dir, { recursive: true, mode: 0o700 });
        yield* fs.makeDirectory(dir + "/setup-" + step);
        yield* run(
          "/usr/bin/open",
          step === "open"
            ? ["/Applications/Gemini.app"]
            : ["x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"],
        );
      }).pipe(Effect.ignore);
    }
    return { step, folders };
  }).pipe(Effect.orElseSucceed(() => ({ step: "error" as const, folders: undefined })));
  function statusMessage(step: ServerProvider["geminiDockSetup"]) {
    if (!enabled) return "Gemini Web is disabled.";
    switch (step) {
      case "unsupported":
        return "Requires Windows or an Apple Silicon Mac with macOS 15+.";
      case "install":
        return windows
          ? "Install Gemini for Windows."
          : "Install Gemini.app in Applications on the host Mac.";
      case "error":
        if (windows) return "Check Windows PowerShell and the Gemini window.";
        return bundled
          ? "Check the bundled Gemini Web runtime on the host Mac."
          : "Check Python 3 and Xcode Command Line Tools on the host Mac.";
      case "ready":
        return windows
          ? "Answer questions in K3 Code or in Gemini on Windows."
          : "Uses Gemini.app permissions. Stopping K3 Code does not cancel dispatched tasks.";
      default:
        return "Finish setup in Gemini management.";
    }
  }
  const check = Effect.fn("GeminiDock.check")(function* (probe: boolean) {
    const hasApp = supported && (yield* exists(windows?.app ?? "/Applications/Gemini.app"));
    const installed = hasApp && (yield* Effect.forEach(binaries, exists)).every(Boolean);
    const report = hasApp && enabled && installed && probe ? yield* inspect : undefined;
    const step: ServerProvider["geminiDockSetup"] = !supported
      ? "unsupported"
      : !hasApp
        ? "install"
        : !enabled
          ? undefined
          : !installed
            ? "error"
            : report?.step;
    return stamp({
      ...buildServerProvider({
        driver: kind,
        enabled,
        checkedAt: DateTime.formatIso(yield* DateTime.now),
        presentation: {
          displayName: "Gemini Web",
          showInteractionModeToggle: false,
          supportedRuntimeModes: ["full-access"],
          supportsConversationRollback: false,
        },
        models: [
          {
            slug: defaultModel,
            name: "Gemini Task",
            isCustom: false,
            isDefault: true,
            capabilities: createModelCapabilities({ optionDescriptors: [] }),
          },
          ...appModels.map((name) => ({
            slug: name,
            name,
            isCustom: false,
            capabilities: createModelCapabilities({ optionDescriptors: [] }),
          })),
        ],
        probe: {
          installed,
          version: null,
          status: !installed || step === "error" ? "error" : step === "ready" ? "ready" : "warning",
          auth: { status: "unknown" },
          message: statusMessage(step),
        },
      }),
      geminiDockPlatform: supported ? (platform === "win32" ? "win32" : "darwin") : undefined,
      geminiDockSetup: step,
      geminiDockFolders: report?.folders,
      supportsTextGeneration: false,
    });
  });
  const settings = yield* makeProviderSnapshotSettingsSource({ ...input.config, enabled });
  const fail = (cause: unknown) =>
    new ProviderDriverError({
      driver: kind,
      instanceId,
      detail: "Could not initialize Gemini Web.",
      cause,
    });
  const snapshot = yield* makeManagedServerProvider({
    resolveMaintenance: () =>
      Effect.succeed(
        makeManualOnlyProviderMaintenanceCapabilities({ provider: kind, packageName: null }),
      ),
    getSettings: settings.getSettings,
    streamSettings: settings.streamSettings,
    haveSettingsChanged: haveProviderSnapshotSettingsChanged,
    initialSnapshot: () => check(false),
    checkProvider: check(true),
  }).pipe(Effect.mapError(fail));
  const selfInvocation = yield* resolveSelfInvocation().pipe(Effect.mapError(fail));
  const makeSpawn = Effect.fn("GeminiDock.makeSpawn")(function* (
    cwd: string,
    processEnvironment: NodeJS.ProcessEnv | undefined,
  ) {
    // 大文字と小文字だけが違う名前は、Windows では同じ変数。後から渡された値を使う。
    const variables = new Map<string, readonly [string, string]>();
    for (const [name, value] of Object.entries({ ...env, ...processEnvironment })) {
      if (value !== undefined) variables.set(windows ? name.toUpperCase() : name, [name, value]);
    }
    const hostEnvironment = encodeHostEnvironment(Object.fromEntries(variables.values()));
    if (windows) return windowsSpawn(windows, cwd, hostEnvironment);
    const root =
      bundled ||
      (yield* prepareRuntime(fs, home).pipe(
        Effect.mapError(
          (cause) =>
            new AcpRequestError({
              code: -32603,
              errorMessage: "Could not prepare the bundled Gemini Web runtime: " + cause.message,
            }),
        ),
      ));
    return {
      command: bundled ? root + "/k3-geminidock" : python,
      args: bundled ? [] : ["-I", "-u", "-c", bridge, root],
      cwd,
      env: {
        HOME: home,
        // ターンごとの送信で会話の枠を占有し続けない。
        GEMINI_APP_RUN_RESERVE_SEC: "0",
        PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
        K3_HOST_ENV: hostEnvironment,
      },
    };
  });
  const adapter = yield* makeAcpAdapter({
    instanceId,
    selfInvocation,
    flavor: {
      driver: kind,
      capabilities,
      promptFailure: geminiDockPromptFailure,
      registerExtensions: ({ runtime, withdrawUserInput }) =>
        runtime.handleExtNotification(
          "_geminidock/confirmation_withdrawn",
          Schema.Struct({ requestId: Schema.String }),
          ({ requestId }) => withdrawUserInput(requestId),
        ),
      // 会話の文脈はこのプロセスだけが持つ。終わらせると要約からのやり直しになる。
      idleTimeoutMs: 24 * 60 * 60_000,
      makeRuntime: Effect.fn("GeminiDock.runtime")(function* ({
        runtimePolicy,
        processEnvironment,
        ...options
      }) {
        if (
          !enabled ||
          !supported ||
          runtimePolicy.runtimeMode !== "full-access" ||
          runtimePolicy.interactionMode === "plan"
        ) {
          return yield* new AcpRequestError({
            code: -32602,
            errorMessage:
              "Gemini Web needs an enabled Windows or Apple Silicon Mac host and Full Access in default mode.",
          });
        }
        const context = yield* Layer.build(
          Runtime.layer({
            ...options,
            // 停止は Gemini 側の会話が止まるまで待つ。画面の操作なので、既定の 15 秒では足りない。
            cancelBehavior: "wait-for-prompt",
            cancelTimeout: "60 seconds",
            mcpServers: [],
            acpMcpServers: [],
            httpMcpServers: [],
            spawn: yield* makeSpawn(options.cwd, processEnvironment),
            ...(windows
              ? {
                  onStderr: (detail: string) =>
                    Effect.logWarning("Gemini Web bridge failed", { detail: detail.trim() }),
                }
              : {}),
          }),
        );
        return yield* Effect.service(Runtime.AcpSessionRuntime).pipe(Effect.provide(context));
      }),
    },
  }).pipe(Effect.mapError(fail));
  return {
    instanceId,
    driverKind: kind,
    continuationIdentity,
    displayName,
    accentColor,
    enabled,
    snapshot,
    snapshotForCwd: () => snapshot.getSnapshot,
    orchestrationAdapter: {
      ...adapter,
      openSession: (request: Parameters<typeof adapter.openSession>[0]) =>
        adapter.openSession(request).pipe(
          Effect.map((session): ProviderAdapterSessionRuntime => ({
            ...session,
            startTurn: (turn) => {
              const policy = turn.runtimePolicy;
              if (
                policy.runtimeMode !== "full-access" ||
                policy.interactionMode === "plan" ||
                (policy.maxRuntimeMode !== undefined && policy.maxRuntimeMode !== "full-access")
              ) {
                return Effect.fail(
                  new ProviderAdapterProtocolError({
                    driver: kind,
                    detail: "Gemini Web needs Full Access in default mode.",
                  }),
                );
              }
              return session.startTurn(turn);
            },
          })),
        ),
    },
    textGeneration: unsupportedTextGeneration,
  };
});
export type GeminiDockDriverEnv = Effect.Services<ReturnType<typeof create>>;
const decodeSettings = Schema.decodeSync(GeminiDockSettings);
export const GeminiDockDriver: ProviderDriver<GeminiDockSettings, GeminiDockDriverEnv> = {
  driverKind: kind,
  metadata: { displayName: "Gemini Web", supportsMultipleInstances: false },
  configSchema: GeminiDockSettings,
  defaultConfig: () => decodeSettings({}),
  create,
};
