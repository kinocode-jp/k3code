package expo.modules.t3agentnotifications

import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Build
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class T3AgentNotificationsModule : Module() {
  @Suppress("LongMethod", "CyclomaticComplexMethod")
  override fun definition() = ModuleDefinition {
    Name("T3AgentNotifications")

    Events("onNotificationReply")

    OnStartObserving("onNotificationReply") {
      AgentNotifications.setReplyListener { payload ->
        sendEvent("onNotificationReply", payload)
      }
    }

    OnStopObserving("onNotificationReply") {
      AgentNotifications.setReplyListener(null)
    }

    Function("configure") {
        deviceId: String,
        userId: String,
        scheme: String,
        ongoingEnabled: Boolean
      ->
      appContext.reactContext?.let {
        AgentNotifications.configure(it, deviceId, userId, scheme, ongoingEnabled)
      }
    }

    Function("clear") {
      appContext.reactContext?.let { AgentNotifications.clear(it) }
    }

    Function("showShowcaseActivity") { scheme: String, data: Map<String, String> ->
      appContext.reactContext?.let { AgentNotifications.showcase(it, scheme, data) }
    }

    Function("setRelayNotifyKey") { name: String, value: String, scheme: String ->
      appContext.reactContext?.let {
        RelayNotify.storeKey(it, name, value)
        RelayNotify.setScheme(it, scheme)
      }
    }

    Function("removeRelayNotifyKey") { name: String ->
      appContext.reactContext?.let { RelayNotify.removeKey(it, name) }
    }

    AsyncFunction("setBotNotificationIcon") {
        environmentId: String,
        botId: String,
        imageTag: String,
        imageBase64: String
      ->
      appContext.reactContext?.let {
        BotNotificationIcon.saveCachedIcon(it, environmentId, botId, imageTag, imageBase64)
      } ?: false
    }

    AsyncFunction("removeBotNotificationIcon") { environmentId: String, botId: String ->
      appContext.reactContext?.let {
        BotNotificationIcon.removeCachedIcon(it, environmentId, botId)
      }
    }

    Function("setRelayActivityEnabled") { enabled: Boolean ->
      appContext.reactContext?.let { AgentNotifications.setRelayActivityEnabled(it, enabled) }
    }

    Function("setThreadOnScreen") { path: String? ->
      AgentNotifications.setThreadOnScreen(path)
    }

    Function("clearThreadNotifications") { path: String ->
      appContext.reactContext?.let { AgentNotifications.clearThread(it, path) }
    }

    AsyncFunction("resolveNotificationReply") { replyId: String, route: Map<String, String> ->
      AgentNotifications.resolveReply(checkNotNull(appContext.reactContext), replyId, route)
    }

    Function("acknowledgeNotificationReply") { replyId: String ->
      appContext.reactContext?.let { AgentNotifications.acknowledgeReply(it, replyId) }
    }

    Function("getPendingNotificationReplies") {
      appContext.reactContext?.let { AgentNotifications.pendingReplies(it) }
        ?: emptyList<Map<String, String>>()
    }

    Function("openLiveUpdateSettings") {
      val context = appContext.reactContext
      if (context == null || Build.VERSION.SDK_INT < 36) {
        false
      } else {
        try {
          context.startActivity(
            Intent(Settings.ACTION_APP_NOTIFICATION_PROMOTION_SETTINGS)
              .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
              .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          )
          true
        } catch (_: ActivityNotFoundException) {
          false
        }
      }
    }
  }
}
