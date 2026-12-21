import { useAtomValue } from "@effect/atom-react";
import { type Bot, type EnvironmentId, uniqueBotProjects } from "@t3tools/contracts";

import { Atom, AsyncResult } from "effect/reactivity";
import { environmentSummaries } from "./presentation";
import { primaryEnvironmentIdAtom } from "./primaryEnvironment";
import { serverEnvironment } from "./server";
import { useEnvironmentQuery } from "./query";

/** Bots this environment knows. A bot with no home thread is skipped by the list itself. */
export function useEnvironmentBots(environmentId: EnvironmentId | null): {
  readonly bots: ReadonlyArray<Bot>;
  readonly loaded: boolean;
  readonly error: string | null;
} {
  // The hook must run even with no environment; a null atom reads as no data below.
  const query = useEnvironmentQuery(
    environmentId === null ? null : serverEnvironment.botsLive({ environmentId, input: {} }),
  );
  return {
    bots: query.data?.bots ?? [],
    loaded: query.data !== undefined,
    error: query.error,
  };
}

const botSidebarScopeAtom = Atom.make((get) => {
  const primary = get(primaryEnvironmentIdAtom);
  const ids = new Set<EnvironmentId>();
  if (primary !== null) ids.add(primary);
  for (const id of get(environmentSummaries.connectedEnvironmentIdsAtom)) ids.add(id);

  const botsByEnvironment = new Map<EnvironmentId, ReadonlyArray<Bot>>();
  const botProjectKeys = new Set<string>();
  const botEnvironmentIds = new Set<string>();
  for (const environmentId of ids) {
    const result = get(serverEnvironment.botsLive({ environmentId, input: {} }));
    const bots = AsyncResult.getOrElse(result, () => null)?.bots;
    if (!bots?.length) continue;
    botsByEnvironment.set(environmentId, bots);
    botEnvironmentIds.add(environmentId);
    for (const id of uniqueBotProjects(bots)) botProjectKeys.add(environmentId + ":" + id);
  }
  return { botsByEnvironment, botProjectKeys, botEnvironmentIds };
});

export function useBotSidebarScope() {
  return useAtomValue(botSidebarScopeAtom);
}

export function useBotProjectKeys(): ReadonlySet<string> {
  return useBotSidebarScope().botProjectKeys;
}

export { botOfThread } from "@t3tools/contracts";
