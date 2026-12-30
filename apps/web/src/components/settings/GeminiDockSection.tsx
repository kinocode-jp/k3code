import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  defaultInstanceIdForDriver,
  isManagedDriverAllowed,
  isManagedSettingPath,
  ProviderDriverKind,
  resolveProviderInstanceEnabled,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import {
  useEnvironmentSettings,
  usePersistEnvironmentProviderInstanceMutation,
} from "../../hooks/useSettings";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { RefreshIcon } from "../ui/refresh-icon";
import { Switch } from "../ui/switch";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const driver = ProviderDriverKind.make("geminiWeb");
const instanceId = defaultInstanceIdForDriver(driver);

export function GeminiDockSection({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const searchable = useSearchableSetting();
  const settings = useEnvironmentSettings(environmentId);
  const policy = useAtomValue(serverEnvironment.configValueAtom(environmentId))?.managedPolicy;
  const provider = useAtomValue(serverEnvironment.providersValueAtom(environmentId))?.find(
    (candidate) => candidate.instanceId === instanceId && candidate.driver === driver,
  );
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const canWrite = useAtomValue(
    serverEnvironment.mutateProviderInstance.permissionAtom(environmentId),
  );
  const canRefresh = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const persist = usePersistEnvironmentProviderInstanceMutation(environmentId);
  const refresh = useAtomCommand(serverEnvironment.refreshProviders);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);

  const section = searchable("gemini-management");
  const instance = settings.providerInstances[instanceId] ?? { driver };
  if (!provider || instance.driver !== driver) {
    return (
      <SettingsSection {...section}>
        <SettingsRow
          title={gt`Gemini Web`}
          description={gt`This environment does not support this setting. Update K3 Code on it.`}
        />
      </SettingsSection>
    );
  }

  const enabled = resolveProviderInstanceEnabled(instance);
  const step = provider.geminiDockSetup;
  const folders = provider.geminiDockFolders;
  const guidance = {
    unsupported: gt`Select an Apple Silicon Mac with macOS 15 or later.`,
    install: gt`Install Gemini in Applications on the Mac, then check again.`,
    locked: gt`Unlock the Mac, then check again.`,
    accessibility: gt`On the Mac, open System Settings → Privacy & Security → Accessibility. Allow K3 Code and gemini-ax-helper if listed.`,
    open: gt`Open Gemini on the Mac and sign in.`,
    folder: gt`In Gemini on the Mac, sign in and add your project under Settings → Tasks → Connected folders.`,
    ready: gt`Folder access detected. Choose Gemini Task and Full access in a connected project.`,
    error: gt`Could not check Gemini Web. Restart K3 Code on the Mac and try again.`,
  };
  async function setEnabled(next: boolean) {
    setSaving(true);
    await persist({
      operation: "upsert",
      instanceId,
      instance: { ...instance, enabled: next },
    }).finally(() => setSaving(false));
  }
  async function checkAgain() {
    setChecking(true);
    await refresh({ environmentId, input: { refreshModels: true } }).finally(() =>
      setChecking(false),
    );
  }

  return (
    <SettingsSection {...section}>
      <SettingsRow
        title={gt`Gemini Web`}
        description={
          step
            ? guidance[step]
            : gt`Run Gemini Task on an Apple Silicon Mac. Requires the Gemini app and Full access.`
        }
        control={
          <Switch
            aria-label={gt`Gemini Web`}
            checked={enabled}
            disabled={
              saving ||
              !canManage ||
              !canWrite ||
              (step === "unsupported" && !enabled) ||
              isManagedSettingPath(policy, `providerInstances.${instanceId}`) ||
              (!enabled && !isManagedDriverAllowed(policy, driver))
            }
            onCheckedChange={(checked) => void setEnabled(Boolean(checked))}
          />
        }
      />
      {provider.enabled && folders && (
        <SettingsRow
          title={gt`Connected folders`}
          description={gt`Gemini can read and edit these folders and everything inside them. Add or remove folders in Gemini on the Mac.`}
        >
          {folders.length > 0 ? (
            <ul className="grid gap-1 py-2">
              {folders.map((folder) => (
                <li key={folder}>
                  <code className="break-all text-xs select-all">{folder}</code>
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-2 text-xs text-muted-foreground">{gt`No connected folders`}</p>
          )}
        </SettingsRow>
      )}
      {step !== "unsupported" && (
        <div className="flex flex-wrap items-center gap-3 px-3 py-3 text-sm sm:px-4">
          <a
            href="https://gemini.google/desktop/"
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary underline underline-offset-4"
          >{gt`Download Gemini for Mac`}</a>
          {provider.enabled && (
            <Button
              size="xs"
              variant="outline"
              disabled={checking || !canRefresh}
              onClick={() => void checkAgain()}
            >
              <RefreshIcon refreshing={checking} />
              {gt`Check again`}
            </Button>
          )}
        </div>
      )}
    </SettingsSection>
  );
}
