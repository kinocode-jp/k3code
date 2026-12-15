import {
  resolveProjectProviderInstanceEnabled,
  type ModelSelection,
  type ProjectId,
  type ProviderDriverKind,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";

const DATE_OR_LATEST_SUFFIX_RE = /-(latest|\d{8}|\d{4}-\d{2}-\d{2})$/;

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
 * Finds the best matching model slug on `provider` for `targetModel`:
 * exact slug > normalized exact (prefix/dot difference) > base key without date/latest suffix.
 * For another account of the same driver whose models are not loaded yet, reuses `targetModel`.
 */
export function findMatchingModelSlug(
  provider: Pick<ServerProvider, "models">,
  targetModel: string,
  sameDriver: boolean,
): string | null {
  const models = provider.models ?? [];
  const exact = models.find((entry) => entry.slug === targetModel);
  if (exact) return exact.slug;

  const targetNormalized = normalizeFallbackModelKey(targetModel);
  if (targetNormalized.length > 0) {
    const normalizedMatch = models.find(
      (entry) => normalizeFallbackModelKey(entry.slug) === targetNormalized,
    );
    if (normalizedMatch) return normalizedMatch.slug;

    const targetBase = baseFallbackModelKey(targetNormalized);
    if (targetBase.length > 0) {
      const baseMatch = models.find(
        (entry) => baseFallbackModelKey(normalizeFallbackModelKey(entry.slug)) === targetBase,
      );
      if (baseMatch) return baseMatch.slug;
    }
  }

  if (sameDriver && models.length === 0) {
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
  const currentDriver: ProviderDriverKind | null =
    input.providers?.find((entry) => entry.instanceId === input.current.instanceId)?.driver ??
    input.settings?.providerInstances[input.current.instanceId]?.driver ??
    null;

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

    if (currentDriver !== null) {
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
    }

    for (const provider of otherProviders) {
      if (currentDriver !== null && provider.driver === currentDriver) continue;
      const matched = findMatchingModelSlug(provider, input.current.model, false);
      if (!matched) continue;
      push({
        instanceId: provider.instanceId,
        model: matched,
      });
    }
  } else if (currentDriver !== null && input.settings !== undefined) {
    const sameDriverInstances = sortByPreferredInstance(
      Object.entries(input.settings.providerInstances)
        .filter(
          ([instanceId, config]) =>
            instanceId !== input.current.instanceId &&
            config.driver === currentDriver &&
            resolveProjectProviderInstanceEnabled(
              input.settings!,
              input.projectId ?? null,
              instanceId as ProviderInstanceId,
            ),
        )
        .map(([instanceId]) => ({ instanceId: instanceId as ProviderInstanceId })),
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
