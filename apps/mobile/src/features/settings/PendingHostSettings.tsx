import { useAtomValue } from "@effect/atom-react";
import {
  AuthSettingsWriteScope,
  isManagedSettingPath,
  requiredScopesForServerSettingsPatch,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useEffect, useRef } from "react";
import { useEnvironments } from "../../state/environments";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { connectedSettingsTargets, type SettingsTarget } from "./settings-environment-filter";
import { acknowledgeSettings, decodePending } from "./mobile-shared-settings";

export function PendingHostSettings() {
  const prefs = useAtomValue(mobilePreferencesAtom);
  const { environments } = useEnvironments();
  if (!AsyncResult.isSuccess(prefs) || !prefs.value.pendingHostSettings) return null;
  const pending = prefs.value.pendingHostSettings;
  return (
    <>
      {connectedSettingsTargets(environments).map((target) => {
        const value = pending[target.environmentId];
        return value ? (
          <ApplyPending key={target.environmentId} target={target} value={value} />
        ) : null;
      })}
    </>
  );
}

function ApplyPending({
  target,
  value,
}: {
  readonly target: SettingsTarget;
  readonly value: string;
}) {
  const { environmentId, serverConfig } = target;
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const update = useAtomCommand(serverEnvironment.updateSettings, {
    label: "shared mobile settings",
    reportFailure: true,
  });
  const save = useAtomCommand(saveMobilePreferences);
  const last = useRef<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Flush a saved change once per connection after permissions arrive.
  useEffect(() => {
    if (!canWrite || last.current === value) return;
    last.current = value;
    const patch = decodePending(value);
    const clear = () =>
      save({
        transform: (current) => ({
          pendingHostSettings: acknowledgeSettings(
            current.pendingHostSettings,
            environmentId,
            value,
          ),
        }),
      });
    if (!patch || serverConfig.settings.mobileSettingsOverride) {
      void clear();
      return;
    }
    const allowed = Object.fromEntries(
      Object.entries(patch).filter(
        ([key]) => !isManagedSettingPath(serverConfig.managedPolicy, key),
      ),
    );
    if (!Object.keys(allowed).length) {
      void clear();
      return;
    }
    if (
      !requiredScopesForServerSettingsPatch(allowed).every((scope) =>
        readEnvironmentScope(environmentId, scope),
      )
    )
      return;
    void update({ environmentId, input: { patch: allowed, mobileShared: true } }).then((result) => {
      if (result._tag === "Success") void clear();
    });
  }, [canWrite, environmentId, serverConfig, value, update, save]);
  return null;
}
