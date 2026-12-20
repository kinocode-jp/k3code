import BackgroundTasks
import Synchronization
import ExpoModulesCore
import ExpoNotifications
import UserNotifications
import UIKit

public final class T3BackgroundGraceSubscriber: ExpoAppDelegateSubscriber, NotificationDelegate {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    T3ReplyInbox.registerRetry()
    NotificationCenterManager.shared.addDelegate(self)
    return true
  }

  public func didReceive(
    _ response: UNNotificationResponse, completionHandler: @escaping () -> Void
  ) -> Bool {
    guard let reply = response as? UNTextInputNotificationResponse,
          reply.actionIdentifier == "reply",
          !reply.userText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }
    // Expo は JS の送信結果を待たずに OS へ完了を返す。先に送信用の実行時間を確保する。
    if Thread.isMainThread {
      T3ReplyInbox.receive(reply)
    } else {
      DispatchQueue.main.sync { T3ReplyInbox.receive(reply) }
    }
    // Expo にも応答を渡し、起動時の getLastNotificationResponse も機能させる。
    return false
  }

  private var task = UIBackgroundTaskIdentifier.invalid

  public func applicationWillResignActive(_ application: UIApplication) {
    guard task == .invalid else { return }
    task = application.beginBackgroundTask(withName: "T3 connection grace") { [weak self] in
      self?.endTask(application)
    }
  }

  public func applicationDidBecomeActive(_ application: UIApplication) {
    endTask(application)
  }

  private func endTask(_ application: UIApplication) {
    guard task != .invalid else { return }
    application.endBackgroundTask(task)
    task = .invalid
  }
}

enum T3ReplyInbox {
  static var retry: (() -> Void)?
  private static let identifier = (Bundle.main.bundleIdentifier ?? "") + ".notification-reply"
  private static var processing: BGTask?
  private static var unlockObserver: NSObjectProtocol?

  static func registerRetry() {
    guard let permitted = Bundle.main.object(forInfoDictionaryKey: "BGTaskSchedulerPermittedIdentifiers") as? [String],
          permitted.contains(identifier) else { return }
    unlockObserver = NotificationCenter.default.addObserver(
      forName: UIApplication.protectedDataDidBecomeAvailableNotification, object: nil, queue: .main
    ) { _ in
      if processing != nil || !tasks.isEmpty { retry?() }
    }
    BGTaskScheduler.shared.register(forTaskWithIdentifier: identifier, using: .main) { task in
      guard let queue = pending() else {
        scheduleRetry()
        task.setTaskCompleted(success: false)
        return
      }
      guard !queue.isEmpty else {
        task.setTaskCompleted(success: true)
        return
      }
      processing = task
      task.expirationHandler = { [weak task] in
        DispatchQueue.main.async {
          guard let task, processing === task else { return }
          processing = nil
          task.setTaskCompleted(success: false)
        }
      }
      // OS による再起動直後は JS の初期化時に、既存のプロセスではイベントで再送する。
      scheduleRetry()
      retry?()
    }
  }

  private static func scheduleRetry() {
    let request = BGProcessingTaskRequest(identifier: identifier)
    request.requiresNetworkConnectivity = true
    request.earliestBeginDate = Date(timeIntervalSinceNow: 60)
    do {
      try BGTaskScheduler.shared.submit(request)
    } catch {
      NSLog("通知返信の再送予約に失敗しました")
    }
  }

  private static var tasks: [String: UIBackgroundTaskIdentifier] = [:]
  private static let file = URL.applicationSupportDirectory.appendingPathComponent("notification-replies.json")

  // 容量不足でも同じ返信 ID を JS へ渡し、次の更新時に未保存分も再度書き込む。
  private static let unsaved = Mutex<[[String: String]]?>(nil)

  private static let waitingForRead = Mutex<[[String: String]]>([])

  // 未作成時だけ空とみなす。読み取り不能な先行分を新着や受領確認で上書きしない。
  static func pending() -> [[String: String]]? {
    if let queue = unsaved.withLock({ $0 }) { return queue }
    var queue: [[String: String]]
    do {
      let data = try Data(contentsOf: file)
      queue = try JSONDecoder().decode([[String: String]].self, from: data)
    } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
      queue = []
    } catch {
      NSLog("通知返信を読み取れないため、再試行します")
      return nil
    }
    for item in waitingForRead.withLock({ $0 })
    where !queue.contains(where: { $0["replyId"] == item["replyId"] }) {
      queue.append(item)
    }
    return queue
  }

  private static func save(_ queue: [[String: String]]) {
    defer { waitingForRead.withLock { $0.removeAll() } }
    do {
      if queue.isEmpty {
        if FileManager.default.fileExists(atPath: file.path) {
          try FileManager.default.removeItem(at: file)
        }
        unsaved.withLock { $0 = nil }
        return
      }
      try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
      try JSONEncoder().encode(queue).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      var url = file
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try url.setResourceValues(values)
      unsaved.withLock { $0 = nil }
    } catch {
      unsaved.withLock { $0 = queue }
      NSLog("通知返信をメモリに保持し、保存を再試行します")
    }
  }

  static func receive(_ response: UNTextInputNotificationResponse) {
    let request = response.notification.request
    let timestamp = Int64(response.notification.date.timeIntervalSince1970 * 1000)
    let id = "\(request.identifier):\(timestamp)"
    guard tasks[id] == nil else { return }
    tasks[id] = UIApplication.shared.beginBackgroundTask(withName: "K3 notification reply") {
      finish(id)
    }
    let info = request.content.userInfo
    let data = (info["body"] as? [String: Any]) ?? [:]
    var item = ["replyId": id, "text": response.userText]
    if let environment = (data["environmentId"] ?? info["environmentId"]) as? String, !environment.isEmpty,
       let thread = (data["threadId"] ?? info["threadId"]) as? String, !thread.isEmpty {
      item["environmentId"] = environment
      item["threadId"] = thread
    } else if let envelope = (data["k3"] ?? info["k3"]) as? String {
      item["k3"] = envelope
      item["receivedAt"] = String(Int64(Date().timeIntervalSince1970 * 1000))
    } else if let link = (data["deepLink"] ?? info["deepLink"]) as? String {
      let parts = link.components(separatedBy: "/")
      if parts.count == 4, parts[0].isEmpty, parts[1] == "threads",
         !link.contains("?"), !link.contains("#"),
         let environment = parts[2].removingPercentEncoding, !environment.isEmpty,
         let thread = parts[3].removingPercentEncoding, !thread.isEmpty {
        item["environmentId"] = environment
        item["threadId"] = thread
      }
    }
    // 宛先がない旧通知も、本文を独立した下書きに保存するまで保持する。
    item["kind"] = (data["k3Kind"] ?? info["k3Kind"]) as? String
    for key in ["requestId", "questionId"] {
      item[key] = (data[key] ?? info[key]) as? String
    }
    if let queue = pending() {
      save(queue.filter { $0["replyId"] != id } + [item])
    } else {
      waitingForRead.withLock { $0.append(item) }
    }
    scheduleRetry()
    retry?()
  }

  static func resolve(_ id: String, route: [String: String]) throws {
    guard var queue = pending() else { throw CocoaError(.fileReadUnknown) }
    guard let index = queue.firstIndex(where: { $0["replyId"] == id }) else { return }
    queue[index].removeValue(forKey: "k3")
    queue[index].merge(route) { _, value in value }
    save(queue)
  }

  static func acknowledge(_ id: String) {
    guard let queue = pending() else {
      scheduleRetry()
      finish(id)
      return
    }
    let remaining = queue.filter { $0["replyId"] != id }
    save(remaining)
    if remaining.isEmpty {
      BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: identifier)
      processing?.setTaskCompleted(success: true)
      processing = nil
    }
    finish(id)
  }

  private static func finish(_ id: String) {
    if unsaved.withLock({ $0 != nil }) || waitingForRead.withLock({ !$0.isEmpty }) {
      if let queue = pending() { save(queue) }
    }
    guard let task = tasks.removeValue(forKey: id), task != .invalid else { return }
    UIApplication.shared.endBackgroundTask(task)
  }
}
