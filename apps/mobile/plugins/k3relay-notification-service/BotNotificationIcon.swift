import CryptoKit
import Foundation
import UIKit

/// Renders a flat mushroom silhouette with a colored circular eye (plus cached custom uploaded
/// bot icons from the shared App Group container) for iOS Communication Notifications. Mirrors
/// packages/shared/src/botCharacters.ts.
enum BotNotificationIcon {
  private static let avatarPx: CGFloat = 192
  private static let cacheDir = "bot-icons"
  private static let botIdRegex = try? NSRegularExpression(pattern: "^[A-Za-z0-9_-]{1,40}$")
  private static let imageTagRegex = try? NSRegularExpression(pattern: "^[a-f0-9]{16}$")

  private struct BodyShade {
    let cap: UIColor
    let stem: UIColor
  }

  private static let strokeColor = hex(0x18181B)
  private static let defaultBody = BodyShade(cap: hex(0x2C2F38), stem: hex(0x1D2027))

  private static let bodyPalettes: [String: BodyShade] = [
    "gray": BodyShade(cap: hex(0xE5E7EB), stem: hex(0xCBD0D8)),
    "red": BodyShade(cap: hex(0xE04848), stem: hex(0xB83232)),
    "orange": BodyShade(cap: hex(0xEA7A38), stem: hex(0xC45B20)),
    "amber": BodyShade(cap: hex(0xE5A332), stem: hex(0xBD7F1C)),
    "yellow": BodyShade(cap: hex(0xE8C443), stem: hex(0xC29D22)),
    "lime": BodyShade(cap: hex(0x84CC36), stem: hex(0x61A11D)),
    "green": BodyShade(cap: hex(0x37BD6B), stem: hex(0x22964F)),
    "emerald": BodyShade(cap: hex(0x24B589), stem: hex(0x148D69)),
    "teal": BodyShade(cap: hex(0x22B3A8), stem: hex(0x138C83)),
    "cyan": BodyShade(cap: hex(0x2AB2D1), stem: hex(0x188CA8)),
    "sky": BodyShade(cap: hex(0x3BA0E6), stem: hex(0x227BC0)),
    "blue": BodyShade(cap: hex(0x4D85EB), stem: hex(0x3063C7)),
    "indigo": BodyShade(cap: hex(0x6973EB), stem: hex(0x4B54C7)),
    "violet": BodyShade(cap: hex(0x8D63EB), stem: hex(0x6C42C7)),
    "purple": BodyShade(cap: hex(0xAA66EB), stem: hex(0x8743C7)),
    "fuchsia": BodyShade(cap: hex(0xD45BE6), stem: hex(0xAD39BF)),
    "pink": BodyShade(cap: hex(0xE85EA0), stem: hex(0xC23B7C)),
    "rose": BodyShade(cap: hex(0xE85E54), stem: hex(0xC23C33)),
  ]

  private static let stemPath =
    "M11.3 19.6C10.7 23.3 10.4 26.2 11.4 27.9C12.2 29.1 13.9 29.6 16 29.6C18.1 29.6 19.8 29.1 20.6 27.9C21.6 26.2 21.3 23.3 20.7 19.6Z"
  private static let capPath =
    "M2.8 17.8C2.8 8.8 8.4 3.4 16 3.4C23.6 3.4 29.2 8.8 29.2 17.8C29.2 20.5 26.7 21.5 16 21.5C5.3 21.5 2.8 20.5 2.8 17.8Z"

  private static func hex(_ rgb: UInt32) -> UIColor {
    UIColor(
      red: CGFloat((rgb >> 16) & 0xFF) / 255.0,
      green: CGFloat((rgb >> 8) & 0xFF) / 255.0,
      blue: CGFloat(rgb & 0xFF) / 255.0,
      alpha: 1.0
    )
  }

  private static let colors: [String: UIColor] = [
    "gray": hex(0xA1A1AA),
    "red": hex(0xFF5C5C),
    "orange": hex(0xFF8642),
    "amber": hex(0xFFB636),
    "yellow": hex(0xFFD84D),
    "lime": hex(0x9AE63D),
    "green": hex(0x42DC7C),
    "emerald": hex(0x2DD4A0),
    "teal": hex(0x2CD4C8),
    "cyan": hex(0x38D1F2),
    "sky": hex(0x47B8FF),
    "blue": hex(0x5B9BFF),
    "indigo": hex(0x7C86FF),
    "violet": hex(0xA478FF),
    "purple": hex(0xC27AFF),
    "fuchsia": hex(0xED6BFF),
    "pink": hex(0xFF6EB4),
    "rose": hex(0xFF6E61),
  ]

  private static let defaultColorKeys: [String] = [
    "rose", "sky", "violet", "emerald", "amber", "pink", "indigo", "cyan",
    "orange", "teal", "lime", "fuchsia", "yellow", "red", "purple", "blue",
  ]

  private static func defaultColorKey(for botId: String) -> String {
    var hash: UInt32 = 2166136261
    for unit in botId.utf16 {
      hash ^= UInt32(unit)
      hash = hash &* 16777619
    }
    return defaultColorKeys[Int(hash % UInt32(defaultColorKeys.count))]
  }

  private static func parseHexColor(_ value: String?) -> UIColor? {
    guard let value, value.count == 7, value.hasPrefix("#"),
      let rgb = UInt32(value.dropFirst(), radix: 16)
    else { return nil }
    return hex(rgb)
  }

  private static func darkenColor(_ color: UIColor, ratio: CGFloat = 0.16) -> UIColor {
    var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
    color.getRed(&r, green: &g, blue: &b, alpha: &a)
    let scale = 1 - ratio
    return UIColor(red: r * scale, green: g * scale, blue: b * scale, alpha: 1)
  }

  private static func luminance(_ color: UIColor) -> CGFloat {
    var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
    color.getRed(&r, green: &g, blue: &b, alpha: &a)
    return (0.299 * r + 0.587 * g + 0.114 * b) * 255
  }

  private static func colorDistance(_ lhs: UIColor, _ rhs: UIColor) -> CGFloat {
    var lr: CGFloat = 0, lg: CGFloat = 0, lb: CGFloat = 0, la: CGFloat = 0
    var rr: CGFloat = 0, rg: CGFloat = 0, rb: CGFloat = 0, ra: CGFloat = 0
    lhs.getRed(&lr, green: &lg, blue: &lb, alpha: &la)
    rhs.getRed(&rr, green: &rg, blue: &rb, alpha: &ra)
    let dr = (lr - rr) * 255
    let dg = (lg - rg) * 255
    let db = (lb - rb) * 255
    return sqrt(dr * dr + dg * dg + db * db)
  }

  private static func resolveColorKey(for bot: K3RelayBot) -> String {
    if let color = bot.color, colors[color] != nil {
      return color
    }
    return defaultColorKey(for: bot.id)
  }

  private static func cachedIconData(environmentId: String, botId: String, imageTag: String) -> Data? {
    guard !environmentId.isEmpty,
      let regex = botIdRegex,
      regex.firstMatch(in: botId, range: NSRange(botId.startIndex..., in: botId)) != nil,
      let tagRegex = imageTagRegex,
      tagRegex.firstMatch(in: imageTag, range: NSRange(imageTag.startIndex..., in: imageTag)) != nil,
      let group = Bundle.main.object(forInfoDictionaryKey: "K3RelayAppGroup") as? String,
      !group.isEmpty,
      let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
    else { return nil }
    let digest = SHA256.hash(data: Data(environmentId.utf8))
    let envHash = digest.prefix(12).map { String(format: "%02x", $0) }.joined()
    let fileUrl = container
      .appendingPathComponent(cacheDir, isDirectory: true)
      .appendingPathComponent("\(envHash)_\(botId)_\(imageTag).png")
    return try? Data(contentsOf: fileUrl)
  }

  static func renderPngData(environmentId: String, bot: K3RelayBot) -> Data? {
    let hasExplicitTextIcon =
      (bot.emoji?.isEmpty == false) || (bot.monogram?.isEmpty == false)
    if !hasExplicitTextIcon,
      let imageTag = bot.imageTag, !imageTag.isEmpty,
      let cached = cachedIconData(environmentId: environmentId, botId: bot.id, imageTag: imageTag),
      !cached.isEmpty
    {
      return cached
    }
    let eyeKey = resolveColorKey(for: bot)
    let customEye = parseHexColor(bot.eyeColor)
    let accent = customEye ?? colors[eyeKey] ?? colors["rose"]!
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = false
    let renderer = UIGraphicsImageRenderer(size: CGSize(width: avatarPx, height: avatarPx), format: format)
    let image = renderer.image { ctx in
      let cg = ctx.cgContext
      if let emoji = bot.emoji, !emoji.isEmpty {
        drawFlatBackdrop(cg, color: accent)
        drawCenteredText(emoji, font: .systemFont(ofSize: avatarPx * 0.54), color: .black)
      } else if let monogram = bot.monogram, !monogram.isEmpty {
        let rect = CGRect(x: 0, y: 0, width: avatarPx, height: avatarPx)
        cg.setFillColor(accent.cgColor)
        cg.fillEllipse(in: rect)
        let label = String(monogram.trimmingCharacters(in: .whitespacesAndNewlines).prefix(3))
        let fontSize: CGFloat = label.count <= 1 ? avatarPx * 0.52 : (label.count == 2 ? avatarPx * 0.42 : avatarPx * 0.34)
        drawCenteredText(label, font: .boldSystemFont(ofSize: fontSize), color: .white)
      } else {
        let customBody = parseHexColor(bot.bodyColor)
        let bodyKey = customBody == nil ? bot.bodyColor.flatMap { bodyPalettes[$0] != nil ? $0 : nil } : nil
        let body: BodyShade
        if let customBody {
          body = BodyShade(cap: customBody, stem: darkenColor(customBody))
        } else if let bodyKey, let found = bodyPalettes[bodyKey] {
          body = found
        } else {
          body = defaultBody
        }
        let eyeColor: UIColor
        if let customEye {
          eyeColor = customEye
        } else if bodyKey == eyeKey {
          eyeColor = .white
        } else {
          eyeColor = colors[eyeKey] ?? colors["rose"]!
        }
        let eyeStrokeColor: UIColor? =
          colorDistance(eyeColor, body.cap) < 55
          ? (luminance(body.cap) < 128 ? .white : strokeColor)
          : nil
        let isLightBody = luminance(body.cap) > 210
        drawFlatBackdrop(cg, color: accent, factor: isLightBody ? 0.24 : 0.16)
        drawMushroom(cg, body: body, eyeColor: eyeColor, eyeStrokeColor: eyeStrokeColor)
      }
    }
    return image.pngData()
  }

  private static func pastelTint(_ color: UIColor, factor: CGFloat = 0.16) -> UIColor {
    var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
    color.getRed(&r, green: &g, blue: &b, alpha: &a)
    let inv = 1 - factor
    return UIColor(red: r * factor + inv, green: g * factor + inv, blue: b * factor + inv, alpha: 1)
  }

  private static func drawFlatBackdrop(_ cg: CGContext, color: UIColor, factor: CGFloat = 0.16) {
    let rect = CGRect(x: 0, y: 0, width: avatarPx, height: avatarPx)
    let fill = luminance(color) > 235 ? hex(0xE4E4E7) : pastelTint(color, factor: factor)
    cg.setFillColor(fill.cgColor)
    cg.fillEllipse(in: rect)
  }

  private static func drawCenteredText(_ text: String, font: UIFont, color: UIColor) {
    let attrs: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: color]
    let size = (text as NSString).size(withAttributes: attrs)
    let origin = CGPoint(x: (avatarPx - size.width) / 2, y: (avatarPx - size.height) / 2)
    (text as NSString).draw(at: origin, withAttributes: attrs)
  }

  private static func drawMushroom(
    _ cg: CGContext,
    body: BodyShade,
    eyeColor: UIColor,
    eyeStrokeColor: UIColor? = nil
  ) {
    let inset = avatarPx * 0.13
    let scale = (avatarPx - inset * 2) / 32.0
    cg.saveGState()
    cg.translateBy(x: inset, y: inset)
    cg.scaleBy(x: scale, y: scale)

    cg.setFillColor(body.stem.cgColor)
    cg.addPath(parseSvgPath(stemPath))
    cg.fillPath()

    cg.setFillColor(body.cap.cgColor)
    cg.addPath(parseSvgPath(capPath))
    cg.fillPath()

    let eyeRect = CGRect(x: 12, y: 9.6, width: 8, height: 8)
    cg.setFillColor(eyeColor.cgColor)
    cg.fillEllipse(in: eyeRect)
    if let eyeStrokeColor {
      cg.setStrokeColor(eyeStrokeColor.cgColor)
      cg.setLineWidth(1.25)
      cg.strokeEllipse(in: eyeRect)
    }

    cg.restoreGState()
  }

  private static func parseSvgPath(_ d: String) -> CGPath {
    let path = CGMutablePath()
    guard let regex = try? NSRegularExpression(pattern: "[MLHVCZ]|-?\\d*\\.\\d+|-?\\d+") else {
      return path
    }
    let ns = d as NSString
    let tokens = regex.matches(in: d, range: NSRange(location: 0, length: ns.length))
      .map { ns.substring(with: $0.range) }
    var index = 0
    var cmd: Character = " "
    var curX: CGFloat = 0
    var curY: CGFloat = 0
    func nextFloat() -> CGFloat {
      guard index < tokens.count else { return 0 }
      let value = CGFloat(Double(tokens[index]) ?? 0)
      index += 1
      return value
    }

    while index < tokens.count {
      let tok = tokens[index]
      if tok.count == 1, let first = tok.first, first.isLetter {
        cmd = first
        index += 1
        if cmd == "Z" {
          path.closeSubpath()
          continue
        }
      }
      switch cmd {
      case "M":
        curX = nextFloat()
        curY = nextFloat()
        path.move(to: CGPoint(x: curX, y: curY))
        cmd = "L"
      case "L":
        curX = nextFloat()
        curY = nextFloat()
        path.addLine(to: CGPoint(x: curX, y: curY))
      case "H":
        curX = nextFloat()
        path.addLine(to: CGPoint(x: curX, y: curY))
      case "V":
        curY = nextFloat()
        path.addLine(to: CGPoint(x: curX, y: curY))
      case "C":
        let x1 = nextFloat(), y1 = nextFloat()
        let x2 = nextFloat(), y2 = nextFloat()
        curX = nextFloat()
        curY = nextFloat()
        path.addCurve(
          to: CGPoint(x: curX, y: curY),
          control1: CGPoint(x: x1, y: y1),
          control2: CGPoint(x: x2, y: y2)
        )
      default:
        index += 1
      }
    }
    return path
  }
}
