// @effect-diagnostics nodeBuiltinImport:off -- OS hostname lookup is local and synchronous for optional relay hint metadata.
import * as NodeOS from "node:os";

import { K3RelayAccountError, type K3RelayAccountFailure } from "@t3tools/contracts";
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
  encodeBase64url,
  hostRequestConfirmationCode,
  hostRequestSigningInput,
  isRelayId,
  relayHostId,
} from "@t3tools/shared/relay";

import { signWithHostSeed } from "./hostRegistration.ts";

const HOST_REQUEST_FILE = "host-request.json";
const MAX_RESPONSE_BYTES = 64 * 1024;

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

const postHostJson = Effect.fn("RelayHostEnrollment.postHostJson")(function* (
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

const signedHostBody = Effect.fn("RelayHostEnrollment.signedHostBody")(function* (input: {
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

export const pollRelayHostRequest = Effect.fn("RelayHostEnrollment.poll")(function* (input: {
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

export const claimRelayHostRequest = Effect.fn("RelayHostEnrollment.claim")(function* (input: {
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
