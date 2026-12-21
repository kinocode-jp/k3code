import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Schema from "effect/Schema";
import type * as Duration from "effect/Duration";
import type { ModelSelection, ProjectId, ProviderInstanceId } from "@t3tools/contracts";
import {
  isProviderAvailable,
  isProviderTextGenerationCapable,
  resolveProjectProviderInstanceEnabled,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import { fallbackTextGenerationModelSelection } from "@t3tools/shared/serverSettings";
import * as ServerSettings from "../serverSettings.ts";
import type { ProviderTextGeneration } from "@t3tools/provider-core/server/textGeneration";
import { TextGenerationError } from "@t3tools/contracts";

import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as ThreadTitleLinks from "./ThreadTitleLinks.ts";
import * as TextGenerators from "./TextGenerators.ts";
import * as TextGenerationOperations from "@t3tools/provider-core/server/textGenerationOperations";

export type {
  BranchNameGenerationInput,
  BranchNameGenerationResult,
  CommitMessageGenerationInput,
  CommitMessageGenerationResult,
  PrContentGenerationInput,
  PrContentGenerationResult,
  ReviewGuideGenerationInput,
  ReviewGuideGenerationResult,
  ThreadTitleGenerationInput,
  ThreadTitleGenerationResult,
  TranscriptionPostProcessingInput,
  TranscriptionPostProcessingResult,
} from "@t3tools/provider-core/server/textGeneration";

export class TextGeneration extends Context.Service<TextGeneration, ProviderTextGeneration>()(
  "t3/textGeneration/TextGeneration",
) {}

type TextGenerationOp =
  | "generateCommitMessage"
  | "generatePrContent"
  | "generateBranchName"
  | "generateThreadTitle"
  | "generateReviewGuide"
  | "generateTranscriptionPostProcessing";

const resolveInstance = (
  registry: ProviderInstanceRegistry.ProviderInstanceRegistry["Service"],
  operation: TextGenerationOp,
  instanceId: ProviderInstanceId,
): Effect.Effect<ProviderInstance["textGeneration"], TextGenerationError> =>
  registry.getInstance(instanceId).pipe(
    Effect.flatMap((instance) =>
      instance
        ? Effect.succeed(instance.textGeneration)
        : Effect.fail(
            new TextGenerationError({
              operation,
              detail: `No provider instance registered for id '${instanceId}'.`,
            }),
          ),
    ),
  );

/** @public */
export const make = Effect.gen(function* () {
  const registry = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const sourceControl = yield* SourceControlProviderRegistry.SourceControlProviderRegistry;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const installationGate = yield* ProviderInstallationGate.ProviderInstallationGate;
  const textGenerators = yield* TextGenerators.TextGenerators;
  const generate = Effect.fn("TextGeneration.generate")(function* <A>(
    operation: TextGenerationOp,
    initialSelection: ModelSelection,
    projectId: ProjectId | null | undefined,
    invoke: (
      service: ProviderTextGeneration,
      modelSelection: ModelSelection,
    ) => Effect.Effect<A, TextGenerationError>,
  ) {
    let selection = initialSelection;
    const rejectedId = selection.instanceId;
    const instances = yield* registry.listInstances;
    const snapshots = yield* Effect.forEach(instances, (instance) => instance.snapshot.getSnapshot);
    const investigates = (instanceId: string) =>
      instances.some(
        (instance) => instance.instanceId === instanceId && instance.investigatesCheckout === true,
      );
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const settings = yield* serverSettings.getSettings.pipe(
      Effect.mapError(
        (cause) =>
          new TextGenerationError({
            operation,
            detail: "Could not read fallback model settings.",
            cause,
          }),
      ),
    );
    const isCandidateUsable = Effect.fnUntraced(function* (
      candidate: ModelSelection,
      excluded: ReadonlyArray<ModelSelection>,
    ) {
      if (
        excluded.some(
          (item) => item.instanceId === candidate.instanceId && item.model === candidate.model,
        )
      ) {
        return false;
      }
      if (
        !resolveProjectProviderInstanceEnabled(settings, projectId ?? null, candidate.instanceId)
      ) {
        return false;
      }
      const runner = yield* textGenerators.runner(candidate.instanceId);
      const provider = snapshots.find((entry) => entry.instanceId === candidate.instanceId);
      if (runner !== undefined) {
        return (
          operation !== "generateReviewGuide" &&
          (provider === undefined ||
            (provider.enabled === true &&
              provider.installed &&
              provider.auth.status !== "unauthenticated" &&
              provider.status !== "error" &&
              !exhaustedUsageWindow(provider, now, candidate.model)))
        );
      }
      if (provider === undefined) return false;
      return (
        provider.enabled === true &&
        provider.installed &&
        provider.auth.status !== "unauthenticated" &&
        provider.status !== "error" &&
        isProviderAvailable(provider) &&
        isProviderTextGenerationCapable(provider) &&
        provider.models.find((entry) => entry.slug === candidate.model)?.supportsTextGeneration !==
          false &&
        (operation !== "generateReviewGuide" || investigates(provider.instanceId)) &&
        !exhaustedUsageWindow(provider, now, candidate.model)
      );
    });

    const pickFallback = Effect.fnUntraced(function* (
      excluded: ReadonlyArray<ModelSelection>,
    ): Effect.fn.Return<ModelSelection | null> {
      const chainCandidates: ReadonlyArray<ModelSelection> = [
        ...settings.providerFallbackChain,
        ...(settings.auxiliaryModelSelection !== null &&
        settings.textGenerationModelSelection.instanceId !==
          settings.auxiliaryModelSelection.instanceId
          ? [settings.textGenerationModelSelection]
          : settings.auxiliaryModelSelection !== null &&
              settings.textGenerationModelSelection.model !== settings.auxiliaryModelSelection.model
            ? [settings.textGenerationModelSelection]
            : []),
      ];
      for (const candidate of chainCandidates) {
        if (yield* isCandidateUsable(candidate, excluded)) return candidate;
      }
      const primary = excluded[0] ?? selection;
      const syncProviderUsable = (
        instanceId: ProviderInstanceId,
        driver: string,
        model: string,
      ) => {
        const candidate = { instanceId, model };
        if (
          excluded.some(
            (item) => item.instanceId === candidate.instanceId && item.model === candidate.model,
          )
        ) {
          return false;
        }
        const provider = snapshots.find((entry) => entry.instanceId === instanceId);
        if (provider === undefined) return false;
        return (
          provider.enabled === true &&
          resolveProjectProviderInstanceEnabled(settings, projectId ?? null, instanceId) &&
          provider.installed &&
          provider.auth.status !== "unauthenticated" &&
          provider.status !== "error" &&
          isProviderAvailable(provider) &&
          isProviderTextGenerationCapable(provider) &&
          provider.models.find((entry) => entry.slug === model)?.supportsTextGeneration !== false &&
          (operation !== "generateReviewGuide" || investigates(instanceId)) &&
          !exhaustedUsageWindow(provider, now, model)
        );
      };
      const fallbackWhere = (sameInstance: boolean) =>
        fallbackTextGenerationModelSelection(
          settings.providerInstances,
          (instanceId, driver, model) => {
            if (sameInstance ? model === primary.model : instanceId === primary.instanceId) {
              return false;
            }
            return syncProviderUsable(instanceId, driver, model);
          },
          { defaultModelSelection: settings.defaultModelSelection },
        );
      return fallbackWhere(false) ?? fallbackWhere(true);
    });

    const textGenerator = yield* textGenerators.runner(selection.instanceId);
    const selected = snapshots.find((provider) => provider.instanceId === selection.instanceId);
    const selectedDisabled = selected?.enabled === false;
    // A review guide reaches a text generator or non-investigating agent only through a fallback.
    const cannotInvestigate =
      operation === "generateReviewGuide" &&
      (textGenerator !== undefined ||
        (selected !== undefined && !investigates(selected.instanceId)));
    // Only a failed probe counts: a pending one is also not installed yet.
    const unusable =
      cannotInvestigate ||
      selectedDisabled ||
      !resolveProjectProviderInstanceEnabled(settings, projectId ?? null, selection.instanceId) ||
      (textGenerator === undefined && selected === undefined) ||
      (selected?.enabled === true &&
        (!isProviderTextGenerationCapable(selected) ||
          selected.models.find((model) => model.slug === selection.model)
            ?.supportsTextGeneration === false ||
          (selected.status === "error" &&
            (!selected.installed || selected.auth.status === "unauthenticated"))));
    if (unusable || exhaustedUsageWindow(selected, now, selection.model)) {
      // Configured fallback chain or auxiliary->main fallback first; then driver defaults.
      selection = (yield* pickFallback([selection])) ?? selection;
    }
    if (cannotInvestigate && selection.instanceId === rejectedId) {
      return yield* new TextGenerationError({
        operation,
        detail:
          "Review guides need a coding agent that can read the checkout. None is ready. Pick Codex or Claude as the review guide model in Settings → Projects & Git → Code review.",
      });
    }
    if (selectedDisabled && selection.instanceId === selected.instanceId) {
      return yield* new TextGenerationError({
        operation,
        detail:
          "No text generation provider is available. Enable a provider that can generate text in Settings → AI & usage limits → Providers.",
      });
    }
    const executeSelection = Effect.fnUntraced(function* (target: ModelSelection) {
      const runner = yield* textGenerators.runner(target.instanceId);
      if (runner !== undefined) {
        if (operation === "generateReviewGuide") {
          return yield* new TextGenerationError({
            operation,
            detail:
              "Review guides need a coding agent that can read the checkout. None is ready. Pick Codex or Claude as the review guide model in Settings → Projects & Git → Code review.",
          });
        }
        return yield* invoke(TextGenerationOperations.fromRunner("TextGenerator", runner), target);
      }
      return yield* installationGate.execute(
        target.instanceId,
        resolveInstance(registry, operation, target.instanceId).pipe(
          Effect.flatMap((service) => invoke(service, target)),
        ),
      );
    });
    return yield* executeSelection(selection).pipe(
      Effect.catch(
        Effect.fnUntraced(function* (error) {
          const shouldFallback =
            settings.providerFallbackOnError ||
            (settings.auxiliaryModelSelection !== null &&
              selection.instanceId === settings.auxiliaryModelSelection.instanceId &&
              selection.model === settings.auxiliaryModelSelection.model);
          const fallback = shouldFallback ? yield* pickFallback([selection]) : null;
          return fallback === null ? yield* error : yield* executeSelection(fallback);
        }),
      ),
    );
  });
  return TextGeneration.of({
    generateCommitMessage: Effect.fn("TextGeneration.generateCommitMessage")(function (input) {
      return generate(
        "generateCommitMessage",
        input.modelSelection,
        input.projectId,
        (service, modelSelection) => service.generateCommitMessage({ ...input, modelSelection }),
      );
    }),
    generatePrContent: Effect.fn("TextGeneration.generatePrContent")(function (input) {
      return generate(
        "generatePrContent",
        input.modelSelection,
        input.projectId,
        (service, modelSelection) => service.generatePrContent({ ...input, modelSelection }),
      );
    }),
    generateBranchName: Effect.fn("TextGeneration.generateBranchName")(function (input) {
      return generate(
        "generateBranchName",
        input.modelSelection,
        input.projectId,
        (service, modelSelection) => service.generateBranchName({ ...input, modelSelection }),
      );
    }),
    generateReviewGuide: Effect.fn("TextGeneration.generateReviewGuide")(function (input) {
      return generate(
        "generateReviewGuide",
        input.modelSelection,
        input.projectId,
        (service, modelSelection) => service.generateReviewGuide({ ...input, modelSelection }),
      );
    }),
    generateTranscriptionPostProcessing: Effect.fn(
      "TextGeneration.generateTranscriptionPostProcessing",
    )(function (input) {
      return generate(
        "generateTranscriptionPostProcessing",
        input.modelSelection,
        null,
        (service, modelSelection) =>
          service.generateTranscriptionPostProcessing({ ...input, modelSelection }),
      );
    }),
    generateThreadTitle: Effect.fn("TextGeneration.generateThreadTitle")(function (input) {
      return generate(
        "generateThreadTitle",
        input.modelSelection,
        input.projectId,
        (textGeneration, modelSelection) =>
          Effect.gen(function* () {
            const linkedContext =
              input.linkedContext ??
              (yield* ThreadTitleLinks.resolveThreadTitleLinks(input).pipe(
                Effect.provideService(
                  SourceControlProviderRegistry.SourceControlProviderRegistry,
                  sourceControl,
                ),
              ));
            return yield* textGeneration.generateThreadTitle({
              ...input,
              linkedContext,
              modelSelection,
            });
          }),
      );
    }),
    generateStructured: Effect.fn("TextGeneration.generateStructured")(function* <
      S extends Schema.Top & { readonly DecodingServices: never },
    >(input: {
      readonly operation: TextGenerationOp;
      readonly cwd: string;
      readonly prompt: string;
      readonly outputSchema: S;
      readonly modelSelection: ModelSelection;
      readonly projectId?: ProjectId | null | undefined;
      readonly responseTimeout?: `${number} ${Duration.Unit}` | undefined;
    }) {
      return yield* generate(
        input.operation,
        input.modelSelection,
        input.projectId,
        (service, modelSelection) =>
          service.generateStructured
            ? service.generateStructured({ ...input, modelSelection })
            : Effect.fail(
                new TextGenerationError({
                  operation: input.operation,
                  detail: `Provider '${modelSelection.instanceId}' does not support structured review output.`,
                }),
              ),
      );
    }),
  });
});

export const layer = Layer.effect(TextGeneration, make).pipe(
  Layer.provideMerge(TextGenerators.layer),
);
