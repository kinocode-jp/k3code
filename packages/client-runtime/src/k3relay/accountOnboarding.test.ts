import { assert, describe, expect, it } from "@effect/vitest";
import type { EnvironmentId } from "@t3tools/contracts";
import { encodeBase64url, relayHostId } from "@t3tools/shared/relay";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as TestClock from "effect/testing/TestClock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import type { ConnectionCatalogEntry } from "../connection/catalog.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import * as ClientCapabilities from "../platform/capabilities.ts";
import { ConnectionPersistenceError } from "../platform/persistence.ts";
import {
  K3RelayAccountSessionStore,
  decodeSavedK3RelayAccount,
  encodeSavedK3RelayAccount,
} from "./accountSessionStore.ts";
import type { K3RelayAccountPendingSignIn } from "./account.ts";
import { K3RelayAccountOnboarding, layer } from "./accountOnboarding.ts";
import { DeviceKeyStore, layerMemory } from "./deviceKeyStore.ts";
import { layerWebSocketGlobal } from "./k3relay.testkit.ts";

let requests = 0;
const layerNoNetwork = FetchHttpClient.layer.pipe(
  Layer.provide(
    Layer.succeed(FetchHttpClient.Fetch, (async () => {
      requests += 1;
      throw new Error("no request should be made");
    }) as unknown as typeof fetch),
  ),
);

const dependencies = Layer.mergeAll(
  layerMemory(),
  layerNoNetwork,
  layerWebSocketGlobal,
  // Signing in never touches saved environments; only connecting to a host does.
  Layer.succeed(
    EnvironmentRegistry.EnvironmentRegistry,
    {} as EnvironmentRegistry.EnvironmentRegistry["Service"],
  ),
  Layer.succeed(ClientCapabilities.ClientPresentation, {
    metadata: { label: "Test phone", deviceType: "mobile" },
  }),
);
const layerTest = layer.pipe(Layer.provideMerge(dependencies));

const pendingSignIn = Effect.gen(function* () {
  const keys = yield* DeviceKeyStore;
  const keyId = "k3relay-account:test";
  const signer = yield* keys.create(keyId);
  return {
    offer: {
      relayUrl: "https://relay.example",
      providers: ["github"],
      issuer: "https://relay.example",
      accountKey: new Uint8Array(32),
    },
    provider: "github",
    verifier: "verifier",
    appState: "state-1",
    redirect: "k3relay://account/callback",
    keyId,
    signer,
  } satisfies K3RelayAccountPendingSignIn;
});

describe("the device's account service", () => {
  it.effect("drops a sign-in's key when its callback is for another sign-in", () =>
    Effect.gen(function* () {
      requests = 0;
      const accounts = yield* K3RelayAccountOnboarding;
      const keys = yield* DeviceKeyStore;
      const pending = yield* pendingSignIn;
      const exit = yield* Effect.exit(
        accounts.completeSignIn(pending, "k3relay://account/callback?code=c&state=state-2"),
      );
      assert(Exit.isFailure(exit));
      expect(JSON.stringify(exit.cause)).toContain('"reason":"sign-in-failed"');
      expect(Option.isNone(yield* keys.load(pending.keyId))).toBe(true);
      expect(requests).toBe(0);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("ends a sign-in the user cancelled at the provider, without a request", () =>
    Effect.gen(function* () {
      requests = 0;
      const accounts = yield* K3RelayAccountOnboarding;
      const keys = yield* DeviceKeyStore;
      const pending = yield* pendingSignIn;
      const exit = yield* Effect.exit(
        accounts.completeSignIn(
          pending,
          "k3relay://account/callback?error=access_denied&state=state-1",
        ),
      );
      assert(Exit.isFailure(exit));
      expect(JSON.stringify(exit.cause)).toContain('"reason":"sign-in-cancelled"');
      expect(Option.isNone(yield* keys.load(pending.keyId))).toBe(true);
      expect(requests).toBe(0);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("forgets a session's key when the device signs out", () =>
    Effect.gen(function* () {
      const accounts = yield* K3RelayAccountOnboarding;
      const keys = yield* DeviceKeyStore;
      const pending = yield* pendingSignIn;
      yield* accounts.forget(pending.keyId);
      expect(Option.isNone(yield* keys.load(pending.keyId))).toBe(true);
      // Forgetting twice is harmless: signing out never fails.
      yield* accounts.forget(pending.keyId);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("never deletes keys or routes when the session cannot be read or invalidated", () =>
    Effect.gen(function* () {
      const keys = yield* DeviceKeyStore;
      const pending = yield* pendingSignIn;
      const record = encodeSavedK3RelayAccount({
        accountId: "a",
        handledHostIds: ["h"],
        signedIn: {
          provider: pending.provider,
          session: {
            keyId: pending.keyId,
            accountId: "a",
            offer: pending.offer,
            token: "saved",
            expiresAt: 10000,
          },
        },
      });
      let canRead = false;
      const store = Layer.succeed(K3RelayAccountSessionStore, {
        read: Effect.suspend(() =>
          canRead ? Effect.succeedSome(record) : Effect.fail("unavailable" as const),
        ),
        write: () => Effect.void,
        clear: Effect.die("unexpected clear"),
      });
      const accounts = yield* K3RelayAccountOnboarding.pipe(
        Effect.provide(layer.pipe(Layer.provide(store))),
      );
      for (const readable of [false, true]) {
        canRead = readable;
        const attempt = yield* Effect.result(accounts.signOut(pending.keyId));
        assert(attempt._tag === "Failure");
        expect(attempt.failure.reason).toBe("device-key-unavailable");
        expect(Option.isSome(yield* keys.load(pending.keyId))).toBe(true);
      }
    }).pipe(Effect.provide(dependencies)),
  );

  it.effect("an old tab signing out preserves the replacement session and its routes", () =>
    Effect.gen(function* () {
      const pending = yield* pendingSignIn;
      const keys = yield* DeviceKeyStore;
      yield* keys.create("old");
      let record: string | null = encodeSavedK3RelayAccount({
        accountId: "new-account",
        handledHostIds: ["new-host"],
        signedIn: {
          provider: pending.provider,
          session: {
            keyId: pending.keyId,
            accountId: "new-account",
            offer: pending.offer,
            token: "new",
            expiresAt: 10000,
          },
        },
      });
      const accounts = yield* K3RelayAccountOnboarding.pipe(
        Effect.provide(
          layer.pipe(
            Layer.provide(
              Layer.succeed(K3RelayAccountSessionStore, {
                read: Effect.sync(() => Option.fromNullishOr(record)),
                write: () => Effect.die("unexpected write"),
                clear: Effect.die("unexpected clear"),
              }),
            ),
          ),
        ),
      );
      yield* accounts.signOut("old");
      expect(Option.isSome(yield* keys.load(pending.keyId))).toBe(true);
      expect(Option.isNone(yield* keys.load("old"))).toBe(true);
      const restored = yield* accounts.restore;
      assert(Option.isSome(restored));
      record = null;
      const unavailable = yield* Effect.result(accounts.listHosts(restored.value.session));
      assert(unavailable._tag === "Failure");
      expect(unavailable.failure.reason).toBe("device-key-unavailable");
      yield* keys.remove(pending.keyId);
      const signedOut = yield* Effect.result(accounts.listHosts(restored.value.session));
      assert(signedOut._tag === "Failure");
      expect(signedOut.failure.reason).toBe("session-expired");
    }).pipe(Effect.provide(dependencies)),
  );

  it.effect("a duplicate callback cannot discard a completed sign-in", () =>
    Effect.gen(function* () {
      const pending = yield* pendingSignIn;
      let record = encodeSavedK3RelayAccount({
        accountId: "account",
        handledHostIds: [],
        signedIn: {
          provider: pending.provider,
          session: {
            keyId: pending.keyId,
            accountId: "account",
            offer: pending.offer,
            token: "saved",
            expiresAt: 86_400_000,
          },
        },
      });
      const accounts = yield* K3RelayAccountOnboarding.pipe(
        Effect.provide(
          layer.pipe(
            Layer.provide(
              Layer.succeed(K3RelayAccountSessionStore, {
                read: Effect.sync(() => Option.some(record)),
                write: (text) =>
                  Effect.sync(() => {
                    record = text;
                  }),
                clear: Effect.die("unexpected clear"),
              }),
            ),
          ),
        ),
      );
      requests = 0;
      const duplicate = yield* Effect.result(
        accounts.completeSignIn(pending, "k3relay://account/callback?code=used&state=state-1"),
      );
      assert(duplicate._tag === "Failure");
      expect(duplicate.failure.reason).toBe("sign-in-failed");
      expect(requests).toBe(0);
      expect(Option.isSome(yield* accounts.restore)).toBe(true);
    }).pipe(Effect.provide(dependencies)),
  );

  it.effect.each(["listHosts", "listHostRequests"] as const)(
    "discards a late %s response after another tab switches accounts",
    (operation) =>
      Effect.gen(function* () {
        const pending = yield* pendingSignIn;
        const saved = (keyId: string) =>
          encodeSavedK3RelayAccount({
            accountId: keyId,
            handledHostIds: [],
            signedIn: {
              provider: pending.provider,
              session: {
                keyId,
                accountId: keyId,
                offer: pending.offer,
                token: "saved",
                expiresAt: 86_400_000,
              },
            },
          });
        let record = saved(pending.keyId);
        const client = HttpClient.make((request) => {
          record = saved("replacement");
          return Effect.succeed(
            HttpClientResponse.fromWeb(request, Response.json({ hosts: [], requests: [] })),
          );
        });
        const accounts = yield* K3RelayAccountOnboarding.pipe(
          Effect.provide(
            layer.pipe(
              Layer.provide(
                Layer.mergeAll(
                  Layer.succeed(HttpClient.HttpClient, client),
                  Layer.succeed(K3RelayAccountSessionStore, {
                    read: Effect.sync(() => Option.some(record)),
                    write: () => Effect.die("unexpected write"),
                    clear: Effect.die("unexpected clear"),
                  }),
                ),
              ),
            ),
          ),
        );
        const restored = yield* accounts.restore;
        assert(Option.isSome(restored));
        const result = yield* Effect.result(
          operation === "listHosts"
            ? accounts.listHosts(restored.value.session).pipe(Effect.asVoid)
            : accounts.listHostRequests(restored.value.session).pipe(Effect.asVoid),
        );
        assert(result._tag === "Failure");
        expect(result.failure.reason).toBe("session-expired");
      }).pipe(Effect.provide(dependencies)),
  );

  it.effect("retries a signed device removal after restart without retaining the device key", () =>
    Effect.gen(function* () {
      const pending = yield* pendingSignIn;
      const keys = yield* DeviceKeyStore;
      let record: string | null = encodeSavedK3RelayAccount({
        accountId: "a",
        handledHostIds: [],
        signedIn: {
          provider: pending.provider,
          session: {
            offer: pending.offer,
            keyId: pending.keyId,
            accountId: "a",
            token: "bound",
            expiresAt: 3600000,
          },
        },
      });
      const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
      const attempts: string[] = [];
      const client = HttpClient.make((request, url) => {
        if (url.pathname !== "/v1/account/device/leave" || request.body._tag !== "Uint8Array")
          return Effect.die("unexpected request");
        attempts.push(new TextDecoder().decode(request.body.body));
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            Response.json({}, { status: attempts.length === 1 ? 503 : 200 }),
          ),
        );
      });
      const service = layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(HttpClient.HttpClient, client),
            Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, {
              ...registry,
              removeK3RelayAccountEnvironments: () => Effect.void,
            }),
            Layer.succeed(K3RelayAccountSessionStore, {
              read: Effect.sync(() => Option.fromNullishOr(record)),
              write: (value) =>
                Effect.sync(() => {
                  record = value;
                }),
              clear: Effect.sync(() => {
                record = null;
              }),
            }),
          ),
        ),
      );
      const accounts = yield* K3RelayAccountOnboarding.pipe(Effect.provide(service));
      yield* accounts.signOut(pending.keyId);
      expect(Option.isNone(yield* keys.load(pending.keyId))).toBe(true);
      expect(decodeSavedK3RelayAccount(record)?.signedIn).toBeNull();
      expect(attempts).toHaveLength(1);
      const restarted = yield* K3RelayAccountOnboarding.pipe(Effect.provide(service));
      expect(Option.isNone(yield* restarted.restore)).toBe(true);
      expect(attempts).toHaveLength(2);
      expect(attempts[1]).toEqual(attempts[0]);
      expect(record).toBeNull();
    }).pipe(Effect.provide(dependencies)),
  );

  it.effect("retries failed sign-out cleanup on restore without restoring the old session", () =>
    Effect.gen(function* () {
      let attempts = 0;
      let record: string | null = JSON.stringify({
        v: 1,
        accountId: "a",
        handledHostIds: [],
        screenOnlyHostIds: ["slow"],
        session: null,
      });
      expect(decodeSavedK3RelayAccount(record)).toMatchObject({
        accountId: "a",
        handledHostIds: [],
      });
      const service = layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            layerMemory(),
            layerNoNetwork,
            layerWebSocketGlobal,
            Layer.succeed(ClientCapabilities.ClientPresentation, {
              metadata: { label: "Test phone", deviceType: "mobile" },
            }),
            Layer.succeed(K3RelayAccountSessionStore, {
              read: Effect.sync(() => Option.fromNullishOr(record)),
              write: (value) =>
                Effect.sync(() => {
                  record = value;
                }),
              clear: Effect.sync(() => {
                record = null;
              }),
            }),
            Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, {
              removeK3RelayAccountEnvironments: () =>
                Effect.suspend(() =>
                  ++attempts === 1
                    ? Effect.fail(
                        new ConnectionPersistenceError({
                          operation: "remove-connection",
                          message: "storage busy",
                        }),
                      )
                    : Effect.void,
                ),
            } as EnvironmentRegistry.EnvironmentRegistry["Service"]),
          ),
        ),
      );
      const signOut = Effect.flatMap(K3RelayAccountOnboarding, (accounts) =>
        accounts.signOut("old"),
      );
      const result = yield* Effect.result(signOut.pipe(Effect.provide(service)));
      assert(result._tag === "Failure");
      expect(result.failure.reason).toBe("cleanup-failed");
      expect(JSON.parse(record)).toMatchObject({ cleanupPending: true, session: null });
      const restored = yield* Effect.flatMap(
        K3RelayAccountOnboarding,
        (accounts) => accounts.restore,
      ).pipe(Effect.provide(service));
      expect(Option.isNone(restored)).toBe(true);
      expect(attempts).toBe(2);
      expect(record).toBeNull();
    }),
  );

  it.effect(
    "a stalled host lets the next host run and only delays retries in the same sign-in",
    () =>
      Effect.gen(function* () {
        const pending = yield* pendingSignIn;
        const hosts = [0, 1].map((byte) => {
          const key = new Uint8Array(32).fill(byte);
          return { hostId: relayHostId(key), hk: encodeBase64url(key), online: true };
        });
        const savedSession = (keyId: string) =>
          encodeSavedK3RelayAccount({
            accountId: "account",
            handledHostIds: [],
            signedIn: {
              provider: pending.provider,
              session: {
                keyId,
                accountId: "account",
                offer: pending.offer,
                token: "saved",
                expiresAt: 86_400_000,
              },
            },
          });
        let record = savedSession(pending.keyId);
        const entries = yield* SubscriptionRef.make<
          ReadonlyMap<EnvironmentId, ConnectionCatalogEntry>
        >(new Map());
        const started = yield* Deferred.make<void>();
        const tickets: string[] = [];
        const client = HttpClient.make((request, url) => {
          if (url.pathname === "/v1/account/hosts") {
            return Effect.succeed(HttpClientResponse.fromWeb(request, Response.json({ hosts })));
          }
          if (url.pathname !== "/v1/account/hosts/token") return Effect.die("unexpected request");
          if (request.body._tag !== "Uint8Array") return Effect.die("missing ticket body");
          const payload = JSON.parse(new TextDecoder().decode(request.body.body)) as {
            hostId: string;
          };
          tickets.push(payload.hostId);
          if (tickets.length === 1)
            return Effect.andThen(Deferred.succeed(started, undefined), Effect.never);
          return Effect.succeed(
            HttpClientResponse.fromWeb(request, new Response(null, { status: 503 })),
          );
        });
        const accounts = yield* K3RelayAccountOnboarding.pipe(
          Effect.provide(
            layer.pipe(
              Layer.provide(
                Layer.mergeAll(
                  Layer.succeed(HttpClient.HttpClient, client),
                  Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, {
                    entries,
                  } as EnvironmentRegistry.EnvironmentRegistry["Service"]),
                  Layer.succeed(K3RelayAccountSessionStore, {
                    read: Effect.sync(() => Option.some(record)),
                    write: () => Effect.die("a temporary failure must not be saved as a decline"),
                    clear: Effect.die("unexpected clear"),
                  }),
                ),
              ),
            ),
          ),
        );
        const sync = accounts.syncHosts({
          ownHostId: null,
          ownEnvironmentId: null,
          deviceName: "phone",
        });
        const first = yield* Effect.forkChild(sync);
        yield* Deferred.await(started);
        // The old tab signs out while the replacement session is syncing its first host.
        yield* accounts.signOut("stale-session");
        expect(first.pollUnsafe()).toBeUndefined();
        yield* TestClock.adjust("30 seconds");
        expect(yield* Fiber.join(first)).toEqual([]);
        const both = hosts.map((host) => host.hostId);
        expect(tickets).toEqual(both);
        yield* TestClock.adjust("179 minutes");
        yield* sync;
        expect(tickets).toEqual(both);
        yield* TestClock.adjust("1 minute");
        yield* sync;
        expect(tickets).toEqual([...both, ...both]);
        // Another tab signs in again before the next retry window.
        const keys = yield* DeviceKeyStore;
        yield* keys.create("replacement");
        record = savedSession("replacement");
        yield* sync;
        expect(tickets).toEqual([...both, ...both, ...both]);
      }).pipe(Effect.provide(dependencies)),
  );

  it.effect("reports a relay without accounts as such, not as a failed sign-in", () =>
    Effect.gen(function* () {
      const accounts = yield* K3RelayAccountOnboarding;
      const exit = yield* Effect.exit(accounts.offer("not a relay"));
      assert(Exit.isFailure(exit));
      expect(JSON.stringify(exit.cause)).toContain('"reason":"relay-unreachable"');
    }).pipe(Effect.provide(layerTest)),
  );
});
