import {
  ComputerUseError,
  type ComputerUseMcpCallInput,
  type ComputerUseMcpCallResult,
  type ComputerUseMcpStatusInput,
  type ComputerUseMcpStatusResult,
  type ComputerUseState,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  ManagedCuaDriverProcess,
  runDriverDoctor,
  summarizeDriverTools,
} from "./ComputerUseDriverClient.ts";
import * as ComputerUseToolchain from "./ComputerUseToolchain.ts";

export class ComputerUseService extends Context.Service<
  ComputerUseService,
  {
    readonly getState: Effect.Effect<ComputerUseState>;
    readonly streamState: Stream.Stream<ComputerUseState>;
    readonly setEnabled: (enabled: boolean) => Effect.Effect<ComputerUseState, ComputerUseError>;
    readonly uninstall: () => Effect.Effect<ComputerUseState, ComputerUseError>;
    readonly diagnose: () => Effect.Effect<ComputerUseState, ComputerUseError>;
    readonly getMcpStatus: (
      input: ComputerUseMcpStatusInput,
    ) => Effect.Effect<ComputerUseMcpStatusResult, ComputerUseError>;
    readonly callTool: (
      input: ComputerUseMcpCallInput,
    ) => Effect.Effect<ComputerUseMcpCallResult, ComputerUseError>;
  }
>()("t3/computerUse/ComputerUseService") {}

const make = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const toolchain = yield* ComputerUseToolchain.ComputerUseToolchain;
  const processRunner = yield* ProcessRunner.ProcessRunner;
  const hostPlatform = yield* HostProcess.Platform;
  const hostArch = yield* HostProcess.Architecture;
  const lifecycleLock = Semaphore.makeUnsafe(1);

  const supported = toolchain.resolveAsset() !== null;
  const initialSettings = yield* settings.getSettings.pipe(
    Effect.orElseSucceed(() => ({ enableComputerUse: false })),
  );
  const initialInstalled = yield* toolchain.getInstalled();

  const stateRef = yield* Ref.make<ComputerUseState>({
    enabled: initialSettings.enableComputerUse,
    installState: Option.isSome(initialInstalled) ? "installed" : "not_installed",
    installedVersion: Option.isSome(initialInstalled) ? initialInstalled.value.version : null,
    targetVersion: toolchain.targetVersion,
    driverRunning: false,
    platform: hostPlatform,
    arch: hostArch,
    supported,
    lastError: null,
    permissions: null,
  });
  const pubSub = yield* PubSub.unbounded<ComputerUseState>();
  const exitQueue = yield* PubSub.unbounded<void>();

  const driver = new ManagedCuaDriverProcess({
    onExit: () => {
      PubSub.publishUnsafe(exitQueue, undefined);
    },
  });

  yield* Effect.addFinalizer(() => Effect.sync(() => driver.stop()));

  const updateState = Effect.fn("ComputerUseService.updateState")(function* (
    updater: (current: ComputerUseState) => ComputerUseState,
  ) {
    const next = yield* Ref.updateAndGet(stateRef, (current) => ({
      ...updater(current),
      driverRunning: driver.isRunning,
    }));
    yield* PubSub.publish(pubSub, next);
    return next;
  });

  // Publish driverRunning: false immediately if the managed child crashes or exits.
  yield* Stream.fromPubSub(exitQueue).pipe(
    Stream.runForEach(() => updateState((current) => current)),
    Effect.forkScoped,
  );

  // Keep local state and child process in sync if settings change externally.
  yield* settings.streamChanges.pipe(
    Stream.runForEach((updated) =>
      Effect.gen(function* () {
        if (!updated.enableComputerUse && driver.isRunning) {
          driver.stop();
        }
        yield* updateState((current) =>
          current.enabled === updated.enableComputerUse
            ? current
            : { ...current, enabled: updated.enableComputerUse },
        );
      }),
    ),
    Effect.forkScoped,
  );

  const isSettingLocked = () =>
    settings.managedPolicy?.lockedSettings.includes("enableComputerUse") === true;

  const assertEnableChangeAllowed = Effect.fn("ComputerUseService.assertEnableChangeAllowed")(
    function* (targetEnabled: boolean) {
      if (!isSettingLocked()) return;
      const currentSettings = yield* settings.getSettings.pipe(
        Effect.orElseSucceed(() => ({ enableComputerUse: false })),
      );
      if (currentSettings.enableComputerUse !== targetEnabled) {
        return yield* new ComputerUseError({
          code: "settings_error",
          detail: "Desktop automation is locked by your organization's managed policy.",
        });
      }
    },
  );

  const ensureInstalled = Effect.fn("ComputerUseService.ensureInstalled")(function* () {
    const existing = yield* toolchain.getInstalled();
    if (Option.isSome(existing)) {
      yield* updateState((current) => ({
        ...current,
        installState: "installed",
        installedVersion: existing.value.version,
        lastError: null,
      }));
      return existing.value;
    }

    if (!supported) {
      return yield* new ComputerUseError({
        code: "unsupported_platform",
        detail: `Desktop automation is not supported on ${hostPlatform}/${hostArch}.`,
      });
    }

    yield* updateState((current) => ({
      ...current,
      installState: "installing",
      lastError: null,
    }));

    return yield* toolchain.install().pipe(
      Effect.tap((installed) =>
        updateState((current) => ({
          ...current,
          installState: "installed",
          installedVersion: installed.version,
          lastError: null,
        })),
      ),
      Effect.catch((error) =>
        Effect.gen(function* () {
          const message = `Desktop automation setup failed while ${error.step}.`;
          yield* updateState((current) => ({
            ...current,
            installState: "error",
            lastError: message,
          }));
          return yield* new ComputerUseError({
            code: "install_failed",
            detail: message,
            cause: error,
          });
        }),
      ),
    );
  });

  const readLatestState: Effect.Effect<ComputerUseState> = Effect.gen(function* () {
    const installed = yield* toolchain.getInstalled();
    const currentSettings = yield* settings.getSettings.pipe(Effect.option);
    return yield* Ref.updateAndGet(stateRef, (current): ComputerUseState => ({
      ...current,
      enabled: Option.isSome(currentSettings)
        ? currentSettings.value.enableComputerUse
        : current.enabled,
      installState:
        current.installState === "installing"
          ? "installing"
          : Option.isSome(installed)
            ? "installed"
            : current.installState === "error"
              ? "error"
              : "not_installed",
      installedVersion: Option.isSome(installed) ? installed.value.version : null,
      driverRunning: driver.isRunning,
    }));
  });

  const getState: Effect.Effect<ComputerUseState> = lifecycleLock.withPermits(1)(readLatestState);

  // Subscribe before snapshotting state so transitions during getState are never dropped.
  const streamState: Stream.Stream<ComputerUseState> = Stream.unwrap(
    Effect.gen(function* () {
      const subscription = yield* PubSub.subscribe(pubSub);
      const initial = yield* getState;
      return Stream.concat(Stream.succeed(initial), Stream.fromSubscription(subscription));
    }),
  );

  const diagnose = Effect.fn("ComputerUseService.diagnose")(function* () {
    return yield* lifecycleLock.withPermits(1)(
      Effect.gen(function* () {
        const installed = yield* toolchain.getInstalled();
        if (Option.isNone(installed)) {
          return yield* new ComputerUseError({
            code: "driver_unavailable",
            detail: "Desktop automation driver is not installed yet.",
          });
        }
        const permissions = yield* runDriverDoctor(processRunner, installed.value.binaryPath).pipe(
          Effect.mapError(
            (cause) =>
              new ComputerUseError({
                code: "driver_unavailable",
                detail: "Desktop automation diagnostics failed.",
                cause,
              }),
          ),
        );
        return yield* updateState((current) => ({
          ...current,
          installState: "installed",
          installedVersion: installed.value.version,
          permissions,
          lastError: null,
        }));
      }),
    );
  });

  const setEnabled = Effect.fn("ComputerUseService.setEnabled")(function* (enabled: boolean) {
    return yield* lifecycleLock.withPermits(1)(
      Effect.gen(function* () {
        yield* assertEnableChangeAllowed(enabled);

        if (enabled && !supported) {
          return yield* new ComputerUseError({
            code: "unsupported_platform",
            detail: `Desktop automation is not supported on ${hostPlatform}/${hostArch}.`,
          });
        }

        if (!enabled) {
          driver.stop();
          yield* settings.updateSettings({ enableComputerUse: false }).pipe(
            Effect.mapError(
              (cause) =>
                new ComputerUseError({
                  code: "settings_error",
                  detail: "Could not save desktop automation settings.",
                  cause,
                }),
            ),
          );
          return yield* updateState((current) => ({
            ...current,
            enabled: false,
            lastError: null,
          }));
        }

        const installed = yield* ensureInstalled();
        yield* settings.updateSettings({ enableComputerUse: true }).pipe(
          Effect.mapError(
            (cause) =>
              new ComputerUseError({
                code: "settings_error",
                detail: "Could not save desktop automation settings.",
                cause,
              }),
          ),
        );
        const permissions = yield* runDriverDoctor(processRunner, installed.binaryPath).pipe(
          Effect.orElseSucceed(() => null),
        );
        return yield* updateState((current) => ({
          ...current,
          enabled: true,
          installState: "installed",
          installedVersion: installed.version,
          permissions: permissions ?? current.permissions,
          lastError: null,
        }));
      }),
    );
  });

  const uninstall = Effect.fn("ComputerUseService.uninstall")(function* () {
    return yield* lifecycleLock.withPermits(1)(
      Effect.gen(function* () {
        yield* assertEnableChangeAllowed(false);
        yield* settings.updateSettings({ enableComputerUse: false }).pipe(
          Effect.mapError(
            (cause) =>
              new ComputerUseError({
                code: "settings_error",
                detail: "Could not save desktop automation settings.",
                cause,
              }),
          ),
        );
        driver.stop();
        yield* toolchain.uninstall().pipe(
          Effect.mapError(
            (cause) =>
              new ComputerUseError({
                code: "install_failed",
                detail: "Could not remove the managed desktop automation driver.",
                cause,
              }),
          ),
        );
        return yield* updateState((current) => ({
          ...current,
          enabled: false,
          installState: "not_installed",
          installedVersion: null,
          permissions: null,
          lastError: null,
        }));
      }),
    );
  });

  const getMcpStatus = Effect.fn("ComputerUseService.getMcpStatus")(function* (
    input: ComputerUseMcpStatusInput,
  ): Effect.fn.Return<ComputerUseMcpStatusResult, ComputerUseError> {
    const { state, tools, installedVersion } = yield* lifecycleLock.withPermits(1)(
      Effect.gen(function* () {
        const state = yield* readLatestState;
        if (!state.supported || !state.enabled) {
          return { state, tools: null, installedVersion: state.installedVersion };
        }
        // Strictly read-only: never download or extract during a status check.
        const installed = yield* toolchain.getInstalled();
        if (Option.isNone(installed)) {
          return {
            state: { ...state, installedVersion: null },
            tools: null,
            installedVersion: null,
          };
        }
        const tools = yield* driver.listTools(installed.value.binaryPath).pipe(
          Effect.mapError(
            (cause) =>
              new ComputerUseError({
                code: "driver_unavailable",
                detail: cause.message,
                cause,
              }),
          ),
        );
        yield* updateState((current) => current);
        return { state, tools, installedVersion: installed.value.version };
      }),
    );

    if (!state.supported) {
      return {
        enabled: false,
        ready: false,
        installState: state.installState,
        installedVersion: state.installedVersion,
        targetVersion: state.targetVersion,
        platform: state.platform,
        supported: false,
        permissions: null,
        guidance: `Desktop automation is not supported on ${state.platform}/${state.arch}.`,
      };
    }
    if (!state.enabled) {
      return {
        enabled: false,
        ready: false,
        installState: state.installState,
        installedVersion: state.installedVersion,
        targetVersion: state.targetVersion,
        platform: state.platform,
        supported: true,
        permissions: state.permissions,
        guidance:
          "Desktop Automation is currently OFF. Call `computer_use_request_enable` with a brief reason so the user gets an inline confirmation card to enable it (and auto-download cua-driver if needed).",
      };
    }
    if (tools === null) {
      return {
        enabled: true,
        ready: false,
        installState: state.installState,
        installedVersion: null,
        targetVersion: state.targetVersion,
        platform: state.platform,
        supported: true,
        permissions: state.permissions,
        guidance:
          "Desktop Automation is enabled, but cua-driver is not installed yet. Call `computer_use_request_enable` to prompt the user to download and initialize it.",
      };
    }

    if (input.tool !== undefined) {
      const match = tools.find((candidate) => candidate.name === input.tool);
      return {
        enabled: true,
        ready: true,
        installState: "installed",
        installedVersion: installedVersion ?? "",
        targetVersion: state.targetVersion,
        platform: state.platform,
        supported: true,
        permissions: state.permissions,
        ...(match === undefined
          ? {
              guidance: `Unknown cua-driver tool "${input.tool}". Omit \`tool\` to list all available tools.`,
              tools: [...summarizeDriverTools(tools)],
            }
          : {
              tools: [{ name: match.name, description: match.description }],
              toolSchema: match.inputSchema,
            }),
      };
    }

    return {
      enabled: true,
      ready: true,
      installState: "installed",
      installedVersion: installedVersion ?? "",
      targetVersion: state.targetVersion,
      platform: state.platform,
      supported: true,
      permissions: state.permissions,
      guidance:
        "Use `computer_use_call` with a tool name below. Prefer `list_windows`, `get_window_state`, and batched `run_steps` for background UI automation.",
      tools: [...summarizeDriverTools(tools)],
    };
  });

  const callTool = Effect.fn("ComputerUseService.callTool")(function* (
    input: ComputerUseMcpCallInput,
  ): Effect.fn.Return<ComputerUseMcpCallResult, ComputerUseError> {
    const installed = yield* lifecycleLock.withPermits(1)(
      Effect.gen(function* () {
        const state = yield* readLatestState;
        if (!state.supported) {
          return yield* new ComputerUseError({
            code: "unsupported_platform",
            detail: `Desktop automation is not supported on ${state.platform}/${state.arch}.`,
          });
        }
        if (!state.enabled) {
          return yield* new ComputerUseError({
            code: "disabled",
            detail:
              "Desktop Automation is currently OFF. Call `computer_use_request_enable` to ask the user to turn it on via an inline confirmation card.",
          });
        }
        return yield* ensureInstalled();
      }),
    );

    const result = yield* driver.callTool(installed.binaryPath, input.tool, input.arguments).pipe(
      Effect.mapError(
        (cause) =>
          new ComputerUseError({
            code: "tool_failed",
            detail: cause.message,
            cause,
          }),
      ),
    );
    yield* updateState((current) => current);
    return result;
  });

  return ComputerUseService.of({
    getState,
    streamState,
    setEnabled,
    uninstall,
    diagnose,
    getMcpStatus,
    callTool,
  });
});

export const layer = Layer.effect(ComputerUseService, make);
