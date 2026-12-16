import { useAtomValue } from "@effect/atom-react";
import { checkK3RelayNotificationSync } from "@t3tools/client-runtime/k3relay";
import * as Effect from "effect/Effect";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Platform } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { runtime } from "../../lib/runtime";
import type { K3RelayNotificationPreferences } from "../../persistence/mobile-preferences";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { supportsAgentAwarenessPush } from "../agent-awareness/capabilities";
import {
  applyK3RelayActivityPreference,
  DEFAULT_K3_RELAY_NOTIFICATIONS,
  supportsK3RelayActivity,
} from "../agent-awareness/k3relayNotifications";
import { devicePushToken } from "../agent-awareness/relayPushRegistration";
import { requestAgentNotificationPermission } from "../agent-awareness/notificationPermissions";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

/**
 * This device's notifications through the K3 relay (spec §13). They reach the hosts it is paired
 * with on its next relay connection; the contents are end-to-end encrypted to this device.
 */
export function SettingsK3RelayNotificationsSection() {
  const gt = useGT();
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const stored = AsyncResult.isSuccess(preferencesResult)
    ? preferencesResult.value.k3relayNotifications
    : undefined;
  const current = stored ?? DEFAULT_K3_RELAY_NOTIFICATIONS;
  const supported = supportsAgentAwarenessPush();
  const [checking, setChecking] = useState(false);
  const loading = checking || !AsyncResult.isSuccess(preferencesResult);

  const activitySupported = supportsK3RelayActivity();

  const save = async (next: K3RelayNotificationPreferences) => {
    applyK3RelayActivityPreference(next);
    const saved = await Effect.runPromiseExit(
      saveMobilePreferences.run(appAtomRegistry, { k3relayNotifications: next }),
    );
    // 次の接続を待たずに、つながっているホストへ今の設定を伝える。
    if (saved._tag === "Success") {
      const status = await Effect.runPromise(checkK3RelayNotificationSync);
      if (status === "failed" || (next.enabled && status === "offline")) {
        Dialog.alert(
          gt`Notifications unavailable`,
          gt`Settings saved. Hosts that did not sync will retry on reconnect.`,
        );
      }
    }
    return saved;
  };

  const handleEnabledChange = async (enabled: boolean) => {
    if (checking) return;
    setChecking(true);
    const apply = async () => {
      if (enabled) {
        const permission = await runtime.runPromiseExit(requestAgentNotificationPermission);
        if (permission._tag === "Failure" || permission.value.type !== "granted") {
          Dialog.alert(
            gt`Notifications are off`,
            gt`Allow notifications for ${{ product: "K3 Code" }} in Settings to get relay notifications.`,
          );
          return;
        }
        if ((await Effect.runPromise(devicePushToken)) === null) {
          Dialog.alert(gt`Notifications unavailable`, gt`Could not enable agent notifications.`);
          return;
        }
      }
      const saved = await save({ ...current, enabled });
      if (saved._tag === "Failure")
        Dialog.alert(gt`Notifications unavailable`, gt`The request failed. Try again.`);
    };
    await apply().catch(() => {
      Dialog.alert(gt`Notifications unavailable`, gt`The request failed. Try again.`);
    });
    setChecking(false);
  };

  const kindRow = (
    kind: "approval" | "input" | "completed" | "failed" | "activity",
    label: string,
    icon:
      | "person.fill.checkmark"
      | "text.bubble"
      | "checkmark.circle"
      | "exclamationmark.triangle"
      | "bolt.circle",
    subtitle?: string,
  ) => (
    <SettingsSwitchRow
      key={kind}
      icon={icon}
      label={label}
      subtitle={subtitle}
      disabled={
        !supported || loading || !current.enabled || (kind === "activity" && !activitySupported)
      }
      // 作業状況は前の版の設定に無いので、無ければオン。
      value={
        current.enabled && current[kind] !== false && (kind !== "activity" || activitySupported)
      }
      onValueChange={(value) => void save({ ...current, [kind]: value })}
    />
  );

  return (
    <SettingsSection
      // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
      title="K3 Connect"
      footer={gt`Notifications from hosts you reach through K3 Connect are end-to-end encrypted to this device. The relay server, Apple and Google cannot read them; they only carry what happened, never thread titles or file contents. Changes reach each host the next time this device connects to it.`}
    >
      <SettingsSwitchRow
        icon="bell.badge"
        label={gt`K3 Connect notifications`}
        subtitle={supported ? undefined : gt`This app build cannot receive notifications.`}
        disabled={!supported || loading}
        value={supported && current.enabled}
        onValueChange={(enabled) => void handleEnabledChange(enabled)}
      />
      {kindRow("approval", gt`Approval needed`, "person.fill.checkmark")}
      {kindRow("input", gt`Input needed`, "text.bubble")}
      {kindRow("completed", gt`Task completed`, "checkmark.circle")}
      {kindRow("failed", gt`Agent run failed`, "exclamationmark.triangle")}
      {kindRow(
        "activity",
        gt({ context: "notification kind: agent work status for widgets" })`Agent activity`,
        "bolt.circle",
        !activitySupported
          ? gt`Requires Android 13 or later.`
          : Platform.OS === "android"
            ? gt`Keeps an ongoing notification for each host while agents work.`
            : gt`Updates the Agent Activity widget while agents work.`,
      )}
    </SettingsSection>
  );
}
