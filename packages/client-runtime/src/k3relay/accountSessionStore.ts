import {
  type AccountProvider,
  decodeBase64url,
  encodeBase64url,
  isAccountProvider,
} from "@t3tools/shared/relay";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { K3RelayAccountSession } from "./account.ts";

/**
 * Where a device keeps its K3 Connect account session between launches, like T3 Connect, so new
 * hosts on the account are added without opening the sign-in screen. The token is useless without
 * the bound key, which stays in the `DeviceKeyStore`. Without this service, sessions stay in memory.
 */
export class K3RelayAccountSessionStore extends Context.Service<
  K3RelayAccountSessionStore,
  {
    /** Browsers share the record across tabs. Account changes can contain record updates. */
    readonly acquireLock?: (name: "record" | "change") => Effect.Effect<() => void>;
    readonly read: Effect.Effect<Option.Option<string>, "unavailable">;
    readonly write: (text: string) => Effect.Effect<void>;
    readonly clear: Effect.Effect<void>;
  }
>()("@t3tools/client-runtime/k3relay/accountSessionStore/K3RelayAccountSessionStore") {}

const KeptSession = Schema.Struct({
  relayUrl: Schema.String,
  providers: Schema.Array(Schema.String),
  issuer: Schema.String,
  accountKey: Schema.String,
  provider: Schema.String,
  token: Schema.String,
  expiresAt: Schema.Number,
  keyId: Schema.String,
});
const DeviceLeave = Schema.Struct({
  relayUrl: Schema.String,
  body: Schema.Struct({
    token: Schema.String,
    alg: Schema.String,
    key: Schema.String,
    ts: Schema.Number,
    nonce: Schema.String,
    sig: Schema.String,
  }),
});
export type DeviceLeave = typeof DeviceLeave.Type;
const SavedAccount = Schema.fromJsonString(
  Schema.Struct({
    v: Schema.Literal(1),
    accountId: Schema.String,
    /** Hosts this device already added or declined; a host removed here is not added again. */
    handledHostIds: Schema.Array(Schema.String),
    leaves: Schema.optionalKey(Schema.Array(DeviceLeave)),
    cleanupPending: Schema.optionalKey(Schema.Boolean),
    /** Null after the session ended on its own: the hosts above stay handled for the next sign-in. */
    session: Schema.NullOr(KeptSession),
  }),
);
const decodeSaved = Schema.decodeUnknownOption(SavedAccount);
const encodeSaved = Schema.encodeSync(SavedAccount);

export interface SavedK3RelayAccount {
  readonly accountId: string;
  readonly handledHostIds: ReadonlyArray<string>;
  readonly leaves?: readonly DeviceLeave[];
  readonly cleanupPending?: boolean;
  readonly signedIn: {
    readonly session: Omit<K3RelayAccountSession, "signer">;
    readonly provider: AccountProvider;
  } | null;
  /** A kept session this build cannot read: its device key is removed on the next restore. */
  readonly unreadableKeyId?: string;
}

export function decodeSavedK3RelayAccount(text: string): SavedK3RelayAccount | null {
  const saved = decodeSaved(text);
  if (Option.isNone(saved)) return null;
  const { accountId, handledHostIds, session } = saved.value;
  const queue = saved.value.leaves?.length ? { leaves: saved.value.leaves } : {};
  const cleanupPending = saved.value.cleanupPending === true;
  if (session === null)
    return { ...queue, accountId, handledHostIds, cleanupPending, signedIn: null };
  const accountKey = decodeBase64url(session.accountKey, 32);
  if (accountKey === null || !isAccountProvider(session.provider)) {
    return {
      accountId,
      handledHostIds,
      cleanupPending,
      signedIn: null,
      ...queue,
      unreadableKeyId: session.keyId,
    };
  }
  return {
    accountId,
    handledHostIds,
    cleanupPending,
    ...queue,
    signedIn: {
      session: {
        offer: {
          relayUrl: session.relayUrl,
          providers: session.providers.filter(isAccountProvider),
          issuer: session.issuer,
          accountKey,
        },
        accountId,
        token: session.token,
        expiresAt: session.expiresAt,
        keyId: session.keyId,
      },
      provider: session.provider,
    },
  };
}

export function encodeSavedK3RelayAccount(saved: SavedK3RelayAccount): string {
  const kept = saved.signedIn;
  return encodeSaved({
    v: 1,
    ...(saved.leaves?.length ? { leaves: saved.leaves } : {}),
    accountId: saved.accountId,
    // Pruned to the account's hosts on each sync, so this stays as small as the account.
    handledHostIds: [...new Set(saved.handledHostIds)],
    ...(saved.cleanupPending ? { cleanupPending: true } : {}),
    session:
      kept === null
        ? null
        : {
            relayUrl: kept.session.offer.relayUrl,
            providers: [...kept.session.offer.providers],
            issuer: kept.session.offer.issuer,
            accountKey: encodeBase64url(kept.session.offer.accountKey),
            provider: kept.provider,
            token: kept.session.token,
            expiresAt: kept.session.expiresAt,
            keyId: kept.session.keyId,
          },
  });
}
