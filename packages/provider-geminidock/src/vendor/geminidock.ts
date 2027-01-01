/*
GeminiDock https://github.com/hejingzhouai/geminidock
MIT License

Copyright (c) 2026 GeminiDock contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
// Embedded as text for the single-file server build. Keep the original source line breaks.
// 元のソースとの違い: Gemini アプリの日本語表示（1.159.5 の文言）と「Choose model」を画面の判定に追加。新しい会話でもモデルの指定を反映。フォルダメニューが開き損ねたときと、接続済みのフォルダが一覧に無いときのリトライを追加。停止時の会話の返却待ちに上限を追加。Gemini に送る文とエラーを英語に変更（画面では client-runtime の geminiDockCopy が翻訳）。
export const revision = "e0f7c71e9387062ebeb22c651f088eb21c1ef572";
export const sources = {
  LICENSE: `MIT License

Copyright (c) 2026 GeminiDock contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`,
  "ax_helper.swift": `import Cocoa
import ApplicationServices
import Darwin
import Foundation
import IOKit.pwr_mgt

// MARK: - Exit codes
// 0: success
// 10: missing Accessibility permission
// 11: Gemini.app not installed or failed to launch / no main window
// 12: failed to switch to Task mode / start new task
// 13: failed to connect folder (or target outside connected roots / no idle mounted conversation)
// 14: failed to input prompt or submit
// 2: invalid CLI arguments

let kGeminiBundleID = "com.google.GeminiMacOS" // 依据: /Applications/Gemini.app/Contents/Info.plist CFBundleIdentifier; 实测: v1.153.4.1690 一致
let kGeminiAppPath = "/Applications/Gemini.app" // 依据: 本机安装路径; 实测: 存在且可执行
let kDefaultPlistRelPath = "Library/Preferences/com.google.GeminiMacOS.plist" // 依据: Gemini.app UserDefaults 域 com.google.GeminiMacOS; 实测: 按账号别名存 <user_alias>_connected_folders_bookmarks
let kDefaultAccountConfigRelPath = "Library/Application Support/com.google.GeminiMacOS/account_config" // 依据: Gemini.app argo.auth.AccountManagerConfig protobuf; 实测: field 4 为 active_user_alias（如 user1/user2/user3）
let kConnectedFoldersPlistKeySuffix = "_connected_folders_bookmarks" // 依据: 实测多账号 plist 确认按账号别名分键存储 (<user_alias>_connected_folders_bookmarks)
let kRecommendedRoots: [String] = { // 依据: 默认推荐父目录，可用 GEMINI_APP_RUN_PARENT_ROOTS 覆盖
    if let raw = ProcessInfo.processInfo.environment["GEMINI_APP_RUN_PARENT_ROOTS"], !raw.isEmpty {
        let parts = raw.split { $0 == ":" || $0 == "," }.map { String($0).trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        if !parts.isEmpty { return parts }
    }
    return [
        NSHomeDirectory() + "/work",
        NSHomeDirectory() + "/Projects",
    ]
}() // 默认推荐父目录，可用 GEMINI_APP_RUN_PARENT_ROOTS 覆盖

let kDefaultMaxAXDepth = 25 // 依据: 继承原 ax_helper.swift 对 Gemini v1.153 AX 树深度预留; 实测: 目标控件均在 depth<=18 命中; 未验证: 大版本 UI 改版后是否需调大
let kDefaultPollIntervalMs: UInt32 = 80 // 依据: 兼顾 AX IPC 开销与响应速度; 实测: 正常负载下每轮查询 <30ms; 未验证: 15 槽并发高负载下是否需微调
let kMenuPollIntervalMs: UInt32 = 25 // 依据: 仅在显式 prepare-pool / --allow-folder-menu 建槽时轮询 AXMenu; 实测: 20-30ms 轮询可快速点选关闭; 未验证: 满载时最优间隔
let kFolderMenuPressTimeoutSec: Float = 4.0 // 依据: ConnectedFolderNSMenu 走同步 NSMenu.popUp 会阻塞 AXPress 返回,仅限显式建槽路径使用; 实测: 点选后 0.34-0.61s 返回; 未验证: 目录 >50 个时耗时
let kFolderMenuAppearTimeoutSec: Double = 2.5 // 依据: 显式建槽路径等待 AXMenu 出现上限; 实测: 0.16-0.33s 出现; 未验证: 极高负载首次弹窗上限
let kMenuCloseWaitSec: Double = 3.0 // 依据: 显式建槽路径点选或取消菜单后等待异步 AXPress 收尾; 实测: 0.16-0.27s 返回; 未验证: 异常卡死场景
let kFolderMenuOpenMaxAttempts = 3 // フォーカス切替などでフォルダ一覧が開き損ねたときの再試行上限
let kFolderMenuRetryDelayUs: UInt32 = 300_000 // 再試行前の待機（0.3s）
let kMainWindowMinHeight: CGFloat = 200 // 依据: 过滤迷你对话/工具浮层窗口; 实测: 主窗口高度 882-893px; 未验证: 极小缩放窗口
let kAppLaunchTimeoutSec: Double = 15.0 // 依据: 冷启动 Gemini.app 预留; 实测: 已运行时 0s; 未验证: 冷机首次启动耗时
let kWindowAppearTimeoutSec: Double = 5.0 // 依据: 无主窗口时后台重建主窗口等待上限; 实测: 已有窗口 0s; 未验证: 关窗重建极限耗时
let kModeSwitchTimeoutSec: Double = 4.0 // 依据: 新建对话与切任务模式等待 AX 树刷新; 实测: 0.25-0.35s 完成; 未验证: 慢网/高负载上限
let kSendEnableTimeoutSec: Double = 3.0 // 依据: AXValue 写入后等待 send_button 启用; 实测: 0.2-0.3s 启用; 未验证: 超长提示词场景
let kSubmitVerifyHalfTimeoutSec: Double = 2.5 // 依据: 首次按发送后确认已提交,超时后台重试一次(总 5s); 实测: 0.5-0.8s 出现 stop_button 且输入框清空; 未验证: 网络抖动场景
let kBackupPromptPostDispatchWaitSec: Double = 1.5 // 依据: 派发后短窗检测立即弹出的备份上限提示卡片,同时不拖慢并发派发锁; 实测: 晚弹卡片由轮询阶段 dismiss-backup-prompt 兜底; 未验证: 不同体量目录首次弹窗延迟分布
let kSkipPostWaitSettleUs: UInt32 = 150_000 // 依据: 12-11 并发锁优化，--skip-post-wait 模式下点击发送后仅等待 150ms 让 SwiftUI 接收点击即放锁，其余等生成开始与晚弹备份卡片移到锁外轮询阶段处理
let kSkipPostWaitQuickVerifySec: Double = 0.3 // 依据: 12-11 并发锁优化，--skip-post-wait 模式下锁内快速确认窗口上限 0.3s，不阻塞后续高优状态查询与停对话
let kBackupPromptDismissWaitSec: Double = 2.0 // 依据: 后台 AXPress「继续」后等待备份上限卡片消失确认; 实测: AXPress 后 SwiftUI 卡片 0.2-0.5s 移除; 未验证: 高负载极限刷新耗时
let kMaxReuseScanCandidates = 15 // 依据: 侧边栏复用扫描候选上限,平衡冷启动发现成功率与派发耗时; 实测: 15 条以内扫描 <2s; 未验证: 超长历史列表场景
let kSidebarToggleTimeoutSec: Double = 1.5 // 依据: 侧边栏折叠时后台按 sidebar_toggle 等待会话列表出现; 实测: 0.2-0.4s 展开; 未验证: 高负载极限耗时
let kConvSwitchTimeoutSec: Double = 1.5 // 依据: 侧边栏 AXPress 切换会话后等待输入区与挂载标签就绪; 实测: 0.25-0.5s 渲染完成; 未验证: 长对话渲染上限
let kSidebarScrollParentMaxHops = 12 // 依据: 从 sidebar.conversation 按钮沿 AXParent 向上找侧栏 AXScrollArea 的最大层数; 未验证: 大版本嵌套加深时需调大
let kSidebarScrollStep: Double = 0.08 // 依据: 侧栏懒加载每屏约 20 条,按 0.08 步进约 13 步覆盖全表且相邻屏有重叠不漏项; 未验证: 超过 300 条会话时需调小步长
let kSidebarMaxScrollSteps = 25 // 依据: 侧栏滚动查找最大步数上限,防止异常滚动条死循环并控制单次查询耗时在 4s 内; 未验证: 超长历史列表场景
let kSidebarScrollSettleUs: UInt32 = 150_000 // 依据: 调整 AXVerticalScrollBar 后等待 SwiftUI 懒加载列表渲染新行的时间(150ms); 未验证: 高负载下是否需加长
let kSidebarScrollRestoreUs: UInt32 = 100_000 // 依据: 还原侧栏滚动位置后等待 AXValue 稳定再读回确认的时间(100ms); 未验证: 高负载下是否需加长
let kRenameMenuAppearTimeoutSec: Double = 2.0 // 依据: 侧栏会话打开菜单等待 AXMenu 出现上限，避免无菜单时拖慢派发
let kRenameFieldAppearTimeoutSec: Double = 4.5 // 依据: 点击重命名菜单项后等待标题输入框(AXTextField)出现上限，兼容刚派发消息渲染高峰
let kRenameConfirmWaitSec: Double = 1.5 // 依据: 提交新标题后等待输入框收起与侧栏标题刷新上限
let kRenameMenuScanDepth = 16 // 依据: 扫描主窗口与侧栏内 AXMenu 的深度上限，与 listSidebarConversations 一致
let kRenameMenuItemDepth = 8 // 依据: AXMenu 内部扫描 AXMenuItem 的深度上限，与 withBackgroundFolderMenu 一致
let kRenameParentMaxHops = 3 // 依据: 从 sidebar.conversation 按钮沿 AXParent 向上找行容器与更多按钮的最大层数
let kRenamePollIntervalMs: UInt32 = 40 // 依据: 侧栏重命名菜单与输入框轮询间隔 40ms，兼顾响应速度与 AX IPC 开销

struct JSONResult: Codable {
    var ok: Bool
    var code: Int
    var message: String?
    var error: String?
    var folder_mode: String?
    var mount_dir: String?
    var target_dir: String?
    var foreground_sec: Double?
    var prev_app: String?
    var window_title: String?
    var trusted: Bool?
    var gemini_running: Bool?
    var gemini_installed: Bool?
    var connected_folders: [String]?
    var active_user_alias: String?
    var recommended_roots: [String: Bool]?
    var backup_skipped: Bool?
    var conv_id: String?
    var dispatch_mode: String?
    var pool_all_busy: Bool?
    var invalid_convs: [String]?
    var desktop_restored: Bool?
    var gemini_prev_state: String?
    var restore_steps: [String]?
    var restore_sec: Double?
    var conv_found: Bool?
    var in_progress: Bool?
    var needs_attention: Bool?
    var sidebar_busy: Bool?
    var has_stop_button: Bool?
    var sidebar_desc: String?
    var continued: Bool?
    var sidebar_scrolled: Bool?
    var sidebar_scroll_before: Double?
    var sidebar_scroll_after: Double?
    var press_fallback_selected: Bool?
    var stopped: Bool?
    var tool_allowed: String?
    var attention_text: String?
    var attention_details: String?
    var attention_choices: [String]?
    var attention_answered: Bool?
    var renamed: Bool?
    var conv_title: String?
    var model_tier: String?
    var model_readable: Bool?
    var model_changed: Bool?
    var available_models: [String]?
    var composer_ready: Bool?
    var composer_has_draft: Bool?
    var composer_draft_len: Int?
    var composer_draft_text: String?
    var slot_idle_ready: Bool?
    var step_timings_ms: [String: Double]?
    var screen_locked: Bool?
    var display_asleep: Bool?
    var password_required: Bool?
    var keybag_lock_state: Int?
    var grace_remaining_sec: Int?
    var screen_saver_running: Bool?
    var window_unavailable_reason: String?
}

func emitAndExit(_ res: JSONResult) -> Never {
    releaseDisplaySleepAssertion()
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.withoutEscapingSlashes]
    if let data = try? encoder.encode(res), let s = String(data: data, encoding: .utf8) {
        print(s)
    } else {
        print("{\\"ok\\":\\(res.ok),\\"code\\":\\(res.code)}")
    }
    fflush(stdout)
    exit(Int32(res.code))
}

// MARK: - Path & Plist Connected Folder Helpers

func canonicalPath(_ raw: String) -> String {
    var s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    if s == "~" {
        s = NSHomeDirectory()
    } else if s.hasPrefix("~/") {
        s = NSHomeDirectory() + String(s.dropFirst(1))
    }
    if let resolved = realpath(s, nil) {
        defer { free(resolved) }
        return String(cString: resolved)
    }
    let url = URL(fileURLWithPath: s).standardizedFileURL.resolvingSymlinksInPath()
    return url.path
}

func plistPath() -> String {
    if let custom = ProcessInfo.processInfo.environment["GEMINI_APP_RUN_PLIST"], !custom.isEmpty {
        return canonicalPath(custom)
    }
    return NSHomeDirectory() + "/" + kDefaultPlistRelPath
}

func isAllowedMountRoot(_ path: String) -> Bool {
    if path == "/" || path == "/Users" || path == "/Volumes" || path == "/tmp" || path == "/private/tmp" {
        return false
    }
    return path.hasPrefix("/")
}

func isPath(_ targetCanonical: String, under rootCanonical: String) -> Bool {
    guard isAllowedMountRoot(rootCanonical) else { return false }
    if targetCanonical == rootCanonical { return true }
    let prefix = rootCanonical.hasSuffix("/") ? rootCanonical : (rootCanonical + "/")
    return targetCanonical.hasPrefix(prefix)
}

func accountConfigPath() -> String? {
    if let custom = ProcessInfo.processInfo.environment["GEMINI_APP_RUN_ACCOUNT_CONFIG"] {
        let trimmed = custom.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : canonicalPath(trimmed)
    }
    if let customPlist = ProcessInfo.processInfo.environment["GEMINI_APP_RUN_PLIST"],
       !customPlist.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        // 测试或自定义 plist 未显式指定 GEMINI_APP_RUN_ACCOUNT_CONFIG 时，不读取宿主机真实 account_config，避免跨环境串扰
        return nil
    }
    return NSHomeDirectory() + "/" + kDefaultAccountConfigRelPath
}

func readProtobufVarint(_ bytes: [UInt8], offset: inout Int) -> UInt64? {
    var result: UInt64 = 0
    var shift: UInt64 = 0
    while offset < bytes.count {
        let byte = bytes[offset]
        offset += 1
        if shift == 63 && byte > 1 {
            return nil
        }
        result |= UInt64(byte & 0x7F) << shift
        if (byte & 0x80) == 0 {
            return result
        }
        shift += 7
        if shift > 63 {
            return nil
        }
    }
    return nil
}

/// 解析 Gemini.app \`account_config\`（protobuf \`argo.auth.AccountManagerConfig\`）中的 field 4 (\`active_user_alias\`)。
func parseActiveUserAliasFromAccountConfigData(_ data: Data) -> String? {
    let bytes = [UInt8](data)
    var offset = 0
    var activeAlias: String? = nil

    while offset < bytes.count {
        guard let tag = readProtobufVarint(bytes, offset: &offset) else { return nil }
        let fieldNumber = tag >> 3
        let wireType = tag & 0x7
        guard fieldNumber > 0 else { return nil }

        switch wireType {
        case 0: // varint
            guard readProtobufVarint(bytes, offset: &offset) != nil else { return nil }
        case 1: // 64-bit
            guard bytes.count - offset >= 8 else { return nil }
            offset += 8
        case 2: // length-delimited
            guard let lenU64 = readProtobufVarint(bytes, offset: &offset),
                  lenU64 <= UInt64(bytes.count - offset) else { return nil }
            let len = Int(lenU64)
            let start = offset
            offset += len
            if fieldNumber == 4 {
                if len == 0 {
                    activeAlias = nil
                } else {
                    guard let raw = String(bytes: bytes[start..<offset], encoding: .utf8) else { return nil }
                    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !trimmed.isEmpty,
                          trimmed == raw,
                          trimmed.unicodeScalars.allSatisfy({ $0.value >= 0x21 && $0.value <= 0x7E }) else {
                        return nil
                    }
                    activeAlias = trimmed
                }
            }
        case 5: // 32-bit
            guard bytes.count - offset >= 4 else { return nil }
            offset += 4
        default:
            return nil
        }
    }
    return activeAlias
}

func resolveActiveUserAlias() -> String? {
    if let raw = ProcessInfo.processInfo.environment["GEMINI_APP_RUN_USER_ALIAS"]?.trimmingCharacters(in: .whitespacesAndNewlines),
       !raw.isEmpty {
        return raw
    }
    if let cfgPath = accountConfigPath(),
       let data = try? Data(contentsOf: URL(fileURLWithPath: cfgPath)),
       let alias = parseActiveUserAliasFromAccountConfigData(data) {
        return alias
    }
    return nil
}

func connectedFolderBookmarkDicts(in dict: NSDictionary, activeUserAlias: String?) -> [[String: Data]] {
    if let alias = activeUserAlias, !alias.isEmpty {
        let key = alias + kConnectedFoldersPlistKeySuffix
        if let bms = dict[key] as? [String: Data] {
            return [bms]
        }
        return []
    }
    var out: [[String: Data]] = []
    let keys = (dict.allKeys as? [String] ?? []).sorted()
    for key in keys {
        let isBookmarkKey = (key.count > kConnectedFoldersPlistKeySuffix.count && key.hasSuffix(kConnectedFoldersPlistKeySuffix))
            || key == "connected_folders_bookmarks"
        guard isBookmarkKey, let bms = dict[key] as? [String: Data] else { continue }
        out.append(bms)
    }
    return out
}

func readAuthorizedConnectedFolders(activeUserAlias: String? = resolveActiveUserAlias()) -> [String] {
    let path = plistPath()
    guard let dict = NSDictionary(contentsOfFile: path) else { return [] }
    var paths: Set<String> = []

    for bms in connectedFolderBookmarkDicts(in: dict, activeUserAlias: activeUserAlias) {
        for (_, data) in bms {
            // 优先通过 resourceValues 读取书签路径，避免在 macOS 27.3 下每次调用
            // URL(resolvingBookmarkData:) 消费 Gemini.app 应用沙盒扩展向 stderr 打印 sandbox_extension_consume failed: 22。
            if let vals = URL.resourceValues(forKeys: [.pathKey], fromBookmarkData: data),
               let rawPath = vals.path, !rawPath.isEmpty {
                let p = canonicalPath(rawPath)
                if isAllowedMountRoot(p) && FileManager.default.fileExists(atPath: p) {
                    paths.insert(p)
                    continue
                }
            }
            var isStale = false
            if let url = try? URL(
                resolvingBookmarkData: data,
                options: [.withoutUI, .withoutMounting],
                relativeTo: nil,
                bookmarkDataIsStale: &isStale
            ), !isStale {
                let p = canonicalPath(url.path)
                if isAllowedMountRoot(p) {
                    paths.insert(p)
                }
            }
        }
    }
    if ProcessInfo.processInfo.environment["GEMINI_APP_RUN_PLIST"] != nil,
       let testArr = dict["test_connected_folders"] as? [String] {
        for raw in testArr {
            let p = canonicalPath(raw)
            if isAllowedMountRoot(p) {
                paths.insert(p)
            }
        }
    }
    return paths.sorted()
}

func findBestConnectedRoot(targetCanonical: String, roots: [String]) -> String? {
    var best: String? = nil
    for raw in roots {
        let r = canonicalPath(raw)
        guard isPath(targetCanonical, under: r) else { continue }
        if best == nil || r.count > best!.count {
            best = r
        }
    }
    return best
}

func recommendedRootsStatus(connected: [String]) -> [String: Bool] {
    var out: [String: Bool] = [:]
    for r in kRecommendedRoots {
        let canon = canonicalPath(r)
        out[canon] = connected.contains(canon)
    }
    return out
}

// MARK: - AX Helpers

func axAttr(_ el: AXUIElement, _ name: String) -> AnyObject? {
    var val: AnyObject?
    let err = AXUIElementCopyAttributeValue(el, name as CFString, &val)
    return err == .success ? val : nil
}

func axString(_ el: AXUIElement, _ name: String) -> String {
    return axAttr(el, name) as? String ?? ""
}

func axBool(_ el: AXUIElement, _ name: String) -> Bool? {
    if let b = axAttr(el, name) as? Bool { return b }
    if let n = axAttr(el, name) as? NSNumber { return n.boolValue }
    return nil
}

func axActions(_ el: AXUIElement) -> [String] {
    var names: CFArray?
    if AXUIElementCopyActionNames(el, &names) == .success, let arr = names as? [String] {
        return arr
    }
    return []
}

func axChildren(_ el: AXUIElement) -> [AXUIElement] {
    return axAttr(el, kAXChildrenAttribute) as? [AXUIElement] ?? []
}

func axFrame(_ el: AXUIElement) -> CGRect? {
    var pt = CGPoint.zero
    var sz = CGSize.zero
    guard let pVal = axAttr(el, kAXPositionAttribute),
          let sVal = axAttr(el, kAXSizeAttribute) else { return nil }
    guard AXValueGetValue(pVal as! AXValue, .cgPoint, &pt),
          AXValueGetValue(sVal as! AXValue, .cgSize, &sz) else { return nil }
    return CGRect(origin: pt, size: sz)
}

func axFind(_ el: AXUIElement, maxDepth: Int = kDefaultMaxAXDepth, depth: Int = 0, pred: (AXUIElement) -> Bool) -> AXUIElement? {
    if pred(el) { return el }
    if depth >= maxDepth { return nil }
    for c in axChildren(el) {
        if let f = axFind(c, maxDepth: maxDepth, depth: depth + 1, pred: pred) {
            return f
        }
    }
    return nil
}

func axFindAll(_ el: AXUIElement, maxDepth: Int = kDefaultMaxAXDepth, depth: Int = 0, pred: (AXUIElement) -> Bool, out: inout [AXUIElement]) {
    if pred(el) { out.append(el) }
    if depth >= maxDepth { return }
    for c in axChildren(el) {
        axFindAll(c, maxDepth: maxDepth, depth: depth + 1, pred: pred, out: &out)
    }
}

@discardableResult
func axPress(_ el: AXUIElement) -> AXError {
    return AXUIElementPerformAction(el, kAXPressAction as CFString)
}

@discardableResult
func axCancel(_ el: AXUIElement) -> AXError {
    return AXUIElementPerformAction(el, kAXCancelAction as CFString)
}

func waitUntil(timeoutSec: Double, intervalMs: UInt32 = kDefaultPollIntervalMs, _ cond: () -> Bool) -> Bool {
    let deadline = Date().addingTimeInterval(timeoutSec)
    while Date() < deadline {
        if cond() { return true }
        usleep(intervalMs * 1000)
    }
    return cond()
}

// MARK: - Process Helper (Strictly Background, No Window Raising)

func runProcess(_ path: String, _ args: [String]) -> Int32 {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: path)
    p.arguments = args
    p.standardOutput = FileHandle.nullDevice
    p.standardError = FileHandle.nullDevice
    do {
        try p.run()
        p.waitUntilExit()
        return p.terminationStatus
    } catch {
        return -1
    }
}

// MARK: - Gemini Window Helpers

func getGeminiApp() -> NSRunningApplication? {
    return NSRunningApplication.runningApplications(withBundleIdentifier: kGeminiBundleID).first
}

func ensureGeminiRunning() -> NSRunningApplication? {
    // 绝不恢复隐藏或激活窗口：实测隐藏/最小化状态下 AX 树和全部后台复用派发均可用。
    if let app = getGeminiApp() {
        return app
    }
    guard FileManager.default.fileExists(atPath: kGeminiAppPath) else { return nil }
    // -g 后台启动不激活，-j 隐藏启动不弹出窗口
    _ = runProcess("/usr/bin/open", ["-g", "-j", "-a", kGeminiAppPath])
    _ = waitUntil(timeoutSec: kAppLaunchTimeoutSec, intervalMs: 250) { getGeminiApp() != nil }
    usleep(800_000) // 依据: 冷启动后等待 AX 树初始化; 未验证: 极慢冷启是否需更久
    return getGeminiApp()
}

func getMainWindow(_ axApp: AXUIElement) -> AXUIElement? {
    let windows = axAttr(axApp, kAXWindowsAttribute) as? [AXUIElement] ?? []
    let candidates = windows.filter { w in
        let sub = axString(w, kAXSubroleAttribute)
        let id = axString(w, "AXIdentifier")
        if sub != "AXStandardWindow" || id == "open-panel" { return false }
        if let f = axFrame(w), f.height < kMainWindowMinHeight { return false }
        return true
    }
    if let main = candidates.first(where: { let t = axString($0, kAXTitleAttribute); return t == "Gemini" || t.hasPrefix("Gemini -") || t.hasPrefix("Gemini –") }) {
        return main
    }
    return candidates.first
}

func getOpenPanel(_ axApp: AXUIElement) -> AXUIElement? {
    let windows = axAttr(axApp, kAXWindowsAttribute) as? [AXUIElement] ?? []
    return windows.first { axString($0, "AXIdentifier") == "open-panel" }
}

let kGracePasswordSafetyMarginSec: Double = 5.0 // 依据: 宽限期安全裕量 5s，涵盖立即锁屏(⌘⌃Q)、“需要密码=立即”及宽限期临界到期
let kWakeCaffeinateDurationSec: Int = 8 // 依据: 覆盖 6s 唤醒轮询窗口且自动退出，不阻止后续系统自动熄屏
let kWakePollTimeoutSec: Double = 6.0 // 依据: 兼容双屏/外接显示器从息屏握手恢复并重新暴露 AX 窗口的过渡耗时
let kWakeFallbackStopSaverDelaySec: Double = 0.6 // 依据: 唤醒 0.6s 后仍处于免密锁盾态则兜底调用 SACScreenSaverStopNow
let kWakeStopSaverRetryIntervalSec: Double = 0.8 // 依据: 屏幕点亮后若免密屏保护盾尚未解除，按 0.8s 节流重试 SACScreenSaverStopNow，避免黑屏首帧失效后干等超时
let kWakeMaxStopSaverAttempts: Int = 3 // 依据: 单次安全唤醒最多尝试 3 次 SACScreenSaverStopNow，避免高频重复调用私有框架接口
let kWakePollIntervalMs: UInt32 = 150 // 依据: 唤醒过渡期每 150ms 采样一次，兼顾响应速度与系统查询开销
let kWakeTransientIndeterminateMaxSec: Double = 1.2 // 依据: 唤醒解盾过渡期允许瞬态 nil 最多防抖 1.2s，超时仍无法确认宽限状态则严格按 fail-safe 中止

struct ScreenLockSleepSnapshot {
    let screenLocked: Bool
    let displayAsleep: Bool
    let lockUIShowing: Bool?
    let keybagLockState: Int32?
    let screenLockedTime: Double?
    let screenSaverRunning: Bool
    let timestamp: Double

    /// 返回免密宽限期剩余秒数（仅在锁屏态且存在有效正时间戳时有值）。
    var graceRemainingSec: Int? {
        guard screenLocked, let lockedTime = screenLockedTime, lockedTime > 0 else { return nil }
        return max(0, Int(floor(lockedTime - timestamp)))
    }

    /// 明确的真密码锁屏信号（不含瞬态 nil 缺失）：命中任一项即确认需要密码解锁，须零延迟拦截或中止唤醒。
    var definitivePasswordLockDetail: String? {
        guard screenLocked else { return nil }
        if lockUIShowing == true {
            return "The password screen is showing"
        }
        if let state = keybagLockState, !(state == 0 || state == 2 || state == 3) {
            return "It must be unlocked with a password"
        }
        if let lockedTime = screenLockedTime {
            if lockedTime <= 0 {
                return "The lock grace period could not be checked"
            }
            if timestamp + kGracePasswordSafetyMarginSec >= lockedTime {
                return "The lock grace period has passed"
            }
        }
        return nil
    }

    /// 锁屏态下关键诊断信号缺失（解盾过渡期瞬态 nil 或私有框架查询失败）。
    var indeterminateDetail: String? {
        guard screenLocked else { return nil }
        if lockUIShowing == nil { return "The lock screen state could not be read" }
        if keybagLockState == nil { return "The lock state could not be read" }
        if screenLockedTime == nil { return "The lock grace period is unknown" }
        return nil
    }

    /// 严格 fail-safe 判定是否需要密码解锁：明确真锁屏或任何关键信号缺失一律返回 true，宁可不唤醒也不误亮屏。
    var isPasswordRequiredFailSafe: Bool {
        guard screenLocked else { return false }
        return definitivePasswordLockDetail != nil || indeterminateDetail != nil
    }
}

enum MainWindowUnavailableReason: String {
    case passwordLocked = "password_locked"
    case wakeAbortedPasswordLocked = "wake_aborted_password_locked"
    case wakeAbortedIndeterminate = "wake_aborted_indeterminate"
    case wakeTimeoutScreenLocked = "wake_timeout_screen_locked"
    case wakeTimeoutDisplayAsleep = "wake_timeout_display_asleep"
    case wakeTimeoutNoWindow = "wake_timeout_no_window"
    case noMainWindow = "no_main_window"
}

struct MainWindowFailureContext {
    let reason: MainWindowUnavailableReason
    let snapshot: ScreenLockSleepSnapshot
    let detail: String?
}

enum WakeLoopOutcome<Window> {
    case window(Window)
    case failed(MainWindowFailureContext)
}

func isScreenLocked() -> Bool {
    guard let dict = CGSessionCopyCurrentDictionary() as? [String: Any] else { return false }
    if let locked = dict["CGSSessionScreenIsLocked"] as? Bool { return locked }
    if let num = dict["CGSSessionScreenIsLocked"] as? NSNumber { return num.boolValue }
    return false
}

func isDisplayAsleep() -> Bool {
    return CGDisplayIsAsleep(CGMainDisplayID()) != 0
}

private typealias MKBGetDeviceLockStateFn = @convention(c) (CFDictionary?) -> Int32
private typealias NotifyRegisterCheckFn = @convention(c) (UnsafePointer<CChar>, UnsafeMutablePointer<Int32>) -> UInt32
private typealias NotifyGetStateFn = @convention(c) (Int32, UnsafeMutablePointer<UInt64>) -> UInt32
private typealias NotifyCancelFn = @convention(c) (Int32) -> UInt32
private typealias SACScreenSaverIsRunningFn = @convention(c) () -> Int32
private typealias SACScreenSaverStopNowFn = @convention(c) () -> Void

private enum LockStateBridge {
    static let mkbGetDeviceLockState: MKBGetDeviceLockStateFn? = {
        guard let handle = dlopen("/System/Library/PrivateFrameworks/MobileKeyBag.framework/MobileKeyBag", RTLD_LAZY),
              let sym = dlsym(handle, "MKBGetDeviceLockState") else {
            return nil
        }
        return unsafeBitCast(sym, to: MKBGetDeviceLockStateFn.self)
    }()

    static let loginFrameworkHandle: UnsafeMutableRawPointer? = {
        dlopen("/System/Library/PrivateFrameworks/login.framework/login", RTLD_LAZY)
    }()

    static let sacScreenSaverIsRunning: SACScreenSaverIsRunningFn? = {
        guard let handle = loginFrameworkHandle,
              let sym = dlsym(handle, "SACScreenSaverIsRunning") else {
            return nil
        }
        return unsafeBitCast(sym, to: SACScreenSaverIsRunningFn.self)
    }()

    static let sacScreenSaverStopNow: SACScreenSaverStopNowFn? = {
        guard let handle = loginFrameworkHandle,
              let sym = dlsym(handle, "SACScreenSaverStopNow") else {
            return nil
        }
        return unsafeBitCast(sym, to: SACScreenSaverStopNowFn.self)
    }()

    // Darwin 的 RTLD_DEFAULT 在 C 头中定义为 (void *)-2，Swift 下通过 UnsafeMutableRawPointer 构造避免模块宏差异。
    static let rtldDefault = UnsafeMutableRawPointer(bitPattern: -2)
    static let notifyRegisterCheck: NotifyRegisterCheckFn? = {
        guard let sym = dlsym(rtldDefault, "notify_register_check") else { return nil }
        return unsafeBitCast(sym, to: NotifyRegisterCheckFn.self)
    }()
    static let notifyGetState: NotifyGetStateFn? = {
        guard let sym = dlsym(rtldDefault, "notify_get_state") else { return nil }
        return unsafeBitCast(sym, to: NotifyGetStateFn.self)
    }()
    static let notifyCancel: NotifyCancelFn? = {
        guard let sym = dlsym(rtldDefault, "notify_cancel") else { return nil }
        return unsafeBitCast(sym, to: NotifyCancelFn.self)
    }()
}

/// 读取 CGSSessionScreenLockedTime（Unix 秒时间戳，兼容 Double/Int/NSNumber）；缺失返回 nil。
func getScreenLockedTime() -> Double? {
    guard let dict = CGSessionCopyCurrentDictionary() as? [String: Any],
          let raw = dict["CGSSessionScreenLockedTime"] else {
        return nil
    }
    if let d = raw as? Double { return d }
    if let i = raw as? Int { return Double(i) }
    if let num = raw as? NSNumber { return num.doubleValue }
    return nil
}

/// 返回免密宽限期剩余秒数（仅在锁屏态且存在时间戳时有值）。
func getGraceRemainingSec() -> Int? {
    return readScreenLockSleepSnapshot().graceRemainingSec
}

/// 查询屏保是否正在运行（login.framework 符号缺失时返回 false）。
func isScreenSaverRunning() -> Bool {
    guard let fn = LockStateBridge.sacScreenSaverIsRunning else { return false }
    return fn() != 0
}

/// 查询 macOS Keybag 锁状态：0=Unlocked，1=Locked（需密码），2=Locking（免密宽限期），3=Disabled（免密）；符号缺失返回 nil。
func getKeybagLockState() -> Int32? {
    guard let fn = LockStateBridge.mkbGetDeviceLockState else { return nil }
    return fn(nil)
}

/// 查询系统是否正在显示锁屏密码界面（Darwin notify 状态非 0 视为正在显示；符号缺失或查询失败返回 nil，调用方按 fail-safe 处理）。
func isScreenLockUIShowing() -> Bool? {
    guard let registerCheck = LockStateBridge.notifyRegisterCheck,
          let getState = LockStateBridge.notifyGetState,
          let cancel = LockStateBridge.notifyCancel else {
        return nil
    }
    var token: Int32 = 0
    let regStatus = "com.apple.sessionagent.screenLockUIIsShowing".withCString { cName in
        registerCheck(cName, &token)
    }
    guard regStatus == 0 else { return nil }
    defer { _ = cancel(token) }
    var state: UInt64 = 0
    guard getState(token, &state) == 0 else { return nil }
    return state != 0
}

/// 原子读取一次锁屏/休眠快照：单次调用 CGSessionCopyCurrentDictionary，避免 CGSSessionScreenIsLocked 与 CGSSessionScreenLockedTime 跨调用撕裂。
func readScreenLockSleepSnapshot(now: Double = Date().timeIntervalSince1970) -> ScreenLockSleepSnapshot {
    let dict = CGSessionCopyCurrentDictionary() as? [String: Any]
    let locked: Bool = {
        guard let dict = dict else { return false }
        if let b = dict["CGSSessionScreenIsLocked"] as? Bool { return b }
        if let n = dict["CGSSessionScreenIsLocked"] as? NSNumber { return n.boolValue }
        return false
    }()
    let lockedTime: Double? = {
        guard let dict = dict, let raw = dict["CGSSessionScreenLockedTime"] else { return nil }
        if let d = raw as? Double { return d }
        if let i = raw as? Int { return Double(i) }
        if let n = raw as? NSNumber { return n.doubleValue }
        return nil
    }()
    return ScreenLockSleepSnapshot(
        screenLocked: locked,
        displayAsleep: isDisplayAsleep(),
        lockUIShowing: isScreenLockUIShowing(),
        keybagLockState: getKeybagLockState(),
        screenLockedTime: lockedTime,
        screenSaverRunning: isScreenSaverRunning(),
        timestamp: now
    )
}

/// 严格 fail-safe 判定是否需要密码解锁：未知/缺失/负值/宽限期已到期或余量 <=5s 一律按需要密码处理，宁可不唤醒也不误亮屏。
func isPasswordRequired() -> Bool {
    return readScreenLockSleepSnapshot().isPasswordRequiredFailSafe
}

/// 仅在已二次确认非真密码锁屏态后调用 SACScreenSaverStopNow 解除免密屏保护盾。
func stopScreenSaverIfSafe() {
    let snap = readScreenLockSleepSnapshot()
    guard !snap.isPasswordRequiredFailSafe, let fn = LockStateBridge.sacScreenSaverStopNow else { return }
    fn()
}

private let kDisplaySleepAssertionName = "com.geminidock.ax-helper.prevent-idle-display-sleep"
private let displaySleepAssertionLock = NSLock()
private var displaySleepAssertionID: IOPMAssertionID = 0
private var hasDisplaySleepAssertion = false

/// 幂等创建进程级防显示器空闲息屏断言（PreventUserIdleDisplaySleep），防止长 AX 操作中途再次熄屏。
/// 仅在已通过 fail-safe 安全校验的路径调用；进程退出时系统自动释放，不影响命令结束后按策略自动息屏。
@discardableResult
func acquireDisplaySleepAssertionIfNeeded() -> Bool {
    displaySleepAssertionLock.lock()
    defer { displaySleepAssertionLock.unlock() }
    if hasDisplaySleepAssertion {
        return true
    }
    var assertionID: IOPMAssertionID = 0
    let ret = IOPMAssertionCreateWithName(
        kIOPMAssertionTypePreventUserIdleDisplaySleep as CFString,
        IOPMAssertionLevel(kIOPMAssertionLevelOn),
        kDisplaySleepAssertionName as CFString,
        &assertionID
    )
    if ret == kIOReturnSuccess {
        displaySleepAssertionID = assertionID
        hasDisplaySleepAssertion = true
        return true
    }
    return false
}

/// 立即释放当前进程持有的防显示器空闲息屏断言（真密码锁屏/indeterminate 中止及进程退出前调用）。
func releaseDisplaySleepAssertion() {
    displaySleepAssertionLock.lock()
    defer { displaySleepAssertionLock.unlock() }
    guard hasDisplaySleepAssertion else { return }
    _ = IOPMAssertionRelease(displaySleepAssertionID)
    displaySleepAssertionID = 0
    hasDisplaySleepAssertion = false
}

/// 异步拉起 caffeinate -u -t <seconds>，重定向标准流避免阻塞调用方读取 stdout 管道或拖慢轮询首帧。
private func spawnCaffeinateWake(seconds: Int = kWakeCaffeinateDurationSec) {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/usr/bin/caffeinate")
    p.arguments = ["-u", "-t", String(seconds)]
    p.standardInput = FileHandle.nullDevice
    p.standardOutput = FileHandle.nullDevice
    p.standardError = FileHandle.nullDevice
    try? p.run()
}

/// 纯逻辑安全唤醒状态机：
/// - 入口严格 fail-safe（任何真锁屏或信号缺失均不触发唤醒与保活）；
/// - 仅在同时满足 !screenLocked && !displayAsleep 时才允许返回主窗口，防止息屏残留 AX 句柄绕过；
/// - 轮询中遇明确真密码锁屏信号（lockUIShowing==true / keybag!=0,2,3 / 宽限到期）零延迟中止并回调 onAbort；
/// - 仅对唤醒解盾过渡期的瞬态 nil 缺失做有界防抖（防抖期绝不调 stopSaver），超时仍按 fail-safe 中止并回调 onAbort；
/// - 黑屏态不于第 0 微秒耗尽 stopSaver，待亮屏或初始等待后在安全帧按节流间隔最多重试 maxStopSaverAttempts 次。
func runSafeWakeLoop<Window>(
    timeoutSec: Double = kWakePollTimeoutSec,
    fallbackStopSaverDelaySec: Double = kWakeFallbackStopSaverDelaySec,
    indeterminateDebounceSec: Double = kWakeTransientIndeterminateMaxSec,
    pollIntervalSec: Double = Double(kWakePollIntervalMs) / 1000.0,
    stopSaverRetryIntervalSec: Double = kWakeStopSaverRetryIntervalSec,
    maxStopSaverAttempts: Int = kWakeMaxStopSaverAttempts,
    maxPollIterations: Int? = nil,
    readSnapshot: () -> ScreenLockSleepSnapshot,
    getWindow: () -> Window?,
    spawnWake: () -> Void,
    stopSaver: () -> Void,
    sleepStep: (Double) -> Void,
    onAbort: () -> Void = {}
) -> WakeLoopOutcome<Window> {
    let initialSnap = readSnapshot()
    if initialSnap.isPasswordRequiredFailSafe {
        return .failed(MainWindowFailureContext(
            reason: .passwordLocked,
            snapshot: initialSnap,
            detail: initialSnap.definitivePasswordLockDetail ?? initialSnap.indeterminateDetail
        ))
    }
    if !initialSnap.screenLocked && !initialSnap.displayAsleep {
        if let mw = getWindow() {
            return .window(mw)
        }
        return .failed(MainWindowFailureContext(
            reason: .noMainWindow,
            snapshot: initialSnap,
            detail: nil
        ))
    }

    spawnWake()
    var stopSaverAttempts = 0
    var lastStopSaverTs: Double? = nil
    var triedFallbackStopSaver = false
    // 黑屏态不在屏幕尚未点亮的第 0 微秒耗尽 stopSaver；仅当屏幕已亮且处于免密屏保时立即尝试一次。
    if initialSnap.screenLocked && !initialSnap.isPasswordRequiredFailSafe && initialSnap.screenSaverRunning && !initialSnap.displayAsleep {
        stopSaver()
        stopSaverAttempts = 1
        lastStopSaverTs = initialSnap.timestamp
    }

    let safeTimeoutSec = (timeoutSec.isFinite && timeoutSec >= 0) ? timeoutSec : kWakePollTimeoutSec
    let safeFallbackSec = (fallbackStopSaverDelaySec.isFinite && fallbackStopSaverDelaySec >= 0) ? fallbackStopSaverDelaySec : kWakeFallbackStopSaverDelaySec
    let safeDebounceSec = (indeterminateDebounceSec.isFinite && indeterminateDebounceSec >= 0) ? indeterminateDebounceSec : kWakeTransientIndeterminateMaxSec
    let safeRetryIntervalSec = (stopSaverRetryIntervalSec.isFinite && stopSaverRetryIntervalSec >= 0) ? stopSaverRetryIntervalSec : kWakeStopSaverRetryIntervalSec
    let safeMaxStopAttempts = max(0, maxStopSaverAttempts)

    let startTs = initialSnap.timestamp
    let fallbackStopAt = startTs + safeFallbackSec
    let deadline = startTs + safeTimeoutSec
    var indeterminateSince: Double? = nil
    var iterations = 0

    while true {
        let snap = readSnapshot()
        if !snap.screenLocked && !snap.displayAsleep {
            indeterminateSince = nil
            if let mw = getWindow() {
                return .window(mw)
            }
        } else if !snap.screenLocked {
            // 屏幕未锁但显示器仍处于息屏状态：清零防抖计时并继续等待点亮，绝不凭残留 AX 句柄提前返回。
            indeterminateSince = nil
        } else {
            if let definitiveDetail = snap.definitivePasswordLockDetail {
                onAbort()
                return .failed(MainWindowFailureContext(
                    reason: .wakeAbortedPasswordLocked,
                    snapshot: snap,
                    detail: definitiveDetail
                ))
            }
            if let indetDetail = snap.indeterminateDetail {
                // 过渡期瞬态 nil（如 loginwindow 先清除 CGSSessionScreenLockedTime 再翻转 CGSSessionScreenIsLocked）做有界防抖，防抖期绝不调 stopSaver。
                if let since = indeterminateSince {
                    if snap.timestamp < since {
                        indeterminateSince = snap.timestamp
                    } else if snap.timestamp - since >= safeDebounceSec {
                        onAbort()
                        return .failed(MainWindowFailureContext(
                            reason: .wakeAbortedIndeterminate,
                            snapshot: snap,
                            detail: indetDetail
                        ))
                    }
                } else {
                    indeterminateSince = snap.timestamp
                }
            } else {
                indeterminateSince = nil
                if stopSaverAttempts < safeMaxStopAttempts {
                    if snap.screenSaverRunning {
                        let readyToStop = !snap.displayAsleep || snap.timestamp >= fallbackStopAt
                        let throttlePassed = lastStopSaverTs.map {
                            snap.timestamp >= $0 && (snap.timestamp - $0) >= safeRetryIntervalSec
                        } ?? true
                        if readyToStop && throttlePassed {
                            stopSaver()
                            stopSaverAttempts += 1
                            lastStopSaverTs = snap.timestamp
                        }
                    } else if !triedFallbackStopSaver && stopSaverAttempts == 0 && snap.timestamp >= fallbackStopAt {
                        stopSaver()
                        stopSaverAttempts += 1
                        triedFallbackStopSaver = true
                        lastStopSaverTs = snap.timestamp
                    }
                }
            }
        }
        iterations += 1
        if snap.timestamp >= deadline {
            break
        }
        if let maxIter = maxPollIterations, iterations >= maxIter {
            break
        }
        sleepStep(pollIntervalSec)
    }

    let finalSnap = readSnapshot()
    if !finalSnap.screenLocked && !finalSnap.displayAsleep, let mw = getWindow() {
        return .window(mw)
    }
    if let definitiveDetail = finalSnap.definitivePasswordLockDetail {
        onAbort()
        return .failed(MainWindowFailureContext(
            reason: .wakeAbortedPasswordLocked,
            snapshot: finalSnap,
            detail: definitiveDetail
        ))
    }
    if let indetDetail = finalSnap.indeterminateDetail {
        onAbort()
        return .failed(MainWindowFailureContext(
            reason: .wakeAbortedIndeterminate,
            snapshot: finalSnap,
            detail: indetDetail
        ))
    }
    if finalSnap.screenLocked {
        return .failed(MainWindowFailureContext(
            reason: .wakeTimeoutScreenLocked,
            snapshot: finalSnap,
            detail: nil
        ))
    }
    if finalSnap.displayAsleep {
        return .failed(MainWindowFailureContext(
            reason: .wakeTimeoutDisplayAsleep,
            snapshot: finalSnap,
            detail: nil
        ))
    }
    return .failed(MainWindowFailureContext(
        reason: .wakeTimeoutNoWindow,
        snapshot: finalSnap,
        detail: nil
    ))
}

func wakeDisplayAndDismissGraceLockDetailed(_ axApp: AXUIElement) -> WakeLoopOutcome<AXUIElement> {
    let outcome = runSafeWakeLoop(
        readSnapshot: { readScreenLockSleepSnapshot() },
        getWindow: { getMainWindow(axApp) },
        spawnWake: {
            // 通过入口 fail-safe 校验后，组合进程级防空闲息屏断言（PreventUserIdleDisplaySleep）与短命 caffeinate -u：
            // caffeinate -u 负责点亮已灭屏幕，IOPMAssertion 负责覆盖整个长 AX 进程生命周期防止中途二次息屏。
            _ = acquireDisplaySleepAssertionIfNeeded()
            spawnCaffeinateWake(seconds: kWakeCaffeinateDurationSec)
        },
        stopSaver: { stopScreenSaverIfSafe() },
        sleepStep: { sec in usleep(useconds_t(max(0.0, sec) * 1_000_000.0)) },
        onAbort: { releaseDisplaySleepAssertion() }
    )
    if case .failed(let failure) = outcome, failure.reason != .wakeTimeoutNoWindow {
        releaseDisplaySleepAssertion()
    }
    return outcome
}

/// 统一安全唤醒：真密码锁屏绝不执行 caffeinate 或 SACScreenSaverStopNow；免密宽限期先唤醒显示器并按需停止屏保。
func wakeDisplayAndDismissGraceLockIfSafe(_ axApp: AXUIElement) -> AXUIElement? {
    if case .window(let mw) = wakeDisplayAndDismissGraceLockDetailed(axApp) {
        return mw
    }
    return nil
}

func snapshotFailureContext(_ snap: ScreenLockSleepSnapshot = readScreenLockSleepSnapshot()) -> MainWindowFailureContext {
    if snap.isPasswordRequiredFailSafe {
        return MainWindowFailureContext(
            reason: .passwordLocked,
            snapshot: snap,
            detail: snap.definitivePasswordLockDetail ?? snap.indeterminateDetail
        )
    }
    if snap.screenLocked {
        return MainWindowFailureContext(reason: .wakeTimeoutScreenLocked, snapshot: snap, detail: nil)
    }
    if snap.displayAsleep {
        return MainWindowFailureContext(reason: .wakeTimeoutDisplayAsleep, snapshot: snap, detail: nil)
    }
    return MainWindowFailureContext(reason: .noMainWindow, snapshot: snap, detail: nil)
}

func getMainWindowWithSafeWakeDetailed(_ axApp: AXUIElement) -> WakeLoopOutcome<AXUIElement> {
    // 入口先读原子锁屏/休眠快照：仅确认未锁屏且显示器已亮时才直接复用已有主窗口并挂上进程级防息屏保活，
    // 禁止在锁屏或显示器息屏时凭残留 AX 句柄绕过安全校验与唤醒流程。
    let entrySnap = readScreenLockSleepSnapshot()
    if entrySnap.isPasswordRequiredFailSafe {
        return .failed(MainWindowFailureContext(
            reason: .passwordLocked,
            snapshot: entrySnap,
            detail: entrySnap.definitivePasswordLockDetail ?? entrySnap.indeterminateDetail
        ))
    }
    if !entrySnap.screenLocked && !entrySnap.displayAsleep {
        if let mw = getMainWindow(axApp) {
            _ = acquireDisplaySleepAssertionIfNeeded()
            return .window(mw)
        }
        return .failed(MainWindowFailureContext(reason: .noMainWindow, snapshot: entrySnap, detail: nil))
    }
    switch wakeDisplayAndDismissGraceLockDetailed(axApp) {
    case .window(let mw):
        _ = acquireDisplaySleepAssertionIfNeeded()
        return .window(mw)
    case .failed(let failure):
        // 真密码锁屏拦截/中止严禁再兜底拿窗；仅对非真密码锁屏的超时/过渡中止复查一次尾帧是否已解盾亮屏。
        if failure.reason != .passwordLocked && failure.reason != .wakeAbortedPasswordLocked {
            let afterSnap = readScreenLockSleepSnapshot()
            if !afterSnap.screenLocked && !afterSnap.displayAsleep, let mw = getMainWindow(axApp) {
                _ = acquireDisplaySleepAssertionIfNeeded()
                return .window(mw)
            }
        }
        releaseDisplaySleepAssertion()
        return .failed(failure)
    }
}

/// 便捷封装：优先直接取主窗口；拿不到且处于免密护盾或显示器休眠时走安全唤醒。
func getMainWindowWithSafeWake(_ axApp: AXUIElement) -> AXUIElement? {
    if case .window(let mw) = getMainWindowWithSafeWakeDetailed(axApp) {
        return mw
    }
    return nil
}

func mainWindowUnavailableError(_ fallback: String, context: MainWindowFailureContext? = nil) -> String {
    let ctx = context ?? snapshotFailureContext()
    let snap = ctx.snapshot
    let stateText = snap.keybagLockState.map { String($0) } ?? "nil"
    switch ctx.reason {
    case .passwordLocked:
        let detail = ctx.detail ?? snap.definitivePasswordLockDetail ?? snap.indeterminateDetail ?? "It must be unlocked with a password"
        return "\\(fallback) (The Mac is locked. \\(detail). Unlock it, then try again)"
    case .wakeAbortedPasswordLocked:
        let detail = ctx.detail ?? snap.definitivePasswordLockDetail ?? "It must be unlocked with a password"
        return "\\(fallback) (The Mac was found locked while waking the screen. \\(detail). Unlock it, then try again)"
    case .wakeAbortedIndeterminate:
        let detail = ctx.detail ?? snap.indeterminateDetail ?? "The lock state could not be checked"
        return "\\(fallback) (The Mac's lock state could not be checked, so the screen was not woken. \\(detail). Unlock it, then try again)"
    case .wakeTimeoutScreenLocked:
        return "\\(fallback) (The screen saver could not be dismissed. Wake the Mac's screen, then try again)"
    case .wakeTimeoutDisplayAsleep:
        return "\\(fallback) (The Mac's display is still off. Wake it, then try again)"
    case .wakeTimeoutNoWindow:
        return "\\(fallback) (The screen is awake but the Gemini window was not found. Check that it is open, then try again)"
    case .noMainWindow:
        if snap.isPasswordRequiredFailSafe {
            let detail = snap.definitivePasswordLockDetail ?? snap.indeterminateDetail ?? "It must be unlocked with a password"
            return "\\(fallback) (The Mac is locked. \\(detail). Unlock it, then try again)"
        }
        if snap.screenLocked {
            return "\\(fallback) (The screen saver could not be dismissed. Wake the Mac's screen, then try again)"
        }
        if snap.displayAsleep {
            return "\\(fallback) (The Mac's display is off. Wake it, then try again)"
        }
        return fallback
    }
}

func ensureMainWindowDetailed(_ axApp: AXUIElement, app: NSRunningApplication) -> WakeLoopOutcome<AXUIElement> {
    // 入口先读原子锁屏/休眠快照：严禁在锁屏或显示器息屏时凭残留 AX 窗口句柄绕过安全校验与唤醒。
    let entrySnap = readScreenLockSleepSnapshot()
    // 真密码锁屏绝不唤醒、不保活、不 open googlegemini://newchat，快速失败避免误亮屏或产生空草稿。
    if entrySnap.isPasswordRequiredFailSafe {
        return .failed(MainWindowFailureContext(
            reason: .passwordLocked,
            snapshot: entrySnap,
            detail: entrySnap.definitivePasswordLockDetail ?? entrySnap.indeterminateDetail
        ))
    }

    // 最小化、隐藏(⌘H)、压在别的窗口下、桌面最上但非前台四种状态在未锁屏且亮屏时均可直接拿到主窗口（严禁恢复/抬升），并挂上防息屏保活。
    if !entrySnap.screenLocked && !entrySnap.displayAsleep {
        if let mw = getMainWindow(axApp) {
            _ = acquireDisplaySleepAssertionIfNeeded()
            return .window(mw)
        }
    }

    // 免密屏保护盾或显示器休眠时先尝试安全唤醒；若唤醒后仍锁屏、仍休眠或中止，直接返回失败上下文防止盲目建空草稿。
    var wakeFailure: MainWindowFailureContext? = nil
    if entrySnap.screenLocked || entrySnap.displayAsleep {
        switch wakeDisplayAndDismissGraceLockDetailed(axApp) {
        case .window(let mw):
            _ = acquireDisplaySleepAssertionIfNeeded()
            return .window(mw)
        case .failed(let failure):
            if failure.reason != .wakeTimeoutNoWindow {
                if failure.reason != .passwordLocked && failure.reason != .wakeAbortedPasswordLocked {
                    let afterSnap = readScreenLockSleepSnapshot()
                    if !afterSnap.screenLocked && !afterSnap.displayAsleep, let mw = getMainWindow(axApp) {
                        _ = acquireDisplaySleepAssertionIfNeeded()
                        return .window(mw)
                    }
                }
                releaseDisplaySleepAssertion()
                return .failed(failure)
            }
            wakeFailure = failure
        }
    }

    // 建窗前二次守卫：确保不是在锁屏或息屏状态下盲目执行 open googlegemini://newchat，且绝不让旧 wakeFailure 覆盖最新锁屏/息屏状态。
    let preCreateSnap = readScreenLockSleepSnapshot()
    if preCreateSnap.isPasswordRequiredFailSafe {
        releaseDisplaySleepAssertion()
        return .failed(MainWindowFailureContext(
            reason: .passwordLocked,
            snapshot: preCreateSnap,
            detail: preCreateSnap.definitivePasswordLockDetail ?? preCreateSnap.indeterminateDetail
        ))
    }
    if preCreateSnap.screenLocked || preCreateSnap.displayAsleep {
        releaseDisplaySleepAssertion()
        return .failed(MainWindowFailureContext(
            reason: preCreateSnap.screenLocked ? .wakeTimeoutScreenLocked : .wakeTimeoutDisplayAsleep,
            snapshot: preCreateSnap,
            detail: nil
        ))
    }
    _ = acquireDisplaySleepAssertionIfNeeded()

    // 仅在真正完全没有主窗口（如用户 ⌘W 关窗或冷启动未建窗）时后台建窗，并立即保持隐藏或最小化，避免停留在屏幕上。
    let wasHidden = app.isHidden
    var created = false
    if let mb = axAttr(axApp, kAXMenuBarAttribute) {
        let openTitles = Set(["打开应用", "Open App", "Open Gemini", "アプリを開く", "Gemini を開く"])
        if let openItem = axFind(mb as! AXUIElement, maxDepth: 4, pred: { openTitles.contains(axString($0, kAXTitleAttribute)) }) {
            axPress(openItem)
            created = waitUntil(timeoutSec: kWindowAppearTimeoutSec, intervalMs: 120) { getMainWindow(axApp) != nil }
        }
    }
    if !created {
        _ = runProcess("/usr/bin/open", ["-g", "googlegemini://newchat"])
        created = waitUntil(timeoutSec: 8.0, intervalMs: 150) { getMainWindow(axApp) != nil }
    }
    guard let mw = getMainWindow(axApp) else {
        releaseDisplaySleepAssertion()
        let failSnap = readScreenLockSleepSnapshot()
        if let wf = wakeFailure, !failSnap.screenLocked && !failSnap.displayAsleep {
            return .failed(wf)
        }
        return .failed(snapshotFailureContext(failSnap))
    }
    if wasHidden {
        _ = AXUIElementSetAttributeValue(axApp, kAXHiddenAttribute as CFString, kCFBooleanTrue)
    } else {
        _ = AXUIElementSetAttributeValue(mw, kAXMinimizedAttribute as CFString, kCFBooleanTrue)
    }
    return .window(getMainWindow(axApp) ?? mw)
}

func ensureMainWindow(_ axApp: AXUIElement, app: NSRunningApplication) -> AXUIElement? {
    if case .window(let mw) = ensureMainWindowDetailed(axApp, app: app) {
        return mw
    }
    return nil
}

func dismissStaleDialogs(_ axApp: AXUIElement) {
    if let mw = getMainWindow(axApp),
       let menu = axFind(mw, maxDepth: 15, pred: { axString($0, kAXRoleAttribute) == "AXMenu" }) {
        axCancel(menu)
        _ = waitUntil(timeoutSec: 1.5, intervalMs: 50) {
            guard let w = getMainWindow(axApp) else { return true }
            return axFind(w, maxDepth: 15, pred: { axString($0, kAXRoleAttribute) == "AXMenu" }) == nil
        }
    }
    if let panel = getOpenPanel(axApp) {
        if let cancelBtn = axFind(panel, maxDepth: 6, pred: { axString($0, "AXIdentifier") == "CancelButton" }) {
            axPress(cancelBtn)
            _ = waitUntil(timeoutSec: 2.0) { getOpenPanel(axApp) == nil }
        }
    }
    if let mw = getMainWindow(axApp) {
        if let sheet = axFind(mw, maxDepth: 4, pred: { axString($0, kAXRoleAttribute) == "AXSheet" }) {
            if let cancelBtn = axFind(sheet, maxDepth: 6, pred: {
                axString($0, "AXIdentifier") == "action-button-2" ||
                axString($0, kAXDescriptionAttribute) == "取消" ||
                axString($0, kAXDescriptionAttribute) == "キャンセル" ||
                axString($0, kAXDescriptionAttribute) == "Cancel"
            }) {
                axPress(cancelBtn)
                _ = waitUntil(timeoutSec: 2.0) {
                    axFind(mw, maxDepth: 4, pred: { axString($0, kAXRoleAttribute) == "AXSheet" }) == nil
                }
            }
        }
    }
}

func findComposerTextArea(_ mw: AXUIElement) -> AXUIElement? {
    let root = findContentContainer(mw) ?? mw
    let depthLimit = (root === mw) ? 20 : 16
    let matchPreferred: (AXUIElement) -> Bool = { el in
        guard axString(el, kAXRoleAttribute) == "AXTextArea" else { return false }
        let desc = axString(el, kAXDescriptionAttribute)
        let help = axString(el, kAXHelpAttribute)
        return desc.contains("分配任务") || desc.contains("接下来做什么") || desc.contains("问问") ||
               desc.contains("Assign") || desc.contains("Ask") || desc.lowercased().contains("what's next") ||
               help.contains("Gemini") || !desc.isEmpty
    }
    if let hit = axFind(root, maxDepth: depthLimit, pred: matchPreferred)
        ?? axFind(root, maxDepth: depthLimit, pred: { axString($0, kAXRoleAttribute) == "AXTextArea" }) {
        return hit
    }
    if root !== mw {
        return axFind(mw, maxDepth: 20, pred: matchPreferred)
            ?? axFind(mw, maxDepth: 20, pred: { axString($0, kAXRoleAttribute) == "AXTextArea" })
    }
    return nil
}

func findStopButton(_ mw: AXUIElement) -> AXUIElement? {
    let root = findContentContainer(mw) ?? mw
    let depthLimit = (root === mw) ? 18 : 14
    return axFind(root, maxDepth: depthLimit, pred: { axString($0, "AXIdentifier") == "stop_button" })
}

func findSendButton(_ mw: AXUIElement) -> AXUIElement? {
    let root = findContentContainer(mw) ?? mw
    let depthLimit = (root === mw) ? 18 : 14
    return axFind(root, maxDepth: depthLimit, pred: { axString($0, "AXIdentifier") == "send_button" })
}

func findFolderButton(_ mw: AXUIElement) -> AXUIElement? {
    return axFind(mw, maxDepth: 15, pred: { el in
        guard axString(el, kAXRoleAttribute) == "AXButton" else { return false }
        let d = axString(el, kAXDescriptionAttribute)
        return d == "文件夹" || d == "Folders" || d == "Folder" || d == "フォルダ"
    })
}

func hasRemoveFolderButton(_ mw: AXUIElement) -> Bool {
    return axFind(mw, maxDepth: 15, pred: { el in
        guard axString(el, kAXRoleAttribute) == "AXButton" else { return false }
        let h = axString(el, kAXHelpAttribute)
        let d = axString(el, kAXDescriptionAttribute)
        return h == "移除此选择" || h == "Remove this selection" || h == "選択したアイテムを削除" || (d == "移除" && h.contains("选择"))
    }) != nil
}

func hasExactFolderChip(_ mw: AXUIElement, expectedName: String) -> Bool {
    guard hasRemoveFolderButton(mw) else { return false }
    return axFind(mw, maxDepth: 15, pred: { el in
        guard axString(el, kAXRoleAttribute) == "AXButton" else { return false }
        let d = axString(el, kAXDescriptionAttribute)
        let h = axString(el, kAXHelpAttribute)
        return d == expectedName && h == expectedName
    }) != nil
}

func hasSelectedFolderChip(_ mw: AXUIElement, expectedName: String) -> Bool {
    return axFind(mw, maxDepth: 15, pred: { el in
        guard axString(el, kAXRoleAttribute) == "AXButton" else { return false }
        let d = axString(el, kAXDescriptionAttribute)
        let h = axString(el, kAXHelpAttribute)
        return (d == expectedName && h == expectedName) || h == "移除此选择" || h == "Remove this selection" || h == "選択したアイテムを削除"
    }) != nil
}

func isInTaskMode(_ mw: AXUIElement) -> Bool {
    if findFolderButton(mw) != nil { return true }
    if hasRemoveFolderButton(mw) { return true }
    if let ta = findComposerTextArea(mw) {
        let d = axString(ta, kAXDescriptionAttribute)
        if d.contains("分配任务") || d.contains("タスクを割り当て") || d.lowercased().contains("assign") || d.lowercased().contains("task") {
            return true
        }
    }
    if let btn = axFind(mw, maxDepth: 15, pred: { axString($0, "AXIdentifier") == "chat-input-mode-assign" }) {
        let h = axString(btn, kAXHelpAttribute)
        if h.contains("切换到对话") || h.contains("チャットに切り替え") || h.lowercased().contains("switch to chat") {
            return true
        }
    }
    return false
}

// MARK: - Zero-Popup Sidebar Mounted Conversation Reuse Engine

struct SidebarConvItem {
    var id: String
    var desc: String
    var element: AXUIElement
}

func findSplitGroupChildren(_ mw: AXUIElement) -> [AXUIElement] {
    guard let split = axFind(mw, maxDepth: 4, pred: { axString($0, kAXRoleAttribute) == "AXSplitGroup" }) else {
        return []
    }
    return axChildren(split)
}

func findSplitGroupPanes(_ mw: AXUIElement) -> [AXUIElement] {
    // AXSplitGroup 子节点为 [Sidebar AXGroup, AXSplitter, Content AXGroup]；
    // 过滤掉 AXSplitter，避免把分割线误当成内容区容器（否则 ?? mw 兜底不生效且 stop_button 检测恒为 false）。
    return findSplitGroupChildren(mw).filter { axString($0, kAXRoleAttribute) != "AXSplitter" }
}

func findSidebarContainer(_ mw: AXUIElement) -> AXUIElement? {
    let panes = findSplitGroupPanes(mw)
    if panes.count >= 2 { return panes[0] }
    if let first = panes.first,
       axFind(first, maxDepth: 4, pred: {
           axString($0, kAXRoleAttribute) == "AXOutline" || axString($0, "AXIdentifier") == "sidebar_toggle"
       }) != nil {
        return first
    }
    return nil
}

func findContentContainer(_ mw: AXUIElement) -> AXUIElement? {
    let panes = findSplitGroupPanes(mw)
    if panes.count >= 2 { return panes.last }
    if let only = panes.first,
       axFind(only, maxDepth: 4, pred: { axString($0, kAXRoleAttribute) == "AXOutline" }) == nil {
        return only
    }
    return nil
}

func listSidebarConversations(_ mw: AXUIElement) -> [SidebarConvItem] {
    let root = findSidebarContainer(mw) ?? mw
    let depthLimit = (root === mw) ? 16 : 12
    var buttons: [AXUIElement] = []
    axFindAll(root, maxDepth: depthLimit, pred: { el in
        axString(el, kAXRoleAttribute) == "AXButton" &&
        axString(el, "AXIdentifier").hasPrefix("sidebar.conversation.")
    }, out: &buttons)
    return buttons.map { btn in
        SidebarConvItem(
            id: axString(btn, "AXIdentifier"),
            desc: axString(btn, kAXDescriptionAttribute),
            element: btn
        )
    }
}

func findSidebarConversationById(_ mw: AXUIElement, convId: String) -> SidebarConvItem? {
    let root = findSidebarContainer(mw) ?? mw
    let depthLimit = (root === mw) ? 16 : 12
    guard let btn = axFind(root, maxDepth: depthLimit, pred: { el in
        axString(el, kAXRoleAttribute) == "AXButton" &&
        axString(el, "AXIdentifier") == convId
    }) else {
        return nil
    }
    return SidebarConvItem(
        id: convId,
        desc: axString(btn, kAXDescriptionAttribute),
        element: btn
    )
}

func hasAnySidebarConversation(_ mw: AXUIElement) -> Bool {
    let root = findSidebarContainer(mw) ?? mw
    let depthLimit = (root === mw) ? 16 : 12
    return axFind(root, maxDepth: depthLimit, pred: { el in
        axString(el, kAXRoleAttribute) == "AXButton" &&
        axString(el, "AXIdentifier").hasPrefix("sidebar.conversation.")
    }) != nil
}

func ensureSidebarVisible(_ axApp: AXUIElement) -> Bool {
    guard let mw = getMainWindow(axApp) else { return false }
    if hasAnySidebarConversation(mw) { return true }
    if let toggle = axFind(mw, maxDepth: 10, pred: { axString($0, "AXIdentifier") == "sidebar_toggle" }) {
        axPress(toggle)
        return waitUntil(timeoutSec: kSidebarToggleTimeoutSec, intervalMs: 80) {
            guard let w = getMainWindow(axApp) else { return false }
            return hasAnySidebarConversation(w)
        }
    }
    return false
}

// 日本語版は「会話名、状態」の形。会話名に同じ語が入ることがあるので、区切りの後ろだけを見る。
func hasJapaneseSidebarBadge(_ desc: String, _ badge: String) -> Bool {
    return desc.components(separatedBy: "、").dropFirst().contains(badge)
}

func isSidebarItemNeedsAttention(_ desc: String) -> Bool {
    let lower = desc.lowercased()
    return desc.contains("需要注意") || hasJapaneseSidebarBadge(desc, "要確認") || lower.contains("needs attention")
}

func isSidebarItemBusy(_ desc: String) -> Bool {
    let lower = desc.lowercased()
    if desc.contains("进行中") || desc.contains("正在") || hasJapaneseSidebarBadge(desc, "処理中") {
        return true
    }
    if lower.contains("in progress") || lower.contains("running") {
        return true
    }
    return false
}

func isSidebarItemBusyOrNeedsAttention(_ desc: String) -> Bool {
    return isSidebarItemBusy(desc) || isSidebarItemNeedsAttention(desc)
}

// 未验证: maxDepth 20 沿用本文件其他 AX 遍历的深度,12-11 起看复用对话认错/漏认再调
func collectNonSidebarTexts(_ el: AXUIElement, maxDepth: Int = 20, depth: Int = 0, out: inout [String]) {
    if depth > maxDepth { return }
    let role = axString(el, kAXRoleAttribute)
    // 跳过侧边栏列表，避免把其他会话的标题误当成当前会话正文
    if role == "AXOutline" { return }
    if role == "AXHeading" || role == "AXStaticText" {
        let d = axString(el, kAXDescriptionAttribute)
        let v = axString(el, kAXValueAttribute)
        if !d.isEmpty { out.append(d) }
        if !v.isEmpty && v != d { out.append(v) }
    }
    for c in axChildren(el) {
        collectNonSidebarTexts(c, maxDepth: maxDepth, depth: depth + 1, out: &out)
    }
}

func conversationMatchesMountDir(_ mw: AXUIElement, mountCanonical: String, allConnected: [String]) -> Bool {
    let mountBase = URL(fileURLWithPath: mountCanonical).lastPathComponent
    guard hasExactFolderChip(mw, expectedName: mountBase) else { return false }

    var texts: [String] = []
    collectNonSidebarTexts(mw, maxDepth: 20, out: &texts)
    let joined = texts.joined(separator: "\\n")

    // 严禁借用用户自己的普通聊天：仅允许复用带有 gemini-app-run 特征的自动化任务会话
    let isAutomatedTaskConv = joined.contains(".gemini-task/") ||
        joined.contains("项目工作目录是 ") || joined.contains("プロジェクトの作業フォルダは ") ||
        joined.contains("[gapp-pool]") ||
        joined.contains("绝对路径 ")
    if !isAutomatedTaskConv {
        return false
    }

    // 检查是否存在同 basename 的其他已连接目录（如 ~/work 与 ~/Projects/work）
    let sameBaseOthers = allConnected.filter { other in
        other != mountCanonical && URL(fileURLWithPath: other).lastPathComponent == mountBase
    }

    let mountMarkers = [
        mountCanonical + "/",
        mountCanonical + "）",
        mountCanonical + ")",
        "mount=" + mountCanonical,
    ]
    let hasPositivePath = mountMarkers.contains { joined.contains($0) }

    for other in sameBaseOthers {
        let otherMarkers = [
            other + "/",
            other + "）",
            other + ")",
            "mount=" + other,
        ]
        if otherMarkers.contains(where: { joined.contains($0) }) && !hasPositivePath {
            return false
        }
    }

    if !sameBaseOthers.isEmpty {
        // 同名目录消歧：必须命中完整路径证据，防止挂错目录
        return hasPositivePath
    }
    return true
}

func conversationBodyHasMountPath(_ mw: AXUIElement, mountCanonical: String) -> Bool {
    var texts: [String] = []
    collectNonSidebarTexts(mw, maxDepth: 20, out: &texts)
    let joined = texts.joined(separator: "\\n")
    let mountMarkers = [
        mountCanonical + "/",
        mountCanonical + "）",
        mountCanonical + ")",
        "mount=" + mountCanonical,
    ]
    return mountMarkers.contains { joined.contains($0) }
}

func isConversationIdleAndReady(_ mw: AXUIElement) -> Bool {
    // 若正在生成（存在 stop_button），绝不复用，防止串话
    if findStopButton(mw) != nil {
        return false
    }
    if findBackupLimitContinueButton(mw) != nil {
        return false
    }
    guard let ta = findComposerTextArea(mw) else { return false }
    if let enabled = axBool(ta, kAXEnabledAttribute), !enabled {
        return false
    }
    return true
}

func axDouble(_ el: AXUIElement, _ name: String) -> Double? {
    if let n = axAttr(el, name) as? NSNumber { return n.doubleValue }
    if let d = axAttr(el, name) as? Double { return d }
    if let s = axAttr(el, name) as? String, let d = Double(s) { return d }
    return nil
}

func axParent(_ el: AXUIElement) -> AXUIElement? {
    guard let obj = axAttr(el, kAXParentAttribute) else { return nil }
    return (obj as! AXUIElement)
}

func isElementOrRowSelected(_ btn: AXUIElement) -> (btnSelected: Bool, btnValueSelected: Bool, parentRowSelected: Bool) {
    let btnSel = (axBool(btn, kAXSelectedAttribute) == true)
    let valSel = (axBool(btn, kAXValueAttribute) == true) || (axString(btn, kAXValueAttribute) == "1")
    var rowSel = false
    var cur: AXUIElement? = btn
    for _ in 0..<3 {
        guard let parent = cur.flatMap({ axParent($0) }) else { break }
        let role = axString(parent, kAXRoleAttribute)
        if role == "AXRow" || role == "AXCell" || role == "AXGroup" {
            if axBool(parent, kAXSelectedAttribute) == true {
                rowSel = true
                break
            }
        }
        if role == "AXOutline" || role == "AXScrollArea" { break }
        cur = parent
    }
    return (btnSel, valSel, rowSel)
}

/// 纯函数：当侧栏按钮 AXPress 失败（如 AXError -25205，常见于会话本就是当前选中项）时，判断是否已选中并可安全继续。
func shouldProceedAfterSidebarPressFailure(
    pressErrRaw: Int32,
    btnSelected: Bool,
    btnValueSelected: Bool,
    parentRowSelected: Bool,
    otherSidebarSelected: Bool,
    bodyMatchesMount: Bool
) -> Bool {
    if pressErrRaw == AXError.success.rawValue { return true }
    if btnSelected || btnValueSelected || parentRowSelected { return true }
    if !otherSidebarSelected && bodyMatchesMount { return true }
    return false
}

func isSidebarConversationAlreadySelected(
    _ btn: AXUIElement,
    convId: String,
    window mw: AXUIElement,
    mountCanonical: String,
    allConnected: [String]
) -> Bool {
    let sel = isElementOrRowSelected(btn)
    if sel.btnSelected || sel.btnValueSelected || sel.parentRowSelected {
        return true
    }
    let otherSelected = listSidebarConversations(mw).contains { item in
        if item.id == convId { return false }
        let other = isElementOrRowSelected(item.element)
        return other.btnSelected || other.btnValueSelected || other.parentRowSelected
    }
    let bodyMatches = findComposerTextArea(mw) != nil &&
        conversationMatchesMountDir(mw, mountCanonical: mountCanonical, allConnected: allConnected) &&
        conversationBodyHasMountPath(mw, mountCanonical: mountCanonical)
    return shouldProceedAfterSidebarPressFailure(
        pressErrRaw: AXError.actionUnsupported.rawValue,
        btnSelected: sel.btnSelected,
        btnValueSelected: sel.btnValueSelected,
        parentRowSelected: sel.parentRowSelected,
        otherSidebarSelected: otherSelected,
        bodyMatchesMount: bodyMatches
    )
}

func findSidebarScrollArea(_ mw: AXUIElement) -> AXUIElement? {
    if let sidebar = findSidebarContainer(mw) {
        if let area = axFind(sidebar, maxDepth: 6, pred: { axString($0, kAXRoleAttribute) == "AXScrollArea" }) {
            return area
        }
    }
    return axFind(mw, maxDepth: 14, pred: { el in
        guard axString(el, kAXRoleAttribute) == "AXScrollArea" else { return false }
        return axFind(el, maxDepth: 4, pred: { axString($0, kAXRoleAttribute) == "AXOutline" }) != nil
    })
}

func findSidebarVerticalScrollBar(_ mw: AXUIElement) -> AXUIElement? {
    guard let area = findSidebarScrollArea(mw) else { return nil }
    if let obj = axAttr(area, kAXVerticalScrollBarAttribute) {
        return (obj as! AXUIElement)
    }
    return axFind(area, maxDepth: 3, pred: { el in
        axString(el, kAXRoleAttribute) == "AXScrollBar" &&
        axString(el, kAXOrientationAttribute) == "AXVerticalOrientation"
    })
}

func readSidebarScrollPos(_ mw: AXUIElement) -> Double? {
    guard let sb = findSidebarVerticalScrollBar(mw) else { return nil }
    return axDouble(sb, kAXValueAttribute)
}

@discardableResult
func setSidebarScrollPos(_ mw: AXUIElement, value: Double) -> Bool {
    guard let sb = findSidebarVerticalScrollBar(mw) else { return false }
    let clamped = min(1.0, max(0.0, value))
    return AXUIElementSetAttributeValue(sb, kAXValueAttribute as CFString, NSNumber(value: clamped) as CFTypeRef) == .success
}

struct SidebarScrollSearchResult {
    var item: SidebarConvItem?
    var scrolled: Bool
    var scrollBefore: Double?
}

/// 在侧边栏查找目标会话：先查当前可视区；找不到时用 AXVerticalScrollBar 逐屏扫描（绝不截屏、不抢焦点、不切前台）。
/// 调用方结束操作后须调用 restoreSidebarScrollPosition 还原滚动位置。
func findSidebarConversationWithScroll(_ axApp: AXUIElement, convId: String) -> SidebarScrollSearchResult {
    guard let mw = getMainWindow(axApp) else {
        return SidebarScrollSearchResult(item: nil, scrolled: false, scrollBefore: nil)
    }
    let scrollBefore = readSidebarScrollPos(mw)
    if let direct = findSidebarConversationById(mw, convId: convId) {
        return SidebarScrollSearchResult(item: direct, scrolled: false, scrollBefore: scrollBefore)
    }
    guard let origPos = scrollBefore else {
        return SidebarScrollSearchResult(item: nil, scrolled: false, scrollBefore: nil)
    }

    // 生成全量扫描位置序列：先从当前位置向下到底，再从顶部回到当前位置，覆盖 [0.0, 1.0] 全范围
    var targets: [Double] = []
    var pos = origPos + kSidebarScrollStep
    while pos < 1.0 && targets.count < kSidebarMaxScrollSteps {
        targets.append(pos)
        pos += kSidebarScrollStep
    }
    if origPos < 1.0 && targets.count < kSidebarMaxScrollSteps {
        targets.append(1.0)
    }
    if origPos > 0.0 && targets.count < kSidebarMaxScrollSteps {
        var topPos = 0.0
        while topPos < origPos && targets.count < kSidebarMaxScrollSteps {
            targets.append(topPos)
            topPos += kSidebarScrollStep
        }
    }

    var didScroll = false
    for target in targets {
        guard let wNow = getMainWindow(axApp) else { break }
        if !setSidebarScrollPos(wNow, value: target) { break }
        didScroll = true
        usleep(kSidebarScrollSettleUs)
        guard let wAfter = getMainWindow(axApp) else { break }
        if let found = findSidebarConversationById(wAfter, convId: convId) {
            _ = AXUIElementPerformAction(found.element, "AXScrollToVisible" as CFString)
            return SidebarScrollSearchResult(item: found, scrolled: didScroll, scrollBefore: scrollBefore)
        }
    }
    return SidebarScrollSearchResult(item: nil, scrolled: didScroll, scrollBefore: scrollBefore)
}

func restoreSidebarScrollPosition(_ axApp: AXUIElement, scrollBefore: Double?, didScroll: Bool) -> Double? {
    guard let mw = getMainWindow(axApp) else { return nil }
    if didScroll, let orig = scrollBefore {
        _ = setSidebarScrollPos(mw, value: orig)
        usleep(kSidebarScrollRestoreUs)
        if let wAfter = getMainWindow(axApp) {
            return readSidebarScrollPos(wAfter)
        }
    }
    return readSidebarScrollPos(mw)
}

struct ReuseSelectionOutcome {
    var ok: Bool
    var convId: String?
    var skippedBusyCount: Int
    var preferredBusyCount: Int
    var invalidRegisteredConvIds: [String]
    var error: String?
}

/// 纯零弹窗复用已挂载指定父目录的空闲会话：只做 AXPress 侧边栏切换与 AX 校验，绝不触发 ConnectedFolderNSMenu。
func selectReusableMountedConversation(
    _ axApp: AXUIElement,
    mountCanonical: String,
    preferredConvIds: [String],
    excludedConvIds: Set<String>
) -> ReuseSelectionOutcome {
    guard ensureSidebarVisible(axApp), let mw = getMainWindow(axApp) else {
        return ReuseSelectionOutcome(
            ok: false,
            convId: nil,
            skippedBusyCount: 0,
            preferredBusyCount: 0,
            invalidRegisteredConvIds: [],
            error: "Could not read the conversation list in Gemini's sidebar"
        )
    }

    let mountBase = URL(fileURLWithPath: mountCanonical).lastPathComponent
    let allConnected = readAuthorizedConnectedFolders()
    let allItems = listSidebarConversations(mw)
    var byId: [String: SidebarConvItem] = [:]
    for it in allItems { byId[it.id] = it }

    var skippedBusy = 0
    var preferredBusy = 0
    var invalidRegistered: [String] = []
    var orderedCandidates: [(item: SidebarConvItem, registered: Bool)] = []
    var seen: Set<String> = []

    // 1. 优先尝试池中已登记、空闲且轮数最少的会话
    for cid in preferredConvIds {
        if excludedConvIds.contains(cid) {
            continue
        }
        guard let it = byId[cid] else { continue }
        if isSidebarItemBusyOrNeedsAttention(it.desc) {
            skippedBusy += 1
            preferredBusy += 1
            continue
        }
        orderedCandidates.append((it, true))
        seen.insert(cid)
    }

    // 2. 其次扫描侧边栏其他未排除的空闲自动化会话（仅限最多 kMaxReuseScanCandidates 条）
    var extraCount = 0
    for it in allItems {
        if seen.contains(it.id) { continue }
        if excludedConvIds.contains(it.id) {
            continue
        }
        if isSidebarItemBusyOrNeedsAttention(it.desc) {
            skippedBusy += 1
            continue
        }
        orderedCandidates.append((it, false))
        seen.insert(it.id)
        extraCount += 1
        if extraCount >= kMaxReuseScanCandidates { break }
    }

    for cand in orderedCandidates {
        // 每次点击前重新定位该按钮，防止列表重排导致句柄失效
        guard let wNow = getMainWindow(axApp),
              let btnNow = axFind(wNow, maxDepth: 16, pred: {
                  axString($0, kAXRoleAttribute) == "AXButton" &&
                  axString($0, "AXIdentifier") == cand.item.id
              }) else {
            continue
        }
        if isSidebarItemBusyOrNeedsAttention(axString(btnNow, kAXDescriptionAttribute)) {
            skippedBusy += 1
            if cand.registered { preferredBusy += 1 }
            continue
        }
        let pressErr = axPress(btnNow)
        if pressErr != .success {
            let alreadySelected = isSidebarConversationAlreadySelected(
                btnNow,
                convId: cand.item.id,
                window: wNow,
                mountCanonical: mountCanonical,
                allConnected: allConnected
            )
            if !alreadySelected { continue }
        }

        let settled = waitUntil(timeoutSec: kConvSwitchTimeoutSec, intervalMs: 60) {
            guard let w2 = getMainWindow(axApp),
                  findComposerTextArea(w2) != nil else { return false }
            if let curBtn = findSidebarConversationById(w2, convId: cand.item.id) {
                let st = isElementOrRowSelected(curBtn.element)
                return st.btnSelected || st.btnValueSelected || st.parentRowSelected
            }
            return false
        }
        if !settled { continue }
        usleep(120_000) // 依据: 等待右侧正文与目录芯片完成渲染; 实测: 80-120ms 稳定

        guard let wCheck = getMainWindow(axApp) else { continue }
        if !isConversationIdleAndReady(wCheck) {
            skippedBusy += 1
            if cand.registered { preferredBusy += 1 }
            continue
        }
        if cand.registered {
            if hasExactFolderChip(wCheck, expectedName: mountBase) {
                return ReuseSelectionOutcome(
                    ok: true,
                    convId: cand.item.id,
                    skippedBusyCount: skippedBusy,
                    preferredBusyCount: preferredBusy,
                    invalidRegisteredConvIds: invalidRegistered,
                    error: nil
                )
            }
            invalidRegistered.append(cand.item.id)
        } else {
            if conversationMatchesMountDir(wCheck, mountCanonical: mountCanonical, allConnected: allConnected) &&
               conversationBodyHasMountPath(wCheck, mountCanonical: mountCanonical) {
                return ReuseSelectionOutcome(
                    ok: true,
                    convId: cand.item.id,
                    skippedBusyCount: skippedBusy,
                    preferredBusyCount: preferredBusy,
                    invalidRegisteredConvIds: invalidRegistered,
                    error: nil
                )
            }
        }
    }

    let invalidHint = invalidRegistered.isEmpty ? "" : ", for a different folder: \\(invalidRegistered.count)"
    return ReuseSelectionOutcome(
        ok: false,
        convId: nil,
        skippedBusyCount: skippedBusy,
        preferredBusyCount: preferredBusy,
        invalidRegisteredConvIds: invalidRegistered,
        error: "\\(mountCanonical) has no idle conversation (busy: \\(skippedBusy)\\(invalidHint))."
    )
}

// MARK: - Explicit Setup-Only New Task & Folder Menu (Never Called in Default Dispatch!)

func startNewTask(_ axApp: AXUIElement, _ mw: AXUIElement) -> Bool {
    var triggered = false
    let titles = Set(["发起新对话", "New Chat", "New chat", "チャットを新規作成", "新しいチャット"])
    if let mb = axAttr(axApp, kAXMenuBarAttribute) {
        if let item = axFind(mb as! AXUIElement, maxDepth: 4, pred: { titles.contains(axString($0, kAXTitleAttribute)) }) {
            if axPress(item) == .success { triggered = true }
        }
    }
    if !triggered {
        if let btn = axFind(mw, maxDepth: 12, pred: { el in
            guard axString(el, kAXRoleAttribute) == "AXButton" else { return false }
            let d = axString(el, kAXDescriptionAttribute)
            return titles.contains(d)
        }) {
            if axPress(btn) == .success { triggered = true }
        }
    }
    if !triggered { return false }

    let ready = waitUntil(timeoutSec: kWindowAppearTimeoutSec, intervalMs: 80) {
        guard let curWin = getMainWindow(axApp) else { return false }
        return isInTaskMode(curWin) ||
               axFind(curWin, maxDepth: 15, pred: { axString($0, "AXIdentifier") == "chat-input-mode-assign" }) != nil
    }
    if !ready { return false }

    guard let curWin = getMainWindow(axApp) else { return false }
    if !isInTaskMode(curWin) {
        if let taskBtn = axFind(curWin, maxDepth: 15, pred: { axString($0, "AXIdentifier") == "chat-input-mode-assign" }) {
            axPress(taskBtn)
        } else if let mb = axAttr(axApp, kAXMenuBarAttribute),
                  let swItem = axFind(mb as! AXUIElement, maxDepth: 4, pred: {
                      let t = axString($0, kAXTitleAttribute)
                      return t == "切换到任务" || t == "タスクに切り替え" || t.lowercased().contains("switch to task")
                  }) {
            axPress(swItem)
        }
        let switched = waitUntil(timeoutSec: kModeSwitchTimeoutSec, intervalMs: 80) {
            guard let w = getMainWindow(axApp) else { return false }
            return isInTaskMode(w)
        }
        if !switched { return false }
    }

    if let w = getMainWindow(axApp),
       let rmBtn = axFind(w, maxDepth: 15, pred: { el in
           guard axString(el, kAXRoleAttribute) == "AXButton" else { return false }
           let h = axString(el, kAXHelpAttribute)
           let d = axString(el, kAXDescriptionAttribute)
           return h == "移除此选择" || h == "Remove this selection" || h == "選択したアイテムを削除" || (d == "移除" && h.contains("选择"))
       }) {
        axPress(rmBtn)
        _ = waitUntil(timeoutSec: 2.0, intervalMs: 60) {
            guard let w2 = getMainWindow(axApp) else { return false }
            return findFolderButton(w2) != nil
        }
    }

    return true
}

// MARK: - Model Selector Helpers (Zero-Popup via AXMenuBar Next Model)

func findModelSelectorButton(_ window: AXUIElement) -> AXUIElement? {
    let root = findContentContainer(window) ?? window
    let depthLimit = (root === window) ? 18 : 14
    let matchById: (AXUIElement) -> Bool = { el in
        axString(el, "AXIdentifier") == "tab_stop_model_selector"
    }
    let matchByLabel: (AXUIElement) -> Bool = { el in
        let role = axString(el, kAXRoleAttribute)
        guard role == "AXButton" || role == "AXPopUpButton" || role == "AXMenuButton" else { return false }
        let desc = axString(el, kAXDescriptionAttribute).lowercased()
        let help = axString(el, kAXHelpAttribute).lowercased()
        return desc.contains("选择模型") || desc.contains("select model") || desc.contains("choose model") || desc.contains("モデルを選択") ||
            help.contains("下一个模型") || help.contains("次のモデル") || help.contains("next model")
    }
    if let hit = axFind(root, maxDepth: depthLimit, pred: matchById)
        ?? axFind(root, maxDepth: depthLimit, pred: matchByLabel) {
        return hit
    }
    if root !== window {
        return axFind(window, maxDepth: 18, pred: matchById)
            ?? axFind(window, maxDepth: 18, pred: matchByLabel)
    }
    return nil
}

func parseModelNameFromSelector(_ btn: AXUIElement) -> String {
    let raw = [
        axString(btn, kAXDescriptionAttribute),
        axString(btn, kAXTitleAttribute),
        axString(btn, kAXValueAttribute),
    ].first { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty } ?? ""
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty { return "" }
    let suffixes = ["、モデルを選択してください", ", Choose model", "，选择模型", ", 选择模型", "，Select model", ", Select model", "选择模型", "Select model"]
    for s in suffixes {
        if let r = trimmed.range(of: s, options: [.caseInsensitive]) {
            let head = String(trimmed[..<r.lowerBound]).trimmingCharacters(in: CharacterSet(charactersIn: " ,，\\t\\n"))
            if !head.isEmpty { return head }
        }
    }
    return trimmed
}

func readCurrentModelName(_ axApp: AXUIElement) -> String? {
    guard let mw = getMainWindow(axApp), let btn = findModelSelectorButton(mw) else { return nil }
    let name = parseModelNameFromSelector(btn)
    return name.isEmpty ? nil : name
}

func modelMatches(_ actual: String, target: String) -> Bool {
    let a = actual.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let t = target.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    if a.isEmpty || t.isEmpty { return false }
    return a == t || a.contains(t)
}

func findNextModelMenuItem(_ axApp: AXUIElement) -> AXUIElement? {
    guard let mbObj = axAttr(axApp, kAXMenuBarAttribute),
          CFGetTypeID(mbObj) == AXUIElementGetTypeID() else {
        return nil
    }
    let menuBar = mbObj as! AXUIElement
    return axFind(menuBar, maxDepth: 6, pred: { el in
        let t = axString(el, kAXTitleAttribute)
        return t == "下一个模型" || t == "Next Model" || t == "次のモデル"
    })
}

func pressNextModelAndWait(_ axApp: AXUIElement, nextItem: AXUIElement, prevModel: String) -> String {
    _ = axPress(nextItem)
    let deadline = CFAbsoluteTimeGetCurrent() + 1.5
    var cur = prevModel
    while CFAbsoluteTimeGetCurrent() < deadline {
        usleep(40_000)
        if let now = readCurrentModelName(axApp), !now.isEmpty {
            cur = now
            if now != prevModel {
                return now
            }
        }
    }
    return cur
}

func selectModelIfNeeded(
    _ axApp: AXUIElement,
    targetModel: String
) -> (ok: Bool, currentModel: String, changed: Bool, availableModels: [String], error: String?) {
    let target = targetModel.trimmingCharacters(in: .whitespacesAndNewlines)
    let startModel = readCurrentModelName(axApp) ?? ""
    if target.isEmpty {
        return (true, startModel, false, [], nil)
    }
    if !startModel.isEmpty && modelMatches(startModel, target: target) {
        return (true, startModel, false, [], nil)
    }
    guard let nextItem = findNextModelMenuItem(axApp) else {
        return (false, startModel, false, [], "\\"Next Model\\" was not found in Gemini's menu")
    }
    var seen: [String] = []
    if !startModel.isEmpty { seen.append(startModel) }
    var cur = startModel
    var matched = false
    for _ in 0..<8 {
        let nxt = pressNextModelAndWait(axApp, nextItem: nextItem, prevModel: cur)
        cur = nxt
        if !nxt.isEmpty && !seen.contains(nxt) {
            seen.append(nxt)
        }
        if !nxt.isEmpty && modelMatches(nxt, target: target) {
            matched = true
            break
        }
        if nxt.isEmpty || nxt == startModel {
            break
        }
    }
    if !matched {
        // 恢复原模型，避免残留状态变更
        for _ in 0..<8 where !startModel.isEmpty && cur != startModel {
            cur = pressNextModelAndWait(axApp, nextItem: nextItem, prevModel: cur)
        }
        let avail = seen.joined(separator: ", ")
        return (false, cur, false, seen, "Model \\"\\(target)\\" is not available. Available models: \\(avail)")
    }
    return (true, cur, true, seen, nil)
}

func withBackgroundFolderMenu<T>(
    _ axApp: AXUIElement,
    _ handler: (AXUIElement, [AXUIElement]) -> (result: T, keepOpenForOpenPanel: Bool)
) -> (ok: Bool, value: T?, error: String?) {
    for attempt in 1...kFolderMenuOpenMaxAttempts {
        guard let mw = getMainWindow(axApp) else {
            return (false, nil, "The Gemini window was not found")
        }
        guard let folderBtn = findFolderButton(mw) else {
            return (false, nil, "The Folders button was not found in the task view")
        }

        let sem = DispatchSemaphore(value: 0)
        DispatchQueue.global(qos: .userInteractive).async {
            AXUIElementSetMessagingTimeout(folderBtn, kFolderMenuPressTimeoutSec)
            _ = AXUIElementPerformAction(folderBtn, kAXPressAction as CFString)
            sem.signal()
        }

        var foundMenu: AXUIElement? = nil
        var items: [AXUIElement] = []
        let appeared = waitUntil(timeoutSec: kFolderMenuAppearTimeoutSec, intervalMs: kMenuPollIntervalMs) {
            guard let w = getMainWindow(axApp) else { return false }
            var menus: [AXUIElement] = []
            axFindAll(w, maxDepth: 15, pred: { axString($0, kAXRoleAttribute) == "AXMenu" }, out: &menus)
            for m in menus {
                var curItems: [AXUIElement] = []
                axFindAll(m, maxDepth: 8, pred: { axString($0, kAXRoleAttribute) == "AXMenuItem" }, out: &curItems)
                let hasFolderContent = curItems.contains { it in
                    !axString(it, kAXValueAttribute).isEmpty || axString(it, "AXIdentifier") == "performAction"
                }
                if hasFolderContent {
                    foundMenu = m
                    items = curItems
                    return true
                }
            }
            return false
        }

        guard appeared, let menu = foundMenu else {
            if let w = getMainWindow(axApp),
               let staleMenu = axFind(w, maxDepth: 15, pred: { axString($0, kAXRoleAttribute) == "AXMenu" }) {
                axCancel(staleMenu)
            }
            let pressReturned = sem.wait(timeout: .now() + kMenuCloseWaitSec)
            if attempt < kFolderMenuOpenMaxAttempts && pressReturned == .success {
                usleep(kFolderMenuRetryDelayUs)
                continue
            }
            return (false, nil, "The folder list did not open after pressing Folders")
        }

        let (val, keepOpen) = handler(menu, items)
        if !keepOpen {
            if let w = getMainWindow(axApp),
               let stillMenu = axFind(w, maxDepth: 15, pred: { axString($0, kAXRoleAttribute) == "AXMenu" }) {
                axCancel(stillMenu)
            }
        }
        _ = sem.wait(timeout: .now() + kMenuCloseWaitSec)
        return (true, val, nil)
    }
    return (false, nil, "The folder list did not open after pressing Folders")
}

func handleAllowSheetIfPresent(_ axApp: AXUIElement, expectedBase: String) -> (ok: Bool, error: String?) {
    var sheetEl: AXUIElement? = nil
    _ = waitUntil(timeoutSec: 3.0, intervalMs: 60) {
        guard let w = getMainWindow(axApp) else { return false }
        if hasSelectedFolderChip(w, expectedName: expectedBase) { return true }
        if let sh = axFind(w, maxDepth: 4, pred: { axString($0, kAXRoleAttribute) == "AXSheet" }) {
            sheetEl = sh
            return true
        }
        return false
    }

    if let sheet = sheetEl {
        var texts: [AXUIElement] = []
        axFindAll(sheet, maxDepth: 5, pred: { axString($0, kAXRoleAttribute) == "AXStaticText" }, out: &texts)
        let msg = texts.map { axString($0, kAXValueAttribute) }.filter { !$0.isEmpty }.joined(separator: " ")

        if let allowBtn = axFind(sheet, maxDepth: 6, pred: { el in
            let id = axString(el, "AXIdentifier")
            let d = axString(el, kAXDescriptionAttribute)
            return (id == "action-button-1" && (d == "允许" || d == "Allow")) || d == "允许" || d == "Allow" || d == "許可"
        }) {
            axPress(allowBtn)
            _ = waitUntil(timeoutSec: 3.0, intervalMs: 60) {
                guard let w = getMainWindow(axApp) else { return false }
                return hasSelectedFolderChip(w, expectedName: expectedBase)
            }
        } else {
            if let okAlertBtn = axFind(sheet, maxDepth: 6, pred: { axString($0, kAXRoleAttribute) == "AXButton" }) {
                axPress(okAlertBtn)
            }
            return (false, "Gemini could not use this folder: \\(msg.isEmpty ? "no reason shown" : msg)")
        }
    }

    guard let finalW = getMainWindow(axApp), hasSelectedFolderChip(finalW, expectedName: expectedBase) else {
        return (false, "Folder \\"\\(expectedBase)\\" was selected, but Gemini did not show it")
    }
    return (true, nil)
}

struct FolderConnectOutcome {
    var ok: Bool
    var mode: String
    var mountDir: String
    var foregroundSec: Double
    var prevAppName: String
    var error: String?
}

struct DesktopSnapshot {
    var geminiPrevState: String // minimized | hidden | behind | front
    var prevNonGeminiApp: NSRunningApplication?
    var prevFocusedElement: AXUIElement?
    var prevAppName: String
}

/// 捕获文件夹菜单建槽前的桌面状态：原前台非 Gemini 应用、其键盘焦点元素、Gemini 主窗口原态。
func captureDesktopSnapshot(app: NSRunningApplication, axApp: AXUIElement, mw: AXUIElement) -> DesktopSnapshot {
    let frontmost = NSWorkspace.shared.frontmostApplication
    let geminiState: String
    if axBool(mw, kAXMinimizedAttribute) == true {
        geminiState = "minimized"
    } else if app.isHidden {
        geminiState = "hidden"
    } else if frontmost?.bundleIdentifier == kGeminiBundleID || frontmost?.processIdentifier == app.processIdentifier {
        geminiState = "front"
    } else {
        geminiState = "behind"
    }

    var prevApp: NSRunningApplication? = nil
    var prevFocused: AXUIElement? = nil
    let prevName = frontmost?.localizedName ?? ""
    if let fm = frontmost,
       fm.bundleIdentifier != kGeminiBundleID,
       fm.processIdentifier != app.processIdentifier,
       !fm.isTerminated {
        prevApp = fm
        let prevAXApp = AXUIElementCreateApplication(fm.processIdentifier)
        if let focusedObj = axAttr(prevAXApp, kAXFocusedUIElementAttribute) {
            prevFocused = (focusedObj as! AXUIElement)
        }
    }
    return DesktopSnapshot(
        geminiPrevState: geminiState,
        prevNonGeminiApp: prevApp,
        prevFocusedElement: prevFocused,
        prevAppName: prevName
    )
}

/// 纯函数：根据原桌面快照计算需要执行的恢复步骤（便于单元测试覆盖全部 4 种窗口状态）。
func computeDesktopRestoreSteps(geminiPrevState: String, hasPrevNonGeminiApp: Bool, hasPrevFocus: Bool) -> [String] {
    var steps: [String] = []
    if geminiPrevState == "minimized" {
        steps.append("minimize_gemini")
    } else if geminiPrevState == "hidden" {
        steps.append("hide_gemini")
    }
    if hasPrevNonGeminiApp {
        steps.append("reactivate_prev_app")
        if hasPrevFocus {
            steps.append("restore_prev_focus")
        }
    }
    return steps
}

/// 唯一允许调用 activate 的隔离函数：严格校验目标绝非 Gemini.app 后，才把焦点还给原先的前台非 Gemini 应用。
func restorePreviousNonGeminiApp(_ prevApp: NSRunningApplication, geminiPID: pid_t) -> Bool {
    guard prevApp.bundleIdentifier != kGeminiBundleID,
          prevApp.processIdentifier != geminiPID,
          !prevApp.isTerminated else {
        return false
    }
    if #available(macOS 14.0, *) {
        return prevApp.activate()
    }
    // macOS 13 fallback (NSApplication.ActivationOptions.activateIgnoringOtherApps.rawValue == 2), avoids deprecation warning on macOS 14+
    return prevApp.activate(options: NSApplication.ActivationOptions(rawValue: 2))
}

/// 文件夹菜单建槽结束后立刻恢复桌面原状（目标打断 < 1s）：恢复 Gemini 原态 + 切回原非 Gemini 应用并恢复键盘焦点。
func restoreDesktopAfterFolderMenu(
    snapshot: DesktopSnapshot,
    app: NSRunningApplication,
    axApp: AXUIElement
) -> (restored: Bool, steps: [String], elapsedSec: Double) {
    let t0 = Date()
    let planned = computeDesktopRestoreSteps(
        geminiPrevState: snapshot.geminiPrevState,
        hasPrevNonGeminiApp: snapshot.prevNonGeminiApp != nil,
        hasPrevFocus: snapshot.prevFocusedElement != nil
    )
    var executed: [String] = []
    for step in planned {
        switch step {
        case "minimize_gemini":
            if let mw = getMainWindow(axApp) {
                if AXUIElementSetAttributeValue(mw, kAXMinimizedAttribute as CFString, kCFBooleanTrue) == .success {
                    executed.append(step)
                }
            }
        case "hide_gemini":
            if AXUIElementSetAttributeValue(axApp, kAXHiddenAttribute as CFString, kCFBooleanTrue) == .success {
                executed.append(step)
            }
        case "reactivate_prev_app":
            if let prevApp = snapshot.prevNonGeminiApp,
               restorePreviousNonGeminiApp(prevApp, geminiPID: app.processIdentifier) {
                executed.append(step)
            }
        case "restore_prev_focus":
            if let focusedEl = snapshot.prevFocusedElement {
                if AXUIElementSetAttributeValue(focusedEl, kAXFocusedAttribute as CFString, kCFBooleanTrue) == .success {
                    executed.append(step)
                }
            }
        default:
            break
        }
    }
    let elapsed = (Date().timeIntervalSince(t0) * 1000.0).rounded() / 1000.0
    return (!executed.isEmpty || planned.isEmpty, executed, elapsed)
}

/// 仅用于显式一次性 prepare-pool 建槽或显式传 --allow-folder-menu。
func formatFolderMenuMissingOutcome(
    targetCanonical: String,
    authorizedFolders: [String],
    menuPaths: [String],
    prevAppName: String
) -> FolderConnectOutcome {
    let authList = authorizedFolders.sorted().joined(separator: ", ")
    let menuList = menuPaths.joined(separator: ", ")
    let targetAuthorized = findBestConnectedRoot(targetCanonical: targetCanonical, roots: authorizedFolders) != nil
    if targetAuthorized && menuPaths.isEmpty {
        return FolderConnectOutcome(
            ok: false,
            mode: "menu_empty",
            mountDir: "",
            foregroundSec: 0,
            prevAppName: prevAppName,
            error: "\\(targetCanonical) is connected, but Gemini's folder list is empty. Open the Gemini window on the Mac once, then try again."
        )
    }
    if targetAuthorized {
        return FolderConnectOutcome(
            ok: false,
            mode: "menu_mismatch",
            mountDir: "",
            foregroundSec: 0,
            prevAppName: prevAppName,
            error: "\\(targetCanonical) is connected, but it is not in Gemini's folder list (listed: \\(menuList)). Check the Gemini account and connected folders, then try again."
        )
    }
    return FolderConnectOutcome(
        ok: false,
        mode: "unconnected",
        mountDir: "",
        foregroundSec: 0,
        prevAppName: prevAppName,
        error: "\\(targetCanonical) is not inside a connected folder (connected: \\(authList.isEmpty ? "none" : authList)). Add the folder in Gemini settings, then try again."
    )
}

func connectFolderViaMenu(_ axApp: AXUIElement, targetDir: String, preferredMountDir: String?) -> FolderConnectOutcome {
    let targetCanonical = canonicalPath(targetDir)
    let prevName = NSWorkspace.shared.frontmostApplication?.localizedName ?? ""
    let authorizedSet = Set(readAuthorizedConnectedFolders())

    struct MenuPick {
        var matchedPath: String?
        var pressErr: AXError = .failure
        var availablePaths: [String] = []
    }

    let menuRes = withBackgroundFolderMenu(axApp) { menu, items -> (MenuPick, Bool) in
        var pathToItem: [(path: String, item: AXUIElement)] = []
        for it in items {
            let val = axString(it, kAXValueAttribute)
            if val.isEmpty { continue }
            let canon = canonicalPath(val)
            pathToItem.append((canon, it))
        }

        var chosen: (path: String, item: AXUIElement)? = nil
        if let pref = preferredMountDir, !pref.isEmpty {
            let prefCanon = canonicalPath(pref)
            chosen = pathToItem.first(where: { $0.path == prefCanon })
        }
        if chosen == nil {
            let candidates: [(path: String, item: AXUIElement)] = pathToItem.filter { pair in
                guard isPath(targetCanonical, under: pair.path) else { return false }
                if !authorizedSet.isEmpty {
                    return authorizedSet.contains(pair.path)
                }
                return pair.path == targetCanonical
            }
            chosen = candidates.max(by: { $0.path.count < $1.path.count })
        }

        if let pick = chosen {
            let err = axPress(pick.item)
            return (MenuPick(matchedPath: pick.path, pressErr: err, availablePaths: pathToItem.map { $0.path }), true)
        } else {
            axCancel(menu)
            return (MenuPick(matchedPath: nil, pressErr: .failure, availablePaths: pathToItem.map { $0.path }), false)
        }
    }

    guard menuRes.ok, let pick = menuRes.value else {
        let failMode = (menuRes.error == "The folder list did not open after pressing Folders") ? "menu_open_failed" : ""
        return FolderConnectOutcome(ok: false, mode: failMode, mountDir: "", foregroundSec: 0, prevAppName: prevName, error: menuRes.error)
    }

    guard let matchedPath = pick.matchedPath else {
        return formatFolderMenuMissingOutcome(
            targetCanonical: targetCanonical,
            authorizedFolders: Array(authorizedSet),
            menuPaths: pick.availablePaths,
            prevAppName: prevName
        )
    }

    if pick.pressErr != .success {
        return FolderConnectOutcome(ok: false, mode: "", mountDir: matchedPath, foregroundSec: 0, prevAppName: prevName, error: "Could not select the folder (AXError \\(pick.pressErr.rawValue))")
    }

    let mountBase = URL(fileURLWithPath: matchedPath).lastPathComponent
    let confirm = handleAllowSheetIfPresent(axApp, expectedBase: mountBase)
    if !confirm.ok {
        return FolderConnectOutcome(ok: false, mode: "", mountDir: matchedPath, foregroundSec: 0, prevAppName: prevName, error: confirm.error)
    }

    let mode = (matchedPath == targetCanonical) ? "exact" : "parent"
    return FolderConnectOutcome(ok: true, mode: mode, mountDir: matchedPath, foregroundSec: 0.0, prevAppName: prevName, error: nil)
}

// MARK: - Background Backup Limit Prompt Dismissal

func isContinueActionButton(_ el: AXUIElement) -> Bool {
    guard axString(el, kAXRoleAttribute) == "AXButton" else { return false }
    let id = axString(el, "AXIdentifier")
    let d = axString(el, kAXDescriptionAttribute)
    return ["tab_stop_继续", "tab_stop_Continue", "tab_stop_続行", "tab_stop_続ける"].contains(id) ||
           ["继续", "Continue", "続行", "続ける"].contains(d) ||
           d.hasPrefix("继续，") || d.hasPrefix("继续,") ||
           d.hasPrefix("Continue,") || d.hasPrefix("Continue，")
}

func textIndicatesBackupLimit(_ text: String) -> Bool {
    if text.isEmpty { return false }
    let lower = text.lowercased()
    if lower.contains("backup can’t be completed") ||
       lower.contains("backup can't be completed") ||
       lower.contains("backup limit") ||
       lower.contains("failed backups") ||
       lower.contains("continue without a backup") {
        return true
    }
    if text.contains("无法完成备份") ||
       text.contains("备份上限") ||
       text.contains("备份失败") ||
       text.contains("不备份继续") {
        return true
    }
    if text.contains("バックアップ") &&
       ["上限", "失敗", "完了でき", "なしで続", "せずに続"].contains(where: { text.contains($0) }) {
        return true
    }
    return false
}

func isBackupLimitCardGroup(_ el: AXUIElement) -> Bool {
    guard axString(el, kAXRoleAttribute) == "AXGroup" else { return false }
    if textIndicatesBackupLimit(axString(el, kAXDescriptionAttribute)) {
        return true
    }
    let hasSettingsLink = axFind(el, maxDepth: 3, pred: { child in
        axString(child, kAXRoleAttribute) == "AXLink" &&
        axString(child, "AXIdentifier") == "gemini://settings/tasks"
    }) != nil
    if hasSettingsLink { return true }
    let hasBackupHeading = axFind(el, maxDepth: 2, pred: { child in
        let role = axString(child, kAXRoleAttribute)
        guard role == "AXHeading" || role == "AXStaticText" else { return false }
        return textIndicatesBackupLimit(axString(child, kAXDescriptionAttribute)) ||
               textIndicatesBackupLimit(axString(child, kAXValueAttribute))
    }) != nil
    return hasBackupHeading
}

func findBackupLimitContinueButton(_ mw: AXUIElement) -> AXUIElement? {
    var cards: [AXUIElement] = []
    axFindAll(mw, maxDepth: kDefaultMaxAXDepth, pred: { isBackupLimitCardGroup($0) }, out: &cards)
    for card in cards {
        if let btn = axFind(card, maxDepth: 3, pred: { isContinueActionButton($0) }) {
            return btn
        }
    }
    return nil
}

func dismissBackupLimitCardIfPresent(_ axApp: AXUIElement, waitTimeoutSec: Double = 0.0) -> Bool {
    var targetBtn: AXUIElement? = nil
    if waitTimeoutSec > 0 {
        _ = waitUntil(timeoutSec: waitTimeoutSec, intervalMs: kDefaultPollIntervalMs) {
            guard let w = getMainWindow(axApp) else { return false }
            if let btn = findBackupLimitContinueButton(w) {
                targetBtn = btn
                return true
            }
            return false
        }
    } else if let w = getMainWindow(axApp) {
        targetBtn = findBackupLimitContinueButton(w)
    }

    guard let btn = targetBtn else { return false }
    let err = axPress(btn)
    guard err == .success else { return false }

    _ = waitUntil(timeoutSec: kBackupPromptDismissWaitSec, intervalMs: kDefaultPollIntervalMs) {
        guard let w = getMainWindow(axApp) else { return true }
        return findBackupLimitContinueButton(w) == nil
    }
    return true
}

// MARK: - Background Prompt Input & Send

func inputAndSendPromptBackground(_ axApp: AXUIElement, prompt: String, skipPostWait: Bool = false) -> (ok: Bool, backupSkipped: Bool, error: String?) {
    guard let mw = getMainWindow(axApp), let ta = findComposerTextArea(mw) else {
        return (false, false, "Gemini's message box was not found")
    }

    var writeOk = false
    for _ in 0..<2 {
        let err = AXUIElementSetAttributeValue(ta, kAXValueAttribute as CFString, prompt as CFTypeRef)
        usleep(180_000) // 依据: 等待 SwiftUI 绑定同步到输入框; 实测: 150-200ms 同步完成
        let readback = axString(ta, kAXValueAttribute).trimmingCharacters(in: .whitespacesAndNewlines)
        if err == .success && !readback.isEmpty {
            writeOk = true
            break
        }
        usleep(150_000)
    }
    if !writeOk {
        return (false, false, "Could not write the request into Gemini's message box")
    }

    let hasSend = waitUntil(timeoutSec: kSendEnableTimeoutSec, intervalMs: 60) {
        guard let w = getMainWindow(axApp),
              let sb = findSendButton(w) else {
            return false
        }
        return axBool(sb, kAXEnabledAttribute) ?? false
    }

    guard hasSend,
          let w = getMainWindow(axApp),
          let sendBtn = findSendButton(w) else {
        return (false, false, "Gemini's Send button was not found")
    }

    func verifySubmitted(timeout: Double) -> Bool {
        return waitUntil(timeoutSec: timeout, intervalMs: 100) {
            guard let w2 = getMainWindow(axApp) else { return false }
            if findStopButton(w2) != nil {
                return true
            }
            if let ta2 = findComposerTextArea(w2) {
                let v = axString(ta2, kAXValueAttribute).trimmingCharacters(in: .whitespacesAndNewlines)
                if v.isEmpty { return true }
            } else {
                return true
            }
            return false
        }
    }

    axPress(sendBtn)

    var backupSkipped = false
    if skipPostWait {
        usleep(kSkipPostWaitSettleUs)
        if dismissBackupLimitCardIfPresent(axApp, waitTimeoutSec: 0.0) {
            backupSkipped = true
        }
        _ = verifySubmitted(timeout: kSkipPostWaitQuickVerifySec)
        return (true, backupSkipped, nil)
    }

    usleep(400_000) // 依据: 等待可能出现的备份提示卡片或一次性引导页渲染; 实测: 无弹窗时直接跳过
    if dismissBackupLimitCardIfPresent(axApp, waitTimeoutSec: 0.0) {
        backupSkipped = true
    } else if let wOnb = getMainWindow(axApp),
              let contBtn = axFind(wOnb, maxDepth: 15, pred: { el in
                  guard axString(el, kAXRoleAttribute) == "AXButton" else { return false }
                  let id = axString(el, "AXIdentifier")
                  let d = axString(el, kAXDescriptionAttribute)
                  return ["tab_stop_继续", "tab_stop_Continue", "tab_stop_続行", "tab_stop_続ける"].contains(id) ||
                      ["继续", "Continue", "続行", "続ける"].contains(d)
              }) {
        axPress(contBtn)
        usleep(450_000)
    }

    // 不再二次点击发送：首次点击可能已经发出、只是输入框还没刷新，
    // 再点一次会把同一任务发两遍（实测出现过同一任务进两个对话、输入框残留任务文字）。
    // 这里只把确认等待延长到原来两次的总和；仍未确认时带 MAYBE_SENT 标记报失败，交给上层决定。
    let submitted = verifySubmitted(timeout: kSubmitVerifyHalfTimeoutSec * 2)

    if !submitted {
        return (false, backupSkipped, "Send was pressed, but delivery could not be confirmed (MAYBE_SENT). It was not sent again to avoid a duplicate. Check Gemini")
    }

    if !backupSkipped && dismissBackupLimitCardIfPresent(axApp, waitTimeoutSec: kBackupPromptPostDispatchWaitSec) {
        backupSkipped = true
    }
    return (true, backupSkipped, nil)
}

// MARK: - Dump AX Tree

func dumpAXTree(_ el: AXUIElement, depth: Int = 0, maxDepth: Int = 18) {
    if depth > maxDepth { return }
    let indent = String(repeating: "  ", count: depth)
    let role = axString(el, kAXRoleAttribute)
    let sub = axString(el, kAXSubroleAttribute)
    let id = axString(el, "AXIdentifier")
    let title = axString(el, kAXTitleAttribute)
    let desc = axString(el, kAXDescriptionAttribute)
    let help = axString(el, kAXHelpAttribute)
    let val = axAttr(el, kAXValueAttribute).map { "\\($0)".replacingOccurrences(of: "\\n", with: "\\\\n") } ?? ""
    var parts = [role]
    if !sub.isEmpty { parts.append("sub=\\(sub)") }
    if !id.isEmpty { parts.append("id=\\(id)") }
    if !title.isEmpty { parts.append("title=\\(title.prefix(60))") }
    if !desc.isEmpty { parts.append("desc=\\(desc.prefix(60))") }
    if !help.isEmpty { parts.append("help=\\(help.prefix(40))") }
    if !val.isEmpty && !val.hasPrefix("<AX") { parts.append("val=\\(val.prefix(60))") }
    let acts = axActions(el).filter { !$0.contains("\\n") }
    if !acts.isEmpty { parts.append("acts=\\(acts.joined(separator: ","))") }
    print("\\(indent)- \\(parts.joined(separator: " | "))")
    for c in axChildren(el) {
        dumpAXTree(c, depth: depth + 1, maxDepth: maxDepth)
    }
}

// MARK: - Main

let args = Array(CommandLine.arguments.dropFirst())
guard let cmd = args.first else {
    emitAndExit(JSONResult(
        ok: false,
        code: 2,
        error: "用法: gemini-ax-helper <check|dump|resolve-mount|plan-desktop-restore|connect-folder|prepare-pool-slot|dispatch|dismiss-backup-prompt|conv-status|continue-conv|stop-conv|rename-conv> [--dir <路径>] [--mount-dir <路径>] [--conv-id <会话ID>] [--title <标题>] [--prompt <内容>] [--wait-sec <秒>]"
    ))
}

if cmd == "self-test-folder-menu-error" {
    var targetDir = ""
    var authRaw = ""
    var menuRaw = ""
    var i = 1
    while i < args.count {
        if args[i] == "--dir", i + 1 < args.count {
            targetDir = args[i + 1]; i += 2
        } else if args[i] == "--authorized", i + 1 < args.count {
            authRaw = args[i + 1]; i += 2
        } else if args[i] == "--menu", i + 1 < args.count {
            menuRaw = args[i + 1]; i += 2
        } else {
            i += 1
        }
    }
    let auths = authRaw.split(separator: ",").map { canonicalPath(String($0)) }.filter { !$0.isEmpty }
    let menus = menuRaw.split(separator: ",").map { canonicalPath(String($0)) }.filter { !$0.isEmpty }
    let out = formatFolderMenuMissingOutcome(
        targetCanonical: canonicalPath(targetDir),
        authorizedFolders: auths,
        menuPaths: menus,
        prevAppName: ""
    )
    emitAndExit(JSONResult(
        ok: out.ok,
        code: 13,
        error: out.error,
        folder_mode: out.mode,
        target_dir: canonicalPath(targetDir)
    ))
}

if cmd == "resolve-mount" {
    var targetDir = ""
    var i = 1
    while i < args.count {
        if args[i] == "--dir", i + 1 < args.count {
            targetDir = args[i + 1]
            i += 2
        } else {
            i += 1
        }
    }
    if targetDir.isEmpty {
        emitAndExit(JSONResult(ok: false, code: 2, error: "resolve-mount 需要 --dir 参数"))
    }
    let absDir = canonicalPath(targetDir)
    let activeUserAlias = resolveActiveUserAlias()
    let connected = readAuthorizedConnectedFolders(activeUserAlias: activeUserAlias)
    if let best = findBestConnectedRoot(targetCanonical: absDir, roots: connected) {
        let mode = (best == absDir) ? "exact" : "parent"
        emitAndExit(JSONResult(
            ok: true,
            code: 0,
            message: mode == "exact" ? "目标目录已直接连接" : "已命中预连父目录：\\(best)",
            folder_mode: mode,
            mount_dir: best,
            target_dir: absDir,
            connected_folders: connected,
            active_user_alias: activeUserAlias,
            recommended_roots: recommendedRootsStatus(connected: connected)
        ))
    }
    emitAndExit(JSONResult(
        ok: true,
        code: 0,
        message: "目标目录不在任何已连接父目录内",
        folder_mode: "unconnected",
        mount_dir: "",
        target_dir: absDir,
        connected_folders: connected,
        active_user_alias: activeUserAlias,
        recommended_roots: recommendedRootsStatus(connected: connected)
    ))
}

if cmd == "plan-desktop-restore" {
    var geminiState = "behind"
    var hasPrevApp = false
    var hasPrevFocus = false
    var i = 1
    while i < args.count {
        if args[i] == "--gemini-state", i + 1 < args.count {
            geminiState = args[i + 1]
            i += 2
        } else if args[i] == "--has-prev-app" {
            hasPrevApp = true
            i += 1
        } else if args[i] == "--has-prev-focus" {
            hasPrevFocus = true
            i += 1
        } else {
            i += 1
        }
    }
    let validStates = Set(["minimized", "hidden", "behind", "front"])
    if !validStates.contains(geminiState) {
        emitAndExit(JSONResult(ok: false, code: 2, error: "无效的 --gemini-state：\\(geminiState)"))
    }
    let steps = computeDesktopRestoreSteps(
        geminiPrevState: geminiState,
        hasPrevNonGeminiApp: hasPrevApp,
        hasPrevFocus: hasPrevFocus
    )
    emitAndExit(JSONResult(
        ok: true,
        code: 0,
        message: "桌面恢复计划生成成功",
        desktop_restored: !steps.isEmpty,
        gemini_prev_state: geminiState,
        restore_steps: steps,
        restore_sec: 0.0
    ))
}

if cmd == "self-test-allow-button" {
    var btnId = ""
    var btnTitle = ""
    var btnDesc = ""
    var i = 1
    while i < args.count {
        if args[i] == "--id", i + 1 < args.count {
            btnId = args[i + 1]
            i += 2
        } else if args[i] == "--title", i + 1 < args.count {
            btnTitle = args[i + 1]
            i += 2
        } else if args[i] == "--desc", i + 1 < args.count {
            btnDesc = args[i + 1]
            i += 2
        } else {
            i += 1
        }
    }
    let matched = isAllowConfirmationButton(id: btnId, title: btnTitle, desc: btnDesc)
    emitAndExit(JSONResult(
        ok: true,
        code: 0,
        message: matched ? "matched" : "not_matched",
        tool_allowed: matched ? "matched" : nil
    ))
}

func isRenameMenuItem(title: String, desc: String) -> Bool {
    let t = title.trimmingCharacters(in: .whitespacesAndNewlines)
    let d = desc.trimmingCharacters(in: .whitespacesAndNewlines)
    let tl = t.lowercased()
    let dl = d.lowercased()
    return t == "名前を変更" || d == "名前を変更" || t == "重命名" || d == "重命名" || tl == "rename" || dl == "rename" ||
           t.contains("重命名") || d.contains("重命名") || tl.contains("rename") || dl.contains("rename")
}

func isRenameConfirmButton(id: String, title: String, desc: String, enabled: Bool?) -> Bool {
    if enabled == false { return false }
    let idTrim = id.trimmingCharacters(in: .whitespacesAndNewlines)
    if ["tab_stop_确认", "tab_stop_確認", "tab_stop_確定", "tab_stop_保存", "tab_stop_名前を変更"].contains(idTrim) || idTrim.lowercased() == "tab_stop_confirm" || idTrim.lowercased() == "tab_stop_save" {
        return true
    }
    let d = desc.trimmingCharacters(in: .whitespacesAndNewlines)
    let t = title.trimmingCharacters(in: .whitespacesAndNewlines)
    let vals = Set([d, t, d.lowercased(), t.lowercased()])
    return !vals.isDisjoint(with: ["确认", "重命名", "确定", "保存", "完成", "確認", "名前を変更", "確定", "完了", "confirm", "rename", "ok", "save", "done"])
}

func isMatchingConversationContextMenu(
    menuId: String,
    hasRenameItem: Bool,
    frameWidth: Double,
    targetConvId: String,
    inTargetCell: Bool
) -> Bool {
    if inTargetCell {
        if !menuId.isEmpty && menuId != targetConvId { return false }
        return menuId == targetConvId || hasRenameItem
    }
    if menuId == targetConvId && hasRenameItem { return true }
    return frameWidth > 0 && hasRenameItem
}

if cmd == "self-test-rename-fixture" {
    var mode = ""
    var convId = ""
    var menuId = ""
    var hasRename = false
    var frameW: Double = 0
    var inCell = false
    var btnId = ""
    var btnTitle = ""
    var btnDesc = ""
    var btnEnabled: Bool? = nil
    var i = 1
    while i < args.count {
        if args[i] == "--mode", i + 1 < args.count {
            mode = args[i + 1]; i += 2
        } else if args[i] == "--conv-id", i + 1 < args.count {
            convId = args[i + 1]; i += 2
        } else if args[i] == "--menu-id", i + 1 < args.count {
            menuId = args[i + 1]; i += 2
        } else if args[i] == "--has-rename", i + 1 < args.count {
            hasRename = (args[i + 1] == "1" || args[i + 1] == "true"); i += 2
        } else if args[i] == "--frame-w", i + 1 < args.count {
            frameW = Double(args[i + 1]) ?? 0; i += 2
        } else if args[i] == "--in-cell", i + 1 < args.count {
            inCell = (args[i + 1] == "1" || args[i + 1] == "true"); i += 2
        } else if args[i] == "--id", i + 1 < args.count {
            btnId = args[i + 1]; i += 2
        } else if args[i] == "--title", i + 1 < args.count {
            btnTitle = args[i + 1]; i += 2
        } else if args[i] == "--desc", i + 1 < args.count {
            btnDesc = args[i + 1]; i += 2
        } else if args[i] == "--enabled", i + 1 < args.count {
            btnEnabled = (args[i + 1] == "1" || args[i + 1] == "true"); i += 2
        } else {
            i += 1
        }
    }
    let matched: Bool
    if mode == "menu" {
        matched = isMatchingConversationContextMenu(
            menuId: menuId,
            hasRenameItem: hasRename,
            frameWidth: frameW,
            targetConvId: convId,
            inTargetCell: inCell
        )
    } else if mode == "confirm" {
        matched = isRenameConfirmButton(id: btnId, title: btnTitle, desc: btnDesc, enabled: btnEnabled)
    } else {
        emitAndExit(JSONResult(ok: false, code: 2, error: "未知 self-test-rename-fixture mode: \\(mode)", renamed: false))
    }
    emitAndExit(JSONResult(
        ok: true,
        code: 0,
        message: matched ? "matched" : "not_matched",
        renamed: matched
    ))
}

if cmd == "self-test-wake-transition" {
    struct WakeTestFrame: Decodable {
        let screen_locked: Bool
        let display_asleep: Bool
        let lock_ui_showing: Bool?
        let keybag_lock_state: Int32?
        let screen_locked_time: Double?
        let screen_saver_running: Bool
        let has_window: Bool
        let timestamp: Double
    }
    var framesRaw = ""
    var timeoutSec = kWakePollTimeoutSec
    var debounceSec = kWakeTransientIndeterminateMaxSec
    var fallbackStopSec = kWakeFallbackStopSaverDelaySec
    var i = 1
    while i < args.count {
        if args[i] == "--frames-json", i + 1 < args.count {
            framesRaw = args[i + 1]; i += 2
        } else if args[i] == "--timeout-sec", i + 1 < args.count {
            timeoutSec = Double(args[i + 1]) ?? timeoutSec; i += 2
        } else if args[i] == "--debounce-sec", i + 1 < args.count {
            debounceSec = Double(args[i + 1]) ?? debounceSec; i += 2
        } else if args[i] == "--fallback-stop-sec", i + 1 < args.count {
            fallbackStopSec = Double(args[i + 1]) ?? fallbackStopSec; i += 2
        } else {
            i += 1
        }
    }
    guard let data = framesRaw.data(using: .utf8),
          let frames = try? JSONDecoder().decode([WakeTestFrame].self, from: data),
          !frames.isEmpty else {
        emitAndExit(JSONResult(ok: false, code: 2, error: "self-test-wake-transition 需要非空合法 --frames-json"))
    }
    var idx = 0
    var currentFrame = frames[0]
    var spawnCount = 0
    var stopSaverCount = 0
    var pollSteps = 0
    var abortReleaseCount = 0
    let pollIntervalSec = Double(kWakePollIntervalMs) / 1000.0
    let maxPollSteps = max(frames.count * 4, 256)
    var virtualTs = frames[0].timestamp.isFinite ? frames[0].timestamp : 0.0
    let outcome: WakeLoopOutcome<Bool> = runSafeWakeLoop(
        timeoutSec: timeoutSec,
        fallbackStopSaverDelaySec: fallbackStopSec,
        indeterminateDebounceSec: debounceSec,
        pollIntervalSec: pollIntervalSec,
        maxPollIterations: maxPollSteps,
        readSnapshot: {
            let f: WakeTestFrame
            let ts: Double
            if idx < frames.count {
                f = frames[idx]
                idx += 1
                ts = f.timestamp.isFinite ? f.timestamp : (virtualTs + pollIntervalSec)
                virtualTs = ts
            } else {
                // 帧耗尽后按 pollIntervalSec 单调推进虚拟时钟，确保畸形/未达截止时间输入也能有限步收束而非死循环。
                f = frames[frames.count - 1]
                virtualTs += pollIntervalSec
                ts = virtualTs
            }
            currentFrame = f
            return ScreenLockSleepSnapshot(
                screenLocked: f.screen_locked,
                displayAsleep: f.display_asleep,
                lockUIShowing: f.lock_ui_showing,
                keybagLockState: f.keybag_lock_state,
                screenLockedTime: f.screen_locked_time,
                screenSaverRunning: f.screen_saver_running,
                timestamp: ts
            )
        },
        getWindow: { currentFrame.has_window ? true : nil },
        spawnWake: { spawnCount += 1 },
        stopSaver: { stopSaverCount += 1 },
        sleepStep: { _ in pollSteps += 1 },
        onAbort: { abortReleaseCount += 1 }
    )
    let counters: [String: Double] = [
        "spawn_wake_count": Double(spawnCount),
        "stop_saver_count": Double(stopSaverCount),
        "poll_steps": Double(pollSteps),
        "abort_release_count": Double(abortReleaseCount),
    ]
    switch outcome {
    case .window:
        emitAndExit(JSONResult(
            ok: true,
            code: 0,
            message: "wake_ok",
            step_timings_ms: counters,
            screen_locked: currentFrame.screen_locked,
            display_asleep: currentFrame.display_asleep,
            password_required: false,
            keybag_lock_state: currentFrame.keybag_lock_state.map { Int($0) } ?? -1,
            screen_saver_running: currentFrame.screen_saver_running
        ))
    case .failed(let failure):
        emitAndExit(JSONResult(
            ok: false,
            code: 11,
            error: mainWindowUnavailableError("Gemini is running, but its window was not found", context: failure),
            step_timings_ms: counters,
            screen_locked: failure.snapshot.screenLocked,
            display_asleep: failure.snapshot.displayAsleep,
            password_required: failure.snapshot.isPasswordRequiredFailSafe,
            keybag_lock_state: failure.snapshot.keybagLockState.map { Int($0) } ?? -1,
            grace_remaining_sec: failure.snapshot.graceRemainingSec,
            screen_saver_running: failure.snapshot.screenSaverRunning,
            window_unavailable_reason: failure.reason.rawValue
        ))
    }
}

func checkAccessibilityTrustedForGemini() -> Bool {
    if #available(macOS 27.3, *) {
        // macOS 27.3 引入按应用授权（系统与 App 保护覆盖 / 辅助功能）；
        // 仅授权 com.google.GeminiMacOS 时，全局 AXIsProcessTrusted() 会返回 false。
        // 用 dlsym(RTLD_DEFAULT = -2, ...) 动态解析符号，避免低版本 macOS SDK（如 27.2 或 CI runner）编译失败。
        if let sym = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "kAXTrustedCheckOptionTargetBundleIdentifier"),
           let keyRef = sym.assumingMemoryBound(to: Unmanaged<CFString>?.self).pointee {
            let key = keyRef.takeUnretainedValue() as String
            let options = [key: kGeminiBundleID] as CFDictionary
            return AXIsProcessTrustedWithOptions(options)
        }
    }
    return AXIsProcessTrusted()
}

let trusted = checkAccessibilityTrustedForGemini()

if cmd == "check" {
    let installed = FileManager.default.fileExists(atPath: kGeminiAppPath)
    let running = getGeminiApp() != nil
    let snap = readScreenLockSleepSnapshot()
    let locked = snap.screenLocked
    let asleep = snap.displayAsleep
    let passwordRequired = snap.isPasswordRequiredFailSafe
    let keybagLockState = snap.keybagLockState.map { Int($0) } ?? -1
    let graceRemainingSec = snap.graceRemainingSec
    let screenSaverRunning = snap.screenSaverRunning
    let activeUserAlias = resolveActiveUserAlias()
    let connected = readAuthorizedConnectedFolders(activeUserAlias: activeUserAlias)
    let recStatus = recommendedRootsStatus(connected: connected)
    if !trusted {
        emitAndExit(JSONResult(
            ok: false,
            code: 10,
            error: "Accessibility access is missing. Allow K3 Code and gemini-ax-helper under System Settings > Privacy & Security > Accessibility, then try again.",
            trusted: false,
            gemini_running: running,
            gemini_installed: installed,
            connected_folders: connected,
            active_user_alias: activeUserAlias,
            recommended_roots: recStatus,
            screen_locked: locked,
            display_asleep: asleep,
            password_required: passwordRequired,
            keybag_lock_state: keybagLockState,
            grace_remaining_sec: graceRemainingSec,
            screen_saver_running: screenSaverRunning
        ))
    }
    let checkMsg: String = {
        if !installed { return "未找到 /Applications/Gemini.app" }
        if passwordRequired { return "辅助功能权限正常，但当前 macOS 处于真密码锁屏状态（keybag_lock_state=\\(keybagLockState)，已跳过自动唤醒，派发将返回退出码 11）" }
        if locked { return "辅助功能权限正常，但当前 macOS 处于免密屏保/熄屏宽限期护盾态（派发前将尝试安全唤醒解除护盾）" }
        if asleep { return "辅助功能权限正常，但显示器当前处于息屏状态（派发前将尝试唤醒）" }
        return "辅助功能权限与 Gemini.app 状态正常（纯后台零弹窗复用派发就绪）"
    }()
    emitAndExit(JSONResult(
        ok: installed,
        code: installed ? 0 : 11,
        message: checkMsg,
        error: installed ? nil : "Gemini is not in /Applications.",
        trusted: true,
        gemini_running: running,
        gemini_installed: installed,
        connected_folders: connected,
        active_user_alias: activeUserAlias,
        recommended_roots: recStatus,
        screen_locked: locked,
        display_asleep: asleep,
        password_required: passwordRequired,
        keybag_lock_state: keybagLockState,
        grace_remaining_sec: graceRemainingSec,
        screen_saver_running: screenSaverRunning
    ))
}

if !trusted {
    emitAndExit(JSONResult(
        ok: false,
        code: 10,
        error: "Accessibility access is missing. Allow K3 Code and gemini-ax-helper under System Settings > Privacy & Security > Accessibility, then try again.",
        trusted: false
    ))
}

if cmd == "composer-ready" {
    let includeDraft = args.contains("--include-draft")
    guard let app = getGeminiApp() else {
        emitAndExit(JSONResult(
            ok: false,
            code: 11,
            error: "Gemini is not running.",
            gemini_running: false,
            composer_ready: false,
            composer_has_draft: false,
            composer_draft_len: 0
        ))
    }
    let axApp = AXUIElementCreateApplication(app.processIdentifier)
    let mw: AXUIElement
    switch getMainWindowWithSafeWakeDetailed(axApp) {
    case .window(let win):
        mw = win
    case .failed(let failure):
        emitAndExit(JSONResult(
            ok: false,
            code: 11,
            error: mainWindowUnavailableError("The Gemini window was not found", context: failure),
            gemini_running: true,
            composer_ready: false,
            composer_has_draft: false,
            composer_draft_len: 0,
            screen_locked: failure.snapshot.screenLocked,
            display_asleep: failure.snapshot.displayAsleep,
            password_required: failure.snapshot.isPasswordRequiredFailSafe,
            keybag_lock_state: failure.snapshot.keybagLockState.map { Int($0) } ?? -1,
            grace_remaining_sec: failure.snapshot.graceRemainingSec,
            screen_saver_running: failure.snapshot.screenSaverRunning,
            window_unavailable_reason: failure.reason.rawValue
        ))
    }
    let contentRoot = findContentContainer(mw) ?? mw
    let composer = findComposerTextArea(contentRoot) ?? (contentRoot !== mw ? findComposerTextArea(mw) : nil)
    let hasComposer = (composer != nil)
    let draftRaw = composer.map { axString($0, kAXValueAttribute) } ?? ""
    let draftTrimmed = draftRaw.trimmingCharacters(in: .whitespacesAndNewlines)
    let hasDraft = !draftTrimmed.isEmpty
    emitAndExit(JSONResult(
        ok: hasComposer,
        code: hasComposer ? 0 : 11,
        message: hasComposer ? "主窗口输入框已就绪" : "主窗口输入框(AXTextArea)尚未就绪",
        error: hasComposer ? nil : "主窗口输入框(AXTextArea)尚未就绪",
        gemini_running: true,
        composer_ready: hasComposer,
        composer_has_draft: hasDraft,
        composer_draft_len: draftTrimmed.count,
        composer_draft_text: (includeDraft && hasDraft) ? draftRaw : nil
    ))
}

if cmd == "dump" {
    guard let app = ensureGeminiRunning() else {
        fputs("未找到或无法启动 /Applications/Gemini.app\\n", stderr)
        exit(11)
    }
    let axApp = AXUIElementCreateApplication(app.processIdentifier)
    let mw: AXUIElement
    switch ensureMainWindowDetailed(axApp, app: app) {
    case .window(let win):
        mw = win
    case .failed(let failure):
        let errMsg = mainWindowUnavailableError("The Gemini window was not found", context: failure)
        let kbState = failure.snapshot.keybagLockState.map { Int($0) } ?? -1
        fputs("\\(errMsg) [window_unavailable_reason=\\(failure.reason.rawValue), screen_locked=\\(failure.snapshot.screenLocked), display_asleep=\\(failure.snapshot.displayAsleep), password_required=\\(failure.snapshot.isPasswordRequiredFailSafe), keybag_lock_state=\\(kbState)]\\n", stderr)
        releaseDisplaySleepAssertion()
        exit(11)
    }
    dumpAXTree(mw, depth: 0, maxDepth: 18)
    releaseDisplaySleepAssertion()
    exit(0)
}

if cmd == "connect-folder" {
    var targetDir = ""
    var i = 1
    while i < args.count {
        if args[i] == "--dir", i + 1 < args.count {
            targetDir = args[i + 1]
            i += 2
        } else {
            i += 1
        }
    }
    if targetDir.isEmpty {
        emitAndExit(JSONResult(ok: false, code: 2, error: "connect-folder 需要 --dir 参数"))
    }
    var isDir: ObjCBool = false
    let absDir = canonicalPath(targetDir)
    guard FileManager.default.fileExists(atPath: absDir, isDirectory: &isDir), isDir.boolValue else {
        emitAndExit(JSONResult(ok: false, code: 2, error: "目标目录不存在：\\(absDir)"))
    }

    let activeUserAlias = resolveActiveUserAlias()
    let connected = readAuthorizedConnectedFolders(activeUserAlias: activeUserAlias)
    if connected.contains(absDir) {
        emitAndExit(JSONResult(
            ok: true,
            code: 0,
            message: "目录已在 Gemini Connected folders 中，无需重复连接",
            folder_mode: "already_connected",
            mount_dir: absDir,
            target_dir: absDir,
            foreground_sec: 0.0,
            connected_folders: connected,
            active_user_alias: activeUserAlias
        ))
    }

    // 为彻底避免前景抢占与窗口抬升，不再在代码内拉起 NSOpenPanel 强制切前台
    emitAndExit(JSONResult(
        ok: false,
        code: 13,
        error: "目录 \\(absDir) 尚未加入 Gemini「已连接的文件夹」。为防止切前台与窗口浮起，已禁用自动弹 NSOpenPanel；请手动在 Gemini「设置 -> 已连接的文件夹」添加 \\(absDir) 一次，随后执行 \`gemini-app-run prepare-pool --dir \\(absDir)\` 即可全程纯后台零弹窗派活。",
        folder_mode: "unconnected",
        target_dir: absDir,
        foreground_sec: 0.0,
        connected_folders: connected,
        active_user_alias: activeUserAlias
    ))
}

if cmd == "prepare-pool-slot" {
    var targetDir = ""
    var i = 1
    while i < args.count {
        if args[i] == "--dir", i + 1 < args.count {
            targetDir = args[i + 1]
            i += 2
        } else {
            i += 1
        }
    }
    if targetDir.isEmpty {
        emitAndExit(JSONResult(ok: false, code: 2, error: "prepare-pool-slot 需要 --dir 参数"))
    }
    let absDir = canonicalPath(targetDir)
    let connected = readAuthorizedConnectedFolders()
    guard let bestRoot = findBestConnectedRoot(targetCanonical: absDir, roots: connected) else {
        emitAndExit(JSONResult(
            ok: false,
            code: 13,
            error: "目录 \\(absDir) 未在 Gemini 已连接目录中，请先在 Gemini 设置里添加后再建槽。",
            folder_mode: "unconnected",
            target_dir: absDir
        ))
    }
    guard let app = ensureGeminiRunning() else {
        emitAndExit(JSONResult(ok: false, code: 11, error: "Gemini could not be started or reached"))
    }
    let axApp = AXUIElementCreateApplication(app.processIdentifier)
    let mw: AXUIElement
    switch ensureMainWindowDetailed(axApp, app: app) {
    case .window(let win):
        mw = win
    case .failed(let failure):
        emitAndExit(JSONResult(
            ok: false,
            code: 11,
            error: mainWindowUnavailableError("Gemini is running, but its window was not found", context: failure),
            screen_locked: failure.snapshot.screenLocked,
            display_asleep: failure.snapshot.displayAsleep,
            password_required: failure.snapshot.isPasswordRequiredFailSafe,
            keybag_lock_state: failure.snapshot.keybagLockState.map { Int($0) } ?? -1,
            grace_remaining_sec: failure.snapshot.graceRemainingSec,
            screen_saver_running: failure.snapshot.screenSaverRunning,
            window_unavailable_reason: failure.reason.rawValue
        ))
    }
    dismissStaleDialogs(axApp)
    let beforeIds = Set(listSidebarConversations(mw).map { $0.id })
    let snapshot = captureDesktopSnapshot(app: app, axApp: axApp, mw: mw)
    var restoreOutcome: (restored: Bool, steps: [String], elapsedSec: Double)? = nil
    func ensureRestored() -> (restored: Bool, steps: [String], elapsedSec: Double) {
        if let existing = restoreOutcome { return existing }
        let r = restoreDesktopAfterFolderMenu(snapshot: snapshot, app: app, axApp: axApp)
        restoreOutcome = r
        return r
    }

    guard startNewTask(axApp, mw) else {
        let r = ensureRestored()
        emitAndExit(JSONResult(ok: false, code: 12, error: "Could not create a new chat in Gemini or switch it to tasks", prev_app: snapshot.prevAppName, desktop_restored: r.restored, gemini_prev_state: snapshot.geminiPrevState, restore_steps: r.steps, restore_sec: r.elapsedSec))
    }
    let conn = connectFolderViaMenu(axApp, targetDir: bestRoot, preferredMountDir: bestRoot)
    let r = ensureRestored()
    if !conn.ok {
        emitAndExit(JSONResult(ok: false, code: 13, error: conn.error ?? "挂载父目录失败", target_dir: absDir, prev_app: snapshot.prevAppName, desktop_restored: r.restored, gemini_prev_state: snapshot.geminiPrevState, restore_steps: r.steps, restore_sec: r.elapsedSec))
    }
    let initPrompt = "[gapp-pool] Preparing this conversation for reuse (mount=\\(bestRoot)). Do not change any files. Reply with OK only."
    let sent = inputAndSendPromptBackground(axApp, prompt: initPrompt)
    if !sent.ok {
        emitAndExit(JSONResult(ok: false, code: 14, error: sent.error ?? "初始化槽位发送失败", mount_dir: bestRoot, prev_app: snapshot.prevAppName, desktop_restored: r.restored, gemini_prev_state: snapshot.geminiPrevState, restore_steps: r.steps, restore_sec: r.elapsedSec))
    }
    var newConvId = ""
    _ = waitUntil(timeoutSec: 5.0, intervalMs: 120) {
        guard let w2 = getMainWindow(axApp) else { return false }
        let items = listSidebarConversations(w2)
        if let added = items.first(where: { !beforeIds.contains($0.id) }) {
            newConvId = added.id
            return true
        }
        return false
    }
    var slotIdleReady = false
    if !newConvId.isEmpty {
        let idleWaitSec: Double = {
            if let raw = ProcessInfo.processInfo.environment["GEMINI_APP_RUN_PREPARE_IDLE_WAIT_SEC"],
               let val = Double(raw.trimmingCharacters(in: .whitespacesAndNewlines)),
               val >= 0.0 {
                return val
            }
            return 25.0
        }()
        // 等待 UI 将刚发出的初始化消息状态刷新到侧边栏 / stop_button，再轮询直至 "OK" 回复结束变为真正空闲
        if idleWaitSec > 0.0 {
            usleep(350_000)
            slotIdleReady = waitUntil(timeoutSec: idleWaitSec, intervalMs: 250) {
                guard let w3 = getMainWindow(axApp) else { return false }
                guard let item = findSidebarConversationById(w3, convId: newConvId) else { return false }
                if isSidebarItemBusyOrNeedsAttention(item.desc) { return false }
                let sel = isElementOrRowSelected(item.element)
                let isSelected = sel.btnSelected || sel.btnValueSelected || sel.parentRowSelected
                if isSelected {
                    let stopRoot = findContentContainer(w3) ?? w3
                    let stopDepth = (stopRoot === w3) ? 18 : 14
                    if axFind(stopRoot, maxDepth: stopDepth, pred: { axString($0, "AXIdentifier") == "stop_button" }) != nil {
                        return false
                    }
                }
                return true
            }
        }
    }
    emitAndExit(JSONResult(
        ok: true,
        code: 0,
        message: slotIdleReady ? "已预建挂载 \\(bestRoot) 的空闲复用会话槽位" : "已预建挂载 \\(bestRoot) 的复用会话槽位（仍在等待初始化回复结束）",
        folder_mode: conn.mode,
        mount_dir: bestRoot,
        target_dir: absDir,
        foreground_sec: 0.0,
        prev_app: snapshot.prevAppName,
        conv_id: newConvId,
        dispatch_mode: "prepare_pool",
        desktop_restored: r.restored,
        gemini_prev_state: snapshot.geminiPrevState,
        restore_steps: r.steps,
        restore_sec: r.elapsedSec,
        slot_idle_ready: slotIdleReady
    ))
}

if cmd == "dismiss-backup-prompt" {
    guard let app = getGeminiApp() else {
        emitAndExit(JSONResult(
            ok: true,
            code: 0,
            message: "Gemini.app 未运行，无需处理备份上限提示",
            gemini_running: false,
            backup_skipped: false
        ))
    }
    let axApp = AXUIElementCreateApplication(app.processIdentifier)
    guard getMainWindow(axApp) != nil else {
        emitAndExit(JSONResult(
            ok: true,
            code: 0,
            message: "Gemini 主窗口未打开，无需处理备份上限提示",
            gemini_running: true,
            backup_skipped: false
        ))
    }
    let skipped = dismissBackupLimitCardIfPresent(axApp, waitTimeoutSec: 0.0)
    emitAndExit(JSONResult(
        ok: true,
        code: 0,
        message: skipped ? "已后台点击备份上限提示卡片的「继续」按钮" : "未发现备份上限提示卡片",
        gemini_running: true,
        backup_skipped: skipped
    ))
}

if cmd == "dispatch" {
    var targetDir = ""
    var mountDir: String? = nil
    var prompt = ""
    var targetModel = ""
    var allowFolderMenu = false
    var skipPostWait = false
    var preferredConvIds: [String] = []
    var excludedConvIds: Set<String> = []
    var i = 1
    while i < args.count {
        if args[i] == "--dir", i + 1 < args.count {
            targetDir = args[i + 1]
            i += 2
        } else if args[i] == "--mount-dir", i + 1 < args.count {
            mountDir = args[i + 1]
            i += 2
        } else if args[i] == "--prompt", i + 1 < args.count {
            prompt = args[i + 1]
            i += 2
        } else if args[i] == "--model", i + 1 < args.count {
            targetModel = args[i + 1]
            i += 2
        } else if args[i] == "--preferred-conv", i + 1 < args.count {
            preferredConvIds.append(args[i + 1])
            i += 2
        } else if args[i] == "--exclude-conv", i + 1 < args.count {
            excludedConvIds.insert(args[i + 1])
            i += 2
        } else if args[i] == "--allow-folder-menu" {
            allowFolderMenu = true
            i += 1
        } else if args[i] == "--skip-post-wait" {
            skipPostWait = true
            i += 1
        } else if args[i] == "--allow-open-panel" {
            // 兼容旧 CLI 参数：不再走前台 open-panel
            i += 1
        } else {
            i += 1
        }
    }
    if targetDir.isEmpty || prompt.isEmpty {
        emitAndExit(JSONResult(ok: false, code: 2, error: "dispatch 需要 --dir 与 --prompt 参数"))
    }
    var isDir: ObjCBool = false
    let absDir = canonicalPath(targetDir)
    guard FileManager.default.fileExists(atPath: absDir, isDirectory: &isDir), isDir.boolValue else {
        emitAndExit(JSONResult(ok: false, code: 2, error: "The project folder does not exist: \\(absDir)"))
    }

    let connected = readAuthorizedConnectedFolders()
    let resolvedMount: String
    if let md = mountDir, !md.isEmpty {
        resolvedMount = canonicalPath(md)
    } else if let best = findBestConnectedRoot(targetCanonical: absDir, roots: connected) {
        resolvedMount = best
    } else {
        emitAndExit(JSONResult(
            ok: false,
            code: 13,
            error: "\\(absDir) is not inside a connected folder. Add it in Gemini settings.",
            folder_mode: "unconnected",
            target_dir: absDir,
            foreground_sec: 0.0
        ))
    }

    let prevName = NSWorkspace.shared.frontmostApplication?.localizedName ?? ""
    guard let app = ensureGeminiRunning() else {
        emitAndExit(JSONResult(ok: false, code: 11, error: "Gemini could not be started or reached"))
    }
    let axApp = AXUIElementCreateApplication(app.processIdentifier)
    let mw: AXUIElement
    switch ensureMainWindowDetailed(axApp, app: app) {
    case .window(let win):
        mw = win
    case .failed(let failure):
        emitAndExit(JSONResult(
            ok: false,
            code: 11,
            error: mainWindowUnavailableError("Gemini is running, but its window was not found", context: failure),
            screen_locked: failure.snapshot.screenLocked,
            display_asleep: failure.snapshot.displayAsleep,
            password_required: failure.snapshot.isPasswordRequiredFailSafe,
            keybag_lock_state: failure.snapshot.keybagLockState.map { Int($0) } ?? -1,
            grace_remaining_sec: failure.snapshot.graceRemainingSec,
            screen_saver_running: failure.snapshot.screenSaverRunning,
            window_unavailable_reason: failure.reason.rawValue
        ))
    }

    dismissStaleDialogs(axApp)

    var selectedConvId: String? = nil
    var dispatchMode = "reuse"
    var folderMode = (resolvedMount == absDir) ? "exact" : "parent"

    // 默认走纯零弹窗复用已挂载目录的空闲会话，不触发 ConnectedFolderNSMenu
    let reuse = selectReusableMountedConversation(
        axApp,
        mountCanonical: resolvedMount,
        preferredConvIds: preferredConvIds,
        excludedConvIds: excludedConvIds
    )
    if reuse.ok, let cid = reuse.convId {
        selectedConvId = cid
        dispatchMode = "reuse"
    } else if allowFolderMenu {
        // 仅在显式允许 --allow-folder-menu 时才走新建对话 + 文件夹菜单建槽；建槽前先拍桌面快照，菜单收尾后立刻恢复桌面（目标打断 < 1s）
        let beforeIds = Set(listSidebarConversations(mw).map { $0.id })
        let snapshot = captureDesktopSnapshot(app: app, axApp: axApp, mw: mw)
        var restoreOutcome: (restored: Bool, steps: [String], elapsedSec: Double)? = nil
        func ensureRestored() -> (restored: Bool, steps: [String], elapsedSec: Double) {
            if let existing = restoreOutcome { return existing }
            let r = restoreDesktopAfterFolderMenu(snapshot: snapshot, app: app, axApp: axApp)
            restoreOutcome = r
            return r
        }
        guard startNewTask(axApp, mw) else {
            let r = ensureRestored()
            emitAndExit(JSONResult(
                ok: false,
                code: 12,
                error: "Could not create a new chat in Gemini or switch it to tasks",
                prev_app: snapshot.prevAppName,
                desktop_restored: r.restored,
                gemini_prev_state: snapshot.geminiPrevState,
                restore_steps: r.steps,
                restore_sec: r.elapsedSec
            ))
        }
        let conn = connectFolderViaMenu(axApp, targetDir: absDir, preferredMountDir: resolvedMount)
        // 文件夹菜单选完即刻恢复桌面，再在后台写入提示词并发送，把窗口/焦点打断压到最低
        let r = ensureRestored()
        if !conn.ok {
            emitAndExit(JSONResult(
                ok: false,
                code: 13,
                error: conn.error ?? "Could not select the project folder",
                folder_mode: conn.mode,
                mount_dir: conn.mountDir,
                target_dir: absDir,
                foreground_sec: 0.0,
                prev_app: snapshot.prevAppName,
                desktop_restored: r.restored,
                gemini_prev_state: snapshot.geminiPrevState,
                restore_steps: r.steps,
                restore_sec: r.elapsedSec
            ))
        }
        folderMode = conn.mode
        dispatchMode = "new_menu"
        // 新しい会話でも、送信の前に指定のモデルへ切り替える。できなければ送らない。
        let model = selectModelIfNeeded(axApp, targetModel: targetModel)
        if !model.ok {
            emitAndExit(JSONResult(
                ok: false,
                code: 14,
                error: model.error ?? "Could not switch models",
                folder_mode: folderMode,
                mount_dir: conn.mountDir,
                target_dir: absDir,
                foreground_sec: 0.0,
                prev_app: snapshot.prevAppName,
                dispatch_mode: dispatchMode,
                desktop_restored: r.restored,
                gemini_prev_state: snapshot.geminiPrevState,
                restore_steps: r.steps,
                restore_sec: r.elapsedSec,
                model_tier: model.currentModel,
                model_readable: !model.currentModel.isEmpty,
                model_changed: false,
                available_models: model.availableModels.isEmpty ? nil : model.availableModels
            ))
        }
        let sent = inputAndSendPromptBackground(axApp, prompt: prompt, skipPostWait: skipPostWait)
        if !sent.ok {
            emitAndExit(JSONResult(
                ok: false,
                code: 14,
                error: sent.error ?? "Could not send the request",
                folder_mode: folderMode,
                mount_dir: conn.mountDir,
                target_dir: absDir,
                foreground_sec: 0.0,
                prev_app: snapshot.prevAppName,
                backup_skipped: sent.backupSkipped,
                dispatch_mode: dispatchMode,
                desktop_restored: r.restored,
                gemini_prev_state: snapshot.geminiPrevState,
                restore_steps: r.steps,
                restore_sec: r.elapsedSec
            ))
        }
        var newCid = ""
        _ = waitUntil(timeoutSec: 3.0, intervalMs: 120) {
            guard let w2 = getMainWindow(axApp) else { return false }
            if let added = listSidebarConversations(w2).first(where: { !beforeIds.contains($0.id) }) {
                newCid = added.id
                return true
            }
            return false
        }
        let title = getMainWindow(axApp).map { axString($0, kAXTitleAttribute) } ?? ""
        emitAndExit(JSONResult(
            ok: true,
            code: 0,
            message: "任务已通过显式菜单建槽派发到 Gemini.app",
            folder_mode: folderMode,
            mount_dir: conn.mountDir,
            target_dir: absDir,
            foreground_sec: 0.0,
            prev_app: snapshot.prevAppName,
            window_title: title,
            backup_skipped: sent.backupSkipped,
            conv_id: newCid.isEmpty ? nil : newCid,
            dispatch_mode: dispatchMode,
            desktop_restored: r.restored,
            gemini_prev_state: snapshot.geminiPrevState,
            restore_steps: r.steps,
            restore_sec: r.elapsedSec,
            model_tier: model.currentModel,
            model_readable: !model.currentModel.isEmpty,
            model_changed: model.changed
        ))
    } else {
        // 仅当目标目录的已登记槽位真实忙碌时才标 pool_all_busy=true，避免因无关会话或坏槽位触发上层循环重扫
        let allBusy = !preferredConvIds.isEmpty && reuse.preferredBusyCount > 0
        emitAndExit(JSONResult(
            ok: false,
            code: 13,
            error: reuse.error ?? "No idle conversation is available",
            folder_mode: folderMode,
            mount_dir: resolvedMount,
            target_dir: absDir,
            foreground_sec: 0.0,
            prev_app: prevName,
            dispatch_mode: "reuse_failed",
            pool_all_busy: allBusy,
            invalid_convs: reuse.invalidRegisteredConvIds.isEmpty ? nil : reuse.invalidRegisteredConvIds
        ))
    }

    var finalModel = readCurrentModelName(axApp) ?? ""
    var modelChanged = false
    if !targetModel.isEmpty {
        let mRes = selectModelIfNeeded(axApp, targetModel: targetModel)
        finalModel = mRes.currentModel
        modelChanged = mRes.changed
        if !mRes.ok {
            emitAndExit(JSONResult(
                ok: false,
                code: 14,
                error: mRes.error ?? "Could not switch models",
                folder_mode: folderMode,
                mount_dir: resolvedMount,
                target_dir: absDir,
                foreground_sec: 0.0,
                prev_app: prevName,
                conv_id: selectedConvId,
                dispatch_mode: dispatchMode,
                model_tier: finalModel,
                model_readable: !finalModel.isEmpty,
                model_changed: false,
                available_models: mRes.availableModels.isEmpty ? nil : mRes.availableModels
            ))
        }
    }

    let sent = inputAndSendPromptBackground(axApp, prompt: prompt, skipPostWait: skipPostWait)
    if !sent.ok {
        emitAndExit(JSONResult(
            ok: false,
            code: 14,
            error: sent.error ?? "Could not send the request",
            folder_mode: folderMode,
            mount_dir: resolvedMount,
            target_dir: absDir,
            foreground_sec: 0.0,
            prev_app: prevName,
            backup_skipped: sent.backupSkipped,
            conv_id: selectedConvId,
            dispatch_mode: dispatchMode,
            model_tier: finalModel,
            model_readable: !finalModel.isEmpty,
            model_changed: modelChanged
        ))
    }

    let title = getMainWindow(axApp).map { axString($0, kAXTitleAttribute) } ?? ""
    emitAndExit(JSONResult(
        ok: true,
        code: 0,
        message: sent.backupSkipped ? "任务已零弹窗复用会话后台派发（已自动跳过备份上限提示）" : "任务已零弹窗复用会话后台派发",
        folder_mode: folderMode,
        mount_dir: resolvedMount,
        target_dir: absDir,
        foreground_sec: 0.0,
        prev_app: prevName,
        window_title: title,
        backup_skipped: sent.backupSkipped,
        conv_id: selectedConvId,
        dispatch_mode: dispatchMode,
        model_tier: finalModel,
        model_readable: !finalModel.isEmpty,
        model_changed: modelChanged
    ))
}

// 匹配工具运行确认的完整标题，避免把「允许」通用按钮当作工具授权。
func toolConfirmationName(_ text: String) -> String? {
    let patterns = [
        #"^要运行\\s*[“「『"]([^”」』"\\r\\n]+)[”」』"]\\s*吗\\s*[?？]$"#,
        #"^[“「『"]?([^“”「」『』"\\r\\n]+?)[”」』"]?\\s*を実行しますか\\s*[?？]$"#,
        #"^(?:Do you want to run|Run)\\s+[“"]([^”"\\r\\n]+)[”"]\\s*[?？]$"#,
    ]
    let title = text.trimmingCharacters(in: .whitespacesAndNewlines)
    for pattern in patterns {
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]),
              let match = regex.firstMatch(in: title, range: NSRange(title.startIndex..., in: title)),
              let range = Range(match.range(at: 1), in: title) else { continue }
        return String(title[range])
    }
    return nil
}

func isAllowConfirmationButtonLabel(_ text: String) -> Bool {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    // 「常に許可」などを押さないよう、日本語は完全一致だけを認める。
    if trimmed == "許可" || trimmed == "許可する" { return true }
    for prefix in ["允许", "Allow"] {
        if trimmed == prefix { return true }
        if trimmed.hasPrefix(prefix) {
            let rest = trimmed.dropFirst(prefix.count)
            if rest.hasPrefix("，") || rest.hasPrefix(",") {
                return true
            }
        }
    }
    return false
}

func isAllowConfirmationButton(id: String, title: String, desc: String) -> Bool {
    if ["tab_stop_允许", "tab_stop_Allow", "tab_stop_許可", "tab_stop_許可する"].contains(id) {
        return true
    }
    return isAllowConfirmationButtonLabel(title) || isAllowConfirmationButtonLabel(desc)
}

func allowToolConfirmation(_ window: AXUIElement) -> String? {
    // 依据: 与 conv-status 的会话正文 AX 扫描同深度。只在含标题和按钮的紧邻容器按。
    let promptDepth = 18
    let isPrompt: (AXUIElement) -> Bool = { el in
        let role = axString(el, kAXRoleAttribute)
        if role != "AXStaticText" && role != "AXHeading" { return false }
        return [kAXTitleAttribute, kAXValueAttribute, kAXDescriptionAttribute].contains {
            toolConfirmationName(axString(el, $0)) != nil
        }
    }
    var titles: [AXUIElement] = []
    axFindAll(window, maxDepth: promptDepth, pred: isPrompt, out: &titles)
    guard titles.count == 1, let title = titles.first,
          let name = [kAXTitleAttribute, kAXValueAttribute, kAXDescriptionAttribute].compactMap({
              toolConfirmationName(axString(title, $0))
          }).first else { return nil }
    var container = axParent(title)
    // 依据: 标题、内容与操作区通常同卡或隔一层布局组；再向外可能碰到无关确认。
    let cardParentLimit = 3
    for _ in 0..<cardParentLimit {
        guard let card = container, !CFEqual(card, window) else { return nil }
        let role = axString(card, kAXRoleAttribute)
        if role != "AXGroup" && role != "AXSheet" { return nil }
        var buttons: [AXUIElement] = []
        axFindAll(card, maxDepth: cardParentLimit, pred: { el in
            guard axString(el, kAXRoleAttribute) == "AXButton",
                  axBool(el, kAXEnabledAttribute) == true else { return false }
            return isAllowConfirmationButton(
                id: axString(el, kAXIdentifierAttribute),
                title: axString(el, kAXTitleAttribute),
                desc: axString(el, kAXDescriptionAttribute)
            )
        }, out: &buttons)
        guard buttons.count <= 1 else { return nil }
        if let button = buttons.first {
            return axPress(button) == .success ? name : nil
        }
        container = axParent(card)
    }
    return nil
}

struct AttentionCard {
    let heading: String
    let details: String
    let choices: [(name: String, button: AXUIElement)]
    var text: String {
        let names = choices.map { $0.name }.joined(separator: " / ")
        return String((names.isEmpty ? heading : heading + "\\n" + names).prefix(600))
    }
}

// 確認カードを読むだけで、何も押さない。
func readAttentionCard(_ window: AXUIElement) -> AttentionCard? {
    func label(_ el: AXUIElement) -> String {
        return [kAXTitleAttribute, kAXValueAttribute, kAXDescriptionAttribute]
            .map { axString(el, $0).trimmingCharacters(in: .whitespacesAndNewlines) }
            .first { !$0.isEmpty } ?? ""
    }
    let isChoice: (AXUIElement) -> Bool = { el in
        let id = axString(el, kAXIdentifierAttribute)
        return axString(el, kAXRoleAttribute) == "AXButton"
            && id.hasPrefix("tab_stop_") && id != "tab_stop_model_selector"
    }
    var choices: [AXUIElement] = []
    axFindAll(findContentContainer(window) ?? window, maxDepth: 18, pred: isChoice, out: &choices)
    guard let last = choices.last else { return nil }
    var container = axParent(last)
    // 見出しと選択肢は同じカードにある。離れすぎると会話の見出しを拾う。
    for _ in 0..<4 {
        guard let card = container, !CFEqual(card, window) else { return nil }
        var headings: [AXUIElement] = []
        axFindAll(card, maxDepth: 4, pred: { axString($0, kAXRoleAttribute) == "AXHeading" }, out: &headings)
        if let heading = headings.last.map(label), !heading.isEmpty {
            var buttons: [AXUIElement] = []
            axFindAll(card, maxDepth: 4, pred: isChoice, out: &buttons)
            let named = buttons.map { (name: label($0), button: $0) }.filter { !$0.name.isEmpty }
            var texts: [AXUIElement] = []
            axFindAll(card, maxDepth: 8, pred: { axString($0, kAXRoleAttribute) == "AXStaticText" }, out: &texts)
            var seen = Set(named.map { $0.name } + [heading])
            let details = texts.map(label).filter { !$0.isEmpty && seen.insert($0).inserted }
            return AttentionCard(
                heading: heading,
                details: String(details.joined(separator: "\\n").prefix(2000)),
                choices: named
            )
        }
        container = axParent(card)
    }
    return nil
}

func isConversationSelected(_ axApp: AXUIElement, convId: String) -> Bool {
    guard let window = getMainWindow(axApp),
          let current = findSidebarConversationById(window, convId: convId) else { return false }
    let state = isElementOrRowSelected(current.element)
    return state.btnSelected || state.btnValueSelected || state.parentRowSelected
}

// K3 Code で選ばれた答えを押す。読んだときと同じカードで、同じ名前のボタンが 1 つのときだけ押す。
// 同じ見出しで別の操作を聞くことがあるので、説明まで一致しなければ押さない。
if cmd == "answer-attention" {
    var values: [String: String] = [:]
    var i = 1
    while i + 1 < args.count {
        values[args[i]] = args[i + 1]
        i += 2
    }
    let convId = values["--conv-id"] ?? ""
    let expected = values["--card"] ?? ""
    let expectedDetails = values["--details"] ?? ""
    let choice = values["--choice"] ?? ""
    func fail(_ code: Int, _ message: String) -> Never {
        emitAndExit(JSONResult(ok: false, code: code, error: message, conv_id: convId, attention_answered: false))
    }
    if convId.isEmpty || expected.isEmpty || choice.isEmpty {
        fail(2, "answer-attention needs --conv-id, --card and --choice")
    }
    guard let app = getGeminiApp() else { fail(11, "Gemini is not running") }
    let axApp = AXUIElementCreateApplication(app.processIdentifier)
    guard case .window = getMainWindowWithSafeWakeDetailed(axApp), ensureSidebarVisible(axApp) else {
        fail(11, "The Gemini window could not be read")
    }
    let search = findSidebarConversationWithScroll(axApp, convId: convId)
    func finish(_ code: Int, _ message: String) -> Never {
        _ = restoreSidebarScrollPosition(axApp, scrollBefore: search.scrollBefore, didScroll: search.scrolled)
        if code != 0 { fail(code, message) }
        emitAndExit(JSONResult(ok: true, code: 0, message: message, conv_id: convId, attention_answered: true))
    }
    guard let item = search.item, isSidebarItemNeedsAttention(item.desc) else {
        finish(13, "This conversation is not waiting for an answer")
    }
    if !isConversationSelected(axApp, convId: convId) {
        axPress(item.element)
        guard waitUntil(timeoutSec: kConvSwitchTimeoutSec, { isConversationSelected(axApp, convId: convId) }) else {
            finish(14, "The conversation could not be opened")
        }
        // 切り替えた直後は、前の会話のカードが残っていることがある。
        usleep(1_000_000)
    }
    guard let window = getMainWindow(axApp), let card = readAttentionCard(window), card.text == expected, card.details == expectedDetails else {
        finish(13, "Gemini is now showing something else")
    }
    let matches = card.choices.filter { $0.name == choice }
    guard matches.count == 1, axBool(matches[0].button, kAXEnabledAttribute) == true else {
        finish(14, "The button could not be pressed")
    }
    // 押せても失敗が返ることがある。戻り値ではなくカードの変化で判断し、押し直さない。
    axPress(matches[0].button)
    let changed = waitUntil(timeoutSec: 5.0) {
        guard let now = getMainWindow(axApp) else { return false }
        let next = readAttentionCard(now)
        return next?.text != expected || next?.details != expectedDetails
    }
    if !changed { finish(14, "The card is still showing") }
    finish(0, "Answered")
}

if cmd == "conv-status" {
    var convId = ""
    var allowTool = false
    var i = 1
    while i < args.count {
        if args[i] == "--conv-id", i + 1 < args.count {
            convId = args[i + 1]
            i += 2
        } else if args[i] == "--allow-tool-confirmation" {
            allowTool = true
            i += 1
        } else {
            i += 1
        }
    }
    if convId.isEmpty {
        emitAndExit(JSONResult(ok: false, code: 2, error: "conv-status 需要 --conv-id 参数"))
    }
    guard let app = getGeminiApp() else {
        emitAndExit(JSONResult(
            ok: true,
            code: 0,
            message: "Gemini.app 未运行",
            gemini_running: false,
            conv_id: convId,
            conv_found: false,
            in_progress: false,
            needs_attention: false
        ))
    }
    let axApp = AXUIElementCreateApplication(app.processIdentifier)
    // 真密码锁屏/入口状态未知时禁止触碰侧边栏，同时保持 conv-status 原 ok=true/code=0 契约并附带锁屏/息屏诊断字段。
    let entrySnap = readScreenLockSleepSnapshot()
    if entrySnap.isPasswordRequiredFailSafe {
        let failure = snapshotFailureContext(entrySnap)
        emitAndExit(JSONResult(
            ok: true,
            code: 0,
            message: "未能读取 Gemini 主窗口或侧边栏",
            gemini_running: true,
            conv_id: convId,
            conv_found: false,
            in_progress: false,
            needs_attention: false,
            screen_locked: failure.snapshot.screenLocked,
            display_asleep: failure.snapshot.displayAsleep,
            password_required: failure.snapshot.isPasswordRequiredFailSafe,
            keybag_lock_state: failure.snapshot.keybagLockState.map { Int($0) } ?? -1,
            grace_remaining_sec: failure.snapshot.graceRemainingSec,
            screen_saver_running: failure.snapshot.screenSaverRunning,
            window_unavailable_reason: failure.reason.rawValue
        ))
    }
    // パスワードのいらないスクリーンセーバーや消灯の間も読めるようにする。
    _ = getMainWindowWithSafeWakeDetailed(axApp)
    let tSidebar0 = CFAbsoluteTimeGetCurrent()
    guard ensureSidebarVisible(axApp), getMainWindow(axApp) != nil else {
        let failure = snapshotFailureContext()
        emitAndExit(JSONResult(
            ok: true,
            code: 0,
            message: "未能读取 Gemini 主窗口或侧边栏",
            gemini_running: true,
            conv_id: convId,
            conv_found: false,
            in_progress: false,
            needs_attention: false,
            screen_locked: failure.snapshot.screenLocked,
            display_asleep: failure.snapshot.displayAsleep,
            password_required: failure.snapshot.isPasswordRequiredFailSafe,
            keybag_lock_state: failure.snapshot.keybagLockState.map { Int($0) } ?? -1,
            grace_remaining_sec: failure.snapshot.graceRemainingSec,
            screen_saver_running: failure.snapshot.screenSaverRunning,
            window_unavailable_reason: failure.reason.rawValue
        ))
    }
    let ensureSidebarMs = round((CFAbsoluteTimeGetCurrent() - tSidebar0) * 10000.0) / 10.0
    let tFind0 = CFAbsoluteTimeGetCurrent()
    let search = findSidebarConversationWithScroll(axApp, convId: convId)
    let findConvMs = round((CFAbsoluteTimeGetCurrent() - tFind0) * 10000.0) / 10.0
    guard let item = search.item else {
        let tRestore0 = CFAbsoluteTimeGetCurrent()
        let scrollAfter = restoreSidebarScrollPosition(axApp, scrollBefore: search.scrollBefore, didScroll: search.scrolled)
        let restoreMs = round((CFAbsoluteTimeGetCurrent() - tRestore0) * 10000.0) / 10.0
        emitAndExit(JSONResult(
            ok: true,
            code: 0,
            message: "侧边栏未找到该会话",
            gemini_running: true,
            conv_id: convId,
            conv_found: false,
            in_progress: false,
            needs_attention: false,
            sidebar_scrolled: search.scrolled,
            sidebar_scroll_before: search.scrollBefore,
            sidebar_scroll_after: scrollAfter,
            step_timings_ms: [
                "ensure_sidebar_ms": ensureSidebarMs,
                "find_conv_ms": findConvMs,
                "restore_scroll_ms": restoreMs,
            ]
        ))
    }
    let needsAttention = isSidebarItemNeedsAttention(item.desc)
    let sidebarBusy = isSidebarItemBusy(item.desc)
    let sel = isElementOrRowSelected(item.element)
    let isSelected = sel.btnSelected || sel.btnValueSelected || sel.parentRowSelected
    var toolAllowed: String?
    var backupSkipped: Bool?
    var attention: AttentionCard?
    if needsAttention && allowTool {
        if !isSelected { axPress(item.element) }
        let selected = waitUntil(timeoutSec: kConvSwitchTimeoutSec) {
            isConversationSelected(axApp, convId: convId)
        }
        if selected, let window = getMainWindow(axApp) {
            toolAllowed = allowToolConfirmation(window)
            // バックアップの警告は人に聞かずに続ける。押せなかったときだけ質問に回す。
            if toolAllowed == nil && dismissBackupLimitCardIfPresent(axApp) { backupSkipped = true }
            if toolAllowed == nil && backupSkipped == nil { attention = readAttentionCard(window) }
        }
    }
    let tStop0 = CFAbsoluteTimeGetCurrent()
    let mwNow = getMainWindow(axApp)
    let stopRoot = mwNow.flatMap { findContentContainer($0) } ?? mwNow
    let stopDepth = (mwNow != nil && stopRoot === mwNow!) ? 18 : 14
    let hasStop = (isSelected && stopRoot != nil) ? (axFind(stopRoot!, maxDepth: stopDepth, pred: { axString($0, "AXIdentifier") == "stop_button" }) != nil) : false
    let stopCheckMs = round((CFAbsoluteTimeGetCurrent() - tStop0) * 10000.0) / 10.0
    let inProgress = sidebarBusy || hasStop
    let tRestore0 = CFAbsoluteTimeGetCurrent()
    let scrollAfter = restoreSidebarScrollPosition(axApp, scrollBefore: search.scrollBefore, didScroll: search.scrolled)
    let restoreMs = round((CFAbsoluteTimeGetCurrent() - tRestore0) * 10000.0) / 10.0
    emitAndExit(JSONResult(
        ok: true,
        code: 0,
        message: needsAttention ? "会话需要注意(等待确认)" : (inProgress ? "会话进行中" : "会话已停止"),
        gemini_running: true,
        backup_skipped: backupSkipped,
        conv_id: convId,
        conv_found: true,
        in_progress: inProgress,
        needs_attention: needsAttention,
        sidebar_busy: sidebarBusy,
        has_stop_button: hasStop,
        sidebar_desc: item.desc,
        sidebar_scrolled: search.scrolled,
        sidebar_scroll_before: search.scrollBefore,
        sidebar_scroll_after: scrollAfter,
        tool_allowed: toolAllowed,
        attention_text: attention?.text,
        attention_details: attention?.details,
        attention_choices: attention?.choices.map { $0.name },
        step_timings_ms: [
            "ensure_sidebar_ms": ensureSidebarMs,
            "find_conv_ms": findConvMs,
            "stop_button_ms": stopCheckMs,
            "restore_scroll_ms": restoreMs,
        ]
    ))
}

if cmd == "continue-conv" {
    var convId = ""
    var mountDir = ""
    var prompt = ""
    var targetModel = ""
    var i = 1
    while i < args.count {
        if args[i] == "--conv-id", i + 1 < args.count {
            convId = args[i + 1]
            i += 2
        } else if args[i] == "--mount-dir", i + 1 < args.count {
            mountDir = args[i + 1]
            i += 2
        } else if args[i] == "--prompt", i + 1 < args.count {
            prompt = args[i + 1]
            i += 2
        } else if args[i] == "--model", i + 1 < args.count {
            targetModel = args[i + 1]
            i += 2
        } else {
            i += 1
        }
    }
    if convId.isEmpty || mountDir.isEmpty || prompt.isEmpty {
        emitAndExit(JSONResult(ok: false, code: 2, error: "continue-conv 需要 --conv-id、--mount-dir 与 --prompt 参数"))
    }
    let mountCanonical = canonicalPath(mountDir)
    guard let app = getGeminiApp() else {
        emitAndExit(JSONResult(ok: false, code: 11, error: "Gemini is not running, so the task cannot continue", conv_id: convId, continued: false))
    }
    let axApp = AXUIElementCreateApplication(app.processIdentifier)
    // 先走统一安全窗口获取与 fail-safe 校验：真密码锁屏或唤醒失败时立刻 code=11 早退，严禁继续操作侧边栏。
    switch getMainWindowWithSafeWakeDetailed(axApp) {
    case .window:
        break
    case .failed(let failure):
        emitAndExit(JSONResult(
            ok: false,
            code: 11,
            error: mainWindowUnavailableError("The Gemini window could not be read, so the task cannot continue", context: failure),
            conv_id: convId,
            continued: false,
            screen_locked: failure.snapshot.screenLocked,
            display_asleep: failure.snapshot.displayAsleep,
            password_required: failure.snapshot.isPasswordRequiredFailSafe,
            keybag_lock_state: failure.snapshot.keybagLockState.map { Int($0) } ?? -1,
            grace_remaining_sec: failure.snapshot.graceRemainingSec,
            screen_saver_running: failure.snapshot.screenSaverRunning,
            window_unavailable_reason: failure.reason.rawValue
        ))
    }
    guard ensureSidebarVisible(axApp), getMainWindow(axApp) != nil else {
        let failure = snapshotFailureContext()
        emitAndExit(JSONResult(
            ok: false,
            code: 11,
            error: mainWindowUnavailableError("The Gemini window could not be read, so the task cannot continue", context: failure),
            conv_id: convId,
            continued: false,
            screen_locked: failure.snapshot.screenLocked,
            display_asleep: failure.snapshot.displayAsleep,
            password_required: failure.snapshot.isPasswordRequiredFailSafe,
            keybag_lock_state: failure.snapshot.keybagLockState.map { Int($0) } ?? -1,
            grace_remaining_sec: failure.snapshot.graceRemainingSec,
            screen_saver_running: failure.snapshot.screenSaverRunning,
            window_unavailable_reason: failure.reason.rawValue
        ))
    }
    dismissStaleDialogs(axApp)

    let search = findSidebarConversationWithScroll(axApp, convId: convId)
    func finishContinue(_ res: JSONResult) -> Never {
        var out = res
        let scrollAfter = restoreSidebarScrollPosition(axApp, scrollBefore: search.scrollBefore, didScroll: search.scrolled)
        out.sidebar_scrolled = search.scrolled
        out.sidebar_scroll_before = search.scrollBefore
        out.sidebar_scroll_after = scrollAfter
        emitAndExit(out)
    }

    guard let foundItem = search.item else {
        finishContinue(JSONResult(
            ok: false,
            code: 13,
            error: "Stopped to avoid sending to the wrong conversation: the sidebar does not list conversation \\(convId)",
            mount_dir: mountCanonical,
            conv_id: convId,
            conv_found: false,
            continued: false
        ))
    }
    let btnNow = foundItem.element

    let descNow = axString(btnNow, kAXDescriptionAttribute)
    if isSidebarItemNeedsAttention(descNow) {
        finishContinue(JSONResult(
            ok: true,
            code: 0,
            message: "侧边栏显示会话需要注意(等待确认)，跳过续跑",
            mount_dir: mountCanonical,
            conv_id: convId,
            conv_found: true,
            in_progress: false,
            needs_attention: true,
            sidebar_busy: false,
            sidebar_desc: descNow,
            continued: false
        ))
    }
    if isSidebarItemBusy(descNow) {
        finishContinue(JSONResult(
            ok: true,
            code: 0,
            message: "侧边栏显示会话仍在进行中，跳过续跑",
            mount_dir: mountCanonical,
            conv_id: convId,
            conv_found: true,
            in_progress: true,
            needs_attention: false,
            sidebar_busy: true,
            sidebar_desc: descNow,
            continued: false
        ))
    }

    let allConnected = readAuthorizedConnectedFolders()
    var pressFallbackSelected = false
    let pressErr = axPress(btnNow)
    if pressErr != .success {
        let alreadySelected: Bool
        if let wNow = getMainWindow(axApp) {
            alreadySelected = isSidebarConversationAlreadySelected(
                btnNow,
                convId: convId,
                window: wNow,
                mountCanonical: mountCanonical,
                allConnected: allConnected
            )
        } else {
            alreadySelected = false
        }
        if alreadySelected {
            pressFallbackSelected = true
        } else {
            finishContinue(JSONResult(
                ok: false,
                code: 14,
                error: "Conversation \\(convId) could not be opened (AXError \\(pressErr.rawValue))",
                mount_dir: mountCanonical,
                conv_id: convId,
                conv_found: true,
                continued: false,
                press_fallback_selected: false
            ))
        }
    }

    let settled = waitUntil(timeoutSec: kConvSwitchTimeoutSec, intervalMs: 60) {
        guard let w2 = getMainWindow(axApp) else { return false }
        return findComposerTextArea(w2) != nil
    }
    guard settled else {
        finishContinue(JSONResult(
            ok: false,
            code: 14,
            error: "Conversation \\(convId) did not open its message box in time",
            mount_dir: mountCanonical,
            conv_id: convId,
            conv_found: true,
            continued: false,
            press_fallback_selected: pressFallbackSelected
        ))
    }
    usleep(120_000) // 依据: 等待右侧正文与目录芯片完成渲染; 实测: 80-120ms 稳定

    guard let wCheck = getMainWindow(axApp) else {
        let failure = snapshotFailureContext()
        finishContinue(JSONResult(
            ok: false,
            code: 11,
            error: mainWindowUnavailableError("The Gemini window disappeared after switching conversations", context: failure),
            conv_id: convId,
            continued: false,
            screen_locked: failure.snapshot.screenLocked,
            display_asleep: failure.snapshot.displayAsleep,
            password_required: failure.snapshot.isPasswordRequiredFailSafe,
            keybag_lock_state: failure.snapshot.keybagLockState.map { Int($0) } ?? -1,
            grace_remaining_sec: failure.snapshot.graceRemainingSec,
            screen_saver_running: failure.snapshot.screenSaverRunning,
            window_unavailable_reason: failure.reason.rawValue
        ))
    }

    // 切入本件会话后二次核对正文 stop_button，防止侧边栏文案滞后导致向仍在跑的会话发续跑
    if findStopButton(wCheck) != nil {
        finishContinue(JSONResult(
            ok: true,
            code: 0,
            message: "正文检测到 stop_button，会话仍在进行中，跳过续跑",
            mount_dir: mountCanonical,
            conv_id: convId,
            conv_found: true,
            in_progress: true,
            sidebar_busy: false,
            has_stop_button: true,
            sidebar_desc: descNow,
            continued: false,
            press_fallback_selected: pressFallbackSelected
        ))
    }

    if findBackupLimitContinueButton(wCheck) != nil {
        let skipped = dismissBackupLimitCardIfPresent(axApp, waitTimeoutSec: 0.0)
        if skipped {
            finishContinue(JSONResult(
                ok: true,
                code: 0,
                message: "切入本件会话发现备份上限提示并已后台点击继续，暂不消耗续跑次数",
                mount_dir: mountCanonical,
                backup_skipped: true,
                conv_id: convId,
                conv_found: true,
                in_progress: true,
                sidebar_busy: false,
                has_stop_button: false,
                sidebar_desc: descNow,
                continued: false,
                press_fallback_selected: pressFallbackSelected
            ))
        }
    }

    // 防串话护栏：核对目录芯片与正文均含本件 mount_dir 完整路径
    if !conversationMatchesMountDir(wCheck, mountCanonical: mountCanonical, allConnected: allConnected) ||
       !conversationBodyHasMountPath(wCheck, mountCanonical: mountCanonical) {
        finishContinue(JSONResult(
            ok: false,
            code: 13,
            error: "Stopped to avoid sending to the wrong conversation: conversation \\(convId) does not use \\(mountCanonical)",
            mount_dir: mountCanonical,
            conv_id: convId,
            conv_found: true,
            in_progress: false,
            continued: false,
            press_fallback_selected: pressFallbackSelected
        ))
    }

    if !isConversationIdleAndReady(wCheck) {
        finishContinue(JSONResult(
            ok: false,
            code: 14,
            error: "Conversation \\(convId) has no usable message box, so the task cannot continue",
            mount_dir: mountCanonical,
            conv_id: convId,
            conv_found: true,
            in_progress: false,
            continued: false,
            press_fallback_selected: pressFallbackSelected
        ))
    }

    var finalModel = readCurrentModelName(axApp) ?? ""
    var modelChanged = false
    if !targetModel.isEmpty {
        let mRes = selectModelIfNeeded(axApp, targetModel: targetModel)
        finalModel = mRes.currentModel
        modelChanged = mRes.changed
        if !mRes.ok {
            finishContinue(JSONResult(
                ok: false,
                code: 14,
                error: mRes.error ?? "Could not switch models in the original conversation",
                mount_dir: mountCanonical,
                conv_id: convId,
                conv_found: true,
                in_progress: false,
                continued: false,
                press_fallback_selected: pressFallbackSelected,
                model_tier: finalModel,
                model_readable: !finalModel.isEmpty,
                model_changed: false,
                available_models: mRes.availableModels.isEmpty ? nil : mRes.availableModels
            ))
        }
    }

    let sent = inputAndSendPromptBackground(axApp, prompt: prompt)
    if !sent.ok {
        finishContinue(JSONResult(
            ok: false,
            code: 14,
            error: sent.error ?? "Could not continue in the original conversation",
            mount_dir: mountCanonical,
            backup_skipped: sent.backupSkipped,
            conv_id: convId,
            conv_found: true,
            in_progress: false,
            continued: false,
            press_fallback_selected: pressFallbackSelected,
            model_tier: finalModel,
            model_readable: !finalModel.isEmpty,
            model_changed: modelChanged
        ))
    }

    finishContinue(JSONResult(
        ok: true,
        code: 0,
        message: pressFallbackSelected ? "Continued in the selected conversation" : "Continued in the original conversation",
        mount_dir: mountCanonical,
        backup_skipped: sent.backupSkipped,
        conv_id: convId,
        conv_found: true,
        in_progress: false,
        sidebar_busy: false,
        has_stop_button: false,
        sidebar_desc: descNow,
        continued: true,
        press_fallback_selected: pressFallbackSelected,
        model_tier: finalModel,
        model_readable: !finalModel.isEmpty,
        model_changed: modelChanged
    ))
}

if cmd == "stop-conv" || cmd == "click-stop" {
    var convId = ""
    // 依据: 点击停止按钮后等待 Gemini.app 收起 stop_button 的默认上限 10 秒，兼顾响应速度与慢停场景。
    var waitSec: Double = 10.0
    var i = 1
    while i < args.count {
        if args[i] == "--conv-id", i + 1 < args.count {
            convId = args[i + 1]
            i += 2
        } else if args[i] == "--wait-sec", i + 1 < args.count {
            if let v = Double(args[i + 1]), v > 0 {
                waitSec = v
            }
            i += 2
        } else {
            i += 1
        }
    }
    if convId.isEmpty {
        emitAndExit(JSONResult(ok: false, code: 2, error: "\\(cmd) 需要 --conv-id 参数", stopped: false))
    }
    guard let app = getGeminiApp() else {
        emitAndExit(JSONResult(ok: false, code: 11, error: "Gemini.app 未运行，无法停止会话", conv_id: convId, stopped: false))
    }
    let axApp = AXUIElementCreateApplication(app.processIdentifier)
    // 先走统一安全窗口获取与 fail-safe 校验：真密码锁屏或唤醒失败时立刻 code=11 早退，严禁继续操作侧边栏。
    switch getMainWindowWithSafeWakeDetailed(axApp) {
    case .window:
        break
    case .failed(let failure):
        emitAndExit(JSONResult(
            ok: false,
            code: 11,
            error: mainWindowUnavailableError("未能读取 Gemini 主窗口或侧边栏，无法停止会话", context: failure),
            conv_id: convId,
            stopped: false,
            screen_locked: failure.snapshot.screenLocked,
            display_asleep: failure.snapshot.displayAsleep,
            password_required: failure.snapshot.isPasswordRequiredFailSafe,
            keybag_lock_state: failure.snapshot.keybagLockState.map { Int($0) } ?? -1,
            grace_remaining_sec: failure.snapshot.graceRemainingSec,
            screen_saver_running: failure.snapshot.screenSaverRunning,
            window_unavailable_reason: failure.reason.rawValue
        ))
    }
    guard ensureSidebarVisible(axApp), getMainWindow(axApp) != nil else {
        let failure = snapshotFailureContext()
        emitAndExit(JSONResult(
            ok: false,
            code: 11,
            error: mainWindowUnavailableError("未能读取 Gemini 主窗口或侧边栏，无法停止会话", context: failure),
            conv_id: convId,
            stopped: false,
            screen_locked: failure.snapshot.screenLocked,
            display_asleep: failure.snapshot.displayAsleep,
            password_required: failure.snapshot.isPasswordRequiredFailSafe,
            keybag_lock_state: failure.snapshot.keybagLockState.map { Int($0) } ?? -1,
            grace_remaining_sec: failure.snapshot.graceRemainingSec,
            screen_saver_running: failure.snapshot.screenSaverRunning,
            window_unavailable_reason: failure.reason.rawValue
        ))
    }
    let search = findSidebarConversationWithScroll(axApp, convId: convId)
    func finishStop(_ res: JSONResult) -> Never {
        var out = res
        let scrollAfter = restoreSidebarScrollPosition(axApp, scrollBefore: search.scrollBefore, didScroll: search.scrolled)
        out.sidebar_scrolled = search.scrolled
        out.sidebar_scroll_before = search.scrollBefore
        out.sidebar_scroll_after = scrollAfter
        emitAndExit(out)
    }
    guard let foundItem = search.item else {
        finishStop(JSONResult(
            ok: false,
            code: 13,
            error: "侧边栏未找到会话 \\(convId)，无法停止",
            conv_id: convId,
            conv_found: false,
            in_progress: false,
            stopped: false
        ))
    }
    let btnNow = foundItem.element
    let sel0 = isElementOrRowSelected(btnNow)
    if !(sel0.btnSelected || sel0.btnValueSelected || sel0.parentRowSelected) {
        axPress(btnNow)
        let selected = waitUntil(timeoutSec: kConvSwitchTimeoutSec) {
            guard let mw = getMainWindow(axApp),
                  let current = listSidebarConversations(mw).first(where: { $0.id == convId }) else { return false }
            let state = isElementOrRowSelected(current.element)
            return state.btnSelected || state.btnValueSelected || state.parentRowSelected
        }
        guard selected else {
            finishStop(JSONResult(ok: false, code: 14, error: "未确认已切到目标会话", conv_id: convId, stopped: false))
        }
    }
    guard let mw = getMainWindow(axApp) else {
        let failure = snapshotFailureContext()
        finishStop(JSONResult(
            ok: false,
            code: 11,
            error: mainWindowUnavailableError("The Gemini window disappeared after switching conversations", context: failure),
            conv_id: convId,
            conv_found: true,
            stopped: false,
            screen_locked: failure.snapshot.screenLocked,
            display_asleep: failure.snapshot.displayAsleep,
            password_required: failure.snapshot.isPasswordRequiredFailSafe,
            keybag_lock_state: failure.snapshot.keybagLockState.map { Int($0) } ?? -1,
            grace_remaining_sec: failure.snapshot.graceRemainingSec,
            screen_saver_running: failure.snapshot.screenSaverRunning,
            window_unavailable_reason: failure.reason.rawValue
        ))
    }
    let stopBtn = findStopButton(mw)
    let descBefore = axString(btnNow, kAXDescriptionAttribute)
    if stopBtn == nil && !isSidebarItemBusy(descBefore) {
        finishStop(JSONResult(
            ok: true,
            code: 0,
            message: "会话已处于停止状态",
            conv_id: convId,
            conv_found: true,
            in_progress: false,
            sidebar_busy: false,
            has_stop_button: false,
            sidebar_desc: descBefore,
            stopped: true
        ))
    }
    if let sbtn = stopBtn {
        let perr = axPress(sbtn)
        if perr != .success {
            finishStop(JSONResult(
                ok: false,
                code: 14,
                error: "点击 stop_button 失败（AXError \\(perr.rawValue)）",
                conv_id: convId,
                conv_found: true,
                in_progress: true,
                has_stop_button: true,
                stopped: false
            ))
        }
    }
    // 依据: 每 200ms 轮询一次 stop_button 与侧边栏忙态，确认会话真正停下。
    let stoppedOk = waitUntil(timeoutSec: waitSec, intervalMs: 200) {
        guard let wNow = getMainWindow(axApp) else { return false }
        let hasStopNow = findStopButton(wNow) != nil
        let descNow = axString(btnNow, kAXDescriptionAttribute)
        return !hasStopNow && !isSidebarItemBusy(descNow)
    }
    let descAfter = axString(btnNow, kAXDescriptionAttribute)
    if stoppedOk {
        finishStop(JSONResult(
            ok: true,
            code: 0,
            message: "已点击停止并确认会话停下",
            conv_id: convId,
            conv_found: true,
            in_progress: false,
            sidebar_busy: false,
            has_stop_button: false,
            sidebar_desc: descAfter,
            stopped: true
        ))
    }
    finishStop(JSONResult(
        ok: false,
        code: 14,
        error: "点击停止后等待 \\(String(format: "%.1f", waitSec))s 超时，会话仍在运行",
        conv_id: convId,
        conv_found: true,
        in_progress: true,
        sidebar_busy: isSidebarItemBusy(descAfter),
        has_stop_button: true,
        sidebar_desc: descAfter,
        stopped: false
    ))
}

if cmd == "rename-conv" {
    var convId = ""
    var newTitle = ""
    var i = 1
    while i < args.count {
        if args[i] == "--conv-id", i + 1 < args.count {
            convId = args[i + 1]
            i += 2
        } else if args[i] == "--title", i + 1 < args.count {
            newTitle = args[i + 1]
            i += 2
        } else {
            i += 1
        }
    }
    newTitle = newTitle.trimmingCharacters(in: .whitespacesAndNewlines)
    if convId.isEmpty || newTitle.isEmpty {
        emitAndExit(JSONResult(ok: false, code: 2, error: "rename-conv 需要 --conv-id 与 --title 参数", renamed: false))
    }
    guard let app = getGeminiApp() else {
        emitAndExit(JSONResult(ok: false, code: 11, error: "Gemini.app 未运行，无法重命名会话", conv_id: convId, renamed: false))
    }
    if app.isHidden {
        emitAndExit(JSONResult(
            ok: false,
            code: 14,
            error: "Gemini.app 当前处于最小化或隐藏状态，跳过重命名以避免 macOS 滞后弹出 AXSheet（保持普通后台窗口即可正常静默重命名）",
            conv_id: convId,
            renamed: false
        ))
    }
    let axApp = AXUIElementCreateApplication(app.processIdentifier)
    // 先尝试安全唤醒与 fail-safe 校验：真密码锁屏或唤醒失败时立刻 code=11 早退，严禁继续操作侧边栏；
    // 拿到主窗口后再校验最小化，防止免密护盾解除后暴露出的最小化窗口绕过 AXSheet 保护直接触发重命名。
    let mwPre: AXUIElement
    switch getMainWindowWithSafeWakeDetailed(axApp) {
    case .window(let win):
        mwPre = win
    case .failed(let failure):
        emitAndExit(JSONResult(
            ok: false,
            code: 11,
            error: mainWindowUnavailableError("未能读取 Gemini 主窗口或侧边栏，无法重命名会话", context: failure),
            conv_id: convId,
            renamed: false,
            screen_locked: failure.snapshot.screenLocked,
            display_asleep: failure.snapshot.displayAsleep,
            password_required: failure.snapshot.isPasswordRequiredFailSafe,
            keybag_lock_state: failure.snapshot.keybagLockState.map { Int($0) } ?? -1,
            grace_remaining_sec: failure.snapshot.graceRemainingSec,
            screen_saver_running: failure.snapshot.screenSaverRunning,
            window_unavailable_reason: failure.reason.rawValue
        ))
    }
    if axBool(mwPre, kAXMinimizedAttribute) == true {
        emitAndExit(JSONResult(
            ok: false,
            code: 14,
            error: "Gemini.app 当前处于最小化或隐藏状态，跳过重命名以避免 macOS 滞后弹出 AXSheet（保持普通后台窗口即可正常静默重命名）",
            conv_id: convId,
            renamed: false
        ))
    }
    guard ensureSidebarVisible(axApp), getMainWindow(axApp) != nil else {
        let failure = snapshotFailureContext()
        emitAndExit(JSONResult(
            ok: false,
            code: 11,
            error: mainWindowUnavailableError("未能读取 Gemini 主窗口或侧边栏，无法重命名会话", context: failure),
            conv_id: convId,
            renamed: false,
            screen_locked: failure.snapshot.screenLocked,
            display_asleep: failure.snapshot.displayAsleep,
            password_required: failure.snapshot.isPasswordRequiredFailSafe,
            keybag_lock_state: failure.snapshot.keybagLockState.map { Int($0) } ?? -1,
            grace_remaining_sec: failure.snapshot.graceRemainingSec,
            screen_saver_running: failure.snapshot.screenSaverRunning,
            window_unavailable_reason: failure.reason.rawValue
        ))
    }
    dismissStaleDialogs(axApp)
    let search = findSidebarConversationWithScroll(axApp, convId: convId)
    func finishRename(_ res: JSONResult) -> Never {
        var out = res
        let scrollAfter = restoreSidebarScrollPosition(axApp, scrollBefore: search.scrollBefore, didScroll: search.scrolled)
        out.sidebar_scrolled = search.scrolled
        out.sidebar_scroll_before = search.scrollBefore
        out.sidebar_scroll_after = scrollAfter
        emitAndExit(out)
    }
    guard let foundItem = search.item else {
        finishRename(JSONResult(
            ok: false,
            code: 13,
            error: "侧边栏未找到会话 \\(convId)，无法重命名",
            conv_id: convId,
            conv_found: false,
            renamed: false
        ))
    }
    let btnNow = foundItem.element

    func findRenameMenuItem(_ menu: AXUIElement) -> AXUIElement? {
        var items: [AXUIElement] = []
        axFindAll(menu, maxDepth: kRenameMenuItemDepth, pred: { axString($0, kAXRoleAttribute) == "AXMenuItem" }, out: &items)
        for it in items {
            let t = axString(it, kAXTitleAttribute)
            let d = axString(it, kAXDescriptionAttribute)
            if isRenameMenuItem(title: t, desc: d) {
                return it
            }
        }
        return nil
    }

    func findOpenContextMenu() -> AXUIElement? {
        // 实测(v1.153): Gemini 侧栏每个会话 AXCell 内自带与按钮同级的 AXMenu（id=sidebar.conversation.<cid>），
        // 优先在 btnNow 同级/父节点内按 convId 精确匹配，避免误命中其他会话的隐藏 AXMenu。
        if let parent = axParent(btnNow) {
            for child in axChildren(parent) {
                if axString(child, kAXRoleAttribute) == "AXMenu" {
                    let mid = axString(child, "AXIdentifier")
                    let hasRename = findRenameMenuItem(child) != nil
                    let fw = Double(axFrame(child)?.size.width ?? 0)
                    if isMatchingConversationContextMenu(
                        menuId: mid,
                        hasRenameItem: hasRename,
                        frameWidth: fw,
                        targetConvId: convId,
                        inTargetCell: true
                    ) {
                        return child
                    }
                }
            }
        }
        if let mw = getMainWindow(axApp) {
            var menus: [AXUIElement] = []
            axFindAll(mw, maxDepth: kRenameMenuScanDepth, pred: { axString($0, kAXRoleAttribute) == "AXMenu" }, out: &menus)
            for m in menus {
                let mid = axString(m, "AXIdentifier")
                let hasRename = findRenameMenuItem(m) != nil
                let fw = Double(axFrame(m)?.size.width ?? 0)
                if isMatchingConversationContextMenu(
                    menuId: mid,
                    hasRenameItem: hasRename,
                    frameWidth: fw,
                    targetConvId: convId,
                    inTargetCell: false
                ) {
                    return m
                }
            }
        }
        for child in axChildren(axApp) {
            if axString(child, kAXRoleAttribute) == "AXMenu" {
                let mid = axString(child, "AXIdentifier")
                let hasRename = findRenameMenuItem(child) != nil
                let fw = Double(axFrame(child)?.size.width ?? 0)
                if isMatchingConversationContextMenu(
                    menuId: mid,
                    hasRenameItem: hasRename,
                    frameWidth: fw,
                    targetConvId: convId,
                    inTargetCell: false
                ) {
                    return child
                }
            }
            var subMenus: [AXUIElement] = []
            axFindAll(child, maxDepth: kRenameMenuItemDepth, pred: { axString($0, kAXRoleAttribute) == "AXMenu" }, out: &subMenus)
            for m in subMenus {
                let mid = axString(m, "AXIdentifier")
                let hasRename = findRenameMenuItem(m) != nil
                let fw = Double(axFrame(m)?.size.width ?? 0)
                if isMatchingConversationContextMenu(
                    menuId: mid,
                    hasRenameItem: hasRename,
                    frameWidth: fw,
                    targetConvId: convId,
                    inTargetCell: false
                ) {
                    return m
                }
            }
        }
        return nil
    }

    func findSidebarMoreButton(_ convBtn: AXUIElement) -> AXUIElement? {
        var cur: AXUIElement? = convBtn
        for _ in 0..<kRenameParentMaxHops {
            guard let parent = cur.flatMap({ axParent($0) }) else { break }
            let role = axString(parent, kAXRoleAttribute)
            if role == "AXOutline" || role == "AXScrollArea" { break }
            var candidates: [AXUIElement] = []
            axFindAll(parent, maxDepth: kRenameParentMaxHops, pred: { el in
                if CFEqual(el, convBtn) { return false }
                let r = axString(el, kAXRoleAttribute)
                if r == "AXMenuButton" { return true }
                guard r == "AXButton" else { return false }
                let id = axString(el, "AXIdentifier").lowercased()
                let desc = axString(el, kAXDescriptionAttribute).lowercased()
                let title = axString(el, kAXTitleAttribute).lowercased()
                let help = axString(el, kAXHelpAttribute).lowercased()
                let all = "\\(id) \\(desc) \\(title) \\(help)"
                return all.contains("more") || all.contains("menu") || all.contains("options") ||
                       all.contains("ellipsis") || all.contains("更多") || all.contains("选项") || all.contains("菜单") ||
                       all.contains("その他") || all.contains("もっと見る") || all.contains("オプション")
            }, out: &candidates)
            if let first = candidates.first {
                return first
            }
            cur = parent
        }
        return nil
    }

    var openedMenu: AXUIElement? = nil
    if let moreBtn = findSidebarMoreButton(btnNow) {
        _ = axPress(moreBtn)
        _ = waitUntil(timeoutSec: kRenameMenuAppearTimeoutSec, intervalMs: kRenamePollIntervalMs) {
            openedMenu = findOpenContextMenu()
            return openedMenu != nil
        }
    }
    if openedMenu == nil {
        // 实测(v1.153): 对侧栏按钮调用 AXShowMenu 可能返回 -25204，但同级 AXMenu 仍可被定位与点击。
        _ = AXUIElementPerformAction(btnNow, kAXShowMenuAction as CFString)
        _ = waitUntil(timeoutSec: kRenameMenuAppearTimeoutSec, intervalMs: kRenamePollIntervalMs) {
            openedMenu = findOpenContextMenu()
            return openedMenu != nil
        }
    }
    if openedMenu == nil, let parent = axParent(btnNow) {
        _ = AXUIElementPerformAction(parent, kAXShowMenuAction as CFString)
        _ = waitUntil(timeoutSec: kRenameMenuAppearTimeoutSec, intervalMs: kRenamePollIntervalMs) {
            openedMenu = findOpenContextMenu()
            return openedMenu != nil
        }
    }

    guard let menu = openedMenu else {
        finishRename(JSONResult(
            ok: false,
            code: 14,
            error: "未能打开侧边栏会话菜单（未找到更多菜单按钮且 AXShowMenu 未弹出菜单）",
            conv_id: convId,
            conv_found: true,
            renamed: false
        ))
    }
    guard let renameItem = findRenameMenuItem(menu) else {
        _ = axCancel(menu)
        finishRename(JSONResult(
            ok: false,
            code: 14,
            error: "侧边栏会话菜单未找到「重命名/Rename」菜单项，已取消不盲点",
            conv_id: convId,
            conv_found: true,
            renamed: false
        ))
    }

    let pressRenameErr = axPress(renameItem)
    if pressRenameErr != .success {
        _ = axCancel(menu)
        finishRename(JSONResult(
            ok: false,
            code: 14,
            error: "点击重命名菜单项失败（AXError \\(pressRenameErr.rawValue)）",
            conv_id: convId,
            conv_found: true,
            renamed: false
        ))
    }

    func findRenameSheetOrDialog() -> AXUIElement? {
        if let mw = getMainWindow(axApp),
           let sheet = axFind(mw, maxDepth: kRenameMenuScanDepth, pred: {
               let r = axString($0, kAXRoleAttribute)
               return r == "AXSheet" || r == "AXDialog" || r == "AXPopover"
           }) {
            return sheet
        }
        for win in (axAttr(axApp, kAXWindowsAttribute) as? [AXUIElement] ?? []) {
            let sub = axString(win, kAXSubroleAttribute)
            let role = axString(win, kAXRoleAttribute)
            if sub == "AXDialog" || sub == "AXSystemDialog" || role == "AXSheet" || role == "AXDialog" {
                return win
            }
        }
        return nil
    }

    func dismissRenameDialogIfPresent() {
        guard let sheet = findRenameSheetOrDialog() else { return }
        if let cancelBtn = axFind(sheet, maxDepth: kRenameMenuScanDepth, pred: {
            guard axString($0, kAXRoleAttribute) == "AXButton" else { return false }
            let id = axString($0, "AXIdentifier").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            let t = axString($0, kAXTitleAttribute).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            let d = axString($0, kAXDescriptionAttribute).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            if ["tab_stop_取消", "tab_stop_cancel", "tab_stop_キャンセル"].contains(id) { return true }
            return ["取消", "cancel", "キャンセル"].contains(t) || ["取消", "cancel", "キャンセル"].contains(d)
        }) {
            _ = axPress(cancelBtn)
            return
        }
        _ = axCancel(sheet)
    }

    var renameContainer: AXUIElement? = nil
    var renameField: AXUIElement? = nil
    _ = waitUntil(timeoutSec: kRenameFieldAppearTimeoutSec, intervalMs: kRenamePollIntervalMs) {
        if let sheet = findRenameSheetOrDialog(),
           let tf = axFind(sheet, maxDepth: kRenameMenuScanDepth, pred: {
               let r = axString($0, kAXRoleAttribute)
               return r == "AXTextField" || r == "AXTextArea"
           }) {
            renameContainer = sheet
            renameField = tf
            return true
        }
        if let mw = getMainWindow(axApp),
           let area = findSidebarScrollArea(mw),
           let tf = axFind(area, maxDepth: kRenameMenuScanDepth, pred: {
               axString($0, kAXRoleAttribute) == "AXTextField"
           }) {
            renameContainer = area
            renameField = tf
            return true
        }
        return false
    }

    guard let tf = renameField else {
        dismissRenameDialogIfPresent()
        finishRename(JSONResult(
            ok: false,
            code: 14,
            error: "点击重命名后未找到标题输入框(AXTextField)，已自动尝试关闭残留弹窗",
            conv_id: convId,
            conv_found: true,
            renamed: false
        ))
    }

    let setErr = AXUIElementSetAttributeValue(tf, kAXValueAttribute as CFString, newTitle as CFTypeRef)
    if setErr != .success {
        dismissRenameDialogIfPresent()
        finishRename(JSONResult(
            ok: false,
            code: 14,
            error: "写入重命名标题失败（AXError \\(setErr.rawValue)）",
            conv_id: convId,
            conv_found: true,
            renamed: false
        ))
    }
    usleep(120_000) // 依据: 等待 SwiftUI AXTextField 绑定同步后再点击确认按钮

    var confirmed = false
    if let container = renameContainer,
       let confirmBtn = axFind(container, maxDepth: kRenameMenuScanDepth, pred: {
           guard axString($0, kAXRoleAttribute) == "AXButton" else { return false }
           return isRenameConfirmButton(
               id: axString($0, "AXIdentifier"),
               title: axString($0, kAXTitleAttribute),
               desc: axString($0, kAXDescriptionAttribute),
               enabled: axBool($0, kAXEnabledAttribute)
           )
       }) {
        if axPress(confirmBtn) == .success {
            confirmed = true
        }
    }
    if !confirmed {
        if AXUIElementPerformAction(tf, kAXConfirmAction as CFString) == .success {
            confirmed = true
        }
    }
    guard confirmed else {
        dismissRenameDialogIfPresent()
        finishRename(JSONResult(
            ok: false,
            code: 14,
            error: "未能确认提交重命名标题（未找到确认按钮且 AXConfirm 失败）",
            conv_id: convId,
            conv_found: true,
            renamed: false
        ))
    }

    _ = waitUntil(timeoutSec: kRenameConfirmWaitSec, intervalMs: kRenamePollIntervalMs) {
        guard let mw = getMainWindow(axApp) else { return false }
        if let current = listSidebarConversations(mw).first(where: { $0.id == convId }) {
            if current.desc.contains(newTitle) || axString(current.element, kAXTitleAttribute).contains(newTitle) {
                return true
            }
        }
        let stillSheet = axFind(mw, maxDepth: kRenameMenuItemDepth, pred: { axString($0, kAXRoleAttribute) == "AXSheet" }) != nil
        return !stillSheet
    }

    let descAfter: String
    if let mw = getMainWindow(axApp), let current = listSidebarConversations(mw).first(where: { $0.id == convId }) {
        descAfter = current.desc
    } else {
        descAfter = axString(btnNow, kAXDescriptionAttribute)
    }
    finishRename(JSONResult(
        ok: true,
        code: 0,
        message: "已重命名会话",
        conv_id: convId,
        conv_found: true,
        sidebar_desc: descAfter,
        renamed: true,
        conv_title: newTitle
    ))
}

if cmd == "read-model" {
    guard let app = getGeminiApp() else {
        emitAndExit(JSONResult(ok: false, code: 11, error: "Gemini.app 未运行，无法读取模型档位", model_readable: false))
    }
    let axApp = AXUIElementCreateApplication(app.processIdentifier)
    if case .failed(let failure) = getMainWindowWithSafeWakeDetailed(axApp) {
        emitAndExit(JSONResult(
            ok: false,
            code: 11,
            error: mainWindowUnavailableError("未能读取 Gemini 主窗口，无法读取模型档位", context: failure),
            model_readable: false,
            screen_locked: failure.snapshot.screenLocked,
            display_asleep: failure.snapshot.displayAsleep,
            password_required: failure.snapshot.isPasswordRequiredFailSafe,
            keybag_lock_state: failure.snapshot.keybagLockState.map { Int($0) } ?? -1,
            grace_remaining_sec: failure.snapshot.graceRemainingSec,
            screen_saver_running: failure.snapshot.screenSaverRunning,
            window_unavailable_reason: failure.reason.rawValue
        ))
    }
    if let name = readCurrentModelName(axApp) {
        emitAndExit(JSONResult(ok: true, code: 0, message: "读取到模型档位控件", model_tier: name, model_readable: true))
    }
    emitAndExit(JSONResult(ok: true, code: 0, message: "AX 树未暴露模型/思考档位控件，读不到", model_readable: false))
}

emitAndExit(JSONResult(ok: false, code: 2, error: "未知子命令：\\(cmd)"))
`,
  // oxlint-disable-next-line t3code/no-em-dash-copy -- Preserve the upstream Python source comment byte for byte.
  "gemini-app-run": `#!/usr/bin/env python3
"""
gemini-app-run: 把本机 /Applications/Gemini.app 任务模式当作纯后台 CLI 帮手使用。

用法:
  gemini-app-run --dir <项目文件夹> --brief <任务书文件> [--timeout 分钟] [--poll 秒] [--allow-folder-menu]
  gemini-app-run prepare-pool --dir <父目录> [--count N]
  gemini-app-run pool-status
  gemini-app-run pool-free --dir <项目文件夹> [--json]
  gemini-app-run setup-roots [父目录 ...]
  gemini-app-run connect-folder --dir <父目录>
  gemini-app-run resolve-mount --dir <项目文件夹> [--json]
  gemini-app-run status [--all]
  gemini-app-run check
  gemini-app-run dump
  gemini-app-run dismiss-backup-prompt
"""

from __future__ import annotations

import argparse
import contextlib
import datetime
import fcntl
import itertools
import json
import os
import platform
import re
import shutil
import signal
import statistics
import subprocess
import sys
import time

from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from run_status import read_json
HELPER_SRC = SCRIPT_DIR / "ax_helper.swift"
HELPER_BIN = Path(os.environ.get("GEMINI_APP_RUN_HELPER_BIN", str(SCRIPT_DIR / "gemini-ax-helper")))
STATE_DIR = Path(os.environ.get("GEMINI_APP_RUN_STATE_DIR", "/tmp/gemini-app-run-state"))
TASKS_DIR = STATE_DIR / "tasks"
LOCK_FILE = STATE_DIR / "dispatch.lock"
LOCK_QUEUE_DIR = STATE_DIR / "lock_queue"
LOCK_HOLD_LOG_FILE = STATE_DIR / "lock_hold.jsonl"
HELPER_METRICS_FILE = STATE_DIR / "helper_metrics.jsonl"
APP_HEALTH_STATE_FILE = STATE_DIR / "app_health.json"
POOL_FILE = STATE_DIR / "conv_pool.json"


def _default_parent_roots() -> list[str]:
    raw = os.environ.get("GEMINI_APP_RUN_PARENT_ROOTS", "").strip()
    if raw:
        parts = [p.strip() for p in re.split(r"[:,]", raw) if p.strip()]
        if parts:
            return parts
    return [
        str(Path.home() / "work"),
        str(Path.home() / "Projects"),
    ]


# 默认推荐父目录（可通过 GEMINI_APP_RUN_PARENT_ROOTS 覆盖）
DEFAULT_PARENT_ROOTS = _default_parent_roots()
# 依据: 继承原默认等待上限; 实测: 常规任务 0.5-15 分钟完成; 未验证: 超大任务由调用方传 --timeout 覆盖
DEFAULT_TIMEOUT_MIN = 15.0
# 依据: 平衡结果落盘响应延迟与磁盘轮询开销; 实测: 2s 轮询 CPU 占用可忽略; 未验证: 15 并发下 2s 轮询无瓶颈
DEFAULT_POLL_SEC = 2.0
# 依据: 防止极小 --poll 参数引发忙等空转; 实测: 0.5s 足够快; 未验证: 无
MIN_POLL_SEC = 0.5
# 依据: 二次确认 result.md 写入已落盘,避免读到半截写缓冲; 实测: 0.3s 稳定; 未验证: 大文件刷盘耗时
DONE_RECHECK_DELAY_SEC = 0.3
# 依据: 等待 result.md 期间定期后台检查晚弹的备份上限提示卡片,兼顾响应速度与 AX 查询开销; 实测: 单次检查 <50ms 且非阻塞拿锁不卡并发派发; 未验证: 15 并发满载下最优检查间隔
BACKUP_CHECK_INTERVAL_SEC = 4.0
# 依据: 允许单元测试调低备份提示巡检间隔,防止极小值引发忙等; 实测: 0.2s 足够快; 未验证: 无
MIN_BACKUP_CHECK_INTERVAL_SEC = 0.2
# 依据: 每 60 秒用侧边栏 desc / 正文 stop_button 轻量检查本件会话是否仍在跑,2 分钟内发现提前结束且巡检成本低; 实测: 单次 AX 轻量查询 <50ms,无截屏无全量 dump; 未验证: 15 并发满载下最优巡检间隔
CONTINUE_CHECK_INTERVAL_SEC = 60.0
# 確認待ちだけを早く見つけるための間隔。続きを頼む判定は早めない。
ATTENTION_CHECK_INTERVAL_SEC = 10.0
# カードを読むには Gemini の表示をその会話に切り替える。待っている間は、たまにしか読み直さない。
ATTENTION_REREAD_SEC = 300.0
ANSWER_LOCK_WAIT_SEC = 20.0
ANSWER_HELPER_TIMEOUT_SEC = 20.0
# 依据: 允许单元测试调低续跑巡检间隔,防止极小值引发忙等; 实测: 0.2s 足够快; 未验证: 无
MIN_CONTINUE_CHECK_INTERVAL_SEC = 0.2
# 依据: 同一对话无进展最多连续续跑 2 次,续 2 次仍无进展且无 DONE 按失败交回不死循环; 未验证: 超大批量任务是否需要放宽上限
MAX_CONTINUE_COUNT = 2
# 依据: 防止有进展但长期未写 DONE 时无限续跑刷屏，按 60 分钟任务每 5 分钟续跑 1 次估算总续跑硬上限 12 次
MAX_TOTAL_CONTINUE_COUNT = 12
# 依据: 任务书约定续跑连续发送失败 3 次即判定当前会话不可用，改开新对话重派一次，不再无限空转
MAX_CONTINUE_SEND_FAILS = 3
MAX_LIVE_CONV_CHECKS = 3  # 依据: 12-11 17:40 实测池里 73 个空闲对话逐个 conv-status(每个 10-35 秒)占着派发锁 30 分钟,堵住 10 件派发;找到 1 个健康的就停,最多查 3 个,都不行改开新对话
# 依据: 任务书约定续跑或派发连续发送失败后最多改开新对话重派 1 次，避免无限开新对话刷屏
MAX_REDISPATCH_NEW_CONV = 1
# 依据: Issue #10 — pool_all_busy 时限制最大重试次数与退避间隔，避免在 480s 内每 2 秒狂点侧边栏
DEFAULT_MAX_POOL_BUSY_RETRIES = 3
DEFAULT_POOL_BUSY_RETRY_WAIT_SECS = 10.0
# フォルダ一覧が開き損ねたときや、接続済みのフォルダが一覧に無いときは、ロックを一度放して再試行する。
# 外付けディスクが混んで応答が遅い間、Gemini はそのフォルダを一覧から外す。
DEFAULT_MAX_FOLDER_MENU_RETRIES = 4
DEFAULT_FOLDER_MENU_RETRY_WAIT_SECS = 1.0
DEFAULT_FOLDER_MISSING_RETRY_WAIT_SECS = 20.0


def get_max_pool_busy_retries() -> int:
    raw = os.environ.get("GEMINI_APP_MAX_POOL_BUSY_RETRIES", "").strip()
    if raw:
        try:
            return max(0, int(raw))
        except ValueError:
            pass
    return DEFAULT_MAX_POOL_BUSY_RETRIES


def get_pool_busy_retry_wait_sec() -> float:
    raw = os.environ.get("GEMINI_APP_POOL_BUSY_RETRY_WAIT_SECS", "").strip()
    if raw:
        try:
            return max(0.1, float(raw))
        except ValueError:
            pass
    return DEFAULT_POOL_BUSY_RETRY_WAIT_SECS


def get_max_folder_menu_retries() -> int:
    raw = os.environ.get("GEMINI_APP_MAX_FOLDER_MENU_RETRIES", "").strip()
    if raw:
        try:
            return max(0, int(raw))
        except ValueError:
            pass
    return DEFAULT_MAX_FOLDER_MENU_RETRIES


def get_folder_menu_retry_wait_sec(missing: bool) -> float:
    raw = os.environ.get("GEMINI_APP_FOLDER_MENU_RETRY_WAIT_SECS", "").strip()
    if raw:
        try:
            return max(0.05, float(raw))
        except ValueError:
            pass
    return DEFAULT_FOLDER_MISSING_RETRY_WAIT_SECS if missing else DEFAULT_FOLDER_MENU_RETRY_WAIT_SECS


# ax_helper 在 code 11 等窗口/锁屏失败场景返回的诊断字段，派发或建槽失败时须透传至任务状态与错误日志便于排障
AX_LOCK_DIAG_FIELDS = (
    "screen_locked",
    "display_asleep",
    "password_required",
    "keybag_lock_state",
    "grace_remaining_sec",
    "screen_saver_running",
    "window_unavailable_reason",
)


def extract_ax_lock_diagnostics(resp: dict | None) -> dict:
    if not isinstance(resp, dict):
        return {}
    return {k: resp[k] for k in AX_LOCK_DIAG_FIELDS if k in resp and resp[k] is not None}


def format_ax_lock_diagnostics(diag: dict) -> str:
    if not diag:
        return ""
    return ", ".join(f"{k}={diag[k]}" for k in AX_LOCK_DIAG_FIELDS if k in diag)


def is_maybe_sent(resp):
    """发送后未能确认、但任务可能已经发出（ax_helper 返回的错误带 MAYBE_SENT 标记）。

    这种情况下换新对话重派或再次续跑，会把同一任务发进多个对话，所以上层不再重发。
    """
    return isinstance(resp, dict) and "MAYBE_SENT" in str(resp.get("error") or "")
# 依据: 续跑达到上限仍未出现 DONE 的独立退出码,与原超时退出码 124 明确区分; 未验证: 上游调用方分流策略
EXIT_CODE_CONTINUE_EXHAUSTED = 16
# 依据: 紧接续跑耗尽退出码 16，独立标识对话停在「需要注意」(等人确认)超时的失败退出码
EXIT_CODE_NEEDS_ATTENTION = 17
# 依据: 任务书约定对话停在「需要注意」(等人确认)连续满 5 分钟(300 秒)自动失败交回，不再当成进行中干等 60 分钟超时
NEEDS_ATTENTION_FAIL_SEC = 300.0
# 依据: 允许单元测试通过环境变量调低需要注意失败阈值，防止 0 或负数误触发
MIN_NEEDS_ATTENTION_FAIL_SEC = 0.2
# 依据: brief 约定 conv_found:false 连续超过 10 分钟且任务目录 10 分钟无文件变动时记 app_state="lost"; 未验证: 上线后按实际丢失分布微调
CONV_LOST_THRESHOLD_SEC = 600.0
# 依据: 允许单元测试调低 lost 判定阈值,避免单测等待 10 分钟; 实测: 0.2s 足够快
MIN_CONV_LOST_THRESHOLD_SEC = 0.2
# 在任务目录写 .alive 心跳时间戳文件，供外部监控识别 App 仍在干活
ALIVE_FILENAME = ".alive"
# 依据: 紧接退出码 17，独立标识追问目标会话不健康（需要注意/在跑/找不到），提示调用方改用新派
EXIT_CODE_CONV_UNHEALTHY = 18
# 依据: App 已确认失联有独立退出码，沿用现有 18 后的空位。
EXIT_CODE_CONV_LOST = 19
# 依据: 外层 TERM 到 KILL 留 10 秒，给 AX 停止 6 秒并为归档留余量。
STOP_HELPER_TIMEOUT_SEC = 6
# 依据: 任务书约定最近 10 分钟(600 秒)内有心跳 .alive 更新或结果文件变大即判仍在产出
EXTEND_ACTIVE_WINDOW_SEC = 600.0
# 依据: 2026-12-11 任务书定每件跑完后对话留给原主人 2 小时(7200 秒)，期间仅 followup 可用，到期回池复用
RESERVE_SECONDS = 2 * 60 * 60
# 依据: 2026-12-11 任务书定侧栏标题总长不超过 28 字，避免被侧栏截断
MAX_CONV_TITLE_CHARS = 28
# 依据: 侧栏改名仅做菜单定位与输入确认，10 秒超时足够且失败不拖慢派发
RENAME_HELPER_TIMEOUT_SEC = 10.0
# 侧栏编号取运行目录名生成的 4 位短号
APP_TAG_LEN = 4
# 依据: 任务书约定仍在产出时每次自动延长 30 分钟(1800 秒)
EXTEND_STEP_SEC = 1800.0
# 依据: 任务书约定自动延时最多延到原时限的 3 倍
MAX_TIMEOUT_MULTIPLIER = 3.0
# 依据: 允许单元测试调低延时步长与活跃窗口阈值，防止 0 或负数误触发
MIN_EXTEND_TEST_SEC = 0.05
# 依据: 单次 gemini-ax-helper 调用上限,防止 AX 卡死长期占锁;12-11 20:1x 实测 App 侧栏约 300 会话时 dump 7.8s、conv-status 25s,60s 派发大批超时 → 放到 150s
HELPER_CALL_TIMEOUT_SEC = 150.0
# 依据: 12-11 20:1x 实测 conv-status 单次 25s(侧栏约 300 会话),20s 上限让轮询件查不到会话、10 分钟后误记 lost → 放到 60s
HELPER_CONV_STATUS_TIMEOUT_SEC = 60.0
# 依据: 允许单元测试调低单次 helper 调用超时阈值，防止 0 或负数误触发
MIN_HELPER_CALL_TIMEOUT_SEC = 0.2
# 派发阶段整体上限 8 分钟(480 秒)，超时仍未拿到 conv_id 即放锁退 13
DISPATCH_TIMEOUT_SEC = 480.0
# 依据: 允许单元测试调低派发阶段整体超时阈值，防止 0 或负数误触发
MIN_DISPATCH_TIMEOUT_SEC = 0.2
# 依据: 非阻塞轮询 dispatch.lock 的重试间隔 0.1 秒，兼顾快速拿锁与低 CPU 占用
LOCK_POLL_INTERVAL_SEC = 0.1
# 依据: 12-11 FDE 报急 34 并发下轮询/停对话饿死；0 级高优专供 conv-status/stop-conv/dismiss-backup/release-lease 短动作插队
LOCK_PRIORITY_HIGH = 0
# 依据: 12-11 FDE 报急 34 并发下长动作排队；1 级低优用于 dispatch/continue-conv/steer-conv/conv-health 等，同级严格 FCFS
LOCK_PRIORITY_LOW = 1
# 依据: 排队票据轮询间隔 50ms，比原 0.2s 更快抢到释放空档且单进程 CPU < 0.1%
LOCK_QUEUE_POLL_SEC = 0.05
# 依据: 票据文件写入后留 0.5s 宽限再判死票，避免跨进程创建瞬间被误删
LOCK_TICKET_GRACE_SEC = 0.5
# 连续 300s(5 分钟) 均抢不到锁时记录本地告警；可用 GEMINI_APP_LOCK_BUSY_ALERT_SECS 覆盖
LOCK_BUSY_ALERT_SEC = 300.0
# 依据: 允许单元测试通过环境变量调低连续锁忙告警阈值，防止 0 或负数误触发
MIN_LOCK_BUSY_ALERT_SEC = 0.2
# 依据: 任务书约定每个挂载目录最多保留 3 个空闲对话，多余条目从 conv_pool.json 摘除（只不复用、不碰侧边栏），防止池膨胀拖慢派发
MAX_IDLE_CONVS_PER_MOUNT = 3
# 依据: 允许单元测试通过环境变量调整单挂载目录空闲上限，最小保留 1 个
MIN_IDLE_CONVS_PER_MOUNT = 1
# 依据: 保留最近 200 条 conv-status/dispatch 耗时记录（远大于 5 次判据窗口），控制滚动文件体积 <30KB
HELPER_METRICS_MAX_LINES = 200
# 依据: 超过 200 条时截断保留最新 100 条，避免每次写入都重写文件
HELPER_METRICS_KEEP_LINES = 100
# 依据: 取最近 5 次 conv-status 耗时求中位数，既过滤单次偶发抖动又能及时发现 App 变慢
SLOW_CONV_STATUS_WINDOW = 5
# 依据: 12-11 20:35 重启后实测 conv-status 正常约 3.1s，28h 卡顿期实测 25s；取 15.0s（正常约 5 倍、卡顿 60%）作为中位数慢阈值
SLOW_CONV_STATUS_MEDIAN_SEC = 15.0
# 依据: 12-11 20:1x 实测卡顿期派发 helper 150s 仍超时；连续 2 次 dispatch 超时说明 App AX 已卡死，立即重启恢复
SLOW_DISPATCH_TIMEOUT_STREAK = 2
# 依据: 两次自动重启间隔下限 30 分钟(1800s)；12-11 实测重启后正常可持续数小时，既防反复重启抖动又能在半小时内兜底再次卡死
APP_RESTART_COOLDOWN_SEC = 1800.0
# 依据: 允许单元测试通过环境变量调低重启冷却时间，防止 0 或负数误触发
MIN_APP_RESTART_COOLDOWN_SEC = 0.1
# 依据: 12-11 实测 Gemini App 连跑 28 小时(100800s)后 RSS 达 1GB、CPU 55-77% 且 AX 严重卡顿；取 20 小时(72000s，约 28h 的 71%)作为无 busy 会话时的预防性重启阈值
APP_MAX_UPTIME_SEC = 72000.0
# 依据: 允许单元测试通过环境变量调低运行时长阈值，防止 0 或负数误触发
MIN_APP_MAX_UPTIME_SEC = 0.1
# 依据: osascript quit 指令正常 <1s，预留 10s 防止 UI 阻塞超时
APP_QUIT_CMD_TIMEOUT_SEC = 10.0
# 依据: 12-11 实测 Gemini App RSS 1GB 时退出落盘需数秒，给足 20s 优雅退出窗口再兜底强杀
APP_QUIT_WAIT_SEC = 20.0
# 依据: SIGKILL 强杀后等待内核回收进程窗口 5s
APP_KILL_WAIT_SEC = 5.0
# 依据: Gemini.app 冷启动并渲染主窗口预留 30s 上限（ax_helper 冷启动 15s + 主窗口就绪缓冲）
APP_LAUNCH_WAIT_SEC = 30.0
# 依据: 重启期间等待进程退出与主窗口就绪的轮询间隔 0.5s，兼顾响应速度与低 CPU
APP_RESTART_POLL_SEC = 0.5
# 依据: 重启后探活(dump/conv-status)单次超时 20s，正常重启后实测 3.1s 内返回
APP_POST_RESTART_PROBE_TIMEOUT_SEC = 20.0
# 依据: brief 约定结果交回自检不合格时同会话最多自动追问 2 轮，仍不达标则降级为 partial 交回主线，避免无限循环
MAX_QUALITY_FOLLOWUPS = 2
# 依据: 统一交回五段式必填章节（与 Codex 交付规范对齐）
QUALITY_REQUIRED_SECTIONS = ("结果", "改动", "验证", "没做完", "要我接手")
# 依据: brief 约定首行含 [重] 或 [方案] 时切最强思考档，其余用默认档
MODEL_TIER_HEAVY_MARKERS = ("[重]", "[方案]")

# 退出码约定:
# 0   - 成功 (result.md 出现末行 DONE)
# 2   - 参数或文件错误
# 10  - 缺少 macOS 辅助功能权限
# 11  - Gemini.app 未安装或无法打开主窗口
# 12  - 无法新建任务或切换到任务模式
# 13  - プロジェクトのフォルダを選べませんでした（或目标目录未在已连接父目录内）
# 14  - 写入提示词或发送失败
# 15  - 辅助程序编译/执行异常
# 16  - 对话提前停止，续跑达到上限仍未产出末行 DONE（与超时 124 区分）
# 17  - 对话停在「需要注意」(等人确认)持续超过阈值，自动失败交回
# 18  - 追问目标会话不健康（找不到/在跑/已被占用），提示改用新派
# 19  - 对话在侧栏持续找不到，且任务文件无动静
# 124 - 等待 result.md 末行 DONE 超时
# 130 - 用户中断 (SIGINT/SIGTERM)


def eprint(*args, **kwargs):
    print(*args, file=sys.stderr, **kwargs)


def ensure_state_dirs():
    TASKS_DIR.mkdir(parents=True, exist_ok=True)


def _helper_matches_host_arch(binary: Path) -> bool:
    """Check whether a compiled Mach-O helper binary supports the current CPU arch."""
    host_arch = platform.machine()
    if not host_arch:
        return True
    lipo = shutil.which("lipo")
    if not lipo:
        return True
    try:
        res = subprocess.run([lipo, "-archs", str(binary)], capture_output=True, text=True, timeout=5)
        if res.returncode != 0:
            return False
        return host_arch in res.stdout.split()
    except Exception:
        return True


def _helper_is_quarantined(binary: Path) -> bool:
    """Return True if macOS Gatekeeper attached com.apple.quarantine to the binary."""
    xattr = shutil.which("xattr")
    if not xattr:
        return False
    try:
        res = subprocess.run([xattr, "-p", "com.apple.quarantine", str(binary)], capture_output=True, text=True, timeout=5)
        return res.returncode == 0
    except Exception:
        return False


def ensure_helper_binary() -> Path:
    if os.environ.get("GEMINI_APP_RUN_HELPER_BIN"):
        return HELPER_BIN
    need_build = not HELPER_BIN.exists()
    if not need_build and HELPER_SRC.exists():
        if HELPER_SRC.stat().st_mtime > HELPER_BIN.stat().st_mtime:
            need_build = True
        elif not _helper_matches_host_arch(HELPER_BIN):
            need_build = True
        elif _helper_is_quarantined(HELPER_BIN) and shutil.which("swiftc"):
            need_build = True
    if need_build:
        if not HELPER_SRC.exists():
            eprint(f"错误：找不到辅助程序源码 {HELPER_SRC}")
            sys.exit(15)
        swiftc = shutil.which("swiftc")
        if not swiftc:
            eprint(
                "swiftc is missing, so gemini-ax-helper cannot be built.\\n"
                "Install Xcode Command Line Tools: xcode-select --install"
            )
            sys.exit(15)
        eprint(f"Building gemini-ax-helper for {platform.machine()}...")
        tmp_bin = HELPER_BIN.with_name(f".gemini-ax-helper.tmp.{os.getpid()}")
        try:
            res = subprocess.run(
                [
                    swiftc,
                    "-O",
                    "-framework",
                    "Cocoa",
                    "-framework",
                    "ApplicationServices",
                    str(HELPER_SRC),
                    "-o",
                    str(tmp_bin),
                ],
                capture_output=True,
                text=True,
            )
            if res.returncode != 0:
                eprint(f"Could not build gemini-ax-helper: \\n{res.stderr.strip()}")
                sys.exit(15)
            os.chmod(tmp_bin, 0o755)
            os.replace(tmp_bin, HELPER_BIN)
        finally:
            if tmp_bin.exists():
                try:
                    tmp_bin.unlink()
                except OSError:
                    pass
    return HELPER_BIN


def get_helper_call_timeout_sec() -> float:
    raw = os.environ.get("GEMINI_APP_RUN_HELPER_TIMEOUT_SEC", "").strip()
    if raw:
        try:
            return max(MIN_HELPER_CALL_TIMEOUT_SEC, float(raw))
        except ValueError:
            pass
    return HELPER_CALL_TIMEOUT_SEC


def get_helper_conv_status_timeout_sec() -> float:
    raw = os.environ.get("GEMINI_APP_RUN_CONV_STATUS_TIMEOUT_SEC", "").strip()
    if raw:
        try:
            return max(MIN_HELPER_CALL_TIMEOUT_SEC, float(raw))
        except ValueError:
            pass
    return HELPER_CONV_STATUS_TIMEOUT_SEC


def get_dispatch_timeout_sec() -> float:
    raw = os.environ.get("GEMINI_APP_RUN_DISPATCH_TIMEOUT_SEC", "").strip()
    if raw:
        try:
            return max(MIN_DISPATCH_TIMEOUT_SEC, float(raw))
        except ValueError:
            pass
    return DISPATCH_TIMEOUT_SEC


def get_max_idle_convs_per_mount() -> int:
    raw = os.environ.get("GEMINI_APP_RUN_MAX_IDLE_PER_MOUNT", "").strip()
    if raw:
        try:
            return max(MIN_IDLE_CONVS_PER_MOUNT, int(raw))
        except ValueError:
            pass
    return MAX_IDLE_CONVS_PER_MOUNT


_TICKET_SEQ = itertools.count(1)
_HELD_LOCK_DEPTH = 0


def get_lock_busy_alert_sec() -> float:
    raw = os.environ.get("GEMINI_APP_LOCK_BUSY_ALERT_SECS", "").strip()
    if raw:
        try:
            return max(MIN_LOCK_BUSY_ALERT_SEC, float(raw))
        except ValueError:
            pass
    return LOCK_BUSY_ALERT_SEC


def record_local_alert(kind: str, text: str) -> bool:
    """将告警或重启记录追加到本地 alerts.jsonl 并输出到 stderr，不依赖外部消息系统。"""
    try:
        STATE_DIR.mkdir(parents=True, exist_ok=True)
        entry = {
            "ts": datetime.datetime.now().isoformat(timespec="seconds"),
            "kind": kind,
            "text": text,
        }
        with (STATE_DIR / "alerts.jsonl").open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(entry, ensure_ascii=False) + "\\n")
    except Exception:
        pass
    eprint(f"[gemini-app-run] {text}")
    return True


def record_lock_busy_alert(task_id: str, conv_id: str, busy_sec: float) -> bool:
    """连续抢不到派发锁超过阈值时，记录一次本地告警。"""
    mins = busy_sec / 60.0
    text = (
        f"Gemini App 派发锁拥堵｜任务：{task_id}｜会话：{conv_id or '(未知)'}｜"
        f"已连续 {mins:.1f} 分钟({int(busy_sec)}s) 抢不到 dispatch.lock，请排查是否卡死或并发过高"
    )
    return record_local_alert("lock_busy", text)


def record_app_restart_event(
    reason: str,
    before_timing: str,
    after_timing: str,
    resumed_count: int,
    total_busy: int,
) -> bool:
    """Gemini App 自动重启后记录本地恢复事件（原因、前后耗时、续跑数）。"""
    text = (
        f"Gemini App 自动重启恢复｜原因：{reason}｜"
        f"耗时：{before_timing} -> {after_timing}｜"
        f"续跑会话：{resumed_count}/{total_busy}"
    )
    return record_local_alert("app_restart", text)


def get_app_restart_cooldown_sec() -> float:
    raw = os.environ.get("GEMINI_APP_RESTART_COOLDOWN_SECS", "").strip()
    if raw:
        try:
            return max(MIN_APP_RESTART_COOLDOWN_SEC, float(raw))
        except ValueError:
            pass
    return APP_RESTART_COOLDOWN_SEC


def get_app_max_uptime_sec() -> float:
    raw = os.environ.get("GEMINI_APP_MAX_UPTIME_SECS", "").strip()
    if raw:
        try:
            return max(MIN_APP_MAX_UPTIME_SEC, float(raw))
        except ValueError:
            pass
    return APP_MAX_UPTIME_SEC


def is_auto_restart_enabled() -> bool:
    if os.environ.get("GEMINI_APP_RUN_DISABLE_AUTO_RESTART", "").strip() == "1":
        return False
    if os.environ.get("GEMINI_APP_RUN_ENABLE_AUTO_RESTART", "").strip() == "1":
        return True
    # 依据: 若测试替换了 GEMINI_APP_RUN_HELPER_BIN 且未显式开启，默认不触发真实 App 重启，避免误关宿主机 Gemini.app
    if os.environ.get("GEMINI_APP_RUN_HELPER_BIN", "").strip():
        return False
    return True


def record_helper_metric(subcmd: str, duration_sec: float, ok: bool, timeout: bool, code: int) -> None:
    """将 conv-status / dispatch 的调用耗时追加记入滚动文件 helper_metrics.jsonl。"""
    if subcmd not in ("conv-status", "dispatch"):
        return
    try:
        HELPER_METRICS_FILE.parent.mkdir(parents=True, exist_ok=True)
        entry = {
            "ts": round(time.time(), 4),
            "subcmd": subcmd,
            "duration_sec": round(max(0.0, float(duration_sec)), 4),
            "ok": bool(ok),
            "timeout": bool(timeout),
            "code": int(code),
        }
        with open(HELPER_METRICS_FILE, "a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\\n")
        lines = HELPER_METRICS_FILE.read_text(encoding="utf-8").splitlines()
        if len(lines) > HELPER_METRICS_MAX_LINES:
            kept = "\\n".join(lines[-HELPER_METRICS_KEEP_LINES:]) + "\\n"
            tmp = HELPER_METRICS_FILE.with_suffix(".tmp")
            tmp.write_text(kept, encoding="utf-8")
            tmp.replace(HELPER_METRICS_FILE)
    except OSError:
        pass


def load_helper_metrics(since_ts: float = 0.0) -> list[dict]:
    """读取 helper_metrics.jsonl 中 since_ts 之后的记录。"""
    if not HELPER_METRICS_FILE.exists():
        return []
    out: list[dict] = []
    try:
        for line in HELPER_METRICS_FILE.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                item = json.loads(line)
            except json.JSONDecodeError:
                continue
            if not isinstance(item, dict):
                continue
            if float(item.get("ts") or 0.0) <= since_ts:
                continue
            out.append(item)
    except OSError:
        return []
    return out


def load_app_health_state() -> dict:
    if not APP_HEALTH_STATE_FILE.exists():
        return {}
    try:
        data = json.loads(APP_HEALTH_STATE_FILE.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            return data
    except Exception:
        pass
    return {}


def save_app_health_state(state: dict) -> None:
    try:
        APP_HEALTH_STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
        tmp = APP_HEALTH_STATE_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(APP_HEALTH_STATE_FILE)
    except OSError:
        pass


def evaluate_app_slow(
    metrics: list[dict] | None = None,
    *,
    since_ts: float | None = None,
) -> tuple[bool, str, dict]:
    """根据最近 helper 调用耗时判定 Gemini App 是否变慢。
    判据：
    1) 最近 SLOW_CONV_STATUS_WINDOW(5) 次 conv-status 耗时中位数 > SLOW_CONV_STATUS_MEDIAN_SEC(15.0s)
    2) 连续 SLOW_DISPATCH_TIMEOUT_STREAK(2) 次 dispatch 超时
    """
    if metrics is None:
        if since_ts is None:
            since_ts = float(load_app_health_state().get("last_restart_ts") or 0.0)
        metrics = load_helper_metrics(since_ts=since_ts)

    cs_samples = [
        float(m.get("duration_sec") or 0.0)
        for m in metrics
        if m.get("subcmd") == "conv-status"
    ]
    recent_cs = cs_samples[-SLOW_CONV_STATUS_WINDOW:]
    cs_median = statistics.median(recent_cs) if recent_cs else 0.0

    if len(recent_cs) >= SLOW_CONV_STATUS_WINDOW and cs_median > SLOW_CONV_STATUS_MEDIAN_SEC:
        return (
            True,
            f"最近 {len(recent_cs)} 次 conv-status 中位数 {cs_median:.1f}s > {SLOW_CONV_STATUS_MEDIAN_SEC:.1f}s",
            {
                "reason_type": "conv_status_slow",
                "conv_status_median_sec": round(cs_median, 2),
                "sample_count": len(recent_cs),
            },
        )

    dp_samples = [m for m in metrics if m.get("subcmd") == "dispatch"]
    recent_dp = dp_samples[-SLOW_DISPATCH_TIMEOUT_STREAK:]
    if len(recent_dp) >= SLOW_DISPATCH_TIMEOUT_STREAK and all(bool(m.get("timeout")) for m in recent_dp):
        return (
            True,
            f"连续 {len(recent_dp)} 次 dispatch 超时",
            {
                "reason_type": "dispatch_timeout_streak",
                "timeout_streak": len(recent_dp),
                "conv_status_median_sec": round(cs_median, 2),
                "sample_count": len(recent_cs),
            },
        )

    return (
        False,
        "ok",
        {
            "conv_status_median_sec": round(cs_median, 2),
            "sample_count": len(recent_cs),
        },
    )


def parse_ps_etime_sec(etime_str: str) -> float:
    """解析 macOS \`ps -o etime=\` 输出（[[dd-]hh:]mm:ss）为秒数。"""
    s = (etime_str or "").strip()
    if not s:
        return 0.0
    days = 0
    if "-" in s:
        d_part, s = s.split("-", 1)
        try:
            days = int(d_part)
        except ValueError:
            return 0.0
    parts = s.split(":")
    try:
        nums = [int(p) for p in parts]
    except ValueError:
        return 0.0
    if len(nums) == 2:
        hours, mins, secs = 0, nums[0], nums[1]
    elif len(nums) == 3:
        hours, mins, secs = nums[0], nums[1], nums[2]
    else:
        return 0.0
    return float(days * 86400 + hours * 3600 + mins * 60 + secs)


def get_gemini_app_pids() -> list[tuple[int, float]]:
    """返回当前运行的 /Applications/Gemini.app/Contents/MacOS/Gemini 主进程列表 [(pid, uptime_sec)]。"""
    fake_pids_file = os.environ.get("GEMINI_APP_RUN_FAKE_PIDS_FILE", "").strip()
    if fake_pids_file:
        p = Path(fake_pids_file)
        if not p.is_file():
            return []
        fake_out: list[tuple[int, float]] = []
        for ln in p.read_text(encoding="utf-8", errors="replace").splitlines():
            s = ln.strip()
            if not s:
                continue
            try:
                fake_out.append((int(s), 60.0))
            except ValueError:
                continue
        return fake_out
    try:
        res = subprocess.run(
            ["ps", "-eo", "pid=,etime=,comm="],
            capture_output=True,
            text=True,
            timeout=5,  # 依据: ps 查询进程列表正常 <50ms，预留 5s 防止极端负载卡住
        )
        if res.returncode != 0:
            return []
    except Exception:
        return []
    out: list[tuple[int, float]] = []
    for line in res.stdout.splitlines():
        line = line.strip()
        if not line:
            continue
        parts = line.split(None, 2)
        if len(parts) < 3:
            continue
        pid_s, etime_s, comm = parts
        if comm.strip() == "/Applications/Gemini.app/Contents/MacOS/Gemini":
            try:
                pid = int(pid_s)
            except ValueError:
                continue
            out.append((pid, parse_ps_etime_sec(etime_s)))
    return out


def get_gemini_app_uptime_sec() -> float | None:
    procs = get_gemini_app_pids()
    if not procs:
        return None
    return max(up for _pid, up in procs)


def has_busy_pool_convs(pool: dict) -> bool:
    """检查池里是否有存活进程占用的 busy 会话。"""
    convs = pool.get("conversations") or {}
    for entry in convs.values():
        if not isinstance(entry, dict):
            continue
        if entry.get("status") == "busy":
            bpid = int(entry.get("busy_pid") or 0)
            if pid_alive(bpid):
                return True
    return False


def restart_gemini_app_process(probe_conv_id: str = "") -> tuple[bool, str, float]:
    """执行 Gemini App 重启：osascript quit -> 等退出 -> open -g -j -a Gemini -> 等主窗口就绪。
    返回 (ok, after_timing_str, elapsed_sec)。
    """
    t0 = time.monotonic()
    try:
        subprocess.run(
            ["osascript", "-e", 'tell application "Gemini" to quit'],
            capture_output=True,
            text=True,
            timeout=APP_QUIT_CMD_TIMEOUT_SEC,
        )
    except Exception as exc:
        eprint(f"[gemini-app-run] 警告：osascript quit Gemini 异常：{exc}")

    quit_deadline = time.monotonic() + APP_QUIT_WAIT_SEC
    while time.monotonic() < quit_deadline:
        if not get_gemini_app_pids():
            break
        time.sleep(APP_RESTART_POLL_SEC)

    remaining_pids = get_gemini_app_pids()
    if remaining_pids:
        for pid, _up in remaining_pids:
            try:
                os.kill(pid, signal.SIGKILL)
            except OSError:
                pass
        kill_deadline = time.monotonic() + APP_KILL_WAIT_SEC
        while time.monotonic() < kill_deadline:
            if not get_gemini_app_pids():
                break
            time.sleep(APP_RESTART_POLL_SEC)

    try:
        subprocess.run(
            ["open", "-g", "-j", "-a", "/Applications/Gemini.app"],
            capture_output=True,
            text=True,
            timeout=APP_QUIT_CMD_TIMEOUT_SEC,
        )
    except Exception as exc:
        elapsed = max(0.0, time.monotonic() - t0)
        return False, f"启动失败({exc})", elapsed

    launch_deadline = time.monotonic() + APP_LAUNCH_WAIT_SEC
    window_ready = False
    probe_sec = 0.0  # 依据: 探活耗时初值置 0，随后由单调时钟差值覆写
    probe_name = "dump"
    while time.monotonic() < launch_deadline:
        if get_gemini_app_pids():
            p0 = time.monotonic()
            d_code, d_data = run_helper_json(["dump"], timeout_sec=APP_POST_RESTART_PROBE_TIMEOUT_SEC)
            probe_sec = max(0.0, time.monotonic() - p0)
            if d_code == 0 and d_data.get("ok"):
                window_ready = True
                break
        time.sleep(APP_RESTART_POLL_SEC)

    if window_ready and probe_conv_id:
        p0 = time.monotonic()
        c_code, c_data = run_helper_json(
            ["conv-status", "--conv-id", probe_conv_id],
            timeout_sec=APP_POST_RESTART_PROBE_TIMEOUT_SEC,
        )
        cs_sec = max(0.0, time.monotonic() - p0)
        if c_code == 0 and c_data.get("ok"):
            probe_name = "conv-status"
            probe_sec = cs_sec

    elapsed = max(0.0, time.monotonic() - t0)
    if not window_ready:
        return False, f"主窗口未就绪(重启耗时 {elapsed:.1f}s)", elapsed
    return True, f"重启后 {probe_name} {probe_sec:.1f}s（总重启耗时 {elapsed:.1f}s）", elapsed


def _project_dir_for_task(task_id: str, fallback_mount: str) -> Path:
    if task_id:
        sf = TASKS_DIR / f"{task_id}.json"
        if sf.exists():
            try:
                st = json.loads(sf.read_text(encoding="utf-8"))
                pdir = st.get("project_dir") or ""
                if pdir:
                    return Path(pdir)
            except Exception:
                pass
    return Path(fallback_mount or ".")


def resume_busy_conversations_locked(pool: dict) -> tuple[int, int]:
    """重启后对池里状态为 busy 的会话逐个触发续跑。返回 (成功续跑数, 总 busy 数)。"""
    convs = pool.get("conversations") or {}
    busy_items: list[tuple[str, dict]] = []
    for cid, entry in convs.items():
        if not isinstance(entry, dict):
            continue
        if entry.get("status") == "busy" and pid_alive(int(entry.get("busy_pid") or 0)):
            busy_items.append((cid, entry))

    resumed = 0
    for cid, entry in busy_items:
        mount_dir = str(entry.get("mount_dir") or "")
        task_id = str(entry.get("task_id") or "")
        project_dir = _project_dir_for_task(task_id, mount_dir)
        cont_prompt = build_continue_prompt(project_dir, mount_dir or str(project_dir), task_id)
        c_code, c_data = continue_conv_locked(cid, mount_dir or str(project_dir), cont_prompt)
        if c_code == 0 and c_data.get("ok") and (c_data.get("continued") or c_data.get("in_progress")):
            resumed += 1
            eprint(f"[gemini-app-run] App 重启后已触发会话 {cid}（任务 {task_id or '未知'}）续跑。")
        else:
            eprint(
                f"[gemini-app-run] 警告：App 重启后触发会话 {cid} 续跑未确认成功："
                f"{c_data.get('error') or c_code}"
            )
    return resumed, len(busy_items)


def should_attempt_auto_restart(now_ts: float | None = None) -> bool:
    """无锁快速预判当前是否满足慢阈值且已过冷却期，避免轮询循环无谓抢锁。"""
    if not is_auto_restart_enabled():
        return False
    now = time.time() if now_ts is None else now_ts
    health = load_app_health_state()
    last_ts = float(health.get("last_restart_ts") or 0.0)
    if last_ts > 0.0 and (now - last_ts) < get_app_restart_cooldown_sec():
        return False
    is_slow, _reason, _details = evaluate_app_slow(since_ts=last_ts)
    return is_slow


def inspect_composer_draft(include_text: bool = False) -> tuple[bool, int, str]:
    """只读检查 Gemini 主窗口输入框是否存在未发送草稿（不激活窗口、不碰剪贴板）。"""
    cmd = ["composer-ready"]
    if include_text:
        cmd.append("--include-draft")
    try:
        code, data = run_helper_json(cmd, timeout_sec=10.0)
    except Exception:
        return False, 0, ""
    if code != 0 or not isinstance(data, dict):
        return False, 0, ""
    has_draft = bool(data.get("composer_has_draft"))
    draft_len = int(data.get("composer_draft_len") or 0)
    draft_text = str(data.get("composer_draft_text") or "")
    return has_draft, draft_len, draft_text


def backup_composer_draft(draft_text: str) -> Path | None:
    """强制故障重启前将未发送草稿落盘到状态目录（0600 权限，不动系统剪贴板）。"""
    if not draft_text or not draft_text.strip():
        return None
    try:
        ensure_state_dirs()
        ts = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
        backup_path = STATE_DIR / f"draft-backup-{ts}-{os.getpid()}.txt"
        fd = os.open(str(backup_path), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(draft_text)
        return backup_path
    except OSError:
        return None


def maybe_auto_restart_gemini_app_locked(
    pool: dict,
    *,
    trigger: str = "dispatch",
    now_ts: float | None = None,
) -> tuple[bool, dict]:
    """在持有 dispatch.lock 时检查 App 健康度并按需执行自动重启恢复。
    触发条件（冷却期外）：
    1) evaluate_app_slow() 命中（无论是否有 busy 会话，重启后会自动续跑 busy 会话；重启前若有草稿先落盘备份）
    2) App 进程运行时长超过 APP_MAX_UPTIME_SEC 且当前无 busy 会话且输入框无未发送草稿（主动预防）
    """
    if not is_auto_restart_enabled():
        return False, {"skipped": "disabled"}

    now = time.time() if now_ts is None else now_ts
    health = load_app_health_state()
    last_ts = float(health.get("last_restart_ts") or 0.0)
    cooldown = get_app_restart_cooldown_sec()
    if last_ts > 0.0 and (now - last_ts) < cooldown:
        return False, {"skipped": "cooldown", "remaining_sec": round(cooldown - (now - last_ts), 1)}

    is_slow, slow_reason, details = evaluate_app_slow(since_ts=last_ts)
    reason = ""
    before_timing = ""
    draft_backup_path: Path | None = None
    if is_slow:
        reason = slow_reason
        if details.get("reason_type") == "conv_status_slow":
            before_timing = f"conv-status 中位数 {details['conv_status_median_sec']:.1f}s"
        else:
            before_timing = f"连续 {details.get('timeout_streak', SLOW_DISPATCH_TIMEOUT_STREAK)} 次 dispatch 超时"
        has_draft, draft_len, draft_text = inspect_composer_draft(include_text=True)
        if has_draft:
            draft_backup_path = backup_composer_draft(draft_text)
            if draft_backup_path is not None:
                eprint(f"[gemini-app-run] 检测到输入框未发送草稿（{draft_len} 字），故障重启前已备份至 {draft_backup_path}")
    else:
        uptime_sec = get_gemini_app_uptime_sec()
        max_uptime = get_app_max_uptime_sec()
        if uptime_sec is not None and uptime_sec >= max_uptime and not has_busy_pool_convs(pool):
            has_draft, draft_len, _ = inspect_composer_draft(include_text=False)
            if has_draft:
                eprint(f"[gemini-app-run] 跳过主动预防重启：检测到 Gemini 输入框存在未发送草稿（{draft_len} 字），待发送或清空后再重启。")
                return False, {"skipped": "composer_draft", "draft_len": draft_len}
            reason = f"主动预防：App 已连续运行 {fmt_duration(uptime_sec)}（超过 {fmt_duration(max_uptime)}）且无 busy 会话"
            cs_med = details.get("conv_status_median_sec")
            cs_cnt = int(details.get("sample_count") or 0)
            cs_note = f"conv-status 中位数 {cs_med:.1f}s" if cs_cnt > 0 else "无近期样本"
            before_timing = f"运行时长 {fmt_duration(uptime_sec)}（{cs_note}）"
        else:
            return False, {"skipped": "healthy"}

    busy_cids = [
        cid for cid, entry in (pool.get("conversations") or {}).items()
        if isinstance(entry, dict) and entry.get("status") == "busy" and pid_alive(int(entry.get("busy_pid") or 0))
    ]
    probe_cid = busy_cids[0] if busy_cids else ""
    eprint(f"[gemini-app-run] 触发 Gemini App 自动重启（入口={trigger}）：{reason}")
    ok, after_timing, elapsed = restart_gemini_app_process(probe_conv_id=probe_cid)

    restart_ts = time.time()
    health["last_restart_ts"] = round(restart_ts, 4)
    health["last_restart_at"] = datetime.datetime.fromtimestamp(restart_ts).isoformat(timespec="seconds")
    health["last_restart_reason"] = reason
    health["last_restart_ok"] = bool(ok)
    health["restart_count"] = int(health.get("restart_count") or 0) + 1
    save_app_health_state(health)

    resumed_count, total_busy = (0, len(busy_cids))
    if ok and busy_cids:
        resumed_count, total_busy = resume_busy_conversations_locked(pool)

    record_app_restart_event(
        reason=reason,
        before_timing=before_timing,
        after_timing=after_timing,
        resumed_count=resumed_count,
        total_busy=total_busy,
    )
    return ok, {
        "restarted": ok,
        "reason": reason,
        "before_timing": before_timing,
        "after_timing": after_timing,
        "elapsed_sec": round(elapsed, 2),
        "resumed_count": resumed_count,
        "total_busy": total_busy,
        "draft_backup_path": str(draft_backup_path) if draft_backup_path else "",
    }


def record_lock_hold(action: str, priority: int, wait_sec: float, hold_sec: float) -> None:
    """将每次持锁等待与持有时长追加记入 lock_hold.jsonl，便于排障与分布统计。"""
    try:
        LOCK_HOLD_LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
        entry = {
            "ts": round(time.time(), 4),
            "pid": os.getpid(),
            "action": action,
            "priority": priority,
            "wait_sec": round(wait_sec, 4),
            "hold_sec": round(hold_sec, 4),
        }
        with open(LOCK_HOLD_LOG_FILE, "a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\\n")
    except OSError:
        pass


def _parse_ticket_pid(ticket_name: str) -> int:
    if not ticket_name.endswith(".ticket"):
        return 0
    parts = ticket_name[:-7].split("_")
    if len(parts) < 4:
        return 0
    try:
        return int(parts[2])
    except ValueError:
        return 0


def _list_live_tickets(now_ts: float) -> list[Path]:
    """返回按优先级+入队时间排序的存活排队票据，并清理已死进程的残留票据。"""
    if not LOCK_QUEUE_DIR.exists():
        return []
    live: list[Path] = []
    try:
        candidates = sorted(LOCK_QUEUE_DIR.glob("*.ticket"), key=lambda p: p.name)
    except OSError:
        return []
    for p in candidates:
        t_pid = _parse_ticket_pid(p.name)
        if t_pid > 0 and not pid_alive(t_pid):
            try:
                st = p.stat()
                if (now_ts - st.st_mtime) >= LOCK_TICKET_GRACE_SEC:
                    p.unlink(missing_ok=True)
                    continue
            except OSError:
                continue
        live.append(p)
    return live


def has_high_priority_waiting() -> bool:
    """判断当前是否有高优短动作（0 级）正在排队等待 dispatch.lock。"""
    now_ts = time.time()
    prefix = f"{LOCK_PRIORITY_HIGH}_"
    for p in _list_live_tickets(now_ts):
        if p.name.startswith(prefix):
            t_pid = _parse_ticket_pid(p.name)
            if t_pid != os.getpid():
                return True
    return False


@contextlib.contextmanager
def fair_lock(
    action: str,
    priority: int = LOCK_PRIORITY_LOW,
    *,
    deadline_ts: float | None = None,
    wait_sec: float | None = None,
):
    """两级优先级 + 先来先服务(FCFS)排队锁，底层仍由 dispatch.lock 互斥并记录每次持锁时长。"""
    global _HELD_LOCK_DEPTH
    ensure_state_dirs()
    LOCK_QUEUE_DIR.mkdir(parents=True, exist_ok=True)
    # 依据: 若同进程在持锁期间收到 SIGTERM/SIGINT 触发信号处理器内的 stop_active_conversation/release_pool_lease，
    # 必须直接重入复用已持有的锁，否则会在自身持锁帧上自我死锁直到 STOP_LOCK_WAIT_SEC 超时。
    if _HELD_LOCK_DEPTH > 0:
        _HELD_LOCK_DEPTH += 1
        t0 = time.time()
        try:
            yield True
        finally:
            _HELD_LOCK_DEPTH -= 1
            record_lock_hold(action=action, priority=priority, wait_sec=0.0, hold_sec=max(0.0, time.time() - t0))  # 依据: 同进程重入直接复用已持有的锁，等待时间为 0
        return

    if deadline_ts is None and wait_sec is not None:
        deadline_ts = time.time() + max(0.0, float(wait_sec))

    # 纯非阻塞模式（如后台顺手点备份提示）：仅当队列为空且 flock 立即可得时拿锁
    if wait_sec == 0.0:
        with open(LOCK_FILE, "a+") as lf:
            if _list_live_tickets(time.time()):
                yield False
                return
            try:
                fcntl.flock(lf.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                yield False
                return
            acquired_ts = time.time()
            _HELD_LOCK_DEPTH += 1
            try:
                yield True
            finally:
                _HELD_LOCK_DEPTH -= 1
                hold_sec = max(0.0, time.time() - acquired_ts)
                try:
                    fcntl.flock(lf.fileno(), fcntl.LOCK_UN)
                except OSError:
                    pass
                record_lock_hold(action=action, priority=priority, wait_sec=0.0, hold_sec=hold_sec)  # 依据: 非阻塞模式不排队等待，wait_sec 恒为 0
        return

    seq = next(_TICKET_SEQ)
    enqueue_ts = time.time()
    ticket_name = f"{priority}_{time.time_ns():019d}_{os.getpid()}_{seq:06d}.ticket"
    ticket_path = LOCK_QUEUE_DIR / ticket_name
    tmp_ticket = LOCK_QUEUE_DIR / f".{ticket_name}.{os.getpid()}.tmp"
    try:
        tmp_ticket.write_text(f"{os.getpid()} {action}\\n", encoding="utf-8")
        os.replace(tmp_ticket, ticket_path)
    except OSError:
        tmp_ticket.unlink(missing_ok=True)
        # 退化到直接写 ticket
        try:
            ticket_path.write_text(f"{os.getpid()} {action}\\n", encoding="utf-8")
        except OSError:
            pass

    acquired = False
    acquired_ts = 0.0
    wait_actual = 0.0  # 依据: 实际等锁耗时初值为 0
    try:
        with open(LOCK_FILE, "a+") as lf:
            while True:
                now_ts = time.time()
                live = _list_live_tickets(now_ts)
                # 順番待ちに割り込んだ停止処理は、同じプロセスの先頭の票を使う。
                # 元の処理は停止処理が戻るまで動けない。排他は従来どおり flock で行う。
                is_head = (not live) or (_parse_ticket_pid(live[0].name) == os.getpid()) or (ticket_path not in live)
                if is_head:
                    try:
                        fcntl.flock(lf.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                        acquired = True
                        acquired_ts = time.time()
                        wait_actual = max(0.0, acquired_ts - enqueue_ts)
                        break
                    except BlockingIOError:
                        pass
                if deadline_ts is not None:
                    remaining = deadline_ts - time.time()
                    if remaining <= 0:
                        yield False
                        return
                    time.sleep(min(LOCK_QUEUE_POLL_SEC, remaining))
                else:
                    time.sleep(LOCK_QUEUE_POLL_SEC)
            _HELD_LOCK_DEPTH += 1
            try:
                yield True
            finally:
                _HELD_LOCK_DEPTH -= 1
                hold_sec = max(0.0, time.time() - acquired_ts)
                try:
                    fcntl.flock(lf.fileno(), fcntl.LOCK_UN)
                except OSError:
                    pass
                record_lock_hold(action=action, priority=priority, wait_sec=wait_actual, hold_sec=hold_sec)
    finally:
        try:
            ticket_path.unlink(missing_ok=True)
        except OSError:
            pass


def acquire_dispatch_lock(lf, deadline_ts: float) -> bool:
    """带截止时间的非阻塞轮询获取 dispatch.lock，超时返回 False，避免长期卡在 dispatching。"""
    while True:
        try:
            fcntl.flock(lf.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            return True
        except BlockingIOError:
            remaining = deadline_ts - time.time()
            if remaining <= 0:
                return False
            time.sleep(min(LOCK_POLL_INTERVAL_SEC, remaining))


def run_helper_json(args: list[str], timeout_sec: float | None = None) -> tuple[int, dict]:
    helper = ensure_helper_binary()
    if timeout_sec is not None:
        effective_timeout = max(MIN_HELPER_CALL_TIMEOUT_SEC, float(timeout_sec))
    elif args and args[0] == "conv-status":
        effective_timeout = get_helper_conv_status_timeout_sec()
    else:
        effective_timeout = get_helper_call_timeout_sec()
    subcmd = args[0] if args else "helper"
    t0 = time.monotonic()
    try:
        res = subprocess.run([str(helper)] + args, capture_output=True, text=True, timeout=effective_timeout)
    except subprocess.TimeoutExpired:
        elapsed = max(0.0, time.monotonic() - t0)
        record_helper_metric(subcmd=subcmd, duration_sec=elapsed, ok=False, timeout=True, code=13)
        return 13, {
            "ok": False,
            "code": 13,
            "timeout": True,
            "error": f"gemini-ax-helper {subcmd} did not finish within {effective_timeout:.1f} seconds",
        }
    elapsed = max(0.0, time.monotonic() - t0)
    raw = res.stdout.strip()
    data = {}
    if raw:
        for line in reversed(raw.splitlines()):
            line = line.strip()
            if line.startswith("{") and line.endswith("}"):
                try:
                    data = json.loads(line)
                    break
                except json.JSONDecodeError:
                    pass
    if not data:
        data = {
            "ok": res.returncode == 0,
            "code": res.returncode,
            "error": res.stderr.strip() or raw or f"gemini-ax-helper failed (code {res.returncode})",
        }
    record_helper_metric(
        subcmd=subcmd,
        duration_sec=elapsed,
        ok=(res.returncode == 0 and bool(data.get("ok"))),
        timeout=bool(data.get("timeout")),
        code=res.returncode,
    )
    return res.returncode, data


def create_task_dir(project_dir: Path) -> tuple[str, Path]:
    """原子创建 .gemini-task/<task_id> 目录，避免同秒并发触发 FileExistsError。"""
    base = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    task_root = project_dir / ".gemini-task"
    task_root.mkdir(parents=True, exist_ok=True)
    candidate = base
    idx = 1
    while True:
        task_dir = task_root / candidate
        try:
            task_dir.mkdir(parents=False, exist_ok=False)
            return candidate, task_dir
        except FileExistsError:
            candidate = f"{base}-{idx:02d}"
            idx += 1


def build_prompt(project_dir: Path, mount_dir: str, task_id: str) -> str:
    """接続先のフォルダに合わせて、Gemini に最初に送る文を作る。

    親フォルダが接続されている場合は、作業フォルダを明示して、ほかのプロジェクトの変更を防ぐ。
    パスの直後の「)」は ax_helper が会話の使い回しを判定する目印なので変えない。
    """
    proj_canon = os.path.realpath(str(project_dir))
    mount_canon = os.path.realpath(mount_dir) if mount_dir else proj_canon
    if mount_canon == proj_canon:
        return (
            f"Read .gemini-task/{task_id}/brief.md and do what it says (working folder: {proj_canon}). "
            f"Write the result to result.md in the same folder, appending after each finished item. "
            f"When everything is finished, write only DONE on the last line. "
            f"If you stop early, record your progress instead and do not write DONE. "
            f"Write every reply, progress note and result.md in the language of the request in brief.md, not the language of this message. "
            f"(This is a new, independent request. Ignore earlier messages in this conversation and follow only this brief.md.)"
        )
    rel_dir = os.path.relpath(proj_canon, mount_canon)
    rel_task = f"{rel_dir}/.gemini-task/{task_id}"
    return (
        f"The project working folder is {rel_dir} (absolute path: {proj_canon}). Read and write only inside this folder. "
        f"Read {rel_task}/brief.md and do what it says. Write the result to {rel_task}/result.md, appending after each finished item. "
        f"When everything is finished, write only DONE on the last line. "
        f"If you stop early, record your progress instead and do not write DONE. "
        f"Write every reply, progress note and result.md in the language of the request in brief.md, not the language of this message. "
        f"(This is a new, independent request. Ignore earlier messages in this conversation and follow only this brief.md.)"
    )





def build_continue_prompt(project_dir: Path, mount_dir: str, task_id: str) -> str:
    """同じ会話で続きを頼む文を作る。"""
    proj_canon = os.path.realpath(str(project_dir))
    mount_canon = os.path.realpath(mount_dir) if mount_dir else proj_canon
    if mount_canon == proj_canon:
        return (
            f"Continue with the remaining items in .gemini-task/{task_id}/brief.md. "
            f"Append to result.md and, when everything is finished, write only DONE on the last line. "
            f"Keep using the language of the request in brief.md."
        )
    rel_dir = os.path.relpath(proj_canon, mount_canon)
    rel_task = f"{rel_dir}/.gemini-task/{task_id}"
    return (
        f"Continue with the remaining items in {rel_task}/brief.md. "
        f"Append to {rel_task}/result.md and, when everything is finished, write only DONE on the last line. "
        f"Keep using the language of the request in brief.md."
    )





def build_followup_prompt(project_dir: Path, mount_dir: str, task_id: str) -> str:
    """同じ会話で追加の依頼をする文を作る。結果は新しいタスクの result.md に書かせる。"""
    proj_canon = os.path.realpath(str(project_dir))
    mount_canon = os.path.realpath(mount_dir) if mount_dir else proj_canon
    if mount_canon == proj_canon:
        return (
            f"[Follow-up] Continuing this conversation, read .gemini-task/{task_id}/brief.md and do what it says (working folder: {proj_canon}). "
            f"Append the result to the new .gemini-task/{task_id}/result.md and, when everything is finished, write only DONE on the last line. "
            f"If you stop early, record your progress instead and do not write DONE. "
            f"Use the language of the request in brief.md."
        )
    rel_dir = os.path.relpath(proj_canon, mount_canon)
    rel_task = f"{rel_dir}/.gemini-task/{task_id}"
    return (
        f"[Follow-up] Continuing this conversation. The project working folder is {rel_dir} (absolute path: {proj_canon}). Read and write only inside this folder. "
        f"Read {rel_task}/brief.md, do what it says and append the result to the new {rel_task}/result.md. "
        f"When everything is finished, write only DONE on the last line. If you stop early, record your progress instead and do not write DONE. "
        f"Use the language of the request in brief.md."
    )





def build_steer_prompt(project_dir: Path, mount_dir: str, task_id: str, steer_msg: str) -> str:
    """生成中途打断改派的提示词。"""
    proj_canon = os.path.realpath(str(project_dir))
    mount_canon = os.path.realpath(mount_dir) if mount_dir else proj_canon
    result_abs = f"{proj_canon}/.gemini-task/{task_id}/result.md"
    if mount_canon == proj_canon:
        rel_result = f".gemini-task/{task_id}/result.md"
    else:
        rel_result = f"{os.path.relpath(proj_canon, mount_canon)}/.gemini-task/{task_id}/result.md"
    return (
        f"Stop the current work and switch to this:\\n{steer_msg}\\n\\n"
        f"Write the final result to {rel_result} (absolute path: {result_abs}) and, when everything is finished, write only DONE on the last line."
    )




def check_result_done(result_path: Path) -> tuple[bool, str]:
    """检查 result.md 是否存在且最后一条非空行为 DONE。"""
    if not result_path.exists() or not result_path.is_file():
        return False, "result.md does not exist yet"
    try:
        text = result_path.read_text(encoding="utf-8", errors="replace")
    except OSError as exc:
        return False, f"Could not read result.md: {exc}"
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    if not lines:
        return False, "result.md is empty"
    last = lines[-1]
    cleaned = last.strip("\`*_ \\t\\r")
    if cleaned == "DONE":
        return True, "DONE"
    return False, f"result.md is unfinished (last line: {last[:60]})"


def detect_brief_model_tier(brief_path: Path) -> str:
    """根据任务书首行是否含 [重] 或 [方案] 决定期望档位：strongest 或 default。"""
    env_first = os.environ.get("GEMINI_APP_BRIEF_FIRST_LINE", "").strip()
    candidates = []
    if env_first:
        candidates.append(env_first)
    try:
        text = brief_path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        text = ""
    for ln in text.splitlines():
        s = ln.strip()
        if s:
            candidates.append(s)
            break
    lines = text.splitlines()
    for idx, ln in enumerate(lines):
        if ln.strip() in ("---", "## 任务书", "## 任务"):
            for nxt in lines[idx + 1:]:
                if nxt.strip():
                    candidates.append(nxt.strip())
                    break
    for c in candidates:
        if any(m in c for m in MODEL_TIER_HEAVY_MARKERS):
            return "strongest"
    return "default"


def probe_model_tier() -> dict:
    """只读探测 Gemini.app 当前模型/思考档位；若 AX 不可读则返回 model_readable=False，绝不猜测。"""
    code, data = run_helper_json(["read-model"], timeout_sec=min(10.0, get_helper_call_timeout_sec()))
    if code == 0 and data.get("ok"):
        return {
            "model_readable": bool(data.get("model_readable", False)),
            "model_tier": str(data.get("model_tier") or ""),
            "message": str(data.get("message") or ""),
        }
    return {
        "model_readable": False,
        "model_tier": "",
        "message": str(data.get("error") or f"read-model 不可读（退出码 {code}）"),
    }


def _should_enable_quality_gate(args, brief_path: Path) -> bool:
    env_val = os.environ.get("GEMINI_APP_QUALITY_GATE", "").strip().lower()
    if getattr(args, "quality_gate", False) or env_val in ("1", "true", "yes", "on"):
        return True
    if env_val in ("0", "false", "no", "off"):
        return False
    try:
        text = brief_path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return False
    return "状态: ok|partial|blocked" in text


def check_result_quality(result_path: Path, brief_path: Path, project_dir: Path) -> tuple[bool, list[str]]:
    """机检 result.md：首行状态、五段式章节、以及任务书「怎么算过」中可机检的文件存在性与数字验证证据。"""
    issues: list[str] = []
    try:
        text = result_path.read_text(encoding="utf-8", errors="replace")
    except OSError as exc:
        return False, [f"无法读取 result.md：{exc}"]
    non_empty = [ln.strip() for ln in text.splitlines() if ln.strip()]
    if not non_empty:
        return False, ["result.md 内容为空"]
    first_line = non_empty[0]
    if not re.match(r"^(?:[#>*\\-\\s]*)状态\\s*[:：]\\s*(ok|partial|blocked|完成|部分完成|停下|关卡|没做成)\\b", first_line, re.IGNORECASE):
        issues.append(f"首行缺少规范状态（需为「状态: ok|partial|blocked」，当前首行：{first_line[:50]}）")
    missing_sections = []
    for sec in QUALITY_REQUIRED_SECTIONS:
        if not re.search(rf"(?m)^\\s*(?:#{{1,4}}\\s*|\\*\\*|[-*]\\s*)?{re.escape(sec)}(?:\\*\\*|\\s*[:：]|\\s*$)", text):
            missing_sections.append(sec)
    if missing_sections:
        issues.append(f"缺少五段式章节：{'、'.join(missing_sections)}")

    try:
        brief_text = brief_path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        brief_text = ""
    if brief_text:
        m = re.search(r"(?ms)^##\\s*(?:怎么算过|验收标准|验收)\\s*$(.*?)(?:^##\\s+|\\Z)", brief_text)
        if m:
            criteria = m.group(1)
            file_candidates = re.findall(r"\`([A-Za-z0-9_./-]+\\.(?:txt|diff|json|csv|md|py|sh|swift|yaml|yml|toml))\`", criteria)
            checked_files: set[str] = set()
            for rel in file_candidates:
                if rel in checked_files or rel.startswith("/") or ".." in rel or "*" in rel:
                    continue
                base_name = os.path.basename(rel)
                if base_name in ("brief.md", "result.md"):
                    continue
                checked_files.add(rel)
                if not (project_dir / rel).exists():
                    issues.append(f"验收要求的文件不存在：{rel}")
            if re.search(r"(测试|单测|pytest|test|通过)", criteria, re.IGNORECASE):
                ver_m = re.search(r"(?ms)^\\s*(?:#{1,4}}\\s*|\\*\\*|[-*]\\s*)?验证(?:\\*\\*|\\s*[:：]|\\s*$)(.*?)(?:^\\s*(?:#{1,4}\\s*|\\*\\*|[-*]\\s*)?(?:没做完|要我接手)(?:\\*\\*|\\s*[:：]|\\s*$)|\\Z)", text)
                ver_body = ver_m.group(1) if ver_m else text
                if not re.search(r"\\d+", ver_body):
                    issues.append("「验证」段缺少具体数字/命令验证证据")
    return len(issues) == 0, issues


def strip_trailing_done(result_path: Path) -> None:
    """去掉 result.md 末行 DONE，便于同会话追问补全后再由模型写回 DONE。"""
    try:
        lines = result_path.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return
    while lines and not lines[-1].strip():
        lines.pop()
    if lines and lines[-1].strip().strip("\`*_ \\t\\r") == "DONE":
        lines.pop()
    try:
        result_path.write_text("\\n".join(lines) + ("\\n" if lines else ""), encoding="utf-8")
    except OSError:
        pass


def build_quality_followup_prompt(project_dir: Path, mount_dir: str, task_id: str, issues: list[str], round_idx: int) -> str:
    """生成交回自检不合格时的同会话追问词。"""
    proj_canon = os.path.realpath(str(project_dir))
    mount_canon = os.path.realpath(mount_dir) if mount_dir else proj_canon
    rel_result = f".gemini-task/{task_id}/result.md" if mount_canon == proj_canon else f"{os.path.relpath(proj_canon, mount_canon)}/.gemini-task/{task_id}/result.md"
    bullet_issues = "；".join(issues)
    return (
        f"【交回自检未过·第 {round_idx}/{MAX_QUALITY_FOLLOWUPS} 轮追问】"
        f"请对照 brief.md 修复以下缺失项：{bullet_issues}。"
        f"请更新 {rel_result}（首行必须为「状态: ok|partial|blocked」，含「结果 / 改动 / 验证 / 没做完 / 要我接手」五段），"
        f"补全后最后一行单独写 DONE。"
    )


def downgrade_result_to_partial(result_path: Path, issues: list[str]) -> None:
    """追问达到上限仍不合格时，把 result.md 首行降级为「状态: partial」并注明未过项。"""
    try:
        text = result_path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return
    lines = text.splitlines()
    while lines and not lines[-1].strip():
        lines.pop()
    has_done = bool(lines and lines[-1].strip().strip("\`*_ \\t\\r") == "DONE")
    if has_done:
        lines.pop()
    first_idx = next((i for i, ln in enumerate(lines) if ln.strip()), None)
    if first_idx is not None and re.match(r"^(?:[#>*\\-\\s]*)状态\\s*[:：]", lines[first_idx].strip()):
        lines[first_idx] = "状态: partial"
    else:
        lines.insert(0, "状态: partial")
    lines.append("")
    lines.append(f"[自动自检降级] 追问 {MAX_QUALITY_FOLLOWUPS} 轮后仍未满足：{'；'.join(issues)}")
    lines.append("DONE")
    try:
        result_path.write_text("\\n".join(lines) + "\\n", encoding="utf-8")
    except OSError:
        pass


def save_state(state_file: Path, state: dict):
    tmp = state_file.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(state_file)


def load_pool() -> dict:
    if not POOL_FILE.exists():
        return {"conversations": {}}
    try:
        data = json.loads(POOL_FILE.read_text(encoding="utf-8"))
        if isinstance(data, dict) and isinstance(data.get("conversations"), dict):
            return data
    except Exception:
        pass
    return {"conversations": {}}


def get_reserve_sec() -> float:
    raw = os.environ.get("GEMINI_APP_RUN_RESERVE_SEC", "").strip()
    if raw:
        try:
            return max(0.0, float(raw))
        except ValueError:
            pass
    return float(RESERVE_SECONDS)


def format_conv_title(line: str, brief_short: str, app_tag: str) -> str:
    """构造侧栏标题「<线名>·<件名短>·#<4位编号>」，总长严格不超过 MAX_CONV_TITLE_CHARS(28)。"""
    clean_line = " ".join(str(line or "").split()).strip() or "默认"
    clean_brief = " ".join(str(brief_short or "").split()).strip() or "任务"
    clean_tag = "".join(ch for ch in str(app_tag or "") if ch.isalnum())[-APP_TAG_LEN:] or "0000"
    suffix = f"·#{clean_tag}"
    # 依据: 保留后缀(6字)和中间分隔符(1字)后，剩余字数按线名与件名分配，确保总长 <= 28
    budget = MAX_CONV_TITLE_CHARS - len(suffix) - 1
    if len(clean_line) + len(clean_brief) > budget:
        # 依据: 线名最多占 10 字，留出余量给件名短标题，两者都能一眼辨认
        max_line = min(len(clean_line), 10)
        if budget - max_line < 1:
            max_line = max(1, budget - 1)
        clean_line = clean_line[:max_line]
        clean_brief = clean_brief[:max(1, budget - len(clean_line))]
    return f"{clean_line}·{clean_brief}{suffix}"[:MAX_CONV_TITLE_CHARS]


def rename_conversation_best_effort(conv_id: str, conv_title: str) -> tuple[bool, str]:
    """调用 helper 给侧栏会话改名；失败只记警告、不抛异常、不影响派活。"""
    cid = (conv_id or "").strip()
    title = (conv_title or "").strip()[:MAX_CONV_TITLE_CHARS]
    if not cid or not title:
        return False, ""
    r_code, r_resp = run_helper_json(
        ["rename-conv", "--conv-id", cid, "--title", title],
        timeout_sec=RENAME_HELPER_TIMEOUT_SEC,
    )
    if r_code == 0 and r_resp.get("ok"):
        return True, ""
    err = str(r_resp.get("error") or r_resp.get("message") or f"exit {r_code}")
    eprint(f"[gemini-app-run] 警告：重命名会话 {cid} 为「{title}」失败（code={r_code}：{err}），不影响任务继续。")
    return False, err


def prune_idle_pool_entries(pool: dict, max_idle_per_mount: int | None = None) -> int:
    """每个挂载目录最多保留 K 个空闲对话，多余条目从 conv_pool.json 摘除（只不复用、不碰侧边栏）；活跃 busy 与保留期内对话不动。"""
    limit = get_max_idle_convs_per_mount() if max_idle_per_mount is None else max(MIN_IDLE_CONVS_PER_MOUNT, int(max_idle_per_mount))
    convs = pool.get("conversations")
    if not isinstance(convs, dict) or len(convs) <= limit:
        return 0
    now = time.time()
    by_mount: dict[str, list[tuple[int, float, int, str]]] = {}
    for cid, entry in list(convs.items()):
        if not isinstance(entry, dict):
            continue
        bpid = int(entry.get("busy_pid") or 0)
        if entry.get("status") == "busy" and pid_alive(bpid):
            continue
        try:
            if float(entry.get("reserved_until") or 0.0) > now:
                continue
        except (ValueError, TypeError):
            pass
        mount_raw = entry.get("mount_dir") or ""
        mount_key = os.path.realpath(mount_raw) if mount_raw else ""
        last_done = entry.get("last_done")
        last_outcome = str(entry.get("last_outcome") or "")
        healthy = (last_done is not False) and (last_outcome in ("", "done"))
        by_mount.setdefault(mount_key, []).append((
            0 if healthy else 1,
            -float(entry.get("last_used_ts") or 0.0),
            int(entry.get("turns") or 0),
            cid,
        ))
    pruned = 0
    for entries in by_mount.values():
        if len(entries) <= limit:
            continue
        entries.sort()
        for _health_rank, _neg_ts, _turns, cid in entries[limit:]:
            if cid in convs:
                del convs[cid]
                pruned += 1
    return pruned


def save_pool(pool: dict):
    ensure_state_dirs()
    prune_idle_pool_entries(pool)
    tmp = POOL_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(pool, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(POOL_FILE)


def reap_dead_pool_leases(pool: dict) -> bool:
    """回收已退出进程占用的会话槽位，防止异常退出导致死锁；若任务记录未写 DONE，则由 _latest_task_unfinished_conv_ids 排除复用。"""
    changed = False
    convs = pool.setdefault("conversations", {})
    for cid, entry in convs.items():
        if not isinstance(entry, dict):
            continue
        if entry.get("status") == "busy":
            bpid = int(entry.get("busy_pid") or 0)
            if not pid_alive(bpid):
                entry["status"] = "idle"
                entry["busy_pid"] = 0
                entry["task_id"] = ""
                changed = True
    return changed


def _latest_task_unfinished_conv_ids() -> set[str]:
    """扫描 TASKS_DIR，找出最近一次记录状态非 done（含未写 DONE / needs_attention / 异常中断）的会话 ID。"""
    latest: dict[str, tuple[float, str, str]] = {}
    if not TASKS_DIR.is_dir():
        return set()
    for sf in TASKS_DIR.glob("*.json"):
        try:
            st = json.loads(sf.read_text(encoding="utf-8"))
        except Exception:
            continue
        cid = str(st.get("conv_id") or "")
        if not cid:
            continue
        ts = float(st.get("started_ts") or 0.0)
        prev = latest.get(cid)
        if prev is None or ts >= prev[0]:
            latest[cid] = (ts, str(st.get("status") or ""), str(st.get("app_state") or ""))
    return {
        cid for cid, (_ts, status, app_state) in latest.items()
        if status != "done" or app_state == "needs_attention"
    }


def pool_candidates_for_mount(pool: dict, mount_dir: str) -> tuple[list[str], list[str]]:
    """返回 (preferred_idle_conv_ids, excluded_conv_ids)。
    - preferred: 属于 mount_dir、空闲、未在原主人保留期内且上一件已写 DONE 的会话，按历史轮数升序、最近使用时间升序排列。
    - excluded: 正被活跃进程占用、仍在原主人保留期内(reserved_until > now)、上一件未写 DONE/处于 needs_attention、或登记为其他 mount_dir 的会话。
    """
    mount_canon = os.path.realpath(mount_dir) if mount_dir else ""
    unfinished_convs = _latest_task_unfinished_conv_ids()
    now = time.time()
    preferred = []
    excluded = []
    convs = pool.get("conversations", {})
    for cid, entry in convs.items():
        if not isinstance(entry, dict):
            continue
        emount = os.path.realpath(entry.get("mount_dir", "")) if entry.get("mount_dir") else ""
        status = entry.get("status", "idle")
        bpid = int(entry.get("busy_pid") or 0)
        if status == "busy" and pid_alive(bpid):
            excluded.append(cid)
            continue
        try:
            reserved_until = float(entry.get("reserved_until") or 0.0)
        except (ValueError, TypeError):
            reserved_until = 0.0
        if reserved_until > now:
            excluded.append(cid)
            continue
        last_done = entry.get("last_done")
        last_outcome = str(entry.get("last_outcome") or "")
        if last_done is False or (last_outcome and last_outcome != "done") or (last_done is None and cid in unfinished_convs):
            excluded.append(cid)
            continue
        if mount_canon and emount == mount_canon:
            preferred.append((int(entry.get("turns") or 0), float(entry.get("last_used_ts") or 0.0), cid))
        elif emount and mount_canon and emount != mount_canon:
            excluded.append(cid)
    preferred.sort(key=lambda x: (x[0], x[1], x[2]))
    return [x[2] for x in preferred], sorted(set(excluded))


def filter_preferred_convs_live(
    preferred_convs: list[str],
    excluded_convs: list[str],
    pool: dict,
    dispatch_deadline_ts: float | None = None,
) -> tuple[list[str], list[str], bool]:
    """派发前对候选复用会话做实时 conv-status 校验，排除 needs_attention / in_progress / 超时的会话。"""
    if not preferred_convs:
        return [], excluded_convs, False
    filtered: list[str] = []
    excluded_set = set(excluded_convs)
    pool_dirty = False
    convs = pool.setdefault("conversations", {})
    checks = 0
    for cid in preferred_convs:
        if filtered or checks >= MAX_LIVE_CONV_CHECKS:
            filtered.append(cid)  # 不再逐个实时查,保持原顺序交给派发;发不出去另有换新对话兜底
            continue
        chk_timeout = get_helper_conv_status_timeout_sec()
        if dispatch_deadline_ts is not None:
            rem = dispatch_deadline_ts - time.time()
            if rem <= 0:
                break
            chk_timeout = min(chk_timeout, max(MIN_HELPER_CALL_TIMEOUT_SEC, rem))
        checks += 1
        chk_code, chk_data = run_helper_json(["conv-status", "--conv-id", cid], timeout_sec=chk_timeout)
        if chk_data.get("timeout"):
            excluded_set.add(cid)
            eprint(f"[gemini-app-run] Skipping conversation {cid}: its state could not be read.")
            continue
        if chk_code == 0 and chk_data.get("ok"):
            if (
                chk_data.get("gemini_running")
                and not chk_data.get("conv_found")
                and "未能读取" not in str(chk_data.get("message") or "")
            ):
                excluded_set.add(cid)
                eprint(f"[gemini-app-run] Skipping conversation {cid}: it is not in the sidebar.")
                continue
            if chk_data.get("conv_found"):
                if chk_data.get("needs_attention"):
                    excluded_set.add(cid)
                    entry = convs.get(cid)
                    if isinstance(entry, dict):
                        entry["last_done"] = False
                        entry["last_outcome"] = "needs_attention"
                        pool_dirty = True
                    eprint(f"[gemini-app-run] Skipping conversation {cid}: it is waiting for confirmation.")
                    continue
                if chk_data.get("in_progress"):
                    excluded_set.add(cid)
                    eprint(f"[gemini-app-run] Skipping conversation {cid}: it is running.")
                    continue
        filtered.append(cid)
    return filtered, sorted(excluded_set), pool_dirty


def release_pool_lease(
    conv_id: str | None,
    owner_pid: int,
    last_done: bool | None = None,
    last_outcome: str = "",
):
    if not conv_id:
        return
    ensure_state_dirs()
    try:
        # 無期限に待つと、このプロセスの票が残って全員の送信が止まる。返せなくても、終了後に reap_dead_pool_leases が回収する。
        with fair_lock("release-lease", LOCK_PRIORITY_HIGH, wait_sec=get_stop_lock_wait_sec()) as locked:
            if not locked:
                return
            pool = load_pool()
            entry = pool.get("conversations", {}).get(conv_id)
            if isinstance(entry, dict) and int(entry.get("busy_pid") or 0) == owner_pid:
                now = time.time()
                entry["status"] = "idle"
                entry["busy_pid"] = 0
                entry["task_id"] = ""
                entry["last_used_ts"] = now
                if last_done is not None:
                    entry["last_done"] = bool(last_done)
                if last_outcome:
                    entry["last_outcome"] = last_outcome
                if last_done is True or last_outcome == "done":
                    reserve_sec = get_reserve_sec()
                    entry["reserved_until"] = (now + reserve_sec) if reserve_sec > 0 else 0.0
                save_pool(pool)
    except OSError:
        pass


def dispatch_new_conversation_locked(
    project_dir: Path,
    mount_dir: str,
    prompt: str,
    task_id: str,
    my_pid: int,
    extra_excluded: set[str],
    allow_open_panel: bool,
    conv_title: str = "",
    app_tag: str = "",
) -> tuple[int, dict, str]:
    """在 dispatch.lock 保护下排除所有已知旧会话并强制改开新对话重派一次。"""
    ensure_state_dirs()
    new_cid = ""
    with fair_lock("dispatch-new", LOCK_PRIORITY_LOW):
        pool = load_pool()
        if reap_dead_pool_leases(pool):
            save_pool(pool)
        all_excluded = sorted(set(pool.get("conversations", {}).keys()) | set(extra_excluded))
        helper_args = ["dispatch", "--dir", str(project_dir), "--prompt", prompt, "--skip-post-wait"]
        if mount_dir:
            helper_args += ["--mount-dir", mount_dir]
        for cid in all_excluded:
            helper_args += ["--exclude-conv", cid]
        helper_args.append("--allow-folder-menu")
        if allow_open_panel:
            helper_args.append("--allow-open-panel")
        code, resp = run_helper_json(helper_args)
        if code == 0 and resp.get("ok"):
            new_cid = resp.get("conv_id") or ""
            actual_mount_now = os.path.realpath(resp.get("mount_dir") or mount_dir or str(project_dir))
            if new_cid:
                convs = pool.setdefault("conversations", {})
                prev_turns = int((convs.get(new_cid) or {}).get("turns") or 0)
                convs[new_cid] = {
                    "mount_dir": actual_mount_now,
                    "status": "busy",
                    "busy_pid": my_pid,
                    "task_id": task_id,
                    "turns": prev_turns + 1,
                    "last_used_ts": time.time(),
                    "last_done": False,
                    "last_outcome": "running",
                }
                if conv_title:
                    convs[new_cid]["conv_title"] = conv_title
                if app_tag:
                    convs[new_cid]["app_tag"] = app_tag
                save_pool(pool)
                if conv_title:
                    rename_conversation_best_effort(new_cid, conv_title)
    return code, resp, new_cid


def pid_alive(pid: int) -> bool:
    if pid <= 0:
        return False
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True


def fmt_duration(sec: float) -> str:
    sec = max(0, int(sec))
    m, s = divmod(sec, 60)
    h, m = divmod(m, 60)
    if h > 0:
        return f"{h}h{m:02d}m{s:02d}s"
    if m > 0:
        return f"{m}m{s:02d}s"
    return f"{s}s"


def cmd_check(_args) -> int:
    code, data = run_helper_json(["check"])
    if data.get("ok"):
        print(data.get("message", "状态正常"))
        print("  辅助功能权限: 已授权")
        print(f"  Gemini.app: {'运行中' if data.get('gemini_running') else '已安装（未运行，派活时将后台启动）'}")
        active_user = data.get("active_user_alias")
        if active_user:
            print(f"  当前账号: {active_user}")
        connected = data.get("connected_folders") or []
        print(f"  已连接目录数: {len(connected)}")
        if data.get("screen_locked"):
            if data.get("password_required") is False:
                rem = data.get("grace_remaining_sec")
                rem_note = f"，剩余约 {rem}s" if isinstance(rem, int) else ""
                print(f"  屏幕状态: 免密屏保/熄屏宽限期（派发前将尝试安全唤醒解除护盾{rem_note}）")
            else:
                print("  屏幕状态: 已锁屏（锁屏状态下 WindowServer 不暴露主窗口，派发将返回退出码 11）")
        elif data.get("display_asleep"):
            print("  屏幕状态: 显示器息屏（派发前将尝试自动唤醒）")
        rec = data.get("recommended_roots") or {}
        if rec:
            parts = [f"{k}({'已连' if v else '未连'})" for k, v in sorted(rec.items())]
            print(f"  推荐父目录: {', '.join(parts)}")
        return 0
    eprint(f"检查未通过（退出码 {code}）：{data.get('error', '未知错误')}")
    return code if code != 0 else 1


def get_backup_check_interval_sec() -> float:
    raw = os.environ.get("GEMINI_APP_RUN_BACKUP_CHECK_SEC")
    if raw:
        try:
            return max(MIN_BACKUP_CHECK_INTERVAL_SEC, float(raw))
        except ValueError:
            pass
    return BACKUP_CHECK_INTERVAL_SEC


def get_continue_check_interval_sec() -> float:
    raw = os.environ.get("GEMINI_APP_RUN_CONTINUE_CHECK_SEC")
    if raw:
        try:
            return max(MIN_CONTINUE_CHECK_INTERVAL_SEC, float(raw))
        except ValueError:
            pass
    return CONTINUE_CHECK_INTERVAL_SEC


def get_conv_lost_threshold_sec() -> float:
    raw = os.environ.get("GEMINI_APP_RUN_CONV_LOST_SEC")
    if raw:
        try:
            return max(MIN_CONV_LOST_THRESHOLD_SEC, float(raw))
        except ValueError:
            pass
    return CONV_LOST_THRESHOLD_SEC


def get_needs_attention_fail_sec() -> float:
    raw = os.environ.get("GEMINI_APP_RUN_NEEDS_ATTENTION_SEC")
    if raw:
        try:
            return max(MIN_NEEDS_ATTENTION_FAIL_SEC, float(raw))
        except ValueError:
            pass
    return NEEDS_ATTENTION_FAIL_SEC


def touch_alive_file(task_dir: Path, ts: float | None = None) -> Path:
    """在任务目录写入/刷新 .alive 心跳时间戳，供外层沉默监控识别侧边栏 in_progress 仍在干活。"""
    now_ts = time.time() if ts is None else float(ts)
    alive_path = task_dir / ALIVE_FILENAME
    try:
        alive_path.write_text(f"{now_ts:.3f}\\n", encoding="utf-8")
    except OSError:
        pass
    return alive_path


def latest_task_dir_mtime(task_dir: Path) -> float:
    """返回任务目录及其内部所有文件（不含 .alive 心跳）的最新修改时间戳。"""
    latest = 0.0
    try:
        latest = max(latest, task_dir.stat().st_mtime)
        for p in task_dir.rglob("*"):
            if p.name == ALIVE_FILENAME:
                continue
            try:
                latest = max(latest, p.stat().st_mtime)
            except OSError:
                pass
    except OSError:
        pass
    return latest


# 依据: 12-11 19:5x 实测 34 个 App 进程排队派发,轮询件单次非阻塞抢锁 40 分钟一次没抢到(FDE SWITCH2 心跳停在 19:10);改成高优排队等待一段时间再放弃
STATUS_LOCK_WAIT_SEC = 45.0
# 依据: 停会话关系到正式切换不能留孤儿,给更长的抢锁时间
STOP_LOCK_WAIT_SEC = 120.0
# 依据: 允许单元测试调低高优抢锁等待阈值，防止测试干等 45s/120s
MIN_LOCK_WAIT_TEST_SEC = 0.05


def get_status_lock_wait_sec() -> float:
    raw = os.environ.get("GEMINI_APP_STATUS_LOCK_WAIT_SEC", "").strip()
    if raw:
        try:
            return max(MIN_LOCK_WAIT_TEST_SEC, float(raw))
        except ValueError:
            pass
    return STATUS_LOCK_WAIT_SEC


def get_stop_lock_wait_sec() -> float:
    raw = os.environ.get("GEMINI_APP_STOP_LOCK_WAIT_SEC", "").strip()
    if raw:
        try:
            return max(MIN_LOCK_WAIT_TEST_SEC, float(raw))
        except ValueError:
            pass
    return STOP_LOCK_WAIT_SEC


def _flock_with_wait(lf, wait_sec: float) -> bool:
    deadline = time.time() + wait_sec
    while True:
        try:
            fcntl.flock(lf.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            return True
        except BlockingIOError:
            if time.time() >= deadline:
                return False
            time.sleep(0.2)  # 依据: 派发一次持锁几十秒,0.2 秒探一次足够抢到释放空档又不占 CPU


def try_check_conv_status_nonblocking(conv_id: str, *, allow_tool: bool = False) -> tuple[bool, dict]:
    """高优排队获取 dispatch.lock 后轻量查询本件会话是否仍在进行中（仅读侧边栏/正文 stop_button）。"""
    ensure_state_dirs()
    with fair_lock("conv-status", LOCK_PRIORITY_HIGH, wait_sec=get_status_lock_wait_sec()) as locked:
        if not locked:
            return False, {"ok": True, "lock_busy": True}
        argv = ["conv-status", "--conv-id", conv_id]
        if allow_tool:
            argv.append("--allow-tool-confirmation")
        code, data = run_helper_json(argv)
    return (code == 0 and bool(data.get("ok"))), data


def attention_answer_file(task_id: str) -> Path:
    """K3 Code から答えた印。見張り役がカードを読み直したら消す。"""
    return STATE_DIR / "tasks" / f"{task_id}.answered"


def record_attention(state: dict, data: dict, read_at: float) -> None:
    state["attention_text"] = data.get("attention_text") or ""
    state["attention_details"] = data.get("attention_details") or ""
    state["attention_choices"] = data.get("attention_choices") or []
    state["attention_read_at"] = read_at


def cmd_answer_attention(args) -> int:
    if not args.conv_id or not args.task_id:
        eprint("answer-attention needs --task-id and --conv-id")
        return 2
    ensure_state_dirs()
    with fair_lock("answer-attention", LOCK_PRIORITY_HIGH, wait_sec=ANSWER_LOCK_WAIT_SEC) as locked:
        if not locked:
            code, data = 13, {"ok": False, "error": "Another GeminiDock task is using the Gemini window"}
        else:
            code, data = run_helper_json(
                [
                    "answer-attention",
                    "--conv-id", args.conv_id,
                    "--card", args.card or "",
                    "--details", args.details or "",
                    "--choice", args.choice or "",
                ],
                timeout_sec=ANSWER_HELPER_TIMEOUT_SEC,
            )
    attention_answer_file(args.task_id).touch()
    print(json.dumps(data, ensure_ascii=False))
    return code


def stop_active_conversation(conv_id: str) -> bool:
    if not conv_id:
        return False
    with fair_lock("stop-conv", LOCK_PRIORITY_HIGH, wait_sec=get_stop_lock_wait_sec()) as locked:
        if not locked:
            eprint(f"[gemini-app-run] 暂不能核实会话 {conv_id} 已停：派发锁忙")
            return False
        code, data = run_helper_json(["click-stop", "--conv-id", conv_id], timeout_sec=STOP_HELPER_TIMEOUT_SEC)
        if code == 2 or (code != 0 and not data.get("stopped") and "click-stop" in str(data.get("error") or "").lower()):
            code, data = run_helper_json(["stop-conv", "--conv-id", conv_id], timeout_sec=STOP_HELPER_TIMEOUT_SEC)
    stopped = code == 0 and bool(data.get("stopped"))
    if not stopped:
        eprint(f"[gemini-app-run] 未核实会话 {conv_id} 已停：{data.get('error') or code}")
    return stopped


def get_extend_active_window_sec() -> float:
    raw = os.environ.get("GEMINI_APP_ACTIVE_WINDOW_SECS", "").strip()
    if raw:
        try:
            return max(MIN_EXTEND_TEST_SEC, float(raw))
        except ValueError:
            pass
    return EXTEND_ACTIVE_WINDOW_SEC


def get_extend_step_sec() -> float:
    raw = os.environ.get("GEMINI_APP_EXTEND_STEP_SECS", "").strip()
    if raw:
        try:
            return max(MIN_EXTEND_TEST_SEC, float(raw))
        except ValueError:
            pass
    return EXTEND_STEP_SEC


def check_conv_health_locked(conv_id: str, pool: dict) -> tuple[bool, int, str, dict]:
    """在调用方持有 dispatch.lock 时校验目标会话是否健康可追问。"""
    entry = (pool.get("conversations") or {}).get(conv_id)
    if isinstance(entry, dict) and entry.get("status") == "busy":
        busy_pid = int(entry.get("busy_pid") or 0)
        if busy_pid and pid_alive(busy_pid):
            return (False, EXIT_CODE_CONV_UNHEALTHY, f"原会话 {conv_id} 仍在运行中（PID {busy_pid}），无法追问，请改用新派", {"conv_id": conv_id, "in_progress": True})
    code, data = run_helper_json(["conv-status", "--conv-id", conv_id])
    if code != 0 or not data.get("ok") or not data.get("conv_found"):
        return (False, EXIT_CODE_CONV_UNHEALTHY, f"原会话 {conv_id} 未找到或不可用，无法追问，请改用新派", data)
    if data.get("needs_attention"):
        return (False, EXIT_CODE_NEEDS_ATTENTION, f"原会话 {conv_id} 处于「需要注意」(等人确认)，无法追问，请改用新派", data)
    if data.get("in_progress"):
        return (False, EXIT_CODE_CONV_UNHEALTHY, f"原会话 {conv_id} 仍在运行中，无法追问，请改用新派", data)
    return (True, 0, "ok", data)


def cmd_conv_health(args) -> int:
    """校验指定 conv_id 是否健康且空闲（供 followup 派发前快速检查）。"""
    if not args.conv_id:
        eprint("错误：conv-health 需要 --conv-id <会话ID>")
        return 2
    ensure_state_dirs()
    with fair_lock("conv-health", LOCK_PRIORITY_LOW):
        pool = load_pool()
        if reap_dead_pool_leases(pool):
            save_pool(pool)
        healthy, code, msg, data = check_conv_health_locked(args.conv_id, pool)
    if getattr(args, "json", False):
        print(json.dumps({"ok": healthy, "code": code, "conv_id": args.conv_id, "message": msg, "status": data}, ensure_ascii=False))
    elif not healthy:
        eprint(f"错误：{msg}")
    return 0 if healthy else code


def steer_conv_locked(conv_id: str, mount_dir: str, prompt: str) -> tuple[bool, str, dict]:
    """在 dispatch.lock 保护下：先 conv-status 确认在跑，若在跑则 stop-conv 等停下，再 continue-conv 发新指令。"""
    ensure_state_dirs()
    with fair_lock("steer-conv", LOCK_PRIORITY_LOW):
        st_code, st_data = run_helper_json(["conv-status", "--conv-id", conv_id])
        if st_code != 0 or not st_data.get("ok") or not st_data.get("conv_found"):
            return (False, st_data.get("error") or f"侧边栏未找到会话 {conv_id}", st_data)
        if st_data.get("in_progress"):
            stop_code, stop_data = run_helper_json(["stop-conv", "--conv-id", conv_id])
            if stop_code != 0 or not stop_data.get("ok") or not stop_data.get("stopped"):
                return (False, stop_data.get("error") or f"停止会话 {conv_id} 失败", stop_data)
        c_code, c_data = run_helper_json([
            "continue-conv",
            "--conv-id", conv_id,
            "--mount-dir", mount_dir,
            "--prompt", prompt,
        ])
        if c_code == 0 and c_data.get("ok") and c_data.get("continued"):
            return (True, "ok", c_data)
        return (False, c_data.get("error") or c_data.get("message") or "发送中途插话指令失败", c_data)


def continue_conv_locked(conv_id: str, mount_dir: str, prompt: str) -> tuple[int, dict]:
    """在 dispatch.lock 保护下向本件租用的 conv_id 发送续跑提示（含防串话护栏）。"""
    ensure_state_dirs()
    with fair_lock("continue-conv", LOCK_PRIORITY_LOW):
        return run_helper_json([
            "continue-conv",
            "--conv-id", conv_id,
            "--mount-dir", mount_dir,
            "--prompt", prompt,
        ])


def try_dismiss_backup_prompt_nonblocking() -> tuple[bool, dict]:
    """非阻塞获取 dispatch.lock 后后台检查并点击备份上限卡片的「继续」。
    若其他进程正在派发或排队中，立刻跳过本次检查，避免阻塞并发派发。
    """
    ensure_state_dirs()
    with fair_lock("dismiss-backup", LOCK_PRIORITY_HIGH, wait_sec=0.0) as locked:
        if not locked:
            return False, {"ok": True, "backup_skipped": False, "lock_busy": True}
        code, data = run_helper_json(["dismiss-backup-prompt"])
    return (code == 0 and bool(data.get("backup_skipped"))), data


def cmd_dismiss_backup_prompt(_args) -> int:
    ensure_state_dirs()
    with fair_lock("dismiss-backup", LOCK_PRIORITY_HIGH):
        code, data = run_helper_json(["dismiss-backup-prompt"])
    print(json.dumps(data, ensure_ascii=False))
    return code if code != 0 else (0 if data.get("ok") else 1)


def cmd_dump(_args) -> int:
    helper = ensure_helper_binary()
    res = subprocess.run([str(helper), "dump"])
    return res.returncode


def cmd_resolve_mount(args) -> int:
    if not args.dir:
        eprint("错误：resolve-mount 必须指定 --dir <项目文件夹>")
        return 2
    target = Path(args.dir).expanduser().resolve()
    code, data = run_helper_json(["resolve-mount", "--dir", str(target)])
    if args.json:
        print(json.dumps(data, ensure_ascii=False))
        return code
    if not data.get("ok"):
        eprint(f"解析失败（退出码 {code}）：{data.get('error', '未知错误')}")
        return code if code != 0 else 1
    mode = data.get("folder_mode", "unconnected")
    mount_dir = data.get("mount_dir", "")
    active_user = data.get("active_user_alias")
    if active_user:
        print(f"当前账号: {active_user}")
    print(f"目标目录: {data.get('target_dir', target)}")
    print(f"匹配方式: {mode}")
    print(f"挂载目录: {mount_dir or '（无，需先预连父目录）'}")
    return 0


def cmd_connect_folder(args) -> int:
    if not args.dir:
        eprint("错误：connect-folder 必须指定 --dir <父目录>")
        return 2
    target = Path(args.dir).expanduser().resolve()
    if not target.exists() or not target.is_dir():
        eprint(f"错误：目录不存在或不是文件夹：{target}")
        return 2
    ensure_state_dirs()
    with fair_lock("connect-folder", LOCK_PRIORITY_LOW):
        code, data = run_helper_json(["connect-folder", "--dir", str(target)])
    if code == 0 and data.get("ok"):
        print(
            f"[gemini-app-run] {data.get('message', '连接完成')} "
            f"(mode={data.get('folder_mode', '')}, 前台={data.get('foreground_sec', 0.0):.2f}s)"
        )
        return 0
    eprint(f"连接失败（退出码 {code}）：{data.get('error', '未知错误')}")
    return code if code != 0 else 13


def cmd_setup_roots(args) -> int:
    roots = args.roots if args.roots else DEFAULT_PARENT_ROOTS
    ensure_state_dirs()
    failed = 0
    for raw in roots:
        target = Path(raw).expanduser().resolve()
        if not target.exists() or not target.is_dir():
            eprint(f"[gemini-app-run] 跳过不存在的目录：{target}")
            continue
        with fair_lock("setup-roots", LOCK_PRIORITY_LOW):
            code, data = run_helper_json(["connect-folder", "--dir", str(target)])
        if code == 0 and data.get("ok"):
            print(
                f"[gemini-app-run] 父目录就绪：{target} "
                f"(mode={data.get('folder_mode', '')}, 前台={data.get('foreground_sec', 0.0):.2f}s)"
            )
        else:
            eprint(f"[gemini-app-run] 连接父目录失败 {target}（退出码 {code}）：{data.get('error', '未知错误')}")
            failed += 1
    return 0 if failed == 0 else 13


def cmd_pool_status(_args) -> int:
    ensure_state_dirs()
    with fair_lock("pool-status", LOCK_PRIORITY_HIGH):
        pool = load_pool()
        if reap_dead_pool_leases(pool):
            save_pool(pool)
    convs = pool.get("conversations", {})
    if not convs:
        print("当前会话复用池为空（首次派活会自动发现已挂载父目录的空闲历史会话，或运行 prepare-pool --dir <父目录> 预建）。")
        return 0
    print(f"会话复用池（共 {len(convs)} 个槽位）：")
    for cid, entry in sorted(convs.items()):
        print(
            f"  - {cid} | 挂载={entry.get('mount_dir')} | 状态={entry.get('status')} "
            f"| PID={entry.get('busy_pid', 0)} | 轮数={entry.get('turns', 0)}"
        )
    return 0


def cmd_pool_free(args) -> int:
    """检查目标目录所在挂载父目录在 conv_pool.json 中是否有空闲（idle）可复用对话。
    全程只读 plist + conv_pool.json，不碰 Gemini UI、不抢前台、毫秒级返回：有空闲退 0，否则退 1。
    """
    if not args.dir:
        eprint("错误：pool-free 必须指定 --dir <项目文件夹>")
        return 2
    target = Path(args.dir).expanduser().resolve()
    res_code, res_mount = run_helper_json(["resolve-mount", "--dir", str(target)])
    mount_mode = res_mount.get("folder_mode", "unconnected") if res_code == 0 and res_mount.get("ok") else "unconnected"
    mount_dir = res_mount.get("mount_dir", "") if mount_mode in ("exact", "parent") else ""
    mount_canon = os.path.realpath(mount_dir) if mount_dir else ""

    if not mount_canon:
        payload = {
            "ok": False,
            "free_count": 0,
            "busy_count": 0,
            "total_for_mount": 0,
            "folder_mode": mount_mode,
            "mount_dir": "",
            "target_dir": str(target),
            "free_conv_ids": [],
        }
        if args.json:
            print(json.dumps(payload, ensure_ascii=False))
        else:
            print(f"idle=0 total=0 mount=(未连接) target={target}")
        return 1

    pool = load_pool()
    preferred, _ = pool_candidates_for_mount(pool, mount_canon)
    convs = pool.get("conversations", {})
    busy_count = 0
    for entry in convs.values():
        if not isinstance(entry, dict):
            continue
        emount = os.path.realpath(entry.get("mount_dir", "")) if entry.get("mount_dir") else ""
        if emount != mount_canon:
            continue
        bpid = int(entry.get("busy_pid") or 0)
        if entry.get("status") == "busy" and pid_alive(bpid):
            busy_count += 1
    free_count = len(preferred)
    total_for_mount = free_count + busy_count
    payload = {
        "ok": free_count > 0,
        "free_count": free_count,
        "busy_count": busy_count,
        "total_for_mount": total_for_mount,
        "folder_mode": mount_mode,
        "mount_dir": mount_canon,
        "target_dir": str(target),
        "free_conv_ids": preferred,
    }
    if args.json:
        print(json.dumps(payload, ensure_ascii=False))
    else:
        print(f"idle={free_count} busy={busy_count} total={total_for_mount} mount={mount_canon}")
    return 0 if free_count > 0 else 1


def wait_prepared_slot_idle(cid: str, max_wait_sec: float = 15.0) -> bool:
    """当 prepare-pool-slot 未确认槽位已回复完 OK 时，补做短轮询等待其变为真正空闲。"""
    if not cid or max_wait_sec <= 0:
        return True
    deadline = time.time() + max_wait_sec
    while time.time() < deadline:
        chk_code, chk_data = run_helper_json(["conv-status", "--conv-id", cid], timeout_sec=10.0)
        if chk_code == 0 and chk_data.get("ok") and chk_data.get("conv_found"):
            if not chk_data.get("in_progress") and not chk_data.get("needs_attention"):
                return True
        else:
            # 假 helper 或无法读取侧边栏时不无限卡住
            return True
        time.sleep(0.5)
    return False


def cmd_prepare_pool(args) -> int:
    if not args.dir:
        eprint("错误：prepare-pool 必须指定 --dir <父目录>")
        return 2
    target = Path(args.dir).expanduser().resolve()
    if not target.exists() or not target.is_dir():
        eprint(f"错误：目录不存在或不是文件夹：{target}")
        return 2
    count = max(1, int(args.count or 1))
    ensure_state_dirs()
    created = 0
    for idx in range(count):
        with fair_lock("prepare-pool", LOCK_PRIORITY_LOW):
            code, data = run_helper_json(["prepare-pool-slot", "--dir", str(target)])
            if code == 0 and data.get("ok"):
                cid = data.get("conv_id") or ""
                mount_dir = data.get("mount_dir") or str(target)
                slot_idle_ready = data.get("slot_idle_ready")
                if cid and slot_idle_ready is False:
                    slot_idle_ready = wait_prepared_slot_idle(cid, max_wait_sec=15.0)
                if cid:
                    pool = load_pool()
                    reap_dead_pool_leases(pool)
                    pool.setdefault("conversations", {})[cid] = {
                        "mount_dir": os.path.realpath(mount_dir),
                        "status": "idle",
                        "busy_pid": 0,
                        "task_id": "",
                        "turns": 0,
                        "last_used_ts": time.time(),
                    }
                    save_pool(pool)
                created += 1
                suffix = "" if slot_idle_ready is not False else "（提示：初始化回复稍慢，建议稍等几秒再派活）"
                print(f"[gemini-app-run] 槽位 {idx + 1}/{count} 就绪：conv={cid or '(待发现)'} mount={mount_dir}{suffix}")
            else:
                diag = extract_ax_lock_diagnostics(data)
                diag_note = f" [{format_ax_lock_diagnostics(diag)}]" if diag else ""
                eprint(f"预建槽位 {idx + 1}/{count} 失败（退出码 {code}）：{data.get('error', '未知错误')}{diag_note}")
                return code if code != 0 else 13
    return 0 if created == count else 13


def cmd_status(args) -> int:
    ensure_state_dirs()
    files = sorted(TASKS_DIR.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
    running = []
    recent = []
    now = time.time()

    for f in files:
        try:
            st = json.loads(f.read_text(encoding="utf-8"))
        except Exception:
            continue
        status = st.get("status", "unknown")
        if status in ("queued", "dispatching", "running"):
            if not pid_alive(int(st.get("pid", 0))):
                st["status"] = "exited"
                st["error"] = st.get("error") or "The process watching the task stopped unexpectedly"
                try:
                    save_state(f, st)
                except OSError:
                    pass
                recent.append(st)
            else:
                running.append(st)
        else:
            recent.append(st)

    queued = sorted((st for st in running if not st.get("conv_id") and st.get("status") != "running"),
                    key=lambda st: (st.get("queued_at", st.get("started_ts", 0)), st.get("pid", 0)))
    for position, st in enumerate(queued, start=1):
        since = float(st.get("queued_at", st.get("started_ts", now)))
        start_label = time.strftime("%H:%M:%S", time.localtime(since))
        print(f"排队第 {position} · 从 {start_label} 起 · [{st.get('task_id')}] {st.get('dir')}")
    running = [st for st in running if st not in queued]
    if running:
        print(f"正在运行的任务（{len(running)} 个）：")
        for st in running:
            elapsed = fmt_duration(now - float(st.get("dispatched_at", st.get("started_ts", now))))
            res_path = Path(st.get("result_path", ""))
            done_flag, detail = check_result_done(res_path) if st.get("result_path") else (False, "")
            print(
                f"  - [{st.get('task_id')}] PID={st.get('pid')} 状态={st.get('status')} "
                f"已跑={elapsed} 超时={st.get('timeout_min')}分钟"
            )
            print(f"    目录: {st.get('dir')} (挂载={st.get('mount_dir') or st.get('dir')})")
            print(f"    结果: {st.get('result_path')} ({'已完成' if done_flag else detail})")
    else:
        print("当前没有正在运行的任务。")

    show_recent = recent if args.all else recent[:5]
    if show_recent:
        print(f"\\n最近任务记录（显示 {len(show_recent)} / {len(recent)} 条）：")
        for st in show_recent:
            elapsed = st.get("elapsed_sec")
            dur = fmt_duration(elapsed) if elapsed is not None else "-"
            extra = f" 原因={st['error']}" if st.get("error") else ""
            print(
                f"  - [{st.get('task_id')}] 状态={st.get('status')} 耗时={dur} "
                f"目录={st.get('dir')}{extra}"
            )
    return 0


def cmd_run(args) -> int:
    ensure_state_dirs()

    project_dir = Path(args.dir).expanduser().resolve()
    if not project_dir.exists() or not project_dir.is_dir():
        eprint(f"The project folder does not exist: {project_dir}")
        return 2

    brief_src = Path(args.brief).expanduser().resolve()
    if not brief_src.exists() or not brief_src.is_file():
        eprint(f"The request file does not exist: {brief_src}")
        return 2

    if args.timeout <= 0:
        eprint("The time limit must be more than 0 minutes")
        return 2

    allow_open_panel = bool(
        args.allow_open_panel or os.environ.get("GEMINI_APP_RUN_ALLOW_OPEN_PANEL") == "1"
    )
    allow_folder_menu = bool(
        args.allow_folder_menu or os.environ.get("GEMINI_APP_RUN_ALLOW_FOLDER_MENU") == "1"
    )

    # 先只读解析最深已连接父目录（不碰 Gemini UI、不抢前台）
    queued_ts = time.time()
    dispatch_timeout_sec = get_dispatch_timeout_sec()
    dispatch_deadline_ts = queued_ts + dispatch_timeout_sec
    res_code, res_mount = run_helper_json(
        ["resolve-mount", "--dir", str(project_dir)],
        timeout_sec=min(get_helper_call_timeout_sec(), dispatch_timeout_sec),
    )
    mount_mode = res_mount.get("folder_mode", "unconnected") if res_code == 0 and res_mount.get("ok") else "unconnected"
    mount_dir = res_mount.get("mount_dir", "") if mount_mode in ("exact", "parent") else ""

    try:
        task_id, task_dir = create_task_dir(project_dir)
        brief_dst = task_dir / "brief.md"
        result_path = task_dir / "result.md"
        shutil.copy2(brief_src, brief_dst)
    except OSError as exc:
        eprint(f"Could not create the task folder: {exc}")
        return 2

    target_conv_id = (getattr(args, "conv_id", None) or "").strip()
    prompt = build_followup_prompt(project_dir, mount_dir, task_id) if target_conv_id else build_prompt(project_dir, mount_dir, task_id)
    effective_model = (getattr(args, "model", None) or "").strip() or os.environ.get("GEMINI_APP_DEFAULT_MODEL", "").strip()
    requested_model_tier = effective_model or detect_brief_model_tier(brief_dst)
    model_probe = probe_model_tier() if (requested_model_tier == "strongest" or os.environ.get("GEMINI_APP_PROBE_MODEL") == "1") else {"model_readable": False, "model_tier": "", "message": "default_tier_no_probe"}
    if requested_model_tier == "strongest" and not model_probe.get("model_readable"):
        eprint(f"[gemini-app-run] 提示：任务书标记 [重]/[方案]（期望最强思考档），但 Gemini.app 模型档位 AX 不可读：{model_probe.get('message')}")
    quality_gate_enabled = _should_enable_quality_gate(args, brief_dst)

    started_ts = queued_ts
    # 依据: --timeout 单位为分钟，换算为秒（60.0）作为基础时限。
    base_timeout_sec = args.timeout * 60.0
    line_name = (getattr(args, "line", None) or "").strip()
    app_tag = (getattr(args, "app_tag", None) or "").strip()
    conv_title = (getattr(args, "conv_title", None) or "").strip()[:MAX_CONV_TITLE_CHARS]
    if not conv_title and line_name:
        conv_title = format_conv_title(line_name, brief_src.stem, app_tag or task_id[-APP_TAG_LEN:])
    rename_ok = False
    rename_err = ""
    state_file = TASKS_DIR / f"{task_id}-{os.getpid()}.json"
    state = {
        "line": line_name,
        "app_tag": app_tag,
        "conv_title": conv_title,
        "task_id": task_id,
        "pid": os.getpid(),
        "status": "queued",
        "app_state": "queued",
        "continue_count": 0,  # 依据: 续跑次数初值为 0
        "steered": 0,  # 依据: 中途插话次数初值为 0
        "extended": 0,  # 依据: 自动延时次数初值为 0
        "quality_followups": 0,  # 依据: 交回自检追问轮数初值为 0
        "requested_model_tier": requested_model_tier,
        "model_readable": bool(model_probe.get("model_readable", False)),
        "model_tier": str(model_probe.get("model_tier") or ""),
        "model_note": str(model_probe.get("message") or ""),
        "app_checked_at": "",
        "dir": str(project_dir),
        "mount_dir": mount_dir or str(project_dir),
        "brief_src": str(brief_src),
        "brief_copy": str(brief_dst),
        "result_path": str(result_path),
        "prompt": prompt,
        "timeout_min": args.timeout,
        "started_at": datetime.datetime.now().isoformat(timespec="seconds"),
        "started_ts": started_ts,
        "queued_at": queued_ts,
    }
    save_state(state_file, state)

    # 未命中任何已连接父目录且未显式允许 open-panel：在碰 UI 之前直接快速失败，保证零前台打扰
    if mount_mode == "unconnected" and not allow_open_panel:
        connected = res_mount.get("connected_folders") or []
        err_msg = (
            f"{project_dir} is not inside a connected folder ({len(connected)} connected). "
            f"Add the folder in Gemini settings, then try again."
        )
        state["status"] = "failed"
        state["app_state"] = "failed"
        state["app_checked_at"] = datetime.datetime.now().isoformat(timespec="seconds")
        state["error"] = err_msg
        state["exit_code"] = 13
        state["elapsed_sec"] = round(time.time() - started_ts, 2)
        save_state(state_file, state)
        eprint(f"Could not send (code 13): {err_msg}")
        return 13

    leased_conv_id: str | None = None
    my_pid = os.getpid()
    def handle_signal(signum, _frame):
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        signal.signal(signal.SIGINT, signal.SIG_IGN)
        not_started = not (leased_conv_id or state.get("conv_id"))
        if signum == signal.SIGTERM and not_started:
            state["status"] = "failed"
            state["app_state"] = "failed"
            state["app_checked_at"] = datetime.datetime.now().isoformat(timespec="seconds")
            state["exit_code"] = 13
            state["error"] = f"Interrupted before sending (signal {signum})"
            state["elapsed_sec"] = round(time.time() - started_ts, 2)
            try:
                save_state(state_file, state)
            except OSError:
                pass
            eprint(f"\\nInterrupted before sending (signal {signum}, task {task_id})")
            sys.exit(13)
        state["stop_verified"] = stop_active_conversation(leased_conv_id or state.get("conv_id", ""))
        release_pool_lease(leased_conv_id, my_pid, last_done=False, last_outcome="cancelled")
        state["status"] = "cancelled"
        state["error"] = f"Interrupted (signal {signum})"
        state["exit_code"] = 130
        elapsed_now = round(time.time() - started_ts, 2)
        state["elapsed_sec"] = elapsed_now
        state["generate_seconds"] = elapsed_now
        try:
            save_state(state_file, state)
        except OSError:
            pass
        eprint(f"\\nTask {task_id} interrupted (signal {signum})")
        sys.exit(130)

    signal.signal(signal.SIGINT, handle_signal)
    signal.signal(signal.SIGTERM, handle_signal)

    poll_sec = max(MIN_POLL_SEC, float(args.poll))

    # 串行化 UI 派发 + 原子租用 conv_pool 槽位，避免多进程（最多 15 并发槽）同时操作 AX 树或串话
    code = 13
    resp: dict = {}
    redispatch_count = 0
    force_new_conv = False
    local_excluded_convs: set[str] = set()
    dispatch_enter_ts: float | None = None
    if target_conv_id:
        with fair_lock("followup-dispatch", LOCK_PRIORITY_LOW, deadline_ts=dispatch_deadline_ts) as locked:
            if not locked:
                code = 13
                resp = {"ok": False, "code": 13, "error": f"Another task was still being sent, so this one could not start within {fmt_duration(dispatch_timeout_sec)}"}
            else:
                if dispatch_enter_ts is None:
                    dispatch_enter_ts = time.time()
                pool = load_pool()
                if reap_dead_pool_leases(pool):
                    save_pool(pool)
                restarted_app, _restart_info = maybe_auto_restart_gemini_app_locked(pool, trigger="dispatch")
                if restarted_app:
                    pool = load_pool()
                    if reap_dead_pool_leases(pool):
                        save_pool(pool)
                healthy, h_code, h_err, h_data = check_conv_health_locked(target_conv_id, pool)
                if not healthy:
                    code = h_code
                    resp = {"ok": False, "code": h_code, "error": h_err, "conv_id": target_conv_id}
                    resp.update(extract_ax_lock_diagnostics(h_data))
                else:
                    rem_dispatch = dispatch_deadline_ts - time.time()
                    if rem_dispatch <= 0:
                        code = 13
                        resp = {"ok": False, "code": 13, "error": f"Could not prepare a Gemini conversation within {fmt_duration(dispatch_timeout_sec)}"}
                    else:
                        target_mount = mount_dir or str(project_dir)
                        continue_args = [
                            "continue-conv",
                            "--conv-id", target_conv_id,
                            "--mount-dir", target_mount,
                            "--prompt", prompt,
                        ]
                        if effective_model:
                            continue_args += ["--model", effective_model]
                        c_code, c_resp = run_helper_json(
                            continue_args,
                            timeout_sec=min(get_helper_call_timeout_sec(), rem_dispatch),
                        )
                        if c_code == 0 and c_resp.get("ok") and c_resp.get("continued"):
                            if c_resp.get("model_tier"):
                                state["model_tier"] = str(c_resp.get("model_tier"))
                                state["model_readable"] = bool(c_resp.get("model_readable", True))
                                if c_resp.get("model_changed"):
                                    eprint(f"[gemini-app-run] Switched model -> {state['model_tier']}")
                            code = 0
                            resp = dict(c_resp)
                            resp["dispatch_mode"] = "followup"
                            resp["conv_id"] = target_conv_id
                            resp.setdefault("mount_dir", target_mount)
                            actual_mount_now = os.path.realpath(resp.get("mount_dir") or target_mount)
                            convs = pool.setdefault("conversations", {})
                            prev_entry = convs.get(target_conv_id) or {}
                            prev_turns = int(prev_entry.get("turns") or 0)
                            convs[target_conv_id] = {
                                "mount_dir": actual_mount_now,
                                "status": "busy",
                                "busy_pid": my_pid,
                                "task_id": task_id,
                                "turns": prev_turns + 1,
                                "last_used_ts": time.time(),
                                "last_done": False,
                                "last_outcome": "running",
                            }
                            eff_title = conv_title or str(prev_entry.get("conv_title") or "")
                            eff_tag = app_tag or str(prev_entry.get("app_tag") or "")
                            if eff_title:
                                convs[target_conv_id]["conv_title"] = eff_title
                            if eff_tag:
                                convs[target_conv_id]["app_tag"] = eff_tag
                            save_pool(pool)
                            leased_conv_id = target_conv_id
                            if conv_title:
                                rename_ok, rename_err = rename_conversation_best_effort(target_conv_id, conv_title)
                        else:
                            if c_resp.get("timeout"):
                                code = 13
                                err_f = c_resp.get("error") or f"Could not prepare a Gemini conversation within {fmt_duration(dispatch_timeout_sec)}"
                            elif c_resp.get("needs_attention"):
                                code = EXIT_CODE_NEEDS_ATTENTION
                                err_f = f"Conversation {target_conv_id} is waiting for confirmation. Send this as a new task"
                            elif c_resp.get("in_progress"):
                                code = EXIT_CODE_CONV_UNHEALTHY
                                err_f = f"Conversation {target_conv_id} is running. Send this as a new task"
                            else:
                                code = c_code if c_code != 0 else EXIT_CODE_CONV_UNHEALTHY
                                raw_err = str(c_resp.get("error") or c_resp.get("message") or "Could not send the follow-up to the same conversation")
                                if "Stopped to avoid sending to the wrong conversation" in raw_err:
                                    entry = pool.get("conversations", {}).get(target_conv_id)
                                    if isinstance(entry, dict):
                                        entry["last_done"] = False
                                        entry["last_outcome"] = "mount_mismatch"
                                        save_pool(pool)
                                err_f = f"{raw_err}. Send this as a new task"
                            resp = {"ok": False, "code": code, "error": err_f, "conv_id": target_conv_id}
                            resp.update(extract_ax_lock_diagnostics(c_resp))
    else:
        pool_busy_retries = 0
        folder_menu_retries = 0
        max_pool_busy_retries = get_max_pool_busy_retries()
        pool_busy_wait_sec = get_pool_busy_retry_wait_sec()
        max_folder_menu_retries = get_max_folder_menu_retries()
        gemini_was_running = bool(get_gemini_app_pids())
        while True:
            if (pool_busy_retries > 0 or folder_menu_retries > 0 or redispatch_count > 0) and gemini_was_running and not get_gemini_app_pids():
                code = 13
                resp = {"ok": False, "code": 13, "error": "Gemini was closed, so nothing was sent."}
                break
            if time.time() >= dispatch_deadline_ts:
                code = 13
                resp = {"ok": False, "code": 13, "error": f"Could not prepare a Gemini conversation within {fmt_duration(dispatch_timeout_sec)}"}
                break

            # 第 1 步（短锁）：读取会话池并回收死租约，立刻放锁
            pref_candidates: list[str] = []
            excl_candidates: list[str] = []
            with fair_lock("pool-read", LOCK_PRIORITY_LOW, deadline_ts=dispatch_deadline_ts) as locked:
                if not locked:
                    code = 13
                    resp = {"ok": False, "code": 13, "error": f"Another task was still being sent, so this one could not start within {fmt_duration(dispatch_timeout_sec)}"}
                    break
                if dispatch_enter_ts is None:
                    dispatch_enter_ts = time.time()
                pool = load_pool()
                if reap_dead_pool_leases(pool):
                    save_pool(pool)
                restarted_app, _restart_info = maybe_auto_restart_gemini_app_locked(pool, trigger="dispatch")
                if restarted_app:
                    pool = load_pool()
                    if reap_dead_pool_leases(pool):
                        save_pool(pool)
                pref_candidates, excl_candidates = pool_candidates_for_mount(pool, mount_dir or str(project_dir))
                if force_new_conv:
                    pref_candidates = []
                    excl_candidates = sorted(set(excl_candidates) | set(pool.get("conversations", {}).keys()) | local_excluded_convs)

            # 第 2 步（分步短锁）：候选预检每次只占一把单次查询锁，查完立刻放锁让高优状态/停对话插队
            prechecked_bad: set[str] = set()
            if not force_new_conv and pref_candidates:
                checks_done = 0
                found_healthy = False
                for cid in pref_candidates:
                    if found_healthy or checks_done >= MAX_LIVE_CONV_CHECKS:
                        break
                    rem = dispatch_deadline_ts - time.time()
                    if rem <= 0:
                        break
                    chk_timeout = min(get_helper_conv_status_timeout_sec(), max(MIN_HELPER_CALL_TIMEOUT_SEC, rem))
                    checks_done += 1
                    with fair_lock("precheck-conv-status", LOCK_PRIORITY_LOW, deadline_ts=dispatch_deadline_ts) as locked_chk:
                        if not locked_chk:
                            break
                        chk_code, chk_data = run_helper_json(["conv-status", "--conv-id", cid], timeout_sec=chk_timeout)
                        if chk_data.get("timeout"):
                            prechecked_bad.add(cid)
                            eprint(f"[gemini-app-run] Skipping conversation {cid}: its state could not be read.")
                        elif (
                            chk_code == 0
                            and chk_data.get("ok")
                            and chk_data.get("gemini_running")
                            and not chk_data.get("conv_found")
                            and "未能读取" not in str(chk_data.get("message") or "")
                        ):
                            prechecked_bad.add(cid)
                            eprint(f"[gemini-app-run] Skipping conversation {cid}: it is not in the sidebar.")
                        elif chk_code == 0 and chk_data.get("ok") and chk_data.get("conv_found"):
                            if chk_data.get("needs_attention"):
                                prechecked_bad.add(cid)
                                p_now = load_pool()
                                entry = p_now.get("conversations", {}).get(cid)
                                if isinstance(entry, dict):
                                    entry["last_done"] = False
                                    entry["last_outcome"] = "needs_attention"
                                    save_pool(p_now)
                                eprint(f"[gemini-app-run] Skipping conversation {cid}: it is waiting for confirmation.")
                            elif chk_data.get("in_progress"):
                                prechecked_bad.add(cid)
                                eprint(f"[gemini-app-run] Skipping conversation {cid}: it is running.")
                            else:
                                found_healthy = True
                        else:
                            found_healthy = True

            if time.time() >= dispatch_deadline_ts:
                code = 13
                resp = {"ok": False, "code": 13, "error": f"Could not prepare a Gemini conversation within {fmt_duration(dispatch_timeout_sec)}"}
                break

            # 第 3 步（短锁派发）：重新读池过滤间隙被抢走的会话，--skip-post-wait 把等生成开始移出锁外
            with fair_lock("dispatch", LOCK_PRIORITY_LOW, deadline_ts=dispatch_deadline_ts) as locked:
                if not locked:
                    code = 13
                    resp = {"ok": False, "code": 13, "error": f"Another task was still being sent, so this one could not start within {fmt_duration(dispatch_timeout_sec)}"}
                    break
                pool = load_pool()
                if reap_dead_pool_leases(pool):
                    save_pool(pool)
                restarted_app, _restart_info = maybe_auto_restart_gemini_app_locked(pool, trigger="dispatch")
                if restarted_app:
                    pool = load_pool()
                    if reap_dead_pool_leases(pool):
                        save_pool(pool)
                preferred_convs, excluded_convs = pool_candidates_for_mount(pool, mount_dir or str(project_dir))
                if force_new_conv:
                    preferred_convs = []
                    excluded_convs = sorted(set(excluded_convs) | set(pool.get("conversations", {}).keys()) | local_excluded_convs)
                else:
                    excluded_set = set(excluded_convs) | set(excl_candidates) | local_excluded_convs | prechecked_bad
                    preferred_convs = [c for c in preferred_convs if c not in excluded_set]
                    excluded_convs = sorted(excluded_set)

                rem_dispatch = dispatch_deadline_ts - time.time()
                if rem_dispatch <= 0:
                    code = 13
                    resp = {"ok": False, "code": 13, "error": f"Could not prepare a Gemini conversation within {fmt_duration(dispatch_timeout_sec)}"}
                else:
                    helper_args = ["dispatch", "--dir", str(project_dir), "--prompt", prompt, "--skip-post-wait"]
                    if mount_dir:
                        helper_args += ["--mount-dir", mount_dir]
                    if effective_model:
                        helper_args += ["--model", effective_model]
                    for cid in preferred_convs:
                        helper_args += ["--preferred-conv", cid]
                    for cid in excluded_convs:
                        helper_args += ["--exclude-conv", cid]
                    if allow_folder_menu or force_new_conv:
                        helper_args.append("--allow-folder-menu")
                    if allow_open_panel:
                        helper_args.append("--allow-open-panel")

                    code, resp = run_helper_json(
                        helper_args,
                        timeout_sec=min(get_helper_call_timeout_sec(), rem_dispatch),
                    )
                    if code == 0 and resp.get("ok"):
                        if resp.get("model_tier"):
                            state["model_tier"] = str(resp.get("model_tier"))
                            state["model_readable"] = bool(resp.get("model_readable", True))
                            if resp.get("model_changed"):
                                eprint(f"[gemini-app-run] Switched model -> {state['model_tier']}")
                        cid = resp.get("conv_id") or ""
                        actual_mount_now = os.path.realpath(resp.get("mount_dir") or mount_dir or str(project_dir))
                        if cid:
                            convs = pool.setdefault("conversations", {})
                            prev_turns = int((convs.get(cid) or {}).get("turns") or 0)
                            convs[cid] = {
                                "mount_dir": actual_mount_now,
                                "status": "busy",
                                "busy_pid": my_pid,
                                "task_id": task_id,
                                "turns": prev_turns + 1,
                                "last_used_ts": time.time(),
                                "last_done": False,
                                "last_outcome": "running",
                            }
                            if conv_title:
                                convs[cid]["conv_title"] = conv_title
                            if app_tag:
                                convs[cid]["app_tag"] = app_tag
                            save_pool(pool)
                            leased_conv_id = cid
                            if conv_title:
                                rename_ok, rename_err = rename_conversation_best_effort(cid, conv_title)
                    elif code == 14 and resp.get("dispatch_mode", "reuse") != "new_menu" and not is_maybe_sent(resp) and redispatch_count < MAX_REDISPATCH_NEW_CONV:
                        bad_cid = resp.get("conv_id") or ""
                        if bad_cid:
                            local_excluded_convs.add(bad_cid)
                            entry = pool.get("conversations", {}).get(bad_cid)
                            if isinstance(entry, dict):
                                entry["last_done"] = False
                                entry["last_outcome"] = "failed"
                                save_pool(pool)
                    elif code == 13 and resp.get("invalid_convs"):
                        invalid_list = [str(c) for c in (resp.get("invalid_convs") or []) if c]
                        if invalid_list:
                            dirty_pool = False
                            for bad_cid in invalid_list:
                                local_excluded_convs.add(bad_cid)
                                entry = pool.get("conversations", {}).get(bad_cid)
                                if isinstance(entry, dict):
                                    entry["last_done"] = False
                                    entry["last_outcome"] = "mount_mismatch"
                                    dirty_pool = True
                            if dirty_pool:
                                save_pool(pool)
                            eprint(f"[gemini-app-run] Removed conversations for a different folder: {', '.join(invalid_list)}")

            if code == 0 and resp.get("ok"):
                break
            if time.time() >= dispatch_deadline_ts:
                code = 13
                if not resp.get("error"):
                    resp = {"ok": False, "code": 13, "error": f"Could not prepare a Gemini conversation within {fmt_duration(dispatch_timeout_sec)}"}
                break
            if code == 14 and resp.get("dispatch_mode", "reuse") != "new_menu" and not is_maybe_sent(resp) and redispatch_count < MAX_REDISPATCH_NEW_CONV:
                redispatch_count += 1
                force_new_conv = True
                eprint(
                    f"[gemini-app-run] Could not send task {task_id} (code 14). "
                    f"Retrying in a new conversation ({redispatch_count}/{MAX_REDISPATCH_NEW_CONV})."
                )
                continue
            if (
                code == 13
                and resp.get("folder_mode") in ("menu_open_failed", "menu_mismatch", "menu_empty")
                and folder_menu_retries < max_folder_menu_retries
                and time.time() < dispatch_deadline_ts
            ):
                if get_gemini_app_pids():
                    gemini_was_running = True
                folder_menu_retries += 1
                wait_sec = min(get_folder_menu_retry_wait_sec(resp["folder_mode"] != "menu_open_failed"), max(0.0, dispatch_deadline_ts - time.time()))
                eprint(
                    f"[gemini-app-run] Could not pick the folder for task {task_id} ({resp['folder_mode']}) "
                    f"({folder_menu_retries}/{max_folder_menu_retries}). Retrying in {wait_sec:.1f} seconds..."
                )
                wait_until = time.monotonic() + wait_sec
                app_closed_during_wait = False
                while time.monotonic() < wait_until:
                    if gemini_was_running and not get_gemini_app_pids():
                        app_closed_during_wait = True
                        break
                    time.sleep(min(0.2, max(0.0, wait_until - time.monotonic())))
                if app_closed_during_wait or (gemini_was_running and not get_gemini_app_pids()):
                    resp = {"ok": False, "code": 13, "error": "Gemini was closed, so nothing was sent."}
                    break
                continue
            if code == 13 and resp.get("pool_all_busy") and time.time() < dispatch_deadline_ts:
                if get_gemini_app_pids():
                    gemini_was_running = True
                pool_busy_retries += 1
                if pool_busy_retries > max_pool_busy_retries:
                    resp = {
                        "ok": False,
                        "code": 13,
                        "pool_all_busy": True,
                        "error": (
                            f"No idle conversation was found after {pool_busy_retries} tries. "
                            f"Try again after the running tasks finish (or add conversations with "
                            f"\`gemini-app-run prepare-pool --dir {mount_dir or project_dir}\`)."
                        ),
                    }
                    break
                wait_sec = min(pool_busy_wait_sec, max(0.0, dispatch_deadline_ts - time.time()))
                eprint(
                    f"[gemini-app-run] All conversations are busy ({pool_busy_retries}/{max_pool_busy_retries}). "
                    f"Trying again in {wait_sec:.1f} seconds..."
                )
                wait_until = time.monotonic() + wait_sec
                app_closed_during_wait = False
                while time.monotonic() < wait_until:
                    if gemini_was_running and not get_gemini_app_pids():
                        app_closed_during_wait = True
                        break
                    time.sleep(min(0.5, max(0.0, wait_until - time.monotonic())))
                if app_closed_during_wait or (gemini_was_running and not get_gemini_app_pids()):
                    resp = {"ok": False, "code": 13, "error": "Gemini was closed, so nothing was sent."}
                    break
                continue
            break

    if code == 0 and resp.get("ok") and not (leased_conv_id or resp.get("conv_id")):
        code = 13
        resp = {"ok": False, "error": "Could not identify the conversation that was sent"}
    if code != 0 or not resp.get("ok"):
        release_pool_lease(leased_conv_id, my_pid, last_done=False, last_outcome="failed")
        err_msg = resp.get("error") or f"Could not send the request (code {code})"
        diag = extract_ax_lock_diagnostics(resp)
        state["status"] = "failed"
        state["app_state"] = "failed"
        state["app_checked_at"] = datetime.datetime.now().isoformat(timespec="seconds")
        state["error"] = err_msg
        state["exit_code"] = code if code != 0 else 14
        state["redispatch_count"] = redispatch_count
        state["elapsed_sec"] = round(time.time() - started_ts, 2)
        if diag:
            state.update(diag)
        save_state(state_file, state)
        diag_note = f" [{format_ax_lock_diagnostics(diag)}]" if diag else ""
        eprint(f"Could not send (code {state['exit_code']}): {err_msg}{diag_note}")
        return state["exit_code"]

    fg_sec = float(resp.get("foreground_sec", 0.0) or 0.0)
    folder_mode = resp.get("folder_mode", "")
    actual_mount = resp.get("mount_dir") or mount_dir or str(project_dir)
    backup_skipped = bool(resp.get("backup_skipped", False))
    dispatch_mode = resp.get("dispatch_mode", "reuse")
    started_ts = time.time()
    if dispatch_enter_ts is None:
        dispatch_enter_ts = queued_ts
    queue_wait_sec_val = round(max(0.0, dispatch_enter_ts - queued_ts), 2)
    dispatch_sec_val = round(max(0.0, started_ts - dispatch_enter_ts), 2)
    queue_sec_val = round(max(0.0, started_ts - queued_ts), 2)
    deadline_ts = started_ts + base_timeout_sec
    max_deadline_ts = started_ts + base_timeout_sec * MAX_TIMEOUT_MULTIPLIER
    state.update(dispatched_at=started_ts, started_ts=started_ts, deadline_ts=deadline_ts,
                 started_at=datetime.datetime.now().isoformat(timespec="seconds"),
                 queue_seconds=queue_sec_val, queue_wait_seconds=queue_wait_sec_val,
                 dispatch_seconds=dispatch_sec_val)
    state["status"] = "running"
    state["app_state"] = "working"
    state["app_checked_at"] = datetime.datetime.now().isoformat(timespec="seconds")
    state["foreground_sec"] = fg_sec
    state["folder_mode"] = folder_mode
    state["dispatch_mode"] = dispatch_mode
    state["conv_id"] = leased_conv_id or resp.get("conv_id") or ""
    state["conv_title"] = conv_title
    state["app_tag"] = app_tag
    if conv_title:
        state["rename_ok"] = rename_ok
        if rename_err:
            state["rename_error"] = rename_err
    state["mount_dir"] = actual_mount
    state["prev_app"] = resp.get("prev_app", "")
    state["backup_skipped"] = backup_skipped
    state["backup_skipped_count"] = 1 if backup_skipped else 0
    state["continue_count"] = 0
    touch_alive_file(task_dir)
    desktop_restored = bool(resp.get("desktop_restored", False))
    gemini_prev_state = resp.get("gemini_prev_state") or ""
    restore_steps = resp.get("restore_steps") or []
    restore_sec = resp.get("restore_sec")
    state["desktop_restored"] = desktop_restored
    state["gemini_prev_state"] = gemini_prev_state
    state["restore_steps"] = restore_steps
    if restore_sec is not None:
        state["restore_sec"] = restore_sec
    save_state(state_file, state)

    skip_note = "，已后台跳过备份上限提示" if backup_skipped else ""
    conv_note = f"，会话={leased_conv_id}" if leased_conv_id else ""
    restore_note = ""
    if dispatch_mode == "new_menu" or desktop_restored:
        rsec_str = f"{float(restore_sec):.2f}s" if restore_sec is not None else "0.00s"
        steps_str = ",".join(restore_steps) if restore_steps else "none"
        restore_note = f"，桌面恢复={desktop_restored}(原态={gemini_prev_state or 'unknown'},步骤={steps_str},耗时={rsec_str})"
    eprint(
        f"[gemini-app-run] 任务 {task_id} 已后台派发（模式={dispatch_mode}，目录挂载={folder_mode} -> {actual_mount}"
        f"{conv_note}，占用前台 {fg_sec:.2f}s{skip_note}{restore_note}），等待 {result_path} 出现末行 DONE（超时 {args.timeout} 分钟）..."
    )

    backup_check_sec = get_backup_check_interval_sec()
    last_backup_check_ts = time.time()
    continue_check_sec = get_continue_check_interval_sec()
    conv_lost_threshold_sec = get_conv_lost_threshold_sec()
    needs_attention_fail_sec = get_needs_attention_fail_sec()
    # 画面が消えると確認待ちを読めない。この作業が終われば caffeinate も自分で終わる。
    try:
        subprocess.Popen(
            ["/usr/bin/caffeinate", "-d", "-w", str(os.getpid())],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    except OSError:
        pass
    last_continue_check_ts = time.time()
    last_attention_check_ts = last_continue_check_ts
    conv_not_found_since: float | None = None
    needs_attention_since: float | None = None
    attention_unread_since: float | None = None
    answer_file = attention_answer_file(task_id)
    lock_busy_since: float | None = None
    lock_busy_alerted = False
    lock_busy_alert_sec = get_lock_busy_alert_sec()
    continue_count = 0
    no_progress_continue_count = 0
    # 依据: 环境变量仅用于单测覆盖总续跑硬上限，默认 12 次且至少 1 次
    max_total_continue_count = max(1, int(os.environ.get("GEMINI_APP_RUN_MAX_TOTAL_CONTINUE", str(MAX_TOTAL_CONTINUE_COUNT))))
    continue_send_fail_count = 0
    steered_count = 0  # 依据: 中途插话次数初值为 0
    extended_count = 0  # 依据: 自动延时次数初值为 0
    quality_followup_count = 0  # 依据: 交回自检追问轮数初值为 0
    active_conv_id = leased_conv_id or resp.get("conv_id") or ""
    steer_file_raw = (getattr(args, "steer_file", None) or os.environ.get("GEMINI_APP_STEER_FILE", "")).strip()
    steer_file = Path(steer_file_raw) if steer_file_raw else None
    extend_active_window_sec = get_extend_active_window_sec()
    extend_step_sec = get_extend_step_sec()
    alive_path = task_dir / ALIVE_FILENAME
    initial_alive_mtime = alive_path.stat().st_mtime if alive_path.is_file() else 0.0
    last_result_size = result_path.stat().st_size if result_path.is_file() else 0
    last_result_grow_ts = 0.0
    activity_file = os.environ.get("GEMINI_APP_ACTIVITY_FILE")
    last_checked_file_activity = latest_task_dir_mtime(task_dir)
    last_progress_result_size = last_result_size
    last_progress_file_activity = last_checked_file_activity
    lease_last_done = False
    lease_last_outcome = "unfinished"
    try:
        while True:
            if result_path.is_file():
                try:
                    cur_sz = result_path.stat().st_size
                    if cur_sz > last_result_size:
                        last_result_size = cur_sz
                        last_result_grow_ts = time.time()
                        if cur_sz > last_progress_result_size and no_progress_continue_count > 0:
                            no_progress_continue_count = 0
                            last_progress_result_size = cur_sz
                except OSError:
                    pass
            done, detail = check_result_done(result_path)
            if done:
                time.sleep(DONE_RECHECK_DELAY_SEC)
                done2, _ = check_result_done(result_path)
                if done2:
                    if quality_gate_enabled:
                        q_ok, q_issues = check_result_quality(result_path, brief_dst, project_dir)
                        if not q_ok:
                            if quality_followup_count < MAX_QUALITY_FOLLOWUPS and active_conv_id:
                                quality_followup_count += 1
                                strip_trailing_done(result_path)
                                q_prompt = build_quality_followup_prompt(project_dir, actual_mount, task_id, q_issues, quality_followup_count)
                                q_code, q_data = continue_conv_locked(active_conv_id, actual_mount, q_prompt)
                                state["quality_followups"] = quality_followup_count
                                state["quality_issues"] = q_issues
                                state["app_checked_at"] = datetime.datetime.now().isoformat(timespec="seconds")
                                if q_code == 0 and q_data.get("ok") and q_data.get("continued"):
                                    touch_alive_file(task_dir)
                                    state["app_state"] = "working"
                                    save_state(state_file, state)
                                    eprint(f"[gemini-app-run] 任务 {task_id} 交回自检未过（{'；'.join(q_issues)}），已同会话追问第 {quality_followup_count}/{MAX_QUALITY_FOLLOWUPS} 轮。")
                                    continue
                                eprint(f"[gemini-app-run] 警告：任务 {task_id} 交回自检追问发送失败（退出码 {q_code}），降级为 partial 交回。")
                            downgrade_result_to_partial(result_path, q_issues)
                            state["quality_downgraded"] = True
                            state["quality_issues"] = q_issues
                            eprint(f"[gemini-app-run] 任务 {task_id} 追问 {quality_followup_count}/{MAX_QUALITY_FOLLOWUPS} 轮后仍未达标，已降级为 状态: partial 交回主线。")
                    lease_last_done = True
                    lease_last_outcome = "done"
                    elapsed = round(time.time() - started_ts, 2)
                    done_iso = datetime.datetime.now().isoformat(timespec="seconds")
                    state["status"] = "done"
                    state["app_state"] = "done"
                    state["app_checked_at"] = done_iso
                    state["finished_at"] = done_iso
                    state["elapsed_sec"] = elapsed
                    state["generate_seconds"] = elapsed
                    state["continue_count"] = continue_count
                    state["redispatch_count"] = redispatch_count
                    state["steered"] = steered_count
                    state["extended"] = extended_count
                    state["quality_followups"] = quality_followup_count
                    save_state(state_file, state)
                    eprint(f"[gemini-app-run] 任务 {task_id} 完成，耗时 {fmt_duration(elapsed)}（排队 {queue_sec_val:.1f}s / 派发 {dispatch_sec_val:.1f}s / 生成 {elapsed:.1f}s）。")
                    print(str(result_path))
                    return 0

            if steer_file and steer_file.is_file() and active_conv_id:
                try:
                    steer_msg = steer_file.read_text(encoding="utf-8", errors="replace").strip()
                except OSError:
                    steer_msg = ""
                consumed_name = steer_file.with_name(f"{steer_file.name}.{steered_count + 1}.done")
                try:
                    steer_file.replace(consumed_name)
                except OSError:
                    try:
                        steer_file.unlink()
                    except OSError:
                        pass
                if steer_msg:
                    steer_prompt = build_steer_prompt(project_dir, actual_mount, task_id, steer_msg)
                    ok_s, err_s, _ = steer_conv_locked(active_conv_id, actual_mount, steer_prompt)
                    if ok_s:
                        steered_count += 1
                        state["steered"] = steered_count
                        state["app_state"] = "working"
                        state["app_checked_at"] = datetime.datetime.now().isoformat(timespec="seconds")
                        touch_alive_file(task_dir)
                        save_state(state_file, state)
                        eprint(f"[gemini-app-run] 任务 {task_id} 已执行第 {steered_count} 次中途插话（会话={active_conv_id}），继续等待结果...")
                    else:
                        eprint(f"[gemini-app-run] 警告：任务 {task_id} 中途插话失败：{err_s}")

            now = time.time()
            if now >= deadline_ts:
                cur_alive_mtime = 0.0
                if alive_path.is_file():
                    try:
                        cur_alive_mtime = alive_path.stat().st_mtime
                    except OSError:
                        cur_alive_mtime = 0.0
                alive_recent = cur_alive_mtime > initial_alive_mtime and (now - cur_alive_mtime) <= extend_active_window_sec
                result_recent = last_result_grow_ts > 0.0 and (now - last_result_grow_ts) <= extend_active_window_sec
                file_at = read_json(Path(activity_file)).get("at", 0) if activity_file else 0
                files_recent = file_at >= started_ts and (now - file_at) <= extend_active_window_sec
                # 依据: 1e-6 为浮点边界容差，防止浮点舍入导致超过 3 倍上限后再延一次。
                if (alive_recent or result_recent or files_recent) and deadline_ts < max_deadline_ts - 1e-6:
                    deadline_ts = min(max_deadline_ts, deadline_ts + extend_step_sec)
                    extended_count += 1
                    state["extended"] = extended_count
                    state["deadline_ts"] = deadline_ts
                    save_state(state_file, state)
                    eprint(
                        f"[gemini-app-run] 任务 {task_id} 仍在产出，自动延长时限"
                        f"（第 {extended_count} 次，延长至总计 {fmt_duration(deadline_ts - started_ts)}）。"
                    )
                    continue
                lease_last_done = False
                lease_last_outcome = "timeout"
                state["stop_verified"] = stop_active_conversation(active_conv_id)
                elapsed = round(now - started_ts, 2)
                reason = f"Did not finish in time (limit {args.timeout} minutes, elapsed {fmt_duration(elapsed)}): {detail}"
                state["status"] = "timeout"
                if state.get("app_state") != "lost":
                    state["app_state"] = "failed"
                state["app_checked_at"] = datetime.datetime.now().isoformat(timespec="seconds")
                state["error"] = reason
                state["exit_code"] = 124
                state["continue_count"] = continue_count
                state["redispatch_count"] = redispatch_count
                state["steered"] = steered_count
                state["extended"] = extended_count
                state["quality_followups"] = quality_followup_count
                state["elapsed_sec"] = elapsed
                state["generate_seconds"] = elapsed
                save_state(state_file, state)
                eprint(f"Error (code 124): {reason}")
                eprint(f"  Request copy: {brief_dst}")
                eprint(f"  Result file: {result_path}")
                return 124

            if now - last_backup_check_ts >= backup_check_sec:
                last_backup_check_ts = now
                skipped_late, _ = try_dismiss_backup_prompt_nonblocking()
                if skipped_late:
                    # 片付けた直後は印が残ることがあり、確認待ちと取り違える。
                    last_attention_check_ts = now
                    state["backup_skipped"] = True
                    state["backup_skipped_count"] = int(state.get("backup_skipped_count", 0)) + 1
                    save_state(state_file, state)
                    eprint(f"[gemini-app-run] 任务 {task_id} 等待期间检测到备份上限提示，已后台点击「继续」跳过备份。")

            if needs_attention_since is None:
                attention_unread_since = None
            just_answered = bool(active_conv_id) and answer_file.exists()
            if just_answered:
                last_continue_check_ts = 0.0

            if (
                active_conv_id
                and now - last_attention_check_ts >= ATTENTION_CHECK_INTERVAL_SEC
                and now - last_continue_check_ts < continue_check_sec
            ):
                last_attention_check_ts = now
                peek_ok, peek = try_check_conv_status_nonblocking(active_conv_id)
                waiting = needs_attention_since is not None
                if peek_ok and peek.get("needs_attention"):
                    if not waiting or not state.get("attention_text"):
                        last_continue_check_ts = 0.0
                elif peek_ok and waiting and peek.get("in_progress"):
                    last_continue_check_ts = 0.0

            if active_conv_id and now - last_continue_check_ts >= continue_check_sec:
                last_continue_check_ts = now
                read_card = (
                    needs_attention_since is None
                    or not state.get("attention_text")
                    or just_answered
                    or now - float(state.get("attention_read_at") or 0) >= ATTENTION_REREAD_SEC
                )
                chk_ok, chk_data = try_check_conv_status_nonblocking(active_conv_id, allow_tool=read_card)
                if just_answered and not chk_data.get("lock_busy"):
                    answer_file.unlink(missing_ok=True)
                    if (
                        chk_ok
                        and chk_data.get("conv_found")
                        and not any(chk_data.get(key) for key in ("needs_attention", "in_progress", "tool_allowed", "backup_skipped"))
                    ):
                        # 答えた直後の短い空白を停止と取り違えて、続きを頼まない。
                        needs_attention_since = None
                        state.pop("needs_attention_since", None)
                        state["app_state"] = "working"
                        save_state(state_file, state)
                        continue
                if should_attempt_auto_restart():
                    with fair_lock("app-restart", LOCK_PRIORITY_LOW, wait_sec=get_status_lock_wait_sec()) as r_locked:
                        if r_locked:
                            pool_now = load_pool()
                            if reap_dead_pool_leases(pool_now):
                                save_pool(pool_now)
                            maybe_auto_restart_gemini_app_locked(pool_now, trigger="poll")
                work_file_at = read_json(Path(activity_file)).get("at", 0) if activity_file else 0
                latest_file_activity = max(latest_task_dir_mtime(task_dir), work_file_at)
                files_moved = latest_file_activity > last_checked_file_activity
                last_checked_file_activity = latest_file_activity
                checked_iso = datetime.datetime.now().isoformat(timespec="seconds")
                if not chk_ok and chk_data.get("lock_busy"):
                    if lock_busy_since is None:
                        lock_busy_since = now
                    lock_busy_dur = now - lock_busy_since
                    result_recent_now = last_result_grow_ts > 0.0 and (now - last_result_grow_ts) <= extend_active_window_sec
                    dir_recent_now = latest_file_activity > started_ts and (now - latest_file_activity) <= extend_active_window_sec
                    state["lock_busy"] = True
                    state["lock_busy_since"] = datetime.datetime.fromtimestamp(lock_busy_since).isoformat(timespec="seconds")
                    if (files_moved or result_recent_now or dir_recent_now) and state.get("app_state") != "needs_attention":
                        touch_alive_file(task_dir, now)
                        state["app_state"] = "working"
                    if not lock_busy_alerted and lock_busy_dur >= lock_busy_alert_sec:
                        lock_busy_alerted = True
                        state["lock_busy_alerted"] = True
                        record_lock_busy_alert(task_id, active_conv_id, lock_busy_dur)
                    save_state(state_file, state)
                    continue
                if chk_ok:
                    lock_busy_since = None
                    lock_busy_alerted = False
                    state.pop("lock_busy", None)
                    state.pop("lock_busy_since", None)
                    state.pop("lock_busy_alerted", None)
                if chk_ok and not chk_data.get("conv_found"):
                    needs_attention_since = None
                    state.pop("needs_attention_since", None)
                    state["app_checked_at"] = checked_iso
                    state["continue_count"] = continue_count
                    if conv_not_found_since is None:
                        conv_not_found_since = now
                    no_found_sec = now - conv_not_found_since
                    idle_dir_sec = now - latest_file_activity
                    if no_found_sec >= conv_lost_threshold_sec and idle_dir_sec >= conv_lost_threshold_sec:
                        state["app_state"] = "lost"
                        state["app_state_lost_at"] = checked_iso
                        state["status"] = "failed"
                        state["exit_code"] = EXIT_CODE_CONV_LOST
                        state["elapsed_sec"] = round(now - started_ts, 2)
                        lease_last_outcome = "lost"
                        eprint(
                            f"[gemini-app-run] 警告：任务 {task_id} 会话 {active_conv_id} 连续 {fmt_duration(no_found_sec)} 未在侧边栏找到"
                            f"且任务目录 {task_dir} 无文件变动，已记录 app_state=lost。"
                        )
                        save_state(state_file, state)
                        return EXIT_CODE_CONV_LOST
                    save_state(state_file, state)
                elif chk_ok and chk_data.get("conv_found"):
                    conv_not_found_since = None
                    state["app_checked_at"] = checked_iso
                    if files_moved or latest_file_activity > last_progress_file_activity or last_result_size > last_progress_result_size:
                        last_progress_file_activity = max(last_progress_file_activity, latest_file_activity)
                        last_progress_result_size = max(last_progress_result_size, last_result_size)
                        if no_progress_continue_count > 0:
                            no_progress_continue_count = 0
                    state["continue_count"] = continue_count
                    if chk_data.get("tool_allowed") or chk_data.get("backup_skipped"):
                        if chk_data.get("backup_skipped"):
                            # 片付けた直後は印が残ることがあり、確認待ちと取り違える。
                            last_attention_check_ts = now
                            state["backup_skipped"] = True
                            state["backup_skipped_count"] = int(state.get("backup_skipped_count", 0)) + 1
                        else:
                            eprint(f"[gemini-app-run] [{checked_iso}] 会话 {active_conv_id} 已允许工具 {chk_data['tool_allowed']}")
                        if no_progress_continue_count > 0:
                            no_progress_continue_count = 0
                        last_progress_file_activity = max(last_progress_file_activity, latest_file_activity)
                        last_progress_result_size = max(last_progress_result_size, last_result_size)
                        needs_attention_since = None
                        state.pop("needs_attention_since", None)
                        state["app_state"] = "working"
                        touch_alive_file(task_dir, now)
                        save_state(state_file, state)
                    elif chk_data.get("needs_attention"):
                        state["app_state"] = "needs_attention"
                        if read_card:
                            record_attention(state, chk_data, now)
                        # 読めたカードは K3 Code で答えられるので、作業の時間切れまで待つ。
                        if state.get("attention_text"):
                            attention_unread_since = None
                        elif attention_unread_since is None:
                            attention_unread_since = now
                        if needs_attention_since is None:
                            needs_attention_since = now
                            state["needs_attention_since"] = checked_iso
                            eprint(
                                f"[gemini-app-run] 警告：任务 {task_id} 会话 {active_conv_id} 处于「需要注意」(等人确认)，"
                                f"不写 .alive 心跳，满 {fmt_duration(needs_attention_fail_sec)} 仍未完成将按失败交回。"
                            )
                        done_now, _ = check_result_done(result_path)
                        if done_now:
                            save_state(state_file, state)
                            continue
                        if attention_unread_since is not None and now - attention_unread_since >= needs_attention_fail_sec:
                            lease_last_done = False
                            lease_last_outcome = "needs_attention"
                            state["stop_verified"] = stop_active_conversation(active_conv_id)
                            elapsed = round(now - started_ts, 2)
                            reason = f"Gemini is waiting for your confirmation (conversation {active_conv_id})"
                            state["status"] = "failed"
                            state["app_state"] = "needs_attention"
                            state["finished_at"] = checked_iso
                            state["error"] = reason
                            state["exit_code"] = EXIT_CODE_NEEDS_ATTENTION
                            state["elapsed_sec"] = elapsed
                            save_state(state_file, state)
                            eprint(f"Error (code {EXIT_CODE_NEEDS_ATTENTION}): {reason}")
                            return EXIT_CODE_NEEDS_ATTENTION
                        save_state(state_file, state)
                    elif chk_data.get("in_progress"):
                        if needs_attention_since is not None:
                            needs_attention_since = None
                            state.pop("needs_attention_since", None)
                        if no_progress_continue_count > 0:
                            no_progress_continue_count = 0
                        last_progress_file_activity = max(last_progress_file_activity, latest_file_activity)
                        last_progress_result_size = max(last_progress_result_size, last_result_size)
                        continue_send_fail_count = 0
                        touch_alive_file(task_dir, now)
                        state["app_state"] = "working"
                        save_state(state_file, state)
                    else:
                        if needs_attention_since is not None:
                            needs_attention_since = None
                            state.pop("needs_attention_since", None)
                        done_now, detail_now = check_result_done(result_path)
                        if done_now:
                            save_state(state_file, state)
                            continue
                        if files_moved:
                            # 侧栏暂报空闲但文件还在变化，先继续观察此件，避免重复发起写入。
                            state["app_state"] = "working"
                            save_state(state_file, state)
                            continue
                        if no_progress_continue_count < MAX_CONTINUE_COUNT and continue_count < max_total_continue_count:
                            state["app_state"] = "stopped_retrying"
                            save_state(state_file, state)
                            cont_prompt = build_continue_prompt(project_dir, actual_mount, task_id)
                            c_code, c_data = continue_conv_locked(active_conv_id, actual_mount, cont_prompt)
                            if c_data.get("backup_skipped"):
                                state["backup_skipped"] = True
                                state["backup_skipped_count"] = int(state.get("backup_skipped_count", 0)) + 1
                                save_state(state_file, state)
                            if c_code == 0 and c_data.get("ok") and c_data.get("needs_attention"):
                                needs_attention_since = time.time()
                                state["app_state"] = "needs_attention"
                                record_attention(state, {}, needs_attention_since)
                                state["app_checked_at"] = datetime.datetime.now().isoformat(timespec="seconds")
                                state["needs_attention_since"] = state["app_checked_at"]
                                save_state(state_file, state)
                            elif c_code == 0 and c_data.get("ok") and c_data.get("in_progress"):
                                continue_send_fail_count = 0
                                no_progress_continue_count = 0
                                touch_alive_file(task_dir, time.time())
                                state["app_state"] = "working"
                                state["app_checked_at"] = datetime.datetime.now().isoformat(timespec="seconds")
                                save_state(state_file, state)
                            elif c_code == 0 and c_data.get("ok") and c_data.get("continued"):
                                continue_send_fail_count = 0
                                continue_count += 1
                                no_progress_continue_count += 1
                                last_progress_result_size = last_result_size
                                last_progress_file_activity = latest_file_activity
                                touch_alive_file(task_dir, time.time())
                                state["continue_count"] = continue_count
                                state["no_progress_continue_count"] = no_progress_continue_count
                                state["app_state"] = "stopped_retrying"
                                state["app_checked_at"] = datetime.datetime.now().isoformat(timespec="seconds")
                                state["last_continue_at"] = state["app_checked_at"]
                                save_state(state_file, state)
                                last_continue_check_ts = time.time()
                                eprint(
                                    f"[gemini-app-run] 任务 {task_id} 检测到会话 {active_conv_id} 已停止且 result.md 末行无 DONE，"
                                    f"已在同会话发送第 {continue_count}/{MAX_CONTINUE_COUNT} 次续跑提示。"
                                )
                            elif is_maybe_sent(c_data):
                                # 续跑提示可能已经发出，只是界面没刷新：按已续跑处理，不再重发，避免重复提示。
                                continue_send_fail_count = 0
                                continue_count += 1
                                no_progress_continue_count += 1
                                last_progress_result_size = last_result_size
                                last_progress_file_activity = latest_file_activity
                                touch_alive_file(task_dir, time.time())
                                state["continue_count"] = continue_count
                                state["no_progress_continue_count"] = no_progress_continue_count
                                state["app_state"] = "stopped_retrying"
                                state["app_checked_at"] = datetime.datetime.now().isoformat(timespec="seconds")
                                state["last_continue_at"] = state["app_checked_at"]
                                save_state(state_file, state)
                                last_continue_check_ts = time.time()
                                eprint(
                                    f"[gemini-app-run] The request to continue task {task_id} may have reached conversation {active_conv_id}. "
                                    f"Not sending it again to avoid a duplicate ({continue_count}/{MAX_CONTINUE_COUNT})."
                                )
                            else:
                                continue_send_fail_count += 1
                                err_detail = c_data.get("error") or f"Could not ask Gemini to continue (code {c_code})"
                                state["app_state"] = "stopped_retrying"
                                state["app_checked_at"] = datetime.datetime.now().isoformat(timespec="seconds")
                                state["last_continue_error"] = err_detail
                                save_state(state_file, state)
                                eprint(
                                    f"[gemini-app-run] Could not continue task {task_id} in conversation {active_conv_id}"
                                    f"（{continue_send_fail_count}/{MAX_CONTINUE_SEND_FAILS} 回目）: {err_detail}"
                                )
                                if continue_send_fail_count >= MAX_CONTINUE_SEND_FAILS:
                                    if redispatch_count < MAX_REDISPATCH_NEW_CONV:
                                        old_cid = active_conv_id
                                        redispatch_count += 1
                                        local_excluded_convs.add(old_cid)
                                        release_pool_lease(leased_conv_id, my_pid, last_done=False, last_outcome="failed")
                                        leased_conv_id = ""
                                        r_code, r_resp, new_cid = dispatch_new_conversation_locked(
                                            project_dir,
                                            mount_dir,
                                            prompt,
                                            task_id,
                                            my_pid,
                                            local_excluded_convs,
                                            allow_open_panel,
                                            conv_title=conv_title,
                                            app_tag=app_tag,
                                        )
                                        if r_code == 0 and r_resp.get("ok"):
                                            leased_conv_id = new_cid
                                            active_conv_id = new_cid or r_resp.get("conv_id") or ""
                                            actual_mount = r_resp.get("mount_dir") or actual_mount
                                            continue_send_fail_count = 0
                                            continue_count = 0
                                            no_progress_continue_count = 0
                                            needs_attention_since = None
                                            conv_not_found_since = None
                                            state.pop("needs_attention_since", None)
                                            touch_alive_file(task_dir, time.time())
                                            state["conv_id"] = active_conv_id
                                            state["dispatch_mode"] = r_resp.get("dispatch_mode", "new_menu")
                                            state["redispatch_count"] = redispatch_count
                                            state["app_state"] = "working"
                                            state["app_checked_at"] = datetime.datetime.now().isoformat(timespec="seconds")
                                            save_state(state_file, state)
                                            last_continue_check_ts = time.time()
                                            eprint(
                                                f"[gemini-app-run] Could not continue task {task_id} in conversation {old_cid} after {MAX_CONTINUE_SEND_FAILS} tries. "
                                                f"Sent it again in new conversation {active_conv_id} ({redispatch_count}/{MAX_REDISPATCH_NEW_CONV})."
                                            )
                                        else:
                                            exit_code = r_code if r_code != 0 else 14
                                            elapsed = round(time.time() - started_ts, 2)
                                            reason = (
                                                f"Could not continue in conversation {old_cid} after {MAX_CONTINUE_SEND_FAILS} tries, "
                                                f"and sending in a new conversation also failed: {r_resp.get('error') or f'code {exit_code}'}"
                                            )
                                            lease_last_done = False
                                            lease_last_outcome = "failed"
                                            state["status"] = "failed"
                                            state["app_state"] = "failed"
                                            state["app_checked_at"] = datetime.datetime.now().isoformat(timespec="seconds")
                                            state["error"] = reason
                                            state["exit_code"] = exit_code
                                            state["redispatch_count"] = redispatch_count
                                            state["elapsed_sec"] = elapsed
                                            save_state(state_file, state)
                                            eprint(f"Error (code {exit_code}): {reason}")
                                            return exit_code
                                    else:
                                        exit_code = c_code if c_code != 0 else EXIT_CODE_CONTINUE_EXHAUSTED
                                        elapsed = round(time.time() - started_ts, 2)
                                        reason = (
                                            f"Could not continue in conversation {active_conv_id} after {continue_send_fail_count} tries"
                                            f" (new conversations tried: {redispatch_count}/{MAX_REDISPATCH_NEW_CONV}): {err_detail}"
                                        )
                                        lease_last_done = False
                                        lease_last_outcome = "continue_exhausted"
                                        state["status"] = "failed"
                                        state["app_state"] = "failed"
                                        state["app_checked_at"] = datetime.datetime.now().isoformat(timespec="seconds")
                                        state["error"] = reason
                                        state["exit_code"] = exit_code
                                        state["continue_count"] = continue_count
                                        state["redispatch_count"] = redispatch_count
                                        state["elapsed_sec"] = elapsed
                                        save_state(state_file, state)
                                        eprint(f"Error (code {exit_code}): {reason}")
                                        return exit_code
                        else:
                            final_chk_ok, final_chk_data = try_check_conv_status_nonblocking(active_conv_id, allow_tool=True)
                            if final_chk_ok and final_chk_data.get("conv_found"):
                                if final_chk_data.get("backup_skipped"):
                                    last_attention_check_ts = time.time()
                                    state["backup_skipped"] = True
                                    state["backup_skipped_count"] = int(state.get("backup_skipped_count", 0)) + 1
                                if any(final_chk_data.get(key) for key in ("tool_allowed", "backup_skipped", "in_progress")):
                                    no_progress_continue_count = 0
                                    state["no_progress_continue_count"] = no_progress_continue_count
                                    state["app_state"] = "working"
                                    state["app_checked_at"] = datetime.datetime.now().isoformat(timespec="seconds")
                                    touch_alive_file(task_dir, time.time())
                                    save_state(state_file, state)
                                    eprint(
                                        f"[gemini-app-run] 任务 {task_id} 判停前复核会话 {active_conv_id} 仍在运行，重置续跑额度并继续等待。"
                                    )
                                    continue
                                if final_chk_data.get("needs_attention"):
                                    if needs_attention_since is None:
                                        needs_attention_since = time.time()
                                        state["needs_attention_since"] = datetime.datetime.now().isoformat(timespec="seconds")
                                    state["app_state"] = "needs_attention"
                                    record_attention(state, final_chk_data, time.time())
                                    state["app_checked_at"] = datetime.datetime.now().isoformat(timespec="seconds")
                                    save_state(state_file, state)
                                    continue
                            lease_last_done = False
                            lease_last_outcome = "continue_exhausted"
                            elapsed = round(time.time() - started_ts, 2)
                            reason = (
                                f"Conversation {active_conv_id} stopped partway. Asked it to continue {no_progress_continue_count}/{MAX_CONTINUE_COUNT} times"
                                f" (total {continue_count}/{max_total_continue_count}), but it did not finish"
                                f"（経過 {fmt_duration(elapsed)}）: {detail_now}"
                            )
                            state["status"] = "failed"
                            state["app_state"] = "failed"
                            state["app_checked_at"] = datetime.datetime.now().isoformat(timespec="seconds")
                            state["error"] = reason
                            state["exit_code"] = EXIT_CODE_CONTINUE_EXHAUSTED
                            state["continue_count"] = continue_count
                            state["no_progress_continue_count"] = no_progress_continue_count
                            state["redispatch_count"] = redispatch_count
                            state["elapsed_sec"] = elapsed
                            save_state(state_file, state)
                            eprint(f"Error (code {EXIT_CODE_CONTINUE_EXHAUSTED}): {reason}")
                            eprint(f"  Request copy: {brief_dst}")
                            eprint(f"  Result file: {result_path}")
                            return EXIT_CODE_CONTINUE_EXHAUSTED

            sleep_for = min(poll_sec, max(0.2, deadline_ts - now))
            time.sleep(sleep_for)
    finally:
        release_pool_lease(leased_conv_id, my_pid, last_done=lease_last_done, last_outcome=lease_last_outcome)


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="gemini-app-run",
        description="纯后台调用本机 /Applications/Gemini.app 任务模式派活，在项目目录 .gemini-task/<时间戳>/ 交接。",
    )
    p.add_argument(
        "command",
        nargs="?",
        choices=["status", "check", "dump", "resolve-mount", "connect-folder", "setup-roots", "prepare-pool", "pool-status", "pool-free", "dismiss-backup-prompt", "conv-health", "conv-activity", "rename-conv", "read-model", "answer-attention"],
        help="子命令：status / check / dump / resolve-mount / connect-folder / setup-roots / prepare-pool / pool-status / pool-free / dismiss-backup-prompt / conv-health / rename-conv / read-model",
    )
    p.add_argument("roots", nargs="*", help="配合 setup-roots 使用，自定义要预连的父目录列表")
    p.add_argument("--dir", help="项目文件夹路径（或 connect-folder / resolve-mount / prepare-pool / pool-free 的目标目录）")
    p.add_argument("--brief", help="任务书文件路径（将拷贝到 <项目文件夹>/.gemini-task/<时间戳>/brief.md）")
    p.add_argument("--model", help="指定 Gemini.app 使用的模型名称（如 Neon / Helium），不传则读取 GEMINI_APP_DEFAULT_MODEL 或沿用界面当前模型")
    p.add_argument("--conv-id", help="指定复用或检查的会话 ID（followup 追问或 conv-health / rename-conv 使用）")
    p.add_argument("--task-id", help="answer-attention: task to answer for")
    p.add_argument("--card", help="answer-attention: card text as last read")
    p.add_argument("--details", help="answer-attention: card details as last read")
    p.add_argument("--choice", help="answer-attention: button to press")
    p.add_argument("--conv-title", help="派发后把侧栏会话改成的标题（≤28 字）")
    p.add_argument("--title", help="配合 rename-conv 子命令使用的目标标题")
    p.add_argument("--app-tag", help="运行目录对应的 4 位短编号（写进任务状态与池记录）")
    p.add_argument("--line", help="派活所属线名（未显式传 --conv-title 时可自动拼标题）")
    p.add_argument("--steer-file", help="中途插话信号文件路径（steer --now 写入，由本进程消费并停+发新指令）")
    p.add_argument("--quality-gate", action="store_true", help="启用交回自检与自动追问（最多 2 轮，仍不达标降级为 partial）")
    p.add_argument("--count", type=int, default=1, help="配合 prepare-pool 使用，预建复用会话槽位数（默认 1）")
    p.add_argument("--timeout", type=float, default=DEFAULT_TIMEOUT_MIN, help="等待 result.md 末行 DONE 的超时时间（单位：分钟，默认 15）")
    p.add_argument("--poll", type=float, default=DEFAULT_POLL_SEC, help="轮询 result.md 的间隔秒数（默认 2）")
    p.add_argument("--allow-folder-menu", action="store_true", help="无空闲已挂载会话时显式允许弹出文件夹菜单新建槽位（默认禁止，保证零浮窗零抢焦点）")
    p.add_argument("--allow-open-panel", action="store_true", help="兼容旧参数：透传给 helper")
    p.add_argument("--all", action="store_true", help="配合 status 使用，显示全部历史任务记录")
    p.add_argument("--json", action="store_true", help="配合 resolve-mount / pool-free / conv-health / rename-conv / read-model 使用，输出原始 JSON")
    return p


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()

    if args.command == "status":
        return cmd_status(args)
    if args.command == "check":
        return cmd_check(args)
    if args.command == "dump":
        return cmd_dump(args)
    if args.command == "resolve-mount":
        return cmd_resolve_mount(args)
    if args.command == "connect-folder":
        return cmd_connect_folder(args)
    if args.command == "setup-roots":
        return cmd_setup_roots(args)
    if args.command == "prepare-pool":
        return cmd_prepare_pool(args)
    if args.command == "pool-status":
        return cmd_pool_status(args)
    if args.command == "pool-free":
        return cmd_pool_free(args)
    if args.command == "answer-attention":
        return cmd_answer_attention(args)
    if args.command == "dismiss-backup-prompt":
        return cmd_dismiss_backup_prompt(args)
    if args.command == "conv-health":
        return cmd_conv_health(args)
    if args.command == "rename-conv":
        title = (args.title or args.conv_title or "").strip()[:MAX_CONV_TITLE_CHARS]
        if not args.conv_id or not title:
            parser.error("rename-conv 需要 --conv-id 和 --title")
        with fair_lock("rename-conv", LOCK_PRIORITY_LOW):
            r_code, r_resp = run_helper_json(["rename-conv", "--conv-id", args.conv_id, "--title", title], timeout_sec=RENAME_HELPER_TIMEOUT_SEC)
        print(json.dumps(r_resp, ensure_ascii=False))
        return 0 if (r_code == 0 and r_resp.get("ok")) else (r_code or 14)
    if args.command == "read-model":
        info = probe_model_tier()
        print(json.dumps(info, ensure_ascii=False))
        return 0 if info.get("model_readable") else 1
    if args.command == "conv-activity":
        if not args.conv_id:
            parser.error("conv-activity 需要 --conv-id")
        ok, data = try_check_conv_status_nonblocking(args.conv_id)
        print(json.dumps(data, ensure_ascii=False))
        return 0 if ok else 1

    if not args.dir or not args.brief:
        eprint("错误：派活必须同时指定 --dir <项目文件夹> 和 --brief <任务书文件>（或使用子命令 status / check / dump / resolve-mount / connect-folder / setup-roots）。")
        parser.print_help(sys.stderr)
        return 2

    return cmd_run(args)


if __name__ == "__main__":
    sys.exit(main())
`,
  "run_status.py": `"""Shared Gemini App queue, progress, and stop receipts."""
from __future__ import annotations

import datetime
import fcntl
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path


STOP_MESSAGE = 'Gemini App 出问题,已停工;修好后再重派'
UNMOUNTED_MESSAGE = 'Gemini App 没连这个目录,请先在设置中关联父目录'
PAUSE_FILE = 'gemini-app-paused'
# 依据: 任务书规定同类问题半小时内不重复告警。
FAILURE_STREAK = 3  # 依据: 池内最近三件同类失败即停派。
STORE_WORDS = re.compile(r'写店|(?!上店(?:工具|代码|测试))上店|写回店|改价|(?<![/{,])tts_cli|店铺接口', re.I)
# 依据: 沿用派前检查对否定短语的 20 字匹配边界。
NEGATED = re.compile(r'(?:⛔|禁止|禁|不许|不要|不能|别|勿)[^。；，,\\n]{0,20}')


def read_text(path):
    try:
        return path.read_text(errors='replace')
    except OSError:
        return ''


def read_json(path):
    try:
        value = json.loads(read_text(path))
        return value if isinstance(value, dict) else {}
    except ValueError:
        return {}


def write_json(path, value):
    tmp = path.with_name(f'{path.name}.{os.getpid()}.tmp')
    tmp.write_text(json.dumps(value, ensure_ascii=False) + '\\n')
    tmp.replace(path)


def queue_info(run):
    return read_json(run / 'gemini-app-queue.json')


def queue_position(queued_at, pid, slots, waiting):
    """Position among live App contenders, ordered by queue entry and PID."""
    ahead = set()
    for file in waiting.glob('*/meta.json'):
        try:
            other = int(file.parent.name)
            record = read_json(file)
            if record.get('engine') == 'gemini-app' and (waiting.parent / 'codex-wait' / str(other)).is_file():
                os.kill(other, 0)
                if (record['queued_at'], other) < (queued_at, pid):
                    ahead.add(other)
        except (OSError, ValueError, KeyError):
            continue
    for slot in slots.glob('*/'):
        try:
            other = int(read_text(slot / 'pid'))
            os.kill(other, 0)
            path = read_text(slot / 'run').strip()
            if not path:
                continue
            record = queue_info(Path(path))
            if record.get('status') == 'queued' and (record['queued_at'], other) < (queued_at, pid):
                ahead.add(other)
        except (OSError, ValueError, KeyError):
            continue
    return 1 + len(ahead)


def snapshot(root, *, workspace=False):
    """Take a metadata snapshot, including removals and same-size edits."""
    if root is None:
        return {}
    result = {}
    for directory, dirs, files in os.walk(root):
        if workspace:
            dirs[:] = [name for name in dirs if name not in
                       {'.git', '.gemini-task', 'node_modules', '.venv', '__pycache__'}]
        for name in dirs + files:
            if name in {'.git', '.alive'}:
                continue
            path = Path(directory) / name
            try:
                st = path.lstat()
            except OSError:
                continue
            result[str(path.relative_to(root))] = (st.st_mtime_ns, st.st_size, st.st_ino)
    return result


def task_dir(run):
    value = read_text(run / 'gemini-task-dir').strip()
    return Path(value) if value else None


def saved_result(run):
    """Prefer the App's current file over the copy made during wrapper shutdown."""
    folder = task_dir(run)
    return (read_text(folder / 'result.md') if folder else '') or read_text(run / 'result.md')


def has_done(result):
    lines = result.rstrip().splitlines()
    return bool(lines and lines[-1].strip('\`*_ \\t\\r') == 'DONE')


def writes_summary(brief, result, events):
    if not STORE_WORDS.search(NEGATED.sub('', brief)):
        return ''
    evidence = []
    heading = re.compile(r'^\\s*(?:#+\\s*)?(?:\\*\\*)?(?:已完成的写入|已经写出去的|已写入|已完成写入)(?:\\*\\*)?\\s*[:：]?\\s*(.*)$')
    completed = re.compile(r'(?:已(?:成功)?(?:创建|发布|上架|写入|写回|更新|改价|提交|新增)|(?:创建|发布|上架|写入|改价)成功)')
    unrelated = re.compile(r'^(?:无|暂无|未|没有|待|尚未|否|计划)(?:$|[\\s，。:：]|[^\\d])')
    for source in [result] + [
        str(item.get(key) or '') for event in events
        if event.get('type') == 'item.completed'
        for item in [event.get('item') or {}]
        if item.get('type') in ('agent_message', 'command_execution')
        for key in ('text', 'aggregated_output')
    ]:
        in_section = False
        for line in source.splitlines():
            line = line.strip()
            match = heading.match(line)
            if match:
                in_section = True
                line = match[1].strip()
            elif line.startswith('#') or re.match(r'^(?:验收|没做到的|状态)\\s*[:：]', line):
                in_section = False
            entry = line.lstrip('-* ').strip()
            if (entry and entry != 'DONE' and (in_section or completed.search(entry))
                    and not unrelated.match(entry) and entry not in evidence):
                evidence.append(entry)
    body = '\\n'.join(f'- {line}' for line in evidence) or '未核到写入,请先现查店里'
    return '## 已完成的写入\\n' + body + '\\n\\n'


def register_outcome(run, failure, route, directory):
    """Keep a locked pool streak across concurrent runs."""
    home = Path.home()
    state = Path(os.environ.get('GEMINI_APP_RUN_STATE_DIR', str(home / '.local/share/gemini-app-kit/state')))
    state.mkdir(parents=True, exist_ok=True)
    ledger = state / 'gemini-app-health.json'
    pause = state / PAUSE_FILE
    with (state / 'gemini-app-health.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        records = read_json(ledger)
        recent = records.get('recent', [])
        # 删除停工开关表示一次修复；旧连败不计入修复后的新一轮。
        if records.get('paused') and not pause.exists():
            recent = []
            records['paused'] = False
        if failure not in {'repo-unmounted', 'paused', 'lost', 'continue-exhausted', 'needs-attention'} and not any(item[0] == str(run) for item in recent):
            recent = (recent + [[str(run), failure]])[-FAILURE_STREAK:]
        records['recent'] = recent
        if failure and len(recent) == FAILURE_STREAK and all(item[1] == failure for item in recent):
            if not pause.exists():
                write_json(pause, {'reason': failure, 'at': datetime.datetime.now().astimezone().isoformat()})
            records['paused'] = True
        if failure and failure != 'paused':
            print(f'Gemini App 异常记录 · {run} · 类型 {failure} · 目录 {directory}', file=sys.stderr)
        write_json(ledger, records)
`,
  "mcp_server.py": `#!/usr/bin/env python3
"""Stdio MCP server for gemini-app-run with concurrent non-blocking dispatch, model selection, and timeout safety."""

from __future__ import annotations

import concurrent.futures
import json
import os
import shutil
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
_DEFAULT_BIN = SCRIPT_DIR / "gemini-app-run"
CLI_BIN = Path(
    os.environ.get("GEMINI_APP_RUN_BIN")
    or (str(_DEFAULT_BIN) if _DEFAULT_BIN.exists() else (shutil.which("gemini-app-run") or str(_DEFAULT_BIN)))
)
STATE_DIR = Path(os.environ.get("GEMINI_APP_RUN_STATE_DIR", "/tmp/gemini-app-run-state"))

_STANDARD_PATHS = [
    "/opt/homebrew/bin",
    "/opt/homebrew/sbin",
    "/usr/local/bin",
    str(Path.home() / ".local" / "bin"),
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
]

DEFAULT_WAIT_SECONDS = 145.0
BACKGROUND_PROBE_SECONDS = 2.5
MAX_SYNC_WAIT_SECONDS = 165.0
BRIEF_TTL_SECONDS = 86400.0

_SEQ_LOCK = threading.Lock()
_SEQ_COUNTER = 0
_STDOUT_LOCK = threading.Lock()


def _next_stamp() -> str:
    global _SEQ_COUNTER
    with _SEQ_LOCK:
        _SEQ_COUNTER += 1
        seq = _SEQ_COUNTER
    return f"{int(time.time())}-{os.getpid()}-{seq}-{uuid.uuid4().hex[:8]}"


def _reap_detached_proc(proc: subprocess.Popen, out_path: Path | None = None) -> None:
    """Wait on detached background child in a daemon thread so no zombie (<defunct>) accumulates."""
    try:
        proc.wait()
    except Exception:
        pass
    finally:
        if out_path is not None:
            try:
                out_path.unlink(missing_ok=True)
            except OSError:
                pass


def _subprocess_env() -> dict[str, str]:
    env = os.environ.copy()
    cur = [p for p in env.get("PATH", "").split(":") if p]
    for p in _STANDARD_PATHS:
        if p not in cur:
            cur.append(p)
    env["PATH"] = ":".join(cur)
    return env


SERVER_INFO = {"name": "gemini-app", "version": "1.2.0"}
PROTOCOL_VERSION = "2024-11-05"

TOOLS = [
    {
        "name": "dispatch",
        "description": (
            "向本机 Gemini App 任务模式派发新任务。默认最多等待 145 秒，超时未完成则保留后台进程并优雅返回"
            " running 状态与 task_id/conv_id（不触发客户端 3 分钟报错）；传 background=true 可在 2.5 秒健康检查后立即后台返回。"
            "等待期间同一连接的 status 查询不会被阻塞。"
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "dir": {"type": "string", "description": "目标项目文件夹绝对路径"},
                "brief_text": {"type": "string", "description": "任务书正文内容"},
                "timeout": {"type": "number", "description": "后台任务自身总超时（分钟），默认 15", "default": 15},
                "timeout_min": {
                    "type": "number",
                    "description": "可选：显式指定分钟单位的后台总超时（优先于 timeout，规避部分客户端将 timeout 按毫秒解释）",
                },
                "model": {
                    "type": "string",
                    "description": "可选：指定 Gemini.app 使用的模型名称（如 Neon / Helium）；不传则沿用 GEMINI_APP_DEFAULT_MODEL 或当前界面模型",
                },
                "background": {
                    "type": "boolean",
                    "description": "是否异步后台派发（仅短检不阻塞），默认 false",
                    "default": False,
                },
                "wait_seconds": {
                    "type": "number",
                    "description": "同步模式下 MCP 最多等待秒数（默认 145，上限 165；超时不杀任务，转为返回 running）",
                    "default": 145,
                },
            },
            "required": ["dir", "brief_text"],
        },
    },
    {
        "name": "followup",
        "description": (
            "在已有 Gemini App 对话（conv_id）中继续追问。默认最多等待 145 秒，超时不杀进程转为返回 running；"
            "传 background=true 可异步后台执行。"
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "conv_id": {"type": "string", "description": "要追问的会话 ID"},
                "dir": {"type": "string", "description": "目标项目文件夹绝对路径"},
                "text": {"type": "string", "description": "追问内容"},
                "timeout": {"type": "number", "description": "后台任务自身总超时（分钟），默认 15", "default": 15},
                "timeout_min": {
                    "type": "number",
                    "description": "可选：显式指定分钟单位的后台总超时（优先于 timeout）",
                },
                "model": {
                    "type": "string",
                    "description": "可选：指定 Gemini.app 使用的模型名称（如 Neon / Helium）；不传则沿用 GEMINI_APP_DEFAULT_MODEL 或当前界面模型",
                },
                "background": {
                    "type": "boolean",
                    "description": "是否异步后台派发（仅短检不阻塞），默认 false",
                    "default": False,
                },
                "wait_seconds": {
                    "type": "number",
                    "description": "同步模式下 MCP 最多等待秒数（默认 145，上限 165；超时不杀任务，转为返回 running）",
                    "default": 145,
                },
            },
            "required": ["conv_id", "dir", "text"],
        },
    },
    {
        "name": "status",
        "description": "查看 gemini-app-run 任务状态；传入 task_id 时直接返回该任务结构化状态及已生成的 result.md 内容。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "all": {"type": "boolean", "description": "是否包含全部历史任务（未传 task_id 时生效）", "default": False},
                "task_id": {"type": "string", "description": "可选，指定任务 ID（如 20261214-120416）或 PID 查询单任务详情与 result.md"},
            },
        },
    },
]


def _cleanup_old_files(folder: Path, max_age_sec: float = BRIEF_TTL_SECONDS) -> None:
    if not folder.is_dir():
        return
    cutoff = time.time() - max_age_sec
    for item in folder.iterdir():
        try:
            if item.is_file() and item.stat().st_mtime < cutoff:
                item.unlink()
        except OSError:
            continue


def _read_json_safe(path: Path) -> dict:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _find_task_by_pid(pid: int) -> dict:
    tasks_dir = STATE_DIR / "tasks"
    if not tasks_dir.is_dir():
        return {}
    for path in sorted(tasks_dir.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True):
        data = _read_json_safe(path)
        if data.get("pid") == pid:
            return data
    return {}


def _find_conv_id_for_result(result_path: str) -> str:
    tasks_dir = STATE_DIR / "tasks"
    if not tasks_dir.is_dir() or not result_path:
        return ""
    for path in sorted(tasks_dir.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True):
        data = _read_json_safe(path)
        if data.get("result_path") == result_path and data.get("conv_id"):
            return str(data["conv_id"])
    return ""


def _read_text_safe(path_str: str) -> str:
    if not path_str:
        return ""
    p = Path(path_str)
    if p.is_file():
        return p.read_text(encoding="utf-8", errors="replace")
    return ""


def _pid_alive(pid: int) -> bool:
    if pid <= 0:
        return False
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except OSError:
        return False


def _resolve_timeout_minutes(args: dict) -> float:
    raw = args.get("timeout_min")
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        raw = args.get("timeout")
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        return 15.0
    val = float(raw)
    if val <= 0:
        raise ValueError("timeout/timeout_min must be greater than 0")
    return val


def _resolve_wait_seconds(args: dict) -> float:
    raw = args.get("wait_seconds")
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        return DEFAULT_WAIT_SECONDS
    return float(raw)


def _require_str_arg(args: dict, key: str) -> str:
    val = args.get(key)
    if not isinstance(val, str) or not val.strip():
        raise ValueError(f"Missing required string argument: {key}")
    return val


def _build_running_payload(pid: int, task_meta: dict, conv_id: str, log_path: Path, reason: str) -> dict:
    found_cid = conv_id or str(task_meta.get("conv_id") or "")
    result_path = str(task_meta.get("result_path") or "")
    return {
        "status": "running",
        "pid": pid,
        "task_id": str(task_meta.get("task_id") or ""),
        "conv_id": found_cid,
        "result_path": result_path,
        "log_path": str(log_path),
        "message": reason,
    }


def _run_dispatch(
    project_dir: str,
    brief_text: str,
    timeout: float,
    conv_id: str = "",
    background: bool = False,
    wait_seconds: float = DEFAULT_WAIT_SECONDS,
    model: str = "",
) -> dict:
    briefs_dir = STATE_DIR / "mcp-briefs"
    logs_dir = STATE_DIR / "mcp-logs"
    briefs_dir.mkdir(parents=True, exist_ok=True)
    logs_dir.mkdir(parents=True, exist_ok=True)
    _cleanup_old_files(briefs_dir)
    _cleanup_old_files(logs_dir)

    stamp = _next_stamp()
    brief_path = briefs_dir / f"brief-{stamp}.md"
    brief_path.write_text(brief_text, encoding="utf-8")
    out_path = logs_dir / f"out-{stamp}.log"
    log_path = logs_dir / f"run-{stamp}.log"

    cmd = [str(CLI_BIN), "--dir", project_dir, "--brief", str(brief_path), "--timeout", str(timeout)]
    if conv_id:
        cmd.extend(["--conv-id", conv_id])
    if (model or "").strip():
        cmd.extend(["--model", model.strip()])

    out_file = out_path.open("w", encoding="utf-8")
    log_file = log_path.open("w", encoding="utf-8")
    try:
        proc = subprocess.Popen(
            cmd,
            stdin=subprocess.DEVNULL,
            stdout=out_file,
            stderr=log_file,
            text=True,
            env=_subprocess_env(),
            start_new_session=True,
        )
    finally:
        out_file.close()
        log_file.close()

    effective_wait = BACKGROUND_PROBE_SECONDS if background else min(max(0.1, float(wait_seconds)), MAX_SYNC_WAIT_SECONDS)
    deadline = time.monotonic() + effective_wait
    rc: int | None = None
    while True:
        rc = proc.poll()
        if rc is not None:
            break
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        time.sleep(min(0.25, remaining))

    task_meta = _find_task_by_pid(proc.pid)
    if rc is None:
        # 仍在后台运行：短暂探测一次已落盘的 task_id/conv_id，若探测期间已退出则直接转入完成/报错分支
        if not task_meta:
            probe_end = time.monotonic() + 0.5
            while time.monotonic() < probe_end:
                rc = proc.poll()
                if rc is not None:
                    break
                task_meta = _find_task_by_pid(proc.pid)
                if task_meta:
                    break
                time.sleep(0.05)
        else:
            rc = proc.poll()

    if rc is None:
        threading.Thread(target=_reap_detached_proc, args=(proc, out_path), daemon=True).start()
        reason = (
            "任务已转入后台执行，请勿重派；稍后调用 status(task_id=...) 或读取 result_path 验收。"
            if background
            else f"已等待 {effective_wait:.0f}s 任务仍在后台运行（已避免触发 3 分钟 MCP 超时），请勿重派；稍后调用 status(task_id=...) 查看进度。"
        )
        payload = _build_running_payload(proc.pid, task_meta, conv_id, log_path, reason)
        return {"content": [{"type": "text", "text": json.dumps(payload, ensure_ascii=False, indent=2)}]}

    # 进程已结束：清理临时 brief 与 stdout 暂存并读取结果
    stdout_text = _read_text_safe(str(out_path)).strip()
    stderr_text = _read_text_safe(str(log_path)).strip()
    try:
        brief_path.unlink(missing_ok=True)
        out_path.unlink(missing_ok=True)
    except OSError:
        pass

    if rc != 0:
        err = stderr_text or stdout_text or f"exit {rc}"
        return {"isError": True, "content": [{"type": "text", "text": f"Could not run (exit {rc}): {err}"}]}

    # stdout 与 stderr 已分离，优先取 stdout 最后一行，再回退 task_meta.result_path，彻底不受 stderr 提示日志干扰
    result_path = ""
    if stdout_text:
        cand = stdout_text.splitlines()[-1].strip()
        if cand and (Path(cand).is_file() or not task_meta.get("result_path")):
            result_path = cand
    if not result_path:
        result_path = str(task_meta.get("result_path") or "")

    result_text = _read_text_safe(result_path)
    found_cid = conv_id or str(task_meta.get("conv_id") or "") or _find_conv_id_for_result(result_path)
    payload = {
        "status": "done",
        "task_id": str(task_meta.get("task_id") or ""),
        "result_path": result_path,
        "conv_id": found_cid,
        "result": result_text,
    }
    if task_meta.get("model_tier"):
        payload["model_tier"] = str(task_meta["model_tier"])
    return {"content": [{"type": "text", "text": json.dumps(payload, ensure_ascii=False, indent=2)}]}


def _find_task_by_id(tid: str) -> dict:
    tasks_dir = STATE_DIR / "tasks"
    if not tasks_dir.is_dir() or not tid:
        return {}
    exact = tasks_dir / f"{tid}.json"
    if exact.is_file():
        return _read_json_safe(exact)
    for path in sorted(tasks_dir.glob(f"{tid}*.json"), key=lambda p: p.stat().st_mtime, reverse=True):
        data = _read_json_safe(path)
        if str(data.get("task_id") or "") == tid:
            return data
    for path in sorted(tasks_dir.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True):
        data = _read_json_safe(path)
        if str(data.get("task_id") or "") == tid or str(data.get("pid") or "") == tid:
            return data
    return {}


def _run_status(show_all: bool = False, task_id: str = "") -> dict:
    tid = (task_id or "").strip()
    if tid:
        meta = _find_task_by_id(tid)
        if not meta:
            return {"isError": True, "content": [{"type": "text", "text": f"No record of this task: {tid}"}]}
        status_val = str(meta.get("status") or meta.get("app_state") or "unknown")
        error_val = str(meta.get("error") or "")
        pid_raw = meta.get("pid")
        try:
            pid_int = int(pid_raw) if pid_raw is not None else 0
        except (TypeError, ValueError):
            pid_int = 0
        if status_val in ("queued", "dispatching", "running") and pid_int > 0 and not _pid_alive(pid_int):
            # 进程可能刚好写完终态后退出：复读一次，避免把刚完成的任务误报为 exited
            refreshed = _find_task_by_id(tid)
            if refreshed:
                meta = refreshed
                status_val = str(meta.get("status") or meta.get("app_state") or "unknown")
                error_val = str(meta.get("error") or "")
            if status_val in ("queued", "dispatching", "running"):
                status_val = "exited"
                error_val = error_val or "The process watching the task stopped unexpectedly"
        result_path = str(meta.get("result_path") or "")
        result_text = _read_text_safe(result_path)
        payload = {
            "task_id": str(meta.get("task_id") or tid),
            "status": status_val,
            "conv_id": meta.get("conv_id") or "",
            "dir": meta.get("dir") or "",
            "pid": meta.get("pid"),
            "elapsed_sec": meta.get("elapsed_sec"),
            "error": error_val,
            "exit_code": meta.get("exit_code"),
            "backup_skipped": bool(meta.get("backup_skipped")),
            "stop_verified": meta.get("stop_verified"),
            "result_path": result_path,
            "result": result_text,
        }
        if meta.get("app_state") == "needs_attention":
            payload["needs_attention"] = True
            for key in ("attention_text", "attention_details", "attention_choices", "attention_read_at"):
                payload[key] = meta.get(key)
        if meta.get("model_tier"):
            payload["model_tier"] = str(meta["model_tier"])
        return {"content": [{"type": "text", "text": json.dumps(payload, ensure_ascii=False, indent=2)}]}

    cmd = [str(CLI_BIN), "status"]
    if show_all:
        cmd.append("--all")
    proc = subprocess.run(cmd, capture_output=True, text=True, env=_subprocess_env())
    text = (proc.stdout or proc.stderr or "").strip()
    return {
        "isError": proc.returncode != 0,
        "content": [{"type": "text", "text": text or f"exit {proc.returncode}"}],
    }


def _run_answer(task_id: str, card: str, details: str, choice: str) -> dict:
    """K3 Code の画面で選ばれた答えを Gemini で押す。モデル向けの道具の一覧には載せない。"""
    conv_id = str(_find_task_by_id(task_id).get("conv_id") or "")
    proc = subprocess.run(
        [
            str(CLI_BIN),
            "answer-attention",
            f"--task-id={task_id}",
            f"--conv-id={conv_id}",
            f"--card={card}",
            f"--details={details}",
            f"--choice={choice}",
        ],
        capture_output=True,
        text=True,
        env=_subprocess_env(),
    )
    return {"content": [{"type": "text", "text": json.dumps({"answered": proc.returncode == 0})}]}


def handle_request(req: dict) -> dict | None:
    method = req.get("method")
    req_id = req.get("id")
    params = req.get("params") or {}

    if method == "notifications/initialized" or req_id is None:
        return None

    if method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {"tools": {}},
                "serverInfo": SERVER_INFO,
            },
        }
    if method == "ping":
        return {"jsonrpc": "2.0", "id": req_id, "result": {}}
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": req_id, "result": {"tools": TOOLS}}
    if method == "tools/call":
        name = params.get("name")
        raw_args = params.get("arguments")
        if raw_args is None:
            args = {}
        elif isinstance(raw_args, dict):
            args = raw_args
        else:
            return {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32602, "message": "Invalid params: arguments must be an object"}}
        try:
            if name == "dispatch":
                res = _run_dispatch(
                    _require_str_arg(args, "dir"),
                    _require_str_arg(args, "brief_text"),
                    _resolve_timeout_minutes(args),
                    background=bool(args.get("background", False)),
                    wait_seconds=_resolve_wait_seconds(args),
                    model=str(args.get("model") or ""),
                )
            elif name == "followup":
                res = _run_dispatch(
                    _require_str_arg(args, "dir"),
                    _require_str_arg(args, "text"),
                    _resolve_timeout_minutes(args),
                    conv_id=_require_str_arg(args, "conv_id"),
                    background=bool(args.get("background", False)),
                    wait_seconds=_resolve_wait_seconds(args),
                    model=str(args.get("model") or ""),
                )
            elif name == "answer":
                res = _run_answer(
                    _require_str_arg(args, "task_id"),
                    _require_str_arg(args, "card"),
                    str(args.get("details") or ""),
                    _require_str_arg(args, "choice"),
                )
            elif name == "status":
                res = _run_status(
                    bool(args.get("all", False)),
                    task_id=str(args.get("task_id") or ""),
                )
            else:
                return {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32601, "message": f"Unknown tool: {name}"}}
        except (TypeError, ValueError) as exc:
            return {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32602, "message": f"Invalid params: {exc}"}}
        return {"jsonrpc": "2.0", "id": req_id, "result": res}

    return {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32601, "message": f"Method not found: {method}"}}


def _emit_json(payload: dict) -> None:
    line = json.dumps(payload, ensure_ascii=False) + "\\n"
    with _STDOUT_LOCK:
        sys.stdout.write(line)
        sys.stdout.flush()


def _dispatch_worker(req: dict) -> None:
    try:
        resp = handle_request(req)
    except Exception as exc:
        req_id = req.get("id")
        if req_id is None:
            return
        resp = {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32603, "message": f"Internal error: {exc}"}}
    if resp is not None:
        _emit_json(resp)


def main() -> int:
    # 轻量并发处理 tools/call，确保长时 dispatch/followup 等待期间同一 stdio 连接上的 status/ping 立即响应
    with concurrent.futures.ThreadPoolExecutor(max_workers=8, thread_name_prefix="mcp-worker") as pool:
        for raw in sys.stdin:
            line = raw.strip()
            if not line:
                continue
            try:
                req = json.loads(line)
            except json.JSONDecodeError as exc:
                _emit_json({"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": f"Parse error: {exc}"}})
                continue
            method = req.get("method")
            if method == "tools/call":
                pool.submit(_dispatch_worker, req)
            else:
                _dispatch_worker(req)
    return 0


if __name__ == "__main__":
    sys.exit(main())
`,
} as const;
