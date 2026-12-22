const { withMainApplication } = require("expo/config-plugins");

// React Native 0.88/0.89 の Android は、表示直後に省略された View を先行確保の処理が誤って確保済みと
// 記録し、次の更新で "Unable to find parentView for tag" を投げて画面全体を破棄する。
// https://github.com/react/react-native/pull/60019 を含む版へ上げたら、このプラグインは外せる。
const LOAD_CALL = "loadReactNative(this)";
const IMPORT_ANCHOR = "import com.facebook.react.common.ReleaseLevel";
const FLAGS_PACKAGE = "com.facebook.react.internal.featureflags";

// load() が既に override を 1 回使っており、2 回目の override は例外になるため強制版を使う。
// 継承元は RN の安定版が load() で渡すフラグと同じ内容。
const OVERRIDE = `
    ReactNativeFeatureFlags.dangerouslyForceOverride(
      object : ReactNativeNewArchitectureFeatureFlagsDefaults() {
        override fun disableViewPreallocationAndroid(): Boolean = true
      },
    )`;

function insertAfter(contents, anchor, insertion) {
  const index = contents.indexOf(anchor);
  if (index === -1) {
    throw new Error(
      `withAndroidViewPreallocationDisabled: could not find "${anchor}" in MainApplication — the Expo template changed; update the plugin anchors.`,
    );
  }
  const end = index + anchor.length;
  return contents.slice(0, end) + insertion + contents.slice(end);
}

function applyViewPreallocationDisabled(contents) {
  if (contents.includes("disableViewPreallocationAndroid")) return contents;
  const withImports = insertAfter(
    contents,
    IMPORT_ANCHOR,
    `\nimport ${FLAGS_PACKAGE}.ReactNativeFeatureFlags\nimport ${FLAGS_PACKAGE}.ReactNativeNewArchitectureFeatureFlagsDefaults`,
  );
  return insertAfter(withImports, LOAD_CALL, OVERRIDE);
}

module.exports = function withAndroidViewPreallocationDisabled(config) {
  return withMainApplication(config, (nextConfig) => {
    if (nextConfig.modResults.language !== "kt") {
      throw new Error("withAndroidViewPreallocationDisabled: MainApplication must be Kotlin.");
    }
    nextConfig.modResults.contents = applyViewPreallocationDisabled(nextConfig.modResults.contents);
    return nextConfig;
  });
};
module.exports.applyViewPreallocationDisabled = applyViewPreallocationDisabled;
