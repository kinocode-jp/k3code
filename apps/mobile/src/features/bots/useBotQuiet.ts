import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { AsyncResult } from "effect/reactivity";

import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";

/**
 * Whether this phone is told when a bot's run finishes. The choice is kept on the phone and
 * reaches each host the next time the phone connects to it through the relay: the host decides
 * what to send, so it needs the list.
 */
/** Takes a deleted bot's project off the quiet list, so the project is not silent for good. */
export function forgetQuietBot(environmentId: EnvironmentId, projectId: ProjectId) {
  const preferences = appAtomRegistry.get(mobilePreferencesAtom);
  const stored = AsyncResult.isSuccess(preferences)
    ? preferences.value.quietBotProjects
    : undefined;
  if (stored === undefined) return Promise.resolve();
  const remaining = stored.filter(
    (entry) => !(entry.environmentId === environmentId && entry.projectId === projectId),
  );
  if (remaining.length === stored.length) return Promise.resolve();
  return Effect.runPromiseExit(
    saveMobilePreferences.run(appAtomRegistry, { quietBotProjects: remaining }),
  ).then(() => undefined);
}

export function useBotQuiet(environmentId: EnvironmentId, projectId: ProjectId) {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const stored = AsyncResult.isSuccess(preferences)
    ? preferences.value.quietBotProjects
    : undefined;
  const quiet =
    stored?.some(
      (entry) => entry.environmentId === environmentId && entry.projectId === projectId,
    ) ?? false;
  const setQuiet = (next: boolean) => {
    const others = (stored ?? []).filter(
      (entry) => !(entry.environmentId === environmentId && entry.projectId === projectId),
    );
    return Effect.runPromiseExit(
      saveMobilePreferences.run(appAtomRegistry, {
        quietBotProjects: next ? [...others, { environmentId, projectId }] : others,
      }),
    );
  };
  return { loaded: AsyncResult.isSuccess(preferences), quiet, setQuiet };
}
