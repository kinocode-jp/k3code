import { type Bot, type EnvironmentId, type ProjectId, botIdOfTags } from "@t3tools/contracts";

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
