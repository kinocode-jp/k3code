package expo.modules.t3nativecontrols

import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class T3NativeCrashLogTest {
  @Test
  fun formatsEscapedJsonLineWithFramesAndDetail() {
    val error = IllegalStateException("line1\n\"quoted\"\\slash")
    val json = T3NativeCrashLog.formatRecordJson(error, timestampMs = 1_700_000_000_000L)

    assertFalse(json.contains('\n'))
    assertTrue(json.contains("\"timestamp\":1700000000000"))
    assertTrue(
      json.contains("\"description\":\"IllegalStateException: line1\\n\\\"quoted\\\"\\\\slash\"")
    )
    assertTrue(json.contains("\"frames\":["))
    assertTrue(json.contains("[native-host] IllegalStateException"))
  }

  @Test
  fun appendsNdjsonRecordsAndTrimsToLatestTen() {
    val dir = Files.createTempDirectory("t3-native-crash-log").toFile()
    try {
      repeat(12) { index ->
        T3NativeCrashLog.appendRecord(
          dir,
          RuntimeException("crash-$index"),
          timestampMs = 1_700_000_000_000L + index,
        )
      }
      val lines = dir.resolve(T3NativeCrashLog.FILE_NAME).readLines(Charsets.UTF_8)
      assertEquals(10, lines.size)
      assertTrue(lines.first().contains("crash-2"))
      assertTrue(lines.last().contains("crash-11"))
    } finally {
      dir.deleteRecursively()
    }
  }

  @Test
  fun decidesWhetherToRethrowBasedOnBuildAndStartupWindow() {
    assertFalse(
      T3NativeCrashLog.shouldRethrowHostException(
        useDeveloperSupport = true,
        updatesActive = false,
        elapsedSinceStartMs = 60_000L,
      ),
    )
    assertTrue(
      T3NativeCrashLog.shouldRethrowHostException(
        useDeveloperSupport = false,
        updatesActive = false,
        elapsedSinceStartMs = 1_000L,
      ),
    )
    assertFalse(
      T3NativeCrashLog.shouldRethrowHostException(
        useDeveloperSupport = false,
        updatesActive = true,
        elapsedSinceStartMs = 5_000L,
      ),
    )
    assertTrue(
      T3NativeCrashLog.shouldRethrowHostException(
        useDeveloperSupport = false,
        updatesActive = true,
        elapsedSinceStartMs = 15_000L,
      ),
    )
  }
}
