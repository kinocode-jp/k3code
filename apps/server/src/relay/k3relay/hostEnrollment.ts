import * as NodeOS from "node:os";

import {
  K3RelayAccountError,
  type K3RelayAccountFailure,
  K3RelayAccountProvider,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest } from "effect/http";

import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import {
  decodeBase64url,
  encodeBase64url,
  hostRequestConfirmationCode,
  hostRequestSigningInput,
  isAccountProvider,
  isRelayId,
  relayHostId,
} from "@t3tools/shared/relay";

import { relayEndpoints, signWithHostSeed } from "./hostRegistration.ts";

const HOST_REQUEST_FILE = "host-request.json";
const MAX_RESPONSE_BYTES = 64 * 1024;

export const RelayAccountFileSchema = Schema.Struct({
  version: Schema.Literal(1),
  relayUrl: Schema.String,
  issuer: Schema.String,
  accountId: Schema.String,
  accountKey: Schema.String,
  provider: Schema.NullOr(K3RelayAccountProvider),
  signedInAt: Schema.Number,
});
export type RelayAccountFile = typeof RelayAccountFileSchema.Type;
export const decodeRelayAccountFile = Schema.decodeUnknownOption(
  Schema.fromJsonString(RelayAccountFileSchema),
);
export const encodeRelayAccountFile = Schema.encodeSync(
  Schema.fromJsonString(RelayAccountFileSchema),
);

const WellKnownRelayAccountSchema = Schema.Struct({
  desktopSignIn: Schema.optionalKey(Schema.Boolean),
  accounts: Schema.optionalKey(
    Schema.Struct({
      providers: Schema.Array(Schema.String),
      issuer: Schema.String,
      key: Schema.String,
    }),
  ),
});
const decodeWellKnownRelayAccount = Schema.decodeUnknownOption(WellKnownRelayAccountSchema);

export interface WellKnownRelayAccountInfo {
  readonly desktopSignIn?: boolean;
  readonly providers: ReadonlyArray<K3RelayAccountProvider>;
  readonly issuer: string;
  readonly key: Uint8Array;
}

export const fetchWellKnownRelayAccountInfo = Effect.fn("RelayHostEnrollment.fetchWellKnown")(
  function* (relayUrl: string) {
    const http = yield* HttpClient.HttpClient;
    return yield* http.get(`${relayUrl}/.well-known/k3-relay`).pipe(
      Effect.timeout("15 seconds"),
      Effect.flatMap((response) => response.json),
      Effect.mapError(() => relayFailure("relay-unreachable")),
      Effect.flatMap((json) => {
        const decoded = decodeWellKnownRelayAccount(json);
        const accounts = decoded._tag === "Some" ? decoded.value.accounts : undefined;
        const key = accounts ? decodeBase64url(accounts.key, 32) : null;
        if (accounts === undefined || key === null) return Effect.succeed(null);
        return Effect.succeed({
          desktopSignIn: decoded._tag === "Some" && decoded.value.desktopSignIn === true,
          providers: accounts.providers.filter(isAccountProvider),
          issuer: accounts.issuer,
          key,
        } satisfies WellKnownRelayAccountInfo);
      }),
    );
  },
);

const relayFailure = (failure: K3RelayAccountFailure) => new K3RelayAccountError({ failure });

export const HostRequestStatusSchema = Schema.Literals([
  "pending",
  "approved",
  "rejected",
  "expired",
  "cancelled",
  "linked",
]);
export type HostRequestStatus = typeof HostRequestStatusSchema.Type;

export const LocalRelayHostRequest = Schema.Struct({
  version: Schema.Literal(1),
  relayUrl: Schema.String,
  requestId: Schema.String,
  ownerId: Schema.String,
  hostId: Schema.String,
  hk: Schema.String,
  confirmationCode: Schema.String,
  status: HostRequestStatusSchema,
  createdAt: Schema.Number,
  expiresAt: Schema.Number,
  decidedAt: Schema.NullOr(Schema.Number),
  lastError: Schema.NullOr(Schema.String),
});
export type LocalRelayHostRequest = typeof LocalRelayHostRequest.Type;

const decodeHostRequest = Schema.decodeUnknownOption(Schema.fromJsonString(LocalRelayHostRequest));
const encodeHostRequest = Schema.encodeSync(Schema.fromJsonString(LocalRelayHostRequest));

const hostRequestPath = (directory: string, path: Path.Path) =>
  path.join(directory, HOST_REQUEST_FILE);

export const isRelayAccountId = (value: string): boolean => isRelayId(value.trim());

export const isActiveRelayHostRequestStatus = (status: HostRequestStatus): boolean =>
  status === "pending" || status === "approved";

export const readHostRequestHint = Effect.fn("RelayHostEnrollment.readHint")(function* (
  version: string,
) {
  const platform = yield* HostProcess.Platform;
  const arch = yield* HostProcess.Architecture;
  return {
    hostName: NodeOS.hostname().trim().slice(0, 64) || null,
    platform,
    arch,
    version: version.trim().slice(0, 64) || null,
  };
});

export interface HostRequestHint {
  readonly hostName: string | null;
  readonly platform: string | null;
  readonly arch: string | null;
  readonly version: string | null;
}

export const readLocalRelayHostRequest = Effect.fn("RelayHostEnrollment.readLocal")(function* (
  directory: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const text = yield* fs
    .readFileString(hostRequestPath(directory, path))
    .pipe(Effect.orElseSucceed(() => ""));
  const parsed = decodeHostRequest(text);
  return parsed._tag === "Some" ? parsed.value : null;
});

export const writeLocalRelayHostRequest = Effect.fn("RelayHostEnrollment.writeLocal")(
  function* (directory: string, record: LocalRelayHostRequest) {
    const path = yield* Path.Path;
    yield* writeFileStringAtomically({
      filePath: hostRequestPath(directory, path),
      contents: `${encodeHostRequest(record)}\n`,
    });
  },
  Effect.mapError(() => relayFailure("internal")),
);

const randomNonce = () =>
  Effect.flatMap(SecureRandom.SecureRandom, (random) => random.randomBytes(18)).pipe(
    Effect.map((bytes) => encodeBase64url(Uint8Array.from(bytes))),
  );

export const postHostJson = Effect.fn("RelayHostEnrollment.postHostJson")(function* (
  url: string,
  body: unknown,
) {
  const http = yield* HttpClient.HttpClient;
  return yield* http
    .execute(HttpClientRequest.post(url).pipe(HttpClientRequest.bodyJsonUnsafe(body)))
    .pipe(
      Effect.flatMap((response) =>
        Effect.map(
          Effect.orElseSucceed(response.text, () => ""),
          (text) => {
            let json: unknown = null;
            try {
              json = text.length <= MAX_RESPONSE_BYTES ? JSON.parse(text) : null;
            } catch {
              json = null;
            }
            return { status: response.status, json: json as Record<string, unknown> | null };
          },
        ),
      ),
      Effect.timeout("15 seconds"),
      Effect.mapError(() => relayFailure("relay-unreachable")),
    );
});

export const signedHostBody = Effect.fn("RelayHostEnrollment.signedHostBody")(function* (input: {
  readonly path: string;
  readonly seed: Uint8Array;
  readonly hostKey: Uint8Array;
  readonly params: ReadonlyArray<readonly [string, string]>;
  readonly extra?: Record<string, unknown>;
}) {
  const ts = yield* Clock.currentTimeMillis;
  const nonce = yield* randomNonce();
  const hostId = relayHostId(input.hostKey);
  const hk = encodeBase64url(input.hostKey);
  const sig = signWithHostSeed(
    input.seed,
    hostRequestSigningInput(input.path, ts, nonce, [
      ...input.params.map(([, value]) => value),
      hostId,
      hk,
    ]),
  );
  return {
    alg: "ed25519",
    hostId,
    hk,
    ts,
    nonce,
    sig: encodeBase64url(sig),
    ...Object.fromEntries(input.params),
    ...input.extra,
  };
});

const decodeDirectory = Schema.decodeUnknownOption(
  Schema.Struct({
    hosts: Schema.Array(
      Schema.Struct({
        hostId: Schema.String,
        hk: Schema.String,
        membership: Schema.String.check(Schema.isPattern(/^[A-F0-9]{64}$/u)),
        online: Schema.Boolean,
        hostName: Schema.NullOr(Schema.String),
      }),
    ),
  }),
);

export const signedPeerHosts = Effect.fn("RelayHostEnrollment.signedPeerHosts")(function* (
  account: RelayAccountFile,
  keys: { readonly seed: Uint8Array; readonly publicKey: Uint8Array },
) {
  const route = "/v1/account/peers";
  const request = yield* signedHostBody({
    path: route,
    seed: keys.seed,
    hostKey: keys.publicKey,
    params: [["ownerId", account.accountId]],
  });
  const reply = yield* postHostJson(account.relayUrl + route, request);
  if (reply.status === 403) return null;
  if (reply.status !== 200) return yield* relayFailure("relay-unreachable");
  const decoded = yield* Effect.fromOption(decodeDirectory(reply.json));
  return decoded.hosts.flatMap((host) => {
    const key = decodeBase64url(host.hk, 32);
    return key && relayHostId(key) === host.hostId && host.hostId !== relayHostId(keys.publicKey)
      ? [{ ...host, key }]
      : [];
  });
});

export const createRelayHostRequest = Effect.fn("RelayHostEnrollment.create")(function* (input: {
  readonly directory: string;
  readonly relayUrl: string;
  readonly ownerId: string;
  readonly seed: Uint8Array;
  readonly hostKey: Uint8Array;
  readonly hint?: HostRequestHint;
}) {
  const ownerId = input.ownerId.trim();
  const hostId = relayHostId(input.hostKey);
  const body = yield* signedHostBody({
    path: "/v1/account/host-requests/create",
    seed: input.seed,
    hostKey: input.hostKey,
    params: [["ownerId", ownerId]],
    ...(input.hint ? { extra: { hint: input.hint } } : {}),
  });
  const reply = yield* postHostJson(`${input.relayUrl}/v1/account/host-requests/create`, body);
  if (reply.status !== 200 || reply.json === null) {
    return yield* relayFailure(reply.status === 404 ? "provider-unavailable" : "sign-in-failed");
  }
  const requestId = reply.json.requestId;
  const expiresAt = reply.json.expiresAt;
  if (typeof requestId !== "string" || typeof expiresAt !== "number") {
    return yield* relayFailure("sign-in-failed");
  }
  const now = yield* Clock.currentTimeMillis;
  const confirmationCode = hostRequestConfirmationCode(requestId, ownerId, hostId, input.hostKey);
  const record: LocalRelayHostRequest = {
    version: 1,
    relayUrl: input.relayUrl,
    requestId,
    ownerId,
    hostId,
    hk: encodeBase64url(input.hostKey),
    confirmationCode,
    status: "pending",
    createdAt: now,
    expiresAt,
    decidedAt: null,
    lastError: null,
  };
  yield* writeLocalRelayHostRequest(input.directory, record);
  return record;
});

const pollRelayHostRequest = Effect.fn("RelayHostEnrollment.poll")(function* (input: {
  readonly relayUrl: string;
  readonly requestId: string;
  readonly seed: Uint8Array;
  readonly hostKey: Uint8Array;
}) {
  const body = yield* signedHostBody({
    path: "/v1/account/host-requests/poll",
    seed: input.seed,
    hostKey: input.hostKey,
    params: [["requestId", input.requestId]],
  });
  return yield* postHostJson(`${input.relayUrl}/v1/account/host-requests/poll`, body);
});

const claimRelayHostRequest = Effect.fn("RelayHostEnrollment.claim")(function* (input: {
  readonly relayUrl: string;
  readonly requestId: string;
  readonly seed: Uint8Array;
  readonly hostKey: Uint8Array;
}) {
  const body = yield* signedHostBody({
    path: "/v1/account/host-requests/claim",
    seed: input.seed,
    hostKey: input.hostKey,
    params: [["requestId", input.requestId]],
  });
  return yield* postHostJson(`${input.relayUrl}/v1/account/host-requests/claim`, body);
});

export const cancelRelayHostRequest = Effect.fn("RelayHostEnrollment.cancel")(function* (input: {
  readonly relayUrl: string;
  readonly requestId: string;
  readonly seed: Uint8Array;
  readonly hostKey: Uint8Array;
}) {
  const body = yield* signedHostBody({
    path: "/v1/account/host-requests/cancel",
    seed: input.seed,
    hostKey: input.hostKey,
    params: [["requestId", input.requestId]],
  });
  return yield* postHostJson(`${input.relayUrl}/v1/account/host-requests/cancel`, body);
});

export type RelayHostEnrollmentStepResult =
  | { readonly kind: "idle" }
  | { readonly kind: "waiting"; readonly record: LocalRelayHostRequest }
  | { readonly kind: "linked"; readonly record: LocalRelayHostRequest }
  | { readonly kind: "terminal"; readonly record: LocalRelayHostRequest }
  | { readonly kind: "error"; readonly record: LocalRelayHostRequest };

export const stepRelayHostEnrollment = Effect.fn("RelayHostEnrollment.step")(function* <
  R = never,
>(input: {
  readonly directory: string;
  readonly accountPath: string;
  readonly existingAccount: RelayAccountFile | null;
  readonly seed: Uint8Array;
  readonly hostKey: Uint8Array;
  readonly ensureRegistered: (
    endpoints: NonNullable<ReturnType<typeof relayEndpoints>>,
  ) => Effect.Effect<boolean, never, R>;
}) {
  const saved = yield* readLocalRelayHostRequest(input.directory);
  if (saved === null || !isActiveRelayHostRequestStatus(saved.status)) {
    return { kind: "idle" } satisfies RelayHostEnrollmentStepResult;
  }
  const hostId = relayHostId(input.hostKey);
  if (saved.hostId !== hostId) {
    return { kind: "idle" } satisfies RelayHostEnrollmentStepResult;
  }
  const endpoints = relayEndpoints(saved.relayUrl);
  if (
    input.existingAccount !== null &&
    endpoints !== null &&
    input.existingAccount.relayUrl === endpoints.http &&
    input.existingAccount.accountId === saved.ownerId
  ) {
    const linked: LocalRelayHostRequest = {
      ...saved,
      status: "linked",
      decidedAt: saved.decidedAt ?? input.existingAccount.signedInAt,
      lastError: null,
    };
    yield* writeLocalRelayHostRequest(input.directory, linked).pipe(Effect.ignore);
    return { kind: "linked", record: linked } satisfies RelayHostEnrollmentStepResult;
  }
  const now = yield* Clock.currentTimeMillis;
  if (now >= saved.expiresAt) {
    const expired: LocalRelayHostRequest = { ...saved, status: "expired" };
    yield* writeLocalRelayHostRequest(input.directory, expired).pipe(Effect.ignore);
    return { kind: "terminal", record: expired } satisfies RelayHostEnrollmentStepResult;
  }
  if (endpoints === null) {
    const failed: LocalRelayHostRequest = {
      ...saved,
      status: "expired",
      lastError: "Invalid relay URL.",
    };
    yield* writeLocalRelayHostRequest(input.directory, failed).pipe(Effect.ignore);
    return { kind: "error", record: failed } satisfies RelayHostEnrollmentStepResult;
  }

  let current = saved;
  if (current.status === "pending") {
    const polled = yield* pollRelayHostRequest({
      relayUrl: endpoints.http,
      requestId: current.requestId,
      seed: input.seed,
      hostKey: input.hostKey,
    }).pipe(Effect.orElseSucceed(() => null));
    if (polled !== null && polled.status === 404) {
      const expired: LocalRelayHostRequest = { ...current, status: "expired", lastError: null };
      yield* writeLocalRelayHostRequest(input.directory, expired).pipe(Effect.ignore);
      return { kind: "terminal", record: expired } satisfies RelayHostEnrollmentStepResult;
    }
    if (polled !== null && polled.status === 200 && polled.json !== null) {
      const remoteStatus = polled.json.status;
      if (
        remoteStatus === "pending" ||
        remoteStatus === "approved" ||
        remoteStatus === "rejected" ||
        remoteStatus === "expired" ||
        remoteStatus === "cancelled" ||
        remoteStatus === "linked"
      ) {
        if (remoteStatus !== current.status) {
          current = {
            ...current,
            status: remoteStatus,
            decidedAt: typeof polled.json.decidedAt === "number" ? polled.json.decidedAt : null,
            lastError: null,
          };
          yield* writeLocalRelayHostRequest(input.directory, current).pipe(Effect.ignore);
        }
      }
    }
    if (!isActiveRelayHostRequestStatus(current.status)) {
      return { kind: "terminal", record: current } satisfies RelayHostEnrollmentStepResult;
    }
    if (current.status !== "approved") {
      return { kind: "waiting", record: current } satisfies RelayHostEnrollmentStepResult;
    }
  }

  const registered = yield* input.ensureRegistered(endpoints);
  if (!registered) {
    return { kind: "waiting", record: current } satisfies RelayHostEnrollmentStepResult;
  }

  const info = yield* fetchWellKnownRelayAccountInfo(endpoints.http).pipe(
    Effect.orElseSucceed(() => undefined),
  );
  if (info === undefined) {
    return { kind: "waiting", record: current } satisfies RelayHostEnrollmentStepResult;
  }
  if (info === null) {
    const failed: LocalRelayHostRequest = {
      ...current,
      status: "expired",
      lastError: "The relay does not offer accounts.",
    };
    yield* writeLocalRelayHostRequest(input.directory, failed).pipe(Effect.ignore);
    return { kind: "error", record: failed } satisfies RelayHostEnrollmentStepResult;
  }

  const claimed = yield* claimRelayHostRequest({
    relayUrl: endpoints.http,
    requestId: current.requestId,
    seed: input.seed,
    hostKey: input.hostKey,
  }).pipe(Effect.orElseSucceed(() => null));

  if (claimed === null) {
    return { kind: "waiting", record: current } satisfies RelayHostEnrollmentStepResult;
  }
  if (claimed.status === 410) {
    const expired: LocalRelayHostRequest = { ...current, status: "expired", lastError: null };
    yield* writeLocalRelayHostRequest(input.directory, expired).pipe(Effect.ignore);
    return { kind: "terminal", record: expired } satisfies RelayHostEnrollmentStepResult;
  }
  if (claimed.status === 429) {
    const failed: LocalRelayHostRequest = {
      ...current,
      lastError: "This account has reached its host limit.",
    };
    yield* writeLocalRelayHostRequest(input.directory, failed).pipe(Effect.ignore);
    return { kind: "error", record: failed } satisfies RelayHostEnrollmentStepResult;
  }
  if (claimed.status === 404 || claimed.status === 409) {
    const repolled = yield* pollRelayHostRequest({
      relayUrl: endpoints.http,
      requestId: current.requestId,
      seed: input.seed,
      hostKey: input.hostKey,
    }).pipe(Effect.orElseSucceed(() => null));
    const remote = repolled?.status === 200 ? repolled.json?.status : undefined;
    const settledStatus =
      remote === "rejected" || remote === "expired" || remote === "cancelled" || remote === "linked"
        ? remote
        : "expired";
    const settled: LocalRelayHostRequest = {
      ...current,
      status: settledStatus,
      lastError:
        settledStatus === "expired" && claimed.status === 409
          ? "The host request could not be claimed."
          : null,
    };
    yield* writeLocalRelayHostRequest(input.directory, settled).pipe(Effect.ignore);
    return { kind: "terminal", record: settled } satisfies RelayHostEnrollmentStepResult;
  }
  if (claimed.status !== 200 || claimed.json === null) {
    return { kind: "waiting", record: current } satisfies RelayHostEnrollmentStepResult;
  }

  const accountIdRaw = claimed.json.accountId;
  const issuerRaw = claimed.json.issuer;
  const accountKeyRaw = claimed.json.accountKey;
  const expectedKey = encodeBase64url(info.key);
  if (
    typeof accountIdRaw !== "string" ||
    typeof issuerRaw !== "string" ||
    typeof accountKeyRaw !== "string" ||
    accountIdRaw !== current.ownerId ||
    issuerRaw !== info.issuer ||
    accountKeyRaw !== expectedKey ||
    decodeBase64url(accountKeyRaw, 32) === null
  ) {
    const mismatch: LocalRelayHostRequest = {
      ...current,
      status: "expired",
      lastError: "Relay account verification failed.",
    };
    yield* writeLocalRelayHostRequest(input.directory, mismatch).pipe(Effect.ignore);
    return { kind: "error", record: mismatch } satisfies RelayHostEnrollmentStepResult;
  }

  const signedInAt = yield* Clock.currentTimeMillis;
  yield* writeFileStringAtomically({
    filePath: input.accountPath,
    contents: `${encodeRelayAccountFile({
      version: 1,
      relayUrl: endpoints.http,
      issuer: issuerRaw,
      accountId: accountIdRaw,
      accountKey: accountKeyRaw,
      provider: null,
      signedInAt,
    })}\n`,
  }).pipe(Effect.mapError(() => relayFailure("internal")));
  const linked: LocalRelayHostRequest = {
    ...current,
    status: "linked",
    decidedAt: signedInAt,
    lastError: null,
  };
  yield* writeLocalRelayHostRequest(input.directory, linked).pipe(Effect.ignore);
  return { kind: "linked", record: linked } satisfies RelayHostEnrollmentStepResult;
});
