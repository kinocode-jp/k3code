import {
  ACCOUNT_APP_REDIRECT,
  type AccountProvider,
  PAIRING_APPROVAL_TIMEOUT_MS,
  accountBindSigningInput,
  accountCodeSigningInput,
  accountRequestSigningInput,
  createAccountClaim,
  createAccountClaimCancel,
  createAccountClaimResume,
  decodeBase64url,
  encodeBase64url,
  hostRequestConfirmationCode,
  isAccountProvider,
  isRelayId,
  pkceChallenge,
  readAccountSessionToken,
  receivePairingReply,
  relayHostId,
} from "@t3tools/shared/relay";
import {
  type E2eeDeviceSigner,
  deviceIdFromPublicKey,
  layerE2eeCrypto,
} from "@t3tools/shared/socketE2ee";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import { mFallback, msg } from "gt-i18n";
import type { M } from "gt-i18n";

import { K3RelayFailureReason } from "../connection/model.ts";
import { DeviceKeyStore } from "./deviceKeyStore.ts";
import {
  type K3RelayPairedDevice,
  type K3RelayPairingProgress,
  decodePairingFrame,
  encodePairingFrame,
} from "./pairing.ts";
import { findK3RelayFailureReason } from "./admission.ts";
import { makeK3RelayE2eeSocket } from "./tunnel.ts";

/**
 * Signing in on a device (spec §20): the relay runs the provider's OAuth and returns a code bound
 * to this app's PKCE verifier and key. The session lists the account's hosts; a host still has its
 * user approve the device before it gets a grant, exactly as after QR pairing.
 */

export const K3RelayAccountFailureReason = Schema.Literals([
  "accounts-unavailable",
  "provider-unavailable",
  "relay-unreachable",
  "sign-in-cancelled",
  "sign-in-failed",
  "cleanup-failed",
  "session-expired",
  "device-key-unavailable",
  "host-offline",
  "approval-interrupted",
  "key-mismatch",
  "rejected",
  "timeout",
  "invalid-reply",
  "approval-required",
]);
export type K3RelayAccountFailureReason = typeof K3RelayAccountFailureReason.Type;

const ConnectDiagnostic = Schema.Struct({
  stage: Schema.Literals(["ticket", "handshake", "claim", "approval", "reply"]),
  at: Schema.Number,
  elapsedMs: Schema.Number,
  transport: Schema.Literals(["read", "write", "open", "close", "other"]),
  closeCode: Schema.optionalKey(Schema.Number),
  relayReason: Schema.optionalKey(K3RelayFailureReason),
});

export class K3RelayAccountClientError extends Schema.TaggedError<K3RelayAccountClientError>()(
  "K3RelayAccountClientError",
  {
    reason: K3RelayAccountFailureReason,
    detail: Schema.String,
    diagnostic: Schema.optionalKey(ConnectDiagnostic),
  },
) {
  override get message(): string {
    return this.detail;
  }
}

const failure = (reason: K3RelayAccountFailureReason, detail: string) =>
  new K3RelayAccountClientError({ reason, detail });

/** `wss://relay…` (as settings spell it) to the relay's HTTPS origin. */
const k3relayHttpOrigin = (relayUrl: string): string | null => {
  let url: URL;
  try {
    url = new URL(relayUrl);
  } catch {
    return null;
  }
  const loopback = url.hostname === "127.0.0.1" || url.hostname === "localhost";
  const protocol =
    url.protocol === "wss:" || url.protocol === "https:"
      ? "https:"
      : (url.protocol === "ws:" || url.protocol === "http:") && loopback
        ? "http:"
        : null;
  if (protocol === null || url.username !== "" || url.password !== "") return null;
  return `${protocol}//${url.host}`;
};

export interface K3RelayAccountOffer {
  readonly relayUrl: string;
  readonly providers: ReadonlyArray<AccountProvider>;
  readonly issuer: string;
  readonly accountKey: Uint8Array;
  readonly deviceContinuity?: boolean;
}

/** A sign-in waiting for the browser to come back with `?code&state`. Memory only. */
export interface K3RelayAccountPendingSignIn {
  readonly offer: K3RelayAccountOffer;
  readonly provider: AccountProvider;
  readonly verifier: string;
  readonly appState: string;
  readonly redirect: string;
  readonly keyId: string;
  readonly install?: E2eeDeviceSigner;
  readonly signer: E2eeDeviceSigner;
}

/** An hour's account session, bound to `signer`. Kept across launches and renewed while in use. */
export interface K3RelayAccountSession {
  readonly offer: K3RelayAccountOffer;
  readonly accountId: string;
  readonly token: string;
  readonly expiresAt: number;
  readonly keyId: string;
  readonly signer: E2eeDeviceSigner;
}

export interface K3RelayAccountHost {
  readonly hostId: string;
  readonly hostIdentityKey: Uint8Array;
  readonly hostName?: string | null;
  readonly online?: boolean;
  /** Added or declined on this device before, so it is never connected automatically again. */
  readonly handled?: boolean;
}

export interface K3RelayAccountHostRequest {
  readonly requestId: string;
  readonly hostId: string;
  readonly hk: string;
  readonly status: "pending" | "approved" | "rejected" | "expired" | "cancelled" | "linked";
  readonly confirmationCode: string;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly decidedAt: number | null;
  readonly hostName: string | null;
  readonly platform: string | null;
  readonly arch: string | null;
  readonly version: string | null;
}

const parseUrl = (text: string): URL | null => {
  try {
    return new URL(text);
  } catch {
    return null;
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const randomText = (bytes: number) =>
  Effect.flatMap(SecureRandom.SecureRandom, (random) => random.randomBytes(bytes)).pipe(
    Effect.map((value) => encodeBase64url(Uint8Array.from(value))),
  );

const requestJson = (request: HttpClientRequest.HttpClientRequest) =>
  Effect.flatMap(HttpClient.HttpClient, (http) => http.execute(request)).pipe(
    Effect.flatMap((response) =>
      Effect.map(
        Effect.orElseSucceed(response.json, () => null),
        (json) => ({
          status: response.status,
          json: isRecord(json) ? json : null,
        }),
      ),
    ),
    // A stalled request (including its response body) must not block the next host sync.
    Effect.timeout("30 seconds"),
    Effect.mapError(() => failure("relay-unreachable", "The relay could not be reached.")),
  );

const postJson = (url: string, body: unknown) =>
  requestJson(HttpClientRequest.post(url).pipe(HttpClientRequest.bodyJsonUnsafe(body)));

/** What the relay offers (`/.well-known/k3-relay`), including the key its tickets are signed with. */
export const fetchK3RelayAccountOffer = Effect.fn("K3RelayAccount.fetchOffer")(function* (
  relayUrl: string,
) {
  const origin = k3relayHttpOrigin(relayUrl);
  if (origin === null) return yield* failure("relay-unreachable", "The relay URL is not usable.");
  const known = yield* requestJson(HttpClientRequest.get(`${origin}/.well-known/k3-relay`));
  const accounts = known.json?.accounts;
  if (known.status !== 200 || !isRecord(accounts)) {
    return yield* failure("accounts-unavailable", "This relay does not offer sign-in.");
  }
  const key = decodeBase64url(accounts.key, 32);
  const providers = Array.isArray(accounts.providers)
    ? accounts.providers.filter(isAccountProvider)
    : [];
  if (key === null || typeof accounts.issuer !== "string" || providers.length === 0) {
    return yield* failure("accounts-unavailable", "This relay does not offer sign-in.");
  }
  return {
    relayUrl: origin,
    providers,
    issuer: accounts.issuer,
    accountKey: key,
    ...(known.json?.deviceContinuity === true ? { deviceContinuity: true } : {}),
  };
});

/**
 * Starts a sign-in. Open `authorizeUrl` in the system browser; it returns to `redirect`
 * (`k3relay://account/callback` by default, or a loopback or web address the relay allows).
 */
export const startK3RelayAccountSignIn = Effect.fn("K3RelayAccount.startSignIn")(function* (input: {
  readonly relayUrl: string;
  readonly provider: AccountProvider;
  readonly redirect?: string;
  readonly desktop?: boolean;
}) {
  const keys = yield* Effect.serviceOption(DeviceKeyStore);
  if (Option.isNone(keys)) {
    return yield* failure("device-key-unavailable", "This app cannot store a device key.");
  }
  const offer = yield* fetchK3RelayAccountOffer(input.relayUrl);
  if (!offer.providers.includes(input.provider)) {
    return yield* failure("provider-unavailable", "This relay does not offer that sign-in.");
  }
  let install: E2eeDeviceSigner | undefined;
  if (!input.desktop && offer.deviceContinuity) {
    const id = "k3relay-install:" + pkceChallenge(offer.relayUrl);
    const unavailable = () =>
      failure("device-key-unavailable", "Could not access the installation key.");
    const existing = yield* keys.value.load(id).pipe(Effect.mapError(unavailable));
    install = Option.isSome(existing)
      ? existing.value
      : yield* keys.value.create(id).pipe(Effect.mapError(unavailable));
  }
  const verifier = yield* randomText(32);
  const appState = yield* randomText(24);
  const keyId = `k3relay-account:${input.desktop ? "desktop:" : ""}${yield* randomText(9)}`;
  const signer = yield* keys.value
    .create(keyId)
    .pipe(Effect.mapError(() => failure("device-key-unavailable", "Could not create a key.")));
  const redirect = input.redirect ?? ACCOUNT_APP_REDIRECT;
  if (input.desktop) {
    return {
      authorizeUrl: "",
      pending: {
        offer,
        provider: input.provider,
        verifier,
        appState,
        redirect: ACCOUNT_APP_REDIRECT,
        keyId,
        signer,
      },
    };
  }
  const started = yield* postJson(`${offer.relayUrl}/v1/account/oauth/${input.provider}/start`, {
    use: "device",
    alg: signer.alg,
    key: encodeBase64url(signer.publicKey),
    challenge: pkceChallenge(verifier),
    redirect,
    state: appState,
  }).pipe(Effect.onError(() => Effect.ignore(keys.value.remove(keyId))));
  const authorizeUrl = started.json?.authorizeUrl;
  if (started.status !== 200 || typeof authorizeUrl !== "string") {
    yield* Effect.ignore(keys.value.remove(keyId));
    return yield* failure(
      started.status === 404 ? "provider-unavailable" : "sign-in-failed",
      "The relay did not start the sign-in.",
    );
  }
  const pending: K3RelayAccountPendingSignIn = {
    ...(install ? { install } : {}),
    offer,
    provider: input.provider,
    verifier,
    appState,
    redirect,
    keyId,
    signer,
  };
  return { authorizeUrl, pending };
});

/**
 * The browser came back to `callbackUrl`. Only a callback for this very sign-in (`state`) is
 * redeemed; the code is useless without this app's verifier and key, so a caught link is too.
 */
export const completeK3RelayAccountSignIn = Effect.fn("K3RelayAccount.completeSignIn")(function* (
  pending: K3RelayAccountPendingSignIn,
  callbackUrl: string,
) {
  const url = parseUrl(callbackUrl);
  if (url === null) return yield* failure("sign-in-failed", "The sign-in link is not usable.");
  if (url.searchParams.get("state") !== pending.appState) {
    return yield* failure("sign-in-failed", "The sign-in link is not for this sign-in.");
  }
  if (url.searchParams.get("error") !== null) {
    return yield* failure("sign-in-cancelled", "Signing in was cancelled.");
  }
  const code = url.searchParams.get("code") ?? "";
  const ts = yield* Clock.currentTimeMillis;
  const sig = yield* pending.signer
    .sign(accountCodeSigningInput(code, ts))
    .pipe(Effect.mapError(() => failure("device-key-unavailable", "The key could not sign.")));
  const install = pending.install;
  const proof = install
    ? {
        alg: install.alg,
        key: encodeBase64url(install.publicKey),
        sig: encodeBase64url(
          yield* install
            .sign(accountCodeSigningInput("installation:" + code, ts))
            .pipe(
              Effect.mapError(() =>
                failure("device-key-unavailable", "Could not sign installation proof."),
              ),
            ),
        ),
      }
    : undefined;
  const redeemed = yield* postJson(`${pending.offer.relayUrl}/v1/account/token`, {
    code,
    ...(proof ? { install: proof } : {}),
    verifier: pending.verifier,
    redirect: pending.redirect,
    ts,
    sig: encodeBase64url(sig),
  });
  const token = redeemed.json?.token;
  const claims = readAccountSessionToken(token, pending.offer.accountKey);
  if (
    redeemed.status !== 200 ||
    typeof token !== "string" ||
    claims === null ||
    claims.use !== "device" ||
    claims.iss !== pending.offer.issuer ||
    claims.kid !== deviceIdFromPublicKey(pending.signer.alg, pending.signer.publicKey)
  ) {
    return yield* failure("sign-in-failed", "The relay did not accept the sign-in.");
  }
  return {
    offer: pending.offer,
    accountId: claims.sub,
    token,
    expiresAt: claims.exp,
    keyId: pending.keyId,
    signer: pending.signer,
  } satisfies K3RelayAccountSession;
});

/** A signed call to the relay's account API. */
const signedAccountBody = Effect.fn("K3RelayAccount.sign")(function* (
  session: K3RelayAccountSession,
  path: string,
  params: ReadonlyArray<readonly [string, string]> = [],
  renewing = false,
) {
  const ts = yield* Clock.currentTimeMillis;
  if (!renewing && session.expiresAt <= ts) {
    return yield* failure("session-expired", "The sign-in expired. Sign in again.");
  }
  const nonce = yield* randomText(18);
  const sig = yield* session.signer
    .sign(
      accountRequestSigningInput(
        path,
        session.token,
        ts,
        nonce,
        params.map(([, value]) => value),
      ),
    )
    .pipe(Effect.mapError(() => failure("device-key-unavailable", "The key could not sign.")));
  return {
    token: session.token,
    alg: session.signer.alg,
    key: encodeBase64url(session.signer.publicKey),
    ts,
    nonce,
    sig: encodeBase64url(sig),
    ...Object.fromEntries(params),
  };
});
const accountCall = Effect.fn("K3RelayAccount.call")(function* (
  session: K3RelayAccountSession,
  path: string,
  params: ReadonlyArray<readonly [string, string]> = [],
  renewing = false,
) {
  const body = yield* signedAccountBody(session, path, params, renewing);
  const reply = yield* postJson(session.offer.relayUrl + path, body);
  if (reply.status === 401) {
    // Only the relay's own word ends the sign-in; a skewed clock or a captive portal must not.
    return reply.json?.error === "session-expired"
      ? yield* failure("session-expired", "The sign-in expired. Sign in again.")
      : yield* failure("invalid-reply", "The relay did not accept this request.");
  }
  return reply;
});

const LEAVE_PATH = "/v1/account/device/leave";
export const prepareDeviceLeave = (session: K3RelayAccountSession) =>
  signedAccountBody(session, LEAVE_PATH, [], true).pipe(
    Effect.map((body) => ({ relayUrl: session.offer.relayUrl, body })),
  );
export const deliverDeviceLeave = Effect.fn("K3RelayAccount.leave")(function* (
  job: import("./accountSessionStore.ts").DeviceLeave,
) {
  if (k3relayHttpOrigin(job.relayUrl) !== job.relayUrl) return false;
  const reply = yield* postJson(job.relayUrl + LEAVE_PATH, job.body);
  return reply.status === 200 || (reply.status === 401 && reply.json?.error === "session-expired");
});
const ACCOUNT_RENEW_PATH = "/v1/account/token/renew";

/**
 * A new hour for a device that stays signed in, even after its session expired. Only
 * `session-expired` means the relay refused it; anything else may pass on a later try.
 */
export const renewK3RelayAccountSession = Effect.fn("K3RelayAccount.renew")(function* (
  session: K3RelayAccountSession,
) {
  const reply = yield* accountCall(session, ACCOUNT_RENEW_PATH, [], true);
  // A relay without accounts for a while, or a proxy mid-deploy; its `session-expired` on the
  // next call is what ends the sign-in.
  if (reply.status === 404) {
    return yield* failure("accounts-unavailable", "The relay does not renew sign-ins.");
  }
  if (reply.status === 429 || reply.status >= 500) {
    return yield* failure("relay-unreachable", "The relay is temporarily unavailable.");
  }
  const token = reply.json?.token;
  const claims = readAccountSessionToken(token, session.offer.accountKey);
  if (
    reply.status !== 200 ||
    typeof token !== "string" ||
    claims === null ||
    claims.use !== "device" ||
    claims.iss !== session.offer.issuer ||
    claims.sub !== session.accountId ||
    claims.kid !== deviceIdFromPublicKey(session.signer.alg, session.signer.publicKey)
  ) {
    return yield* failure("invalid-reply", "The relay's renewal is not usable.");
  }
  return { ...session, token, expiresAt: claims.exp } satisfies K3RelayAccountSession;
});

/** The account's hosts, with optional ephemeral online state and host label from the relay. */
export const listK3RelayAccountHosts = Effect.fn("K3RelayAccount.listHosts")(function* (
  session: K3RelayAccountSession,
) {
  const reply = yield* accountCall(session, "/v1/account/hosts");
  const hosts = reply.json?.hosts;
  if (reply.status !== 200 || !Array.isArray(hosts)) {
    return yield* failure("invalid-reply", "The relay's host list is not usable.");
  }
  const result: K3RelayAccountHost[] = [];
  for (const entry of hosts) {
    if (!isRecord(entry) || !isRelayId(entry.hostId)) continue;
    const key = decodeBase64url(entry.hk, 32);
    // A listed key must hash to its id; anything else is dropped, never shown.
    if (key === null || relayHostId(key) !== entry.hostId) continue;
    const rawHostName =
      typeof entry.hostName === "string"
        ? entry.hostName.replace(/[\u0000-\u001f\u007f]/gu, "").trim()
        : "";
    const hostName = rawHostName.length > 0 ? rawHostName.slice(0, 64) : null;
    result.push({
      hostId: entry.hostId,
      hostIdentityKey: key,
      ...(typeof entry.online === "boolean" ? { online: entry.online } : {}),
      ...(entry.hostName !== undefined ? { hostName } : {}),
    });
  }
  return result;
});

/** Removes a host from this account's list on the relay. */
export const removeK3RelayAccountHost = Effect.fn("K3RelayAccount.removeHost")(function* (
  session: K3RelayAccountSession,
  hostId: string,
) {
  if (!isRelayId(hostId)) {
    return yield* failure("invalid-reply", "The host id is invalid.");
  }
  const reply = yield* accountCall(session, "/v1/account/hosts/remove", [["hostId", hostId]]);
  if (reply.status !== 200) {
    return yield* failure("invalid-reply", "Could not remove the host from this account.");
  }
});

/** Lists unattended host enrollment requests addressed to this account. */
export const listK3RelayAccountHostRequests = Effect.fn("K3RelayAccount.listHostRequests")(
  function* (session: K3RelayAccountSession) {
    const reply = yield* accountCall(session, "/v1/account/host-requests");
    const requests = reply.json?.requests;
    if (reply.status !== 200 || !Array.isArray(requests)) {
      return yield* failure("invalid-reply", "The relay's host request list is not usable.");
    }
    const result: K3RelayAccountHostRequest[] = [];
    for (const entry of requests) {
      if (
        !isRecord(entry) ||
        typeof entry.requestId !== "string" ||
        !isRelayId(entry.hostId) ||
        typeof entry.hk !== "string" ||
        typeof entry.status !== "string" ||
        typeof entry.createdAt !== "number" ||
        typeof entry.expiresAt !== "number"
      ) {
        continue;
      }
      const hkBytes = decodeBase64url(entry.hk, 32);
      if (hkBytes === null || relayHostId(hkBytes) !== entry.hostId) continue;
      const expectedCode = hostRequestConfirmationCode(
        entry.requestId,
        session.accountId,
        entry.hostId,
        hkBytes,
      );
      if (entry.confirmationCode !== expectedCode) continue;
      const status = entry.status;
      if (
        status !== "pending" &&
        status !== "approved" &&
        status !== "rejected" &&
        status !== "expired" &&
        status !== "cancelled" &&
        status !== "linked"
      ) {
        continue;
      }
      result.push({
        requestId: entry.requestId,
        hostId: entry.hostId,
        hk: entry.hk,
        status,
        confirmationCode: expectedCode,
        createdAt: entry.createdAt,
        expiresAt: entry.expiresAt,
        decidedAt: typeof entry.decidedAt === "number" ? entry.decidedAt : null,
        hostName: typeof entry.hostName === "string" ? entry.hostName : null,
        platform: typeof entry.platform === "string" ? entry.platform : null,
        arch: typeof entry.arch === "string" ? entry.arch : null,
        version: typeof entry.version === "string" ? entry.version : null,
      });
    }
    return result;
  },
);

/** Approves a pending unattended host enrollment request, cryptographically bound to `hk`. */
export const approveK3RelayAccountHostRequest = Effect.fn("K3RelayAccount.approveHostRequest")(
  function* (session: K3RelayAccountSession, requestId: string, hk: string) {
    const reply = yield* accountCall(session, "/v1/account/host-requests/approve", [
      ["requestId", requestId],
      ["hk", hk],
    ]);
    if (reply.status !== 200) {
      return yield* failure("invalid-reply", "Could not approve the host request.");
    }
  },
);

/** Rejects a pending unattended host enrollment request. */
export const rejectK3RelayAccountHostRequest = Effect.fn("K3RelayAccount.rejectHostRequest")(
  function* (session: K3RelayAccountSession, requestId: string) {
    const reply = yield* accountCall(session, "/v1/account/host-requests/reject", [
      ["requestId", requestId],
    ]);
    if (reply.status !== 200) {
      return yield* failure("invalid-reply", "Could not reject the host request.");
    }
  },
);

/**
 * Knocks on one host with a fresh per-host key and waits for its user. The confirmation code
 * shows up through `onProgress`; compare it with the host's screen. On approval the result is a
 * paired device, for `redeemK3RelayPairing` as after QR pairing.
 */
export const connectK3RelayAccountHost = Effect.fn("K3RelayAccount.connectHost")(function* (
  session: K3RelayAccountSession,
  host: K3RelayAccountHost,
  input: {
    readonly deviceName: string;
    readonly approvalTimeoutMs?: number;
    readonly reconnectDelayMs?: number;
    /**
     * The session as it is now, renewed if needed. Approval can outlast the token `session`
     * started with, and the tickets asked for meanwhile need a live one.
     */
    readonly currentSession?: Effect.Effect<K3RelayAccountSession, K3RelayAccountClientError>;
    /**
     * Whether someone can see the code now. Without it the claim waits a few seconds for the
     * host to approve on its own, then is withdrawn as `approval-required`.
     */
    readonly codeShown?: Effect.Effect<boolean>;
  },
  onProgress: (progress: K3RelayPairingProgress) => Effect.Effect<void>,
) {
  const keys = yield* Effect.serviceOption(DeviceKeyStore);
  if (Option.isNone(keys)) {
    return yield* failure("device-key-unavailable", "This app cannot store a device key.");
  }
  if (relayHostId(host.hostIdentityKey) !== host.hostId) {
    return yield* failure("key-mismatch", "The listed host key does not match its id.");
  }
  const keyId = `k3relay:${host.hostId}:${yield* randomText(9)}`;
  const signer = yield* keys.value
    .create(keyId)
    .pipe(Effect.mapError(() => failure("device-key-unavailable", "Could not create a key.")));

  const startedAt = yield* Clock.currentTimeMillis;
  const deadline = startedAt + (input.approvalTimeoutMs ?? PAIRING_APPROVAL_TIMEOUT_MS);
  const reconnectBaseMs = Math.max(50, input.reconnectDelayMs ?? 1_500);
  const reconnectMaxMs = Math.max(reconnectBaseMs, 30_000);
  let stage: (typeof ConnectDiagnostic.Type)["stage"] = "ticket";
  let transport: (typeof ConnectDiagnostic.Type)["transport"] = "other";
  let closeCode: number | undefined;
  let relayReason: K3RelayFailureReason | null = null;
  const noteSocketFailure = (error: unknown) => {
    transport = "other";
    closeCode = undefined;
    relayReason = findK3RelayFailureReason(error);
    if (!Socket.isSocketError(error)) return;
    switch (error.reason._tag) {
      case "SocketCloseError":
        transport = "close";
        closeCode = error.reason.code;
        break;
      case "SocketReadError":
        transport = "read";
        break;
      case "SocketWriteError":
        transport = "write";
        break;
      case "SocketOpenError":
        transport = "open";
        break;
    }
  };
  const sendBestEffortCancelOnSocket = (writer: Socket.Writer) =>
    writer.write(encodePairingFrame({ type: "account-claim-cancel" })).pipe(
      Effect.andThen(() => writer.write(new Socket.CloseEvent(1000))),
      Effect.timeout("2 seconds"),
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
  const sendDisconnectedCancel = Effect.scoped(
    Effect.gen(function* () {
      const ticket = yield* issueHostTicket;
      const socket = yield* makeK3RelayE2eeSocket({
        relayUrl: session.offer.relayUrl,
        hostId: host.hostId,
        hostIdentityKey: host.hostIdentityKey,
        admission: { kind: "account", hostId: host.hostId, signer, ticket },
      });
      yield* socket.reader;
      const writer = yield* socket.writer;
      const info = yield* socket.sessionInfo;
      const cancelMessage = yield* createAccountClaimCancel({
        transcriptHash: info.transcriptHash,
        signer,
        name: input.deviceName,
        ticket,
      });
      yield* writer.write(encodePairingFrame(cancelMessage));
      yield* writer.write(new Socket.CloseEvent(1000));
    }),
  ).pipe(Effect.timeout("2 seconds"), Effect.ignore);
  const sessionKeyId = deviceIdFromPublicKey(session.signer.alg, session.signer.publicKey);
  const issueHostTicket = Effect.gen(function* () {
    const dsig = yield* signer
      .sign(accountBindSigningInput(host.hostId, sessionKeyId))
      .pipe(Effect.mapError(() => failure("device-key-unavailable", "The key could not sign.")));
    const current = input.currentSession === undefined ? session : yield* input.currentSession;
    const issued = yield* accountCall(current, "/v1/account/hosts/token", [
      ["hostId", host.hostId],
      ["dalg", signer.alg],
      ["dk", encodeBase64url(signer.publicKey)],
      ["dsig", encodeBase64url(dsig)],
    ]);
    const ticket = issued.json?.token;
    if (issued.status === 429 || issued.status >= 500) {
      return yield* failure("relay-unreachable", "The relay is temporarily unavailable.");
    }
    // The account no longer has this host: as final as the host saying no. Any other 404 is a
    // relay out of step for a while.
    if (issued.status === 404) {
      return issued.json?.error === "host-not-on-account"
        ? yield* failure("rejected", "This host is no longer on the account.")
        : yield* failure("relay-unreachable", "The relay is temporarily unavailable.");
    }
    // Not the host's answer: the relay may only be out of step for a moment.
    if (issued.status !== 200 || typeof ticket !== "string") {
      return yield* failure("invalid-reply", "The relay did not hand out a ticket for this host.");
    }
    return ticket;
  });

  const connectionFailure = (error: unknown) => {
    noteSocketFailure(error);
    return relayReason === "key-mismatch"
      ? failure("key-mismatch", "The host answered with a different key than the account lists.")
      : failure("host-offline", "The host is offline or not connected to the relay.");
  };

  const remainingMs = Effect.map(Clock.currentTimeMillis, (now) => deadline - now);

  const connected = Effect.gen(function* () {
    let promptShown = false;
    const codeShown = input.codeShown ?? Effect.succeed(true);
    const needsScreen = () =>
      failure("approval-required", "The host asks for approval and no screen shows the code.");
    const showPrompt = (confirmationCode: string) =>
      Effect.suspend(() => {
        if (promptShown) return Effect.void;
        promptShown = true;
        return onProgress({ phase: "awaiting-approval", confirmationCode });
      });

    const initial = yield* Effect.scoped(
      Effect.gen(function* () {
        const ticket = yield* issueHostTicket;
        yield* onProgress({ phase: "connecting", relayUrl: session.offer.relayUrl });
        stage = "handshake";
        const socket = yield* makeK3RelayE2eeSocket({
          relayUrl: session.offer.relayUrl,
          hostId: host.hostId,
          hostIdentityKey: host.hostIdentityKey,
          admission: { kind: "account", hostId: host.hostId, signer, ticket },
        });
        const reader = yield* socket.reader.pipe(Effect.mapError(connectionFailure));
        const writer = yield* socket.writer;
        const info = yield* socket.sessionInfo.pipe(Effect.mapError(connectionFailure));
        stage = "claim";
        const created = yield* createAccountClaim({
          transcriptHash: info.transcriptHash,
          signer,
          name: input.deviceName,
          ticket,
          relayUrl: session.offer.relayUrl,
          hostIdentityKey: host.hostIdentityKey,
        }).pipe(Effect.mapError((error) => failure("invalid-reply", error.detail)));
        yield* writer
          .write(encodePairingFrame(created.claim))
          .pipe(Effect.mapError(connectionFailure));
        // 自動承認の応答がすぐに届く場合は、照合が不要なコードを表示しない。
        stage = "approval";
        // With nobody to see the code, a host that has not approved on its own by now waits
        // for a comparison nobody can make, so the claim is withdrawn.
        const withdraw = yield* Deferred.make<void>();
        const prompt = yield* Effect.sleep("750 millis").pipe(
          Effect.andThen(() => codeShown),
          Effect.flatMap((shown) =>
            shown ? Effect.succeed(true) : Effect.andThen(Effect.sleep("5 seconds"), codeShown),
          ),
          Effect.flatMap((shown) =>
            shown
              ? showPrompt(created.confirmationCode)
              : Deferred.succeed(withdraw, undefined).pipe(Effect.asVoid),
          ),
          Effect.forkChild,
        );
        const waitMs = yield* remainingMs;
        if (waitMs <= 0) {
          yield* Fiber.interrupt(prompt);
          return yield* failure("timeout", "The host did not answer in time.");
        }
        const answer = reader.pull.pipe(
          Effect.map(([frame]) => ({ kind: "frame" as const, frame })),
          Effect.catch((error) => {
            noteSocketFailure(error);
            return Effect.succeed({ kind: "disconnected" as const });
          }),
          Effect.timeoutOrElse({
            duration: waitMs,
            orElse: () => Effect.fail(failure("timeout", "The host did not answer in time.")),
          }),
          Effect.onInterrupt(() =>
            sendBestEffortCancelOnSocket(writer).pipe(
              Effect.flatMap((sent) => (sent ? Effect.void : sendDisconnectedCancel)),
            ),
          ),
        );
        const pulled = yield* Effect.raceFirst(
          answer,
          Effect.andThen(Deferred.await(withdraw), Effect.fail(needsScreen())),
        ).pipe(Effect.ensuring(Fiber.interrupt(prompt)));
        return { created, pulled };
      }),
    );

    const { created } = initial;
    let rawFrame: string | Uint8Array;
    if (initial.pulled.kind === "frame") {
      rawFrame = initial.pulled.frame;
    } else {
      // 確認コード待機中にバックグラウンド等で切断されても、同じ端末鍵で再接続して承認結果を待つ。
      if (!promptShown && !(yield* codeShown)) {
        yield* sendDisconnectedCancel;
        return yield* failure("relay-unreachable", "The relay disconnected before approval.");
      }
      yield* showPrompt(created.confirmationCode);
      let attempt = 0;
      let consecutiveLimitHits = 0;
      let socketCancelSent = false;
      // A wait the relay cut short is not the host leaving the code unanswered, which would
      // count as declining it.
      let lastTicketFailed = false;
      let refusedTickets = 0;
      const outOfTime = () =>
        lastTicketFailed
          ? failure("relay-unreachable", "The relay did not hand out a ticket for this host.")
          : failure("timeout", "The host did not answer in time.");
      const resumeLoop = Effect.gen(function* () {
        while (true) {
          const leftBeforeSleep = yield* remainingMs;
          if (leftBeforeSleep <= 0) {
            return yield* outOfTime();
          }
          // リレーの accountAdmissionsPerHostPerHour (20/時) を枯渇させないよう指数バックオフする。
          const baseDelay = Math.min(reconnectMaxMs, reconnectBaseMs * 2 ** Math.min(attempt, 5));
          const delayMs = Math.min(
            consecutiveLimitHits > 0 ? Math.max(baseDelay, reconnectBaseMs * 8) : baseDelay,
            leftBeforeSleep,
          );
          attempt += 1;
          yield* Effect.sleep(delayMs);
          if ((yield* remainingMs) <= 0) {
            return yield* outOfTime();
          }

          const resumed = yield* Effect.scoped(
            Effect.gen(function* () {
              const ticketResult = yield* Effect.result(issueHostTicket);
              if (ticketResult._tag === "Failure") {
                // An unusable reply may be the relay out of step for a moment (a skewed clock,
                // a reused nonce), so only these end the wait.
                if (
                  ticketResult.failure.reason === "session-expired" ||
                  ticketResult.failure.reason === "device-key-unavailable" ||
                  ticketResult.failure.reason === "rejected"
                ) {
                  return yield* ticketResult.failure;
                }
                lastTicketFailed = true;
                // A reply that stays unusable will not change before the deadline.
                if (ticketResult.failure.reason === "invalid-reply") {
                  refusedTickets += 1;
                  if (refusedTickets >= 3) {
                    return yield* failure(
                      "relay-unreachable",
                      "The relay kept refusing a ticket for this host.",
                    );
                  }
                }
                return { kind: "retry" as const };
              }
              lastTicketFailed = false;
              refusedTickets = 0;
              const ticket = ticketResult.success;
              const socket = yield* makeK3RelayE2eeSocket({
                relayUrl: session.offer.relayUrl,
                hostId: host.hostId,
                hostIdentityKey: host.hostIdentityKey,
                admission: { kind: "account", hostId: host.hostId, signer, ticket },
              });
              const readerResult = yield* Effect.result(
                socket.reader.pipe(Effect.mapError(connectionFailure)),
              );
              if (readerResult._tag === "Failure") {
                if (readerResult.failure.reason === "key-mismatch") {
                  return yield* readerResult.failure;
                }
                // リレーが明示的に host-offline (4404) を返した場合は PC 側が落ちているため即終了する。
                if (relayReason === "host-offline" || closeCode === 4404) {
                  return yield* failure(
                    "approval-interrupted",
                    "The connection closed before an answer.",
                  );
                }
                if (relayReason === "limit" || closeCode === 4429) {
                  consecutiveLimitHits += 1;
                  if (consecutiveLimitHits >= 3) {
                    return yield* failure(
                      "approval-interrupted",
                      "The connection closed before an answer.",
                    );
                  }
                }
                return { kind: "retry" as const };
              }
              consecutiveLimitHits = 0;
              const reader = readerResult.success;
              const writer = yield* socket.writer;
              const infoResult = yield* Effect.result(
                socket.sessionInfo.pipe(Effect.mapError(connectionFailure)),
              );
              if (infoResult._tag === "Failure") {
                if (infoResult.failure.reason === "key-mismatch") {
                  return yield* infoResult.failure;
                }
                if (relayReason === "host-offline" || closeCode === 4404) {
                  return yield* failure(
                    "approval-interrupted",
                    "The connection closed before an answer.",
                  );
                }
                return { kind: "retry" as const };
              }
              const resumeMessage = yield* createAccountClaimResume({
                transcriptHash: infoResult.success.transcriptHash,
                signer,
                name: input.deviceName,
                ticket,
              }).pipe(Effect.mapError((error) => failure("invalid-reply", error.detail)));
              const writeResult = yield* Effect.result(
                writer
                  .write(encodePairingFrame(resumeMessage))
                  .pipe(Effect.mapError(connectionFailure)),
              );
              if (writeResult._tag === "Failure") {
                return { kind: "retry" as const };
              }
              attempt = 0;
              const waitMs = yield* remainingMs;
              if (waitMs <= 0) {
                return yield* failure("timeout", "The host did not answer in time.");
              }
              return yield* reader.pull.pipe(
                Effect.map(([frame]) => ({ kind: "frame" as const, frame })),
                Effect.catch((error) => {
                  noteSocketFailure(error);
                  return Effect.succeed({ kind: "retry" as const });
                }),
                Effect.timeoutOrElse({
                  duration: waitMs,
                  orElse: () => Effect.fail(failure("timeout", "The host did not answer in time.")),
                }),
                Effect.onInterrupt(() =>
                  sendBestEffortCancelOnSocket(writer).pipe(
                    Effect.tap((sent) =>
                      Effect.sync(() => {
                        socketCancelSent = sent;
                      }),
                    ),
                    Effect.asVoid,
                  ),
                ),
              );
            }),
          );
          if (resumed.kind === "frame") {
            const decoded = decodePairingFrame(resumed.frame);
            if (
              isRecord(decoded) &&
              decoded.type === "pairing-rejected" &&
              decoded.reason === "invalid-claim"
            ) {
              return yield* failure(
                "approval-interrupted",
                "The connection closed before an answer.",
              );
            }
            if (
              isRecord(decoded) &&
              decoded.type === "pairing-rejected" &&
              decoded.reason === "expired"
            ) {
              return yield* failure("timeout", "The host did not answer in time.");
            }
            return resumed.frame;
          }
        }
      }).pipe(Effect.onInterrupt(() => (socketCancelSent ? Effect.void : sendDisconnectedCancel)));
      rawFrame = yield* resumeLoop;
    }

    stage = "reply";
    const decoded = decodePairingFrame(rawFrame);
    const reply = receivePairingReply(created.state, decoded, yield* Clock.currentTimeMillis);
    if (reply.phase === "failed") {
      return yield* failure(
        reply.reason === "invalid-reply"
          ? "invalid-reply"
          : reply.reason === "expired"
            ? "timeout"
            : "rejected",
        reply.reason === "expired"
          ? "The host did not answer in time."
          : "The host did not let this device in.",
      );
    }
    if (reply.phase !== "paired") {
      return yield* failure("invalid-reply", "The host's reply is invalid.");
    }
    return {
      record: reply.record,
      bootstrapToken: reply.bootstrapToken,
      keyId,
      signer,
    } satisfies K3RelayPairedDevice;
  });

  return yield* connected.pipe(
    Effect.provide(layerE2eeCrypto),
    Effect.catch((error) =>
      Effect.gen(function* () {
        const at = yield* Clock.currentTimeMillis;
        const diagnostic = {
          stage,
          at,
          elapsedMs: Math.max(0, at - startedAt),
          transport,
          ...(closeCode === undefined ? {} : { closeCode }),
          ...(relayReason ? { relayReason } : {}),
        };
        yield* Effect.annotateCurrentSpan({
          "relay.connect.stage": stage,
          "relay.connect.failure": error.reason,
          "relay.connect.elapsedMs": diagnostic.elapsedMs,
          "relay.connect.transport": transport,
          "relay.connect.closeCode": closeCode ?? 0,
          "relay.connect.relayReason": relayReason ?? "unknown",
        });
        return yield* new K3RelayAccountClientError({
          reason: error.reason,
          detail: error.detail,
          diagnostic,
        });
      }),
    ),
    Effect.onError(() => Effect.ignore(keys.value.remove(keyId))),
  );
});

/** The sentence a screen shows for a sign-in or account connection that did not finish. */
export function k3relayAccountFailureText(
  reason: K3RelayAccountFailureReason,
  resolve: M = mFallback,
): string {
  switch (reason) {
    case "accounts-unavailable":
      return resolve(msg("This relay does not offer sign-in. Pair with a QR code instead."));
    case "provider-unavailable":
      return resolve(msg("This relay does not offer that sign-in."));
    case "relay-unreachable":
      return resolve(msg("This device can't reach the relay."));
    case "sign-in-cancelled":
      return resolve(msg("Signing in was cancelled."));
    case "cleanup-failed":
      return resolve(msg("Some account connections could not be removed. Try again."));
    case "sign-in-failed":
      return resolve(msg("Signing in did not finish. Try again."));
    case "session-expired":
      return resolve(msg("The sign-in expired. Sign in again."));
    case "device-key-unavailable":
      return resolve(msg("This device cannot store a key for the relay."));
    case "approval-interrupted":
    // Withdrawn because no screen showed the code; connecting here shows a new one.
    case "approval-required":
      return resolve(
        msg("The connection closed while waiting for approval. Connect again to get a new code."),
      );
    case "host-offline":
      return resolve(msg("The host is offline or not connected to the relay."));
    case "key-mismatch":
      return resolve(
        msg(
          "The host answered with a different key than the account lists. Someone may be intercepting the connection. Nothing was sent.",
        ),
      );
    case "rejected":
      return resolve(msg("The host did not let this device in."));
    case "timeout":
      return resolve(msg("Nobody approved this device in time. Try again."));
    case "invalid-reply":
      return resolve(msg("The answer could not be verified. Nothing was saved."));
  }
}
