import {
  type ChatAttachment,
  ChatAttachmentId,
  CommandId,
  DEFAULT_GUEST_RELAY_PAGE_URL,
  GUEST_SHARE_TTL_MS,
  GuestMessageId,
  GuestShareCreateError,
  type GuestShareCreateInput,
  type GuestShareCreateResult,
  GuestShareId,
  type GuestRedeemRequest,
  type GuestRelayLinkFragment,
  type GuestStreamEvent,
  type GuestSubmitRequest,
  type OrchestrationV2AppThread,
  type OrchestrationV2CommandOutputFrame,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2GetTurnItemResult,
  type OrchestrationV2ThreadHistoryPage,
  type OrchestrationV2ThreadStreamItem,
  type OrchestrationV2TurnItem,
  ThreadId,
  TurnItemId,
  guestRelayRoute,
  isGuestRelayRoute,
} from "@t3tools/contracts";
import type { RelayGrant } from "@t3tools/shared/relay";
import { deviceIdFromPublicKey, identityPublicKeyFromSeed } from "@t3tools/shared/socketE2ee";
import { htmlRenderFromToolItem } from "@t3tools/shared/toolOutput";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { base64UrlDecodeUtf8, base64UrlEncode, timingSafeEqualBase64Url } from "../auth/utils.ts";
import * as HistoryReads from "../diagnostics/HistoryReads.ts";
import * as PayloadSigner from "../auth/PayloadSigner.ts";
import {
  attachmentFileExtension,
  createAttachmentId,
  removeAttachmentFiles,
  resolveAttachmentPath,
  resolveAttachmentPathById,
  threadHtmlRenderAttachmentIds,
} from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import { CloudManagedEndpointRuntime } from "../cloud/ManagedEndpointRuntime.ts";
import * as CommandOutputHub from "../orchestration-v2/CommandOutputHub.ts";
import { GUEST_FAILURE } from "../orchestration-v2/GuestShareDecider.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import {
  buildBoundedThreadProjection,
  THREAD_HISTORY_PAGE_POLICY,
  THREAD_HISTORY_SNAPSHOT_ROW_LIMIT,
} from "../orchestration-v2/threadHistoryPaging.ts";
import { coalesceThreadLiveStream } from "../orchestration-v2/ThreadLiveEventCoalescer.ts";
import {
  boundedSnapshotResponseFields,
  buildBoundedThreadStreamSnapshot,
  replaceInheritedInvalidations,
} from "../orchestration-v2/ThreadStream.ts";
import { withLiveTextDeltas } from "../orchestration-v2/ThreadStream.ts";
import {
  compactHistoryPageForWire,
  compactThreadStreamItemForWire,
  makeLiveBodyDeduper,
  projectThreadProjectionForWire,
  projectTurnItemForDetail,
  threadStreamEventItem,
} from "../orchestration-v2/WireProjection.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { guestShareView, guestThreadModel } from "./guestView.ts";
import {
  classifyGuestUploads,
  GUEST_UPLOAD_HEADER_BYTES,
  guestHostImageType,
  type GuestUpload,
  matchesImageSignature,
  repliesShowImage,
} from "./guestAttachments.ts";

const SIGNING_SECRET_NAME = "guest-share-signing-key";
const SHARE_ID_BYTES = 16;
const INVITE_SIGNATURE_BYTES = 16;
const SNAPSHOT_ROW_LIMIT = 600;

// Shares with no open guest stream whose sent image replies are still kept.

const SNAPSHOT_USER_TURN_LIMIT = 20;
const SHARED_THREAD_REPLIES_LIMIT = 64;
// How soon an open read notices that its link stopped working, such as Connect no longer serving
// the host. Closing or replacing the link ends the main stream at once.
const ACCESS_RECHECK_INTERVAL = Duration.seconds(30);

const GUEST_ACCESS_MESSAGES = {
  ...GUEST_FAILURE,
  invalid: "This guest link is not valid.",
  stale_page: "This page is for an older guest link. Reload it to continue.",
  unavailable: "This item is not available.",
  rejected: "The owner's server rejected this request.",
  empty: "Write a message or attach a file.",
  too_many_files: "Attach up to 4 files to a message.",
  too_large: "Attached files can total up to 10 MB per message.",
  unsupported_file: "This file cannot be attached. Images must be PNG, JPEG, GIF, or WebP.",
  files_busy: GUEST_FAILURE.filesBusy,
} as const;

/** What a guest is told. The message comes from `reason`, never from a cause. */
export class GuestShareAccessError extends Schema.TaggedError<GuestShareAccessError>()(
  "GuestShareAccessError",
  {
    reason: Schema.Literals([
      "invalid",
      "inactive",
      "used",
      "busy",
      "stale_page",
      "unavailable",
      "rejected",
      "empty",
      "too_many_files",
      "too_large",
      "unsupported_file",
      "files_busy",
    ]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return GUEST_ACCESS_MESSAGES[this.reason];
  }
}

const guestFailureReason = (cause: unknown): GuestShareAccessError["reason"] =>
  cause === GUEST_FAILURE.inactive
    ? "inactive"
    : cause === GUEST_FAILURE.used
      ? "used"
      : cause === GUEST_FAILURE.busy
        ? "busy"
        : cause === GUEST_FAILURE.filesBusy
          ? "files_busy"
          : "rejected";

const SessionClaims = Schema.Struct({
  kind: Schema.Literal("session"),
  threadId: ThreadId,
  shareId: GuestShareId,
});
type SessionClaims = typeof SessionClaims.Type;
const decodeSessionClaims = Schema.decodeUnknownOption(Schema.fromJsonString(SessionClaims));

const inactive = new GuestShareAccessError({ reason: "inactive" });

/** ゲストが K3 Relay から来られるときの、リレーとホストの情報。 */
export interface GuestRelayRoute {
  readonly hostId: string;
  readonly relayUrl: string;
  /** ホストの識別鍵 `Hk`。 */
  readonly hostIdentityKey: Uint8Array;
}

/**
 * K3 Relay の接続が、ゲスト共有に貸す口。接続は経路の層より上で作られるので、ゲスト共有に
 * 依存できない。代わりに接続のほうが、作られたときにこれを取り付ける。
 */
export interface GuestRelayLink {
  /**
   * リレーにつながっていて、ネットワークからの接続が許されているときの経路。つながっているが
   * 「暗号化した非公開の経路だけ」の設定で使えないときは `"transport-policy"`。ほかは null。
   */
  readonly route: Effect.Effect<GuestRelayRoute | "transport-policy" | null>;
  /** 端末鍵に期限つきの grant を出し、リレーに登録する。出せないときは null。 */
  readonly registerGuest: (input: {
    readonly publicKey: Uint8Array;
    readonly expiresAt: number;
  }) => Effect.Effect<RelayGrant | null>;
  /** リレーに端末の取り消しを送り、その端末の今の接続を切る。 */
  readonly revokeGuest: (deviceId: string) => Effect.Effect<void>;
}

/**
 * ゲストの要求が来た道。K3 Relay から来たなら、E2E で確かめた端末の id。ほかの道なら null。
 * 端末の id は要求の印から取る。要求が送るヘッダーからは決して取らない。
 */
export type GuestRequestVia = { readonly relayDeviceId: string } | null;

/** リレーから来た、今有効な共有のゲストの端末。 */
export interface GuestRelayDevice {
  readonly threadId: ThreadId;
  readonly shareId: GuestShareId;
}

const encodeFragment = (fragment: GuestRelayLinkFragment) =>
  base64UrlEncode(JSON.stringify(fragment));

export class GuestShareService extends Context.Service<
  GuestShareService,
  {
    readonly create: (
      input: GuestShareCreateInput,
    ) => Effect.Effect<GuestShareCreateResult, GuestShareCreateError>;
    /** Spends an invite and returns the session token for the guest's cookie. */
    readonly redeem: (
      request: GuestRedeemRequest,
      via?: GuestRequestVia,
    ) => Effect.Effect<
      { readonly token: string; readonly shareId: GuestShareId },
      GuestShareAccessError
    >;
    /** Succeeds while the session can still open its share. */
    readonly check: (
      session: string,
      via?: GuestRequestVia,
    ) => Effect.Effect<void, GuestShareAccessError>;
    /** Stores the guest's files as the thread's attachments and records the message with them. */
    readonly submit: (
      session: string,
      request: GuestSubmitRequest,
      uploads: ReadonlyArray<GuestUpload>,
      via?: GuestRequestVia,
    ) => Effect.Effect<void, GuestShareAccessError>;
    readonly stream: (
      session: string,
      options?: {
        readonly compactTurnItems?: boolean;
        readonly dedupeBodies?: boolean;
        readonly compactIds?: boolean;
        readonly textDeltas?: boolean;
        readonly compactItemBodies?: boolean;
        readonly pruneOffWindowMessages?: boolean;
      },
      via?: GuestRequestVia,
    ) => Effect.Effect<Stream.Stream<GuestStreamEvent>, GuestShareAccessError>;
    /** The file of an HTML render in the shared thread, and its title. */
    readonly render: (
      session: string,
      itemId: string,
      via?: GuestRequestVia,
    ) => Effect.Effect<{ readonly path: string; readonly title: string }, GuestShareAccessError>;
    /** One item of the shared thread, as the owner's expanded row loads it, without file diffs. */
    readonly item: (
      session: string,
      itemId: string,
      via?: GuestRequestVia,
    ) => Effect.Effect<OrchestrationV2GetTurnItemResult, GuestShareAccessError>;
    /** Older turns of the shared thread, as the owner's client pages them. */
    readonly history: (
      session: string,
      cursor: string,
      via?: GuestRequestVia,
      options?: { readonly compactItemBodies?: boolean },
    ) => Effect.Effect<OrchestrationV2ThreadHistoryPage, GuestShareAccessError>;
    /** A command's output frames, as the owner's expanded row gets them, until the link ends. */
    readonly commandOutput: (
      session: string,
      itemId: string,
      via?: GuestRequestVia,
    ) => Effect.Effect<Stream.Stream<OrchestrationV2CommandOutputFrame>, GuestShareAccessError>;
    /** A file in the shared thread or one of the share's messages, never a dismissed one's. */
    readonly attachment: (
      session: string,
      attachmentId: string,
      via?: GuestRequestVia,
    ) => Effect.Effect<
      { readonly path: string; readonly attachment: ChatAttachment },
      GuestShareAccessError
    >;
    /** An image on the host that an agent reply the guest sees shows, and its type. */
    readonly media: (
      session: string,
      path: string,
      via?: GuestRequestVia,
    ) => Effect.Effect<{ readonly path: string; readonly mimeType: string }, GuestShareAccessError>;
    /** K3 Relay の接続が、作られたときに口を取り付ける。スコープが閉じると外れる。 */
    readonly attachRelay: (link: GuestRelayLink) => Effect.Effect<void, never, Scope.Scope>;
    /**
     * 台帳にない端末が、今有効な K3 Relay の共有から導いたゲストの鍵なら、その共有。共有が
     * 終わった・ほかの端末なら null。止まっているだけ・読めないときは `"unavailable"` で、
     * ゲストはあとで入り直せる。
     */
    readonly relayGuest: (
      deviceId: string,
    ) => Effect.Effect<GuestRelayDevice | "unavailable" | null>;
  }
>()("t3/guest/GuestShareService") {}

/** A reply a guest's stream sent, with its image sources once a media request parsed them. */
interface SentReply {
  readonly text: string;
  sources?: ReadonlyArray<string>;
}

/** The thread record an event carries, for the share and the view. */
const threadOf = (event: OrchestrationV2DomainEvent): OrchestrationV2AppThread | null => {
  switch (event.type) {
    case "thread.guest-share-updated":
    case "thread.metadata-updated":
    case "thread.model-selection-updated":
    case "thread.provider-switched":
      return event.payload;
    default:
      return null;
  }
};

/** A guest sees that a file changed, never the text of the change, whatever its status. */
const withoutFileText = (item: OrchestrationV2TurnItem): OrchestrationV2TurnItem => {
  if (item.type !== "file_change") return item;
  const { diffStr: _diff, oldStr: _old, newStr: _new, ...shown } = item;
  return shown;
};
const rowWithoutFileText = <Row extends { readonly item: OrchestrationV2TurnItem }>(
  row: Row,
): Row => ({ ...row, item: withoutFileText(row.item) });

const make = Effect.gen(function* () {
  const observe = yield* HistoryReads.HistoryReads;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const commandOutputs = yield* CommandOutputHub.CommandOutputHub;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const managedEndpoint = yield* CloudManagedEndpointRuntime;
  const { attachmentsDir } = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const random = yield* SecureRandom.SecureRandom;
  const documents = yield* DocumentText.DocumentText;
  const signer = yield* PayloadSigner.make(SIGNING_SECRET_NAME);
  const layerScope = yield* Effect.scope;
  const relayPageUrl = yield* Config.String("K3CODE_GUEST_PAGE_URL").pipe(
    Config.withDefault(DEFAULT_GUEST_RELAY_PAGE_URL),
  );
  /** A truncated HMAC keeps invite links short. 128 bits is still far beyond guessing range. */
  const inviteSignature = (shareId: string) =>
    signer.sign(`guest-invite:${shareId}`).pipe(
      Effect.orDie,
      Effect.map((signature) =>
        base64UrlEncode(Buffer.from(signature, "base64url").subarray(0, INVITE_SIGNATURE_BYTES)),
      ),
    );

  // Tokens are derived from the share id, so nothing secret is stored and replacing or closing
  // the share in the thread projection revokes every token for it. An invite is
  // `<shareId>.<signature>` and the thread is looked up by share id; a session token carries
  // signed claims.
  const signInvite = (shareId: GuestShareId) =>
    inviteSignature(shareId).pipe(Effect.map((signature) => `${shareId}.${signature}`));
  const signSession = (claims: SessionClaims) => {
    const payload = base64UrlEncode(JSON.stringify(claims));
    return signer.sign(payload).pipe(
      Effect.orDie,
      Effect.map((signature) => `${payload}.${signature}`),
    );
  };
  const splitToken = (token: string) => {
    const [payload, signature, extra] = token.split(".");
    return payload && signature && extra === undefined ? { payload, signature } : null;
  };
  const verifyInvite = Effect.fn("GuestShareService.verifyInvite")(function* (token: string) {
    const parts = splitToken(token);
    if (parts === null) return Option.none<SessionClaims>();
    const expected = yield* inviteSignature(parts.payload);
    if (!timingSafeEqualBase64Url(parts.signature, expected)) {
      return Option.none<SessionClaims>();
    }
    const shareId = GuestShareId.make(parts.payload);
    const threadId = yield* orchestrator
      .findGuestShareThreadId(shareId)
      .pipe(Effect.mapError(() => inactive));
    return threadId === null
      ? Option.none<SessionClaims>()
      : Option.some<SessionClaims>({ kind: "session", threadId, shareId });
  });
  // Untraced: runs on every guest request, like the Effect.map it replaced.
  const verifySession = Effect.fnUntraced(function* (token: string) {
    const parts = splitToken(token);
    if (parts === null) return Option.none<SessionClaims>();
    if (!(yield* signer.verify(parts.payload, parts.signature).pipe(Effect.orDie))) {
      return Option.none<SessionClaims>();
    }
    return decodeSessionClaims(base64UrlDecodeUtf8(parts.payload));
  });

  let inFlightHostname: Deferred.Deferred<string | null, "retry"> | null = null;
  const connectHostname: Effect.Effect<string | null> = Effect.uninterruptibleMask((restore) => {
    if (inFlightHostname !== null) {
      // The leading request was interrupted: inspect again rather than fail this one.
      return restore(Deferred.await(inFlightHostname)).pipe(
        Effect.catch(() => restore(connectHostname)),
      );
    }
    const deferred = Deferred.makeUnsafe<string | null, "retry">();
    inFlightHostname = deferred;
    return restore(managedEndpoint.inspectConnector).pipe(
      Effect.map((facts) => facts?.hostname ?? null),
      Effect.onExit((exit) => {
        inFlightHostname = null;
        return Exit.isSuccess(exit)
          ? Deferred.succeed(deferred, exit.value)
          : Deferred.fail(deferred, "retry");
      }),
    );
  });

  // K3 Relay のゲストの端末鍵は共有の id から導くので、秘密を何も保存しない。共有を閉じる・
  // 置き換えると、その鍵はどの有効な共有にも結びつかなくなる。
  const guestDeviceKeys = new Map<
    GuestShareId,
    { readonly seed: Uint8Array; readonly publicKey: Uint8Array; readonly deviceId: string }
  >();
  const guestDeviceKey = (shareId: GuestShareId) =>
    Effect.suspend(() => {
      const known = guestDeviceKeys.get(shareId);
      if (known !== undefined) return Effect.succeed(known);
      return signer.sign(`guest-relay-device:${shareId}`).pipe(
        Effect.orDie,
        Effect.map((signature) => {
          const seed = new Uint8Array(Buffer.from(signature, "base64url").subarray(0, 32));
          const publicKey = identityPublicKeyFromSeed(seed);
          const key = { seed, publicKey, deviceId: deviceIdFromPublicKey("ed25519", publicKey) };
          if (guestDeviceKeys.size >= 256) guestDeviceKeys.clear();
          guestDeviceKeys.set(shareId, key);
          return key;
        }),
      );
    });

  let relayLink: GuestRelayLink | undefined;
  const relayRouteState: Effect.Effect<GuestRelayRoute | "transport-policy" | null> =
    Effect.suspend(() => (relayLink === undefined ? Effect.succeed(null) : relayLink.route));
  const relayRoute = relayRouteState.pipe(
    Effect.map((state) => (state === null || state === "transport-policy" ? null : state)),
  );
  /** この経路が、今もゲストを通すか。Connect のホスト名か、つながっている K3 Relay か。 */
  const routeServes = (host: string) =>
    isGuestRelayRoute(host)
      ? relayRoute.pipe(
          Effect.map((route) => route !== null && guestRelayRoute(route.hostId) === host),
        )
      : connectHostname.pipe(Effect.map((hostname) => hostname === host));
  /** 共有の経路と、要求が来た道が合うか。K3 Relay の共有は、その共有のゲストの端末からだけ。 */
  const viaMatches = (host: string, shareId: GuestShareId, via: GuestRequestVia) =>
    isGuestRelayRoute(host)
      ? via === null
        ? Effect.succeed(false)
        : guestDeviceKey(shareId).pipe(Effect.map((key) => key.deviceId === via.relayDeviceId))
      : Effect.succeed(via === null);
  // A beta: while it is off, no link opens and every guest request is refused.
  const sharingEnabled = serverSettings.getSettings.pipe(
    Effect.map((settings) => settings.guestSharingEnabled),
    Effect.orElseSucceed(() => false),
  );

  const dispatchGuestCommand = (
    command: Parameters<Orchestrator.OrchestratorV2["Service"]["dispatch"]>[0],
  ) =>
    orchestrator.dispatch(command).pipe(
      Effect.mapError(
        (error) =>
          new GuestShareAccessError({
            reason: guestFailureReason("cause" in error ? error.cause : undefined),
          }),
      ),
    );

  const commandId = (label: string) =>
    random.uuidV4().pipe(
      Effect.map((uuid) => CommandId.make(`server:guest-share:${label}:${uuid}`)),
      Effect.orDie,
    );

  /**
   * Checks a token against the live share: same id, not expired, and its route still serving it.
   * K3 Relay の共有では、要求がその共有のゲストの端末から来たことも毎回確かめる。
   */
  const authorize = Effect.fn("GuestShareService.authorize")(function* (
    token: string,
    kind: "invite" | "session",
    via: GuestRequestVia = null,
  ) {
    const claims = yield* kind === "invite" ? verifyInvite(token) : verifySession(token);
    if (Option.isNone(claims)) {
      return yield* new GuestShareAccessError({ reason: "invalid" });
    }
    const { thread } = yield* orchestrator
      .getThreadRecords(claims.value.threadId, [])
      .pipe(Effect.mapError(() => inactive));
    const share = thread.guestShare;
    const now = yield* DateTime.now;
    if (
      !(yield* sharingEnabled) ||
      !share ||
      share.id !== claims.value.shareId ||
      thread.archivedAt !== null ||
      thread.deletedAt !== null ||
      DateTime.toEpochMillis(now) >= Date.parse(share.expiresAt) ||
      (kind === "session" && share.guestName === null) ||
      !(yield* viaMatches(share.host, share.id, via)) ||
      !(yield* routeServes(share.host))
    ) {
      return yield* inactive;
    }
    return { thread, share };
  });

  /**
   * 共有の今の状態。閉じた・置き換えた・保管した・消したものは `ended`。読めなかったときは
   * 失敗のまま返すので、呼ぶ側は「終わった」と取り違えない。
   */
  const relayShareState = Effect.fn("GuestShareService.relayShareState")(function* (
    threadId: ThreadId,
    shareId: GuestShareId,
  ) {
    const { thread } = yield* orchestrator.getThreadRecords(threadId, []);
    const share = thread.guestShare;
    if (!share || share.id !== shareId || thread.archivedAt !== null || thread.deletedAt !== null) {
      return "ended" as const;
    }
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    return now < Date.parse(share.expiresAt) ? ("live" as const) : ("expired" as const);
  });

  // 見張っている K3 Relay の共有。共有が終わったら、リレーに端末の取り消しを送る。期限切れは
  // grant も同じときに切れるので送らない。再起動で見張りは消えるが、ホストは共有の終わった
  // 端末をどのみち断り、grant も共有の期限で切れる。
  const watchedRelayShares = new Set<GuestShareId>();
  const revokedRelayShares = new Set<GuestShareId>();
  const revokeRelayGuest = Effect.fn("GuestShareService.revokeRelayGuest")(function* (
    shareId: GuestShareId,
  ) {
    const link = relayLink;
    if (link === undefined || revokedRelayShares.has(shareId)) return;
    revokedRelayShares.add(shareId);
    yield* link.revokeGuest((yield* guestDeviceKey(shareId)).deviceId);
  });

  const watchRelayShare = (threadId: ThreadId, shareId: GuestShareId) =>
    Effect.suspend(() => {
      if (watchedRelayShares.has(shareId) || revokedRelayShares.has(shareId)) return Effect.void;
      watchedRelayShares.add(shareId);
      // 読めなかった周期は、生きているものとして次の周期で読み直す。
      return relayShareState(threadId, shareId).pipe(
        Effect.orElseSucceed(() => "unreadable" as const),
        Effect.repeat({
          schedule: Schedule.spaced(ACCESS_RECHECK_INTERVAL),
          until: (state) => state === "ended" || state === "expired",
        }),
        Effect.flatMap((state) => (state === "ended" ? revokeRelayGuest(shareId) : Effect.void)),
        Effect.ignore,
        Effect.ensuring(Effect.sync(() => watchedRelayShares.delete(shareId))),
        Effect.forkIn(layerScope),
        Effect.asVoid,
      );
    });

  const attachRelay = (link: GuestRelayLink) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        relayLink = link;
      }),
      () =>
        Effect.sync(() => {
          if (relayLink === link) relayLink = undefined;
        }),
    );

  // 止まっているだけ（ゲストのリンクのオフ、リレーの経路なし・非公開の経路だけ）や、読めない
  // ときは "unavailable"。ゲストはタブに覚えたセッションを残し、あとで入り直せる。
  const relayGuest = Effect.fn("GuestShareService.relayGuest")(function* (deviceId: string) {
    if (!(yield* sharingEnabled)) return "unavailable" as const;
    const route = yield* relayRoute;
    if (route === null) return "unavailable" as const;
    const shares = yield* orchestrator
      .listGuestSharesByHost(guestRelayRoute(route.hostId))
      .pipe(Effect.orElseSucceed(() => null));
    if (shares === null) return "unavailable" as const;
    for (const candidate of shares) {
      if ((yield* guestDeviceKey(candidate.shareId)).deviceId !== deviceId) continue;
      const state = yield* relayShareState(candidate.threadId, candidate.shareId).pipe(
        Effect.orElseSucceed(() => "unreadable" as const),
      );
      if (state === "unreadable") return "unavailable" as const;
      if (state !== "live") return null;
      // 再起動の後も、終わったら取り消しを送れるように見張り直す。
      yield* watchRelayShare(candidate.threadId, candidate.shareId);
      return candidate satisfies GuestRelayDevice;
    }
    return null;
  });

  const create = Effect.fn("GuestShareService.create")(function* (input: GuestShareCreateInput) {
    if (!(yield* sharingEnabled)) {
      return yield* new GuestShareCreateError({ reason: "disabled" });
    }
    // Connect が使えるならそれを、なければつながっている K3 Relay を使う。
    const connect = yield* connectHostname;
    const relayState = connect === null ? yield* relayRouteState : null;
    if (relayState === "transport-policy") {
      return yield* new GuestShareCreateError({ reason: "relay_transport_policy" });
    }
    const relay = relayState;
    const host = connect ?? (relay === null ? null : guestRelayRoute(relay.hostId));
    if (host === null) {
      return yield* new GuestShareCreateError({ reason: "connect_unavailable" });
    }
    const previous = yield* orchestrator.getThreadRecords(input.threadId, []).pipe(
      Effect.map(({ thread }) => thread.guestShare),
      Effect.orElseSucceed(() => null),
    );
    const shareId = GuestShareId.make(base64UrlEncode(yield* random.randomBytes(SHARE_ID_BYTES)));
    const now = yield* DateTime.now;
    const expiresAt = DateTime.formatIso(DateTime.add(now, { milliseconds: GUEST_SHARE_TTL_MS }));
    // K3 Relay では、鍵と grant を先に用意する。出せなければ何も変えずに断り、今のリンクも残す。
    let relayIssued: {
      key: Effect.Success<ReturnType<typeof guestDeviceKey>>;
      grant: Omit<
        NonNullable<Effect.Success<ReturnType<NonNullable<typeof relayLink>["registerGuest"]>>>,
        "alg"
      > & { alg: "ed25519" };
    } | null = null;
    if (relay !== null) {
      const key = yield* guestDeviceKey(shareId);
      const grant = yield* Effect.suspend(() =>
        relayLink === undefined
          ? Effect.succeed(null)
          : relayLink.registerGuest({
              publicKey: key.publicKey,
              expiresAt: Date.parse(expiresAt),
            }),
      );
      if (grant === null || grant.alg !== "ed25519") {
        return yield* new GuestShareCreateError({ reason: "connect_unavailable" });
      }
      relayIssued = { key, grant: { ...grant, alg: "ed25519" as const } };
    }
    // 共有を開けなかったら、先に出した grant も取り消す。
    const abandon = <E>(error: E) =>
      (relayIssued === null ? Effect.void : revokeRelayGuest(shareId)).pipe(
        Effect.andThen(Effect.fail(error)),
      );
    yield* orchestrator
      .dispatch({
        type: "thread.guest-share.open",
        commandId: yield* commandId("open"),
        threadId: input.threadId,
        shareId,
        host,
        expiresAt,
      })
      .pipe(
        Effect.catch(() => abandon(new GuestShareCreateError({ reason: "thread_unavailable" }))),
      );
    // 開いた時点で前の共有は置き換わっている。そのゲストの端末は、もうどの共有にも結びつかない。
    if (previous && isGuestRelayRoute(previous.host)) yield* revokeRelayGuest(previous.id);
    // 開いた後に読めなくても、共有は開いたまま。新しい grant は取り消さず、見張りに任せる。
    const watch = relayIssued === null ? Effect.void : watchRelayShare(input.threadId, shareId);
    const { thread } = yield* orchestrator.getThreadRecords(input.threadId, []).pipe(
      Effect.tapError((cause) =>
        Effect.logWarning("guest share read failed after open", { shareId, cause }),
      ),
      Effect.catch(() =>
        watch.pipe(
          Effect.andThen(Effect.fail(new GuestShareCreateError({ reason: "read_failed" }))),
        ),
      ),
    );
    if (!thread.guestShare || thread.guestShare.id !== shareId) {
      return yield* abandon(new GuestShareCreateError({ reason: "changed" }));
    }
    const credential = yield* signInvite(shareId);
    if (relay === null || relayIssued === null) {
      return { url: `https://${host}/guest#${credential}`, share: thread.guestShare };
    }
    yield* watch;
    const fragment = encodeFragment({
      v: 1,
      relayUrl: relay.relayUrl,
      hostIdentityKey: base64UrlEncode(relay.hostIdentityKey),
      deviceSeed: base64UrlEncode(relayIssued.key.seed),
      grant: relayIssued.grant,
      invite: credential,
    });
    return { url: `${relayPageUrl}#${fragment}`, share: thread.guestShare };
  });

  const redeem = Effect.fn("GuestShareService.redeem")(function* (
    request: GuestRedeemRequest,
    via: GuestRequestVia = null,
  ) {
    const { thread, share } = yield* authorize(request.credential, "invite", via);
    yield* dispatchGuestCommand({
      type: "thread.guest-share.redeem",
      commandId: yield* commandId("redeem"),
      threadId: thread.id,
      shareId: share.id,
      guestName: request.name,
    });
    const token = yield* signSession({ kind: "session", threadId: thread.id, shareId: share.id });
    return { token, shareId: share.id };
  });

  const check = Effect.fn("GuestShareService.check")(function* (
    session: string,
    via: GuestRequestVia = null,
  ) {
    yield* authorize(session, "session", via);
  });

  const uploadFailed = new GuestShareAccessError({ reason: "rejected" });
  const removeStored = (attachments: ReadonlyArray<ChatAttachment>) =>
    Effect.forEach(
      attachments,
      (attachment) => {
        const path = resolveAttachmentPath({ attachmentsDir, attachment });
        return path === null
          ? Effect.void
          : removeAttachmentFiles(fileSystem, path).pipe(Effect.ignore);
      },
      { discard: true },
    );

  /**
   * Checks the files and stores them as the thread's attachments, so a message can wait longer
   * than the day the pending-upload sweep allows. Send uses them as they are; dismissing the
   * message or ending the share deletes them.
   */
  const storeUploads = Effect.fn("GuestShareService.storeUploads")(function* (
    threadId: ThreadId,
    uploads: ReadonlyArray<GuestUpload>,
  ) {
    const inspected = yield* Effect.forEach(uploads, (upload) =>
      Effect.gen(function* () {
        const info = yield* fileSystem.stat(upload.path);
        const file = yield* fileSystem.open(upload.path, { flag: "r" });
        const header = Option.getOrElse(
          yield* file.readAlloc(GUEST_UPLOAD_HEADER_BYTES),
          () => new Uint8Array(),
        );
        return { ...upload, sizeBytes: Number(info.size), header };
      }).pipe(
        Effect.scoped,
        Effect.mapError(() => uploadFailed),
      ),
    );
    const classified = classifyGuestUploads(inspected);
    if (!classified.ok) return yield* new GuestShareAccessError({ reason: classified.reason });
    const stored: Array<ChatAttachment> = [];
    yield* Effect.forEach(
      classified.attachments,
      (draft, index) =>
        Effect.gen(function* () {
          const id = createAttachmentId(
            threadId,
            draft.type === "file" ? attachmentFileExtension(draft.name) : undefined,
          );
          if (id === null) return yield* uploadFailed;
          const attachment: ChatAttachment = { ...draft, id: ChatAttachmentId.make(id) };
          const path = resolveAttachmentPath({ attachmentsDir, attachment });
          if (path === null) return yield* uploadFailed;
          yield* fileSystem.makeDirectory(attachmentsDir, { recursive: true });
          yield* fileSystem.copyFile(uploads[index]!.path, path);
          stored.push(attachment);
          yield* documents.ensure(path);
        }).pipe(Effect.mapError(() => uploadFailed)),
      { discard: true },
    ).pipe(Effect.onError(() => removeStored(stored)));
    return stored;
  });

  const submit = Effect.fn("GuestShareService.submit")(function* (
    session: string,
    request: GuestSubmitRequest,
    uploads: ReadonlyArray<GuestUpload>,
    via: GuestRequestVia = null,
  ) {
    const { thread, share } = yield* authorize(session, "session", via);
    if (request.shareId !== share.id) {
      return yield* new GuestShareAccessError({ reason: "stale_page" });
    }
    if (request.text === "" && uploads.length === 0) {
      return yield* new GuestShareAccessError({ reason: "empty" });
    }
    const attachments = yield* storeUploads(thread.id, uploads);
    yield* dispatchGuestCommand({
      type: "thread.guest-message.submit",
      commandId: yield* commandId("submit"),
      threadId: thread.id,
      shareId: share.id,
      guestMessageId: GuestMessageId.make(yield* random.uuidV4()),
      text: request.text,
      ...(attachments.length === 0 ? {} : { attachments }),
    }).pipe(Effect.onError(() => removeStored(attachments)));
  });

  const endsShareFor = (shareId: GuestShareId) => (event: OrchestrationV2DomainEvent) => {
    if (event.type === "thread.archived" || event.type === "thread.deleted") return true;
    const updated = threadOf(event);
    return updated !== null && updated.guestShare?.id !== shareId;
  };

  /** Completes once the session no longer opens its share, so open reads end with it. */
  const untilRevoked = (session: string, via: GuestRequestVia) =>
    authorize(session, "session", via).pipe(
      Effect.repeat(Schedule.spaced(ACCESS_RECHECK_INTERVAL)),
      Effect.ignore,
    );

  // The image replies each share's guest stream has sent, in its opening snapshot or live, so an
  // image loads while the guest's page can show its reply, inherited ones included. Keyed by
  // share, so a new link on the thread starts empty. A share with an open stream keeps its
  // record; past the limit, closed ones are dropped.
  const sentImageReplies = new Map<
    GuestShareId,
    { openStreams: number; readonly replies: Map<string, SentReply> }
  >();
  const sentRecord = (shareId: GuestShareId) => {
    let record = sentImageReplies.get(shareId);
    if (record === undefined) {
      record = { openStreams: 0, replies: new Map() };
      sentImageReplies.set(shareId, record);
      for (const [id, other] of sentImageReplies) {
        if (sentImageReplies.size <= SHARED_THREAD_REPLIES_LIMIT) break;
        if (other.openStreams === 0 && id !== shareId) sentImageReplies.delete(id);
      }
    }
    return record;
  };
  const rememberSent = (shareId: GuestShareId, items: Iterable<OrchestrationV2TurnItem>) => {
    for (const item of items) {
      if (item.type !== "assistant_message") continue;
      const key = `${item.threadId}\u0000${item.id}`;
      // Only replies with image syntax can show an image. One edited to drop its images stops
      // allowing them.
      if (item.text.includes("![") || /<img/i.test(item.text)) {
        sentRecord(shareId).replies.set(key, { text: item.text });
      } else {
        sentImageReplies.get(shareId)?.replies.delete(key);
      }
    }
  };

  /**
   * The thread as the owner's thread subscription sends it: a bounded snapshot, then the same
   * wire events, batched the same way. Only the share's own state is added.
   */
  const stream = Effect.fn("GuestShareService.stream")(function* (
    session: string,
    options?: {
      readonly compactTurnItems?: boolean;
      readonly dedupeBodies?: boolean;
      readonly compactIds?: boolean;
      readonly textDeltas?: boolean;
      readonly compactItemBodies?: boolean;
      readonly pruneOffWindowMessages?: boolean;
    },
    via: GuestRequestVia = null,
  ) {
    const { thread, share } = yield* authorize(session, "session", via);
    const dedupeBodies = options?.dedupeBodies === true;
    const textDeltas = options?.textDeltas === true;
    const compactItemBodies = options?.compactItemBodies === true;
    const pruneOffWindowMessages = options?.pruneOffWindowMessages === true;
    const snapshot = yield* orchestrator
      .getThreadSnapshotWindow(thread.id, {
        rowLimit: THREAD_HISTORY_SNAPSHOT_ROW_LIMIT,
        userTurnLimit: THREAD_HISTORY_PAGE_POLICY.maxUserTurns,
        pruneOffWindowMessages,
      })
      .pipe(Effect.mapError(() => inactive));
    // The share can end between authorize and this read; the live tail starts after it.
    if (
      snapshot.projection.thread.guestShare?.id !== share.id ||
      snapshot.projection.thread.archivedAt !== null ||
      snapshot.projection.thread.deletedAt !== null
    ) {
      return yield* inactive;
    }
    // Read once; a provider configured mid-share shows after the guest reconnects.
    const providers = yield* providerRegistry.getProviders;
    const viewOf = (current: OrchestrationV2AppThread) =>
      guestShareView(current, guestThreadModel(current.modelSelection, providers));
    const initialView = viewOf(snapshot.projection.thread);
    if (initialView === null) return yield* inactive;
    observe?.("guestWindow", snapshot.projection.visibleTurnItems);

    const currentSnapshot = orchestrator
      .getThreadSnapshotWindow(thread.id, {
        rowLimit: SNAPSHOT_ROW_LIMIT,
        userTurnLimit: SNAPSHOT_USER_TURN_LIMIT,
      })
      .pipe(
        Effect.map((fresh) => ({
          kind: "fresh" as const,
          item: buildBoundedThreadStreamSnapshot({
            snapshotSequence: fresh.snapshotSequence,
            projection: fresh.projection,
          }),
          visibleItems: fresh.projection.visibleTurnItems.map((row) => row.item),
        })),
      );

    const ended: GuestStreamEvent = { type: "ended" };
    const endsShare = endsShareFor(share.id);
    const liveThreadItems: Stream.Stream<OrchestrationV2ThreadStreamItem> = orchestrator
      .streamStoredEventsFrom({ threadId: thread.id, afterSequence: snapshot.snapshotSequence })
      .pipe(
        Stream.map(threadStreamEventItem),
        // Ending the source here flushes what the coalescer holds, so `ended` is not held back.
        Stream.takeUntil((item) => endsShare(item.event)),
        coalesceThreadLiveStream,
        // Rows this fork inherits were trimmed at their source: send what it shows now, read once
        // per batch however many copies it holds.
        Stream.mapArrayEffect((items) =>
          replaceInheritedInvalidations(items, thread.id, currentSnapshot),
        ),
        Stream.map((item): OrchestrationV2ThreadStreamItem => {
          if (item.kind === "fresh") {
            rememberSent(share.id, item.visibleItems);
            return item.item;
          }
          if (
            item.kind !== "event" ||
            endsShare(item.event) ||
            item.event.type !== "turn-item.updated"
          )
            return item;
          rememberSent(share.id, [item.event.payload]);
          return {
            ...item,
            event: { ...item.event, payload: withoutFileText(item.event.payload) },
          };
        }),
        // A failed read closes the response without `ended`: the browser reconnects, and
        // `authorize` decides whether the link still works.
        Stream.catchCause(() => Stream.empty),
      );
    const untilExpiry = Effect.sleep(
      Math.max(0, Date.parse(share.expiresAt) - DateTime.toEpochMillis(yield* DateTime.now)),
    );
    const bounded = buildBoundedThreadProjection({
      snapshotSequence: snapshot.snapshotSequence,
      projection: projectThreadProjectionForWire({
        ...snapshot.projection,
        turnItems: snapshot.projection.turnItems.map(withoutFileText),
        visibleTurnItems: snapshot.projection.visibleTurnItems.map(rowWithoutFileText),
      }),
      pruneOffWindowMessages,
    });
    const openingSnapshot: OrchestrationV2ThreadStreamItem = {
      kind: "snapshot",
      snapshotSequence: snapshot.snapshotSequence,
      ...boundedSnapshotResponseFields({
        bounded,
        compactTurnItems: options?.compactTurnItems === true,
        dedupeBodies,
        compactIds: options?.compactIds === true,
        compactItemBodies,
      }),
    };
    const withWireEncoding = <E, R>(
      items: Stream.Stream<OrchestrationV2ThreadStreamItem, E, R>,
    ) => {
      const withDeltas = textDeltas ? withLiveTextDeltas(items) : items;
      const compacted = compactItemBodies
        ? Stream.map(withDeltas, compactThreadStreamItemForWire)
        : withDeltas;
      return dedupeBodies
        ? Stream.suspend(() => Stream.map(compacted, makeLiveBodyDeduper()))
        : compacted;
    };
    const live: Stream.Stream<GuestStreamEvent> = Stream.succeed(openingSnapshot).pipe(
      Stream.concat(liveThreadItems),
      withWireEncoding,
      // `openingSnapshot` is emitted in `opening` below; passing it through here seeds delta/dedupe state.
      Stream.drop(1),
      Stream.map((item): ReadonlyArray<GuestStreamEvent> => {
        if (item.kind === "event") {
          if (endsShare(item.event)) return [ended];
          const updated = threadOf(item.event);
          const view = updated === null ? null : viewOf(updated);
          if (view !== null) {
            return [
              { type: "thread", item },
              { type: "view", view },
            ];
          }
        }
        return [{ type: "thread", item }];
      }),
      Stream.flattenIterable,
    );
    const opening: ReadonlyArray<GuestStreamEvent> = [
      { type: "view", view: initialView },
      { type: "thread", item: openingSnapshot },
    ];
    const events = Stream.fromIterable(opening).pipe(
      Stream.concat(
        Stream.merge(live, Stream.fromEffect(Effect.as(untilExpiry, ended)), {
          haltStrategy: "either",
        }),
      ),
      Stream.takeUntil((event) => event.type === "ended"),
      // Unlinking T3 Connect closes it quietly, so a tunnel that comes back on the same host
      // keeps the guest in. Turning the beta off closes it the same way. Closing and expiry end
      // it above, with `ended`. K3 Relay の接続が切れたときも同じ。
      Stream.interruptWhen(
        Effect.all([routeServes(share.host), sharingEnabled]).pipe(
          Effect.repeat({
            schedule: Schedule.spaced(ACCESS_RECHECK_INTERVAL),
            until: ([serves, enabled]) => !serves || !enabled,
          }),
        ),
      ),
    );
    // The record is opened and counted when the stream runs, paired with its release, so a
    // response whose body never runs (HEAD) touches nothing.
    return Stream.unwrap(
      Effect.acquireRelease(
        Effect.sync(() => {
          const record = sentRecord(share.id);
          record.openStreams += 1;
          // Register before `dedupeBodies` blanks matching assistant reply text on the wire.
          rememberSent(
            share.id,
            bounded.projection.visibleTurnItems.map((row) => row.item),
          );
          return record;
        }),
        (record) =>
          Effect.sync(() => {
            record.openStreams -= 1;
          }),
      ).pipe(Effect.as(events)),
    );
  });

  const unavailable = new GuestShareAccessError({ reason: "unavailable" });

  /** An item of the shared thread, read after the session check. */
  const threadItem = Effect.fn("GuestShareService.threadItem")(function* (
    session: string,
    itemId: string,
    via: GuestRequestVia,
  ) {
    const { thread, share } = yield* authorize(session, "session", via);
    const id = TurnItemId.make(itemId);
    const item =
      (yield* orchestrator
        .getTurnItem({ threadId: thread.id, itemId: id })
        .pipe(Effect.mapError(() => unavailable))) ??
      // A fork shows its source's earlier items, which stay in the source thread.
      (thread.forkedFrom === null
        ? null
        : yield* orchestrator.getTimelinePage(thread.id, { itemId: id, limit: 1 }).pipe(
            Effect.map((page) => page.items[0]?.item ?? null),
            Effect.mapError(() => unavailable),
          ));
    return item === null ? yield* unavailable : { thread, share, item };
  });

  const render = Effect.fn("GuestShareService.render")(function* (
    session: string,
    itemId: string,
    via: GuestRequestVia = null,
  ) {
    const { item } = yield* threadItem(session, itemId, via);
    if (item.type !== "dynamic_tool") return yield* unavailable;
    const reference = htmlRenderFromToolItem(item);
    const [attachmentId] = threadHtmlRenderAttachmentIds(item.threadId, [item]);
    const path =
      attachmentId === undefined
        ? null
        : resolveAttachmentPathById({ attachmentsDir, attachmentId });
    if (reference === undefined || path === null) return yield* unavailable;
    return { path, title: reference.title };
  });

  const item = Effect.fn("GuestShareService.item")(function* (
    session: string,
    itemId: string,
    via: GuestRequestVia = null,
  ) {
    const { item } = yield* threadItem(session, itemId, via);
    return { item: projectTurnItemForDetail(withoutFileText(item)) };
  });

  const history = Effect.fn("GuestShareService.history")(function* (
    session: string,
    cursor: string,
    via: GuestRequestVia = null,
    options?: { readonly compactItemBodies?: boolean },
  ) {
    const { thread, share } = yield* authorize(session, "session", via);
    const page = yield* orchestrator
      .getThreadHistoryPage(thread.id, cursor)
      .pipe(Effect.mapError(() => unavailable));
    rememberSent(
      share.id,
      page.items.map((row) => row.item),
    );
    observe?.("guestHistory", page.items);
    const stripped = { ...page, items: page.items.map(rowWithoutFileText) };
    return options?.compactItemBodies === true ? compactHistoryPageForWire(stripped) : stripped;
  });

  const commandOutput = Effect.fn("GuestShareService.commandOutput")(function* (
    session: string,
    itemId: string,
    via: GuestRequestVia = null,
  ) {
    const { thread, share, item } = yield* threadItem(session, itemId, via);
    if (item.type !== "command_execution") return yield* unavailable;
    const afterSequence = yield* orchestrator
      .getThreadEventSequence(thread.id)
      .pipe(Effect.mapError(() => unavailable));
    // A share that ends before the cursor is read fails this check; one that ends after it ends
    // `shareEnded`.
    yield* authorize(session, "session", via);
    const endsShare = endsShareFor(share.id);
    const shareEnded = orchestrator
      .streamStoredEventsFrom({ threadId: thread.id, afterSequence })
      .pipe(
        Stream.filter((stored) => endsShare(stored.event)),
        Stream.runHead,
        Effect.ignore,
      );
    const untilExpiry = Effect.sleep(
      Math.max(0, Date.parse(share.expiresAt) - DateTime.toEpochMillis(yield* DateTime.now)),
    );
    return commandOutputs.subscribe({ threadId: item.threadId, itemId: item.id }).pipe(
      // A lost hub stream ends the output; the row reloads it when reopened.
      Stream.catchCause(() => Stream.empty),
      Stream.interruptWhen(Effect.raceAll([shareEnded, untilExpiry, untilRevoked(session, via)])),
    );
  });

  const attachment = Effect.fn("GuestShareService.attachment")(function* (
    session: string,
    attachmentId: string,
    via: GuestRequestVia = null,
  ) {
    const { thread, share } = yield* authorize(session, "session", via);
    // A dismissed message's files are deleted with it.
    const fromShare = share.messages
      .flatMap((message) => (message.status === "dismissed" ? [] : (message.attachments ?? [])))
      .find((candidate) => candidate.id === attachmentId);
    const found =
      fromShare ??
      (yield* orchestrator.getThreadRecords(thread.id, ["messages"]).pipe(
        Effect.map(({ messages }) =>
          messages
            .flatMap((message) => message.attachments ?? [])
            .find((candidate) => candidate.id === attachmentId),
        ),
        Effect.mapError(() => unavailable),
      )) ??
      // A fork shows its source's earlier messages, which stay in the source thread.
      (thread.forkedFrom === null
        ? undefined
        : yield* orchestrator.getTimelinePage(thread.id, { attachmentId, limit: 1 }).pipe(
            Effect.map(({ items }) =>
              items
                .flatMap(({ item }) => (item.type === "user_message" ? item.attachments : []))
                .find((candidate) => candidate.id === attachmentId),
            ),
            Effect.mapError(() => unavailable),
          ));
    const path =
      found === undefined ? null : resolveAttachmentPath({ attachmentsDir, attachment: found });
    if (found === undefined || path === null) return yield* unavailable;
    const exists = yield* fileSystem.exists(path).pipe(Effect.orElseSucceed(() => false));
    return exists ? { path, attachment: found } : yield* unavailable;
  });

  const media = Effect.fn("GuestShareService.media")(function* (
    session: string,
    path: string,
    via: GuestRequestVia = null,
  ) {
    const { share } = yield* authorize(session, "session", via);
    const mimeType = guestHostImageType(path);
    if (mimeType === null) return yield* unavailable;
    const sent = [...(sentImageReplies.get(share.id)?.replies.values() ?? [])];
    if (sent.length === 0) return yield* unavailable;
    const { chatMarkdownImageSources } = yield* Effect.promise(
      () => import("@t3tools/shared/markdownPipeline"),
    );
    // Each sent reply is parsed once, on the first request that needs it.
    if (
      !repliesShowImage(
        path,
        sent,
        (reply) => (reply.sources ??= chatMarkdownImageSources(reply.text)),
      )
    ) {
      return yield* unavailable;
    }
    // The bytes must be the image the name says, as for a guest's own upload.
    const header = yield* fileSystem.open(path, { flag: "r" }).pipe(
      Effect.flatMap((file) => file.readAlloc(GUEST_UPLOAD_HEADER_BYTES)),
      Effect.scoped,
      Effect.mapError(() => unavailable),
    );
    if (Option.isNone(header) || !matchesImageSignature(mimeType, header.value)) {
      return yield* unavailable;
    }
    return { path, mimeType };
  });

  return GuestShareService.of({
    attachRelay,
    relayGuest,
    create,
    redeem,
    check,
    submit,
    stream,
    render,
    item,
    history,
    commandOutput,
    attachment,
    media,
  });
});

export const layer = Layer.effect(GuestShareService, make);
