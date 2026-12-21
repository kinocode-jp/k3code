package expo.modules.t3nativecontrols

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.SystemClock
import android.util.Log
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactNativeHostHandler

class T3NativeControlsPackage : Package {
  override fun createReactNativeHostHandlers(context: Context): List<ReactNativeHostHandler> {
    val appContext = context.applicationContext ?: context
    val createdAtMs = SystemClock.elapsedRealtime()

    val handler = object : ReactNativeHostHandler {
      // Expo's UpdatesPackage has priority 10 and runs first. When expo-updates is disabled
      // (release APKs) or past its 10s startup window, its handler is a no-op and
      // ReactHostImpl.handleHostException then calls destroy(), leaving a blank Activity.
      override fun onReactInstanceException(useDeveloperSupport: Boolean, exception: Exception) {
        if (useDeveloperSupport) return
        T3NativeCrashLog.appendRecord(appContext.filesDir, exception)
        Log.e(TAG, "Unhandled ReactHost exception recorded", exception)
        val elapsedMs = SystemClock.elapsedRealtime() - createdAtMs
        if (T3NativeCrashLog.shouldRethrowHostException(
            useDeveloperSupport = false,
            updatesActive = isExpoUpdatesConfigured(appContext),
            elapsedSinceStartMs = elapsedMs,
          )
        ) {
          throw exception
        }
      }
    }

    return listOf(handler)
  }

  @Suppress("DEPRECATION")
  private fun isExpoUpdatesConfigured(context: Context): Boolean = try {
    val appInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      context.packageManager.getApplicationInfo(
        context.packageName,
        PackageManager.ApplicationInfoFlags.of(PackageManager.GET_META_DATA.toLong()),
      )
    } else {
      context.packageManager.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA)
    }
    val metaData = appInfo.metaData
    metaData?.getBoolean("expo.modules.updates.ENABLED", false) == true &&
      !metaData.getString("expo.modules.updates.EXPO_UPDATE_URL").isNullOrBlank()
  } catch (_: Throwable) {
    false
  }

  companion object {
    private const val TAG = "T3NativeCrashLog"
  }
}
