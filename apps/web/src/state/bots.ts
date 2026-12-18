import { useAtomValue } from "@effect/atom-react";
import { type Bot, type EnvironmentId, type ProjectId, botIdOfTags } from "@t3tools/contracts";

import { primaryEnvironmentIdAtom } from "./primaryEnvironment";
import { serverEnvironment } from "./server";
import { useEnvironmentQuery } from "./query";

const EMPTY_BOT_PROJECT_KEYS: ReadonlySet<string> = new Set();
const EMPTY_BOT_ENVIRONMENT_IDS: ReadonlySet<string> = new Set();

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

/**
 * Environments and home project keys whose bots are shown in the sidebar's Bots section.
 * Tag-only bot thread filtering is scoped to `botEnvironmentIds` so linked environments whose
 * bots are not listed separately keep their threads visible.
 */
export function useBotSidebarScope(): {
  readonly botProjectKeys: ReadonlySet<string>;
  readonly botEnvironmentIds: ReadonlySet<string>;
} {
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  const { bots } = useEnvironmentBots(environmentId);
  if (environmentId === null) {
    return {
      botProjectKeys: EMPTY_BOT_PROJECT_KEYS,
      botEnvironmentIds: EMPTY_BOT_ENVIRONMENT_IDS,
    };
  }
  return {
    botProjectKeys:
      bots.length === 0
        ? EMPTY_BOT_PROJECT_KEYS
        : new Set(bots.map((bot) => `${environmentId}:${bot.projectId}`)),
    botEnvironmentIds: new Set([environmentId]),
  };
}

/** Scoped keys (`${environmentId}:${projectId}`) for every bot's home project on the primary host. */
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
