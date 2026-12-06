import { describe, expect, it } from "vite-plus/test";

import withAndroidReleaseSigning from "./withAndroidReleaseSigning.cjs";

const { applyReleaseSigning } = withAndroidReleaseSigning;

// Trimmed from the app/build.gradle that `expo prebuild` generates for this app.
const BUILD_GRADLE = `android {
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            // Caution! In production, you need to generate your own keystore file.
            signingConfig signingConfigs.debug
            minifyEnabled enableMinifyInReleaseBuilds
        }
    }
}

dependencies {
    implementation("com.facebook.react:react-android")
}
`;

describe("withAndroidReleaseSigning", () => {
  it("signs release with the keystore named by the environment and keeps debug on the debug key", () => {
    const out = applyReleaseSigning(BUILD_GRADLE, { production: false });

    expect(out).toContain("System.getenv('K3CODE_ANDROID_KEYSTORE_FILE')");
    expect(out).toContain("storePassword System.getenv('K3CODE_ANDROID_KEYSTORE_PASSWORD')");
    expect(out).toContain("keyAlias System.getenv('K3CODE_ANDROID_KEY_ALIAS')");
    expect(out).toContain("keyPassword System.getenv('K3CODE_ANDROID_KEY_PASSWORD')");
    expect(out).toContain(
      "signingConfig System.getenv('K3CODE_ANDROID_KEYSTORE_FILE') ? signingConfigs.release : signingConfigs.debug",
    );
    expect(out).toMatch(/debug \{\s+signingConfig signingConfigs\.debug/);
    expect(out).toContain("storePassword 'android'");
  });

  it("never writes a keystore path or password into build.gradle", () => {
    const out = applyReleaseSigning(BUILD_GRADLE, { production: true });

    expect(out).not.toContain(".jks");
    expect(out.match(/storePassword .*/g)).toEqual([
      "storePassword 'android'",
      "storePassword System.getenv('K3CODE_ANDROID_KEYSTORE_PASSWORD')",
    ]);
  });

  it("refuses a keyless release only for the production variant", () => {
    const production = applyReleaseSigning(BUILD_GRADLE, { production: true });
    const other = applyReleaseSigning(BUILD_GRADLE, { production: false });

    expect(production).toContain("gradle.taskGraph.whenReady");
    expect(production).toContain("K3CODE_ALLOW_DEBUG_SIGNED_RELEASE");
    expect(other).not.toContain("gradle.taskGraph.whenReady");
  });

  it("is idempotent", () => {
    const once = applyReleaseSigning(BUILD_GRADLE, { production: true });

    expect(applyReleaseSigning(once, { production: true })).toBe(once);
  });

  it("fails loudly when the generated build.gradle no longer has the expected shape", () => {
    expect(() => applyReleaseSigning("android {}\n", { production: true })).toThrow(
      "could not find signingConfigs",
    );
    expect(() =>
      applyReleaseSigning(
        BUILD_GRADLE.replace(
          "signingConfig signingConfigs.debug\n            minifyEnabled",
          "minifyEnabled",
        ),
        { production: true },
      ),
    ).toThrow("could not find the release signingConfig");
  });
});
