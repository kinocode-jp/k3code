import type * as MobilePreferences from "../../persistence/mobile-preferences";
export const DEFAULT_K3_RELAY_NOTIFICATIONS: MobilePreferences.K3RelayNotificationPreferences = {
  enabled: false,
  approval: true,
  input: true,
  completed: true,
  failed: true,
  activity: true,
};
