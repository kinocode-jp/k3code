package expo.modules.t3nativecontrols

import java.io.File

internal object T3NativeCrashLog {
  const val FILE_NAME = "k3-native-crash-log.ndjson"
  private const val MAX_RECORDS = 10
  private const val MAX_FRAMES = 20
  private const val STARTUP_RECOVERY_WINDOW_MS = 12_000L

  fun shouldRethrowHostException(
    useDeveloperSupport: Boolean,
    updatesActive: Boolean,
    elapsedSinceStartMs: Long
  ): Boolean =
    !useDeveloperSupport && !(updatesActive && elapsedSinceStartMs <= STARTUP_RECOVERY_WINDOW_MS)

  fun formatRecordJson(
    throwable: Throwable,
    timestampMs: Long = System.currentTimeMillis()
  ): String {
    val className = throwable.javaClass.simpleName.ifBlank { throwable.javaClass.name }
    val message = throwable.message?.trim().orEmpty()
    val description = if (message.isNotEmpty()) "$className: $message" else className
    val frames = throwable.stackTrace.take(MAX_FRAMES).map { element ->
      val location = when {
        element.fileName != null && element.lineNumber >= 0 ->
          "${element.fileName}:${element.lineNumber}"
        element.fileName != null -> element.fileName
        else -> "native"
      }
      "${element.className.substringAfterLast('.')}.${element.methodName} ($location)"
    }
    val stack = throwable.stackTraceToString().trim()
    val detail = if (stack.isNotEmpty()) {
      "[native-host] $description\n$stack"
    } else {
      "[native-host] $description"
    }

    val framesJson = frames.joinToString(prefix = "[", postfix = "]") { quoteJson(it) }
    return buildString {
      append('{')
      append("\"timestamp\":").append(timestampMs).append(',')
      append("\"description\":").append(quoteJson(description)).append(',')
      append("\"frames\":").append(framesJson).append(',')
      append("\"detail\":").append(quoteJson(detail))
      append('}')
    }
  }

  @Synchronized
  fun appendRecord(
    directory: File,
    throwable: Throwable,
    timestampMs: Long = System.currentTimeMillis()
  ) {
    try {
      if (!directory.exists()) directory.mkdirs()
      val file = File(directory, FILE_NAME)
      val existingLines = if (file.isFile) {
        file.readLines(Charsets.UTF_8).filter { it.isNotBlank() }
      } else {
        emptyList()
      }
      val nextLines = (
        existingLines.takeLast(MAX_RECORDS - 1) +
          formatRecordJson(throwable, timestampMs)
        )
      file.writeText(nextLines.joinToString(separator = "\n", postfix = "\n"), Charsets.UTF_8)
    } catch (_: Throwable) {
      // Never block crash propagation if disk logging fails.
    }
  }

  private fun quoteJson(value: String): String = buildString(value.length + 2) {
    append('"')
    for (ch in value) {
      when (ch) {
        '"' -> append("\\\"")
        '\\' -> append("\\\\")
        '\b' -> append("\\b")
        '\u000C' -> append("\\f")
        '\n' -> append("\\n")
        '\r' -> append("\\r")
        '\t' -> append("\\t")
        else -> {
          if (ch.code < 0x20) {
            append("\\u%04x".format(ch.code))
          } else {
            append(ch)
          }
        }
      }
    }
    append('"')
  }
}
