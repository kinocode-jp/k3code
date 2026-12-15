import {
  defaultInstanceIdForDriver,
  ProviderDriverKind,
  resolveProjectProviderInstanceEnabled,
  type ModelSelection,
  type ProjectId,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";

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
 * Returns false when `modelSlug` belongs to a sub-provider (e.g. an unauthenticated backend on
 * fx/opencode/pi) that currently reports an `unavailableReason`.
 */
export function isModelSubProviderAvailable(
  provider: Pick<ServerProvider, "models" | "subProviders">,
  modelSlug: string,
): boolean {
  const subProviders = provider.subProviders;
  if (!subProviders || subProviders.length === 0) return true;
  const models = provider.models ?? [];
  const model = models.find((entry) => entry.slug === modelSlug);
  const subProviderName = model?.subProvider;
  if (!subProviderName) return true;
  const sub = subProviders.find((entry) => entry.name === subProviderName);
  return !sub?.unavailableReason;
}

/**
 * Finds the best matching runnable model slug on `provider` for `targetModel`:
 * exact slug > normalized exact (prefix/dot difference) > base key without date/latest suffix.
 * Generic placeholders ("default", "auto") never match across different drivers.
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

  const models = (provider.models ?? []).filter((entry) =>
    isModelSubProviderAvailable(provider, entry.slug),
  );
  const exact = models.find((entry) => entry.slug === targetModel);
  if (exact) return exact.slug;

  if (targetNormalized.length > 0) {
    const normalizedMatch = models.find(
      (entry) => normalizeFallbackModelKey(entry.slug) === targetNormalized,
    );
    if (normalizedMatch) return normalizedMatch.slug;

    const targetBase = baseFallbackModelKey(targetNormalized);
    if (targetBase.length > 0 && (sameDriver || !GENERIC_PLACEHOLDER_MODEL_KEYS.has(targetBase))) {
      const baseMatch = models.find(
        (entry) => baseFallbackModelKey(normalizeFallbackModelKey(entry.slug)) === targetBase,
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
  const currentDriver: ProviderDriverKind =
    input.providers?.find((entry) => entry.instanceId === input.current.instanceId)?.driver ??
    input.settings?.providerInstances[input.current.instanceId]?.driver ??
    ProviderDriverKind.make(input.current.instanceId);

  const preferredOrder = buildPreferredInstanceOrder({
    providerFallbackChain: chain,
    fallbackModelSelection: fallbackModel,
  });

  const candidates: Array<ModelSelection> = [];
  const seen = new Set<string>([selectionKey(input.current)]);
  const push = (selection: ModelSelection) => {
    const key = selectionKey(selection);
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(selection);
  };

  if (input.providers !== null) {
    const otherProviders = sortByPreferredInstance(
      input.providers.filter((entry) => entry.instanceId !== input.current.instanceId),
      preferredOrder,
    );

    for (const provider of otherProviders) {
      if (provider.driver !== currentDriver) continue;
      const matched = findMatchingModelSlug(provider, input.current.model, true);
      if (!matched) continue;
      push({
        instanceId: provider.instanceId,
        model: matched,
        ...(input.current.options ? { options: input.current.options } : {}),
      });
    }

    for (const provider of otherProviders) {
      if (provider.driver === currentDriver) continue;
      const matched = findMatchingModelSlug(provider, input.current.model, false);
      if (!matched) continue;
      push({
        instanceId: provider.instanceId,
        model: matched,
      });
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
      push({
        instanceId,
        model: input.current.model,
        ...(input.current.options ? { options: input.current.options } : {}),
      });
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
