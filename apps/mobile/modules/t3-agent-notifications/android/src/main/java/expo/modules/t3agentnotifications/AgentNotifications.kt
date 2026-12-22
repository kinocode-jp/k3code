package expo.modules.t3agentnotifications

import android.app.NotificationChannel
import android.app.Notification
import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.RemoteInput
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService
import java.security.MessageDigest
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

class AgentMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    val relayEnvelope = remoteMessage.data["k3"]
    if (relayEnvelope != null) {
      RelayNotify.receive(this, relayEnvelope)
    } else if (remoteMessage.data["t3_kind"] == "agent_activity") {
      AgentNotifications.receive(this, remoteMessage.data)
    } else {
      super.onMessageReceived(remoteMessage)
    }
  }
}

class AgentActivityDismissReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val relayEnvironment = intent.getStringExtra(AgentNotifications.EXTRA_RELAY_ENVIRONMENT)
    if (relayEnvironment != null) {
      AgentNotifications.dismissRelay(context, relayEnvironment)
    } else {
      AgentNotifications.dismiss(context)
    }
  }
}

class AgentActivityExpiryReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    AgentNotifications.expire(context)
  }
}

class AgentNotificationReplyReceiver : BroadcastReceiver() {
  @Suppress("ReturnCount")
  override fun onReceive(context: Context, intent: Intent) {
    val replyText = RemoteInput.getResultsFromIntent(intent)
      ?.getCharSequence(AgentNotifications.KEY_NOTIFICATION_REPLY)
      ?.toString()
      ?.trim()
      .orEmpty()
    if (replyText.isEmpty()) return
    val environmentId = intent.getStringExtra(AgentNotifications.EXTRA_REPLY_ENV) ?: return
    val threadId = intent.getStringExtra(AgentNotifications.EXTRA_REPLY_THREAD) ?: return
    val requestId = intent.getStringExtra(AgentNotifications.EXTRA_REPLY_REQUEST_ID)
    val questionId = intent.getStringExtra(AgentNotifications.EXTRA_REPLY_QUESTION_ID)
    val kind = intent.getStringExtra(AgentNotifications.EXTRA_REPLY_KIND)
    val requestKey = intent.getStringExtra(AgentNotifications.EXTRA_REPLY_KEY)
    val tag = intent.getStringExtra(AgentNotifications.EXTRA_REPLY_NOTIFICATION_TAG)
    val id = intent.getIntExtra(AgentNotifications.EXTRA_REPLY_NOTIFICATION_ID, 0)
    AgentNotifications.recordInlineReply(
      context = context,
      environmentId = environmentId,
      threadId = threadId,
      requestId = requestId,
      questionId = questionId,
      kind = kind,
      requestKey = requestKey,
      alertId = intent.getStringExtra(AgentNotifications.EXTRA_ALERT_ID),
      text = replyText,
      notificationTag = tag,
      notificationId = id
    )
  }
}

/** Handles data pushes natively so delivery does not depend on a running JS bridge. */
@Suppress("LargeClass")
object AgentNotifications {
  private const val STORE = "t3-agent-notifications"
  private const val ACTIVITY_CHANNEL = "agent-activity"
  private const val ALERT_CHANNEL = "agent-alerts"
  private const val ACTIVITY_TAG = "t3-agent-activity"
  private const val ALERT_TAG = "t3-agent-alert"
  private const val ALERT_THREAD_TAG = "$ALERT_TAG-thread:"
  internal const val EXTRA_THREAD_PATH = "t3_thread_path"
  private const val ACTIVITY_ID = 73001
  private const val MAX_MESSAGE_AGE_MS = 10 * 60 * 1000L
  private const val RUNNING_LIFETIME_MS = 2 * 60 * 60 * 1000L
  private const val MAX_LIFETIME_MS = 24 * 60 * 60 * 1000L
  private const val RELAY_STORE = "k3relay-activity"

  /**
   * 作業状況のカードの寿命。ホストは作業が続く間（承認待ちも含む）5 分ごとに送り直すので、
   * 2 回届かなければ、ホストが落ちたかオフにしたとみなして消す。
   */
  internal const val RELAY_LIFETIME_MS = 15 * 60 * 1000L
  internal const val RELAY_ACTIVITY_TAG = "k3relay-activity"
  internal const val EXTRA_RELAY_ENVIRONMENT = "k3relayEnvironment"
  internal const val EXTRA_ALERT_ID = "k3_reply_alert_id"
  internal const val EXTRA_REPLY_KEY = "k3_reply_request_key"
  internal const val EXTRA_REPLY_KIND = "k3_reply_kind"
  internal const val KEY_NOTIFICATION_REPLY = "k3_reply_text"
  internal const val EXTRA_REPLY_ENV = "k3_reply_env"
  internal const val EXTRA_REPLY_THREAD = "k3_reply_thread"
  internal const val EXTRA_REPLY_REQUEST_ID = "k3_reply_request_id"
  internal const val EXTRA_REPLY_QUESTION_ID = "k3_reply_question_id"
  internal const val EXTRA_REPLY_NOTIFICATION_TAG = "k3_reply_tag"
  internal const val EXTRA_REPLY_NOTIFICATION_ID = "k3_reply_id"
  private const val REPLY_STORE = "k3relay-pending-replies"
  private const val SETTINGS_PATH = "/settings/notifications"
  private const val RELAY_OFF = "off"

  @Volatile private var replyListener: ((Map<String, String>) -> Unit)? = null

  fun setReplyListener(listener: ((Map<String, String>) -> Unit)?) {
    replyListener = listener
  }

  @Synchronized
  fun configure(
    context: Context,
    deviceId: String,
    userId: String,
    scheme: String,
    ongoingEnabled: Boolean
  ) {
    val prefs = context.getSharedPreferences(STORE, Context.MODE_PRIVATE)
    // JS identity is empty on a cold start. Compare the durable identity here
    // so reopening preserves cards, dismissal and replay history for this user.
    if (prefs.getString("userId", null) != userId ||
      prefs.getString("deviceId", null) != deviceId
    ) {
      clear(context)
    }
    val wasEnabled = prefs.getBoolean("ongoing", false)
    prefs.edit().putString(
      "deviceId",
      deviceId
    ).putString("userId", userId).putString("scheme", scheme)
      .putBoolean("enabled", true).putBoolean("ongoing", ongoingEnabled).apply()
    if (ongoingEnabled && !wasEnabled) prefs.edit().putBoolean("dismissed", false).apply()
    if (!ongoingEnabled) cancelActivity(context)
    channels(context)
  }

  @Synchronized
  fun clear(context: Context) {
    cancelActivity(context)
    context.getSharedPreferences(STORE, Context.MODE_PRIVATE).edit().clear().apply()
    val manager = manager(context)
    manager.activeNotifications.filter {
      it.tag == ACTIVITY_TAG || it.tag == ALERT_TAG ||
        it.tag?.startsWith(ALERT_THREAD_TAG) == true ||
        it.tag?.startsWith("$ALERT_TAG-summary:") == true
    }
      .forEach { manager.cancel(it.tag, it.id) }
  }

  @Volatile private var threadOnScreen: String? = null

  /** Removes the alerts that point at `path`, and any group summary left without children. */
  @Synchronized
  fun clearThread(context: Context, path: String) {
    val manager = manager(context)
    manager.activeNotifications
      .filter { it.notification.extras.getString(EXTRA_THREAD_PATH) == path }
      .forEach { manager.cancel(it.tag, it.id) }
    val remaining = manager.activeNotifications
    remaining.filter { it.tag?.startsWith("$ALERT_TAG-summary:") == true }
      .filter { summary ->
        remaining.none {
          it.tag == ALERT_TAG && it.notification.group == summary.notification.group
        }
      }
      .forEach { manager.cancel(it.tag, it.id) }
  }

  fun setThreadOnScreen(path: String?) {
    threadOnScreen = path
  }

  /** Returns true when the app is resumed in foreground and already viewing `path`. */
  internal fun isThreadOnScreen(path: String?): Boolean =
    path != null &&
      threadOnScreen == path &&
      ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)

  @Suppress("LongParameterList")
  internal fun buildInlineReplyAction(
    context: Context,
    environmentId: String,
    threadId: String,
    requestId: String?,
    questionId: String?,
    notificationTag: String,
    notificationId: Int,
    kind: String? = null,
    requestKey: String? = null,
    alertId: String? = null
  ): NotificationCompat.Action {
    val replyLabel = RelayActivityText.current().reply
    val remoteInput = RemoteInput.Builder(KEY_NOTIFICATION_REPLY)
      .setLabel(replyLabel)
      .build()
    val intent = Intent(context, AgentNotificationReplyReceiver::class.java).apply {
      // 同じスレッドの通知を差し替えても、入力中の返信先を後続の質問に変更しない。
      data = Uri.Builder().scheme("k3-reply").authority("local")
        .appendPath(environmentId).appendPath(threadId)
        .appendPath(requestId.orEmpty()).appendPath(questionId.orEmpty())
        .appendPath(kind.orEmpty()).appendPath(requestKey.orEmpty())
        .appendPath(alertId.orEmpty()).build()
      if (alertId != null) putExtra(EXTRA_ALERT_ID, alertId)
      if (requestKey != null) putExtra(EXTRA_REPLY_KEY, requestKey)
      putExtra(EXTRA_REPLY_ENV, environmentId)
      putExtra(EXTRA_REPLY_THREAD, threadId)
      if (kind != null) putExtra(EXTRA_REPLY_KIND, kind)
      if (requestId != null) putExtra(EXTRA_REPLY_REQUEST_ID, requestId)
      if (questionId != null) putExtra(EXTRA_REPLY_QUESTION_ID, questionId)
      putExtra(EXTRA_REPLY_NOTIFICATION_TAG, notificationTag)
      putExtra(EXTRA_REPLY_NOTIFICATION_ID, notificationId)
    }
    val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
    } else {
      PendingIntent.FLAG_UPDATE_CURRENT
    }
    val pendingIntent = PendingIntent.getBroadcast(
      context,
      "$notificationTag:$notificationId".hashCode() xor 0x7265706c,
      intent,
      flags
    )
    return NotificationCompat.Action.Builder(0, replyLabel, pendingIntent)
      .addRemoteInput(remoteInput)
      .setAuthenticationRequired(true)
      .setAllowGeneratedReplies(true)
      .build()
  }

  @Synchronized
  @Suppress("LongParameterList")
  fun recordInlineReply(
    context: Context,
    environmentId: String,
    threadId: String,
    requestId: String?,
    questionId: String?,
    text: String,
    notificationTag: String?,
    notificationId: Int,
    kind: String? = null,
    requestKey: String? = null,
    alertId: String? = null
  ) {
    val replyId = UUID.randomUUID().toString()
    val item = JSONObject().apply {
      put("replyId", replyId)
      if (kind != null) put("kind", kind)
      if (requestKey != null) put("requestKey", requestKey)
      put("environmentId", environmentId)
      put("threadId", threadId)
      put("text", text)
      if (!requestId.isNullOrBlank()) put("requestId", requestId)
      if (!questionId.isNullOrBlank()) put("questionId", questionId)
    }
    val queue = readReplies(context)
    queue.put(item)
    saveReplies(context, queue)
    AgentReplyJob.schedule(context)

    // 元の通知と別のタグにし、送信完了時に次のターンの新着通知を消さない。
    if (notificationTag != null) {
      try {
        val current = manager(context).activeNotifications.firstOrNull {
          it.tag == notificationTag && it.id == notificationId
        }
        if (current != null && current.notification.extras.getString(EXTRA_ALERT_ID) == alertId) {
          manager(context).cancel(notificationTag, notificationId)
        }
        showQueuedReplyNotification(context, environmentId, threadId, replyId)
      } catch (_: SecurityException) {
        // 通知権限が外れても送信は続ける。
      }
    }
    try {
      if (context.startService(Intent(context, AgentReplyService::class.java)) != null) {
        com.facebook.react.HeadlessJsTaskService.acquireWakeLockNow(context)
        return
      }
    } catch (_: IllegalStateException) {
      // OS がサービスを許可しなかった場合も、起動中の JS または次の復帰で再試行する。
    }
    replyListener?.invoke(replyMap(item))
  }

  private fun showQueuedReplyNotification(
    context: Context,
    environmentId: String,
    threadId: String,
    replyId: String
  ) {
    val scheme = context.getSharedPreferences(STORE, Context.MODE_PRIVATE)
      .getString("scheme", null)
      ?: context.getSharedPreferences("k3relay-notify", Context.MODE_PRIVATE)
        .getString("scheme", "k3code")
      ?: "k3code"
    val path = "/threads/${Uri.encode(environmentId)}/${Uri.encode(threadId)}"
    val pendingNotification = base(context, ALERT_CHANNEL)
      .setContentTitle(RelayActivityText.current().replyQueued)
      .setSilent(true)
      .setAutoCancel(true)
      .setContentIntent(contentIntent(context, scheme, path, replyId.hashCode()))
      .build()
    manager(context).notify(replyId, 0, pendingNotification)
  }

  private fun saveReplies(context: Context, queue: JSONArray) {
    context.getSharedPreferences(REPLY_STORE, Context.MODE_PRIVATE)
      .edit().putString("queue", queue.toString()).apply()
  }

  private fun readReplies(context: Context): JSONArray {
    val raw =
      context.getSharedPreferences(REPLY_STORE, Context.MODE_PRIVATE).getString("queue", null)
    val queue = try {
      JSONArray(raw ?: "[]")
    } catch (_: org.json.JSONException) {
      return JSONArray()
    }
    var migrated = false
    for (i in 0 until queue.length()) {
      val item = queue.optJSONObject(i) ?: continue
      if (item.optString("replyId").isEmpty()) {
        item.put("replyId", UUID.randomUUID().toString())
        migrated = true
      }
    }
    if (migrated) saveReplies(context, queue)
    return queue
  }

  private fun replyMap(item: JSONObject): Map<String, String> = buildMap {
    val keys = listOf(
      "replyId",
      "environmentId",
      "threadId",
      "text",
      "requestId",
      "questionId",
      "kind",
      "requestKey",
    )
    for (key in keys) {
      item.optString(key).takeIf { it.isNotEmpty() }?.let { put(key, it) }
    }
  }

  @Synchronized
  fun pendingReplies(context: Context): List<Map<String, String>> {
    val queue = readReplies(context)
    return (0 until queue.length()).mapNotNull { queue.optJSONObject(it)?.let(::replyMap) }
  }

  @Synchronized
  fun resolveReply(context: Context, replyId: String, route: Map<String, String>) {
    val queue = readReplies(context)
    for (i in 0 until queue.length()) {
      val item = queue.optJSONObject(i)
      if (item == null || item.optString("replyId") != replyId) continue
      for (key in listOf("requestId", "questionId")) route[key]?.let { item.put(key, it) }
      check(
        context.getSharedPreferences(REPLY_STORE, Context.MODE_PRIVATE)
          .edit()
          .putString("queue", queue.toString())
          .commit(),
      )
      return
    }
  }

  @Synchronized
  fun acknowledgeReply(context: Context, replyId: String) {
    val queue = readReplies(context)
    for (i in 0 until queue.length()) {
      val item = queue.optJSONObject(i)
      if (item == null || item.optString("replyId") != replyId) continue
      queue.remove(i)
      saveReplies(context, queue)
      if (queue.length() == 0) AgentReplyJob.cancel(context)
      manager(context).cancel(replyId, 0)
      // 旧版で送信待ちになった通知だけ、元のタグで消す。
      val tag = item.optString("notificationTag")
      if (tag.isNotEmpty()) {
        val oldId = item.optInt("notificationId")
        val pending = manager(context).activeNotifications.firstOrNull {
          it.tag == tag && it.id == oldId
        }
        if (pending?.notification?.actions.isNullOrEmpty()) manager(context).cancel(tag, oldId)
      }
      return
    }
  }

  @Synchronized
  fun dismiss(context: Context) {
    context.getSharedPreferences(
      STORE,
      Context.MODE_PRIVATE
    ).edit().putBoolean("dismissed", true).apply()
    cancelActivity(context)
  }

  @Synchronized
  fun expire(context: Context, now: Long = System.currentTimeMillis()) {
    val expiresAt = context.getSharedPreferences(
      STORE,
      Context.MODE_PRIVATE
    ).getLong("expiresAt", 0)
    // An already-dispatched alarm must not remove a newer run's card.
    if (expiresAt > 0 && expiresAt <= now) cancelActivity(context)
  }

  @Synchronized
  fun receive(context: Context, data: Map<String, String>) {
    val prefs = context.getSharedPreferences(STORE, Context.MODE_PRIVATE)
    val updatedAt = data["updated_at"]?.toLongOrNull() ?: return
    val deviceId = prefs.getString("deviceId", null)
    val userId = prefs.getString("userId", null)
    val registered = prefs.getBoolean("enabled", false) &&
      deviceId != null && userId != null &&
      data["device_id"] == deviceId &&
      data["user_hash"] == userHash(userId, deviceId)
    val fresh = System.currentTimeMillis() - updatedAt in -MAX_MESSAGE_AGE_MS..MAX_MESSAGE_AGE_MS
    if (registered && fresh && NotificationManagerCompat.from(context).areNotificationsEnabled()) {
      channels(context)
      val scheme = prefs.getString("scheme", "k3code") ?: "k3code"
      val alerted = showAlert(context, prefs, scheme, data)
      updateActivity(context, prefs, data, updatedAt, alerted)
    }
  }

  // The relay sends this hash instead of the account id, which FCM would see.
  private fun userHash(userId: String, deviceId: String): String =
    MessageDigest.getInstance("SHA-256").digest("$userId:$deviceId".toByteArray())
      .joinToString("") { "%02x".format(it) }

  private fun showAlert(
    context: Context,
    prefs: SharedPreferences,
    scheme: String,
    data: Map<String, String>
  ): Boolean {
    // Queue retries carry the same alert id. Keep a bounded history even when
    // notification A is retried after notification B has already arrived.
    val alertId = data["alert_id"]
    val seen = prefs.getString("seenAlertsOrdered", null)?.split('\n')
      ?: prefs.getStringSet("seenAlerts", emptySet()).orEmpty().toList()
    if (alertId != null && alertId !in seen) {
      // Consume suppressed alerts so retries cannot resurface them later.
      val resumed = ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(
        Lifecycle.State.RESUMED
      )
      val visibleThread = threadOnScreen
      val onScreen = resumed && visibleThread != null && data["alert_path"] == visibleThread
      val current = advanceThreadAlert(prefs, data)
      if (!onScreen && current) {
        postAlert(context, scheme, data, alertId)
      }
      prefs.edit().remove("seenAlerts").putString(
        "seenAlertsOrdered",
        (seen.takeLast(63) + alertId).joinToString("\n")
      ).apply()
      // Android drops posts to a blocked channel, so that alert shows nothing.
      return !onScreen && current && (
        Build.VERSION.SDK_INT < 26 ||
          manager(context).getNotificationChannel(ALERT_CHANNEL)?.importance !=
          NotificationManager.IMPORTANCE_NONE
        )
    }
    return false
  }

  @Suppress("CyclomaticComplexMethod")
  private fun postAlert(
    context: Context,
    scheme: String,
    data: Map<String, String>,
    alertId: String
  ) {
    val title = data["alert_title"].orEmpty().take(120)
    // Grouped alerts list up to five 120-character thread titles.
    val body = data["alert_body"].orEmpty().take(608)
    val threadGroup = data["alert_group"]?.takeIf { it.isNotBlank() }
    // alert_id is unique per turn; keying on the thread makes its next alert replace this one.
    // The tag carries the whole group, since distinct groups can share a String hash.
    val tag = threadGroup?.let { "$ALERT_THREAD_TAG$it" } ?: ALERT_TAG
    val id = if (threadGroup != null) 0 else alertId.hashCode()
    val group = threadGroup ?: ALERT_TAG
    val builder = base(context, ALERT_CHANNEL)
      .addExtras(android.os.Bundle().apply { putString(EXTRA_ALERT_ID, alertId) })
      .setContentTitle(title).setContentText(body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(body))
      .setAutoCancel(true)
      .setGroup(group)
      .setContentIntent(
        contentIntent(context, scheme, data["alert_path"], (threadGroup ?: alertId).hashCode()),
      )
    val alertPath = data["alert_path"]
    if (alertPath != null && alertPath.startsWith("/threads/")) {
      builder.addExtras(Bundle().apply { putString(EXTRA_THREAD_PATH, alertPath) })
    }
    val kind = data["alert_kind"]
    val canReply =
      kind == "message" || (kind == "input" && !data["alert_request_key"].isNullOrBlank())
    if (canReply && alertPath != null && alertPath.startsWith("/threads/")) {
      val segments = alertPath.removePrefix("/threads/").split("/")
      if (segments.size >= 2 && segments[0].isNotEmpty() && segments[1].isNotEmpty()) {
        builder.addAction(
          buildInlineReplyAction(
            context = context,
            environmentId = Uri.decode(segments[0]),
            threadId = Uri.decode(segments[1]),
            requestId = null,
            questionId = null,
            kind = kind,
            requestKey = data["alert_request_key"],
            alertId = alertId,
            notificationTag = tag,
            notificationId = id
          )
        )
      }
    }
    manager(context).notify(tag, id, builder.build())
    postGroupSummary(context, scheme, group, data)
  }

  // updated_at is when the relay read the thread's current state, so unlike the turn's own
  // time it never moves backward: a push stamped earlier than the thread's last alert is late.
  private fun advanceThreadAlert(prefs: SharedPreferences, data: Map<String, String>): Boolean {
    val group = data["alert_group"]?.takeIf { it.isNotBlank() }
    val at = data["updated_at"]?.toLongOrNull()
    if (group == null || at == null) return true
    val times = prefs.getString("threadAlertTimes", null)?.lines().orEmpty()
      .mapNotNull { line ->
        val parts = line.split('\t', limit = 2)
        parts.getOrNull(1)?.let { key -> parts[0].toLongOrNull()?.let { key to it } }
      }
      .toMap()
    val late = at < (times[group] ?: Long.MIN_VALUE)
    if (!late) {
      val kept = (times - group).entries.toList().takeLast(63).map { "${it.value}\t${it.key}" }
      prefs.edit().putString("threadAlertTimes", (kept + "$at\t$group").joinToString("\n")).apply()
    }
    return !late
  }

  private fun postGroupSummary(
    context: Context,
    scheme: String,
    group: String,
    data: Map<String, String>
  ) {
    val children = manager(context).activeNotifications.filter {
      it.tag == ALERT_TAG && it.notification.group == group
    }
    if (children.size <= 1) return
    val style = NotificationCompat.InboxStyle()
    children.forEach {
      style.addLine(it.notification.extras.getCharSequence(android.app.Notification.EXTRA_TEXT))
    }
    val summary = base(context, ALERT_CHANNEL)
      .setContentTitle(data["alert_title"].orEmpty().take(120))
      .setContentText(data["alert_body"].orEmpty().take(608))
      .setStyle(style)
      .setGroup(group)
      .setGroupSummary(true)
      .setSilent(true)
      .setAutoCancel(true)
      .setContentIntent(contentIntent(context, scheme, data["alert_path"], 0))
      .build()
    manager(context).notify("$ALERT_TAG-summary:$group", 0, summary)
  }

  /**
   * Renders a relay-shaped payload without the registration, freshness and
   * foreground checks, for the showcase capture's staged notifications.
   */
  @Synchronized
  fun showcase(context: Context, scheme: String, data: Map<String, String>) {
    channels(context)
    data["alert_id"]?.let { postAlert(context, scheme, data, it) }
    showActivity(context, scheme, data, data["active"] == "true", RUNNING_LIFETIME_MS)
  }

  private fun updateActivity(
    context: Context,
    prefs: SharedPreferences,
    data: Map<String, String>,
    updatedAt: Long,
    alerted: Boolean
  ) {
    val terminal = singleTerminal(data)
    // Only a one-row card on the alert's own thread is known to show nothing more
    // than the alert. Grouped alerts and cards with other rows stay visible.
    val covered = terminal?.takeIf { alerted && data["alert_path"] == data["activity_path"] }
    if (covered != null) coverTerminal(prefs, covered, updatedAt)
    if (updatedAt < prefs.getLong("lastUpdate", 0)) {
      // A newer replay of this same finish may already show the card.
      if (isCovered(prefs, prefs.getString("lastTerminal", null))) cancelActivity(context)
      return
    }
    prefs.edit().putLong("lastUpdate", updatedAt).putString("lastTerminal", terminal).apply()
    val active = data["active"] == "true"
    // Use absolute state expiry: a replay must not extend a finished card or
    // make an abandoned host look active indefinitely. Older relays omit it.
    val expiresAt = data["activity_expires_at"]?.toLongOrNull()
      ?: if (active) updatedAt + RUNNING_LIFETIME_MS else 0L
    val remainingMs = (expiresAt - System.currentTimeMillis()).coerceAtMost(MAX_LIFETIME_MS)
    val wasActive = prefs.getBoolean("lastActive", false)
    prefs.edit().putBoolean("lastActive", active).apply()
    if (remainingMs <= 0 || !prefs.getBoolean("ongoing", false)) {
      cancelActivity(context)
      prefs.edit().putBoolean("dismissed", false).apply()
      return
    }
    // Dismissing a run includes its finished card. A new run, or toggling
    // activity off/on, arms it again; terminal replays stay dismissed.
    if (active && !wasActive) prefs.edit().putBoolean("dismissed", false).apply()
    if (prefs.getBoolean("dismissed", false) || isCovered(prefs, terminal)) {
      cancelActivity(context)
    } else {
      val scheme = prefs.getString("scheme", "k3code") ?: "k3code"
      showActivity(context, scheme, data, active, remainingMs)
    }
  }

  /** Identifies a finished one-thread card by its path, phase and absolute expiry. */
  private fun singleTerminal(data: Map<String, String>): String? {
    val phase = data["activity_phase"]
    val finished = phase == "completed" || phase == "failed"
    val single = data.containsKey("activity_line_0") && !data.containsKey("activity_line_1")
    val expiresAt = data["activity_expires_at"]
    return "${data["activity_path"]}\n$phase\n$expiresAt"
      .takeIf { finished && single && expiresAt != null }
  }

  private fun isCovered(prefs: SharedPreferences, terminal: String?) =
    terminal != null && terminal == prefs.getString("coveredTerminal", null)

  private fun coverTerminal(prefs: SharedPreferences, terminal: String?, updatedAt: Long) {
    if (updatedAt >= prefs.getLong("lastUpdate", 0) ||
      prefs.getString("lastTerminal", null) == terminal
    ) {
      prefs.edit().putString("coveredTerminal", terminal).apply()
    }
  }

  // T3 Connect と K3 Relay の両方のカードを 1 か所で描くため、引数と分岐が多い。
  @Suppress("LongParameterList", "CyclomaticComplexMethod")
  private fun showActivity(
    context: Context,
    scheme: String,
    data: Map<String, String>,
    active: Boolean,
    remainingMs: Long,
    tag: String = ACTIVITY_TAG,
    id: Int = ACTIVITY_ID,
    relayEnvironment: String? = null,
    relayText: RelayActivityText.Strings? = null
  ) {
    val dismissIntent = PendingIntent.getBroadcast(
      context,
      id,
      Intent(context, AgentActivityDismissReceiver::class.java).apply {
        if (relayEnvironment != null) putExtra(EXTRA_RELAY_ENVIRONMENT, relayEnvironment)
      },
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    val presentation = ActivityPresentation(data, active)
    val openThread = contentIntent(context, scheme, data["activity_path"], id)
    // Retained results still need Android's ongoing flag to remain promoted.
    val ongoing = active || Build.VERSION.SDK_INT >= 36
    val builder = base(context, ACTIVITY_CHANNEL)
      .setOngoing(ongoing).setOnlyAlertOnce(true).setSilent(true)
      .setTimeoutAfter(remainingMs)
      // Live Updates must remain uncolorized to qualify for promotion.
      .setColorized(false)
      .setRequestPromotedOngoing(ongoing)
      .setShortCriticalText(if (ongoing) presentation.chip else null)
      .setContentIntent(openThread)
      .setDeleteIntent(dismissIntent)
    presentation.applyTo(builder, context)
    val action = presentation.action?.let { relayText?.open ?: it }
    if (action != null && openThread != null) builder.addAction(0, action, openThread)
    if (ongoing) builder.addAction(0, relayText?.dismiss ?: "Dismiss", dismissIntent)
    // 作業状況の設定（端末ごとの切り替え）へ、カードから直接行けるようにする。
    val settings = if (relayText != null) settingsIntent(context, scheme, id) else null
    if (settings != null) builder.addAction(0, relayText!!.settings, settings)
    manager(context).notify(tag, id, builder.build())
    if (relayEnvironment == null && Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      // Notification timeouts were added in API 26. One inexact alarm also
      // expires cards on Android 7, including when the app process has exited.
      // No exact-alarm permission, foreground service or periodic work needed.
      val expiresAt = System.currentTimeMillis() + remainingMs
      context.getSharedPreferences(STORE, Context.MODE_PRIVATE).edit()
        .putLong("expiresAt", expiresAt).apply()
      context.getSystemService(
        AlarmManager::class.java
      ).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, expiresAt, expiryIntent(context))
    }
  }

  private fun expiryIntent(context: Context): PendingIntent = PendingIntent.getBroadcast(
    context,
    ACTIVITY_ID,
    Intent(context, AgentActivityExpiryReceiver::class.java),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
  )

  private fun cancelActivity(context: Context) {
    manager(context).cancel(ACTIVITY_TAG, ACTIVITY_ID)
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      context.getSystemService(AlarmManager::class.java).cancel(expiryIntent(context))
      context.getSharedPreferences(STORE, Context.MODE_PRIVATE).edit().remove("expiresAt").apply()
    }
  }

  // ── K3 Relay の作業状況（種類 `activity`）。ホストごとに 1 枚 ──

  private fun relayPrefs(context: Context) =
    context.getSharedPreferences(RELAY_STORE, Context.MODE_PRIVATE)

  internal fun relayActivityId(environmentId: String) = environmentId.hashCode()

  /**
   * 封筒で届いた作業状況を、ホストごとの常時表示の通知に描く。作業がなくなったら消す。
   * 古い順に届いたものは捨て、閉じられたカードは、次に作業が始まるまで出さない。
   */
  @Synchronized
  @Suppress("ReturnCount") // 古い・閉じられた・オフなど、描かない理由ごとに抜ける。
  fun showRelayActivity(
    context: Context,
    scheme: String,
    opened: RelayNotify.Opened,
    now: Long = System.currentTimeMillis()
  ) {
    val activity = opened.activity ?: return
    val env = opened.environmentId
    val prefs = relayPrefs(context)
    // 端末で作業状況をオフにした。ホストが変更を知るまでに届いたものは描かない。
    if (prefs.getBoolean(RELAY_OFF, false)) return
    if (opened.sentAt < prefs.getLong("ts:$env", 0)) return
    val wasBusy = prefs.getBoolean("busy:$env", false)
    val busy = activity.active > 0 || activity.attention > 0
    prefs.edit().putLong("ts:$env", opened.sentAt).putBoolean("busy:$env", busy).apply()
    val id = relayActivityId(env)
    val remainingMs = (opened.sentAt + RELAY_LIFETIME_MS - now).coerceAtMost(RELAY_LIFETIME_MS)
    if (!busy) {
      prefs.edit().remove("dismissed:$env").apply()
      manager(context).cancel(RELAY_ACTIVITY_TAG, id)
      return
    }
    // 遅れて届いた古い状態では、カードを出し直さない。
    if (remainingMs <= 0 || now - opened.sentAt > MAX_MESSAGE_AGE_MS) return
    if (!wasBusy) prefs.edit().remove("dismissed:$env").apply()
    if (prefs.getBoolean("dismissed:$env", false)) return
    channels(context)
    val text = RelayActivityText.current()
    showActivity(
      context,
      scheme,
      relayActivityData(opened, activity, text),
      true,
      remainingMs,
      RELAY_ACTIVITY_TAG,
      id,
      env,
      text
    )
  }

  /**
   * 端末で作業状況を切り替えたとき。オフなら、ホストからの最後の状態を待たずにすべてのカードを消し、
   * ホストが変更を知るまでに届いたものも描かない。
   */
  @Synchronized
  fun setRelayActivityEnabled(context: Context, enabled: Boolean) {
    val prefs = relayPrefs(context)
    if (enabled) {
      prefs.edit().remove(RELAY_OFF).apply()
      return
    }
    prefs.edit().clear().putBoolean(RELAY_OFF, true).apply()
    val manager = manager(context)
    manager.activeNotifications.filter { it.tag == RELAY_ACTIVITY_TAG }
      .forEach { manager.cancel(it.tag, it.id) }
  }

  @Synchronized
  fun dismissRelay(context: Context, environmentId: String) {
    relayPrefs(context).edit().putBoolean("dismissed:$environmentId", true).apply()
    manager(context).cancel(RELAY_ACTIVITY_TAG, relayActivityId(environmentId))
  }

  /** ActivityPresentation が読む形に直す。行の題名は封筒に無いので、見出しと本文で表す。 */
  internal fun relayActivityData(
    opened: RelayNotify.Opened,
    activity: RelayNotify.RelayActivity,
    text: RelayActivityText.Strings = RelayActivityText.current()
  ): Map<String, String> {
    val phase = activity.phases.firstOrNull()
      ?: if (activity.attention > 0) "waiting_for_approval" else "running"
    val body = listOfNotNull(
      when {
        activity.attention == 1 -> text.needsYouOne
        activity.attention > 1 -> text.needYou.format(activity.attention)
        else -> null
      },
      if (activity.active > 0) text.working.format(activity.active) else null
    ).joinToString(" · ")
    return buildMap {
      put("activity_title", opened.hostLabel?.takeIf { it.isNotBlank() } ?: "K3 Code")
      put("activity_body", body)
      put("activity_phase", phase)
      put("activity_active_count", activity.active.toString())
      put("activity_attention_count", activity.attention.toString())
      opened.threadId?.let {
        put("activity_path", "/threads/${Uri.encode(opened.environmentId)}/${Uri.encode(it)}")
      }
    }
  }

  private fun settingsIntent(context: Context, scheme: String, id: Int): PendingIntent? {
    val intent = context.packageManager.getLaunchIntentForPackage(context.packageName)
      ?: return null
    intent.setAction(Intent.ACTION_VIEW).setData(Uri.parse("$scheme:/$SETTINGS_PATH"))
      .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    return PendingIntent.getActivity(
      context,
      id xor 0x5e771e5,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
  }

  private fun manager(context: Context) = context.getSystemService(NotificationManager::class.java)

  private fun channels(context: Context) {
    if (Build.VERSION.SDK_INT >= 26) {
      manager(context).createNotificationChannels(
        listOf(
          NotificationChannel(ALERT_CHANNEL, "Agent alerts", NotificationManager.IMPORTANCE_HIGH),
          NotificationChannel(
            ACTIVITY_CHANNEL,
            "Ongoing agent activity",
            NotificationManager.IMPORTANCE_LOW
          ),
        )
      )
    }
  }

  private fun base(context: Context, channel: String): NotificationCompat.Builder =
    NotificationCompat.Builder(context, channel)
      .setPriority(
        if (channel ==
          ALERT_CHANNEL
        ) {
          NotificationCompat.PRIORITY_HIGH
        } else {
          NotificationCompat.PRIORITY_LOW
        }
      )
      .setDefaults(if (channel == ALERT_CHANNEL) Notification.DEFAULT_ALL else 0)
      .setSmallIcon(R.drawable.agent_activity_mark)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setShowWhen(false)

  private fun contentIntent(
    context: Context,
    scheme: String,
    path: String?,
    id: Int
  ): PendingIntent? {
    val threadPath = path?.takeIf { it.startsWith("/threads/") }
    val route = threadPath?.takeUnless { it.contains('?') || it.contains('#') } ?: "/"
    val intent = context.packageManager.getLaunchIntentForPackage(context.packageName)
      ?: return null
    intent.setAction(Intent.ACTION_VIEW).setData(Uri.parse("$scheme:/$route"))
      .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    return PendingIntent.getActivity(
      context,
      id,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
  }
}
