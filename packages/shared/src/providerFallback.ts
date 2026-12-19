import {
  ANTIGRAVITY_DEFAULT_MODEL,
  defaultInstanceIdForDriver,
  isProviderAvailable,
  ProviderDriverKind,
  resolveProjectProviderInstanceEnabled,
  type ModelSelection,
  type ProjectId,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerProviderModel,
  type ServerSettings,
} from "@t3tools/contracts";

// Open Design はスレッドのフォルダーではなく自分のプロジェクトで動くので、自動では切り替えない。
const AUTOMATIC_FALLBACK_EXCLUDED_DRIVERS: ReadonlySet<string> = new Set(["opendesign"]);

const DATE_OR_LATEST_SUFFIX_RE = /-(latest|\d{8}|\d{4}-\d{2}-\d{2})$/;
const GENERIC_PLACEHOLDER_MODEL_KEYS: ReadonlySet<string> = new Set([
  "default",
  "auto",
  "antigravity-default",
]);

function selectionKey(selection: Pick<ModelSelection, "instanceId" | "model">): string {
  return `${selection.instanceId}\0${selection.model}`;
}

/** Normalizes a model slug for cross-provider matching (strips provider prefix, lowercases, unifies dots/dashes). */
export function normalizeFallbackModelKey(slug: string): string {
  const trimmed = slug.trim();
  const slashIndex = trimmed.lastIndexOf("/");
  const base = slashIndex >= 0 ? trimmed.slice(slashIndex + 1) : trimmed;
  return base.toLowerCase().replaceAll(".", "-");
}

function baseFallbackModelKey(normalizedKey: string): string {
  return normalizedKey.replace(DATE_OR_LATEST_SUFFIX_RE, "");
}

/**
 * Collects sub-provider names that currently report an `unavailableReason`, or `null` when all
 * sub-providers are available. Precomputing this avoids O(N^2) lookups across large model catalogs.
 */
export function unavailableSubProviderNames(
  provider: Pick<ServerProvider, "subProviders">,
): ReadonlySet<string> | null {
  const subProviders = provider.subProviders;
  if (!subProviders || subProviders.length === 0) return null;
  let unavailable: Set<string> | null = null;
  for (const sub of subProviders) {
    if (sub.unavailableReason) {
      unavailable ??= new Set();
      unavailable.add(sub.name);
    }
  }
  return unavailable;
}

export function isProviderModelSubProviderAvailable(
  unavailableSubProviders: ReadonlySet<string> | null,
  model: Pick<ServerProviderModel, "subProvider">,
): boolean {
  return !model.subProvider || !unavailableSubProviders?.has(model.subProvider);
}

/**
 * Returns false when `modelSlug` belongs to a sub-provider (e.g. an unauthenticated backend on
 * fx/opencode/pi) that currently reports an `unavailableReason`.
 */
export function isModelSubProviderAvailable(
  provider: Pick<ServerProvider, "models" | "subProviders">,
  modelSlug: string,
): boolean {
  const unavailableSubProviders = unavailableSubProviderNames(provider);
  if (unavailableSubProviders === null) return true;
  const canonicalSlug = resolveCanonicalFallbackModelSlug(provider, modelSlug);
  const model = (provider.models ?? []).find((entry) => entry.slug === canonicalSlug);
  if (!model) return true;
  return isProviderModelSubProviderAvailable(unavailableSubProviders, model);
}

/**
 * Checks whether a provider snapshot is healthy enough to offer models as fallback targets.
 */
export function isFallbackProviderEligible(provider: ServerProvider): boolean {
  return (
    provider.enabled &&
    provider.installed &&
    provider.status !== "error" &&
    provider.status !== "disabled" &&
    provider.auth.status !== "unauthenticated" &&
    isProviderAvailable(provider)
  );
}

/**
 * Returns runnable models from a healthy provider snapshot (excluding unavailable sub-providers
 * and Antigravity's placeholder default slug).
 */
export function collectEligibleFallbackModels(
  provider: ServerProvider,
): ReadonlyArray<ServerProviderModel> {
  if (!isFallbackProviderEligible(provider)) return [];
  const unavailableSubProviders = unavailableSubProviderNames(provider);
  return (provider.models ?? []).filter(
    (model) =>
      !(provider.driver === "antigravity" && model.slug === ANTIGRAVITY_DEFAULT_MODEL) &&
      isProviderModelSubProviderAvailable(unavailableSubProviders, model),
  );
}

/**
 * Resolves a model alias (such as `antigravity-default`) to its canonical runnable slug on
 * `provider` when the catalog advertises it.
 */
export function resolveCanonicalFallbackModelSlug(
  provider: Pick<ServerProvider, "models">,
  modelSlug: string,
): string {
  const models = provider.models ?? [];
  const match = models.find(
    (entry) => entry.slug === modelSlug || entry.aliases?.includes(modelSlug),
  );
  return match?.slug ?? modelSlug;
}

/**
 * Finds the best matching runnable model slug on `provider` for `targetModel`:
 * exact slug/alias > normalized exact (prefix/dot difference) > base key without date/latest suffix.
 * Generic placeholders ("default", "auto", "antigravity-default") never match across different drivers.
 * For another account of the same driver whose models are not loaded yet, reuses `targetModel`.
 */
export function findMatchingModelSlug(
  provider: Pick<ServerProvider, "models" | "subProviders">,
  targetModel: string,
  sameDriver: boolean,
): string | null {
  const targetNormalized = normalizeFallbackModelKey(targetModel);
  if (!sameDriver && GENERIC_PLACEHOLDER_MODEL_KEYS.has(targetNormalized)) {
    return null;
  }

  const unavailableSubProviders = unavailableSubProviderNames(provider);
  const models = (provider.models ?? []).filter((entry) =>
    isProviderModelSubProviderAvailable(unavailableSubProviders, entry),
  );
  const exactSlug = models.find((entry) => entry.slug === targetModel);
  if (exactSlug) return exactSlug.slug;
  const exactAlias = models.find((entry) => entry.aliases?.includes(targetModel));
  if (exactAlias) return exactAlias.slug;

  const candidateKeys = (entry: ServerProviderModel): ReadonlyArray<string> => {
    const keys: Array<string> = [normalizeFallbackModelKey(entry.slug)];
    for (const alias of entry.aliases ?? []) {
      const normalized = normalizeFallbackModelKey(alias);
      if (sameDriver || !GENERIC_PLACEHOLDER_MODEL_KEYS.has(normalized)) {
        keys.push(normalized);
      }
    }
    return keys;
  };

  if (targetNormalized.length > 0) {
    const normalizedMatch = models.find((entry) => candidateKeys(entry).includes(targetNormalized));
    if (normalizedMatch) return normalizedMatch.slug;

    const targetBase = baseFallbackModelKey(targetNormalized);
    if (targetBase.length > 0 && (sameDriver || !GENERIC_PLACEHOLDER_MODEL_KEYS.has(targetBase))) {
      const baseMatch = models.find((entry) =>
        candidateKeys(entry).some((key) => baseFallbackModelKey(key) === targetBase),
      );
      if (baseMatch) return baseMatch.slug;
    }
  }

  if (sameDriver && (provider.models ?? []).length === 0) {
    return targetModel;
  }
  return null;
}

function buildPreferredInstanceOrder(input: {
  readonly providerFallbackChain?: ReadonlyArray<ModelSelection> | undefined;
  readonly fallbackModelSelection?: ModelSelection | null | undefined;
}): ReadonlyMap<ProviderInstanceId, number> {
  const order = new Map<ProviderInstanceId, number>();
  let rank = 0;
  for (const item of input.providerFallbackChain ?? []) {
    if (!order.has(item.instanceId)) {
      order.set(item.instanceId, rank);
      rank += 1;
    }
  }
  if (input.fallbackModelSelection && !order.has(input.fallbackModelSelection.instanceId)) {
    order.set(input.fallbackModelSelection.instanceId, rank);
  }
  return order;
}

function sortByPreferredInstance<T extends { readonly instanceId: ProviderInstanceId }>(
  items: ReadonlyArray<T>,
  preferredOrder: ReadonlyMap<ProviderInstanceId, number>,
): ReadonlyArray<T> {
  if (preferredOrder.size === 0) return items;
  return items
    .map((item, index) => ({
      item,
      index,
      rank: preferredOrder.get(item.instanceId) ?? Number.MAX_SAFE_INTEGER,
    }))
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map(({ item }) => item);
}

/**
 * Builds fallback candidates in priority order so the same model stays active as long as possible:
 * 1. Another account of the same provider driver with the same model.
 * 2. Another provider driver offering the same model.
 * 3. Shared fallback settings (`providerFallbackChain`, then `fallbackModelSelection`).
 */
export function collectPrioritizedFallbackCandidates(input: {
  readonly current: ModelSelection;
  readonly providers: ReadonlyArray<ServerProvider> | null;
  readonly settings?: Pick<
    ServerSettings,
    | "providerInstances"
    | "projectSettingsOverrides"
    | "providerFallbackChain"
    | "fallbackModelSelection"
  >;
  readonly providerFallbackChain?: ReadonlyArray<ModelSelection> | undefined;
  readonly fallbackModelSelection?: ModelSelection | null | undefined;
  readonly projectId?: ProjectId | null | undefined;
}): ReadonlyArray<ModelSelection> {
  const chain = input.providerFallbackChain ?? input.settings?.providerFallbackChain ?? [];
  const fallbackModel =
    input.fallbackModelSelection !== undefined
      ? input.fallbackModelSelection
      : (input.settings?.fallbackModelSelection ?? null);
  const providersById = new Map<ProviderInstanceId, ServerProvider>();
  for (const provider of input.providers ?? []) {
    providersById.set(provider.instanceId, provider);
  }
  const canonicalKey = (selection: Pick<ModelSelection, "instanceId" | "model">): string => {
    const provider = providersById.get(selection.instanceId);
    const canonicalModel = provider
      ? resolveCanonicalFallbackModelSlug(provider, selection.model)
      : selection.model;
    return selectionKey({ instanceId: selection.instanceId, model: canonicalModel });
  };

  const currentProvider = providersById.get(input.current.instanceId);
  const currentDriver: ProviderDriverKind =
    currentProvider?.driver ??
    input.settings?.providerInstances[input.current.instanceId]?.driver ??
    ProviderDriverKind.make(input.current.instanceId);
  const resolvedCurrentModel = currentProvider
    ? resolveCanonicalFallbackModelSlug(currentProvider, input.current.model)
    : input.current.model;

  const preferredOrder = buildPreferredInstanceOrder({
    providerFallbackChain: chain,
    fallbackModelSelection: fallbackModel,
  });

  const configuredByKey = new Map<string, ModelSelection>();
  for (const item of chain) {
    const key = canonicalKey(item);
    if (!configuredByKey.has(key)) configuredByKey.set(key, item);
  }
  if (fallbackModel !== null) {
    const key = canonicalKey(fallbackModel);
    if (!configuredByKey.has(key)) configuredByKey.set(key, fallbackModel);
  }

  const candidates: Array<ModelSelection> = [];
  const seen = new Set<string>([canonicalKey(input.current)]);
  const push = (selection: ModelSelection) => {
    const key = canonicalKey(selection);
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(selection);
  };
  const pushAutoCandidate = (
    instanceId: ProviderInstanceId,
    model: string,
    inheritCurrentOptions: boolean,
  ) => {
    const configured = configuredByKey.get(canonicalKey({ instanceId, model }));
    const options =
      configured?.options ?? (inheritCurrentOptions ? input.current.options : undefined);
    push({
      instanceId,
      model,
      ...(options ? { options } : {}),
    });
  };

  if (input.providers !== null) {
    const otherProviders = sortByPreferredInstance(
      input.providers.filter((entry) => entry.instanceId !== input.current.instanceId),
      preferredOrder,
    );

    for (const provider of otherProviders) {
      if (provider.driver !== currentDriver) continue;
      const matched = findMatchingModelSlug(provider, resolvedCurrentModel, true);
      if (!matched) continue;
      pushAutoCandidate(provider.instanceId, matched, true);
    }

    for (const provider of otherProviders) {
      if (
        provider.driver === currentDriver ||
        AUTOMATIC_FALLBACK_EXCLUDED_DRIVERS.has(provider.driver)
      )
        continue;
      const matched = findMatchingModelSlug(provider, resolvedCurrentModel, false);
      if (!matched) continue;
      pushAutoCandidate(provider.instanceId, matched, false);
    }
  } else if (input.settings !== undefined) {
    const configuredInstances = Object.entries(input.settings.providerInstances).map(
      ([instanceId, config]) => [instanceId as ProviderInstanceId, config.driver] as const,
    );
    const defaultId = defaultInstanceIdForDriver(currentDriver);
    if (!Object.hasOwn(input.settings.providerInstances, defaultId)) {
      configuredInstances.push([defaultId, currentDriver] as const);
    }
    const sameDriverInstances = sortByPreferredInstance(
      configuredInstances
        .filter(
          ([instanceId, driver]) =>
            instanceId !== input.current.instanceId &&
            driver === currentDriver &&
            resolveProjectProviderInstanceEnabled(
              input.settings!,
              input.projectId ?? null,
              instanceId,
            ),
        )
        .map(([instanceId]) => ({ instanceId })),
      preferredOrder,
    );
    for (const { instanceId } of sameDriverInstances) {
      pushAutoCandidate(instanceId, resolvedCurrentModel, true);
    }
  }

  for (const item of chain) {
    push(item);
  }
  if (fallbackModel !== null) {
    push(fallbackModel);
  }

  return candidates;
}
