import {
  TextGenerationError,
  type ServerProvider,
  type ServerProviderAuth,
  type ServerProviderModel,
  type ServerProviderSubProvider,
} from "@t3tools/contracts";
import type * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import { ProviderDriverError } from "@t3tools/provider-core/server/errors";
import { buildServerProvider } from "@t3tools/provider-core/server/snapshotProbe";
import { makeManagedServerProvider } from "@t3tools/provider-core/server/managedProvider";
import {
  defaultProviderContinuationIdentity,
  type ProviderDriver,
} from "@t3tools/provider-core/server/driver";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import { makeManualOnlyProviderMaintenanceCapabilities } from "@t3tools/provider-core/server/maintenanceResolver";
import { createModelCapabilities } from "@t3tools/shared/model";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { OpenDesignSettings } from "./settings.ts";
import { makeAdapter } from "./adapter.ts";
import type { OpenDesignDaemonUsage } from "./usage.ts";
import { openDesignUsageReader, type OpenDesignUsageReaderEnv } from "./usageHistory.ts";
export { openDesignUsageFormat, openDesignUsageReader } from "./usageHistory.ts";
export { resolveOpenDesignLaunch } from "./install.ts";
import {
  DEFAULT_MODEL_SLUG,
  driver,
  isOpenDesignModelId,
  isDaemonUnreachable,
  makeCli,
  openDesignModelSlug,
  type OpenDesignAgent,
  type OpenDesignAgents,
} from "./cli.ts";

export type OpenDesignDriverEnv =
  | ProviderHost.ProviderHost
  | ChildProcessSpawner.ChildProcessSpawner
  | FileSystem.FileSystem
  | Path.Path;
const unsupported = () =>
  Effect.fail(
    new TextGenerationError({
      operation: "OpenDesign",
      detail: "OpenDesign CLI は補助テキスト生成に対応していません。",
    }),
  );
const decodeSettings = Schema.decodeSync(OpenDesignSettings);
const display = "OpenDesign CLI";

interface OpenDesignAuthenticatedAuth {
  readonly status: "authenticated";
  readonly type: "opendesign";
  readonly label?: string;
  readonly workspaceId?: string;
}

const modelCapabilities = () => createModelCapabilities({ optionDescriptors: [] });
const availableAgents = (agents: ReadonlyArray<OpenDesignAgent>) =>
  agents.filter((agent) => agent.available !== false);

// モデルはエージェント単位で重複するため、選択は `agent:model` に畳む。
export const openDesignModels = (
  agents: ReadonlyArray<OpenDesignAgent>,
): ReadonlyArray<ServerProviderModel> => [
  {
    slug: DEFAULT_MODEL_SLUG,
    name: "OpenDesign",
    isCustom: false,
    isDefault: true,
    capabilities: modelCapabilities(),
  },
  ...availableAgents(agents).flatMap((agent) =>
    (agent.models ?? [])
      .filter((model) => isOpenDesignModelId(model.id))
      .map((model) => ({
        slug: openDesignModelSlug(agent.id, model.id),
        name: model.label ?? model.id,
        subProvider: agent.name ?? agent.id,
        isCustom: false,
        capabilities: modelCapabilities(),
      })),
  ),
];
export const openDesignSubProviders = (agents: ReadonlyArray<OpenDesignAgent>) => {
  const names: string[] = [];
  for (const agent of availableAgents(agents)) {
    const name = agent.name ?? agent.id;
    if (names.includes(name)) continue;
    names.push(name);
  }
  return names.map((name) => ({ name }));
};
export const OpenDesignDriver: ProviderDriver<
  OpenDesignSettings,
  OpenDesignDriverEnv,
  OpenDesignUsageReaderEnv
> = {
  driverKind: driver,
  metadata: { displayName: display, supportsMultipleInstances: true },
  configSchema: OpenDesignSettings,
  defaultConfig: () => decodeSettings({}),
  usage: openDesignUsageReader,
  create: Effect.fn("OpenDesignDriver.create")(function* ({
    instanceId,
    displayName,
    accentColor,
    environment,
    enabled,
    config,
  }) {
    const cli = yield* makeCli(config, yield* mergeProviderInstanceEnvironment(environment));
    const continuationIdentity = defaultProviderContinuationIdentity({
      driverKind: driver,
      instanceId,
    });
    const providerSnapshot = (input: {
      readonly checkedAt: string;
      readonly models: ReadonlyArray<ServerProviderModel>;
      readonly subProviders: ReadonlyArray<ServerProviderSubProvider>;
      readonly probe: Parameters<typeof buildServerProvider>[0]["probe"];
      readonly modelsIncomplete?: boolean;
    }): ServerProvider => ({
      ...buildServerProvider({
        presentation: {
          displayName: display,
          showInteractionModeToggle: false,
          supportedRuntimeModes: ["full-access"],
          supportsConversationRollback: false,
        },
        enabled,
        checkedAt: input.checkedAt,
        models: input.models,
        probe: input.probe,
      }),
      ...(input.subProviders.length > 0 ? { subProviders: input.subProviders } : {}),
      ...(input.modelsIncomplete ? { modelsIncomplete: true } : {}),
      instanceId,
      driver,
      continuation: { groupKey: continuationIdentity.continuationKey },
      ...(displayName ? { displayName } : {}),
      ...(accentColor ? { accentColor } : {}),
    });
    let retrySoon = false;
    // 一時的な読み取り失敗でサインイン済み表示を落とさないよう、直近の認証情報を覚えておく。
    let lastAuthenticatedAuth: OpenDesignAuthenticatedAuth | undefined;
    const resolveAuth = (
      usage: OpenDesignDaemonUsage | undefined,
      ready: boolean,
    ): ServerProviderAuth => {
      if (usage?.authStatus === "authenticated") {
        const previous = lastAuthenticatedAuth;
        const sameWorkspace =
          previous !== undefined &&
          (usage.workspaceId === undefined || previous.workspaceId === usage.workspaceId);
        const label = usage.planLabel ?? (sameWorkspace ? previous?.label : undefined);
        const workspaceId =
          usage.workspaceId ?? (sameWorkspace ? previous?.workspaceId : undefined);
        const next: OpenDesignAuthenticatedAuth = {
          status: "authenticated",
          type: "opendesign",
          ...(label ? { label } : {}),
          ...(workspaceId ? { workspaceId } : {}),
        };
        lastAuthenticatedAuth = next;
        return next;
      }
      if (usage?.authStatus === "unauthenticated") {
        lastAuthenticatedAuth = undefined;
        return { status: "unauthenticated", type: "opendesign" };
      }
      return ready && lastAuthenticatedAuth ? lastAuthenticatedAuth : { status: "unknown" };
    };
    const checkProvider = Effect.gen(function* () {
      const binary = enabled ? yield* Effect.result(cli.identify) : null;
      const installed = binary?._tag === "Success";
      const result = installed ? yield* Effect.result(cli.connect) : binary;
      const ready = result?._tag === "Success";
      const [fetched, usage]: readonly [OpenDesignAgents, OpenDesignDaemonUsage | undefined] = ready
        ? yield* Effect.all([cli.agents, cli.usage], { concurrency: "unbounded" })
        : [{ agents: [], incomplete: false }, undefined];
      // 起動待ちか一覧の取りこぼしだけ、短い間隔で確認し直す。
      const unreachable = result?._tag === "Failure" && isDaemonUnreachable(result.failure.detail);
      retrySoon = enabled && installed && (fetched.incomplete || unreachable);
      return providerSnapshot({
        checkedAt: DateTime.formatIso(yield* DateTime.now),
        models: openDesignModels(fetched.agents),
        subProviders: openDesignSubProviders(fetched.agents),
        probe: {
          installed,
          version: null,
          status: ready ? "ready" : enabled ? "error" : "warning",
          auth: resolveAuth(usage, ready),
          ...(result?._tag === "Failure" ? { message: result.failure.detail } : {}),
          ...(usage ? { usageLimits: usage.limits } : {}),
        },
        ...(fetched.incomplete ? { modelsIncomplete: true } : {}),
      });
    });
    // 起動時に CLI や HTTP を待つと他のプロバイダの準備まで止めるため、初回は軽い見込みだけを返す。
    const initialSnapshot = Effect.map(DateTime.now, (now) =>
      providerSnapshot({
        checkedAt: DateTime.formatIso(now),
        models: openDesignModels([]),
        subProviders: [],
        probe: { installed: false, version: null, status: "warning", auth: { status: "unknown" } },
      }),
    );
    const snapshot = yield* makeManagedServerProvider({
      resolveMaintenance: () =>
        Effect.succeed(
          makeManualOnlyProviderMaintenanceCapabilities({ provider: driver, packageName: null }),
        ),
      getSettings: Effect.succeed(config),
      streamSettings: Stream.empty,
      haveSettingsChanged: () => false,
      initialSnapshot: () => initialSnapshot,
      checkProvider,
      retryCheckSoon: (provider) => provider.enabled && retrySoon,
    }).pipe(
      Effect.mapError(
        (cause) =>
          new ProviderDriverError({
            driver,
            instanceId,
            detail: "OpenDesign を初期化できませんでした。",
            cause,
          }),
      ),
    );
    return {
      instanceId,
      driverKind: driver,
      continuationIdentity,
      displayName,
      accentColor,
      enabled,
      snapshot,
      orchestrationAdapter: makeAdapter(instanceId, cli),
      textGeneration: {
        generateTranscriptionPostProcessing: unsupported,
        generateCommitMessage: unsupported,
        generatePrContent: unsupported,
        generateBranchName: unsupported,
        generateThreadTitle: unsupported,
        generateReviewGuide: unsupported,
      },
    };
  }),
};
