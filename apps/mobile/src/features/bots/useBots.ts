import { useAtomValue } from "@effect/atom-react";
import { Atom, AsyncResult } from "effect/reactivity";
import { connectedEnvironmentIdsAtom } from "../../state/presentation";
import {
  type Bot,
  type BotId,
  type EnvironmentId,
  type ProjectId,
  botIdOfTags,
} from "@t3tools/contracts";
import { useMemo } from "react";

import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";

const connectedBotsAtom = Atom.make((get) => {
  const hosts = new Map<EnvironmentId, readonly Bot[]>();
  for (const environmentId of get(connectedEnvironmentIdsAtom)) {
    const result = get(serverEnvironment.botsLive({ environmentId, input: {} }));
    const bots = AsyncResult.getOrElse(result, () => null)?.bots;
    if (bots) hosts.set(environmentId, bots);
  }
  return hosts;
});
export function useConnectedBots() {
  return useAtomValue(connectedBotsAtom);
}

const NO_BOTS: ReadonlyArray<Bot> = [];
const EMPTY_BOT_PROJECT_KEYS: ReadonlySet<string> = new Set();
const EMPTY_BOT_ENVIRONMENT_IDS: ReadonlySet<string> = new Set();

/** The bots of one environment, live: a change made on another device reaches this list. */
export function useEnvironmentBots(environmentId: EnvironmentId | null) {
  const query = useEnvironmentQuery(
    environmentId === null ? null : serverEnvironment.botsLive({ environmentId, input: {} }),
  );
  return {
    bots: query.data?.bots ?? NO_BOTS,
    loaded: query.data !== null && query.data !== undefined,
    error: query.error,
  };
}

/** Bots, home project keys, and environment scope for the environment shown in the Bots section. */
export function useBotSidebarScope(environmentId: EnvironmentId | null): {
  readonly bots: ReadonlyArray<Bot>;
  readonly botProjectKeys: ReadonlySet<string>;
  readonly botEnvironmentIds: ReadonlySet<string>;
} {
  const { bots } = useEnvironmentBots(environmentId);
  const botProjectKeys = useMemo(() => {
    if (environmentId === null || bots.length === 0) return EMPTY_BOT_PROJECT_KEYS;
    return new Set(bots.map((bot) => `${environmentId}:${bot.projectId}`));
  }, [environmentId, bots]);
  const botEnvironmentIds = useMemo(
    () => (environmentId === null ? EMPTY_BOT_ENVIRONMENT_IDS : new Set([environmentId])),
    [environmentId],
  );
  return { bots, botProjectKeys, botEnvironmentIds };
}

/** Scoped keys (`${environmentId}:${projectId}`) for every bot's home project in one environment. */
export function useBotProjectKeys(environmentId: EnvironmentId | null): ReadonlySet<string> {
  return useBotSidebarScope(environmentId).botProjectKeys;
}

/** The bot a thread is a conversation with, by home project or `bot:<id>` tag. */
export function botOfThread(
  bots: ReadonlyArray<Bot>,
  thread: {
    readonly projectId: ProjectId;
    readonly source?: { readonly tags?: ReadonlyArray<string> | undefined } | undefined;
  },
): Bot | null {
  const byProject = bots.find((bot) => bot.projectId === thread.projectId);
  if (byProject !== undefined) return byProject;
  const taggedId = botIdOfTags(thread.source?.tags);
  return taggedId === null ? null : (bots.find((bot) => bot.id === taggedId) ?? null);
}

export function useBot(environmentId: EnvironmentId | null, botId: BotId | null): Bot | null {
  const { bots } = useEnvironmentBots(environmentId);
  return bots.find((bot) => bot.id === botId) ?? null;
}

/** The bot whose home project a thread is in, or null for an ordinary thread. */
export function useBotOfProject(
  environmentId: EnvironmentId | null,
  projectId: ProjectId | null,
): Bot | null {
  const { bots } = useEnvironmentBots(environmentId);
  return bots.find((bot) => bot.projectId === projectId) ?? null;
}
