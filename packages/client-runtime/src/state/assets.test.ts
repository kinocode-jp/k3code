import { describe, expect, it } from "@effect/vitest";
import {
  type AssetCreateUrlResult,
  type AssetResource,
  AssetWorkspaceAssetNotFoundError,
  EnvironmentId,
  K3_RELAY_IMAGE_PREVIEW_HEADER,
  ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";

import {
  AVAILABLE_CONNECTION_STATE,
  type PreparedConnection,
  K3RelayConnectionTarget,
  PrimaryConnectionTarget,
  type SupervisorConnectionState,
} from "../connection/model.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import {
  makeRelayAssetCache,
  resolveRelayAssetUrl,
  readRelayAssetRange,
  type RelayAssetCache,
} from "../k3relay/relayAssets.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import { resolveMediaSource } from "../mediaSource.ts";
import type * as RpcSession from "../rpc/session.ts";
import * as Story from "../../testkit/story/Story.ts";
import { type HostRef, makeAtomRuntime } from "../../testkit/story/Runner.ts";
import {
  AssetUrlMinter,
  createAssetEnvironmentAtoms,
  makeRevisionedAssetUrlFamily,
  createProjectFaviconUrlAtomFamily,
  isAssetUrlRefused,
  retainShownAssetUrl,
} from "./assets.ts";

describe("project favicon URLs", () => {
  it.effect("mints one URL per environment, folder and icon path, shared by its readers", () => {
    const remote = Story.Host.define("remote", {
      label: "Remote",
      httpBaseUrl: "https://remote.example.test",
    });
    const other = Story.Host.define("other", {
      label: "Other",
      httpBaseUrl: "https://other.example.test",
    });
    const mints: Array<string> = [];
    const serveAssets = (box: HostRef) =>
      Story.do(`serve assetsCreateUrl on ${box.environmentId}`, (state) =>
        Effect.sync(() => {
          state.host(box).setRpcHandler(WS_METHODS.assetsCreateUrl, ({ socket, request }) =>
            Effect.sync(() => {
              const payload = request.payload as { readonly resource: AssetResource };
              const name =
                payload.resource._tag === "project-favicon"
                  ? `${box.environmentId}-${payload.resource.cwd.replaceAll("/", "")}/${payload.resource.path ?? "icon"}`
                  : "other/icon";
              mints.push(name);
              socket.sendExitSuccess(request.id, {
                relativeUrl: `/api/assets/${name}`,
                expiresAt: 4e12,
              });
            }),
          );
        }),
      );

    return Story.make({ name: "project-favicon-urls", hosts: [remote, other] })(
      serveAssets(remote),
      serveAssets(other),
      Story.Client.registerBearer(remote),
      Story.Client.registerBearer(other),
      Story.Client.awaitConnected(remote),
      Story.Client.awaitConnected(other),
      Story.do("deduplicate favicon mints per environment, folder, and path", (state) =>
        Effect.gen(function* () {
          const atomRuntime = yield* makeAtomRuntime(state);
          const favicon = createProjectFaviconUrlAtomFamily({ runtime: atomRuntime });
          const registry = yield* Effect.acquireRelease(Effect.sync(AtomRegistry.make), (value) =>
            Effect.sync(() => value.dispose()),
          );
          const target = { environmentId: remote.environmentId, cwd: "/workspace" };
          const read = (value: Parameters<typeof favicon>[0]) =>
            Stream.runHead(
              AtomRegistry.toStream(registry, favicon(value)).pipe(
                Stream.filter((url) => url !== null),
              ),
            );

          expect(
            yield* Effect.all([
              read(target),
              read({ ...target, faviconPath: null }),
              read({ ...target, environmentId: other.environmentId }),
              read({ ...target, cwd: "/other" }),
              read({ ...target, faviconPath: "brand.svg" }),
            ]),
          ).toEqual([
            Option.some("https://remote.example.test/api/assets/remote-workspace/icon"),
            Option.some("https://remote.example.test/api/assets/remote-workspace/icon"),
            Option.some("https://other.example.test/api/assets/other-workspace/icon"),
            Option.some("https://remote.example.test/api/assets/remote-other/icon"),
            Option.some("https://remote.example.test/api/assets/remote-workspace/brand.svg"),
          ]);
          expect(mints.toSorted()).toEqual([
            "other-workspace/icon",
            "remote-other/icon",
            "remote-workspace/brand.svg",
            "remote-workspace/icon",
          ]);
        }),
      ),
    );
  });
});

/**
 * Environments whose `assets.createUrl` never answers until the test releases a call.
 * `started` receives the environment of each call as it begins, and `inFlight` counts
 * calls that have begun and not yet been released or interrupted.
 */
const makeAssetUrlHarness = Effect.fn("TestAssetUrl.makeHarness")(function* (
  environmentIds: ReadonlyArray<EnvironmentId>,
  options: {
    /** Reached through a K3 relay: this channel's fetch is the only way to the host. */
    readonly transport?: PreparedConnection["transport"];
    readonly relayAssets?: RelayAssetCache;
  } = {},
) {
  const started = yield* Queue.unbounded<EnvironmentId>();
  const inFlight = new Map<EnvironmentId, number>();
  const maxInFlight = new Map<EnvironmentId, number>();
  const releases = new Map<EnvironmentId, Queue.Queue<void>>();
  const supervisors = new Map<
    EnvironmentId,
    EnvironmentSupervisor.EnvironmentSupervisor["Service"]
  >();
  const sessions = new Map<
    EnvironmentId,
    SubscriptionRef.SubscriptionRef<Option.Option<RpcSession.RpcSession>>
  >();
  const makeSession = (environmentId: EnvironmentId) =>
    ({
      client: {
        [WS_METHODS.assetsCreateUrl]: () =>
          Effect.gen(function* () {
            const now = (inFlight.get(environmentId) ?? 0) + 1;
            inFlight.set(environmentId, now);
            maxInFlight.set(environmentId, Math.max(maxInFlight.get(environmentId) ?? 0, now));
            yield* Queue.offer(started, environmentId);
            yield* Queue.take(releases.get(environmentId)!);
            return { relativeUrl: "/api/assets/token/image.png", expiresAt: 4_000_000_000_000 };
          }).pipe(
            Effect.ensuring(
              Effect.sync(() =>
                inFlight.set(environmentId, (inFlight.get(environmentId) ?? 1) - 1),
              ),
            ),
          ),
      },
    }) as unknown as RpcSession.RpcSession;
  for (const environmentId of environmentIds) {
    releases.set(environmentId, yield* Queue.unbounded<void>());
    const session = yield* SubscriptionRef.make(Option.some(makeSession(environmentId)));
    sessions.set(environmentId, session);
    supervisors.set(
      environmentId,
      EnvironmentSupervisor.EnvironmentSupervisor.of({
        target: new PrimaryConnectionTarget({
          environmentId,
          label: environmentId,
          httpBaseUrl: "https://assets.example.test",
          wsBaseUrl: "wss://assets.example.test",
        }),
        state: yield* SubscriptionRef.make<SupervisorConnectionState>({
          ...AVAILABLE_CONNECTION_STATE,
          desired: true,
          network: "online",
          phase: "connected",
          attempt: 1,
          generation: 1,
        }),
        session,
        prepared: yield* SubscriptionRef.make<Option.Option<PreparedConnection>>(
          options.transport === undefined
            ? Option.none()
            : Option.some({
                environmentId,
                label: environmentId,
                httpBaseUrl: "https://k3host.invalid",
                socketUrl: "wss://k3host.invalid/ws",
                httpAuthorization: null,
                target: new K3RelayConnectionTarget({
                  environmentId,
                  label: environmentId,
                  connectionId: "relay",
                }),
                transport: options.transport,
              }),
        ),
        connect: Effect.void,
        disconnect: Effect.void,
        retryNow: Effect.void,
      } satisfies EnvironmentSupervisor.EnvironmentSupervisor["Service"]),
    );
  }
  const run: EnvironmentRegistry.EnvironmentRegistry["Service"]["run"] = (environmentId, effect) =>
    Effect.provideService(
      effect,
      EnvironmentSupervisor.EnvironmentSupervisor,
      supervisors.get(environmentId)!,
    );
  const followStream: EnvironmentRegistry.EnvironmentRegistry["Service"]["followStream"] = (
    environmentId,
    stream,
  ) =>
    Stream.provideService(
      stream,
      EnvironmentSupervisor.EnvironmentSupervisor,
      supervisors.get(environmentId)!,
    );
  const environmentRegistry = EnvironmentRegistry.EnvironmentRegistry.of({
    run,
    followStream,
  } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"]);
  const registry = AtomRegistry.make();
  yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
  const atoms = createAssetEnvironmentAtoms(
    Atom.runtime(
      AssetUrlMinter.layer.pipe(
        Layer.provideMerge(
          Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, environmentRegistry),
        ),
      ),
    ),
    undefined,
    { relayAssets: options.relayAssets },
  );
  return {
    /** The URL an image gets once its asset resolves. */
    resolvedUrl: (environmentId: EnvironmentId, attachmentId: string) =>
      Effect.callback<string>((resume) => {
        const atom = atoms.createUrl({
          environmentId,
          input: { resource: { _tag: "attachment", attachmentId } },
        });
        const check = (
          result: AsyncResult.AsyncResult<{ readonly relativeUrl: string }, unknown>,
        ) => {
          if (result._tag === "Success") resume(Effect.succeed(result.value.relativeUrl));
          if (result._tag === "Failure") resume(Effect.die(Cause.squash(result.cause)));
        };
        const stop = registry.subscribe(atom, check, { immediate: true });
        return Effect.sync(stop);
      }),
    started,
    inFlight: (environmentId: EnvironmentId) => inFlight.get(environmentId) ?? 0,
    maxInFlight: (environmentId: EnvironmentId) => maxInFlight.get(environmentId) ?? 0,
    release: (environmentId: EnvironmentId) => Queue.offer(releases.get(environmentId)!, undefined),
    replaceSession: (environmentId: EnvironmentId) =>
      SubscriptionRef.set(sessions.get(environmentId)!, Option.some(makeSession(environmentId))),
    mountImages: (environmentId: EnvironmentId, count: number) => {
      for (let index = 0; index < count; index += 1) {
        registry.mount(
          atoms.createUrl({
            environmentId,
            input: { resource: { _tag: "attachment", attachmentId: `image-${index}` } },
          }),
        );
      }
    },
  };
});

describe("asset URL requests", () => {
  const remote = EnvironmentId.make("asset-remote");

  it.effect("keeps a thread of images from flooding one environment with requests", () =>
    Effect.gen(function* () {
      const harness = yield* makeAssetUrlHarness([remote]);
      const total = AssetUrlMinter.ASSET_URL_MAX_IN_FLIGHT * 3;
      harness.mountImages(remote, total);

      for (let call = 0; call < AssetUrlMinter.ASSET_URL_MAX_IN_FLIGHT; call += 1) {
        yield* Queue.take(harness.started);
      }
      expect(harness.inFlight(remote)).toBe(AssetUrlMinter.ASSET_URL_MAX_IN_FLIGHT);

      // Each answer admits the next waiting request.
      for (let call = 0; call < total; call += 1) {
        yield* harness.release(remote);
        if (call < total - AssetUrlMinter.ASSET_URL_MAX_IN_FLIGHT)
          yield* Queue.take(harness.started);
      }
      expect(harness.maxInFlight(remote)).toBe(AssetUrlMinter.ASSET_URL_MAX_IN_FLIGHT);
    }),
  );

  it.effect("frees the limit when the session behind the requests is replaced", () =>
    Effect.gen(function* () {
      const harness = yield* makeAssetUrlHarness([remote]);
      harness.mountImages(remote, AssetUrlMinter.ASSET_URL_MAX_IN_FLIGHT * 2);
      for (let call = 0; call < AssetUrlMinter.ASSET_URL_MAX_IN_FLIGHT; call += 1) {
        yield* Queue.take(harness.started);
      }

      yield* harness.replaceSession(remote);
      for (let call = 0; call < AssetUrlMinter.ASSET_URL_MAX_IN_FLIGHT; call += 1) {
        yield* Queue.take(harness.started);
      }
      expect(harness.maxInFlight(remote)).toBe(AssetUrlMinter.ASSET_URL_MAX_IN_FLIGHT);
    }),
  );
});

describe("assets through a K3 relay", () => {
  const relayed = EnvironmentId.make("asset-relayed");

  it.effect("再生中に失効したハンドルを一度だけ更新し、次の範囲でも再利用する", () =>
    Effect.gen(function* () {
      const fetched: string[] = [];
      const cache: RelayAssetCache = {
        isEvicted: () => false,
        stats: () => ({ entries: 0, bytes: 0, inFlight: 0 }),
        invalidate: () => {},
        invalidateUrl: () => {},
        resolve: (source) =>
          Effect.promise(async (signal) => {
            for (const offset of [0, 1]) {
              const block = await readRelayAssetRange(source, offset, 1, signal);
              expect(block.total).toBe(2);
            }
            return source.url;
          }),
      };
      yield* resolveRelayAssetUrl(
        cache,
        {
          httpBaseUrl: "https://k3host.invalid",
          transport: {
            fetch: async (url, init) => {
              fetched.push(String(url));
              if (String(url).endsWith("/old")) {
                if (!init || !("maxBufferedBytes" in init) || Number(init.maxBufferedBytes) < 9)
                  throw new RangeError("受信上限超過");
                return new Response("Not Found", { status: 404 });
              }
              const range = new Headers(init?.headers).get("range")?.replace("=", " ");
              return new Response(new Uint8Array([1]), {
                status: 206,
                headers: { "Content-Range": range + "/2" },
              });
            },
            webSocketConstructor: () => {
              throw new Error("unused");
            },
          },
        },
        "/old",
        "video",
        "video/mp4",
        async () => "/new",
      );
      expect(fetched.map((url) => new URL(url).pathname)).toEqual(["/old", "/new", "/new"]);
    }),
  );

  it.effect.each(["stream", "mobile"])("リレーから画像の全バイトを取得する (%s)", (platform) =>
    Effect.gen(function* () {
      const fetched: Array<string> = [];
      const kept = new Map<string, Uint8Array>();
      const relayAssets = makeRelayAssetCache({
        put: async ({ bytes }) => {
          const url = `blob:local/${kept.size + 1}`;
          kept.set(url, bytes);
          return url;
        },
        release: (url) => void kept.delete(url),
      });
      const harness = yield* makeAssetUrlHarness([relayed], {
        relayAssets,
        transport: {
          fetch: async (input) => {
            fetched.push(String(input));
            const response = new Response(new Uint8Array([1, 2, 3]), {
              headers: { "content-type": "image/png" },
            });
            if (platform === "mobile") {
              Object.defineProperty(response, "body", { value: undefined });
            }
            return response;
          },
          webSocketConstructor: () => {
            throw new Error("unused");
          },
        },
      });
      const url = yield* Effect.forkChild(harness.resolvedUrl(relayed, "image-0"));
      yield* Queue.take(harness.started);
      yield* harness.release(relayed);
      const local = yield* Fiber.join(url);
      // The page loads the local copy; the host's virtual origin never reaches an <img>.
      expect(local).toBe("blob:local/1");
      expect(kept.get(local)).toEqual(new Uint8Array([1, 2, 3]));
      expect(relayAssets.isEvicted(local)).toBe(false);
      relayAssets.invalidateUrl(local);
      expect(relayAssets.isEvicted(local)).toBe(true);
      expect(fetched).toEqual(["https://k3host.invalid/api/assets/token/image.png"]);
    }),
  );

  it.effect("本文の縮小画像は 2 枚ずつ取り、原寸とは別に持つ", () =>
    Effect.gen(function* () {
      const opened: Array<{ readonly path: string; readonly init: unknown }> = [];
      const responses: Array<PromiseWithResolvers<Response>> = [];
      let kept = 0;
      const cache = makeRelayAssetCache({
        put: async () => `file:///cache/${(kept += 1)}`,
        release: () => {},
      });
      const resolve = (name: string, preview: boolean) =>
        cache
          .resolve({
            key: preview ? `preview:${name}` : name,
            originalKey: preview ? name : undefined,
            url: `https://k3host.invalid/${name}`,
            fetch: (url, init) => {
              opened.push({ path: new URL(String(url)).pathname, init });
              const response = Promise.withResolvers<Response>();
              responses.push(response);
              return response.promise;
            },
          })
          .pipe(Effect.forkChild({ startImmediately: true }));
      const reduced = () =>
        new Response("p", { headers: { [K3_RELAY_IMAGE_PREVIEW_HEADER]: "1" } });

      const previewA = yield* resolve("a", true);
      const previewB = yield* resolve("b", true);
      const previewC = yield* resolve("c", true);
      expect(opened).toEqual([
        { path: "/a", init: { background: true } },
        { path: "/b", init: { background: true } },
      ]);
      // 縮小版が枠を使い切っていても、タップした画像の原寸は待たない。
      const original = yield* resolve("a", false);
      expect(opened[2]).toEqual({ path: "/a", init: { background: false } });

      responses[0]!.resolve(reduced());
      // 縮小しなかった画像と、縮小を知らないサーバーの応答には印がない。
      responses[1]!.resolve(new Response("original"));
      responses[2]!.resolve(new Response("original"));
      const a = yield* Fiber.join(previewA);
      const b = yield* Fiber.join(previewB);
      expect(yield* Fiber.join(original)).not.toBe(a);
      responses[3]!.resolve(reduced());
      yield* Fiber.join(previewC);

      expect(yield* Fiber.join(yield* resolve("b", false))).toBe(b);
      expect(opened).toHaveLength(4);
    }),
  );
});

describe("desktop-local media fallback", () => {
  const remote = EnvironmentId.make("media-remote");
  const local = EnvironmentId.make("media-local");
  const threadId = ThreadId.make("remote-thread");

  // The remote is missing every file; the desktop has one at every absolute path.
  const makeFallback = Effect.fn("TestAssetUrl.makeFallback")(function* () {
    const calls: Array<EnvironmentId> = [];
    const supervisor = (environmentId: EnvironmentId) =>
      Effect.gen(function* () {
        const session = {
          client: {
            [WS_METHODS.assetsCreateUrl]: ({ resource }: { resource: AssetResource }) =>
              Effect.suspend(() => {
                calls.push(environmentId);
                return environmentId === remote
                  ? Effect.fail(new AssetWorkspaceAssetNotFoundError({ resource }))
                  : Effect.succeed({ relativeUrl: "/api/assets/t/local.png", expiresAt: 4e12 });
              }),
          },
        } as unknown as RpcSession.RpcSession;
        return EnvironmentSupervisor.EnvironmentSupervisor.of({
          target: new PrimaryConnectionTarget({
            environmentId,
            label: environmentId,
            httpBaseUrl: `https://${environmentId}.test`,
            wsBaseUrl: `wss://${environmentId}.test`,
          }),
          state: yield* SubscriptionRef.make<SupervisorConnectionState>({
            ...AVAILABLE_CONNECTION_STATE,
            desired: true,
            network: "online",
            phase: "connected",
            attempt: 1,
            generation: 1,
          }),
          session: yield* SubscriptionRef.make(Option.some(session)),
          prepared: yield* SubscriptionRef.make<Option.Option<PreparedConnection>>(Option.none()),
          connect: Effect.void,
          disconnect: Effect.void,
          retryNow: Effect.void,
        } satisfies EnvironmentSupervisor.EnvironmentSupervisor["Service"]);
      });
    const supervisors = new Map([
      [remote, yield* supervisor(remote)],
      [local, yield* supervisor(local)],
    ]);
    type Registry = EnvironmentRegistry.EnvironmentRegistry["Service"];
    const run: Registry["run"] = (environmentId, effect) =>
      Effect.provideService(
        effect,
        EnvironmentSupervisor.EnvironmentSupervisor,
        supervisors.get(environmentId)!,
      );
    const followStream: Registry["followStream"] = (environmentId, stream) =>
      Stream.provideService(
        stream,
        EnvironmentSupervisor.EnvironmentSupervisor,
        supervisors.get(environmentId)!,
      );
    const environmentRegistry = EnvironmentRegistry.EnvironmentRegistry.of({
      run,
      followStream,
    } as unknown as Registry);
    const registry = AtomRegistry.make();
    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
    const atoms = createAssetEnvironmentAtoms(
      Atom.runtime(
        AssetUrlMinter.layer.pipe(
          Layer.provideMerge(
            Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, environmentRegistry),
          ),
        ),
      ),
      Atom.make({ environmentId: local, httpBaseUrl: "https://media-local.test" }),
    );
    const load = (source: string) => {
      const media = resolveMediaSource(source, { threadId, workspaceRoot: "/tmp/repo" });
      if (media?.access !== "environment") throw new Error(`${source} is not host media`);
      calls.length = 0;
      return AtomRegistry.getResult(
        registry,
        atoms.createUrl({ environmentId: remote, input: { resource: media.resource } }),
      ).pipe(
        Effect.result,
        Effect.map((result) => ({ loaded: result._tag === "Success", calls: [...calls] })),
      );
    };
    return { load };
  });

  it.effect("keeps a relative Markdown image on the thread's environment", () =>
    Effect.gen(function* () {
      const { load } = yield* makeFallback();
      expect(yield* load("docs/report.png")).toEqual({ loaded: false, calls: [remote] });
      // The same resolved path written absolute still falls back, and shares no cached result.
      expect(yield* load("/tmp/repo/docs/report.png")).toEqual({
        loaded: true,
        calls: [remote, local],
      });
    }),
  );
});

const revisionedEnvironmentId = EnvironmentId.make("environment-1");
const revisionedResource: AssetResource = {
  _tag: "workspace-file",
  threadId: ThreadId.make("thread-1"),
  path: "docs/diagram.png",
};

type MintResult = AsyncResult.AsyncResult<{
  relativeUrl: string;
  expiresAt: number;
  fileRevision?: string;
}>;

const minted = (n: number, fileRevision?: string): MintResult =>
  AsyncResult.success({
    relativeUrl: `/a/${n}`,
    expiresAt: 60 * 60_000,
    ...(fileRevision === undefined ? {} : { fileRevision }),
  });

// A stand-in for the asset URL query: a refresh starts a mint (counted, shown as
// waiting) and `settle` completes the latest one.
function setup(initial: MintResult) {
  let mints = 0;
  // Node removal runs on the registry's scheduler; `unmount` flushes it so the
  // next mount of the same revision builds a fresh node.
  const scheduled: Array<() => void> = [];
  const registry = AtomRegistry.make({
    scheduleTask: (task) => {
      scheduled.push(task);
      return () => {};
    },
  });
  const server = Atom.make(initial).pipe(Atom.keepAlive);
  const query = Atom.readable(
    (get) => get(server),
    () => {
      mints += 1;
      registry.set(server, AsyncResult.waiting(registry.get(server)));
    },
  ).pipe(Atom.keepAlive);
  const revisioned = makeRevisionedAssetUrlFamily(
    () => query,
    () => 0,
  );
  const atom = (revision: string | null) =>
    revisioned({
      environmentId: revisionedEnvironmentId,
      input: { resource: revisionedResource },
      revision,
    });
  const mount = (revision: string | null) => {
    const release = registry.mount(atom(revision));
    return () => {
      release();
      for (const task of scheduled.splice(0)) task();
    };
  };
  const settle = (fileRevision?: string) => registry.set(server, minted(mints + 1, fileRevision));
  const url = (revision: string | null) => {
    const result = registry.get(atom(revision));
    return result._tag === "Success" ? result.value.relativeUrl : null;
  };
  return { mount, settle, url, mints: () => mints };
}

describe("makeRevisionedAssetUrlFamily", () => {
  it("同じファイル版でも再発行前のリレー再生URLを残さない", () => {
    const { mount, settle, url } = setup(
      AsyncResult.success({
        relativeUrl:
          "https://app.example/__k3_media__/10000000-0000-4000-8000-000000000000/audio.wav",
        fileRevision: "file-a",
        expiresAt: 3600000,
      }),
    );
    const stop = mount("mutation-1");
    settle("file-a");
    expect(url("mutation-1")).toBe("/a/2");
    stop();
  });

  it("re-mints a settled URL on first read and on each new revision, not on remount", () => {
    const { mount, settle, mints } = setup(minted(0));

    mount("mutation-1")();
    expect(mints()).toBe(1);
    settle();

    mount("mutation-1")();
    expect(mints()).toBe(1);

    mount("mutation-2")();
    expect(mints()).toBe(2);
  });

  it("keeps the URL while the file is unchanged and swaps it once the file changes", () => {
    const { mount, settle, url } = setup(minted(0, "file-a"));

    const first = mount("mutation-1");
    settle("file-a");
    first();

    const unchanged = mount("mutation-2");
    settle("file-a");
    expect(url("mutation-2")).toBe("/a/0");
    unchanged();

    // The query now holds /a/3; a later revision must still keep the URL on screen.
    const stillUnchanged = mount("mutation-3");
    expect(url("mutation-3")).toBe("/a/0");
    settle("file-a");
    expect(url("mutation-3")).toBe("/a/0");
    stillUnchanged();

    const edited = mount("mutation-4");
    settle("file-b");
    expect(url("mutation-4")).toBe("/a/5");
    edited();
  });

  it("hands a path the contract would reject to the server instead of throwing", () => {
    const resource: AssetResource = { ...revisionedResource, path: `/${"d/".repeat(2100)}x.png` };
    const requested: Array<AssetResource> = [];
    const revisioned = makeRevisionedAssetUrlFamily(({ input }) => {
      requested.push(input.resource);
      return Atom.make(AsyncResult.failure<AssetCreateUrlResult, string>(Cause.fail("too long")));
    });
    const result = AtomRegistry.make().get(
      revisioned({ environmentId: revisionedEnvironmentId, input: { resource }, revision: null }),
    );

    expect(requested).toEqual([resource]);
    expect(result._tag).toBe("Failure");
  });
});

describe("retainShownAssetUrl", () => {
  const state = { _tag: "Success", url: "https://host.example/image.png", expiresAt: 1 } as const;
  const shown = { key: "image", state };

  // regression: #54948 a dropped connection clears the route and fails the query
  it("keeps the shown URL while the connection is down or the URL is minted again", () => {
    expect(retainShownAssetUrl(null, "image", state, false)).toEqual(shown);
    expect(retainShownAssetUrl(shown, "image", { ...state }, false)).toBe(shown);
    for (const phase of ["offline", "reconnecting", "connecting", "available", "error"] as const) {
      // The route is cleared before the query settles, then the query fails.
      for (const lost of [{ _tag: "Loading" }, { _tag: "Failure" }] as const) {
        expect(
          retainShownAssetUrl(shown, "image", lost, isAssetUrlRefused(lost, phase, false)),
        ).toBe(shown);
      }
    }
    // Connected again, with the failed query running once more.
    expect(
      retainShownAssetUrl(
        shown,
        "image",
        { _tag: "Failure" },
        isAssetUrlRefused({ _tag: "Failure" }, "connected", true),
      ),
    ).toBe(shown);
  });

  it("drops the shown URL when the host refuses it or the image changes", () => {
    const failure = { _tag: "Failure" } as const;
    expect(
      retainShownAssetUrl(shown, "image", failure, isAssetUrlRefused(failure, "connected", false)),
    ).toBeNull();
    const denied = { _tag: "Failure", reason: "missing-file-access" } as const;
    expect(
      retainShownAssetUrl(shown, "image", denied, isAssetUrlRefused(denied, "offline", false)),
    ).toBeNull();
    expect(retainShownAssetUrl(shown, "other", { _tag: "Loading" }, false)).toBeNull();
  });
});
