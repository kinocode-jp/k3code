import { TextGenerationError, type ServerProvider } from "@t3tools/contracts";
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
import { driver, makeCli } from "./cli.ts";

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
export const OpenDesignDriver: ProviderDriver<OpenDesignSettings, OpenDesignDriverEnv> = {
  driverKind: driver,
  metadata: { displayName: display, supportsMultipleInstances: true },
  configSchema: OpenDesignSettings,
  defaultConfig: () => decodeSettings({}),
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
    const checkProvider = Effect.gen(function* () {
      const binary = enabled ? yield* Effect.result(cli.identify) : null;
      const installed = binary?._tag === "Success";
      const result = installed ? yield* Effect.result(cli.connect) : binary;
      return {
        ...buildServerProvider({
          presentation: {
            displayName: display,
            showInteractionModeToggle: false,
            supportedRuntimeModes: ["full-access"],
            supportsConversationRollback: false,
          },
          enabled,
          checkedAt: DateTime.formatIso(yield* DateTime.now),
          models: [
            {
              slug: "default",
              name: "OpenDesign",
              isCustom: false,
              capabilities: createModelCapabilities({ optionDescriptors: [] }),
            },
          ],
          probe: {
            installed,
            version: null,
            status: result?._tag === "Success" ? "ready" : enabled ? "error" : "warning",
            auth: { status: "unknown" },
            ...(result?._tag === "Failure" ? { message: result.failure.detail } : {}),
          },
        }),
        instanceId,
        driver,
        continuation: { groupKey: continuationIdentity.continuationKey },
        ...(displayName ? { displayName } : {}),
        ...(accentColor ? { accentColor } : {}),
      } satisfies ServerProvider;
    });
    const snapshot = yield* makeManagedServerProvider({
      resolveMaintenance: () =>
        Effect.succeed(
          makeManualOnlyProviderMaintenanceCapabilities({ provider: driver, packageName: null }),
        ),
      getSettings: Effect.succeed(config),
      streamSettings: Stream.empty,
      haveSettingsChanged: () => false,
      initialSnapshot: () => checkProvider,
      checkProvider,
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
