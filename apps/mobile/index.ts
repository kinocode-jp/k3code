// Must stay first: the render counter and behavior probe wrap the DevTools hook before any React commit.
import "./src/features/development/render-counter-entry";
import "./src/features/development/behavior-probe-entry";
import "./src/i18n/intl-polyfills";
// Hermes has no globalThis.crypto; the relay pairing needs getRandomValues before anything runs.
import "./src/lib/webCryptoPolyfill";
import "./src/features/files/text-decoder-polyfill";
import "./src/i18n/initializeI18n";
// Pin the splash screen and start storage/connection startup before evaluating App's UI graph.
import { waitForEarlyStartup } from "./src/startup";
import { registerRootComponent } from "expo";
import { createElement, useEffect, useState, type ComponentType } from "react";
import { AppRegistry, AppState, LogBox, Platform } from "react-native";

if (Platform.OS === "android") {
  AppRegistry.registerHeadlessTask("K3NotificationReply", () => async () => {
    const { flushNotificationReplies } =
      require("./src/features/agent-awareness/notificationReply") as typeof import("./src/features/agent-awareness/notificationReply");
    await flushNotificationReplies();
  });
}

if (process.env.EXPO_PUBLIC_SHOWCASE === "1") {
  LogBox.ignoreAllLogs();
}

let loadedApp: ComponentType | null = null;
let loadAppPromise: Promise<ComponentType> | null = null;

function loadApp(): ComponentType {
  if (loadedApp !== null) return loadedApp;
  require("react-native-gesture-handler");
  const { featureFlags } = require("react-native-screens") as typeof import("react-native-screens");
  // Enables iOS FormSheet sizing for nested native stacks in non-fitToContents sheets.
  featureFlags.experiment.synchronousScreenUpdatesEnabled = true;
  loadedApp = (require("./src/App") as typeof import("./src/App")).default;
  return loadedApp;
}

function startAppLoad(): Promise<ComponentType> {
  loadAppPromise ??= waitForEarlyStartup().then(loadApp);
  return loadAppPromise;
}

// Android の通知返信だけで起動した場合、画面の初期化は LaunchRoot が開くまで待つ。
if (Platform.OS !== "android" || AppState.currentState === "active") {
  void startAppLoad();
}

function LaunchRoot() {
  const [App, setApp] = useState<ComponentType | null>(() => loadedApp);
  useEffect(() => {
    if (App !== null) return;
    let active = true;
    void startAppLoad().then((resolved) => {
      if (active) setApp(() => resolved);
    });
    return () => {
      active = false;
    };
  }, [App]);
  return App === null ? null : createElement(App);
}

registerRootComponent(LaunchRoot);
