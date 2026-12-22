import {
  defaultInstanceIdForDriver,
  ProviderDriverKind,
  ProviderInstanceId,
  providerInstanceConfigEnabledFlag,
  resolveProviderInstanceEnabled,
  type ProviderInstanceConfig,
  type ProviderInstanceConfigMap,
  ServerSettings,
} from "@t3tools/contracts";
import * as NodeUtil from "node:util";

import * as HostProcess from "@t3tools/shared/HostProcess";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import * as ManagedProviders from "../policy/managedProviders.ts";
import * as Settings from "../serverSettings.ts";
import * as SecretResolver from "../secrets/SecretResolver.ts";
import { BUILT_IN_DRIVERS, type BuiltInDriversEnv } from "./builtInDrivers.ts";
import { isBundledK3AgentArgs, registerBundledK3Agent } from "./bundledK3Agent.ts";
import { registerInstalledProviders } from "./installedProviders.ts";
import * as ProviderInstanceRegistry from "./ProviderInstanceRegistry.ts";
import * as ProviderInstanceRegistryMutator from "./ProviderInstanceRegistryMutator.ts";
import * as ProviderOrchestrationAdapterInfrastructure from "./ProviderOrchestrationAdapterInfrastructure.ts";
import * as AcpRegistrySupport from "@t3tools/provider-acp-registry/server/AcpRegistrySupport";
import * as ProviderHostLive from "./ProviderHostLive.ts";
import type * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import type * as BackgroundPolicy from "../background/BackgroundPolicy.ts";
import * as ServerConfig from "../config.ts";
import type * as PortScanner from "../preview/PortScanner.ts";

type ProviderInstanceRegistryHydrationEnv =
  | Exclude<
      BuiltInDriversEnv,
      | ProviderOrchestrationAdapterInfrastructure.ProviderOrchestrationAdapterInfrastructure
      | AcpRegistrySupport.AcpRegistryCatalog
      | ProviderHost.ProviderHost
    >
  | Settings.ServerSettingsService
  | BackgroundPolicy.BackgroundPolicy
  | ServerConfig.ServerConfig
  | Path.Path
  | FileSystem.FileSystem
  // Secret provider reads.
  | SecureRandom.SecureRandom
  // The Claude runner counts its CLIs as running agents for port discovery.
  | PortScanner.PortDiscovery
  // Adapter ids read which subagent threads predate short ids.
  | SqlClient.SqlClient;

/**
 * K3 Connect のログインで発行された会員キーを K3 Agent にも渡し、`k3-agent login` を不要にする。
 * 起動用の設定だけに足して保存しないので、キーの差し替えや削除にそのまま追従する。
 * `k3-agent login` で保存したキーより優先する。環境変数で指定したキーは上書きしない。
 */
const shareKinocodeKeyWithK3Agent = (
  instances: Record<string, ProviderInstanceConfig>,
  // プロジェクト単位の上書きを混ぜないよう、マシン全体の設定を読む。
  api: ProviderInstanceConfig | undefined,
  hostEnvironment: NodeJS.ProcessEnv,
  opencodeAllowed: boolean,
) => {
  if (!opencodeAllowed) return;
  const agent = instances.acpRegistry_k3_agent;
  if (agent === undefined || api === undefined || !resolveProviderInstanceEnabled(api)) return;
  // 起動先を別のプログラムに差し替えた場合は、キーを渡さない。
  const config = agent.config as
    | { source?: unknown; commandPath?: unknown; commandArgs?: unknown }
    | undefined;
  if (config?.source !== "local" || typeof config.commandPath !== "string") return;
  if (
    !/(^|[\\/])k3-agent(\.cmd|\.exe)?$/i.test(config.commandPath) &&
    !isBundledK3AgentArgs(config.commandArgs)
  )
    return;
  if (hostEnvironment.K3_AGENT_KEY) return;
  if (agent.environment?.some((entry) => entry.name === "K3_AGENT_KEY")) return;
  // キノコード以外に向けたキーは送らない。
  const service = (api.config as { apiService?: { id?: unknown; baseUrl?: unknown } } | undefined)
    ?.apiService;
  if (service?.id !== "kinocode" || service.baseUrl !== "https://ai-runner.kinocode.jp/v1") return;
  const key = api.environment?.find((entry) => entry.name === "K3_API_SERVICE_KEY");
  // 空の値や、読めないと起動を止める外部の参照は渡さない。
  if (typeof key?.value !== "string" || key.value.trim() === "") return;
  instances.acpRegistry_k3_agent = {
    ...agent,
    environment: [...(agent.environment ?? []), { ...key, name: "K3_AGENT_KEY" }],
  };
};

export const deriveProviderInstanceConfigMap = (
  settings: ServerSettings,
  hostEnvironment: NodeJS.ProcessEnv = {},
  // キーの持ち主の OpenCode を管理ポリシーが禁じている場合は、K3 Agent にも渡さない。
  opencodeAllowed = true,
): ProviderInstanceConfigMap => {
  const merged: Record<string, ProviderInstanceConfig> = { ...settings.providerInstances };

  for (const driver of BUILT_IN_DRIVERS) {
    if (driver.metadata.hasDefaultInstance === false) continue;
    const instanceId = defaultInstanceIdForDriver(driver.driverKind);
    if (instanceId in merged) continue;
    merged[instanceId] = { driver: driver.driverKind };
  }

  // Probe project-enabled instances even if disabled machine-wide; project threads can still route to them.
  for (const overrides of Object.values(settings.projectSettingsOverrides)) {
    for (const [rawInstanceId, projectOverride] of Object.entries(
      overrides?.providerInstances ?? {},
    )) {
      if (projectOverride.enabled !== true) continue;
      const instanceId = rawInstanceId as ProviderInstanceId;
      const existing = merged[instanceId];
      if (existing === undefined || resolveProviderInstanceEnabled(existing)) continue;
      merged[instanceId] = {
        ...existing,
        enabled: true,
        ...(providerInstanceConfigEnabledFlag(existing.config) === false
          ? { config: { ...(existing.config as Record<string, unknown>), enabled: true } }
          : {}),
      };
    }
  }

  shareKinocodeKeyWithK3Agent(
    merged,
    settings.providerInstances[ProviderInstanceId.make("api_kinocode")],
    hostEnvironment,
    opencodeAllowed,
  );

  return merged as ProviderInstanceConfigMap;
};

const DEV_REPLAY_INSTANCE_ID = ProviderInstanceId.make("devReplay");

/**
 * Dev servers run from source keep a free ACP agent that replays recorded turns, so UI checks
 * need no paid model. Bundled servers, such as desktop dev, have no agent script and skip it.
 */
const seedDevReplayInstance = Effect.fn("ProviderInstanceRegistryHydration.seedDevReplayInstance")(
  function* () {
    const config = yield* ServerConfig.ServerConfig;
    if (config.devUrl === undefined) return;
    const path = yield* Path.Path;
    const agentPath = yield* path.fromFileUrl(
      new URL("../../scripts/dev-replay-agent.ts", import.meta.url),
    );
    if (!(yield* (yield* FileSystem.FileSystem).exists(agentPath))) return;
    const commandPath = yield* HostProcess.ExecutablePath;
    const serverSettings = yield* Settings.ServerSettingsService;
    const existing = (yield* serverSettings.getSettings).providerInstances[DEV_REPLAY_INSTANCE_ID];
    const existingConfig = existing?.config as Record<string, unknown> | undefined;
    // Rewritten only when stale: the node and checkout paths can move.
    if (
      existingConfig?.commandPath === commandPath &&
      (existingConfig.commandArgs as ReadonlyArray<unknown> | undefined)?.[0] === agentPath
    ) {
      return;
    }
    // Keeps user edits, such as turning the provider off.
    const instance: ProviderInstanceConfig = {
      displayName: "Replay (dev)",
      ...existing,
      driver: ProviderDriverKind.make("acpRegistry"),
      config: { ...existingConfig, source: "local", commandPath, commandArgs: [agentPath] },
    };
    yield* serverSettings.updateProviderInstance({
      operation: "upsert",
      instanceId: DEV_REPLAY_INSTANCE_ID,
      instance,
    });
  },
);

// A label is display-only, so only kind and config can change what a vault returns.
const vaultConfigs = (settings: ServerSettings) =>
  Object.entries(settings.secretProviders).map(([id, { kind, config }]) => [id, kind, config]);

// A host built earlier (for the ACP registry) lacks PortDiscovery; build this one fresh.
const providerHostLayer = Layer.fresh(ProviderHostLive.layer);

export const layerSettingsWatcher = (
  settingsChanges: Stream.Stream<ServerSettings>,
  // The settings the registry was built from: a change queued during startup differs from these.
  initialSettings: ServerSettings | undefined,
) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const mutator = yield* ProviderInstanceRegistryMutator.ProviderInstanceRegistryMutator;
      const serverSettings = yield* Settings.ServerSettingsService;
      const hostEnvironment = yield* HostProcess.Environment;
      const opencodeAllowed = !ManagedProviders.disallowedDriverReason(
        serverSettings.managedPolicy,
        ProviderDriverKind.make("opencode"),
      );
      let secretProviders = initialSettings && vaultConfigs(initialSettings);
      yield* settingsChanges.pipe(
        Stream.runForEach(() =>
          // The subscription predates the seed read, so a queued change can be
          // older than the seed. A failed current read must leave the registry intact.
          serverSettings.getSettings.pipe(
            Effect.flatMap((current) =>
              Effect.gen(function* () {
                yield* mutator.reconcile(
                  deriveProviderInstanceConfigMap(current, hostEnvironment, opencodeAllowed),
                );
                // Reconcile leaves instances parked on an unreadable secret alone,
                // and a corrected secret provider is what can make them readable.
                const next = vaultConfigs(current);
                if (!NodeUtil.isDeepStrictEqual(secretProviders, next)) {
                  secretProviders = next;
                  yield* mutator.reloadSecrets();
                }
              }),
            ),
            Effect.catchCause((cause) =>
              Effect.logError("ProviderInstanceRegistry reconcile failed", cause),
            ),
          ),
        ),
        Effect.forkScoped,
      );
    }),
  );

export const layer: Layer.Layer<
  | ProviderInstanceRegistry.ProviderInstanceRegistry
  | ProviderInstanceRegistryMutator.ProviderInstanceRegistryMutator,
  never,
  ProviderInstanceRegistryHydrationEnv
> = Layer.unwrap(
  Effect.gen(function* () {
    const serverSettings = yield* Settings.ServerSettingsService;
    yield* seedDevReplayInstance().pipe(
      Effect.catchCause((cause) => Effect.logWarning("Dev replay agent unavailable", cause)),
    );
    // Subscribe before the seed read so saves during registry construction are queued.
    const settingsChanges = yield* serverSettings.subscribeChanges;
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const registerBundled = registerBundledK3Agent(stateDir).pipe(
      Effect.catchCause((cause) => Effect.logWarning("Bundled K3 Agent unavailable", cause)),
    );
    // ログインでキーが届いた直後にも登録する。
    const bundledChanges = yield* serverSettings.subscribeChanges;
    // PATH に入れた k3-agent の検出を先に済ませ、そちらを優先する。
    yield* registerInstalledProviders(stateDir).pipe(
      Effect.catchCause((cause) => Effect.logWarning("Provider discovery failed", cause)),
      Effect.andThen(registerBundled),
      Effect.andThen(Stream.runForEach(bundledChanges, () => registerBundled)),
      Effect.forkScoped,
    );
    const initialSettings: ServerSettings | undefined = yield* serverSettings.getSettings.pipe(
      Effect.orElseSucceed(() => undefined),
    );
    const initialConfigMap =
      initialSettings === undefined
        ? ({} as ProviderInstanceConfigMap)
        : deriveProviderInstanceConfigMap(
            initialSettings,
            yield* HostProcess.Environment,
            !ManagedProviders.disallowedDriverReason(
              serverSettings.managedPolicy,
              ProviderDriverKind.make("opencode"),
            ),
          );

    // Drivers launch from the host environment, minus launch overrides a policy ignores.
    const hostEnvironment = ManagedProviders.providerHostEnvironment(
      serverSettings.managedPolicy,
      yield* HostProcess.Environment,
    );
    // Instances of drivers the policy leaves out stay listed, as unavailable, so their threads
    // explain why instead of losing their provider.
    const layerMutable = ProviderInstanceRegistry.layer({
      drivers: BUILT_IN_DRIVERS,
      configMap: initialConfigMap,
      blockedReason: (driver) =>
        ManagedProviders.disallowedDriverReason(serverSettings.managedPolicy, driver),
    }).pipe(
      Layer.provide(ProviderOrchestrationAdapterInfrastructure.layer),
      Layer.provide(AcpRegistrySupport.layerFromHost),
      Layer.provide(providerHostLayer),
      Layer.provide(Layer.succeed(HostProcess.Environment, hostEnvironment)),
      Layer.provide(SecretResolver.layer),
    );

    return layerSettingsWatcher(settingsChanges, initialSettings).pipe(
      Layer.provideMerge(layerMutable),
    );
  }),
) as Layer.Layer<
  | ProviderInstanceRegistry.ProviderInstanceRegistry
  | ProviderInstanceRegistryMutator.ProviderInstanceRegistryMutator,
  never,
  ProviderInstanceRegistryHydrationEnv
>;
