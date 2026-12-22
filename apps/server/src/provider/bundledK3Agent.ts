import {
  ProviderDriverKind,
  ProviderInstanceId,
  resolveProviderInstanceEnabled,
  type ProviderInstanceConfig,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { disallowedDriverReason } from "../policy/managedProviders.ts";
import { ServerSettingsService } from "../serverSettings.ts";

const INSTANCE_ID = ProviderInstanceId.make("acpRegistry_k3_agent");
const BUNDLED_ENTRY = /[\\/]k3-bundled-agent\.(mjs|ts)$/;

export const isBundledK3AgentArgs = (commandArgs: unknown): boolean =>
  Array.isArray(commandArgs) &&
  typeof commandArgs[0] === "string" &&
  BUNDLED_ENTRY.test(commandArgs[0]);

// 配布版は出力先の直下、ソースから動かす場合は src にある。
const resolveEntry = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  for (const relative of ["./k3-bundled-agent.mjs", "../k3-bundled-agent.ts"]) {
    const file = yield* path.fromFileUrl(new URL(relative, import.meta.url));
    if (yield* fs.exists(file)) return file;
  }
  return undefined;
});

const hasKinocodeKey = (api: ProviderInstanceConfig | undefined) =>
  api !== undefined &&
  resolveProviderInstanceEnabled(api) &&
  api.environment?.some((entry) => entry.name === "K3_API_SERVICE_KEY") === true;

/**
 * K3 Connect の会員キーがあれば、同梱の K3 Agent を一度だけ登録する。
 * 更新で配置先が変わった場合は、登録済みの起動先を書き換える。
 */
export const registerBundledK3Agent = Effect.fn("registerBundledK3Agent")(function* (
  stateDir: string,
  bundledEntry?: string,
) {
  const entry = bundledEntry ?? (yield* resolveEntry);
  // 単一実行ファイル版は別のスクリプトを実行できない。K3 Agent は Node.js 24 以降が必要。
  if (entry === undefined || (yield* HostProcess.IsExecutable)) return;
  if (Number(process.versions.node.split(".")[0]) < 24) return;
  const settings = yield* ServerSettingsService;
  if (
    disallowedDriverReason(settings.managedPolicy, ProviderDriverKind.make("acpRegistry")) ||
    disallowedDriverReason(settings.managedPolicy, ProviderDriverKind.make("opencode"))
  )
    return;
  const executable = yield* HostProcess.ExecutablePath;
  const instances = (yield* settings.getSettings).providerInstances;
  const existing = instances[INSTANCE_ID];
  const fs = yield* FileSystem.FileSystem;
  const marker = (yield* Path.Path).join(stateDir, "bundled-k3-agent-registered");

  if (existing !== undefined) {
    const config = existing.config as
      | { commandPath?: unknown; commandArgs?: ReadonlyArray<unknown> }
      | undefined;
    if (!isBundledK3AgentArgs(config?.commandArgs)) return;
    if (config?.commandPath === executable && config.commandArgs?.[0] === entry) return;
    yield* settings.updateProviderInstance({
      operation: "upsert",
      instanceId: INSTANCE_ID,
      instance: {
        ...existing,
        config: {
          ...config,
          commandPath: executable,
          commandArgs: [entry, ...(config?.commandArgs?.slice(1) ?? [])],
        },
      },
    });
    return;
  }

  if (!hasKinocodeKey(instances[ProviderInstanceId.make("api_kinocode")])) return;
  // 利用者が削除した K3 Agent は復活させない。
  const detected = (yield* Path.Path).join(stateDir, "detected-provider-ids.txt");
  if (yield* fs.exists(marker)) return;
  if ((yield* fs.exists(detected)) && (yield* fs.readFileString(detected)).includes(INSTANCE_ID))
    return;
  yield* settings.updateProviderInstance({
    operation: "create",
    instanceId: INSTANCE_ID,
    instance: {
      driver: ProviderDriverKind.make("acpRegistry"),
      displayName: "K3 Agent",
      enabled: true,
      environment: [{ name: "ELECTRON_RUN_AS_NODE", value: "1", sensitive: false }],
      config: {
        source: "local",
        commandPath: executable,
        commandArgs: [entry, "acp", "--local-tools"],
      },
    },
  });
  yield* fs.writeFileString(marker, "");
});
