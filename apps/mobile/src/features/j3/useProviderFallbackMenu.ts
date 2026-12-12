import { AuthSettingsWriteScope, isManagedSettingPath } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useRef } from "react";
import type { AppBarMenu } from "../../components/ui/AppBar.types";
import { useEnvironments } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useHomeListOptions } from "../home/home-list-options";

export function useProviderFallbackMenu(): AppBarMenu | undefined {
  const gt = useGT();
  const { environments } = useEnvironments();
  const { options } = useHomeListOptions(new Set(environments.map((env) => env.environmentId)));
  const writable = useEnvironmentsWithScope(environments, AuthSettingsWriteScope);
  const pending = useRef(new Set<string>());
  const update = useAtomCommand(serverEnvironment.updateSettings, {
    label: "provider fallback",
    reportFailure: true,
  });
  const items = environments.flatMap(({ environmentId, label, serverConfig, connection }) => {
    if (
      !serverConfig ||
      connection.phase !== "connected" ||
      (options.selectedEnvironmentId !== null && options.selectedEnvironmentId !== environmentId)
    )
      return [];
    const enabled = serverConfig.settings.providerFallbackOnError;
    const disabled =
      !writable.has(environmentId) ||
      isManagedSettingPath(serverConfig.managedPolicy, "providerFallbackOnError");
    return [
      {
        id: environmentId,
        title: label,
        subtitle: enabled ? gt`Fallback ON` : gt`Fallback OFF`,
        selected: enabled,
        disabled,
        onPress: () => {
          if (disabled || pending.current.has(environmentId)) return;
          pending.current.add(environmentId);
          void update({
            environmentId,
            input: { patch: { providerFallbackOnError: !enabled } },
          }).finally(() => pending.current.delete(environmentId));
        },
      },
    ];
  });
  return items.length
    ? { title: gt`Provider fallback`, icon: "arrow.triangle.branch", items }
    : undefined;
}
