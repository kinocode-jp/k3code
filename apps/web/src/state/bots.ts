import {
  type Bot,
  type BotId,
  type EnvironmentId,
  type OrchestrationV2ThreadShell,
  botIdOfTags,
} from "@t3tools/contracts";

import { serverEnvironment } from "./server";
import { useEnvironmentQuery } from "./query";

/** Bots this environment knows. A bot with no home thread is skipped by the list itself. */
export function useEnvironmentBots(environmentId: EnvironmentId | null): {
  readonly bots: ReadonlyArray<Bot>;
  readonly error: string | null;
} {
  // The hook must run even with no environment; a null atom reads as no data below.
  const query = useEnvironmentQuery(
    environmentId === null ? null : serverEnvironment.botsLive({ environmentId, input: {} }),
  );
  return {
    bots: query.data?.bots ?? [],
    error: query.error,
  };
}

/** The bot a thread belongs to, from the tag the server keeps on it. */
export function botIdOfThread(
  thread: Pick<OrchestrationV2ThreadShell, "tags"> | null,
): BotId | null {
  return thread === null ? null : botIdOfTags(thread.tags);
}

/** A bot tag as its id, for a row that shows the bot rather than the thread. */
export function botIdFromTag(tag: string): BotId | null {
  return botIdOfTags([tag]);
}
