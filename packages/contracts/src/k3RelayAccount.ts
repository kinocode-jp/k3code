import * as Effect from "effect/Effect";
import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { EnvironmentAuthorizationError } from "./auth.ts";
import { NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { DEFAULT_K3_RELAY_URL } from "./k3Relay.ts";

/**
 * Accounts on the host side of the K3 relay (spec v3.5 §20): signing this host in to an account
 * at the relay, so the account's devices find it, and the approval policy for devices that come
 * through an account. Approval is on by default; turning it off needs an acknowledged risk.
 */

export const K3_RELAY_ACCOUNT_METHODS = {
  subscribe: "k3relay.account.subscribe",
  signIn: "k3relay.account.signIn",
  signOut: "k3relay.account.signOut",
  setApproval: "k3relay.account.setApproval",
  getKinocodeUsage: "k3relay.account.getKinocodeUsage",
} as const;

export const K3RelayAccountProvider = Schema.Literals(["kinocode", "github", "google", "apple"]);
export type K3RelayAccountProvider = typeof K3RelayAccountProvider.Type;

export function k3RelaySessionProvider(
  relayUrl: string,
  provider: K3RelayAccountProvider,
): K3RelayAccountProvider {
  const relay = relayUrl.replace(/^https:/u, "wss:").replace(/\/$/u, "");
  return provider === "google" && relay === DEFAULT_K3_RELAY_URL ? "kinocode" : provider;
}

export const K3RelayAccountFailure = Schema.Literals([
  "policy-disallowed",
  "disabled",
  "not-registered",
  "provider-unavailable",
  "relay-unreachable",
  "sign-in-failed",
  "sign-in-cancelled",
  "risk-not-acknowledged",
  "internal",
]);
export type K3RelayAccountFailure = typeof K3RelayAccountFailure.Type;

export class K3RelayAccountError extends Schema.TaggedError<K3RelayAccountError>()(
  "K3RelayAccountError",
  { failure: K3RelayAccountFailure },
) {
  override get message(): string {
    switch (this.failure) {
      case "policy-disallowed":
        return "Your organization's policy does not allow the K3 relay on this host.";
      case "disabled":
        return "Turn on the K3 relay before signing in.";
      case "not-registered":
        return "This host is not registered with the relay yet. Wait until it is connected.";
      case "provider-unavailable":
        return "The relay does not offer this sign-in.";
      case "relay-unreachable":
        return "The relay could not be reached.";
      case "sign-in-failed":
        return "Signing in did not finish.";
      case "sign-in-cancelled":
        return "Signing in was cancelled.";
      case "risk-not-acknowledged":
        return "Turning approval off needs the risk acknowledged.";
      case "internal":
        return "The K3 relay could not complete the request.";
    }
  }
}

/** A device that came through an account and waits in the host's approval (pairing) state. */
export const K3RelayAccountPendingDevice = Schema.Struct({
  deviceId: TrimmedNonEmptyString,
  /**
   * The host's user opened "Add device" and this is its first device: approving needs no code
   * comparison. Otherwise the codes must be compared, as for QR pairing.
   */
  oneTap: Schema.Boolean,
});
export type K3RelayAccountPendingDevice = typeof K3RelayAccountPendingDevice.Type;

const DirectoryId = Schema.String.check(Schema.isPattern(/^[a-z2-7]{32}$/u));
export const K3RelayDirectory = Schema.Struct({
  hosts: Schema.Array(
    Schema.Struct({
      hostId: DirectoryId,
      pairedDeviceId: Schema.optionalKey(Schema.NullOr(DirectoryId)),
      hostName: Schema.NullOr(Schema.String.check(Schema.isMaxLength(128))),
      online: Schema.Boolean,
    }),
  ),
  devices: Schema.Array(
    Schema.Struct({
      alias: Schema.String.check(Schema.isPattern(/^[a-z2-7]{16}$/u)),
      deviceId: Schema.NullOr(DirectoryId),
    }),
  ),
});

export const K3RelayAccountState = Schema.Struct({
  desktopCode: Schema.optionalKey(Schema.Struct({ code: Schema.String, challenge: Schema.String })),
  directory: Schema.optionalKey(Schema.NullOr(K3RelayDirectory)),
  /** What the relay offers; empty when it has no accounts or could not be reached. */
  availableProviders: Schema.Array(K3RelayAccountProvider),
  signedIn: Schema.Boolean,
  provider: Schema.NullOr(K3RelayAccountProvider),
  /** Account identifier (`sub`) used by headless hosts via `--for <id>`. */
  accountId: Schema.NullOr(TrimmedNonEmptyString).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  /** Epoch milliseconds. */
  signedInAt: Schema.NullOr(NonNegativeInt),
  /** A sign-in waits for the browser to come back to this machine. */
  signInPending: Schema.Boolean,
  apiSetup: Schema.optionalKey(Schema.Literals(["ready", "failed"])),
  lastError: Schema.NullOr(K3RelayAccountFailure),
  /** Devices that come through an account need the host's approval (spec §20.3). */
  requireApproval: Schema.Boolean,
  /** When the user turned approval off after being shown the risk. */
  approvalOptOutAt: Schema.NullOr(NonNegativeInt),
  lastPairingInterruptedAt: Schema.optionalKey(Schema.Number),
  pendingDevice: Schema.NullOr(K3RelayAccountPendingDevice),
});
export type K3RelayAccountState = typeof K3RelayAccountState.Type;

export const K3RelayAccountSignInInput = Schema.Struct({
  desktop: Schema.optionalKey(
    Schema.Struct({
      alg: Schema.Literals(["ed25519", "p256"]),
      key: Schema.String,
      challenge: Schema.String,
    }),
  ),
  provider: K3RelayAccountProvider,
  setupApi: Schema.optionalKey(Schema.Boolean),
  allowAccountDevices: Schema.optionalKey(Schema.Boolean),
});
export type K3RelayAccountSignInInput = typeof K3RelayAccountSignInInput.Type;

export const K3RelayAccountSignInResult = Schema.Struct({
  /** Open in a browser on this host's machine: the provider returns to a loopback listener. */
  authorizeUrl: TrimmedNonEmptyString,
});
export type K3RelayAccountSignInResult = typeof K3RelayAccountSignInResult.Type;

export const K3RelayAccountApprovalInput = Schema.Struct({
  requireApproval: Schema.Boolean,
  /** Must be true to turn approval off: the user saw why it matters and chose anyway. */
  acknowledgedRisk: Schema.Boolean,
});
export type K3RelayAccountApprovalInput = typeof K3RelayAccountApprovalInput.Type;

const K3RelayAccountRpcError = Schema.Union([K3RelayAccountError, EnvironmentAuthorizationError]);

export const WsK3RelayAccountSubscribeRpc = Rpc.make(K3_RELAY_ACCOUNT_METHODS.subscribe, {
  payload: Schema.Struct({}),
  success: K3RelayAccountState,
  error: EnvironmentAuthorizationError,
  stream: true,
});

export const WsK3RelayAccountSignInRpc = Rpc.make(K3_RELAY_ACCOUNT_METHODS.signIn, {
  payload: K3RelayAccountSignInInput,
  success: K3RelayAccountSignInResult,
  error: K3RelayAccountRpcError,
});

export const WsK3RelayAccountSignOutRpc = Rpc.make(K3_RELAY_ACCOUNT_METHODS.signOut, {
  payload: Schema.Struct({}),
  error: K3RelayAccountRpcError,
});

export const K3RelayKinocodeModelWeight = Schema.Struct({
  modelKey: TrimmedNonEmptyString,
  weight: NonNegativeInt,
  note: Schema.String,
  source: Schema.Literals(["manual", "auto"]),
  updatedAt: Schema.String,
});
export type K3RelayKinocodeModelWeight = typeof K3RelayKinocodeModelWeight.Type;

export const K3RelayKinocodeMonthlyUsage = Schema.Struct({
  usedTokens: NonNegativeInt,
  reservedTokens: NonNegativeInt,
  limitTokens: Schema.NullOr(NonNegativeInt),
  remainingTokens: Schema.NullOr(NonNegativeInt),
  windowStart: Schema.String,
  windowEnd: Schema.String,
});
export type K3RelayKinocodeMonthlyUsage = typeof K3RelayKinocodeMonthlyUsage.Type;

export const K3RelayKinocodeUsageResult = Schema.Struct({
  plan: Schema.String,
  unlimited: Schema.Boolean,
  monthly: K3RelayKinocodeMonthlyUsage,
  defaultWeight: NonNegativeInt,
  modelWeights: Schema.Array(K3RelayKinocodeModelWeight),
});
export type K3RelayKinocodeUsageResult = typeof K3RelayKinocodeUsageResult.Type;

export const WsK3RelayAccountSetApprovalRpc = Rpc.make(K3_RELAY_ACCOUNT_METHODS.setApproval, {
  payload: K3RelayAccountApprovalInput,
  success: K3RelayAccountState,
  error: K3RelayAccountRpcError,
});

export const WsK3RelayAccountGetKinocodeUsageRpc = Rpc.make(
  K3_RELAY_ACCOUNT_METHODS.getKinocodeUsage,
  {
    payload: Schema.Struct({}),
    success: K3RelayKinocodeUsageResult,
    error: K3RelayAccountRpcError,
  },
);

const AUTO_KINOCODE_SUFFIX_RE = /^(latest|\d{4}(-\d{2}(-\d{2})?|\d{4}))$/;

function normalizeKinocodeModelKey(model: string): string {
  const tail = model
    .slice(model.lastIndexOf("/") + 1)
    .trim()
    .toLowerCase()
    .replaceAll(".", "-");
  return tail.startsWith("zai-") ? tail.slice("zai-".length) : tail;
}

export function resolveKinocodeModelWeight(
  modelId: string,
  weights: ReadonlyArray<K3RelayKinocodeModelWeight>,
  defaultWeight: number,
): {
  readonly weight: number;
  readonly matched: K3RelayKinocodeModelWeight | null;
} {
  const norm = normalizeKinocodeModelKey(modelId);
  if (!norm) return { weight: defaultWeight, matched: null };
  let best: K3RelayKinocodeModelWeight | null = null;
  let bestExact = false;
  let bestManual = false;
  let bestLen = -1;
  for (const item of weights) {
    const key = item.modelKey;
    const isExact = norm === key;
    let matches = isExact;
    if (!matches && norm.startsWith(`${key}-`)) {
      if (item.source === "manual") {
        matches = true;
      } else {
        const suffix = norm.slice(key.length + 1);
        matches = AUTO_KINOCODE_SUFFIX_RE.test(suffix);
      }
    }
    if (!matches) continue;
    const isManual = item.source === "manual";
    const len = key.length;
    if (
      best === null ||
      (isExact && !bestExact) ||
      (isExact === bestExact && len > bestLen) ||
      (isExact === bestExact && len === bestLen && isManual && !bestManual)
    ) {
      best = item;
      bestExact = isExact;
      bestManual = isManual;
      bestLen = len;
    }
  }
  return { weight: best?.weight ?? defaultWeight, matched: best };
}
