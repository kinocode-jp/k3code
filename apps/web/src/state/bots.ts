import { useAtomValue } from "@effect/atom-react";
import { type Bot, type EnvironmentId, type ProjectId, botIdOfTags } from "@t3tools/contracts";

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
    for (const bot of bots) botProjectKeys.add(environmentId + ":" + bot.projectId);
  }
  return { botsByEnvironment, botProjectKeys, botEnvironmentIds };
});

export function useBotSidebarScope() {
  return useAtomValue(botSidebarScopeAtom);
}

export function useBotProjectKeys(): ReadonlySet<string> {
  return useBotSidebarScope().botProjectKeys;
}

/**
 * The bot a thread is a conversation with. A bot is a project of its own, so every thread in that
 * project is the bot's, including one started the ordinary way; the tag still names it for a
 * thread the server has marked but the project list has not caught up with.
 */
export function botOfThread(
  bots: ReadonlyArray<Bot>,
  thread: {
    readonly projectId: ProjectId;
    /** Absent on a shell built before its server record arrives. */
    readonly source?: { readonly tags?: ReadonlyArray<string> | undefined } | undefined;
  },
): Bot | null {
  const byProject = bots.find((bot) => bot.projectId === thread.projectId);
  if (byProject !== undefined) return byProject;
  const taggedId = botIdOfTags(thread.source?.tags);
  return taggedId === null ? null : (bots.find((bot) => bot.id === taggedId) ?? null);
}
