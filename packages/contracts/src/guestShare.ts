import * as Schema from "effect/Schema";

import { ChatAttachment } from "./chatAttachment.ts";
import {
  GuestMessageId,
  GuestShareId,
  IsoDateTime,
  ThreadId,
  TrimmedNonEmptyString,
  TrimmedString,
} from "./baseSchemas.ts";

/**
 * A guest share lets one unauthenticated browser watch a thread over T3 Connect and propose
 * messages the owner must send or dismiss. The thread projection holds this public state; the
 * credentials are derived from the share id with a server key and never stored.
 * K3 Relay でも同じ共有を使える（経路は `ThreadGuestShare.host` を参照）。
 */
export const GUEST_SHARE_TTL_MS = 24 * 60 * 60 * 1000;
export const GUEST_MESSAGE_MAX_LENGTH = 4_000;
export const GUEST_NAME_MAX_LENGTH = 40;
export const GUEST_PENDING_MESSAGE_LIMIT = 3;
/** Resolved messages kept so the guest can see what happened to what they sent. */
export const GUEST_RESOLVED_MESSAGE_LIMIT = 20;
/** Files a guest can attach to one message, and their total size. */
export const GUEST_MESSAGE_MAX_ATTACHMENTS = 4;
export const GUEST_MESSAGE_MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
/** Total size of the files in a share's waiting messages, so a guest cannot fill the disk. */
export const GUEST_PENDING_ATTACHMENT_BYTES_LIMIT = 20 * 1024 * 1024;

export const ThreadGuestMessageStatus = Schema.Literals(["pending", "sent", "dismissed"]);
export type ThreadGuestMessageStatus = typeof ThreadGuestMessageStatus.Type;

export const ThreadGuestMessage = Schema.Struct({
  id: GuestMessageId,
  text: Schema.String,
  status: ThreadGuestMessageStatus,
  submittedAt: IsoDateTime,
  /** The thread's attachments, deleted if the message is dismissed. Absent on older messages. */
  attachments: Schema.optional(Schema.Array(ChatAttachment)),
});
export type ThreadGuestMessage = typeof ThreadGuestMessage.Type;

export const ThreadGuestShare = Schema.Struct({
  id: GuestShareId,
  /**
   * リンクが通る経路。T3 Connect のトンネルのホスト名か、K3 Relay なら `k3relay:<host id>`
   * （{@link guestRelayRoute}）。ゲストの経路は、同じ経路がまだ使えるときだけ答える。
   */
  host: TrimmedNonEmptyString,
  createdAt: IsoDateTime,
  expiresAt: IsoDateTime,
  /** Set once, when the guest redeems the link. */
  guestName: Schema.NullOr(TrimmedNonEmptyString),
  messages: Schema.Array(ThreadGuestMessage),
});
export type ThreadGuestShare = typeof ThreadGuestShare.Type;

export const pendingGuestMessageCount = (share: ThreadGuestShare | null | undefined): number =>
  share?.messages.filter((message) => message.status === "pending").length ?? 0;

export const GuestShareCreateInput = Schema.Struct({ threadId: ThreadId });
export type GuestShareCreateInput = typeof GuestShareCreateInput.Type;

export const GuestShareCreateResult = Schema.Struct({
  url: TrimmedNonEmptyString,
  share: ThreadGuestShare,
});
export type GuestShareCreateResult = typeof GuestShareCreateResult.Type;

const GUEST_SHARE_CREATE_MESSAGES = {
  disabled: "Guest links are off. Turn them on in Settings > Labs.",
  connect_unavailable: "Guest links need a running T3 Connect tunnel or a connected K3 Relay.",
  relay_transport_policy:
    "Guest links through K3 Relay need network connections to allow every route. Change it in Settings > Sharing & access.",
  thread_unavailable: "This thread cannot be shared.",
  read_failed: "Failed to read the shared thread.",
  changed: "The guest link changed while it was being created.",
} as const;

export class GuestShareCreateError extends Schema.TaggedError<GuestShareCreateError>()(
  "GuestShareCreateError",
  {
    reason: Schema.Literals([
      "disabled",
      "connect_unavailable",
      "relay_transport_policy",
      "thread_unavailable",
      "read_failed",
      "changed",
    ]),
  },
) {
  override get message(): string {
    return GUEST_SHARE_CREATE_MESSAGES[this.reason];
  }
}

// The name lands in the agent's attribution line, so it must stay one plain line, and the owner
// reads it, so direction overrides cannot make it look like another name.
const NAME_BREAKING_CHARACTER = /[\p{Cc}\p{Zl}\p{Zp}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/u;

export const GuestRedeemRequest = Schema.Struct({
  credential: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString.check(
    Schema.isMaxLength(GUEST_NAME_MAX_LENGTH),
    Schema.makeFilter((name) => !NAME_BREAKING_CHARACTER.test(name), {
      description: "a single line of text",
    }),
  ),
});
export type GuestRedeemRequest = typeof GuestRedeemRequest.Type;

/**
 * The fields of a guest message. The page posts them as multipart form data, with each file as a
 * `file` part; text can be empty when files are attached.
 */
export const GuestSubmitRequest = Schema.Struct({
  /** The share the page shows, so a message from a page for a replaced link is refused instead
      of reaching the new one. */
  shareId: GuestShareId,
  text: TrimmedString.check(Schema.isMaxLength(GUEST_MESSAGE_MAX_LENGTH)),
});
export type GuestSubmitRequest = typeof GuestSubmitRequest.Type;

export const GUEST_ROUTE_PREFIX = "/api/guest";
/** The guest page and guest routes name the share they mean with this query parameter. */
export const GUEST_SHARE_PARAM = "share";

/**
 * One session cookie per share, so a guest keeps every link they joined on a host, and a page
 * for one share never acts with another share's session.
 */
export const guestSessionCookieName = (shareId: string) => `t3_guest_${shareId}`;
/** Serves one HTML render in the shared thread: `?share=<share id>&item=<turn item id>`. */
export const GUEST_RENDER_ROUTE = `${GUEST_ROUTE_PREFIX}/render`;
/** One item of the shared thread, as an expanded row loads it: `?share=<share id>&item=<id>`. */
export const GUEST_ITEM_ROUTE = `${GUEST_ROUTE_PREFIX}/item`;
/**
 * Older turns of the shared thread, as the owner's "Load earlier turns" pages them:
 * `?share=<share id>&cursor=<history cursor>`.
 */
export const GUEST_HISTORY_ROUTE = `${GUEST_ROUTE_PREFIX}/history`;
/** Server-sent output frames of one command in the shared thread: `?share=<share id>&item=<id>`. */
export const GUEST_COMMAND_OUTPUT_ROUTE = `${GUEST_ROUTE_PREFIX}/command-output`;
/**
 * A file in the shared thread or a guest's waiting message: `?share=<share id>&id=<attachment id>`.
 * Images load inline; other files download.
 */
export const GUEST_ATTACHMENT_ROUTE = `${GUEST_ROUTE_PREFIX}/attachment`;
/**
 * An image file on the host that an agent message in the shared thread embeds:
 * `?share=<share id>&path=<absolute path>`.
 */
export const GUEST_MEDIA_ROUTE = `${GUEST_ROUTE_PREFIX}/media`;

/** K3 Relay を通るリンクの `share.host`。`k3relay:<host id>` の形。 */
const GUEST_RELAY_ROUTE_PREFIX = "k3relay:";
export const guestRelayRoute = (hostId: string) => `${GUEST_RELAY_ROUTE_PREFIX}${hostId}`;
export const isGuestRelayRoute = (host: string) => host.startsWith(GUEST_RELAY_ROUTE_PREFIX);

/**
 * K3 Relay 経由のゲストのページは mux の上で話すので、Cookie が効かない。そこで redeem は本文で
 * セッションのトークンを返し、ページは `authorization: K3Guest <token>` で送り返す。ホストは、
 * リレーを通って、その共有のゲストの端末として来た要求にだけ、これを認める。
 */
export const GUEST_RELAY_AUTHORIZATION_SCHEME = "K3Guest";
export const GuestRelayRedeemResponse = Schema.Struct({ token: TrimmedNonEmptyString });
export type GuestRelayRedeemResponse = typeof GuestRelayRedeemResponse.Type;

/**
 * ゲストの使い捨ての端末鍵に、ホストが出したリレーの grant（`packages/shared` の形）。
 * ページは、つなぐ前に `hostIdentityKey` で署名を確かめる。
 */
export const GuestRelayGrant = Schema.Struct({
  v: Schema.Literal(1),
  hostId: Schema.String,
  deviceId: Schema.String,
  alg: Schema.Literal("ed25519"),
  issuedAt: Schema.Number,
  expiresAt: Schema.Number,
  nonce: Schema.String,
  sig: Schema.String,
});
export type GuestRelayGrant = typeof GuestRelayGrant.Type;

/**
 * K3 Relay のゲストのリンクが `#` の後ろに持つもの（JSON を base64url にしたもの）。サーバーには
 * 届かない。静的なゲストのページが読み、アドレス欄から消してから、これでリレーにつなぐ。
 * 形を変えたら `v` を上げる。古いページは、読めないリンクを断る。
 */
export const GuestRelayLinkFragment = Schema.Struct({
  v: Schema.Literal(1),
  /** K3 Relay の URL（例 `https://relay.example.com`）。 */
  relayUrl: TrimmedNonEmptyString,
  /** ホストの識別鍵 `Hk`（base64url）。これを証明できないホストを、ページは断る。 */
  hostIdentityKey: TrimmedNonEmptyString,
  /** このリンク専用の、使い捨ての Ed25519 の端末鍵のシード（base64url）。 */
  deviceSeed: TrimmedNonEmptyString,
  grant: GuestRelayGrant,
  /** 招待 `<share id>.<signature>`。T3 Connect のリンクが持つものと同じ。 */
  invite: TrimmedNonEmptyString,
});
export type GuestRelayLinkFragment = typeof GuestRelayLinkFragment.Type;

/** K3 Relay のゲストのリンクを開くページの既定の URL。サーバーの設定で変えられる。 */
export const DEFAULT_GUEST_RELAY_PAGE_URL = "https://kinocode-jp.github.io/k3code/guest/";
