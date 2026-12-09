import { GuestRelayLinkFragment } from "@t3tools/contracts";
import { decodeBase64url, parseGrant, relayHostId } from "@t3tools/shared/relay";
import {
  deviceSignerFromKeypair,
  identityPublicKeyFromSeed,
  layerE2eeCrypto,
} from "@t3tools/shared/socketE2ee";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";

import type { ConnectionTransport } from "../connection/model.ts";
import { K3RelayAdmissionError } from "./admission.ts";
import { openK3RelayTunnel } from "./tunnel.ts";

/**
 * K3 Relay のゲストのリンク。断片（`#` の後ろ）を読み、リンク専用の使い捨ての端末として
 * ホストまで E2E の通り道を開く。リレーは暗号文しか見ない。
 */

const decodeFragmentJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(GuestRelayLinkFragment),
);

/** 断片を読む。形が違う・版が違う・壊れているものは null。 */
export const decodeGuestRelayLinkFragment = (text: string): GuestRelayLinkFragment | null => {
  const bytes = decodeBase64url(text.trim());
  if (bytes === null || bytes.length === 0) return null;
  let json: string;
  try {
    json = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  return Option.getOrNull(decodeFragmentJson(json));
};

export interface K3RelayGuestTunnel {
  readonly transport: ConnectionTransport;
  /** 通り道がなくなったら終わる。 */
  readonly closed: Promise<void>;
  readonly close: () => Promise<void>;
}

/** 断片の鍵と grant で、ホストまでの通り道を開く。開けなければ理由つきで失敗する。 */
export const openK3RelayGuestTunnel = async (
  fragment: GuestRelayLinkFragment,
): Promise<K3RelayGuestTunnel> => {
  const hostIdentityKey = decodeBase64url(fragment.hostIdentityKey, 32);
  const seed = decodeBase64url(fragment.deviceSeed, 32);
  const grant = parseGrant(fragment.grant);
  if (hostIdentityKey === null || seed === null || grant === null) {
    throw new K3RelayAdmissionError({ reason: "unauthorized", detail: "The link is damaged." });
  }
  const signer = deviceSignerFromKeypair({
    alg: "ed25519",
    secretKey: seed,
    publicKey: identityPublicKeyFromSeed(seed),
  });
  const scope = Scope.makeUnsafe();
  try {
    const tunnel = await Effect.runPromise(
      openK3RelayTunnel({
        relayUrl: fragment.relayUrl,
        hostId: relayHostId(hostIdentityKey),
        hostIdentityKey,
        signer,
        grant,
      }).pipe(
        Scope.provide(scope),
        Effect.provide(Layer.merge(Socket.layerWebSocketConstructorGlobal, layerE2eeCrypto)),
      ),
    );
    return {
      transport: tunnel.transport,
      closed: Effect.runPromise(Effect.asVoid(tunnel.closed)),
      close: () => Effect.runPromise(Scope.close(scope, Exit.void)),
    };
  } catch (error) {
    await Effect.runPromise(Scope.close(scope, Exit.void));
    throw error;
  }
};
