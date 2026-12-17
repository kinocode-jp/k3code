import * as Notifications from "expo-notifications";
import { AppState } from "react-native";

import { whenRootNavigationReady } from "../../lib/rootNavigation";
import { consumeAndroidLaunchIntent } from "../../native/androidLaunchIntent";
import {
  clearAndroidThreadNotifications,
  consumePendingAndroidNotificationReplies,
  setAndroidThreadOnScreen,
  subscribeAndroidNotificationReplies,
} from "./androidNotifications";
import { openK3RelayNotificationData } from "./k3relayNotifications";
import { foregroundNotificationBehavior } from "./foregroundNotificationBehavior";
import {
  extractAgentNotificationDeepLink,
  routeAgentNotificationResponseOnce,
  threadDeepLinkOnScreen,
} from "./notificationPayload";
import {
  AGENT_REPLY_ACTION_ID,
  registerAgentNotificationCategories,
  submitAgentNotificationReply,
} from "./notificationReply";
import { consumeLastAgentNotificationResponse } from "./notificationResponseConsumer";

let deepLinkOnScreen: string | null = null;

/**
 * Opening a thread answers its alerts, so they leave the notification shade. A relay envelope
 * the iOS extension could not open stays: opening it here would spend its one-time replay check.
 */
function clearThreadNotifications(deepLink: string): void {
  clearAndroidThreadNotifications(deepLink);
  void Notifications.getPresentedNotificationsAsync()
    .then((presented) =>
      Promise.all(
        presented
          .filter((notification) => extractAgentNotificationDeepLink({ notification }) === deepLink)
          .map((notification) =>
            Notifications.dismissNotificationAsync(notification.request.identifier),
          ),
      ),
    )
    .catch((error: unknown) => {
      console.warn("[notifications] failed to clear thread notifications", error);
    });
}

/** Called with the workspace pathname on every root navigation state change. */
export function setAgentNotificationPathname(pathname: string): void {
  const previous = deepLinkOnScreen;
  deepLinkOnScreen = threadDeepLinkOnScreen(pathname);
  setAndroidThreadOnScreen(deepLinkOnScreen);
  if (deepLinkOnScreen !== null && deepLinkOnScreen !== previous) {
    clearThreadNotifications(deepLinkOnScreen);
  }
}

/**
 * App-lifetime notification routing: foreground presentation suppresses the
 * thread already on screen, inline replies answer pending questions or send
 * follow-ups directly, and taps open the notification's deep link through `navigate`.
 */
export function installAgentNotificationNavigation(navigate: (href: string) => void): () => void {
  let disposed = false;
  const handledResponseIds = new Set<string>();
  void registerAgentNotificationCategories();

  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      const data = notification.request.content.data as Record<string, unknown> | null;
      if (data && typeof data.k3 === "string" && typeof data.environmentId !== "string") {
        // If the iOS extension could not open the envelope, decrypt in-app so foreground suppression still works.
        const opened = await openK3RelayNotificationData(data).catch(() => null);
        if (opened?.ok && opened.payload.thread !== undefined) {
          const target = `/threads/${encodeURIComponent(opened.payload.env)}/${encodeURIComponent(opened.payload.thread)}`;
          if (target === deepLinkOnScreen) {
            return {
              shouldShowBanner: false,
              shouldShowList: false,
              shouldPlaySound: false,
              shouldSetBadge: false,
            };
          }
        }
      }
      return foregroundNotificationBehavior(notification, deepLinkOnScreen);
    },
  });

  const handleResponse = (response: Notifications.NotificationResponse): void => {
    const data = response.notification.request.content.data as Record<string, unknown> | null;
    const inlineText =
      response.actionIdentifier === AGENT_REPLY_ACTION_ID &&
      typeof response.userText === "string" &&
      response.userText.trim().length > 0
        ? response.userText.trim()
        : null;

    if (inlineText !== null) {
      const identifier = response.notification.request.identifier;
      if (identifier && handledResponseIds.has(`reply:${identifier}`)) return;
      if (identifier) handledResponseIds.add(`reply:${identifier}`);

      if (data && typeof data.k3 === "string" && typeof data.environmentId !== "string") {
        void openK3RelayNotificationData(data).then((opened) => {
          if (opened?.ok && opened.payload.thread !== undefined) {
            void submitAgentNotificationReply({
              environmentId: opened.payload.env,
              threadId: opened.payload.thread,
              requestId: opened.payload.requestId,
              questionId: opened.payload.questionId,
              text: inlineText,
            });
          }
        });
        return;
      }

      const environmentId = typeof data?.environmentId === "string" ? data.environmentId : null;
      const threadId = typeof data?.threadId === "string" ? data.threadId : null;
      if (environmentId && threadId) {
        void submitAgentNotificationReply({
          environmentId,
          threadId,
          requestId: typeof data?.requestId === "string" ? data.requestId : undefined,
          questionId: typeof data?.questionId === "string" ? data.questionId : undefined,
          text: inlineText,
        });
        return;
      }
      const deepLink = extractAgentNotificationDeepLink(response);
      if (deepLink) {
        const parts = deepLink.split("/");
        if (parts.length === 4 && parts[1] === "threads" && parts[2] && parts[3]) {
          void submitAgentNotificationReply({
            environmentId: decodeURIComponent(parts[2]),
            threadId: decodeURIComponent(parts[3]),
            text: inlineText,
          });
          return;
        }
      }
    }

    if (data && typeof data.k3 === "string" && typeof data.environmentId !== "string") {
      // The extension could not open this K3 relay notification; the app opens it instead.
      void openK3RelayNotificationData(data).then((opened) => {
        if (opened?.ok && opened.payload.thread !== undefined) {
          navigate(
            `/threads/${encodeURIComponent(opened.payload.env)}/${encodeURIComponent(opened.payload.thread)}`,
          );
        }
      });
      return;
    }
    routeAgentNotificationResponseOnce({ handledResponseIds, response, navigate });
  };
  const subscription = Notifications.addNotificationResponseReceivedListener(handleResponse);
  // Alerts that arrived in the background are cleared when the app returns to their thread.
  const appStateSubscription = AppState.addEventListener("change", (state) => {
    if (state === "active" && deepLinkOnScreen !== null) {
      clearThreadNotifications(deepLinkOnScreen);
    }
  });

  const flushAndroidReplies = () => {
    for (const pending of consumePendingAndroidNotificationReplies()) {
      void submitAgentNotificationReply(pending);
    }
  };
  flushAndroidReplies();
  const unsubscribeAndroidReplies = subscribeAndroidNotificationReplies((reply) => {
    void submitAgentNotificationReply(reply);
  });

  void consumeLastAgentNotificationResponse({
    getLastResponse: () => Notifications.getLastNotificationResponseAsync(),
    clearLastResponse: async () => {
      await Notifications.clearLastNotificationResponseAsync();
      if (disposed) return;
      // Wait for root navigation readiness so Android's ReactContext has an attached currentActivity.
      whenRootNavigationReady(() => {
        if (disposed) return;
        void consumeAndroidLaunchIntent("notification").catch((error: unknown) => {
          console.warn("[notifications] failed to consume launch notification intent", error);
        });
      });
    },
    handleResponse,
  });

  return () => {
    disposed = true;
    subscription.remove();
    appStateSubscription.remove();
    unsubscribeAndroidReplies();
    Notifications.setNotificationHandler(null);
  };
}
