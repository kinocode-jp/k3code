package expo.modules.t3agentnotifications

import android.app.Notification
import android.content.Context
import android.util.Base64
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.Locale

/** K3 Relay の作業状況（種類 `activity`）を、ホストごとの常時表示の通知に描く。 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [26, 33, 36], manifest = Config.NONE)
class RelayActivityTest : AgentNotificationsFixture() {
  private fun opened(
    env: String,
    active: Int,
    attention: Int = 0,
    sentAt: Long = System.currentTimeMillis(),
    label: String? = "Studio Mac"
  ) = RelayNotify.Opened(
    id = "x".repeat(22),
    kind = "activity",
    environmentId = env,
    threadId = "thread-1",
    hostLabel = label,
    sentAt = sentAt,
    activity = RelayNotify.RelayActivity(
      active,
      attention,
      List(active) { "running" }.let { if (attention > 0) listOf("waiting_for_input") + it else it }
    )
  )

  private fun relayCards() =
    manager.activeNotifications.filter { it.tag == AgentNotifications.RELAY_ACTIVITY_TAG }

  @Test
  fun eachHostHasItsOwnCardAndItClearsWhenWorkEnds() {
    AgentNotifications.showRelayActivity(context, "k3code", opened("env-a", 2))
    AgentNotifications.showRelayActivity(context, "k3code", opened("env-b", 0, attention = 1))
    assertEquals(2, relayCards().size)
    val card = relayCards().single { it.id == AgentNotifications.relayActivityId("env-a") }
    assertEquals("Studio Mac", card.notification.extras.getCharSequence(Notification.EXTRA_TITLE))
    assertEquals(
      "2 working",
      card.notification.extras.getCharSequence(Notification.EXTRA_TEXT).toString()
    )
    assertTrue(card.notification.actions.any { it.title == "Settings" })

    AgentNotifications.showRelayActivity(context, "k3code", opened("env-a", 0))
    assertEquals(
      listOf(AgentNotifications.relayActivityId("env-b")),
      relayCards().map { it.id }
    )
    // T3 Connect のカードの消去は、K3 Relay のカードを巻き込まない。
    assertTrue(manager.activeNotifications.none { it.tag == "t3-agent-activity" })
  }

  @Test
  fun turningActivityOffOnTheDeviceRemovesEveryHostCardAndKeepsThemAway() {
    AgentNotifications.showRelayActivity(context, "k3code", opened("env-a", 1))
    AgentNotifications.showRelayActivity(context, "k3code", opened("env-b", 1))
    AgentNotifications.setRelayActivityEnabled(context, false)
    assertTrue(relayCards().isEmpty())
    // ホストが変更を知る前に届いたものも描かない。
    AgentNotifications.showRelayActivity(context, "k3code", opened("env-a", 2))
    assertTrue(relayCards().isEmpty())

    AgentNotifications.setRelayActivityEnabled(context, true)
    AgentNotifications.showRelayActivity(context, "k3code", opened("env-a", 2))
    assertEquals(1, relayCards().size)
  }

  @Test
  fun theCardTextFollowsTheDeviceLanguage() {
    val previous = Locale.getDefault()
    try {
      Locale.setDefault(Locale.JAPANESE)
      AgentNotifications.showRelayActivity(context, "k3code", opened("env-a", 2, attention = 1))
      val card = relayCards().single()
      assertEquals(
        "対応待ち 1 件 · 作業中 2 件",
        card.notification.extras.getCharSequence(Notification.EXTRA_TEXT).toString()
      )
      assertTrue(card.notification.actions.any { it.title == "設定" })
    } finally {
      Locale.setDefault(previous)
    }
  }

  @Test
  fun anOlderStateArrivingLateDoesNotReplaceANewerOne() {
    val now = System.currentTimeMillis()
    AgentNotifications.showRelayActivity(context, "k3code", opened("env-a", 0, sentAt = now))
    AgentNotifications.showRelayActivity(context, "k3code", opened("env-a", 3, sentAt = now - 1))
    assertTrue(relayCards().isEmpty())
  }

  @Test
  fun aDismissedCardStaysAwayUntilNewWorkStarts() {
    val now = System.currentTimeMillis()
    AgentNotifications.showRelayActivity(context, "k3code", opened("env-a", 1, sentAt = now))
    AgentNotifications.dismissRelay(context, "env-a")
    AgentNotifications.showRelayActivity(context, "k3code", opened("env-a", 2, sentAt = now + 1))
    assertTrue(relayCards().isEmpty())
    AgentNotifications.showRelayActivity(context, "k3code", opened("env-a", 0, sentAt = now + 2))
    AgentNotifications.showRelayActivity(context, "k3code", opened("env-a", 1, sentAt = now + 3))
    assertEquals(1, relayCards().size)
  }

  @Test
  fun onlyWellFormedActivityIsAccepted() {
    val good = JSONObject(
      """{"active":1,"attention":0,"rows":[{"thread":"t","phase":"running"}]}"""
    )
    assertEquals(
      RelayNotify.RelayActivity(1, 0, listOf("running")),
      RelayNotify.parseActivity(good)
    )
    val sevenRows = List(7) { """{"phase":"running"}""" }.joinToString(",")
    for (bad in listOf(
      """{"active":1,"attention":0,"rows":[{"thread":"t","phase":"stale"}]}""",
      """{"active":-1,"attention":0,"rows":[]}""",
      """{"active":1,"attention":0}""",
      """{"active":7,"attention":0,"rows":[$sevenRows]}"""
    )) {
      assertNull(bad, RelayNotify.parseActivity(JSONObject(bad)))
    }
  }

  @Test
  @Config(sdk = [33])
  fun anEnvelopeForARemovedKeyIsDroppedButAnUnreadableKeyStillAlerts() {
    val keyId = ByteArray(8) { it.toByte() }
    val keyName = "k3relay.notify." + keyId.joinToString("") { "%02x".format(it) }
    val envelope = byteArrayOf(1) + keyId + ByteArray(32 + 256 + 16)
    val text = Base64.encodeToString(
      envelope,
      Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP
    )
    val now = System.currentTimeMillis()
    // 端末で環境を外すと鍵を消す。そのホストからの封筒には、汎用の通知も出さない。
    assertEquals(RelayNotify.Received.Dropped, RelayNotify.open(context, text, now))
    // 鍵はあるのに読めない（Keystore の不具合など）ときは、今まで通り汎用の通知にする。
    context.getSharedPreferences("k3relay-notify", Context.MODE_PRIVATE).edit()
      .putString(keyName, "broken").commit()
    assertEquals(RelayNotify.Received.Unopened, RelayNotify.open(context, text, now))
  }
}
