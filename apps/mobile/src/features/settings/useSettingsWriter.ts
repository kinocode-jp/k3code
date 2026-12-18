import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useEnvironments } from "../../state/environments";
import { queueSettings } from "./mobile-shared-settings";
import { useGT } from "gt-react-native";
import type { EnvironmentId, ServerSettingsPatch } from "@t3tools/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";

import * as Dialog from "../../components/ui/Dialog";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import type { ScopedMobileSettingsTarget } from "./settings-scoped-server";

export function useSettingsWriter() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "environment settings update",
    reportFailure: true,
  });

  return async (
    targets: readonly ScopedMobileSettingsTarget[],
    writes: readonly {
      readonly environmentId: EnvironmentId;
      readonly patch: ServerSettingsPatch;
    }[],
    sharedPatch?: ServerSettingsPatch,
  ) => {
    const pending = AsyncResult.isSuccess(preferences)
      ? preferences.value.pendingHostSettings
      : undefined;
    const deferred = sharedPatch
      ? environments
          .filter(
            (env) =>
              env.connection.phase !== "connected" ||
              !env.serverConfig ||
              (pending?.[env.environmentId] &&
                writes.some((entry) => entry.environmentId === env.environmentId)),
          )
          .map((env) => env.environmentId)
      : [];
    if (sharedPatch && deferred.length) {
      const result = await save({
        transform: (current) => ({
          pendingHostSettings: queueSettings(current.pendingHostSettings, deferred, sharedPatch),
        }),
      });
      if (result._tag === "Failure") Dialog.alert(gt`Could not save settings`);
    }
    const outcomes = await Promise.all(
      writes
        .filter((entry) => !deferred.includes(entry.environmentId))
        .map(async (entry) => {
          const result = await updateSettings({
            environmentId: entry.environmentId,
            input: { patch: entry.patch, ...(sharedPatch ? { mobileShared: true } : {}) },
          });
          if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return null;
          const label =
            targets.find((target) => target.environment.environmentId === entry.environmentId)
              ?.environment.label ?? entry.environmentId;
          const error = squashAtomCommandFailure(result);
          return gt`${{ environment: label }}: ${{ error: error instanceof Error ? error.message : String(error) }}`;
        }),
    );
    const failures = outcomes.filter((outcome) => outcome !== null);
    if (failures.length > 0) {
      Dialog.alert(gt`Could not save settings`, failures.join("\n\n"));
    }
  };
}
