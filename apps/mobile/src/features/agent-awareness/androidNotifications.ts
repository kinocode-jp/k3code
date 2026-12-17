import Constants from "expo-constants";
import { requireOptionalNativeModule } from "expo";
import { AppState, Linking, Platform } from "react-native";

export interface InlineNotificationReply {
  readonly replyId?: string;
  readonly kind?: string;
  readonly environmentId: string;
  readonly threadId: string;
  readonly text: string;
  readonly requestId?: string;
  readonly requestKey?: string;
  readonly questionId?: string;
}

export type StoredNotificationReply =
  | InlineNotificationReply
  | {
      readonly replyId: string;
      readonly k3?: string;
      readonly receivedAt?: string;
      readonly text: string;
    };

interface AndroidAgentNotifications {
  configure(deviceId: string, userId: string, scheme: string, ongoingEnabled: boolean): void;
  clear(): void;
  setThreadOnScreen?(path: string | null): void;
  clearThreadNotifications?(path: string): void;
  openLiveUpdateSettings?(): boolean;
  showShowcaseActivity?(scheme: string, data: Record<string, string>): void;
  getPendingNotificationReplies?(): ReadonlyArray<StoredNotificationReply>;
  resolveNotificationReply?(id: string, route: Record<string, string>): Promise<void>;
  acknowledgeNotificationReply?(replyId: string): void;
  consumePendingNotificationReplies?(): ReadonlyArray<InlineNotificationReply>;
  addListener?(
    eventName: "onNotificationReply",
    listener: (payload: InlineNotificationReply) => void,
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

const iosReplyStore =
  Platform.OS === "ios"
    ? requireOptionalNativeModule<
        {
          addListener?: (name: "notificationReplyRetry", retry: () => void) => { remove(): void };
        } & Pick<
          AndroidAgentNotifications,
          | "getPendingNotificationReplies"
          | "acknowledgeNotificationReply"
          | "resolveNotificationReply"
        >
      >("T3NativeControls")
    : null;
const replyStore = iosReplyStore ?? native;
export const usesIosReplyInbox = typeof iosReplyStore?.getPendingNotificationReplies === "function";

export async function saveNotificationReplyRoute(id: string, route: Record<string, string>) {
  await replyStore?.resolveNotificationReply?.(id, route);
}

export function pendingNotificationReplies(): ReadonlyArray<StoredNotificationReply> {
  return (
    replyStore?.getPendingNotificationReplies?.() ??
    native?.consumePendingNotificationReplies?.() ??
    []
  );
}

export function acknowledgeNotificationReply(replyId: string): void {
  replyStore?.acknowledgeNotificationReply?.(replyId);
}

export function subscribeNotificationReplies(
  listener: (reply: InlineNotificationReply) => void,
  flush: () => void,
): () => void {
  const sub = native?.addListener?.("onNotificationReply", listener);
  const job = iosReplyStore?.addListener?.("notificationReplyRetry", flush);
  const appStateSub = AppState.addEventListener("change", (state) => {
    if (state === "active") flush();
  });
  return () => {
    sub?.remove();
    job?.remove();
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
