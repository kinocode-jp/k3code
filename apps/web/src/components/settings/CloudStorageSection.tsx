import { cloudFolderOptions } from "@t3tools/client-runtime/state/filesystem";
import { AuthOrchestrationOperateScope, type EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { CloudIcon, RefreshCwIcon, ExternalLinkIcon, FolderOpenIcon } from "lucide-react";
import { dispatchCommandPalette } from "../../commandPaletteStore";
import { filesystemEnvironment, useFilesystemReadAccess } from "../../state/filesystem";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { Button } from "../ui/button";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

export function CloudStorageSection({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const searchable = useSearchableSetting();
  const access = useFilesystemReadAccess(environmentId, useMessages());
  const canAdd = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const folders = useEnvironmentQuery(
    access.canReadFiles
      ? filesystemEnvironment.browse({
          environmentId,
          input: { partialPath: "~/", cloudFoldersOnly: true },
        })
      : null,
  );
  const busy = access.isPending || (access.canReadFiles && folders.isPending);
  const error =
    access.error ??
    (!access.canReadFiles ? gt`This connection cannot browse host folders.` : folders.error);
  return (
    <SettingsSection
      {...searchable("cloud-storage")}
      icon={<CloudIcon aria-hidden className="size-4" />}
      description={gt`Choose a synced folder on the host`}
      headerAction={
        <Button
          variant="outline"
          size="sm"
          disabled={busy || !access.canReadFiles}
          onClick={folders.refresh}
        >
          <RefreshCwIcon aria-hidden />
          {gt`Refresh`}
        </Button>
      }
    >
      {busy ? (
        <p className="p-4 text-sm text-muted-foreground" role="status">{gt`Loading folders...`}</p>
      ) : error ? (
        <p className="p-4 text-sm text-muted-foreground" role="alert">
          {error}
        </p>
      ) : (
        cloudFolderOptions(folders.data?.cloudFolders ?? []).map(({ provider, path, url }) => (
          <SettingsRow
            key={path || provider}
            title={provider}
            description={
              path ? (
                <span className="break-all">{path}</span>
              ) : folders.data?.installedCloudApps?.includes(provider) ? (
                gt`Installed`
              ) : undefined
            }
            control={
              path ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!canAdd}
                  onClick={() =>
                    dispatchCommandPalette({
                      _tag: "OpenAddProject",
                      folder: { environmentId, path },
                    })
                  }
                >
                  <FolderOpenIcon aria-hidden />
                  {gt`Browse folders`}
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  render={<a href={url} target="_blank" rel="noopener noreferrer" />}
                >
                  {gt`Set up on host`}
                  <ExternalLinkIcon aria-hidden />
                </Button>
              )
            }
          />
        ))
      )}
    </SettingsSection>
  );
}
