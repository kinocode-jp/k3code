# Mobile development lifecycle

## Hot reload and native module traps

- **HMR boundary.** The [connection runtime HMR wrapper](../../apps/mobile/src/lib/hot-swappable-atom-runtime.ts)
  swaps the Effect layer through a writable atom rather than resetting the shared atom registry;
  resetting the registry drops listeners on mounted consumers that Metro will not rerender.
- **Registry-scoped supervisors.** Environment supervisor scopes are children of the registry scope
  so interrupted startup or runtime replacement closes late arrivals instead of leaking sockets.
- **Native module `file:` copies.** Modules under `apps/mobile/modules/` are `file:` dependencies
  that pnpm copies into its virtual store. Gradle and CocoaPods compile the worktree directly, but
  Metro bundles the pnpm copy—run `vp i` after editing a local module's TypeScript or changes will
  not appear on device.

- **Android on Windows.** The SDK's `cmake/3.22.1/bin/ninja.exe` (1.10.2) fails the last native
  step with `build.ninja still dirty after 100 tries` once paths pass the long-path limit, even with
  long paths enabled. Replace it with ninja 1.12 or newer. The first dev-client build takes over an
  hour; after it, the emulator, `vp run dev:client` and `agent-device` are enough, and the app
  reaches a server on the host at `http://10.0.2.2:<port>`. `vp run scenarios:android` runs
  scenarios on that emulator; see [Scenarios](./15_testing.md#scenarios).

## K3: スマホでの確認は Metro だけで行う

スマホのアプリの確認は、すでに入っている開発版（K3 Code Dev、`jp.kinocode.k3code.dev`）に、開発機の
Metro から画面のコードを配って行う。確認のために APK は作らない（release ビルドは 50 分近くかかり、
開発機のメモリも圧迫する）。ネイティブの変更（`apps/mobile/modules/`、`app.config.ts` のプラグインなど）が
あって作り直しが必要なときは、先に相談する。

- **つながり方。** スマホ → Tailscale serve の `https://<tailnet-host>:8081` → 中継 `127.0.0.1:18081` →
  Metro `127.0.0.1:8082`。中継は、bundle の要求の `Accept` から `multipart/mixed` を外し、gzip した 1 本の JS
  （約 10 MB）で返させる。そのままだと 50 MB の multipart になり、5G や Tailscale 越しでは止まる。中継の
  スクリプトはリポジトリに入れていない（開発機の手元にある）。
- **Metro の起動。** `apps/mobile` で
  `APP_VARIANT=development EXPO_PACKAGER_PROXY_URL=https://<tailnet-host>:8081 vp exec expo start --dev-client --scheme k3code-dev --lan --port 8082`。
  `curl http://127.0.0.1:8082/status` が `packager-status:running` を返せば動いている。
- **更新。** スマホで 3 本指で長押しして、開発用メニューの「Reload」を押す。
- **落ちる罠。** Metro は `apps/mobile/android` も見張っている。Metro を動かしたまま `android/app/build` を
  移したり消したりすると、`TreeFS: Failed to make parent directory entry` で落ちる。落ちていると Reload
  しても古いままなので、ビルドの成果物を動かしたあとは Metro が生きているかを確かめる。

## Measuring renders

[`render-counter.ts`](../../apps/mobile/src/features/development/render-counter.ts) loads only when
`__DEV__` and `EXPO_PUBLIC_T3_RENDER_COUNTER=1` (stripped from release builds).
[`measure-renders.mts`](../../apps/mobile/scripts/measure-renders.mts) drives measurements through
Metro's Hermes inspector proxy (works on iOS and Android without `simctl` or `adb`). Pass the LAN
URL Metro advertises as `--metro`:

```bash
EXPO_PUBLIC_T3_RENDER_COUNTER=1 vp run dev:client   # in apps/mobile, then pair the app
node apps/server/src/bin.ts auth session issue --base-dir <base-dir> --token-only
node apps/mobile/scripts/measure-renders.mts --server <server-origin> --token <token> \
  --metro http://<metro-lan-host>:8081 --project-root <scratch-dir>
```

Compare before and after on the same base and device using the median of three runs.

## React Compiler

Expo enables the compiler through `experiments.reactCompiler` in `app.config.ts` (not
`babel.config.js`), and release builds ship unmemoized bailouts silently (`panicThreshold: "NONE"`).
[`reactCompilerCoverage.test.ts`](../../apps/mobile/src/reactCompilerCoverage.test.ts) enforces
compilation across source files and fails on new bailouts or stale entries in `KNOWN_BAILOUTS`. When
fixing a listed file, remove its entry and manual `useMemo`/`useCallback`/`memo` in the same change
(see [Web UI](./10_web-ui.md#react-compiler) for common rewrites).
