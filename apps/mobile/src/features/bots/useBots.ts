import type { Bot, BotId, EnvironmentId, ProjectId } from "@t3tools/contracts";

import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";

const NO_BOTS: ReadonlyArray<Bot> = [];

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
