import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useEffect } from "react";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";

export function useSeenHighlight(id: "SettingsBots" | "cloudStorage" | "google") {
  const prefs = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  const seen = AsyncResult.isSuccess(prefs) ? (prefs.value.seenHighlights ?? []) : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Persist a visit when the feature page opens, including direct navigation.
  useEffect(() => {
    if (seen && !seen.includes(id)) void save({ seenHighlights: [...seen, id] });
  }, [id, seen, save]);
}
