import { resyncK3RelayNotifications } from "@t3tools/client-runtime/k3relay";
import * as Effect from "effect/Effect";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { subscribeAppActive } from "../../lib/appState";
import { supportsAgentAwarenessPush } from "./capabilities";

import { readDeviceToken, watchDeviceToken } from "./relayPushRegistration.logic";

export const devicePushToken = readDeviceToken(Platform.OS, Notifications);

export function installK3RelayNotificationRefresh() {
  if (!supportsAgentAwarenessPush()) return () => {};
  return watchDeviceToken(
    Platform.OS,
    subscribeAppActive,
    Notifications.addPushTokenListener,
    () => {
      void Effect.runPromiseExit(resyncK3RelayNotifications);
    },
  );
}
