import {
  K3_RELAY_PROVISIONAL_ORIGIN,
  PEER_LINK_THREAD_STREAM_ROUTE,
  k3RelayE2eeEnvironmentId,
  managedCapabilityDenial,
} from "@t3tools/contracts";
import { makeMuxClient, makeMuxFetch } from "@t3tools/shared/mux";
import {
  decodeBase64url,
  encodeBase64url,
  relayHostId,
  relaySigningInput,
} from "@t3tools/shared/relay";
import {
  deviceSignerFromKeypair,
  layerE2eeCrypto,
  requireAuthenticatedDevice,
  wrapClientSocketWithE2eeV2,
} from "@t3tools/shared/socketE2ee";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as RcMap from "effect/RcMap";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";
import * as HttpClient from "effect/http/HttpClient";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as ServerE2eeIdentity from "../../auth/ServerE2eeIdentity.ts";
import * as ServerConfig from "../../config.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import * as ManagedLimits from "../../policy/managedLimits.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { decodeRelayAccountFile, postHostJson, signedHostBody } from "./hostEnrollment.ts";
import { relayEndpoints, signWithHostSeed } from "./hostRegistration.ts";
import { relayStateDirectory } from "./RelayDeviceLedger.ts";
import { openRelayWebSocket } from "./relaySockets.ts";

const decodeDirectory = Schema.decodeUnknownOption(
  Schema.Struct({
    hosts: Schema.Array(
      Schema.Struct({
        hostId: Schema.String,
        hk: Schema.String,
        online: Schema.Boolean,
        hostName: Schema.NullOr(Schema.String),
      }),
    ),
  }),
);

export const peerAddress = (origin: string) =>
  /^https:\/\/([a-z2-7]{32})(?:\.(\d+))?\.k3-peer\.invalid$/u.exec(origin);

export const makeDirectory = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const settings = yield* ServerSettings.ServerSettingsService;
  const policy = yield* Effect.serviceOption(ManagedPolicy.ManagedPolicy);
  const identity = yield* ServerE2eeIdentity.ServerE2eeIdentity;
  const file = path.join(relayStateDirectory(config.stateDir, path), "account.json");
  const services = yield* Effect.context<HttpClient.HttpClient | SecureRandom.SecureRandom>();
  const local = Effect.gen(function* () {
    if (
      Option.isNone(policy) ||
      !ManagedLimits.allowsRelay(policy.value) ||
      managedCapabilityDenial(settings.managedPolicy, "linkedEnvironments") !== undefined
    )
      return null;
    const relay = (yield* settings.getSettings).relay;
    const endpoints = relay.enabled ? relayEndpoints(relay.url) : null;
    if (!endpoints) return null;
    const account = Option.getOrNull(decodeRelayAccountFile(yield* fs.readFileString(file)));
    if (!account || account.relayUrl !== endpoints.http) return null;
    return { account, endpoints };
  }).pipe(Effect.orElseSucceed(() => null));
  const directory = Effect.gen(function* () {
    const here = yield* local;
    if (!here) return null;
    const keys = yield* identity.getKeypair;
    const route = "/v1/account/peers";
    const request = yield* signedHostBody({
      path: route,
      seed: keys.seed,
      hostKey: keys.publicKey,
      params: [["ownerId", here.account.accountId]],
    });
    const reply = yield* postHostJson(here.endpoints.http + route, request);
    const decoded = Option.getOrNull(decodeDirectory(reply.json));
    const current = yield* local;
    if (
      reply.status !== 200 ||
      !decoded ||
      current?.account.accountId !== here.account.accountId ||
      current.account.signedInAt !== here.account.signedInAt ||
      current.account.relayUrl !== here.account.relayUrl
    )
      return null;
    const hosts = decoded.hosts.flatMap((host) => {
      const key = decodeBase64url(host.hk, 32);
      return key && relayHostId(key) === host.hostId && host.hostId !== relayHostId(keys.publicKey)
        ? [{ ...host, key }]
        : [];
    });
    return { ...here, hosts, keys };
  }).pipe(
    Effect.provide(services),
    Effect.timeout("5 seconds"),
    Effect.orElseSucceed(() => null),
  );
  return { local, directory };
});

const encodeAuth = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const nonceFrame = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ type: Schema.Literal("nonce"), nonce: Schema.String })),
);
const accepted = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ type: Schema.Literal("accepted") })),
);

export const make = Effect.gen(function* () {
  const { local, directory } = yield* makeDirectory;
  const ownerScope = yield* Effect.scope;
  const open = Effect.fn("PeerTransport.open")(function* (origin: string) {
    const match = peerAddress(origin);
    const current = yield* directory;
    const host = current?.hosts.find((h) => h.hostId === match?.[1]);
    if (!current || !host?.online || match?.[2] !== String(current.account.signedInAt))
      return yield* Effect.fail("offline");
    const { keys, account, endpoints } = current;
    const raw = yield* openRelayWebSocket(endpoints.ws + "/v1/client/" + host.hostId + "?peer=1", {
      maxPayload: 65536,
    });
    const reader = yield* raw.reader;
    const writer = yield* raw.writer;
    const challenge = Option.getOrNull(nonceFrame((yield* reader.pull)[0]));
    const nonce = decodeBase64url(challenge?.nonce, 32);
    if (!nonce) return yield* Effect.fail("challenge");
    const sig = signWithHostSeed(
      keys.seed,
      relaySigningInput("k3relay-v1/peer", host.hostId, account.accountId, nonce),
    );
    yield* writer.write(
      yield* encodeAuth({
        type: "auth",
        alg: "ed25519",
        dk: encodeBase64url(keys.publicKey),
        token: account.accountId,
        sig: encodeBase64url(sig),
      }),
    );
    const [reply, ...pending] = yield* reader.pull;
    if (Option.isNone(accepted(reply))) return yield* Effect.fail("rejected");
    const socket = Socket.make({
      writer: raw.writer,
      reader: Effect.succeed({
        upgrade: reader.upgrade,
        pull: Effect.suspend(() => {
          const [first, ...rest] = pending.splice(0);
          return first === undefined ? reader.pull : Effect.succeed([first, ...rest] as const);
        }),
      }),
    });
    const channel = yield* wrapClientSocketWithE2eeV2(socket, {
      environmentId: k3RelayE2eeEnvironmentId(host.hostId),
      expectedServerIdentityKey: host.key,
      device: deviceSignerFromKeypair({
        alg: "ed25519",
        secretKey: keys.seed,
        publicKey: keys.publicKey,
      }),
    });
    const mux = yield* makeMuxClient({ socket: requireAuthenticatedDevice(channel) });
    yield* channel.sessionInfo;
    let closed = false;
    yield* mux.closed.pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          closed = true;
        }),
      ),
      Effect.forkScoped,
    );
    return {
      fetch: makeMuxFetch(mux, { baseUrl: K3_RELAY_PROVISIONAL_ORIGIN }),
      account,
      closed: () => closed,
    };
  });
  const channels = yield* RcMap.make({
    lookup: (origin: string) =>
      open(origin).pipe(Effect.provide(layerE2eeCrypto), Effect.timeout("12 seconds")),
    idleTimeToLive: "10 seconds",
  });
  const acquire = Effect.fn("PeerTransport.acquire")(function* (origin: string) {
    let channel = yield* RcMap.get(channels, origin);
    if (channel.closed()) {
      yield* RcMap.invalidate(channels, origin);
      channel = yield* RcMap.get(channels, origin);
    }
    const current = yield* local;
    if (
      !current ||
      current.account.accountId !== channel.account.accountId ||
      current.account.signedInAt !== channel.account.signedInAt ||
      current.account.relayUrl !== channel.account.relayUrl
    ) {
      yield* RcMap.invalidate(channels, origin);
      return yield* Effect.fail("signed out");
    }
    return channel.fetch;
  });
  const run = Effect.runPromiseWith(yield* Effect.context<never>());
  const fetchPeer: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const scope = await run(Scope.fork(ownerScope, "sequential"));
    const close = () => run(Scope.close(scope, Exit.void));
    try {
      const transport = await run(acquire(url.origin).pipe(Scope.provide(scope)), {
        signal: init?.signal ?? undefined,
      });
      const response = await transport(input, init);
      if (!response.body) {
        await close();
        return response;
      }
      const reader = response.body.getReader();
      // MCP の初期化などはヘッダーしか読まないため、有限の応答はここで読み切って閉じる。
      if (url.pathname !== PEER_LINK_THREAD_STREAM_ROUTE || !response.ok) {
        const chunks: Uint8Array[] = [];
        let bytes = 0;
        while (true) {
          const next = await reader.read();
          if (next.done) break;
          bytes += next.value.byteLength;
          if (bytes > 64 * 1024 * 1024) throw new TypeError("K3 Connect response too large");
          chunks.push(next.value);
        }
        await close();
        return new Response(Buffer.concat(chunks), response);
      }
      return new Response(
        new ReadableStream<Uint8Array>({
          async pull(controller) {
            try {
              const next = await reader.read();
              if (next.done) {
                controller.close();
                await close();
              } else controller.enqueue(next.value);
            } catch (error) {
              controller.error(error);
              await close();
            }
          },
          async cancel() {
            try {
              await reader.cancel();
            } finally {
              await close();
            }
          },
        }),
        response,
      );
    } catch {
      await close();
      throw new TypeError("K3 Connect peer unavailable");
    }
  };
  return { local, directory, fetchPeer };
});
