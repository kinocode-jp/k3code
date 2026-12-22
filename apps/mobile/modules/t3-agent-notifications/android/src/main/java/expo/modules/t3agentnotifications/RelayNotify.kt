package expo.modules.t3agentnotifications

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.graphics.drawable.IconCompat
import java.security.KeyFactory
import java.security.KeyStore
import java.security.spec.PKCS8EncodedKeySpec
import java.security.spec.X509EncodedKeySpec
import java.util.Locale
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.KeyGenerator
import javax.crypto.Mac
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject

/**
 * K3 relay notifications (spec §13), opened natively from FCM data messages so delivery does not
 * depend on a running JS bridge. The envelope is HPKE (RFC 9180, DHKEM(X25519, HKDF-SHA256),
 * HKDF-SHA256, ChaCha20-Poly1305) sealed to this device's notification key `Nk`; layout and checks
 * follow packages/shared/src/notify/envelope.ts. Keys are wrapped with an Android Keystore key.
 */
object RelayNotify {
  private const val STORE = "k3relay-notify"
  private const val WRAP_ALIAS = "k3relay.notify.wrap"
  private const val CHANNEL = "agent-alerts"
  internal const val BOT_CHANNEL = "bot-alerts"
  private const val TAG = "k3relay-notify"

  /** 封筒を開けなかったときの汎用の通知。1 枚にまとめ、出ている間は鳴らし直さない。 */
  internal const val GENERIC_ID = 0x6b33
  private const val HEADER_BYTES = 9
  private const val ENC_BYTES = 32
  private const val MAX_AGE_MS = 24 * 60 * 60 * 1000L
  private const val FUTURE_SKEW_MS = 5 * 60 * 1000L
  private val BUCKETS = setOf(256, 512, 1024)
  private val KINDS =
    setOf("approval", "input", "completed", "failed", "test", "device", "activity")
  private val ACTIVITY_PHASES = setOf(
    "starting",
    "running",
    "waiting_for_approval",
    "waiting_for_input",
    "completed",
    "failed"
  )
  private const val ACTIVITY_MAX_ROWS = 6
  private val INFO = "k3relay-v1/notify".toByteArray()
  private val NAME = Regex("^k3relay\\.notify\\.[A-Za-z0-9._-]{1,96}$")

  // ── Key storage: what the app's NotificationKeyStore writes, wrapped with AES-GCM ──

  @Synchronized
  fun storeKey(context: Context, name: String, value: String) {
    require(NAME.matches(name)) { "Invalid notification key name." }
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, wrapKey())
    val sealed = cipher.iv + cipher.doFinal(value.toByteArray())
    prefs(context).edit().putString(name, Base64.encodeToString(sealed, Base64.NO_WRAP)).apply()
  }

  @Synchronized
  fun removeKey(context: Context, name: String) {
    prefs(context).edit().remove(name).apply()
  }

  /** 鍵があるか。端末で環境を外した（鍵を消した）ホストの封筒は、汎用の通知も出さずに捨てる。 */
  private fun hasKey(context: Context, name: String): Boolean = prefs(context).contains(name)

  private fun readKey(context: Context, name: String): String? = try {
    val sealed = prefs(context).getString(name, null)?.let { Base64.decode(it, Base64.NO_WRAP) }
    if (sealed == null || sealed.size < 13) {
      null
    } else {
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, wrapKey(), GCMParameterSpec(128, sealed, 0, 12))
      String(cipher.doFinal(sealed, 12, sealed.size - 12))
    }
  } catch (_: Exception) {
    null
  }

  private fun prefs(context: Context) = context.getSharedPreferences(STORE, Context.MODE_PRIVATE)

  private fun wrapKey(): SecretKey {
    val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (keyStore.getKey(WRAP_ALIAS, null) as? SecretKey)?.let { return it }
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    generator.init(
      KeyGenParameterSpec.Builder(
        WRAP_ALIAS,
        KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
      )
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .build()
    )
    return generator.generateKey()
  }

  // ── Receiving ──

  data class BotInfo(
    val id: String,
    val name: String,
    val icon: String? = null,
    val color: String? = null,
    val eyeColor: String? = null,
    val bodyColor: String? = null,
    val imageTag: String? = null,
    val emoji: String? = null,
    val monogram: String? = null
  )

  data class Opened(
    val id: String,
    val kind: String,
    val environmentId: String,
    val threadId: String?,
    val hostLabel: String?,
    val title: String? = null,
    val text: String? = null,
    val requestId: String? = null,
    val questionId: String? = null,
    val sentAt: Long = 0,
    /** 種類 `activity` のときだけある。 */
    val activity: RelayActivity? = null,
    /** Bot スレッドからの通知のときだけある。 */
    val bot: BotInfo? = null
  )

  /** ホスト 1 台ぶんの作業状況。行の段階は大事な順に並んでいる。 */
  data class RelayActivity(val active: Int, val attention: Int, val phases: List<String>)

  /** 封筒を受け取った結果。開けなければ汎用の通知を出し、捨てるものは何も出さない。 */
  sealed interface Received {
    data class Shown(val opened: Opened) : Received

    /** 鍵を消したホストからの封筒と、中身の読めない作業状況。 */
    data object Dropped : Received

    data object Unopened : Received
  }

  @Synchronized
  fun setScheme(context: Context, scheme: String) {
    prefs(context).edit().putString("scheme", scheme).apply()
  }

  @Synchronized
  @Suppress("ReturnCount") // 通知がオフ・捨てる・作業状況、の場合ごとに抜ける。
  fun receive(context: Context, envelope: String) {
    val scheme = prefs(context).getString("scheme", null) ?: "k3code"
    if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return
    val received = open(context, envelope, System.currentTimeMillis())
    if (received is Received.Dropped) return
    val opened = (received as? Received.Shown)?.opened
    if (opened != null) {
      // FCM may deliver a message twice; show each notification id once.
      val seen = prefs(context).getString("seen", null)?.split('\n').orEmpty()
      if (opened.id in seen) return
      prefs(context).edit().putString("seen", (seen.takeLast(63) + opened.id).joinToString("\n"))
        .apply()
      // 作業状況は通知として出さず、ホストごとの常時表示の通知を描き直す。
      // T3 Connect の経路と違い、Clerk の user_id は確かめない（封筒をこの端末の Nk で開けた）。
      if (opened.activity != null) {
        AgentNotifications.showRelayActivity(context, scheme, opened)
        return
      }
    }
    post(context, scheme, opened)
  }

  fun open(context: Context, text: String, now: Long): Received = try {
    openUnsafe(context, text, now)
  } catch (_: Exception) {
    Received.Unopened
  }

  private class KeyRecord(
    val env: String,
    val secret: ByteArray,
    val publicKey: ByteArray,
    val label: String?
  )

  private class ParsedEnvelope(
    val header: ByteArray,
    val keyId: String,
    val enc: ByteArray,
    val ciphertext: ByteArray
  )

  private fun openUnsafe(context: Context, text: String, now: Long): Received {
    // XDH and its key specs arrive in API 33; older devices get the plain notification.
    val parsed = if (Build.VERSION.SDK_INT >= 33) parseEnvelope(text) else null
    // 鍵を消したホストの封筒は捨てる（鍵はあるのに読めないときは、汎用の通知のまま）。
    if (parsed != null && !hasKey(context, "k3relay.notify.${parsed.keyId}")) {
      return Received.Dropped
    }
    val record = parsed?.let { readKeyRecord(context, it.keyId) }
    val padded = if (parsed != null && record != null) {
      Hpke.open(
        Hpke.KeyPair(record.secret, record.publicKey),
        Hpke.Envelope(parsed.enc, INFO, parsed.header, parsed.ciphertext)
      )
    } else {
      null
    }
    val payload = padded?.let(::unpadEnvelope)
    return when {
      record == null || payload == null -> Received.Unopened
      // 作業状況は通知にしない。先の版の形で読めなくても、汎用の通知を出さずに捨てる。
      payload.optString("kind") == "activity" &&
        parseActivity(payload.optJSONObject("activity")) == null -> Received.Dropped
      else -> parseOpened(payload, record, now)?.let { Received.Shown(it) } ?: Received.Unopened
    }
  }

  private fun parseEnvelope(text: String): ParsedEnvelope? {
    val envelope = base64url(text)
    val minSize = HEADER_BYTES + ENC_BYTES + 256 + 16
    val maxSize = HEADER_BYTES + ENC_BYTES + 1024 + 16
    val valid = envelope != null &&
      envelope.size in minSize..maxSize &&
      envelope[0] == 1.toByte()
    return if (!valid || envelope == null) {
      null
    } else {
      val header = envelope.copyOfRange(0, HEADER_BYTES)
      val keyId = header.copyOfRange(1, HEADER_BYTES).joinToString("") { "%02x".format(it) }
      ParsedEnvelope(
        header = header,
        keyId = keyId,
        enc = envelope.copyOfRange(HEADER_BYTES, HEADER_BYTES + ENC_BYTES),
        ciphertext = envelope.copyOfRange(HEADER_BYTES + ENC_BYTES, envelope.size)
      )
    }
  }

  private fun readKeyRecord(context: Context, keyId: String): KeyRecord? {
    val raw = readKey(context, "k3relay.notify.$keyId") ?: return null
    val json = JSONObject(raw)
    val secret = base64url(json.getString("sk"))
    val publicKey = base64url(json.getString("pk"))
    val valid = json.optInt("v") == 1 &&
      secret != null && secret.size == 32 &&
      publicKey != null && publicKey.size == 32
    return if (!valid || secret == null || publicKey == null) {
      null
    } else {
      KeyRecord(
        env = json.optString("env"),
        secret = secret,
        publicKey = publicKey,
        label = if (json.isNull("label")) null else json.optString("label")
      )
    }
  }

  private fun unpadEnvelope(padded: ByteArray): JSONObject? {
    val length = if (padded.size in BUCKETS) {
      ((padded[0].toInt() and 0xff) shl 8) or (padded[1].toInt() and 0xff)
    } else {
      -1
    }
    val validPadding = length >= 0 &&
      length + 2 <= padded.size &&
      (2 + length until padded.size).all { padded[it] == 0.toByte() }
    return if (validPadding) {
      JSONObject(String(padded, 2, length, Charsets.UTF_8))
    } else {
      null
    }
  }

  private fun parseOpened(payload: JSONObject, record: KeyRecord, now: Long): Opened? {
    val kind = payload.optString("kind")
    val environmentId = payload.optString("env")
    val ts = payload.optLong("ts", -1)
    val id = payload.optString("id")
    val activity =
      if (kind == "activity") parseActivity(payload.optJSONObject("activity")) else null
    val bot = if (kind != "activity") parseBot(payload.optJSONObject("bot")) else null
    val valid = payload.optInt("v") == 1 &&
      kind in KINDS &&
      (kind != "activity" || activity != null) &&
      environmentId == record.env &&
      id.length == 22 &&
      ts in (now - MAX_AGE_MS)..(now + FUTURE_SKEW_MS)
    return if (valid) {
      Opened(
        id = id,
        kind = kind,
        environmentId = environmentId,
        threadId = payload.optString("thread").takeIf { it.isNotEmpty() },
        hostLabel = record.label,
        title = payload.optString("title").takeIf { it.isNotEmpty() },
        text = payload.optString("text").takeIf { it.isNotEmpty() },
        requestId = payload.optString("requestId").takeIf { it.isNotEmpty() },
        questionId = payload.optString("questionId").takeIf { it.isNotEmpty() },
        sentAt = ts,
        activity = activity,
        bot = bot
      )
    } else {
      null
    }
  }

  @Suppress("ReturnCount")
  internal fun parseBot(json: JSONObject?): BotInfo? {
    if (json == null) return null
    val id = json.optString("id").takeIf { it.isNotBlank() } ?: return null
    val name = json.optString("name").takeIf { it.isNotBlank() } ?: return null
    return BotInfo(
      id = id,
      name = name,
      icon = json.optString("icon").takeIf { it.isNotBlank() },
      color = json.optString("color").takeIf { it.isNotBlank() },
      eyeColor = json.optString("eyeColor").takeIf { it.isNotBlank() },
      bodyColor = json.optString("bodyColor").takeIf { it.isNotBlank() },
      imageTag = json.optString("imageTag").takeIf { it.isNotBlank() },
      emoji = json.optString("emoji").takeIf { it.isNotBlank() },
      monogram = json.optString("monogram").takeIf { it.isNotBlank() }
    )
  }

  @Suppress("ReturnCount") // 形の崩れた欄ごとに null を返す。
  internal fun parseActivity(json: JSONObject?): RelayActivity? {
    if (json == null) return null
    val rows = json.optJSONArray("rows") ?: return null
    val active = json.optInt("active", -1)
    val attention = json.optInt("attention", -1)
    if (active < 0 || attention < 0 || rows.length() > ACTIVITY_MAX_ROWS) return null
    val phases = (0 until rows.length()).map { rows.optJSONObject(it)?.optString("phase") }
    return if (phases.all { it in ACTIVITY_PHASES }) {
      RelayActivity(active, attention, phases.filterNotNull())
    } else {
      null
    }
  }

  private fun resolveTitleAndSubText(opened: Opened?): Pair<String, String?> {
    val hasTitle = !opened?.title.isNullOrBlank()
    val hasHost = !opened?.hostLabel.isNullOrBlank()
    val title = opened?.title?.takeIf { it.isNotBlank() } ?: opened?.hostLabel ?: "K3 Code"
    val subText = if (hasTitle && hasHost) opened?.hostLabel else null
    return title to subText
  }

  private fun buildContentIntent(
    context: Context,
    scheme: String,
    path: String,
    id: Int
  ): PendingIntent? {
    val intent = context.packageManager.getLaunchIntentForPackage(context.packageName)
      ?.setAction(Intent.ACTION_VIEW)?.setData(Uri.parse("$scheme:/$path"))
      ?.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
      ?: return null
    return PendingIntent.getActivity(
      context,
      id,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
  }

  private fun maybeAddInlineReply(
    builder: NotificationCompat.Builder,
    context: Context,
    opened: Opened?,
    id: Int
  ) {
    val threadId = opened?.threadId ?: return
    if (opened.kind != "completed" &&
      (opened.kind != "input" || opened.requestId.isNullOrBlank())
    ) {
      return
    }
    builder.addAction(
      AgentNotifications.buildInlineReplyAction(
        context = context,
        environmentId = opened.environmentId,
        threadId = threadId,
        requestId = opened.requestId,
        questionId = opened.questionId,
        kind = opened.kind,
        notificationTag = TAG,
        notificationId = id
      )
    )
  }

  @Suppress("CyclomaticComplexMethod")
  internal fun post(context: Context, scheme: String, opened: Opened?) {
    val threadId = opened?.threadId
    val path = if (threadId != null) {
      "/threads/${Uri.encode(opened.environmentId)}/${Uri.encode(threadId)}"
    } else {
      "/"
    }
    // Suppress notifications for the thread currently open on screen in foreground.
    if (threadId != null && AgentNotifications.isThreadOnScreen(path)) {
      return
    }
    val manager = context.getSystemService(NotificationManager::class.java)
    val bot = opened?.bot
    val channelId = if (bot != null) BOT_CHANNEL else CHANNEL
    if (Build.VERSION.SDK_INT >= 26) {
      if (bot != null) {
        manager.createNotificationChannel(
          NotificationChannel(
            BOT_CHANNEL,
            RelayNotifyText.botChannelName(),
            NotificationManager.IMPORTANCE_HIGH
          )
        )
      } else {
        manager.createNotificationChannel(
          NotificationChannel(CHANNEL, "Agent alerts", NotificationManager.IMPORTANCE_HIGH)
        )
      }
    }
    val statusText = RelayNotifyText.body(opened?.kind ?: "")
    val detailText = opened?.text?.takeIf { it.isNotBlank() }
    // 開けない封筒には作業状況も混ざるので、汎用の通知は 1 枚だけにして、出ている間は鳴らさない
    // （最初の 1 枚と、閉じたあとの次の 1 枚は鳴る）。
    val id = opened?.id?.hashCode() ?: GENERIC_ID
    val builder = if (bot != null && opened != null) {
      buildBotNotification(context, opened, bot, statusText, detailText)
    } else {
      val (title, subText) = resolveTitleAndSubText(opened)
      val body = if (detailText != null) "$statusText\n$detailText" else statusText
      NotificationCompat.Builder(context, channelId)
        .setSmallIcon(R.drawable.agent_activity_mark)
        .setContentTitle(title)
        .setContentText(body)
        .setStyle(NotificationCompat.BigTextStyle().bigText(body))
        .setPriority(NotificationCompat.PRIORITY_HIGH)
        .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        .setAutoCancel(true)
        .setOnlyAlertOnce(opened == null)
        .apply {
          if (subText != null) setSubText(subText)
        }
    }
    if (threadId != null) {
      builder.addExtras(Bundle().apply { putString(AgentNotifications.EXTRA_THREAD_PATH, path) })
    }
    buildContentIntent(context, scheme, path, id)?.let(builder::setContentIntent)
    maybeAddInlineReply(builder, context, opened, id)
    manager.notify(TAG, id, builder.build())
  }

  private fun buildBotNotification(
    context: Context,
    opened: Opened,
    bot: BotInfo,
    statusText: String,
    detailText: String?
  ): NotificationCompat.Builder {
    val avatar = BotNotificationIcon.renderAvatar(context, opened.environmentId, bot)
    val accentColor = BotNotificationIcon.accentColor(bot)
    val threadTitle = opened.title?.takeIf { it.isNotBlank() && it != bot.name }
    val messageBody = if (opened.kind == "completed" && detailText != null) {
      detailText
    } else if (detailText != null) {
      "$statusText\n$detailText"
    } else {
      statusText
    }
    val botPerson = Person.Builder()
      .setKey("bot:${opened.environmentId}:${bot.id}")
      .setName(bot.name)
      .setIcon(IconCompat.createWithBitmap(avatar))
      .setBot(true)
      .build()
    val mePerson = Person.Builder()
      .setKey("user:me")
      .setName("Me")
      .build()
    val timestamp = if (opened.sentAt > 0L) opened.sentAt else System.currentTimeMillis()
    val messagingStyle = NotificationCompat.MessagingStyle(mePerson)
      .addMessage(messageBody, timestamp, botPerson)
    if (threadTitle != null) {
      messagingStyle.setConversationTitle(threadTitle)
      messagingStyle.setGroupConversation(true)
    }
    val subText = opened.hostLabel?.takeIf { it.isNotBlank() }
    return NotificationCompat.Builder(context, BOT_CHANNEL)
      .setSmallIcon(R.drawable.bot_notification_mark)
      .setLargeIcon(avatar)
      .setColor(accentColor)
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setContentTitle(bot.name)
      .setContentText(messageBody)
      .setStyle(messagingStyle)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setAutoCancel(true)
      .setOnlyAlertOnce(false)
      .apply {
        if (subText != null) setSubText(subText)
      }
  }

  private fun base64url(text: String): ByteArray? {
    if (!Regex("^[A-Za-z0-9_-]*$").matches(text)) return null
    return try {
      Base64.decode(text, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
    } catch (_: IllegalArgumentException) {
      null
    }
  }
}

/** Base-mode HPKE open for the one suite the host uses. */
internal object Hpke {
  internal class KeyPair(val secretKey: ByteArray, val publicKey: ByteArray)

  internal class Envelope(
    val enc: ByteArray,
    val info: ByteArray,
    val aad: ByteArray,
    val ciphertext: ByteArray
  )

  private const val KEM_ID = 0x0020
  private const val KDF_ID = 0x0001
  private const val AEAD_ID = 0x0003
  private val V1 = "HPKE-v1".toByteArray()
  private val KEM_SUITE = "KEM".toByteArray() + i2osp(KEM_ID, 2)
  private val SUITE = "HPKE".toByteArray() + i2osp(KEM_ID, 2) + i2osp(KDF_ID, 2) +
    i2osp(AEAD_ID, 2)

  fun open(keys: KeyPair, envelope: Envelope): ByteArray? {
    val dh = x25519(keys.secretKey, envelope.enc)?.takeUnless { bytes ->
      bytes.all { it == 0.toByte() }
    }
    return dh?.let { decrypt(keys.publicKey, envelope, it) }
  }

  private fun decrypt(publicKey: ByteArray, envelope: Envelope, dh: ByteArray): ByteArray? {
    val eaePrk = labeledExtract(KEM_SUITE, ByteArray(0), "eae_prk", dh)
    val shared = labeledExpand(
      KEM_SUITE,
      eaePrk,
      "shared_secret",
      envelope.enc + publicKey,
      32
    )
    val context = byteArrayOf(0) +
      labeledExtract(SUITE, ByteArray(0), "psk_id_hash", ByteArray(0)) +
      labeledExtract(SUITE, ByteArray(0), "info_hash", envelope.info)
    val secret = labeledExtract(SUITE, shared, "secret", ByteArray(0))
    val key = labeledExpand(SUITE, secret, "key", context, 32)
    // Sequence 0: the nonce is the base nonce itself.
    val nonce = labeledExpand(SUITE, secret, "base_nonce", context, 12)
    return try {
      val cipher = try {
        Cipher.getInstance("ChaCha20/Poly1305/NoPadding")
      } catch (_: Exception) {
        Cipher.getInstance("ChaCha20-Poly1305")
      }
      cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "ChaCha20"), IvParameterSpec(nonce))
      cipher.updateAAD(envelope.aad)
      cipher.doFinal(envelope.ciphertext)
    } catch (_: Exception) {
      null
    }
  }

  // Android's Conscrypt XDH factory rejects XECPrivateKeySpec and XECPublicKeySpec ("Must use
  // XECPrivateKeySpec, PKCS8EncodedKeySpec or Raw EncodedKeySpec; was ...XECPrivateKeySpec"), so the
  // keys go in as the standard PKCS#8 and X.509 encodings of a raw X25519 key (RFC 8410).
  private val X25519_PKCS8_PREFIX = byteArrayOf(
    0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x6e, 0x04, 0x22, 0x04, 0x20
  )
  private val X25519_X509_PREFIX = byteArrayOf(
    0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x6e, 0x03, 0x21, 0x00
  )

  private fun x25519(scalar: ByteArray, uCoordinate: ByteArray): ByteArray? {
    val supported = Build.VERSION.SDK_INT >= 33 && scalar.size == 32 && uCoordinate.size == 32
    return if (supported) agree(scalar, uCoordinate) else null
  }

  private fun agree(scalar: ByteArray, uCoordinate: ByteArray): ByteArray {
    val factory = KeyFactory.getInstance("XDH")
    val privateKey = factory.generatePrivate(PKCS8EncodedKeySpec(X25519_PKCS8_PREFIX + scalar))
    // RFC 7748: the u-coordinate is little-endian, and its top bit is ignored.
    val u = uCoordinate.copyOf().also { it[31] = (it[31].toInt() and 0x7f).toByte() }
    val publicKey = factory.generatePublic(X509EncodedKeySpec(X25519_X509_PREFIX + u))
    val agreement = KeyAgreement.getInstance("XDH")
    agreement.init(privateKey)
    agreement.doPhase(publicKey, true)
    return agreement.generateSecret()
  }

  private fun labeledExtract(suite: ByteArray, salt: ByteArray, label: String, ikm: ByteArray) =
    hmac(if (salt.isEmpty()) ByteArray(32) else salt, V1 + suite + label.toByteArray() + ikm)

  private fun labeledExpand(
    suite: ByteArray,
    prk: ByteArray,
    label: String,
    info: ByteArray,
    length: Int
  ): ByteArray {
    val labeledInfo = i2osp(length, 2) + V1 + suite + label.toByteArray() + info
    var block = ByteArray(0)
    var output = ByteArray(0)
    var counter = 1
    while (output.size < length) {
      block = hmac(prk, block + labeledInfo + byteArrayOf(counter.toByte()))
      output += block
      counter += 1
    }
    return output.copyOf(length)
  }

  private fun hmac(key: ByteArray, data: ByteArray): ByteArray {
    val mac = Mac.getInstance("HmacSHA256")
    mac.init(SecretKeySpec(key, "HmacSHA256"))
    return mac.doFinal(data)
  }

  private fun i2osp(value: Int, length: Int): ByteArray =
    ByteArray(length) { index -> (value shr (8 * (length - 1 - index))).toByte() }
}

/**
 * 作業状況のカードの文言（アプリの 10 言語）。封筒には件数しかないので、ここで文にする。
 * `%d` に件数が入る。複数形を持たない書き方にしている言語もある。
 */
internal object RelayActivityText {
  data class Strings(
    val working: String,
    val needsYouOne: String,
    val needYou: String,
    val settings: String,
    val dismiss: String,
    val open: String,
    val reply: String,
    val replyQueued: String
  )

  private val TABLE =
    mapOf(
      "en" to
        Strings(
          "%d working",
          "1 needs you",
          "%d need you",
          "Settings",
          "Dismiss",
          "Open",
          "Reply",
          "Reply queued",
        ),
      "ja" to
        Strings(
          "作業中 %d 件",
          "対応待ち 1 件",
          "対応待ち %d 件",
          "設定",
          "閉じる",
          "開く",
          "返信",
          "返信を送信待ち",
        ),
      "de" to
        Strings(
          "%d in Arbeit",
          "1 wartet auf dich",
          "%d warten auf dich",
          "Einstellungen",
          "Schließen",
          "Öffnen",
          "Antworten",
          "Antwort wartet auf Versand"
        ),
      "es" to
        Strings(
          "%d en curso",
          "1 te necesita",
          "%d te necesitan",
          "Ajustes",
          "Cerrar",
          "Abrir",
          "Responder",
          "Respuesta en cola",
        ),
      "fr" to
        Strings(
          "%d en cours",
          "1 attend votre action",
          "%d attendent votre action",
          "Réglages",
          "Fermer",
          "Ouvrir",
          "Répondre",
          "Réponse en attente d’envoi"
        ),
      "ko" to Strings("작업 중 %d개", "응답 대기 1개", "응답 대기 %d개", "설정", "닫기", "열기", "답장", "답장 전송 대기 중"),
      "pt" to
        Strings(
          "%d em andamento",
          "1 precisa de você",
          "%d precisam de você",
          "Configurações",
          "Fechar",
          "Abrir",
          "Responder",
          "Resposta na fila"
        ),
      "ru" to
        Strings(
          "В работе: %d",
          "Ждёт вас: 1",
          "Ждут вас: %d",
          "Настройки",
          "Закрыть",
          "Открыть",
          "Ответить",
          "Ответ в очереди",
        ),
      "sv" to
        Strings(
          "%d pågår",
          "1 behöver dig",
          "%d behöver dig",
          "Inställningar",
          "Stäng",
          "Öppna",
          "Svara",
          "Svar i kö"
        ),
      "zh" to Strings("%d 个进行中", "1 个需要你处理", "%d 个需要你处理", "设置", "关闭", "打开", "回复", "回复等待发送"),
    )

  fun current(): Strings = TABLE[Locale.getDefault().language] ?: TABLE.getValue("en")
}

/** The notification text, in the app's languages. The envelope carries only a kind. */
internal object RelayNotifyText {
  private val TABLE =
    mapOf(
      "en" to
        listOf(
          "Approval needed",
          "Input needed",
          "Task completed",
          "The agent run failed",
          "Test notification",
          "A device was added by introduction",
          "New activity",
        ),
      "ja" to
        listOf(
          "承認が必要です",
          "入力が必要です",
          "タスクが完了しました",
          "エージェントの実行に失敗しました",
          "テスト通知",
          "紹介で端末が追加されました",
          "新しいアクティビティ",
        ),
      "de" to
        listOf(
          "Freigabe erforderlich",
          "Eingabe erforderlich",
          "Aufgabe abgeschlossen",
          "Der Agentenlauf ist fehlgeschlagen",
          "Testbenachrichtigung",
          "Ein Gerät wurde per Empfehlung hinzugefügt",
          "Neue Aktivität",
        ),
      "es" to
        listOf(
          "Se necesita aprobación",
          "Se necesita tu respuesta",
          "Tarea completada",
          "La ejecución del agente falló",
          "Notificación de prueba",
          "Se añadió un dispositivo por presentación",
          "Nueva actividad",
        ),
      "fr" to
        listOf(
          "Approbation requise",
          "Réponse requise",
          "Tâche terminée",
          "L’exécution de l’agent a échoué",
          "Notification de test",
          "Un appareil a été ajouté par présentation",
          "Nouvelle activité",
        ),
      "ko" to
        listOf(
          "승인이 필요합니다",
          "입력이 필요합니다",
          "작업이 완료되었습니다",
          "에이전트 실행에 실패했습니다",
          "테스트 알림",
          "소개로 기기가 추가되었습니다",
          "새 활동",
        ),
      "pt" to
        listOf(
          "Aprovação necessária",
          "Resposta necessária",
          "Tarefa concluída",
          "A execução do agente falhou",
          "Notificação de teste",
          "Um dispositivo foi adicionado por apresentação",
          "Nova atividade",
        ),
      "ru" to
        listOf(
          "Требуется одобрение",
          "Требуется ваш ответ",
          "Задача выполнена",
          "Запуск агента завершился ошибкой",
          "Тестовое уведомление",
          "Устройство добавлено по приглашению",
          "Новая активность",
        ),
      "sv" to
        listOf(
          "Godkännande krävs",
          "Svar krävs",
          "Uppgiften är klar",
          "Agentkörningen misslyckades",
          "Testavisering",
          "En enhet lades till via introduktion",
          "Ny aktivitet",
        ),
      "zh" to
        listOf(
          "需要批准",
          "需要你的输入",
          "任务已完成",
          "智能体运行失败",
          "测试通知",
          "已通过引荐添加设备",
          "新动态",
        ),
    )
  private val KINDS = listOf("approval", "input", "completed", "failed", "test", "device")

  private val BOT_CHANNEL_NAMES = mapOf(
    "en" to "Bot notifications",
    "ja" to "ボット通知",
    "de" to "Bot-Benachrichtigungen",
    "es" to "Notificaciones de bots",
    "fr" to "Notifications des bots",
    "ko" to "봇 알림",
    "pt" to "Notificações de bots",
    "ru" to "Уведомления ботов",
    "sv" to "Botaviseringar",
    "zh" to "机器人通知",
  )

  fun botChannelName(): String =
    BOT_CHANNEL_NAMES[Locale.getDefault().language] ?: BOT_CHANNEL_NAMES.getValue("en")

  fun body(kind: String): String {
    val strings = TABLE[Locale.getDefault().language] ?: TABLE.getValue("en")
    val index = KINDS.indexOf(kind)
    return strings[if (index >= 0) index else strings.size - 1]
  }
}
