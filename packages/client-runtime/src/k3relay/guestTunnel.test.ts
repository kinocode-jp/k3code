import { encodeBase64url } from "@t3tools/shared/relay";
import { describe, expect, it } from "vite-plus/test";

import { decodeGuestRelayLinkFragment } from "./guestTunnel.ts";

const fragment = {
  v: 1,
  relayUrl: "https://relay.k3.test",
  hostIdentityKey: encodeBase64url(new Uint8Array(32).fill(1)),
  deviceSeed: encodeBase64url(new Uint8Array(32).fill(2)),
  grant: {
    v: 1,
    hostId: "host",
    deviceId: "device",
    alg: "ed25519",
    issuedAt: 1,
    expiresAt: 2,
    nonce: "nonce-nonce-nonce-1",
    sig: "sig",
  },
  invite: "share.signature",
};

const encode = (value: unknown) => encodeBase64url(new TextEncoder().encode(JSON.stringify(value)));

describe("decodeGuestRelayLinkFragment", () => {
  it("reads a link's fragment", () => {
    expect(decodeGuestRelayLinkFragment(encode(fragment))).toEqual(fragment);
  });

  it("refuses another version, a missing field, and text that is not a fragment", () => {
    expect(decodeGuestRelayLinkFragment(encode({ ...fragment, v: 2 }))).toBeNull();
    const { invite: _invite, ...withoutInvite } = fragment;
    expect(decodeGuestRelayLinkFragment(encode(withoutInvite))).toBeNull();
    expect(decodeGuestRelayLinkFragment("share.signature")).toBeNull();
    expect(decodeGuestRelayLinkFragment("")).toBeNull();
  });
});
