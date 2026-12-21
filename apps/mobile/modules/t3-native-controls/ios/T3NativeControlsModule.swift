import AVFoundation
import CryptoKit
import ExpoModulesCore
import ImageIO
import Photos
import Security
import UIKit
import UniformTypeIdentifiers
import WidgetKit

@ExpoModule("T3NativeControls")
public final class T3NativeControlsModule: Module {
  private let presentationSources = T3PresentationSources()
  private var videoPresentation: T3NativeVideoPresentation?
  private var filePresentation: T3NativeFilePresentation?
  private var imageViewer: T3NativeImageViewer?
  /// The last file preview that closed. Written on main, read synchronously from JS.
  private let filePreviewActivity = NSLock()
  private var finishedFilePreview: String?

  public func definition() -> ModuleDefinition {
    Function("getPendingNotificationReplies") {
      T3ReplyInbox.pending() ?? []
    }
    AsyncFunction("resolveNotificationReply") { (replyId: String, route: [String: String]) in
      try T3ReplyInbox.resolve(replyId, route: route)
    }.runOnQueue(.main)
    Function("acknowledgeNotificationReply") { (replyId: String) in
      DispatchQueue.main.async { T3ReplyInbox.acknowledge(replyId) }
    }
    AsyncFunction("setBotNotificationIcon") {
      (environmentId: String, botId: String, imageTag: String, imageBase64: String) -> Bool in
      Self.saveBotNotificationIcon(
        environmentId: environmentId,
        botId: botId,
        imageTag: imageTag,
        imageBase64: imageBase64
      )
    }
    AsyncFunction("removeBotNotificationIcon") { (environmentId: String, botId: String) in
      Self.removeBotNotificationIcon(environmentId: environmentId, botId: botId)
    }

    Events("videoPlaybackChange", "notificationReplyRetry")
    OnCreate {
      DispatchQueue.main.async { [weak self] in
        T3ReplyInbox.retry = { [weak self] in
          self?.sendEvent("notificationReplyRetry", ["pending": true])
        }
      }
    }
    Constants {
      if #available(iOS 26.0, *) {
        return [
          "supportsWorkspaceColumns": NSClassFromString("RNSSplitHostComponentView") != nil,
        ]
      }
      return ["supportsWorkspaceColumns": false]
    }
    View(T3SegmentedControlView.self) {
      ViewName("SegmentedControl")
      Events("onSelectionChange")
      Prop("labels") { (view: T3SegmentedControlView, value: [String]) in view.labels = value }
      Prop("selectedIndex") { (view: T3SegmentedControlView, value: Int) in view.selectedIndex = value }
      Prop("trackColor") { (view: T3SegmentedControlView, value: UIColor) in view.trackColor = value }
      Prop("selectedColor") { (view: T3SegmentedControlView, value: UIColor) in view.selectedColor = value }
      Prop("textColor") { (view: T3SegmentedControlView, value: UIColor) in view.textColor = value }
      Prop("mutedColor") { (view: T3SegmentedControlView, value: UIColor) in view.mutedColor = value }
      Prop("appearance") { (view: T3SegmentedControlView, value: String) in view.appearance = value }
    }

    View(T3SidebarTabBarView.self) {
      ViewName("SidebarTabBar")
      Events("onSelectionChange", "onCompose", "onTabLongPress")
      Prop("tabs") { (view: T3SidebarTabBarView, value: [String]) in view.tabs = value }
      Prop("tabLabels") { (view: T3SidebarTabBarView, value: [String: String]) in view.tabLabels = value }
      Prop("selectedTab") { (view: T3SidebarTabBarView, value: String) in view.selectedTab = value }
      Prop("selectedColor") { (view: T3SidebarTabBarView, value: UIColor) in view.selectedColor = value }
      Prop("showsCompose") { (view: T3SidebarTabBarView, value: Bool) in view.showsCompose = value }
      Prop("composeLabel") { (view: T3SidebarTabBarView, value: String) in view.composeLabel = value }
      Prop("compact") { (view: T3SidebarTabBarView, value: Bool) in view.compact = value }
      Prop("appearance") { (view: T3SidebarTabBarView, value: String) in view.appearance = value }
      Prop("badges") { (view: T3SidebarTabBarView, value: [String: String]) in
        view.badges = value
      }
    }

    View(T3LayoutMetricsView.self) {
      ViewName("LayoutMetrics")
      Events("onMetricsChange")
    }

    View(T3ScrollEdgeBleedView.self) {
      ViewName("ScrollEdgeBleed")
    }

    AsyncFunction("generateDpopKey") { T3DpopKeys.generate() }

    AsyncFunction("dpopKeyMatches") { (privateKey: Data, publicKey: Data) in
      try T3DpopKeys.matches(privateKey: privateKey, publicKey: publicKey)
    }

    AsyncFunction("signDpop") { (privateKey: Data, signingInput: Data) in
      try T3DpopKeys.sign(privateKey: privateKey, signingInput: signingInput)
    }

    AsyncFunction("presentVideo") { (url: URL, title: String, sourceIdentifier: String, identifier: String, promise: Promise) in
      try self.presentVideo(
        url: url,
        title: title,
        sourceIdentifier: sourceIdentifier,
        identifier: identifier,
        promise: promise
      )
    }.runOnQueue(.main)

    AsyncFunction("presentFile") { (url: URL, title: String, sourceIdentifier: String, identifier: String, promise: Promise) in
      try self.presentFile(url: url, title: title, sourceIdentifier: sourceIdentifier,
                           identifier: identifier, promise: promise)
    }.runOnQueue(.main)

    // A nil URL is still resolving in JS and arrives later through updateFile.
    AsyncFunction("presentFiles") { (urls: [URL?], titles: [String], selectedIndex: Int, sourceIdentifiers: [String], identifier: String, promise: Promise) in
      guard !urls.isEmpty, urls.count == titles.count, urls.count == sourceIdentifiers.count,
        urls.indices.contains(selectedIndex)
      else {
        throw URLError(.badURL)
      }
      // A viewer still animating closed must not block the next one, as Quick Look's error alert did.
      self.imageViewer?.finishImmediately()
      guard self.filePresentation == nil, self.videoPresentation == nil,
        let presenter = self.appContext?.utilities?.currentViewController()
      else { throw URLError(.cannotLoadFromNetwork) }
      let viewer = T3NativeImageViewer(
        identifier: identifier, sources: self.presentationSources, sourceIdentifiers: sourceIdentifiers,
        onFinish: { [weak self] in self?.setFinishedFilePreview(identifier) },
        completion: { [weak self] error in
          if self?.imageViewer?.identifier == identifier { self?.imageViewer = nil }
          if let error { promise.reject(error) } else { promise.resolve(nil) }
        }
      )
      self.imageViewer = viewer
      viewer.present(urls: urls, titles: titles, selectedIndex: selectedIndex, from: presenter)
    }.runOnQueue(.main)

    // A tap can reach JS before the old viewer's close does; this tells it whether that viewer is gone.
    // A presentation main has not started yet reads as still open.
    Function("isFilePreviewFinished") { (identifier: String) -> Bool in
      self.filePreviewActivity.withLock { self.finishedFilePreview == identifier }
    }

    // A nil URL marks the item as one that could not be resolved.
    AsyncFunction("updateFile") { (identifier: String, index: Int, url: URL?) in
      if self.imageViewer?.identifier == identifier { self.imageViewer?.update(index: index, url: url) }
    }.runOnQueue(.main)

    OnDestroy {
      let presentation = self.videoPresentation
      let file = self.filePresentation
      let images = self.imageViewer
      DispatchQueue.main.async {
        presentation?.dismiss()
        file?.dismiss()
        images?.dismiss()
      }
    }

    View(T3PresentationSourceView.self) {
      ViewName("PresentationSource")
      Prop("identifier") { (view: T3PresentationSourceView, identifier: String) in
        view.sources = self.presentationSources
        view.identifier = identifier
      }
    }

    View(T3FrostedCutoutView.self) {
      ViewName("FrostedCutout")
      Prop("cutoutTop") { (view: T3FrostedCutoutView, value: Double) in view.cutoutTop = CGFloat(value) }
      Prop("cutoutWidth") { (view: T3FrostedCutoutView, value: Double) in view.cutoutWidth = CGFloat(value) }
      Prop("cutoutHeight") { (view: T3FrostedCutoutView, value: Double) in view.cutoutHeight = CGFloat(value) }
      Prop("cutoutRadius") { (view: T3FrostedCutoutView, value: Double) in view.cutoutRadius = CGFloat(value) }
      Prop("appearance") { (view: T3FrostedCutoutView, value: String) in view.appearance = value }
    }

    View(T3ContextSheetSizeView.self) {
      ViewName("ContextSheetSize")
      Prop("contentHeight") { (view: T3ContextSheetSizeView, height: Double) in
        view.contentHeight = CGFloat(height)
      }
    }

    AsyncFunction("shareFileFromSource") { (url: URL, title: String, identifier: String, promise: Promise) in
      try self.shareFile(url: url, title: title, sourceIdentifier: identifier, promise: promise)
    }.runOnQueue(.main)

    // Photos names the asset itself, so iOS ignores the Android display name.
    AsyncFunction("saveToMediaLibrary") { (url: URL, mimeType: String, name: String, promise: Promise) in
      Self.saveToMediaLibrary(url: url, mimeType: mimeType, name: name, promise: promise)
    }

    AsyncFunction("hasInstalledWidget") { (kind: String, promise: Promise) in
      WidgetCenter.shared.getCurrentConfigurations { result in
        switch result {
        case .success(let infos):
          promise.resolve(infos.contains { $0.kind == kind || $0.kind.hasSuffix(".\(kind)") })
        case .failure:
          promise.resolve(true)
        }
      }
    }
  }

  // UIKit presenters are main-actor isolated rather than run on the JS thread
  // the macro would otherwise pick.
  @JS
  @MainActor
  func dismissVideo(identifier: String) async {
    dismissVideoPresentation(identifier: identifier)
  }

  // expo-video activates the session for inline playback but never deactivates
  // it. Any other category or mode means another feature (recording) owns it.
  @JS
  @MainActor
  func releaseVideoAudioSession() async {
    // The fullscreen presentation releases the session in its own teardown.
    guard videoPresentation == nil else { return }
    let session = AVAudioSession.sharedInstance()
    guard session.category == .playback, session.mode == .moviePlayback else { return }
    try? session.setActive(false, options: [.notifyOthersOnDeactivation])
  }

  @JS
  @MainActor
  func dismissFile(identifier: String) async {
    dismissFilePresentation(identifier: identifier)
  }

  // Rotates the interface without Simulator menu UI scripting, which CI
  // runners cannot perform (osascript is denied Accessibility access there).
  @JS
  @MainActor
  func applyShowcaseOrientation(orientation: String) async {
    let mask: UIInterfaceOrientationMask = orientation == "landscape" ? .landscapeRight : .portrait
    for case let windowScene as UIWindowScene in UIApplication.shared.connectedScenes {
      windowScene.requestGeometryUpdate(.iOS(interfaceOrientations: mask)) { error in
        NSLog("T3NativeControls applyShowcaseOrientation(\(orientation)) failed: \(error)")
      }
      for window in windowScene.windows {
        window.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
      }
    }
  }

  // Geometry requests can fail before foreground activation; callers retry until bounds match.
  // Use screen bounds because iPadOS floating-window orientation can differ from the captured framebuffer.
  @JS
  @MainActor
  func getInterfaceOrientation() async -> String {
    guard
      let windowScene = UIApplication.shared.connectedScenes
        .compactMap({ $0 as? UIWindowScene })
        .first
    else {
      return "unknown"
    }
    let bounds = windowScene.screen.coordinateSpace.bounds
    return bounds.width > bounds.height ? "landscape" : "portrait"
  }

  @JS
  @MainActor
  func isProtectedDataAvailable() async -> Bool {
    UIApplication.shared.isProtectedDataAvailable
  }

  private func launchArgument(_ flag: String) -> String? {
    let arguments = ProcessInfo.processInfo.arguments
    guard
      let flagIndex = arguments.firstIndex(of: flag),
      arguments.indices.contains(flagIndex + 1)
    else {
      return nil
    }
    return arguments[flagIndex + 1]
  }

  @JS
  func getShowcasePairingUrl() -> String? {
    launchArgument("--showcasePairingUrl")
  }

  @JS
  func getShowcaseScene() -> String? {
    let scenePath = NSHomeDirectory() + "/Library/Caches/T3ShowcaseScene"
    if let storedScene = try? String(contentsOfFile: scenePath, encoding: .utf8)
      .trimmingCharacters(in: .whitespacesAndNewlines), !storedScene.isEmpty {
      return storedScene
    }
    return launchArgument("--showcaseScene")
  }

  // The palette is fixed for the whole capture, so it only ever arrives as a
  // launch argument — unlike the scene, which the runner rewrites in place.
  @JS
  func getShowcaseTheme() -> String? {
    launchArgument("--showcaseTheme")
  }

  @JS
  func getShowcaseOrientation() -> String? {
    launchArgument("--showcaseOrientation")
  }

  @JS
  func prepareShowcaseCapture() {
    for itemClass in [kSecClassGenericPassword, kSecClassInternetPassword] {
      SecItemDelete([kSecClass as String: itemClass] as CFDictionary)
    }
  }

  @JS(.concurrent)
  func markShowcaseReady(scene: String) async {
    let readyPath = NSHomeDirectory() + "/Library/Caches/T3ShowcaseReadyScene"
    try? scene.write(toFile: readyPath, atomically: true, encoding: .utf8)
  }

  private func presentVideo(url: URL, title: String, sourceIdentifier: String, identifier: String, promise: Promise) throws {
    let isPlayableURL = url.isFileURL
      ? FileManager.default.isReadableFile(atPath: url.path)
      : (["https", "http"].contains(url.scheme?.lowercased() ?? "") && url.host != nil)
    guard videoPresentation == nil, filePresentation == nil, imageViewer == nil,
      let presenter = appContext?.utilities?.currentViewController(),
      isPlayableURL
    else {
      throw NSError(
        domain: "T3NativeVideo",
        code: 2,
        userInfo: [NSLocalizedDescriptionKey: "The video preview is no longer available."]
      )
    }
    let presentation = T3NativeVideoPresentation(
      identifier: identifier, url: url, title: title,
      onPlaybackChange: { [weak self] isPlaying in
        self?.sendEvent("videoPlaybackChange", ["identifier": identifier, "isPlaying": isPlaying])
      },
      completion: { [weak self] error in
        self?.videoPresentation = nil
        if let error { promise.reject(error) } else { promise.resolve(nil) }
      }
    )
    videoPresentation = presentation
    presentation.present(from: presenter, sources: presentationSources, sourceIdentifier: sourceIdentifier)
  }

  private func dismissVideoPresentation(identifier: String) {
    if videoPresentation?.identifier == identifier { videoPresentation?.dismiss() }
  }

  private func makeFilePresentation(sourceIdentifier: String, identifier: String,
                                    promise: Promise) throws -> T3NativeFilePresentation {
    guard filePresentation == nil, videoPresentation == nil, imageViewer == nil,
      appContext?.utilities?.currentViewController() != nil
    else { throw URLError(.cannotLoadFromNetwork) }
    let file = T3NativeFilePresentation(
      identifier: identifier, sources: presentationSources, sourceIdentifier: sourceIdentifier,
      onFinish: { [weak self] in self?.setFinishedFilePreview(identifier) },
      completion: { [weak self] error in
        self?.filePresentation = nil
        if let error { promise.reject(error) } else { promise.resolve(nil) }
      }
    )
    filePresentation = file
    return file
  }

  private func setFinishedFilePreview(_ identifier: String) {
    filePreviewActivity.withLock { finishedFilePreview = identifier }
  }

  private func presentFile(url: URL, title: String, sourceIdentifier: String,
                           identifier: String, promise: Promise) throws {
    let file = try makeFilePresentation(sourceIdentifier: sourceIdentifier, identifier: identifier, promise: promise)
    guard let presenter = appContext?.utilities?.currentViewController() else { file.dismiss(); return }
    file.present(url: url, title: title, from: presenter)
  }

  private func dismissFilePresentation(identifier: String) {
    if filePresentation?.identifier == identifier { filePresentation?.dismiss() }
    if imageViewer?.identifier == identifier { imageViewer?.dismiss() }
  }

  private static func saveToMediaLibrary(url: URL, mimeType: String, name: String, promise: Promise) {
    let isVideo = mimeType.hasPrefix("video/")
    PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
      guard status == .authorized || status == .limited else {
        promise.reject(NSError(
          domain: "T3NativePhotos",
          code: 1,
          userInfo: [NSLocalizedDescriptionKey: "Allow K3 Code to add photos in Settings."]
        ))
        return
      }
      PHPhotoLibrary.shared().performChanges({
        let options = PHAssetResourceCreationOptions()
        options.uniformTypeIdentifier = UTType(mimeType: mimeType)?.identifier
        options.originalFilename = name
        PHAssetCreationRequest.forAsset().addResource(
          with: isVideo ? .video : .photo, fileURL: url, options: options)
      }, completionHandler: { saved, error in
        if saved {
          promise.resolve(nil)
        } else {
          promise.reject(error ?? NSError(
            domain: "T3NativePhotos",
            code: 2,
            userInfo: [NSLocalizedDescriptionKey: isVideo ? "Photos could not save this video." : "Photos could not save this image."]
          ))
        }
      })
    }
  }

  private static let botIconFileLock = NSLock()

  private static func botNotificationIconDir() -> URL? {
    guard let bundleId = Bundle.main.bundleIdentifier,
      !bundleId.isEmpty,
      let container = FileManager.default.containerURL(
        forSecurityApplicationGroupIdentifier: "group.\(bundleId)")
    else { return nil }
    return container.appendingPathComponent("bot-icons", isDirectory: true)
  }

  private static func botNotificationIconPrefix(environmentId: String, botId: String) -> String? {
    guard !environmentId.isEmpty,
      botId.range(of: "^[A-Za-z0-9_-]{1,40}$", options: .regularExpression) != nil
    else { return nil }
    let digest = SHA256.hash(data: Data(environmentId.utf8))
    let envHash = digest.prefix(12).map { String(format: "%02x", $0) }.joined()
    return "\(envHash)_\(botId)"
  }

  private static func isValidBotImageTag(_ tag: String) -> Bool {
    tag.range(of: "^[a-f0-9]{16}$", options: .regularExpression) != nil
  }

  private static func cleanupBotNotificationIcons(
    in dir: URL,
    prefix: String,
    exceptFileName: String? = nil
  ) {
    guard let items = try? FileManager.default.contentsOfDirectory(
      at: dir,
      includingPropertiesForKeys: nil
    ) else { return }
    let versionPrefix = "\(prefix)_"
    for item in items {
      let name = item.lastPathComponent
      if name == exceptFileName { continue }
      if name.hasPrefix(versionPrefix), name.hasSuffix(".png") {
        let start = name.index(name.startIndex, offsetBy: versionPrefix.count)
        let end = name.index(name.endIndex, offsetBy: -4)
        if start < end, isValidBotImageTag(String(name[start..<end])) {
          try? FileManager.default.removeItem(at: item)
        }
      }
    }
  }

  private static func decodeDownsampledBotImage(_ raw: Data, maxPixelSize: Int = 384) -> UIImage? {
    guard let source = CGImageSourceCreateWithData(raw as CFData, nil) else { return nil }
    if let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any] {
      let width = props[kCGImagePropertyPixelWidth] as? Int ?? 0
      let height = props[kCGImagePropertyPixelHeight] as? Int ?? 0
      if width <= 0 || height <= 0 || width > 8192 || height > 8192 {
        return nil
      }
    }
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceShouldCacheImmediately: true,
      kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
    ]
    guard let cgImage = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
      return nil
    }
    return UIImage(cgImage: cgImage)
  }

  private static func saveBotNotificationIcon(
    environmentId: String,
    botId: String,
    imageTag: String,
    imageBase64: String
  ) -> Bool {
    guard isValidBotImageTag(imageTag),
      let dir = botNotificationIconDir(),
      let prefix = botNotificationIconPrefix(environmentId: environmentId, botId: botId),
      let raw = Data(base64Encoded: imageBase64, options: .ignoreUnknownCharacters),
      !raw.isEmpty,
      raw.count <= 512 * 1024,
      let source = decodeDownsampledBotImage(raw)
    else { return false }
    let fileUrl = dir.appendingPathComponent("\(prefix)_\(imageTag).png")
    let size: CGFloat = 192
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = false
    let renderer = UIGraphicsImageRenderer(size: CGSize(width: size, height: size), format: format)
    let circular = renderer.image { _ in
      let rect = CGRect(x: 0, y: 0, width: size, height: size)
      UIBezierPath(ovalIn: rect).addClip()
      let srcSize = source.size
      let scale = max(size / max(srcSize.width, 1), size / max(srcSize.height, 1))
      let drawWidth = srcSize.width * scale
      let drawHeight = srcSize.height * scale
      let drawRect = CGRect(
        x: (size - drawWidth) / 2,
        y: (size - drawHeight) / 2,
        width: drawWidth,
        height: drawHeight
      )
      source.draw(in: drawRect)
    }
    guard let png = circular.pngData() else { return false }
    botIconFileLock.lock()
    defer { botIconFileLock.unlock() }
    do {
      try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
      try png.write(to: fileUrl, options: [.atomic])
      cleanupBotNotificationIcons(in: dir, prefix: prefix, exceptFileName: fileUrl.lastPathComponent)
      return true
    } catch {
      return false
    }
  }

  private static func removeBotNotificationIcon(environmentId: String, botId: String) {
    guard let dir = botNotificationIconDir(),
      let prefix = botNotificationIconPrefix(environmentId: environmentId, botId: botId)
    else { return }
    botIconFileLock.lock()
    defer { botIconFileLock.unlock() }
    cleanupBotNotificationIcons(in: dir, prefix: prefix)
  }

  private func shareFile(url: URL, title: String, sourceIdentifier: String, promise: Promise) throws {
    guard let presenter = appContext?.utilities?.currentViewController() else {
      throw NSError(
        domain: "T3NativePresentation",
        code: 2,
        userInfo: [NSLocalizedDescriptionKey: "The presenting screen is no longer open."]
      )
    }
    try presentFileShare(
      url: url,
      title: title,
      source: presentationSources.view(for: sourceIdentifier),
      presenter: presenter,
      promise: promise
    )
  }
}
