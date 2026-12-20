// oxlint-disable effecttsgo/node-builtin-import -- loads the real host and relay test kits at run time.
// oxlint-disable effecttsgo/global-fetch-in-effect -- plays the browser, which follows plain redirects.
import * as NodeDiagnosticsChannel from "node:diagnostics_channel";
import * as NodeHttp from "node:http";
import * as NodeURL from "node:url";

import { pkceChallenge, encodeBase64url } from "@t3tools/shared/relay";
import { assert, describe, expect, it } from "@effect/vitest";
import {
  type K3RelayAccountSignInInput,
  type K3RelayAccountProvider,
  type K3RelayAccountState,
  type K3RelayHostState,
  K3RelayHostState as K3RelayHostStateSchema,
  K3_RELAY_PROVISIONAL_ORIGIN,
  WS_METHODS,
} from "@t3tools/contracts";
import { DpopPublicJwk } from "@t3tools/shared/dpop";
import { deviceIdFromPublicKey } from "@t3tools/shared/socketE2ee";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Signature from "effect/crypto/Signature";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcSerialization from "effect/rpc/RpcSerialization";

import { resolveRemoteDpopWebSocketConnectionUrl } from "../authorization/remote.ts";
import { EnvironmentRegistry } from "../connection/registry.ts";
import * as ClientCapabilities from "../platform/capabilities.ts";
import * as DpopProof from "../relay/dpopProof.ts";
import * as ManagedRelay from "../relay/managedRelay.ts";
import {
  type K3RelayAccountSession,
  completeK3RelayAccountSignIn,
  connectK3RelayAccountHost,
  listK3RelayAccountHosts,
  removeK3RelayAccountHost,
  startK3RelayAccountSignIn,
} from "./account.ts";
import { K3RELAY_VIRTUAL_WS_ORIGIN, k3relayTunnelInput, overTransport } from "./broker.ts";
import * as DeviceKeyStore from "./deviceKeyStore.ts";
import { layerTestCrypto, layerWebSocketGlobal } from "./k3relay.testkit.ts";
import {
  type K3RelayPairingProgress,
  redeemK3RelayPairing,
  saveK3RelayPairedDevice,
} from "./pairing.ts";
import { openK3RelayTunnel } from "./tunnel.ts";

/**
 * Accounts end to end (spec §20): a fake GitHub / Google, the real `infra/k3-relay` with
 * accounts on, the server's real `RelayConnector` and `RelayAccount`, and this client runtime.
 * The host signs in through its loopback listener, the device through `k3relay://`, and the
 * device only gets in once the host's user approves it.
 */

// ── The fake provider and the relay's account settings, from infra/k3-relay ──

interface FakeUser {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly login: string;
  readonly avatar: string;
}

interface FakeProvider {
  readonly origin: string;
  user: FakeUser;
  close(): Promise<void>;
}

interface AccountTestkit {
  startFakeProvider(): Promise<FakeProvider>;
  accountConfig(fake: FakeProvider): object;
  readonly PUBLIC_URL: string;
}

interface RealHost {
  readonly discoverPeers: () => Promise<
    ReadonlyArray<{ hostId: string; environmentId: string | null; status: string }>
  >;
  readonly disableConnect: () => Promise<void>;
  readonly directProbe: (receiver: RealHost) => Promise<() => Promise<boolean>>;
  readonly peerProbe: (environmentId: string) => Promise<{ mode: string; relay: boolean }>;
  readonly unlinkPeer: (environmentId: string) => Promise<boolean>;
  readonly peerUpload: (environmentId: string) => Promise<number>;
  readonly peerCode: () => Promise<string>;
  readonly linkPeer: (
    hostId: string | null,
    environmentId: string,
    code: string,
  ) => Promise<string>;
  readonly peerReachable: (environmentId: string) => Promise<boolean>;
  readonly hostId: string;
  readonly hostIdentityKey: Uint8Array;
  readonly environmentId: string;
  readonly state: () => Promise<K3RelayHostState>;
  readonly awaitState: (
    predicate: (state: K3RelayHostState) => boolean,
    timeoutMs?: number,
  ) => Promise<K3RelayHostState>;
  readonly createPairingOffer: () => Promise<unknown>;
  readonly approvePairing: (deviceId: string, confirmationCode?: string) => Promise<unknown>;
  readonly rejectPairing: () => Promise<void>;
  readonly account: {
    readonly signIn: (
      provider: K3RelayAccountProvider,
      desktop?: K3RelayAccountSignInInput["desktop"],
    ) => Promise<{ authorizeUrl: string }>;
    readonly signOut: () => Promise<void>;
    readonly state: () => Promise<K3RelayAccountState>;
    readonly awaitState: (
      predicate: (state: K3RelayAccountState) => boolean,
      timeoutMs?: number,
    ) => Promise<K3RelayAccountState>;
    readonly setApproval: (input: {
      readonly requireApproval: boolean;
      readonly acknowledgedRisk: boolean;
    }) => Promise<K3RelayAccountState>;
  };
  readonly dispose: () => Promise<void>;
}

interface RealHostTestkit {
  startK3RelayTestRelayHandle(
    overrides: object,
  ): Promise<{ url: string; dispose(): Promise<void> }>;
  startK3RelayTestHost(options: { readonly relayUrl: string }): Promise<RealHost>;
}

const load = <A>(relative: string) =>
  Effect.promise(
    async () =>
      (await import(
        /* @vite-ignore */ NodeURL.fileURLToPath(new URL(relative, import.meta.url))
      )) as A,
  );

const loadHostTestkit = load<RealHostTestkit>(
  "../../../../apps/server/src/relay/k3relay/k3relayHost.testkit.ts",
);
const loadAccountTestkit = load<AccountTestkit>(
  "../../../../infra/k3-relay/src/account.testkit.ts",
);

/** A fake provider and a relay with accounts on, for the scope. */
const startWorld = Effect.gen(function* () {
  const accounts = yield* loadAccountTestkit;
  const hosts = yield* loadHostTestkit;
  const fake = yield* Effect.acquireRelease(
    Effect.promise(() => accounts.startFakeProvider()),
    (provider) => Effect.promise(() => provider.close()),
  );
  const relay = yield* Effect.acquireRelease(
    Effect.promise(() => hosts.startK3RelayTestRelayHandle(accounts.accountConfig(fake))),
    (handle) => Effect.promise(() => handle.dispose()),
  );
  const relayHttp = relay.url.replace(/^ws:/u, "http:");
  /**
   * The browser: signs in at the provider, which sends it to the relay's public callback (served
   * here by the local relay), which sends it on to the app's return address.
   */
  const browse = (authorizeUrl: string) =>
    Effect.promise(async () => {
      const atProvider = await fetch(authorizeUrl, { redirect: "manual" });
      const toRelay = new URL(atProvider.headers.get("location") ?? "");
      expect(toRelay.origin).toBe(accounts.PUBLIC_URL);
      const atRelay = await fetch(`${relayHttp}${toRelay.pathname}${toRelay.search}`, {
        redirect: "manual",
      });
      expect(atRelay.status).toBe(302);
      return atRelay.headers.get("location") ?? "";
    });
  const startHost = Effect.acquireRelease(
    Effect.promise(() => hosts.startK3RelayTestHost({ relayUrl: relay.url })),
    (host) => Effect.promise(() => host.dispose()),
  );
  return { fake, relay, relayHttp, browse, startHost };
});

type World = Effect.Success<typeof startWorld>;

/** The host's user signs it in, in a browser on the host's machine. */
const signInHost = (
  world: World,
  host: RealHost,
  provider: K3RelayAccountProvider = "github",
  desktop?: K3RelayAccountSignInInput["desktop"],
) =>
  Effect.gen(function* () {
    const { authorizeUrl } = yield* Effect.promise(() => host.account.signIn(provider, desktop));
    const back = new URL(yield* world.browse(authorizeUrl));
    // The provider's answer comes back to this machine only.
    expect(back.hostname).toBe("127.0.0.1");
    const delivered = yield* Effect.promise(() => fetch(back));
    expect(delivered.status).toBe(200);
    const state = yield* Effect.promise(() =>
      host.account.awaitState(
        (next) => (next.signedIn || next.lastError !== null) && !next.signInPending,
      ),
    );
    expect(state.lastError).toBeNull();
    return state;
  });

const signInDevice = (world: World, provider: K3RelayAccountProvider = "github") =>
  Effect.gen(function* () {
    const started = yield* startK3RelayAccountSignIn({ relayUrl: world.relay.url, provider });
    const callback = yield* world.browse(started.authorizeUrl);
    expect(callback.startsWith("k3relay://account/callback?")).toBe(true);
    return yield* completeK3RelayAccountSignIn(started.pending, callback);
  });

// ── The device's platform pieces, as in realHost.test.ts ─────────────────────

const decodePublicJwk = Schema.decodeUnknownEffect(DpopPublicJwk);

const webCryptoDpopKey = Effect.gen(function* () {
  const signature = yield* Signature.Signature;
  const pair = yield* Effect.promise(
    () =>
      crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
        "sign",
        "verify",
      ]) as Promise<CryptoKeyPair>,
  );
  const publicJwk = yield* Effect.promise(() =>
    crypto.subtle.exportKey("jwk", pair.publicKey),
  ).pipe(Effect.flatMap(decodePublicJwk), Effect.orDie);
  const privateKey = yield* Signature.privateKeyFromCryptoKey(
    Signature.ecdsaP256,
    pair.privateKey,
  ).pipe(Effect.orDie);
  return {
    publicJwk,
    sign: (data) => signature.sign(privateKey, data).pipe(Effect.orDie),
  } satisfies DpopProof.DpopProofKey;
});

const layerDevice = Layer.mergeAll(
  layerTestCrypto,
  DeviceKeyStore.layerMemory(),
  FetchHttpClient.layer,
  DpopProof.layerSigner({ keyStore: "indexed-db", loadOrCreateKey: webCryptoDpopKey }).pipe(
    Layer.provide(
      Layer.mergeAll(Digest.layerWebCrypto, Signature.layerWebCrypto).pipe(
        Layer.provideMerge(SecureRandom.layerWebCrypto),
      ),
    ),
  ),
  SecureRandom.layerWebCrypto,
  Layer.succeed(ClientCapabilities.ClientPresentation, {
    metadata: { label: "Test phone", deviceType: "mobile" },
  }),
);

const HostRpcs = RpcGroup.make(
  Rpc.make("relayProbe.whoami", {
    success: Schema.Struct({ subject: Schema.String, transport: Schema.String }),
  }),
  Rpc.make(WS_METHODS.k3RelaySubscribe, {
    payload: Schema.Struct({}),
    success: K3RelayHostStateSchema,
    stream: true,
  }),
);

const openRpc = (transport: Parameters<typeof overTransport>[0] & object, accessToken: string) =>
  Effect.gen(function* () {
    const signer = yield* ManagedRelay.ManagedRelayDpopSigner;
    const url = yield* resolveRemoteDpopWebSocketConnectionUrl({
      wsBaseUrl: K3RELAY_VIRTUAL_WS_ORIGIN,
      httpBaseUrl: K3_RELAY_PROVISIONAL_ORIGIN,
      accessToken,
      createProof: (input) => signer.createProof(input),
    }).pipe(overTransport(transport));
    const protocol = yield* Layer.build(
      Layer.effect(
        RpcClient.Protocol,
        RpcClient.makeProtocolSocket({ retryTransientErrors: false }),
      ).pipe(
        Layer.provide(Socket.layerWebSocket(url)),
        Layer.provide(
          Layer.succeed(Socket.WebSocketConstructor, (socketUrl, options) =>
            transport.webSocketConstructor(
              socketUrl,
              typeof options === "string" || Array.isArray(options) ? options : undefined,
            ),
          ),
        ),
        Layer.provide(RpcSerialization.layerJson),
      ),
    );
    return yield* RpcClient.make(HostRpcs).pipe(Effect.provide(protocol));
  });

/** Knocks through the account and reports the code the device shows. */
const knock = (session: K3RelayAccountSession, host: RealHost, approvalTimeoutMs?: number) =>
  Effect.gen(function* () {
    const progress = yield* Queue.unbounded<K3RelayPairingProgress>();
    const listed = yield* listK3RelayAccountHosts(session);
    const entry = listed.find((candidate) => candidate.hostId === host.hostId);
    assert(entry !== undefined);
    const fiber = yield* connectK3RelayAccountHost(
      session,
      entry,
      { deviceName: "Kino's phone", ...(approvalTimeoutMs ? { approvalTimeoutMs } : {}) },
      (next) => Queue.offer(progress, next).pipe(Effect.asVoid),
    ).pipe(Effect.forkScoped);
    const deviceCode = Effect.gen(function* () {
      while (true) {
        const next = yield* Queue.take(progress);
        if (next.phase === "awaiting-approval") return next.confirmationCode;
      }
    });
    return { fiber, deviceCode };
  });

describe("K3 Relay accounts, end to end", () => {
  it.live("K3 Connect の発見だけでは操作できず、承認後に双方向で到達し、ログアウトで切れる", () =>
    Effect.gen(function* () {
      const world = yield* startWorld;
      const a = yield* world.startHost;
      const b = yield* world.startHost;
      yield* signInHost(world, a);
      expect(yield* Effect.promise(a.discoverPeers)).toEqual([]);
      yield* signInHost(world, b);
      expect(yield* Effect.promise(a.discoverPeers)).toMatchObject([
        { hostId: b.hostId, environmentId: b.environmentId, status: "approval-required" },
      ]);
      yield* Effect.promise(() => b.awaitState((state) => state.activeSessions === 1));
      expect(yield* Effect.promise(() => a.peerReachable(b.environmentId))).toBe(false);
      for (const [from, to] of [
        [a, b],
        [b, a],
      ] as const) {
        const code = yield* Effect.promise(to.peerCode);
        expect(yield* Effect.promise(() => from.linkPeer(to.hostId, to.environmentId, code))).toBe(
          "approval-required",
        );
        expect(yield* Effect.promise(() => from.peerReachable(to.environmentId))).toBe(true);
        expect(yield* Effect.promise(() => from.peerProbe(to.environmentId))).toEqual({
          mode: "approval-required",
          relay: true,
        });
      }
      expect(yield* Effect.promise(() => a.peerUpload(b.environmentId))).toBe(204);
      expect(yield* Effect.promise(() => a.unlinkPeer(b.environmentId))).toBe(true);
      expect(yield* Effect.promise(() => a.peerReachable(b.environmentId))).toBe(false);
      expect(yield* Effect.promise(() => b.peerReachable(a.environmentId))).toBe(true);
      const renewed = yield* Effect.promise(b.peerCode);
      yield* Effect.promise(() => a.linkPeer(b.hostId, b.environmentId, renewed));
      expect(yield* Effect.promise(() => a.peerReachable(b.environmentId))).toBe(true);
      const toA = yield* Effect.promise(() => b.directProbe(a));
      const toB = yield* Effect.promise(() => a.directProbe(b));
      expect(yield* Effect.promise(toA)).toBe(true);
      expect(yield* Effect.promise(toB)).toBe(true);
      yield* Effect.promise(b.account.signOut);
      expect(yield* Effect.promise(toA)).toBe(false);
      yield* Effect.promise(() => b.awaitState((state) => state.activeSessions === 0));
      expect(yield* Effect.promise(toB)).toBe(false);
      expect(yield* Effect.promise(() => a.peerReachable(b.environmentId))).toBe(false);
      expect(yield* Effect.promise(() => b.peerReachable(a.environmentId))).toBe(false);
      yield* signInHost(world, b);
      expect(
        yield* Effect.promise(() =>
          b.directProbe(a).then(
            () => null,
            (error: unknown) => String(error),
          ),
        ),
      ).toContain("session changed");
      expect(yield* Effect.promise(toB)).toBe(false);
      expect(yield* Effect.promise(toA)).toBe(false);
      expect(yield* Effect.promise(() => a.peerReachable(b.environmentId))).toBe(true);
      expect(
        yield* Effect.promise(() =>
          a.peerProbe(b.environmentId).then(
            () => null,
            (error: unknown) => String(error),
          ),
        ),
      ).toContain("no longer accepts");
      yield* Effect.promise(() => b.awaitState((state) => state.activeSessions === 1));
      const newCode = yield* Effect.promise(a.peerCode);
      // 再承認時に直通アドレスしか提示されなくても、元のリレー経路を新しいセッションで検証する。
      yield* Effect.promise(() => b.linkPeer(null, a.environmentId, newCode));
      expect(yield* Effect.promise(() => b.peerProbe(a.environmentId))).toMatchObject({
        relay: true,
      });
      const directToA = yield* Effect.promise(() => b.directProbe(a));
      expect(yield* Effect.promise(directToA)).toBe(true);
      yield* Effect.promise(a.disableConnect);
      expect(yield* Effect.promise(directToA)).toBe(false);
      yield* Effect.promise(() => b.awaitState((state) => state.activeSessions === 0, 5000));
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerDevice, layerWebSocketGlobal))),
  );
  it.live("同じ端末でログインし直すと以前のセッションだけが失効する", () =>
    Effect.gen(function* () {
      const world = yield* startWorld;
      const first = yield* signInDevice(world);
      const next = yield* signInDevice(world);
      expect(first.keyId).not.toBe(next.keyId);
      expect(next.accountId).toBe(first.accountId);
      expect((yield* Effect.exit(listK3RelayAccountHosts(first)))._tag).toBe("Failure");
      expect(yield* listK3RelayAccountHosts(next)).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerDevice, layerWebSocketGlobal))),
  );
  it.live("PCで一度だけログインし、別のPCに承認後に接続する", () =>
    Effect.gen(function* () {
      const world = yield* startWorld;
      const host = yield* world.startHost;
      yield* signInHost(world, host, "kinocode");
      const desktop = yield* world.startHost;
      const { pending } = yield* startK3RelayAccountSignIn({
        relayUrl: world.relay.url,
        provider: "kinocode",
        desktop: true,
      });
      const signedIn = yield* signInHost(world, desktop, "kinocode", {
        alg: pending.signer.alg,
        key: encodeBase64url(pending.signer.publicKey),
        challenge: pkceChallenge(pending.verifier),
      });
      expect(signedIn).toMatchObject({
        signedIn: true,
        provider: "kinocode",
        requireApproval: true,
      });

      const automatic = yield* Effect.promise(() =>
        desktop.account.awaitState((next) => next.directory !== undefined),
      );
      expect(automatic.directory?.hosts.map((entry) => entry.hostId).toSorted()).toEqual(
        [host.hostId, desktop.hostId].toSorted(),
      );
      assert.isDefined(signedIn.desktopCode);
      const callback = new URL(pending.redirect);
      callback.searchParams.set("code", signedIn.desktopCode.code);
      callback.searchParams.set("state", pending.appState);
      const session = yield* completeK3RelayAccountSignIn(pending, callback.toString());
      expect(session.accountId).toBe(signedIn.accountId);
      expect(
        (yield* Effect.exit(completeK3RelayAccountSignIn(pending, callback.toString())))._tag,
      ).toBe("Failure");
      const listed = yield* listK3RelayAccountHosts(session);
      expect(listed.map((entry) => entry.hostId).toSorted()).toEqual(
        [host.hostId, desktop.hostId].toSorted(),
      );

      const { fiber, deviceCode } = yield* knock(session, host);
      const code = yield* deviceCode;
      const waiting = (yield* Effect.promise(() =>
        host.awaitState((state) => state.pairing.phase === "awaiting-approval"),
      )).pairing;
      assert(waiting.phase === "awaiting-approval");
      // The same code on both screens; the name came over E2EE, not through the relay.
      expect(waiting.confirmationCode).toBe(code);
      expect(waiting.deviceName).toBe("Kino's phone");
      const accountState = yield* Effect.promise(() =>
        host.account.awaitState((state) => state.pendingDevice !== null),
      );
      expect(accountState.pendingDevice).toEqual({ deviceId: waiting.deviceId, oneTap: false });
      // Nothing is in the ledger until the user approves.
      expect((yield* Effect.promise(() => host.state())).devices).toEqual([]);

      // No "Add device" window was open, so the user compares codes: approving needs the code.
      expect(waiting.approval).toBe("compare-code");
      const withoutCode = yield* Effect.promise(() =>
        host.approvePairing(waiting.deviceId).then(
          () => null,
          (error: unknown) => error,
        ),
      );
      expect(withoutCode).toMatchObject({ failure: "confirmation-required" });
      yield* Effect.promise(() => host.approvePairing(waiting.deviceId, waiting.confirmationCode));
      const paired = yield* Fiber.join(fiber);
      expect(deviceIdFromPublicKey(paired.signer.alg, paired.signer.publicKey)).toBe(
        waiting.deviceId,
      );

      const registration = yield* redeemK3RelayPairing(paired);
      expect(registration.target.environmentId).toBe(host.environmentId);
      const tunnel = yield* openK3RelayTunnel(yield* k3relayTunnelInput(registration.profile));
      const rpc = yield* openRpc(tunnel.transport, registration.credential.accessToken);
      expect(yield* rpc["relayProbe.whoami"]()).toEqual({
        subject: `relay-paired-device:${waiting.deviceId}`,
        transport: "k3relay",
      });
      expect((yield* Effect.promise(() => host.account.state())).pendingDevice).toBeNull();
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerDevice, layerWebSocketGlobal))),
  );

  it.live("制御接続だけが再接続しても同じ確認コードで承認できる", () =>
    Effect.gen(function* () {
      const world = yield* startWorld;
      // Observe only this test relay's host control upgrade, never the pairing data socket.
      const authority = new URL(world.relay.url).host;
      let control: NodeHttp.ClientRequest["socket"] | undefined;
      const observe = (message: unknown) => {
        const { request } = message as { request: NodeHttp.ClientRequest };
        if (request.path === "/v1/host/control" && request.getHeader("host") === authority) {
          control = request.socket;
        }
      };
      const channel = NodeDiagnosticsChannel.channel("http.client.request.start");
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          channel.subscribe(observe);
        }),
        () =>
          Effect.sync(() => {
            channel.unsubscribe(observe);
          }),
      );
      const host = yield* world.startHost;
      yield* signInHost(world, host, "kinocode");
      const session = yield* signInDevice(world, "kinocode");
      const { fiber, deviceCode } = yield* knock(session, host);
      const code = yield* deviceCode;
      const waiting = (yield* Effect.promise(() =>
        host.awaitState((s) => s.pairing.phase === "awaiting-approval"),
      )).pairing;
      assert(waiting.phase === "awaiting-approval");
      assert(control);
      control.destroy();
      yield* Effect.promise(() => host.awaitState((s) => s.status === "disconnected"));
      const online = yield* Effect.promise(() => host.awaitState((s) => s.status === "connected"));
      expect(online.pairing).toEqual(waiting);
      yield* Effect.promise(() => host.approvePairing(waiting.deviceId, code));
      const paired = yield* Fiber.join(fiber);
      expect(deviceIdFromPublicKey(paired.signer.alg, paired.signer.publicKey)).toBe(
        waiting.deviceId,
      );
      const registration = yield* redeemK3RelayPairing(paired);
      expect(registration.target.environmentId).toBe(host.environmentId);
      const tunnel = yield* openK3RelayTunnel(yield* k3relayTunnelInput(registration.profile));
      const rpc = yield* openRpc(tunnel.transport, registration.credential.accessToken);
      expect(yield* rpc["relayProbe.whoami"]()).toEqual({
        subject: `relay-paired-device:${waiting.deviceId}`,
        transport: "k3relay",
      });
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerDevice, layerWebSocketGlobal))),
  );

  it.live("承認待ちで端末が切断したらPC側で要求を取り下げ、再接続時は古い警告を消す", () =>
    Effect.gen(function* () {
      const world = yield* startWorld;
      const host = yield* world.startHost;
      yield* signInHost(world, host, "kinocode");
      const session = yield* signInDevice(world, "kinocode");
      const first = yield* knock(session, host);
      yield* Effect.promise(() => host.account.awaitState((s) => s.pendingDevice !== null));
      yield* Fiber.interrupt(first.fiber);
      const lost = yield* Effect.promise(() =>
        host.account.awaitState((s) => s.lastPairingInterruptedAt !== undefined),
      );
      expect(lost.pendingDevice).toBeNull();
      const next = yield* knock(session, host);
      const retry = yield* Effect.promise(() =>
        host.account.awaitState((s) => s.pendingDevice !== null),
      );
      expect(retry.lastPairingInterruptedAt).toBeUndefined();
      yield* Fiber.interrupt(next.fiber);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerDevice, layerWebSocketGlobal))),
  );

  it.live("PC側の切断を初期接続失敗と区別して承認中の診断情報を残す", () =>
    Effect.gen(function* () {
      const world = yield* startWorld;
      const host = yield* world.startHost;
      yield* signInHost(world, host, "kinocode");
      const session = yield* signInDevice(world, "kinocode");
      const { fiber } = yield* knock(session, host);
      yield* Effect.promise(() => host.account.awaitState((s) => s.pendingDevice !== null));
      yield* Effect.promise(() => host.dispose());
      const exit = yield* Fiber.await(fiber);
      assert(Exit.isFailure(exit));
      const error = Exit.findErrorOption(exit);
      assert(error._tag === "Some");
      expect(error.value).toMatchObject({
        reason: "approval-interrupted",
        diagnostic: {
          stage: "approval",
          elapsedMs: expect.any(Number),
          transport: expect.stringMatching(/^(read|close)$/u),
        },
      });
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerDevice, layerWebSocketGlobal))),
  );

  it.live(
    "gets a signed-in device no further than the host's approval: rejected means no grant",
    () =>
      Effect.gen(function* () {
        const world = yield* startWorld;
        const host = yield* world.startHost;
        yield* signInHost(world, host);
        const session = yield* signInDevice(world);
        const { fiber, deviceCode } = yield* knock(session, host);
        yield* deviceCode;
        yield* Effect.promise(() =>
          host.awaitState((state) => state.pairing.phase === "awaiting-approval"),
        );
        yield* Effect.promise(() => host.rejectPairing());
        const exit = yield* Fiber.await(fiber);
        assert(Exit.isFailure(exit));
        expect(JSON.stringify(exit.cause)).toContain('"reason":"rejected"');
        expect(JSON.stringify(exit.cause)).toContain('"stage":"reply"');
        expect((yield* Effect.promise(() => host.state())).devices).toEqual([]);
      }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerDevice, layerWebSocketGlobal))),
  );

  it.live(
    "refuses account devices once the host signed out, and hosts on other accounts are never listed",
    () =>
      Effect.gen(function* () {
        const world = yield* startWorld;
        const host = yield* world.startHost;
        yield* signInHost(world, host);
        world.fake.user = { ...world.fake.user, id: "777000111", login: "someone-else" };
        const stranger = yield* signInDevice(world);
        expect(yield* listK3RelayAccountHosts(stranger)).toEqual([]);

        world.fake.user = { ...world.fake.user, id: "583231" };
        const session = yield* signInDevice(world);
        const [entry] = yield* listK3RelayAccountHosts(session);
        assert(entry !== undefined);
        yield* Effect.promise(() => host.account.signOut());
        // Signing out takes the host off the account's list at the relay...
        expect(yield* listK3RelayAccountHosts(session)).toEqual([]);
        // ...and a device that listed it before gets nowhere.
        const exit = yield* Effect.exit(
          connectK3RelayAccountHost(
            session,
            entry,
            { deviceName: "Late phone" },
            () => Effect.void,
          ),
        );
        assert(Exit.isFailure(exit));
        expect((yield* Effect.promise(() => host.state())).pairing.phase).not.toBe(
          "awaiting-approval",
        );
      }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerDevice, layerWebSocketGlobal))),
  );

  it.live('lets the first account device in an open "Add device" window in with one tap', () =>
    Effect.gen(function* () {
      const world = yield* startWorld;
      const host = yield* world.startHost;
      yield* signInHost(world, host);
      yield* Effect.promise(() => host.createPairingOffer());

      const session = yield* signInDevice(world);
      const { fiber, deviceCode } = yield* knock(session, host);
      yield* deviceCode;
      const waiting = (yield* Effect.promise(() =>
        host.awaitState((state) => state.pairing.phase === "awaiting-approval"),
      )).pairing;
      assert(waiting.phase === "awaiting-approval");
      expect(waiting.approval).toBe("one-tap");
      const accountState = yield* Effect.promise(() =>
        host.account.awaitState((state) => state.pendingDevice !== null),
      );
      expect(accountState.pendingDevice).toEqual({ deviceId: waiting.deviceId, oneTap: true });

      yield* Effect.promise(() => host.approvePairing(waiting.deviceId));
      const paired = yield* Fiber.join(fiber);
      expect(deviceIdFromPublicKey(paired.signer.alg, paired.signer.publicKey)).toBe(
        waiting.deviceId,
      );
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerDevice, layerWebSocketGlobal))),
  );

  it.live("approves without the user only after an acknowledged opt-out", () =>
    Effect.gen(function* () {
      const world = yield* startWorld;
      const host = yield* world.startHost;
      yield* signInHost(world, host);
      const refused = yield* Effect.exit(
        Effect.promise(() =>
          host.account.setApproval({ requireApproval: false, acknowledgedRisk: false }),
        ),
      );
      assert(Exit.isFailure(refused));
      expect((yield* Effect.promise(() => host.account.state())).requireApproval).toBe(true);
      const off = yield* Effect.promise(() =>
        host.account.setApproval({ requireApproval: false, acknowledgedRisk: true }),
      );
      expect(off.requireApproval).toBe(false);
      expect(off.approvalOptOutAt).not.toBeNull();
      // The relay state on the host's settings screen follows the account's policy.
      yield* Effect.promise(() => host.awaitState((state) => !state.requireApproval));

      const session = yield* signInDevice(world);
      const { fiber } = yield* knock(session, host);
      const paired = yield* Fiber.join(fiber);
      const deviceId = deviceIdFromPublicKey(paired.signer.alg, paired.signer.publicKey);
      expect((yield* Effect.promise(() => host.state())).devices).toEqual([
        expect.objectContaining({ deviceId, status: "active" }),
      ]);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerDevice, layerWebSocketGlobal))),
  );

  it.live("rolls back only the fresh route if another tab signs out during registration", () =>
    Effect.gen(function* () {
      const world = yield* startWorld;
      const host = yield* world.startHost;
      yield* signInHost(world, host);
      yield* Effect.promise(() =>
        host.account.setApproval({ requireApproval: false, acknowledgedRisk: true }),
      );
      const session = yield* signInDevice(world);
      const { fiber } = yield* knock(session, host);
      const paired = yield* Fiber.join(fiber);
      const removed: string[] = [];
      let active = true;
      const registry: Pick<EnvironmentRegistry["Service"], "register" | "removeRoute"> = {
        register: () =>
          Effect.sync(() => {
            active = false;
            return true;
          }),
        removeRoute: (_id: string, routeId: string) =>
          Effect.sync(() => {
            removed.push(routeId);
          }),
      };
      const exit = yield* Effect.exit(
        saveK3RelayPairedDevice(
          paired,
          null,
          "k3-account",
          Effect.suspend(() => (active ? Effect.void : Effect.interrupt)),
        ).pipe(
          Effect.provideService(EnvironmentRegistry, registry as EnvironmentRegistry["Service"]),
        ),
      );
      assert(Exit.isFailure(exit));
      expect(removed).toEqual([
        `k3relay:${host.hostId}:${deviceIdFromPublicKey(paired.signer.alg, paired.signer.publicKey)}`,
      ]);
      const keys = yield* DeviceKeyStore.DeviceKeyStore;
      expect((yield* keys.load(paired.keyId))._tag).toBe("None");
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerDevice, layerWebSocketGlobal))),
  );

  it.live(
    "バックグラウンド切断後にPC側で承認しても再接続で結果を回収し、ホスト一覧から削除もできる",
    () =>
      Effect.gen(function* () {
        const world = yield* startWorld;
        const host = yield* world.startHost;
        yield* signInHost(world, host, "kinocode");
        const session = yield* signInDevice(world, "kinocode");

        const listed = yield* listK3RelayAccountHosts(session);
        expect(listed).toEqual([
          expect.objectContaining({
            hostId: host.hostId,
            online: true,
          }),
        ]);

        const openedSockets: Array<globalThis.WebSocket> = [];
        const trackingWsLayer = Layer.succeed(Socket.WebSocketConstructor, (url, options) => {
          const ws = new globalThis.WebSocket(
            url,
            typeof options === "string" || Array.isArray(options) ? options : undefined,
          );
          openedSockets.push(ws);
          return ws as unknown as Socket.WebSocketLike;
        });

        const entry = listed[0]!;
        const codes = yield* Queue.unbounded<string>();
        const fiber = yield* Effect.forkChild(
          connectK3RelayAccountHost(
            session,
            entry,
            { deviceName: "Background phone", reconnectDelayMs: 400 },
            (progress) =>
              progress.phase === "awaiting-approval"
                ? Queue.offer(codes, progress.confirmationCode).pipe(Effect.asVoid)
                : Effect.void,
          ).pipe(Effect.provide(trackingWsLayer)),
        );
        const code = yield* Queue.take(codes);
        const waiting = (yield* Effect.promise(() =>
          host.awaitState((s) => s.pairing.phase === "awaiting-approval"),
        )).pairing;
        assert(waiting.phase === "awaiting-approval");
        expect(waiting.confirmationCode).toBe(code);

        // バックグラウンド移行による OS 側の WebSocket 強制切断を再現（明示的キャンセルなし）。
        const firstSocket = openedSockets[0];
        assert(firstSocket !== undefined);
        const closed = new Promise<void>((resolve) => {
          firstSocket.addEventListener("close", () => resolve(), { once: true });
        });
        firstSocket.close();
        yield* Effect.promise(() => closed);

        // 切断直後でも PC 側の承認待ちは消えずに残り、そのまま元の確認コードで承認できる。
        expect((yield* Effect.promise(() => host.state())).pairing).toEqual(waiting);
        yield* Effect.promise(() => host.approvePairing(waiting.deviceId, code));

        // モバイルが再接続した際に、承認済み結果をそのまま回収してペアリングを完了する。
        const paired = yield* Fiber.join(fiber);
        expect(openedSockets.length).toBeGreaterThanOrEqual(2);
        expect(deviceIdFromPublicKey(paired.signer.alg, paired.signer.publicKey)).toBe(
          waiting.deviceId,
        );

        // 不要になったホストをアカウント一覧から削除できる。
        yield* removeK3RelayAccountHost(session, host.hostId);
        expect(yield* listK3RelayAccountHosts(session)).toEqual([]);
      }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerDevice, layerWebSocketGlobal))),
  );

  it.live(
    "ハーフオープン切断（ホスト送信成功後に端末が応答を取りこぼす状態）でも再接続で承認結果を回収して接続できる",
    () =>
      Effect.gen(function* () {
        const world = yield* startWorld;
        const host = yield* world.startHost;
        yield* signInHost(world, host, "kinocode");
        const session = yield* signInDevice(world, "kinocode");
        const listed = yield* listK3RelayAccountHosts(session);
        const entry = listed[0]!;

        let socketCount = 0;
        let dropFirstSocketMessages = false;
        const halfOpenWsLayer = Layer.succeed(Socket.WebSocketConstructor, (url, options) => {
          const index = socketCount++;
          const ws = new globalThis.WebSocket(
            url,
            typeof options === "string" || Array.isArray(options) ? options : undefined,
          );
          if (index !== 0) return ws as unknown as Socket.WebSocketLike;
          const originalAdd = ws.addEventListener.bind(ws);
          ws.addEventListener = ((
            type: string,
            listener: EventListenerOrEventListenerObject | null,
            opts?: boolean | AddEventListenerOptions,
          ) => {
            if (type === "message" && typeof listener === "function") {
              originalAdd(
                type,
                (event) => {
                  if (dropFirstSocketMessages) {
                    ws.close();
                    return;
                  }
                  listener(event);
                },
                opts,
              );
              return;
            }
            originalAdd(type, listener as EventListenerOrEventListenerObject, opts);
          }) as typeof ws.addEventListener;
          return ws as unknown as Socket.WebSocketLike;
        });

        const codes = yield* Queue.unbounded<string>();
        const fiber = yield* Effect.forkChild(
          connectK3RelayAccountHost(
            session,
            entry,
            { deviceName: "Half-open phone", reconnectDelayMs: 250 },
            (progress) =>
              progress.phase === "awaiting-approval"
                ? Queue.offer(codes, progress.confirmationCode).pipe(Effect.asVoid)
                : Effect.void,
          ).pipe(Effect.provide(halfOpenWsLayer)),
        );
        const code = yield* Queue.take(codes);
        const waiting = (yield* Effect.promise(() =>
          host.awaitState((s) => s.pairing.phase === "awaiting-approval"),
        )).pairing;
        assert(waiting.phase === "awaiting-approval");
        expect(waiting.confirmationCode).toBe(code);

        // ソケットを開いたまま受信だけ止めて PC 側で承認する（ホストの writer.write は成功するが端末には届かない）。
        dropFirstSocketMessages = true;
        yield* Effect.promise(() => host.approvePairing(waiting.deviceId, code));

        // 2 本目のソケット（account-claim-resume）で承認済み結果を回収し、実トンネル接続まで完了できる。
        const paired = yield* Fiber.join(fiber);
        expect(socketCount).toBeGreaterThanOrEqual(2);
        expect(deviceIdFromPublicKey(paired.signer.alg, paired.signer.publicKey)).toBe(
          waiting.deviceId,
        );
        const registration = yield* redeemK3RelayPairing(paired);
        const tunnel = yield* openK3RelayTunnel(yield* k3relayTunnelInput(registration.profile));
        const rpc = yield* openRpc(tunnel.transport, registration.credential.accessToken);
        expect(yield* rpc["relayProbe.whoami"]()).toEqual({
          subject: `relay-paired-device:${waiting.deviceId}`,
          transport: "k3relay",
        });
      }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerDevice, layerWebSocketGlobal))),
  );
});
