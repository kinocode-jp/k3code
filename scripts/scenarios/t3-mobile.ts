// `test` for phone scenarios, iOS and Android: e2e's mobile test plus `t3`, which seeds state like
// the web one and opens the dev client paired with the scenario's server.
import { test as base } from "@e2e-dev/mobile";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { ANDROID, ANDROID_T3_HOME, APP_DIR, MOBILE, MOBILE_T3_HOME } from "../e2e.config.ts";
import { run, ScenarioError } from "./shell.ts";
import { makeState, runPromise, type T3State } from "./t3.ts";

const APP_ID = "jp.kinocode.k3code.dev";
const SCHEME = "k3code-dev";

export interface MobileT3 extends T3State {
  /**
   * Loads the dev client from Metro and pairs it, installing the iOS build when it is missing.
   * `target` is a link path inside the app, such as `settings/bots`, opened once it is paired.
   */
  readonly open: (target?: string) => Promise<void>;
  /** Opens a link path in the app already loaded by `open`, without loading the app again. */
  readonly go: (target: string) => Promise<void>;
  /** The server this scenario's phone talks to, as this machine reaches it, and its home. */
  readonly server: { readonly origin: string; readonly home: string };
}

/** What differs per platform: where the app's server and Metro are, and which home holds state. */
const PLATFORMS = {
  ios: { ...MOBILE, home: MOBILE_T3_HOME },
  android: { ...ANDROID, home: ANDROID_T3_HOME },
} as const;

const decodePrepared = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ fingerprint: Schema.String })),
);

/** The dev client built for this checkout's native code, from the shared cache. */
const devClientPath = Effect.gen(function* () {
  const path = yield* Path.Path;
  const prepared = yield* run(
    yield* HostProcess.ExecutablePath,
    ["scripts/mobile-native-client.ts", "ensure", "ios", "--prepare"],
    { cwd: APP_DIR },
  );
  const { fingerprint } = yield* decodePrepared(prepared.stdout.trim().split("\n").at(-1) ?? "");
  return path.join(
    yield* HostProcess.HomeDirectory,
    ".cache/t3code/native-clients/artifacts/ios/development",
    fingerprint,
    "K3CodeDev.app",
  );
});

/**
 * Starts an Android device's app from nothing: a leased iOS device is wiped when it returns to
 * the pool, but an emulator or phone keeps the environments and settings of the last run.
 */
const resetAndroidApp = Effect.fn("scenario.resetAndroidApp")(function* (serial: string) {
  const env = yield* HostProcess.Environment;
  const path = yield* Path.Path;
  const sdk = env.ANDROID_HOME ?? env.ANDROID_SDK_ROOT;
  const adb = sdk === undefined ? "adb" : path.join(sdk, "platform-tools", "adb");
  yield* run(adb, ["-s", serial, "shell", "pm", "clear", APP_ID]);
});

const androidApk = Effect.gen(function* () {
  return (yield* HostProcess.Environment).T3_SCENARIO_ANDROID_APK;
});

// A leased device is wiped when it returns to the pool, so one install and pairing last the run.
const installed = { ios: false, android: false };
const paired = { ios: false, android: false };

export const test = base.extend<{ t3: MobileT3 }>({
  t3: async ({ device, screen }, use) => {
    const { platform, deviceId } = device.unstable_raw;
    const { home, host, serverPort, metroPort } = PLATFORMS[platform];
    const { state, cli, cleanup } = makeState(home, { K3CODE_PORT: String(serverPort) });
    const pairingUrl = Effect.gen(function* () {
      const origin = `http://${host}:${serverPort}`;
      const pairing = ["auth", "pairing", "create", "--ttl", "15m", "--label", "scenario"];
      const created = yield* cli([...pairing, "--base-url", origin]);
      const url = /Pair URL:\s*(\S+)/.exec(`${created.stdout}
${created.stderr}`)?.[1];
      return url ?? (yield* new ScenarioError({ message: "The server printed no pairing URL." }));
    });
    await use({
      ...state,
      server: { origin: `http://127.0.0.1:${serverPort}`, home },
      go: (target) => device.openLink(`${SCHEME}://${target}`, { app: APP_ID }),
      open: async (target) => {
        if (!installed[platform]) {
          if (platform === "ios") await device.installApp(await runPromise(devClientPath));
          else {
            // The Android dev client takes over an hour to build, so one already on the device is used.
            const apk = await runPromise(androidApk);
            if (apk !== undefined) await device.installApp(apk);
            await runPromise(resetAndroidApp(deviceId));
          }
          installed[platform] = true;
        }
        // iOS asks before a link opens another app.
        const openLink = async (url: string) => {
          await device.openLink(url, { app: APP_ID });
          if (platform === "ios") await device.alert("accept").catch(() => {});
        };
        // Loading the app again on an Android device often stalls while it downloads the bundle,
        // and the app of the last scenario is paired and usable, so only the first scenario loads it.
        if (platform === "android" && paired[platform]) {
          if (target !== undefined) await openLink(`${SCHEME}://${target}`);
          return;
        }
        const metro = encodeURIComponent(`http://${host}:${metroPort}`);
        await openLink(
          `${SCHEME}://expo-development-client/?url=${metro}&disableOnboarding=1&disableFab=1&disableAutoLaunch=1`,
        );
        // The first load bundles the app; the pairing link only works once it is on screen.
        if (!paired[platform]) {
          // The phone app starts in K3's default language, Japanese, and a scenario cannot switch it.
          const addEnvironment = platform === "ios" ? "Add environment" : "環境を追加";
          await expect(screen.getByRole("button", addEnvironment).first()).toBeVisible({
            timeout: 240_000,
          });
          const query = new URLSearchParams({
            pairingUrl: await runPromise(pairingUrl),
            autoConnect: "1",
          });
          await openLink(`${SCHEME}://connections/new?${query.toString()}`);
          paired[platform] = true;
        }
        if (target !== undefined) await openLink(`${SCHEME}://${target}`);
      },
    });
    await runPromise(cleanup);
  },
});

/** Test option for an iOS scenario: the web target skips it, and no device is leased for it. */
export const IOS = { platforms: ["ios"] } as const;

/** Test option for an Android scenario. */
export const ANDROID_ONLY = { platforms: ["android"] } as const;

/** Test option for a scenario that runs on both phones' apps, which share their screens. */
export const PHONE = { platforms: ["ios", "android"] } as const;
