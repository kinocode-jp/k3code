package expo.modules.t3agentnotifications

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Rect
import android.graphics.Typeface
import android.util.Base64
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import java.text.BreakIterator
import kotlin.math.min

/**
 * Renders a flat mushroom silhouette with a colored circular eye (plus cached user-uploaded
 * custom bot images) for Android bot notifications. Mirrors packages/shared/src/botCharacters.ts.
 */
internal object BotNotificationIcon {
  private const val AVATAR_PX = 192
  private const val MAX_DECODE_DIMENSION = 8192
  private const val CACHE_DIR = "bot-icons"
  private const val MAX_CUSTOM_ICON_BYTES = 512 * 1024
  private val BOT_ID_PATTERN = Regex("^[A-Za-z0-9_-]{1,40}$")
  private val IMAGE_TAG_PATTERN = Regex("^[a-f0-9]{16}$")

  private val HEX_COLOR_PATTERN = Regex("^#[0-9a-fA-F]{6}$")

  private data class BodyShade(val cap: Int, val stem: Int)

  private const val STROKE_COLOR = 0xFF18181B.toInt()

  private val DEFAULT_BODY = BodyShade(
    cap = 0xFF2C2F38.toInt(),
    stem = 0xFF1D2027.toInt(),
  )

  private val BODY_PALETTES: Map<String, BodyShade> = mapOf(
    "gray" to BodyShade(0xFFE5E7EB.toInt(), 0xFFCBD0D8.toInt()),
    "red" to BodyShade(0xFFE04848.toInt(), 0xFFB83232.toInt()),
    "orange" to BodyShade(0xFFEA7A38.toInt(), 0xFFC45B20.toInt()),
    "amber" to BodyShade(0xFFE5A332.toInt(), 0xFFBD7F1C.toInt()),
    "yellow" to BodyShade(0xFFE8C443.toInt(), 0xFFC29D22.toInt()),
    "lime" to BodyShade(0xFF84CC36.toInt(), 0xFF61A11D.toInt()),
    "green" to BodyShade(0xFF37BD6B.toInt(), 0xFF22964F.toInt()),
    "emerald" to BodyShade(0xFF24B589.toInt(), 0xFF148D69.toInt()),
    "teal" to BodyShade(0xFF22B3A8.toInt(), 0xFF138C83.toInt()),
    "cyan" to BodyShade(0xFF2AB2D1.toInt(), 0xFF188CA8.toInt()),
    "sky" to BodyShade(0xFF3BA0E6.toInt(), 0xFF227BC0.toInt()),
    "blue" to BodyShade(0xFF4D85EB.toInt(), 0xFF3063C7.toInt()),
    "indigo" to BodyShade(0xFF6973EB.toInt(), 0xFF4B54C7.toInt()),
    "violet" to BodyShade(0xFF8D63EB.toInt(), 0xFF6C42C7.toInt()),
    "purple" to BodyShade(0xFFAA66EB.toInt(), 0xFF8743C7.toInt()),
    "fuchsia" to BodyShade(0xFFD45BE6.toInt(), 0xFFAD39BF.toInt()),
    "pink" to BodyShade(0xFFE85EA0.toInt(), 0xFFC23B7C.toInt()),
    "rose" to BodyShade(0xFFE85E54.toInt(), 0xFFC23C33.toInt()),
  )

  private const val STEM_PATH =
    "M11.3 19.6C10.7 23.3 10.4 26.2 11.4 27.9C12.2 29.1 13.9 29.6 16 29.6" +
      "C18.1 29.6 19.8 29.1 20.6 27.9C21.6 26.2 21.3 23.3 20.7 19.6Z"
  private const val CAP_PATH =
    "M2.8 17.8C2.8 8.8 8.4 3.4 16 3.4C23.6 3.4 29.2 8.8 29.2 17.8" +
      "C29.2 20.5 26.7 21.5 16 21.5C5.3 21.5 2.8 20.5 2.8 17.8Z"

  private val COLORS: Map<String, Int> = mapOf(
    "gray" to 0xFFA1A1AA.toInt(),
    "red" to 0xFFFF5C5C.toInt(),
    "orange" to 0xFFFF8642.toInt(),
    "amber" to 0xFFFFB636.toInt(),
    "yellow" to 0xFFFFD84D.toInt(),
    "lime" to 0xFF9AE63D.toInt(),
    "green" to 0xFF42DC7C.toInt(),
    "emerald" to 0xFF2DD4A0.toInt(),
    "teal" to 0xFF2CD4C8.toInt(),
    "cyan" to 0xFF38D1F2.toInt(),
    "sky" to 0xFF47B8FF.toInt(),
    "blue" to 0xFF5B9BFF.toInt(),
    "indigo" to 0xFF7C86FF.toInt(),
    "violet" to 0xFFA478FF.toInt(),
    "purple" to 0xFFC27AFF.toInt(),
    "fuchsia" to 0xFFED6BFF.toInt(),
    "pink" to 0xFFFF6EB4.toInt(),
    "rose" to 0xFFFF6E61.toInt(),
  )

  private val DEFAULT_COLOR_KEYS: List<String> = listOf(
    "rose", "sky", "violet", "emerald", "amber", "pink", "indigo", "cyan",
    "orange", "teal", "lime", "fuchsia", "yellow", "red", "purple", "blue",
  )

  private fun defaultColorKey(botId: String): String {
    var hash = 2166136261L.toInt()
    for (ch in botId) {
      hash = hash xor ch.code
      hash *= 16777619
    }
    val index = (hash.toUInt() % DEFAULT_COLOR_KEYS.size.toUInt()).toInt()
    return DEFAULT_COLOR_KEYS[index]
  }

  private fun parseHexColor(value: String?): Int? {
    if (value == null || !HEX_COLOR_PATTERN.matches(value)) return null
    return try {
      Color.parseColor(value)
    } catch (_: IllegalArgumentException) {
      null
    }
  }

  private fun darkenColor(color: Int, ratio: Float = 0.16f): Int {
    val scale = 1f - ratio
    return Color.rgb(
      (Color.red(color) * scale).toInt().coerceIn(0, 255),
      (Color.green(color) * scale).toInt().coerceIn(0, 255),
      (Color.blue(color) * scale).toInt().coerceIn(0, 255),
    )
  }

  private fun luminance(color: Int): Double =
    0.299 * Color.red(color) + 0.587 * Color.green(color) + 0.114 * Color.blue(color)

  private fun colorDistance(a: Int, b: Int): Double {
    val dr = (Color.red(a) - Color.red(b)).toDouble()
    val dg = (Color.green(a) - Color.green(b)).toDouble()
    val db = (Color.blue(a) - Color.blue(b)).toDouble()
    return kotlin.math.sqrt(dr * dr + dg * dg + db * db)
  }

  private fun resolveColorKey(bot: RelayNotify.BotInfo): String =
    bot.color?.takeIf { it in COLORS } ?: defaultColorKey(bot.id)

  private fun resolveColor(bot: RelayNotify.BotInfo): Int =
    parseHexColor(bot.eyeColor) ?: COLORS[resolveColorKey(bot)] ?: COLORS.getValue("rose")

  fun accentColor(bot: RelayNotify.BotInfo): Int = resolveColor(bot)

  @Suppress("ReturnCount", "CyclomaticComplexMethod")
  fun renderAvatar(context: Context, environmentId: String, bot: RelayNotify.BotInfo): Bitmap {
    val eyeKey = resolveColorKey(bot)
    val customEye = parseHexColor(bot.eyeColor)
    val accent = customEye ?: COLORS[eyeKey] ?: COLORS.getValue("rose")
    if (!bot.emoji.isNullOrBlank()) {
      return renderEmojiAvatar(bot.emoji, accent)
    }
    if (!bot.monogram.isNullOrBlank()) {
      return renderMonogramAvatar(bot.monogram, accent)
    }
    bot.imageTag?.let { tag ->
      loadCachedIcon(context, environmentId, bot.id, tag)?.let { return it }
    }
    val customBody = parseHexColor(bot.bodyColor)
    val bodyKey = if (customBody == null) bot.bodyColor?.takeIf { it in BODY_PALETTES } else null
    val body = when {
      customBody != null -> BodyShade(customBody, darkenColor(customBody))
      bodyKey != null -> BODY_PALETTES.getValue(bodyKey)
      else -> DEFAULT_BODY
    }
    val eyeColor = when {
      customEye != null -> customEye
      bodyKey == eyeKey -> Color.WHITE
      else -> COLORS[eyeKey] ?: COLORS.getValue("rose")
    }
    val eyeStrokeColor = if (colorDistance(eyeColor, body.cap) < 55.0) {
      if (luminance(body.cap) < 128.0) Color.WHITE else STROKE_COLOR
    } else {
      null
    }
    val isLightBody = luminance(body.cap) > 210.0
    return renderMushroomAvatar(accent, body, eyeColor, eyeStrokeColor, isLightBody)
  }

  // ── Cached custom uploaded bot icon images ──

  private fun botCachePrefix(environmentId: String, botId: String): String? {
    if (environmentId.isBlank() || !BOT_ID_PATTERN.matches(botId)) return null
    val envHash = MessageDigest.getInstance("SHA-256")
      .digest(environmentId.toByteArray())
      .take(12)
      .joinToString("") { "%02x".format(it) }
    return "${envHash}_$botId"
  }

  private fun cacheFile(
    context: Context,
    environmentId: String,
    botId: String,
    imageTag: String
  ): File? {
    val prefix = botCachePrefix(environmentId, botId)
    return if (prefix == null || !IMAGE_TAG_PATTERN.matches(imageTag)) {
      null
    } else {
      File(File(context.filesDir, CACHE_DIR), "${prefix}_$imageTag.png")
    }
  }

  private fun deleteBotCacheFiles(context: Context, prefix: String, exceptName: String? = null) {
    val dir = File(context.filesDir, CACHE_DIR)
    val files = dir.listFiles() ?: return
    val versionPrefix = "${prefix}_"
    for (file in files) {
      val name = file.name
      if (name == exceptName) continue
      if (name.startsWith(versionPrefix) && name.endsWith(".png")) {
        val tag = name.substring(versionPrefix.length, name.length - 4)
        if (IMAGE_TAG_PATTERN.matches(tag)) {
          file.delete()
        }
      }
    }
  }

  private fun decodeSampledBitmap(raw: ByteArray): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(raw, 0, raw.size, bounds)
    val width = bounds.outWidth
    val height = bounds.outHeight
    if (width !in 1..MAX_DECODE_DIMENSION || height !in 1..MAX_DECODE_DIMENSION) {
      return null
    }
    val minSide = min(width, height)
    var sampleSize = 1
    while (minSide / (sampleSize * 2) >= AVATAR_PX) {
      sampleSize *= 2
    }
    val options = BitmapFactory.Options().apply { inSampleSize = sampleSize }
    return BitmapFactory.decodeByteArray(raw, 0, raw.size, options)
  }

  @Synchronized
  @Suppress("ReturnCount")
  fun saveCachedIcon(
    context: Context,
    environmentId: String,
    botId: String,
    imageTag: String,
    imageBase64: String
  ): Boolean {
    val prefix = botCachePrefix(environmentId, botId) ?: return false
    val target = cacheFile(context, environmentId, botId, imageTag) ?: return false
    val raw = try {
      Base64.decode(imageBase64, Base64.DEFAULT)
    } catch (_: IllegalArgumentException) {
      return false
    }
    if (raw.isEmpty() || raw.size > MAX_CUSTOM_ICON_BYTES) return false
    val decoded = decodeSampledBitmap(raw) ?: return false
    val circular = cropCircular(decoded, AVATAR_PX)
    if (decoded !== circular) decoded.recycle()
    return try {
      target.parentFile?.mkdirs()
      val tmp = File(target.parentFile, "${target.name}.tmp")
      FileOutputStream(tmp).use { out ->
        circular.compress(Bitmap.CompressFormat.PNG, 100, out)
      }
      if (!tmp.renameTo(target)) {
        tmp.copyTo(target, overwrite = true)
        tmp.delete()
      }
      deleteBotCacheFiles(context, prefix, exceptName = target.name)
      true
    } catch (_: Exception) {
      false
    } finally {
      circular.recycle()
    }
  }

  @Synchronized
  fun removeCachedIcon(context: Context, environmentId: String, botId: String) {
    val prefix = botCachePrefix(environmentId, botId) ?: return
    deleteBotCacheFiles(context, prefix)
  }

  private fun loadCachedIcon(
    context: Context,
    environmentId: String,
    botId: String,
    imageTag: String
  ): Bitmap? {
    val file = cacheFile(context, environmentId, botId, imageTag)
    return if (file == null || !file.isFile) {
      null
    } else {
      try {
        BitmapFactory.decodeFile(file.absolutePath)
      } catch (_: Exception) {
        null
      }
    }
  }

  private fun cropCircular(source: Bitmap, size: Int): Bitmap {
    val out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(out)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    val radius = size / 2f
    canvas.drawCircle(radius, radius, radius, paint)
    paint.xfermode = PorterDuffXfermode(PorterDuff.Mode.SRC_IN)
    val side = min(source.width, source.height)
    val left = (source.width - side) / 2
    val top = (source.height - side) / 2
    canvas.drawBitmap(
      source,
      Rect(left, top, left + side, top + side),
      Rect(0, 0, size, size),
      paint
    )
    return out
  }

  // ── Flat mushroom rendering ──

  private fun pastelTint(color: Int, factor: Float = 0.16f): Int {
    val inv = 1f - factor
    val r = (Color.red(color) * factor + 255f * inv).toInt().coerceIn(0, 255)
    val g = (Color.green(color) * factor + 255f * inv).toInt().coerceIn(0, 255)
    val b = (Color.blue(color) * factor + 255f * inv).toInt().coerceIn(0, 255)
    return Color.rgb(r, g, b)
  }

  private fun drawFlatBackdrop(canvas: Canvas, color: Int, factor: Float = 0.16f) {
    val half = AVATAR_PX / 2f
    val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.FILL
      this.color = if (luminance(color) > 235.0) 0xFFE4E4E7.toInt() else pastelTint(color, factor)
    }
    canvas.drawCircle(half, half, half, bgPaint)
  }

  private fun renderMushroomAvatar(
    backdropColor: Int,
    body: BodyShade,
    eyeColor: Int,
    eyeStrokeColor: Int?,
    lightBody: Boolean
  ): Bitmap {
    val bitmap = Bitmap.createBitmap(AVATAR_PX, AVATAR_PX, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    drawFlatBackdrop(canvas, backdropColor, if (lightBody) 0.24f else 0.16f)

    val inset = AVATAR_PX * 0.13f
    val scale = (AVATAR_PX - inset * 2f) / 32f
    canvas.save()
    canvas.translate(inset, inset)
    canvas.scale(scale, scale)

    val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    fillPaint.color = body.stem
    canvas.drawPath(parseSvgPath(STEM_PATH), fillPaint)
    fillPaint.color = body.cap
    canvas.drawPath(parseSvgPath(CAP_PATH), fillPaint)

    fillPaint.color = eyeColor
    canvas.drawCircle(16f, 13.6f, 4f, fillPaint)
    if (eyeStrokeColor != null) {
      val eyeStrokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        color = eyeStrokeColor
        strokeWidth = 1.25f
      }
      canvas.drawCircle(16f, 13.6f, 4f, eyeStrokePaint)
    }

    canvas.restore()
    return bitmap
  }

  private fun renderEmojiAvatar(emoji: String, eyeColor: Int): Bitmap {
    val bitmap = Bitmap.createBitmap(AVATAR_PX, AVATAR_PX, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    drawFlatBackdrop(canvas, eyeColor)
    val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      textAlign = Paint.Align.CENTER
      textSize = AVATAR_PX * 0.54f
    }
    val metrics = textPaint.fontMetrics
    val baseline = AVATAR_PX / 2f - (metrics.ascent + metrics.descent) / 2f
    canvas.drawText(emoji, AVATAR_PX / 2f, baseline, textPaint)
    return bitmap
  }

  internal fun firstGraphemes(text: String, maxCount: Int): Pair<String, Int> {
    if (text.isEmpty() || maxCount <= 0) return "" to 0
    val iterator = BreakIterator.getCharacterInstance()
    iterator.setText(text)
    var end = iterator.first()
    var count = 0
    while (count < maxCount) {
      val next = iterator.next()
      if (next == BreakIterator.DONE) break
      end = next
      count += 1
    }
    return text.substring(0, end) to count
  }

  private fun renderMonogramAvatar(monogram: String, eyeColor: Int): Bitmap {
    val bitmap = Bitmap.createBitmap(AVATAR_PX, AVATAR_PX, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val half = AVATAR_PX / 2f
    val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.FILL
      color = eyeColor
    }
    canvas.drawCircle(half, half, half, bgPaint)
    val (label, count) = firstGraphemes(monogram.trim(), 3)
    val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = Color.WHITE
      typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
      textAlign = Paint.Align.CENTER
      textSize = AVATAR_PX * (
        if (count <= 1) {
          0.52f
        } else if (count == 2) {
          0.42f
        } else {
          0.34f
        }
        )
    }
    val metrics = textPaint.fontMetrics
    val baseline = half - (metrics.ascent + metrics.descent) / 2f
    canvas.drawText(label, half, baseline, textPaint)
    return bitmap
  }

  @Suppress("CyclomaticComplexMethod")
  private fun parseSvgPath(d: String): Path {
    val path = Path()
    val tokens = Regex("[MLHVCZ]|-?\\d*\\.\\d+|-?\\d+").findAll(d).map { it.value }.toList()
    var index = 0
    var cmd = ' '
    var curX = 0f
    var curY = 0f

    fun nextFloat(): Float = if (index < tokens.size) tokens[index++].toFloatOrNull() ?: 0f else 0f

    while (index < tokens.size) {
      val tok = tokens[index]
      if (tok.length == 1 && tok[0].isLetter()) {
        cmd = tok[0]
        index += 1
        if (cmd == 'Z') {
          path.close()
          continue
        }
      }
      when (cmd) {
        'M' -> {
          curX = nextFloat()
          curY = nextFloat()
          path.moveTo(curX, curY)
          cmd = 'L'
        }
        'L' -> {
          curX = nextFloat()
          curY = nextFloat()
          path.lineTo(curX, curY)
        }
        'H' -> {
          curX = nextFloat()
          path.lineTo(curX, curY)
        }
        'V' -> {
          curY = nextFloat()
          path.lineTo(curX, curY)
        }
        'C' -> {
          val x1 = nextFloat()
          val y1 = nextFloat()
          val x2 = nextFloat()
          val y2 = nextFloat()
          curX = nextFloat()
          curY = nextFloat()
          path.cubicTo(x1, y1, x2, y2, curX, curY)
        }
        else -> index += 1
      }
    }
    return path
  }
}
