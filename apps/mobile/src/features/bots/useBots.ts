import { useAtomValue } from "@effect/atom-react";
import { Atom, AsyncResult } from "effect/reactivity";
import { connectedEnvironmentIdsAtom } from "../../state/presentation";
import {
  type Bot,
  type BotId,
  type EnvironmentId,
  botOfThread,
  uniqueBotProjects,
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
    return new Set(uniqueBotProjects(bots).map((id) => `${environmentId}:${id}`));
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

export { botOfThread };
export function useBot(environmentId: EnvironmentId | null, botId: BotId | null): Bot | null {
  const { bots } = useEnvironmentBots(environmentId);
  return bots.find((bot) => bot.id === botId) ?? null;
}

export function useBotOfThread(
  environmentId: EnvironmentId | null,
  thread: Parameters<typeof botOfThread>[1] | null,
) {
  const { bots } = useEnvironmentBots(environmentId);
  return thread ? botOfThread(bots, thread) : null;
}
