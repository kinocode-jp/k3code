import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

/**
 * Bots whose finished turns stay quiet on this device, keyed by the bot's project so the
 * notification path decides from the thread alone. A request for approval or an answer still
 * notifies: the bot cannot go on without it.
 */
interface BotNotificationState {
  readonly quiet: Readonly<Record<string, true>>;
  readonly setQuiet: (environmentId: EnvironmentId, projectId: ProjectId, quiet: boolean) => void;
}

const key = (environmentId: EnvironmentId, projectId: ProjectId) => `${environmentId}:${projectId}`;

export const useBotNotificationStore = create<BotNotificationState>()(
  persist(
    (set) => ({
      quiet: {},
      setQuiet: (environmentId, projectId, quiet) =>
        set((state) => {
          const next = { ...state.quiet };
          if (quiet) next[key(environmentId, projectId)] = true;
          else delete next[key(environmentId, projectId)];
          return { quiet: next };
        }),
    }),
    {
      name: "k3-bot-notifications",
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ quiet: state.quiet }),
    },
  ),
);

export function botCompletionsAreQuiet(
  environmentId: EnvironmentId,
  projectId: ProjectId,
): boolean {
  return useBotNotificationStore.getState().quiet[key(environmentId, projectId)] === true;
}

export function useBotCompletionsQuiet(
  environmentId: EnvironmentId,
  projectId: ProjectId,
): boolean {
  return useBotNotificationStore((state) => state.quiet[key(environmentId, projectId)] === true);
}
