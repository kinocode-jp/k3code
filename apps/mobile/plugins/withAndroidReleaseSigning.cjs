const { withAppBuildGradle } = require("expo/config-plugins");

// Prebuild signs release with the debug key; a build shipped that way cannot be updated by a real-key build.
// Gradle reads K3CODE_ANDROID_KEYSTORE_FILE / _KEYSTORE_PASSWORD / _KEY_ALIAS / _KEY_PASSWORD at build
// time. The production variant refuses to release without them (K3CODE_ALLOW_DEBUG_SIGNED_RELEASE=1 overrides).

const MARKER = "// k3code-release-signing";

const SIGNING_CONFIG = `        release {
            ${MARKER}
            def k3KeystoreFile = System.getenv('K3CODE_ANDROID_KEYSTORE_FILE')
            if (k3KeystoreFile) {
                storeFile file(k3KeystoreFile)
                storePassword System.getenv('K3CODE_ANDROID_KEYSTORE_PASSWORD')
                keyAlias System.getenv('K3CODE_ANDROID_KEY_ALIAS')
                keyPassword System.getenv('K3CODE_ANDROID_KEY_PASSWORD')
            }
        }
`;

const REFUSE_DEBUG_SIGNED_RELEASE = `
${MARKER}-guard
gradle.taskGraph.whenReady { graph ->
    def releasing = graph.allTasks.any { it.path.startsWith(':app:') && (it.name.endsWith('Release') && (it.name.startsWith('assemble') || it.name.startsWith('bundle') || it.name.startsWith('package'))) }
    if (releasing && !System.getenv('K3CODE_ANDROID_KEYSTORE_FILE') && System.getenv('K3CODE_ALLOW_DEBUG_SIGNED_RELEASE') != '1') {
        throw new GradleException('Refusing to build a production release signed with the debug key. Set K3CODE_ANDROID_KEYSTORE_FILE, K3CODE_ANDROID_KEYSTORE_PASSWORD, K3CODE_ANDROID_KEY_ALIAS and K3CODE_ANDROID_KEY_PASSWORD (or K3CODE_ALLOW_DEBUG_SIGNED_RELEASE=1 for a throwaway build).')
    }
}
`;

// Throws when build.gradle changes shape, so a new Expo template cannot silently ship the debug key.
function applyReleaseSigning(contents, { production }) {
  if (contents.includes(MARKER)) return contents;

  const signingConfigsAnchor = /(signingConfigs\s*\{\s*debug\s*\{[^}]*\}\s*)\n(\s*\})/;
  if (!signingConfigsAnchor.test(contents)) {
    throw new Error(
      "withAndroidReleaseSigning: could not find signingConfigs { debug { ... } } in app/build.gradle.",
    );
  }
  let next = contents.replace(
    signingConfigsAnchor,
    (_all, head, close) => `${head}\n${SIGNING_CONFIG}${close}`,
  );

  const releaseSigning =
    /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig signingConfigs\.debug/;
  if (!releaseSigning.test(next)) {
    throw new Error(
      "withAndroidReleaseSigning: could not find the release signingConfig in app/build.gradle.",
    );
  }
  next = next.replace(
    releaseSigning,
    (_all, head) =>
      `${head}signingConfig System.getenv('K3CODE_ANDROID_KEYSTORE_FILE') ? signingConfigs.release : signingConfigs.debug`,
  );

  if (production) next = `${next.trimEnd()}\n${REFUSE_DEBUG_SIGNED_RELEASE}`;
  return next;
}

function withAndroidReleaseSigning(config, { production } = {}) {
  return withAppBuildGradle(config, (nextConfig) => {
    if (nextConfig.modResults.language !== "groovy") {
      throw new Error("withAndroidReleaseSigning: only a Groovy app/build.gradle is supported.");
    }
    nextConfig.modResults.contents = applyReleaseSigning(nextConfig.modResults.contents, {
      production: production === true,
    });
    return nextConfig;
  });
}

module.exports = withAndroidReleaseSigning;
module.exports.applyReleaseSigning = applyReleaseSigning;
