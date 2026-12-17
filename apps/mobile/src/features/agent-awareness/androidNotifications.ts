import Constants from "expo-constants";
import { requireOptionalNativeModule } from "expo";
import { AppState, Linking, Platform } from "react-native";

export interface AndroidInlineNotificationReply {
  readonly environmentId: string;
  readonly threadId: string;
  readonly text: string;
  readonly requestId?: string;
  readonly questionId?: string;
}

interface AndroidAgentNotifications {
  configure(deviceId: string, userId: string, scheme: string, ongoingEnabled: boolean): void;
  clear(): void;
  setThreadOnScreen?(path: string | null): void;
  clearThreadNotifications?(path: string): void;
  openLiveUpdateSettings?(): boolean;
  showShowcaseActivity?(scheme: string, data: Record<string, string>): void;
  consumePendingNotificationReplies?(): ReadonlyArray<AndroidInlineNotificationReply>;
  addListener?(
    eventName: "onNotificationReply",
    listener: (payload: AndroidInlineNotificationReply) => void,
  ): { remove(): void };
}

const native =
  Platform.OS === "android"
    ? requireOptionalNativeModule<AndroidAgentNotifications>("T3AgentNotifications")
    : null;

export function supportsAndroidAgentNotifications(): boolean {
  return typeof native?.configure === "function" && typeof native?.clear === "function";
}

function appScheme(): string {
  const scheme = Constants.expoConfig?.scheme;
  return (Array.isArray(scheme) ? scheme[0] : scheme) ?? "k3code";
}

export function configureAndroidAgentNotifications(
  deviceId: string,
  userId: string,
  ongoingEnabled: boolean,
): void {
  native?.configure?.(deviceId, userId, appScheme(), ongoingEnabled);
}

export function showAndroidShowcaseAgentActivity(data: Record<string, string>): boolean {
  if (!native?.showShowcaseActivity) return false;
  native.showShowcaseActivity(appScheme(), data);
  return true;
}

export function clearAndroidAgentNotifications(): void {
  native?.clear?.();
}

export function setAndroidThreadOnScreen(path: string | null): void {
  native?.setThreadOnScreen?.(path);
}

export function clearAndroidThreadNotifications(path: string): void {
  native?.clearThreadNotifications?.(path);
}

export function consumePendingAndroidNotificationReplies(): ReadonlyArray<AndroidInlineNotificationReply> {
  if (
    Platform.OS !== "android" ||
    typeof native?.consumePendingNotificationReplies !== "function"
  ) {
    return [];
  }
  try {
    return native.consumePendingNotificationReplies();
  } catch {
    return [];
  }
}

export function subscribeAndroidNotificationReplies(
  listener: (reply: AndroidInlineNotificationReply) => void,
): () => void {
  if (Platform.OS !== "android" || typeof native?.addListener !== "function") {
    return () => {};
  }
  const sub = native.addListener("onNotificationReply", listener);
  const appStateSub = AppState.addEventListener("change", (state) => {
    if (state !== "active") return;
    for (const pending of consumePendingAndroidNotificationReplies()) {
      listener(pending);
    }
  });
  return () => {
    sub.remove();
    appStateSub.remove();
  };
}

export function supportsAndroidLiveUpdateSettings(): boolean {
  return Platform.OS === "android" && Number(Platform.Version) >= 36;
}

export async function openAndroidLiveUpdateSettings(): Promise<void> {
  if (!native?.openLiveUpdateSettings?.()) {
    await Linking.openSettings();
  }
}
