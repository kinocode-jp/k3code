import { useSeenHighlight } from "./useSeenHighlight";
import { StackActions, useNavigation } from "@react-navigation/native";
import { cloudFolderOptions } from "@t3tools/client-runtime/state/filesystem";
import { AuthFilesystemReadScope, AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Linking } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { ListChoiceRow as Choice } from "../../components/ui/ListChoiceRow";
import { filesystemEnvironment } from "../../state/filesystem";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsSection } from "./components/SettingsSection";
import type { SettingsTarget } from "./settings-environment-filter";

export function CloudStorageSettings({ targets }: { readonly targets: readonly SettingsTarget[] }) {
  useSeenHighlight("cloudStorage");
  const gt = useGT();
  const navigation = useNavigation();
  const [selected, select] = useState(targets[0]?.environmentId);
  const active = targets.find((t) => t.environmentId === selected) ?? targets[0];
  const environmentId = active?.environmentId ?? null;
  const read = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const add = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const query = useEnvironmentQuery(
    read && environmentId
      ? filesystemEnvironment.browse({
          environmentId,
          input: { partialPath: "~/", cloudFoldersOnly: true },
        })
      : null,
  );
  return (
    <>
      <SettingsSection title={gt`Host`}>
        {targets.map((target, index) => (
          <Choice
            key={target.environmentId}
            label={target.label}
            description={target.displayUrl ?? target.environmentId}
            separated={index > 0}
            selected={active === target}
            onPress={() => select(target.environmentId)}
          />
        ))}
      </SettingsSection>
      <SettingsSection title={gt`Cloud storage`} footer={gt`Choose a synced folder on the host`}>
        {!read || query.error || query.isPending ? (
          <Text className="p-4 text-foreground-muted">
            {!read
              ? gt`This connection cannot browse host folders.`
              : (query.error ?? gt`Loading folders...`)}
          </Text>
        ) : (
          cloudFolderOptions(query.data?.cloudFolders ?? []).map(({ provider, path, url }) => (
            <SettingsRow
              key={path || provider}
              icon={path ? "folder" : "gearshape"}
              label={provider}
              valuePosition="below"
              value={
                path ||
                (query.data?.installedCloudApps?.includes(provider) ? gt`Installed` + " · " : "") +
                  gt`Set up on host`
              }
              disabled={Boolean(path) && !add}
              onPress={() => {
                if (path)
                  navigation.dispatch(
                    StackActions.push("AddProjectLocal", { environmentId, initialFolder: path }),
                  );
                else void Linking.openURL(url);
              }}
            />
          ))
        )}
        {read ? (
          <SettingsRow
            icon="arrow.clockwise"
            label={gt`Refresh`}
            disabled={query.isPending}
            onPress={query.refresh}
          />
        ) : null}
      </SettingsSection>
    </>
  );
}
