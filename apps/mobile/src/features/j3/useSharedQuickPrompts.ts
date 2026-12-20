import { useAtomValue } from "@effect/atom-react";
import {
  confirmQuickPrompt,
  pendingQuickPrompt,
  queueQuickPrompt,
  quickPromptHost,
  quickPromptView,
} from "@t3tools/shared/serverSettings";
import type { ServerSettings } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useEffect, useEffectEvent } from "react";
import { useEnvironments } from "../../state/environments";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

function usePromptStorage() {
  const { environments } = useEnvironments();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const prefs = AsyncResult.isSuccess(preferences) ? preferences.value : undefined;
  const saveLocal = useAtomCommand(saveMobilePreferences);
  return {
    environments,
    local: prefs?.quickPrompts ?? null,
    sync: prefs?.quickPromptSync ?? {},
    saveLocal,
  };
}

export function useSharedQuickPrompts() {
  const { environments, local, sync, saveLocal } = usePromptStorage();
  const host = quickPromptHost(environments, sync.host);
  const environmentId = host?.environmentId ?? sync.host;
  const remote = host?.serverConfig?.settings.quickPrompts ?? null;
  const entries = quickPromptView(sync, environmentId, remote, local);
  const selectHost = (id: string) =>
    saveLocal({
      transform: (current) => ({ quickPromptSync: { ...current.quickPromptSync, host: id } }),
    });
  const savePrompts = (next: ServerSettings["quickPrompts"], base = local ? remote : entries) => {
    if (!environmentId) return saveLocal({ quickPrompts: next ?? undefined });
    return saveLocal({
      transform: (current) => ({
        quickPrompts: undefined,
        quickPromptSync: queueQuickPrompt(current.quickPromptSync ?? {}, environmentId, {
          base,
          next,
        }),
      }),
    });
  };
  return { entries: entries ?? undefined, savePrompts, selectHost, environments, environmentId };
}

export function PendingQuickPrompts() {
  const { environments, local, sync, saveLocal } = usePromptStorage();
  const work = pendingQuickPrompt(environments, sync, local);
  const persist = useAtomCommand(serverEnvironment.updateSettings, {
    label: "quick prompts update",
    reportFailure: true,
  });
  const flush = useEffectEvent(async () => {
    if (!work) return;
    const {
      host: { environmentId },
      edit,
      legacy,
    } = work;
    const result = await persist({ environmentId, input: { patch: { editQuickPrompts: edit } } });
    if (result._tag !== "Success" || (edit.next !== null && result.value.quickPrompts == null))
      return;
    await saveLocal({
      transform: (current) =>
        legacy
          ? {
              quickPrompts: undefined,
              quickPromptSync: { host: environmentId, ...current.quickPromptSync },
            }
          : {
              quickPromptSync: confirmQuickPrompt(
                current.quickPromptSync ?? {},
                environmentId,
                edit,
              ),
            },
    });
  });
  const key = work?.key;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 接続が戻ったホストに端末の未送信分を順に反映する。
  useEffect(() => {
    if (key) void flush();
  }, [key]);
  return null;
}
