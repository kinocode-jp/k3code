import { useAtomValue } from "@effect/atom-react";
import { resyncK3RelayNotifications } from "@t3tools/client-runtime/k3relay";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { AsyncResult } from "effect/reactivity";

import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";

/**
 * Whether this phone is told when a bot's run finishes. The choice is kept on the phone and sent
 * to the hosts it is connected to through the relay, which decide what to send, so they need the
 * list: at once for the hosts connected now, and at the next connection for the others.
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
  ).then(() => Effect.runPromise(resyncK3RelayNotifications));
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
    ).then(async (saved) => {
      // The hosts connected now learn it at once; the choice is already kept for the others.
      await Effect.runPromise(resyncK3RelayNotifications);
      return saved;
    });
  };
  return { loaded: AsyncResult.isSuccess(preferences), quiet, setQuiet };
}
