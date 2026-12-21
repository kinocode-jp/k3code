import CryptoKit
import Foundation
import Intents
import Security
import UserNotifications
import WidgetKit

/// Opens K3 relay notifications on the device (spec §13). The relay and APNs carry an envelope
/// sealed to this device's notification key `Nk`; this extension opens it with the key the app
/// keeps in the shared keychain group and replaces the placeholder text. Layout and checks follow
/// packages/shared/src/notify/envelope.ts (infra/k3-relay/docs/NOTIFICATIONS.md).
final class NotificationService: UNNotificationServiceExtension {
  private var contentHandler: ((UNNotificationContent) -> Void)?
  private var bestAttempt: UNNotificationContent?

  override func didReceive(
    _ request: UNNotificationRequest,
    withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
  ) {
    self.contentHandler = contentHandler
    guard let content = request.content.mutableCopy() as? UNMutableNotificationContent else {
      contentHandler(request.content)
      return
    }
    bestAttempt = content
    let received = (request.content.userInfo["k3"] as? String).map {
      K3RelayEnvelope.open($0, now: Date())
    }
    var opened: K3RelayOpened?
    if case .opened(let value)? = received { opened = value }
    // 作業状況は通知として出さず、ウィジェットに渡す。鍵を消したホスト（端末で環境を外した）の
    // 封筒と、中身の読めない作業状況は捨てる。中身の無い通知は表示されない
    // （届いたときの扱いは iOS 次第なので、出たとしても音も点灯もない passive にする）。
    let activity = opened?.activity
    if let opened, let activity {
      K3RelayActivityStore.record(opened: opened, activity: activity, now: Date())
    }
    if activity != nil || received == .dropped {
      let silent = UNMutableNotificationContent()
      silent.interruptionLevel = .passive
      silent.relevanceScore = 0
      bestAttempt = silent
      contentHandler(silent)
      return
    }
    if let opened {
      let statusLine = K3RelayText.body(for: opened.kind)
      let trimmedText = opened.text?.trimmingCharacters(in: .whitespacesAndNewlines)
      let hasText = trimmedText?.isEmpty == false
      if let bot = opened.bot {
        content.title = bot.name
        let threadTitle = opened.title?.trimmingCharacters(in: .whitespacesAndNewlines)
        let distinctThreadTitle =
          (threadTitle?.isEmpty == false && threadTitle != bot.name) ? threadTitle : nil
        if let distinctThreadTitle {
          content.subtitle = distinctThreadTitle
        } else if let host = opened.hostLabel, !host.isEmpty {
          content.subtitle = host
        }
        if opened.kind == "completed", let trimmedText, hasText {
          content.body = trimmedText
        } else if let trimmedText, hasText {
          content.body = "\(statusLine)\n\(trimmedText)"
        } else {
          content.body = statusLine
        }
      } else {
        if let title = opened.title, !title.isEmpty {
          content.title = title
          if let host = opened.hostLabel, !host.isEmpty {
            content.subtitle = host
          }
        } else {
          content.title = opened.hostLabel ?? "K3 Code"
        }
        if let trimmedText, hasText {
          content.body = "\(statusLine)\n\(trimmedText)"
        } else {
          content.body = statusLine
        }
      }
      content.threadIdentifier = opened.threadId ?? opened.environmentId
      if opened.threadId != nil && (opened.kind == "completed" ||
          (opened.kind == "input" && opened.requestId?.isEmpty == false)) {
        content.categoryIdentifier = "agent_input_reply"
      }
      var userInfo = request.content.userInfo
      userInfo.removeValue(forKey: "k3")
      userInfo["environmentId"] = opened.environmentId
      if let threadId = opened.threadId { userInfo["threadId"] = threadId }
      // expo-notifications reads a remote notification's data from "body".
      var data: [String: Any] = ["environmentId": opened.environmentId, "k3Kind": opened.kind]
      if let threadId = opened.threadId { data["threadId"] = threadId }
      if let requestId = opened.requestId { data["requestId"] = requestId }
      if let questionId = opened.questionId { data["questionId"] = questionId }
      if let bot = opened.bot { data["botId"] = bot.id }
      userInfo["body"] = data
      content.userInfo = userInfo

      if let bot = opened.bot {
        let updated = applyBotPresentation(content: content, opened: opened, bot: bot)
        bestAttempt = updated
        contentHandler(updated)
        return
      }
    } else if request.content.userInfo["k3"] != nil {
      content.title = "K3 Code"
      content.body = K3RelayText.body(for: "")
      content.threadIdentifier = "k3relay-unopened"
      // 開けない封筒には作業状況も混ざる。続けて届く間は、音も点灯もない passive にする
      // （しばらく途切れたあとの最初の 1 通は、今まで通り鳴る）。
      if K3RelayGenericAlert.recentlyAlerted(now: Date()) {
        content.sound = nil
        content.interruptionLevel = .passive
      }
    }
    contentHandler(content)
  }

  override func serviceExtensionTimeWillExpire() {
    if let contentHandler, let bestAttempt { contentHandler(bestAttempt) }
  }

  /// Renders a bot notification with Communication Notifications (large circular bot avatar +
  /// app icon badge), falling back to a notification image attachment if intent update fails.
  private func applyBotPresentation(
    content: UNMutableNotificationContent,
    opened: K3RelayOpened,
    bot: K3RelayBot
  ) -> UNNotificationContent {
    let pngData = BotNotificationIcon.renderPngData(environmentId: opened.environmentId, bot: bot)
    let senderId = "bot:\(opened.environmentId):\(bot.id)"
    let avatar = pngData.map { INImage(imageData: $0) }
    let sender = INPerson(
      personHandle: INPersonHandle(value: senderId, type: .unknown),
      nameComponents: nil,
      displayName: bot.name,
      image: avatar,
      contactIdentifier: nil,
      customIdentifier: senderId,
      isMe: false,
      suggestionType: .none
    )
    let threadTitle = opened.title?.trimmingCharacters(in: .whitespacesAndNewlines)
    let groupName: INSpeakableString? =
      (threadTitle?.isEmpty == false && threadTitle != bot.name)
      ? INSpeakableString(spokenPhrase: threadTitle!)
      : nil
    let intent = INSendMessageIntent(
      recipients: nil,
      outgoingMessageType: .outgoingMessageText,
      content: content.body,
      speakableGroupName: groupName,
      conversationIdentifier: opened.threadId ?? senderId,
      serviceName: "K3 Code",
      sender: sender,
      attachments: nil
    )
    let interaction = INInteraction(intent: intent, response: nil)
    interaction.direction = .incoming
    interaction.donate(completion: nil)
    if let updated = try? content.updating(from: intent) {
      return updated
    }
    if let pngData,
      let attachment = makeBotIconAttachment(pngData: pngData, identifier: "bot-\(bot.id)")
    {
      content.attachments = [attachment]
    }
    return content
  }

  private func makeBotIconAttachment(pngData: Data, identifier: String) -> UNNotificationAttachment? {
    let fileUrl = FileManager.default.temporaryDirectory
      .appendingPathComponent("\(identifier)-\(UUID().uuidString).png")
    do {
      try pngData.write(to: fileUrl, options: [.atomic])
      return try UNNotificationAttachment(identifier: identifier, url: fileUrl, options: nil)
    } catch {
      return nil
    }
  }
}

/// 封筒を開けられなかった汎用の通知を、最後に出した時刻。再起動から最初のロック解除までの間も
/// 読み書きできるよう、保護なしのファイル（中身は時刻だけ）に置く。
enum K3RelayGenericAlert {
  private static let window: TimeInterval = 10 * 60
  private static let fileName = "k3relay-generic-alert"

  static func recentlyAlerted(now: Date) -> Bool {
    guard let group = Bundle.main.object(forInfoDictionaryKey: "K3RelayAppGroup") as? String,
      let container = FileManager.default.containerURL(
        forSecurityApplicationGroupIdentifier: group)
    else { return false }
    let url = container.appendingPathComponent(fileName)
    let previous = (try? String(contentsOf: url, encoding: .utf8)).flatMap(Double.init)
    try? Data(String(now.timeIntervalSince1970).utf8).write(to: url, options: [.noFileProtection])
    guard let previous else { return false }
    let elapsed = now.timeIntervalSince1970 - previous
    return elapsed >= 0 && elapsed < window
  }
}

/// 封筒を受け取った結果。開けなければ汎用の通知を出し、捨てるものは何も出さない。
enum K3RelayReceived: Equatable {
  case opened(K3RelayOpened)
  /// 鍵を消したホストからの封筒と、中身の読めない作業状況。
  case dropped
  case unopened
}

struct K3RelayBot: Equatable {
  let id: String
  let name: String
  let icon: String?
  let color: String?
  let eyeColor: String?
  let bodyColor: String?
  let imageTag: String?
  let emoji: String?
  let monogram: String?
}

struct K3RelayOpened: Equatable {
  let kind: String
  let environmentId: String
  let threadId: String?
  let hostLabel: String?
  let title: String?
  let text: String?
  let requestId: String?
  let questionId: String?
  let sentAt: Double
  /** 種類 `activity` のときだけある。 */
  let activity: K3RelayActivity?
  /** Bot スレッドからの通知のときだけある。 */
  let bot: K3RelayBot?
}

/// ホスト 1 台ぶんの作業状況。行の段階は大事な順に並んでいる。
struct K3RelayActivity: Equatable {
  let active: Int
  let attention: Int
  let phases: [String]
}

enum K3RelayEnvelope {
  private static let version: UInt8 = 1
  private static let headerBytes = 9
  private static let encBytes = 32
  private static let buckets: Set<Int> = [256, 512, 1024]
  private static let maxAge: TimeInterval = 24 * 60 * 60
  private static let futureSkew: TimeInterval = 5 * 60
  private static let kinds: Set<String> = [
    "approval", "input", "completed", "failed", "test", "device", "activity",
  ]
  private static let activityPhases: Set<String> = [
    "starting", "running", "waiting_for_approval", "waiting_for_input", "completed", "failed",
  ]
  private static let activityMaxRows = 6
  private static let info = Data("k3relay-v1/notify".utf8)

  static func open(_ text: String, now: Date) -> K3RelayReceived {
    guard let envelope = base64url(text),
      envelope.count >= headerBytes + encBytes + 256 + 16,
      envelope.count <= headerBytes + encBytes + 1024 + 16,
      envelope[envelope.startIndex] == version
    else { return .unopened }
    let header = envelope.prefix(headerBytes)
    let keyId = header.dropFirst().map { String(format: "%02x", $0) }.joined()
    let lookup = K3RelayKeychain.record(named: "k3relay.notify.\(keyId)")
    // 鍵が無いのは、端末で環境を外して鍵を消したホスト。読めない（最初のロック解除の前など）ときは
    // 汎用の通知のまま。
    if case .missing = lookup { return .dropped }
    guard case .found(let record) = lookup,
      let secret = base64url(record.secretKey),
      let privateKey = try? Curve25519.KeyAgreement.PrivateKey(rawRepresentation: secret)
    else { return .unopened }
    let enc = envelope.dropFirst(headerBytes).prefix(encBytes)
    let ciphertext = envelope.dropFirst(headerBytes + encBytes)
    guard
      var recipient = try? HPKE.Recipient(
        privateKey: privateKey,
        ciphersuite: .Curve25519_SHA256_ChachaPoly,
        info: info,
        encapsulatedKey: Data(enc)
      ),
      let padded = try? recipient.open(Data(ciphertext), authenticating: Data(header)),
      buckets.contains(padded.count)
    else { return .unopened }
    let bytes = [UInt8](padded)
    let length = Int(bytes[0]) << 8 | Int(bytes[1])
    guard length + 2 <= bytes.count, bytes[(2 + length)...].allSatisfy({ $0 == 0 }) else {
      return .unopened
    }
    guard
      let json = try? JSONSerialization.jsonObject(with: Data(bytes[2..<(2 + length)])),
      let payload = json as? [String: Any]
    else { return .unopened }
    // 作業状況は通知にしない。先の版の形で読めなくても、汎用の通知を出さずに捨てる。
    if payload["kind"] as? String == "activity" && parseActivity(payload["activity"]) == nil {
      return .dropped
    }
    guard
      payload["v"] as? Int == 1,
      let kind = payload["kind"] as? String, kinds.contains(kind),
      let environmentId = payload["env"] as? String, environmentId == record.environmentId,
      let ts = payload["ts"] as? Double
    else { return .unopened }
    let sent = Date(timeIntervalSince1970: ts / 1000)
    guard sent > now.addingTimeInterval(-maxAge), sent < now.addingTimeInterval(futureSkew) else {
      return .unopened
    }
    let activity = kind == "activity" ? parseActivity(payload["activity"]) : nil
    let bot = kind != "activity" ? parseBot(payload["bot"]) : nil
    return .opened(K3RelayOpened(
      kind: kind,
      environmentId: environmentId,
      threadId: payload["thread"] as? String,
      hostLabel: record.hostLabel,
      title: payload["title"] as? String,
      text: payload["text"] as? String,
      requestId: payload["requestId"] as? String,
      questionId: payload["questionId"] as? String,
      sentAt: ts,
      activity: activity,
      bot: bot
    ))
  }

  static func parseBot(_ value: Any?) -> K3RelayBot? {
    guard let json = value as? [String: Any],
      let id = json["id"] as? String, !id.isEmpty,
      let name = json["name"] as? String, !name.isEmpty
    else { return nil }
    return K3RelayBot(
      id: id,
      name: name,
      icon: (json["icon"] as? String).flatMap { $0.isEmpty ? nil : $0 },
      color: (json["color"] as? String).flatMap { $0.isEmpty ? nil : $0 },
      eyeColor: (json["eyeColor"] as? String).flatMap { $0.isEmpty ? nil : $0 },
      bodyColor: (json["bodyColor"] as? String).flatMap { $0.isEmpty ? nil : $0 },
      imageTag: (json["imageTag"] as? String).flatMap { $0.isEmpty ? nil : $0 },
      emoji: (json["emoji"] as? String).flatMap { $0.isEmpty ? nil : $0 },
      monogram: (json["monogram"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    )
  }

  static func parseActivity(_ value: Any?) -> K3RelayActivity? {
    guard let json = value as? [String: Any],
      let active = json["active"] as? Int, active >= 0,
      let attention = json["attention"] as? Int, attention >= 0,
      let rows = json["rows"] as? [[String: Any]], rows.count <= activityMaxRows
    else { return nil }
    let phases = rows.compactMap { $0["phase"] as? String }
    guard phases.count == rows.count, phases.allSatisfy({ activityPhases.contains($0) }) else {
      return nil
    }
    return K3RelayActivity(active: active, attention: attention, phases: phases)
  }

  static func base64url(_ text: String) -> Data? {
    guard text.range(of: "^[A-Za-z0-9_-]*$", options: .regularExpression) != nil else { return nil }
    var standard = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    while standard.count % 4 != 0 { standard += "=" }
    return Data(base64Encoded: standard)
  }
}

struct K3RelayKeyRecord {
  let secretKey: String
  let environmentId: String
  let hostLabel: String?
}

/// Reads the record the app wrote through expo-secure-store. Items go to the app's first
/// keychain access group, which this extension's entitlements share.
enum K3RelayKeychain {
  enum Lookup {
    case found(K3RelayKeyRecord)
    /// 鍵チェーンに無い（アプリが消した）。
    case missing
    /// あるかどうか分からない（最初のロック解除の前など）か、形が合わない。
    case unreadable
  }

  static func record(named name: String) -> Lookup {
    var status = errSecItemNotFound
    var data: Data?
    for account in [Data(name.utf8) as Any, name as Any] {
      let (found, itemStatus) = item(account: account)
      if let found {
        data = found
        break
      }
      if itemStatus != errSecItemNotFound { status = itemStatus }
    }
    guard let data else { return status == errSecItemNotFound ? .missing : .unreadable }
    guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      json["v"] as? Int == 1,
      let secretKey = json["sk"] as? String,
      let environmentId = json["env"] as? String
    else { return .unreadable }
    return .found(
      K3RelayKeyRecord(
        secretKey: secretKey,
        environmentId: environmentId,
        hostLabel: json["label"] as? String
      ))
  }

  private static func item(account: Any) -> (Data?, OSStatus) {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrAccount as String: account,
      kSecMatchLimit as String: kSecMatchLimitOne,
      kSecReturnData as String: true,
    ]
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    return (status == errSecSuccess ? result as? Data : nil, status)
  }
}

/// 作業状況を App Group に環境ごとに書き、AgentActivity ウィジェットの timeline（expo-widgets が
/// 保存する形）の各項目に `relayHosts` として合算して載せる。アプリは、timeline を書くときに
/// App Group のこの値から `relayHosts` を作る（apps/mobile/src/widgets/publishAgentActivityWidget.ios.ts）。
enum K3RelayActivityStore {
  private static let hostsKey = "k3relay.activity.v1"
  /// アプリが作業状況をオフにした印（apps/mobile/src/widgets/publishAgentActivityWidget.ios.ts）。
  private static let offKey = "k3relay.activity.off"
  private static let widgetKind = "AgentActivity"
  private static let timelineKey = "__expo_widgets_AgentActivity_timeline"
  /// ウィジェットが「古い」と出す時刻と、作業中のホストの行を消す時刻（AgentActivityWidget.tsx）。
  /// ホストは作業が続く間 5 分ごとに送り直す。
  private static let staleAfterMs: Double = 10 * 60 * 1000
  private static let hideAfterMs: Double = 15 * 60 * 1000
  /// 0 件の記録も、遅れて届く push（24 時間まで有効）でホストがよみがえらないよう、この間は残す。
  private static let keepMs: Double = 24 * 60 * 60 * 1000
  /// この拡張とアプリが足した「古くなる」項目の印（props の中。ウィジェットは読まない）。
  private static let staleMarker = "relayStaleEntry"

  static func record(opened: K3RelayOpened, activity: K3RelayActivity, now: Date) {
    guard let group = Bundle.main.object(forInfoDictionaryKey: "K3RelayAppGroup") as? String,
      !group.isEmpty, let defaults = UserDefaults(suiteName: group)
    else { return }
    if defaults.bool(forKey: offKey) { return }
    let nowMs = now.timeIntervalSince1970 * 1000
    var hosts = defaults.dictionary(forKey: hostsKey) as? [String: [String: Any]] ?? [:]
    // 古い順に届いたものは捨てる。
    if let previous = hosts[opened.environmentId]?["ts"] as? Double, previous > opened.sentAt {
      return
    }
    // 作業がなくなったホストは、時刻だけを残して表示から外す（Android の常時表示の通知と同じ）。
    let idle = activity.active == 0 && activity.attention == 0
    let record: [String: Any] =
      idle
      ? ["env": opened.environmentId, "ts": opened.sentAt, "active": 0, "attention": 0]
      : [
        "env": opened.environmentId,
        "label": opened.hostLabel ?? "K3 Code",
        "ts": opened.sentAt,
        "active": activity.active,
        "attention": activity.attention,
        "phases": activity.phases,
        "thread": opened.threadId ?? "",
      ]
    hosts[opened.environmentId] = record
    hosts = hosts.filter { ($0.value["ts"] as? Double ?? 0) > nowMs - keepMs }
    defaults.set(hosts, forKey: hostsKey)

    let isBusy = { (host: [String: Any]) in
      (host["active"] as? Int ?? 0) > 0 || (host["attention"] as? Int ?? 0) > 0
    }
    let relayHosts = hosts.values.filter(isBusy)
    let nowInt = Int(nowMs)
    let timestamp = { (entry: [String: Any]) in entry["timestamp"] as? Int ?? 0 }
    // 前にここで足した「古くなる」項目は除き、過ぎた項目は最後の 1 つだけ残す（際限なく増やさない）。
    let own = ((defaults.array(forKey: timelineKey) as? [[String: Any]]) ?? []).filter {
      ($0["props"] as? [String: Any])?[staleMarker] == nil
    }
    let past = own.filter { timestamp($0) <= nowInt }
    var entries = (past.last.map { [$0] } ?? []) + own.filter { timestamp($0) > nowInt }
    if entries.isEmpty {
      entries = [["timestamp": nowInt, "props": [String: Any]()]]
    }
    entries = entries.map { entry in
      var next = entry
      var props = entry["props"] as? [String: Any] ?? [:]
      props["relayHosts"] = relayHosts
      next["props"] = props
      return next
    }
    // ホストの状態が古くなる時刻と、行を消す時刻に描き直させる（ウィジェットは項目の時刻と ts で
    // 判断する）。
    let lastTimestamp = entries.map(timestamp).max() ?? nowInt
    let boundaries = Set(
      relayHosts.compactMap { $0["ts"] as? Double }.flatMap {
        [Int($0 + staleAfterMs), Int($0 + hideAfterMs)]
      }
    ).filter { $0 > lastTimestamp }.sorted()
    if let last = entries.last {
      for boundary in boundaries {
        var next = last
        next["timestamp"] = boundary
        var props = last["props"] as? [String: Any] ?? [:]
        props[staleMarker] = true
        next["props"] = props
        entries.append(next)
      }
    }
    defaults.set(entries, forKey: timelineKey)
    WidgetCenter.shared.reloadTimelines(ofKind: widgetKind)
  }
}

/// The notification text, in the app's languages. The envelope carries only a kind.
enum K3RelayText {
  private static let table: [String: [String: String]] = [
    "en": ["approval": "Approval needed", "input": "Input needed", "completed": "Task completed", "failed": "The agent run failed", "test": "Test notification", "device": "A device was added by introduction", "": "New activity"],
    "ja": ["approval": "承認が必要です", "input": "入力が必要です", "completed": "タスクが完了しました", "failed": "エージェントの実行に失敗しました", "test": "テスト通知", "device": "紹介で端末が追加されました", "": "新しいアクティビティ"],
    "de": ["approval": "Freigabe erforderlich", "input": "Eingabe erforderlich", "completed": "Aufgabe abgeschlossen", "failed": "Der Agentenlauf ist fehlgeschlagen", "test": "Testbenachrichtigung", "device": "Ein Gerät wurde per Empfehlung hinzugefügt", "": "Neue Aktivität"],
    "es": ["approval": "Se necesita aprobación", "input": "Se necesita tu respuesta", "completed": "Tarea completada", "failed": "La ejecución del agente falló", "test": "Notificación de prueba", "device": "Se añadió un dispositivo por presentación", "": "Nueva actividad"],
    "fr": ["approval": "Approbation requise", "input": "Réponse requise", "completed": "Tâche terminée", "failed": "L’exécution de l’agent a échoué", "test": "Notification de test", "device": "Un appareil a été ajouté par présentation", "": "Nouvelle activité"],
    "ko": ["approval": "승인이 필요합니다", "input": "입력이 필요합니다", "completed": "작업이 완료되었습니다", "failed": "에이전트 실행에 실패했습니다", "test": "테스트 알림", "device": "소개로 기기가 추가되었습니다", "": "새 활동"],
    "pt": ["approval": "Aprovação necessária", "input": "Resposta necessária", "completed": "Tarefa concluída", "failed": "A execução do agente falhou", "test": "Notificação de teste", "device": "Um dispositivo foi adicionado por apresentação", "": "Nova atividade"],
    "ru": ["approval": "Требуется одобрение", "input": "Требуется ваш ответ", "completed": "Задача выполнена", "failed": "Запуск агента завершился ошибкой", "test": "Тестовое уведомление", "device": "Устройство добавлено по приглашению", "": "Новая активность"],
    "sv": ["approval": "Godkännande krävs", "input": "Svar krävs", "completed": "Uppgiften är klar", "failed": "Agentkörningen misslyckades", "test": "Testavisering", "device": "En enhet lades till via introduktion", "": "Ny aktivitet"],
    "zh": ["approval": "需要批准", "input": "需要你的输入", "completed": "任务已完成", "failed": "智能体运行失败", "test": "测试通知", "device": "已通过引荐添加设备", "": "新动态"],
  ]

  static func body(for kind: String) -> String {
    let language = Locale.preferredLanguages.first.map { String($0.prefix(2)) } ?? "en"
    let strings = table[language] ?? table["en"]!
    return strings[kind] ?? strings[""]!
  }
}
