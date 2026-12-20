import {
  K3_RELAY_BOOTSTRAP_PATH,
  K3_RELAY_DEVICE_REVOKE_PATH,
  K3_RELAY_GRANT_PATH,
  K3_RELAY_INTRODUCTION_APPROVE_PATH,
  K3_RELAY_INTRODUCTION_CANCEL_PATH,
  K3_RELAY_INTRODUCTION_CLAIM_PATH,
  K3_RELAY_INTRODUCTION_PATH,
  K3_RELAY_NOTIFY_PATH,
  type K3RelayIntroductionClaimResponse,
  type K3RelayIntroductionFailure,
  type K3RelayIntroductionState,
  K3RelayNotifyRegistration,
  type K3RelayApprovalMode,
  K3RelayConnectionError,
  type K3RelayConnectionStatus,
  type K3RelayDevice,
  K3RelayError,
  type K3RelayHookIngress,
  type K3RelayMcpIngress,
  type K3RelayHostState,
  type K3RelayPairingOffer,
  type K3RelayPairingState,
  type K3RelaySettings,
  type ServerSettings,
  k3RelayE2eeEnvironmentId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Aead from "effect/crypto/Aead";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Random from "effect/Random";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { HttpClient, HttpClientRequest, HttpRouter } from "effect/http";

import * as HostProcess from "@t3tools/shared/HostProcess";
import {
  MUX_DEFAULT_LIMITS,
  type MuxHttpRequest,
  type MuxHttpResponse,
  type MuxLimits,
  makeMuxHost,
} from "@t3tools/shared/mux";
import {
  type AddDeviceWindow,
  type ApprovalPolicy,
  type HostIntroductionState,
  type HostPairingState,
  INTRODUCTION_DAILY_LIMIT,
  INTRODUCTION_DAY_MS,
  closeIntroduction,
  decodeIntroductionSecret,
  deviceCanInvite,
  encodeIntroductionPeers,
  initialHostIntroductionState,
  introductionsApprovedSince,
  isIntroductionClaimMessage,
  isIntroductionLive,
  openIntroduction,
  submitIntroductionClaim,
  tickIntroduction,
  verifyIntroductionApproval,
  type LedgerDevice,
  type PairingReplyMessage,
  approvePairing,
  approvalRequired,
  cancelPairing,
  consumeAddDeviceWindow,
  decideAccountApproval,
  decideNewDeviceApproval,
  decodeBase64url,
  encodeBase64url,
  grantNeedsRenewal,
  grantRegisterFrame,
  initialHostPairingState,
  isAccountClaimCancelMessage,
  isAccountClaimResumeMessage,
  isAddDeviceWindowOpen,
  issueGrant,
  ledgerVerifyDevice,
  openAddDeviceWindow,
  PAIRING_APPROVAL_TIMEOUT_MS,
  type PairingRoute,
  openPairingWindow,
  pairingCloseFrame,
  rejectPairing,
  relayHostId,
  relaySigningInput,
  signRevocation,
  submitAccountClaim,
  submitPairingClaim,
  tickPairing,
  verifyAccountClaimCancel,
  verifyAccountClaimResume,
} from "@t3tools/shared/relay";
import {
  type E2eeSessionInfo,
  E2eeRejectedError,
  type E2eeRejectionReason,
  layerE2eeCrypto,
  requireAuthenticatedDevice,
  wrapServerSocketWithE2eeV2,
} from "@t3tools/shared/socketE2ee";

import * as EnvironmentAuth from "../../auth/EnvironmentAuth.ts";
import * as GuestShareService from "../../guest/GuestShareService.ts";
import * as ServerE2eeIdentity from "../../auth/ServerE2eeIdentity.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as ManagedLimits from "../../policy/managedLimits.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import * as ServerActivation from "../../serverActivation.ts";
import * as ServerSettingsService from "../../serverSettings.ts";
import * as WebhookDelivery from "../../scheduledTasks/webhookDelivery.ts";
import {
  type RelayEndpoints,
  forgetRegistration,
  isRegistered,
  recordRegistration,
  registerHost,
  relayEndpoints,
  signWithHostSeed,
} from "./hostRegistration.ts";
import {
  captureRelayRouter,
  makeGuestRelayMuxHandler,
  makePeerMuxHandler,
  makeRelayMuxHandler,
  type RelayLocalRoute,
} from "./RelayBridge.ts";
import * as K3RelayHookOrigin from "./K3RelayHookOrigin.ts";
import * as PeerTransport from "./PeerTransport.ts";
import * as RelayAccount from "./RelayAccount.ts";
import * as RelayDeviceLedger from "./RelayDeviceLedger.ts";
import { relayStateDirectory } from "./RelayDeviceLedger.ts";
import * as RelayNotifier from "./RelayNotifier.ts";
import { makeGrantOutbox } from "./grantOutbox.ts";
import { forgetRelayHandlesOf } from "./relayHandles.ts";
import {
  HOOK_SOCKET_MAX_PAYLOAD,
  hookIngressKey,
  loadHookSalt,
  relaySupportsHooks,
  serveHookSocket,
} from "./RelayHookIngress.ts";
import {
  MCP_SOCKET_MAX_PAYLOAD,
  loadMcpSalt,
  mcpIngressKey,
  relaySupportsMcp,
  serveMcpSocket,
} from "./RelayMcpIngress.ts";
import { openRelayWebSocket } from "./relaySockets.ts";

/** An E2E record is at most one 16 KiB fragment plus framing; control frames are small JSON. */
const RELAY_MAX_PAYLOAD = 64 * 1024;
/** Mux frames are at most 16 KiB, so a larger E2E frame is never legitimate. */
const SESSION_MAX_FRAME_BYTES = 64 * 1024;
const PAIRING_MAX_FRAME_BYTES = 16 * 1024;
const PAIRING_CLAIM_TIMEOUT = "60 seconds";
/** How long the introducer's claim request waits for the new device before answering `open`. */
const INTRODUCTION_CLAIM_WAIT = "20 seconds";
const CONTROL_READY_TIMEOUT = "15 seconds";
/** リレーは 10 秒で 504 を返す。それより少し長く待てば十分。 */
const HOOK_SESSION_TIMEOUT = "15 seconds";
/** リレーの受け口の対応を確かめられなかったとき、もう一度確かめるまでの間。 */
const HOOK_SUPPORT_RETRY = "30 seconds";
const HOST_LABEL_SUPPORT_CHECK_TIMEOUT = "10 seconds";
const HostLabelWellKnown = Schema.Struct({
  hostLabel: Schema.optionalKey(Schema.Boolean),
});
const decodeHostLabelWellKnown = Schema.decodeUnknownOption(HostLabelWellKnown);
const sanitizeHostLabel = (value: string | null | undefined): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/[\u0000-\u001f\u007f]/gu, "").trim();
  return trimmed.length === 0 ? null : trimmed.slice(0, 64);
};
/** 外部 MCP セッションの上限（リレーの 15 分より少し長く待つ）。 */
const MCP_SESSION_TIMEOUT = "16 minutes";
const BACKOFF_BASE_MS = 1_000;
const BACKOFF_MAX_MS = 60_000;
const BOOTSTRAP_MIN_INTERVAL_MS = 5_000;
const COMPLETED_ACCOUNT_CLAIM_TTL_MS = PAIRING_APPROVAL_TIMEOUT_MS;
const MAX_COMPLETED_ACCOUNT_CLAIMS = 16;
const SESSION_ID_PATTERN = /^[0-9a-f]{32}$/u;
const DATA_TOKEN_PATTERN = /^[A-Za-z0-9_-]{22}$/u;
const LABEL_HOST_CONTROL = "k3relay-v1/host-control";
/**
 * ゲストのリンク 1 本が同時に張れる接続の数。普段の端末の上限とは別に数える。開き直しや
 * 二つ目のタブの分だけ余裕を見る。
 */
const GUEST_SESSIONS_PER_SHARE = 2;

/** Relay close codes (infra/k3-relay README). */
const CLOSE_UNAUTHORIZED = 4401;
const CLOSE_BLOCKED = 4423;

interface ConnectionView {
  readonly status: K3RelayConnectionStatus;
  readonly error: K3RelayConnectionError | null;
  readonly registered: boolean;
  readonly hostId: string | null;
}

interface LiveSession {
  readonly deviceId: string;
  readonly close: (reason: E2eeRejectionReason) => Effect.Effect<void>;
}

type AuthenticatedSession = Extract<E2eeSessionInfo, { readonly deviceAuthenticated: true }>;

/** Why one control connection ended; the supervisor shows it and reconnects. */
class RelayControlError extends Schema.TaggedError<RelayControlError>()("RelayControlError", {
  error: K3RelayConnectionError,
}) {
  override get message(): string {
    return `The K3 relay control connection ended: ${this.error}.`;
  }
}

const isRelayControlError = Schema.is(RelayControlError);
const isE2eeRejectedError = Schema.is(E2eeRejectedError);

const encodeFrame = (frame: object): string => JSON.stringify(frame);

const relayError = (failure: K3RelayError["failure"]) => new K3RelayError({ failure });

const toDevice = (
  device: LedgerDevice,
  sessions: Iterable<LiveSession>,
  notified: ReadonlySet<string>,
): K3RelayDevice => {
  let connectedSessions = 0;
  for (const session of sessions) if (session.deviceId === device.deviceId) connectedSessions += 1;
  return {
    deviceId: device.deviceId,
    name: device.name,
    alg: device.alg,
    createdAt: device.createdAt,
    lastSeenAt: device.lastSeenAt,
    status: device.status,
    revokedAt: device.revokedAt,
    connectedSessions,
    notifications: notified.has(device.deviceId),
    permissions: device.permissions ?? [],
    approvedVia: device.approvedVia ?? null,
    introducedBy: device.introducedBy ?? null,
  };
};

const introductionView = (state: HostIntroductionState): K3RelayIntroductionState =>
  isIntroductionLive(state)
    ? {
        phase: state.phase,
        introducerDeviceId: state.introducerDeviceId,
        expiresAt: state.expiresAt,
        deviceName: state.phase === "claimed" ? state.device.name : null,
      }
    : { phase: "idle" };

/**
 * How a device that just made a valid claim is approved (spec §20.3): one tap only for the first
 * device, not paired by QR, in a window the host's user opened. Everything else compares codes.
 */
export const pairingApprovalMode = (input: {
  readonly policy: ApprovalPolicy;
  readonly window: AddDeviceWindow | null;
  readonly route: PairingRoute;
  readonly now: number;
}): K3RelayApprovalMode =>
  decideNewDeviceApproval(input).kind === "one-tap" ? "one-tap" : "compare-code";

/**
 * Whether approving now needs the confirmation code the user compared. A one-tap offer lasts only
 * while its window is open: after that, the user compares codes like any other approval.
 */
export const approvalNeedsCode = (input: {
  readonly mode: K3RelayApprovalMode;
  readonly window: AddDeviceWindow | null;
  readonly now: number;
}): boolean => input.mode !== "one-tap" || !isAddDeviceWindowOpen(input.window, input.now);

const pairingView = (
  state: HostPairingState,
  approval: K3RelayApprovalMode,
): K3RelayPairingState => {
  switch (state.phase) {
    case "idle":
      return { phase: "idle" };
    case "open":
      return { phase: "open", expiresAt: state.offer.expiresAt };
    case "awaiting-approval":
      return {
        phase: "awaiting-approval",
        deviceId: state.device.deviceId,
        deviceName: state.device.name,
        alg: state.device.alg,
        confirmationCode: state.confirmationCode,
        approvalDeadline: state.approvalDeadline,
        approval,
      };
    case "closed":
      return { phase: "closed", reason: state.reason };
  }
};

const muxLimitsFor = (settings: K3RelaySettings): Partial<MuxLimits> => ({
  maxBufferedBytes: settings.maxSessionBufferBytes,
  maxStreams: Math.max(
    4,
    Math.min(
      MUX_DEFAULT_LIMITS.maxStreams,
      Math.floor(settings.maxSessionBufferBytes / MUX_DEFAULT_LIMITS.streamWindowBytes),
    ),
  ),
});

const jsonResponse = (status: number, body: unknown): MuxHttpResponse<never> => ({
  status,
  headers: [
    ["content-type", "application/json"],
    ["cache-control", "no-store"],
  ],
  body: JSON.stringify(body),
});

const introductionError = (status: number, error: K3RelayIntroductionFailure) =>
  jsonResponse(status, { error });

const orInternalError = <E>(effect: Effect.Effect<MuxHttpResponse<never>, E>) =>
  Effect.catchCause(effect, () => Effect.succeed(jsonResponse(500, { error: "internal" })));

const NOTIFY_MAX_BODY_BYTES = 4 * 1024;
const decodeNotifyRegistration = Schema.decodeUnknownOption(K3RelayNotifyRegistration);

/** A small JSON body from the mux, or `undefined` when it is too large or not JSON. */
const readSmallJson = (request: MuxHttpRequest) =>
  request.body.pipe(
    Stream.runFoldEffect(
      () => new Uint8Array(0),
      (collected, chunk) =>
        collected.length + chunk.length > NOTIFY_MAX_BODY_BYTES
          ? Effect.fail("too-large" as const)
          : Effect.sync(() => {
              const next = new Uint8Array(collected.length + chunk.length);
              next.set(collected);
              next.set(chunk, collected.length);
              return next;
            }),
    ),
    Effect.map((bytes) => parseJson(new TextDecoder().decode(bytes))),
    Effect.orElseSucceed(() => undefined),
  );

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

const closeCodeOf = (error: unknown): number | undefined =>
  Socket.isSocketError(error) && error.reason._tag === "SocketCloseError"
    ? error.reason.code
    : undefined;

/**
 * The host's K3 relay connection (spec §3–§8): registers `Hk` with the relay, keeps the control
 * socket up, answers each `session-open` with a data socket, E2EE v2 and the in-process mux
 * bridge, and runs pairing and the device ledger. Off by default, and never started when the
 * managed policy does not allow the relay.
 */
export class RelayConnector extends Context.Service<
  RelayConnector,
  {
    readonly state: Effect.Effect<K3RelayHostState>;
    /** The current state, then every change. */
    readonly changes: Stream.Stream<K3RelayHostState>;
    /** Opens the 5-minute pairing window and the 10-minute "Add device" window. */
    readonly createPairingOffer: Effect.Effect<K3RelayPairingOffer, K3RelayError>;
    readonly cancelPairing: Effect.Effect<void, K3RelayError>;
    /**
     * The user approved this device: with the confirmation code they compared, or, when the host
     * offered one tap (`approval: "one-tap"` in the state), without it.
     */
    readonly approvePairing: (
      deviceId: string,
      confirmationCode?: string,
    ) => Effect.Effect<K3RelayDevice, K3RelayError>;
    readonly rejectPairing: Effect.Effect<void, K3RelayError>;
    readonly revokeDevice: (deviceId: string) => Effect.Effect<K3RelayDevice, K3RelayError>;
    /**
     * A relayed device takes itself off the ledger. The device is the session's own, never one a
     * caller names: a session that is not a relay device's, or that arrived as another device's
     * channel, removes nothing.
     */
    readonly forgetSessionDevice: (session: {
      readonly subject: string;
      readonly relayDeviceId: string | undefined;
    }) => Effect.Effect<void, K3RelayError>;
    readonly renameDevice: (
      deviceId: string,
      name: string,
    ) => Effect.Effect<K3RelayDevice, K3RelayError>;
    /** The host's user grants or withdraws `devices:invite`; never for an introduced device. */
    readonly setDevicePermissions: (
      deviceId: string,
      invite: boolean,
    ) => Effect.Effect<K3RelayDevice, K3RelayError>;
  }
>()("t3/relay/k3relay/RelayConnector") {}

const make = Effect.gen(function* () {
  const relayRouter = yield* captureRelayRouter(yield* HttpRouter.HttpRouter);
  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  const settingsService = yield* ServerSettingsService.ServerSettingsService;
  const managedPolicy = yield* ManagedPolicy.ManagedPolicy;
  const identity = yield* ServerE2eeIdentity.ServerE2eeIdentity;
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const ledger = yield* RelayDeviceLedger.RelayDeviceLedger;
  const account = yield* RelayAccount.RelayAccount;
  const notifier = yield* RelayNotifier.RelayNotifier;
  const hookOrigin = yield* K3RelayHookOrigin.K3RelayHookOrigin;
  const webhookDelivery = yield* WebhookDelivery.WebhookDelivery;
  const guestShares = yield* GuestShareService.GuestShareService;
  const http = yield* HttpClient.HttpClient;
  const serverEnvironment = yield* Effect.serviceOption(ServerEnvironment.ServerEnvironment);
  const hostHostname = yield* Effect.serviceOption(HostProcess.Hostname);
  const services = yield* Effect.context<
    Aead.Aead | SecureRandom.SecureRandom | FileSystem.FileSystem | Path.Path
  >();
  const layerScope = yield* Effect.scope;
  const policyAllowed = ManagedLimits.allowsRelay(managedPolicy);
  const directory = relayStateDirectory(config.stateDir, path);
  const withServices = <A, E>(
    effect: Effect.Effect<
      A,
      E,
      Aead.Aead | SecureRandom.SecureRandom | FileSystem.FileSystem | Path.Path
    >,
  ) => Effect.provide(effect, services);

  const connection = yield* Ref.make<ConnectionView>({
    status: "disabled",
    error: policyAllowed ? null : "policy-disallowed",
    registered: false,
    hostId: null,
  });
  const sessions = new Map<string, LiveSession>();
  let activeSessions = 0;
  /** ゲストのリンクの接続。端末の一覧や上限には数えない。 */
  const guestSessions = new Map<string, LiveSession>();
  const guestSessionCounts = new Map<string, number>();
  let controlWriter: ((frame: object) => Effect.Effect<void, Socket.SocketError>) | undefined;
  let endpoints: RelayEndpoints | undefined;

  const pairingLock = yield* Semaphore.make(1);
  let pairing: HostPairingState = initialHostPairingState;
  let addDeviceWindow: AddDeviceWindow | null = null;
  let pendingApproval: K3RelayApprovalMode = "compare-code";
  /** How the device waiting in `pairing` got there, recorded in the ledger on approval. */
  let pendingRoute: PairingRoute = "qr";
  // Introductions share `pairingLock` and the relay's pairing window with pairing.
  let introduction: HostIntroductionState = initialHostIntroductionState;
  let introductionDecision: Deferred.Deferred<PairingReplyMessage> | undefined;
  let introductionTimer: Fiber.Fiber<void> | undefined;
  const introductionOpenedAt: Array<number> = [];
  /** Completed and replaced on every introduction change, for the introducer's long poll. */
  let introductionSignal = yield* Deferred.make<void>();
  const grantOutbox = makeGrantOutbox<Socket.SocketError>();
  let pendingDecision: Deferred.Deferred<Option.Option<PairingReplyMessage>> | undefined;
  let pendingAccountId: string | undefined;
  /** モバイルがバックグラウンド中に承認/拒否された結果を、同一端末の再接続で回収できるように短時間保持する。 */
  const completedAccountClaims = new Map<
    string,
    {
      readonly accountId: string;
      readonly reply: PairingReplyMessage;
      readonly expiresAt: number;
    }
  >();
  let pairingTimer: Fiber.Fiber<void> | undefined;
  const bootstrapIssuedAt = new Map<string, number>();

  const pruneCompletedAccountClaims = (now: number) => {
    for (const [deviceId, entry] of completedAccountClaims) {
      if (entry.expiresAt <= now) completedAccountClaims.delete(deviceId);
    }
    while (completedAccountClaims.size > MAX_COMPLETED_ACCOUNT_CLAIMS) {
      const oldest = completedAccountClaims.keys().next().value;
      if (oldest === undefined) break;
      completedAccountClaims.delete(oldest);
    }
  };

  const recordCompletedAccountClaim = (
    deviceId: string,
    accountId: string | undefined,
    reply: PairingReplyMessage,
    now: number,
  ) => {
    if (accountId === undefined) return;
    completedAccountClaims.delete(deviceId);
    completedAccountClaims.set(deviceId, {
      accountId,
      reply,
      expiresAt: now + COMPLETED_ACCOUNT_CLAIM_TTL_MS,
    });
    pruneCompletedAccountClaims(now);
  };

  const peekCompletedAccountClaim = (deviceId: string, accountId: string, now: number) => {
    pruneCompletedAccountClaims(now);
    const entry = completedAccountClaims.get(deviceId);
    if (entry === undefined || entry.accountId !== accountId) return undefined;
    return entry.reply;
  };

  const currentSettings = settingsService.getSettings.pipe(Effect.orDie);

  // ── Webhook の受け口（infra/k3-relay/docs/WEBHOOKS.md）────────────────────
  const hooksLock = yield* Semaphore.make(1);
  /** この接続のリレーが受け口を持つか。接続ごとに確かめ直す。undefined は未確認。 */
  let hooksSupported: boolean | undefined;
  // 接続が切れるとリレーは登録を忘れるので、つなぎ直すたびに送り直す。
  let hooksOpen = false;
  let hookBaseUrl: string | null = null;
  /** 対応の確認は control の処理と分けて動かす（遅いリレーで control を止めない）。 */
  let hookProbe: Fiber.Fiber<void> | undefined;
  const wantsHooks = (settings: ServerSettings) =>
    policyAllowed && settings.relay.enabled && settings.relay.webhooks;
  const hookIngressView = (settings: ServerSettings): K3RelayHookIngress => {
    if (!wantsHooks(settings)) return { status: "off", baseUrl: null };
    if (settings.remoteTransportPolicy !== "any")
      return { status: "transport-policy", baseUrl: null };
    if (hooksSupported === false) return { status: "unsupported", baseUrl: null };
    return { status: hooksOpen ? "open" : "waiting", baseUrl: hookBaseUrl };
  };

  // ── 外部 MCP（/m/<key>/mcp + OAuth 2.1）の受け口 ────────────────────────────
  const mcpLock = yield* Semaphore.make(1);
  let mcpSupported: boolean | undefined;
  let mcpOpen = false;
  let mcpBaseUrl: string | null = null;
  let mcpProbe: Fiber.Fiber<void> | undefined;
  const activeMcpFibers = new Set<Fiber.Fiber<void>>();
  const interruptActiveMcpFibers = Effect.suspend(() =>
    Effect.forEach([...activeMcpFibers], (fiber) => Fiber.interrupt(fiber), { discard: true }),
  );
  const wantsMcp = (settings: ServerSettings) =>
    policyAllowed && settings.relay.enabled && settings.relay.mcp;
  const mcpIngressView = (settings: ServerSettings): K3RelayMcpIngress => {
    if (!wantsMcp(settings)) return { status: "off", mcpUrl: null };
    if (settings.remoteTransportPolicy !== "any")
      return { status: "transport-policy", mcpUrl: null };
    if (mcpSupported === false) return { status: "unsupported", mcpUrl: null };
    return {
      status: mcpOpen ? "open" : "waiting",
      mcpUrl: mcpBaseUrl === null ? null : `${mcpBaseUrl}/mcp`,
    };
  };

  const buildState = Effect.gen(function* () {
    const settings = yield* currentSettings;
    const view = yield* Ref.get(connection);
    const devices = yield* ledger.list.pipe(Effect.orElseSucceed(() => []));
    const notified = yield* notifier.registeredDeviceIds;
    const live = [...sessions.values()];
    return {
      enabled: settings.relay.enabled,
      policyAllowed,
      transportPolicyAllowed: settings.remoteTransportPolicy === "any",
      relayUrl: settings.relay.url,
      status: view.status,
      error: view.error,
      registered: view.registered,
      hostId: view.hostId,
      activeSessions,
      connectedDevices: new Set(live.map((session) => session.deviceId)).size,
      maxSessions: settings.relay.maxSessions,
      reachableWhenNetworkAccessOff: policyAllowed && settings.relay.enabled,
      requireApproval: approvalRequired(yield* account.approvalPolicy),
      notifications: settings.relay.notifications,
      webhooks: settings.relay.webhooks,
      hookIngress: hookIngressView(settings),
      mcp: settings.relay.mcp,
      mcpIngress: mcpIngressView(settings),
      pairing: pairingView(pairing, pendingApproval),
      introduction: introductionView(introduction),
      devices: devices.map((device) => toDevice(device, live, notified)),
    } satisfies K3RelayHostState;
  });

  const output = yield* SubscriptionRef.make(yield* buildState);
  const publishLock = yield* Semaphore.make(1);
  /** The account device waiting for approval, shown on the account's state while it waits. */
  let accountPending: string | undefined;
  const publish = publishLock.withPermit(
    Effect.gen(function* () {
      if (
        accountPending !== undefined &&
        (pairing.phase !== "awaiting-approval" || pairing.device.deviceId !== accountPending)
      ) {
        accountPending = undefined;
        yield* account.setPendingDevice(null);
      }
      yield* SubscriptionRef.set(output, yield* buildState);
    }),
  );
  const setConnection = (patch: Partial<ConnectionView>) =>
    Ref.update(connection, (view) => ({ ...view, ...patch })).pipe(Effect.andThen(publish));

  const sendControl = (frame: object) =>
    Effect.suspend(() =>
      controlWriter === undefined ? Effect.void : Effect.ignore(controlWriter(frame)),
    );

  /**
   * 署名した取り消しを control で送る。control が切れている間は HTTP で送る。リレーの記録は
   * 助言で、ホストはその端末をすでに断っている。
   */
  const sendRevocation = (
    hostId: string,
    revocation: { readonly deviceId: string; readonly issuedAt: number; readonly sig: string },
  ) =>
    Effect.suspend(() => {
      if (controlWriter !== undefined) {
        return Effect.ignore(controlWriter({ type: "revoke", ...revocation }));
      }
      if (endpoints === undefined) return Effect.void;
      return http
        .execute(
          HttpClientRequest.post(`${endpoints.http}/v1/grants/revoke`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ hostId, ...revocation }),
          ),
        )
        .pipe(Effect.ignore);
    });

  /**
   * The relay admits anonymous pairing connections while its window is open. QR pairing and an
   * introduction each need it until their claim arrives, so it stays open while either does.
   */
  const syncRelayWindow = Effect.suspend(() => {
    const deadlines: Array<number> = [];
    if (pairing.phase === "open") deadlines.push(pairing.offer.expiresAt);
    if (introduction.phase === "open") deadlines.push(introduction.expiresAt);
    return sendControl(
      deadlines.length === 0
        ? pairingCloseFrame()
        : { type: "pairing-open", expiresAt: Math.max(...deadlines) },
    );
  });

  /** A grant the relay must learn to admit the device; kept until a write of it succeeds. */
  const sendGrantRegistration = (deviceId: string, frame: object) =>
    Effect.suspend(() => grantOutbox.send(deviceId, frame, controlWriter));

  const hostKeys = identity.getKeypair.pipe(
    Effect.map((keypair) => ({ ...keypair, hostId: relayHostId(keypair.publicKey) })),
  );

  const setHookBaseUrl = (baseUrl: string | null) =>
    Effect.suspend(() => {
      hookBaseUrl = baseUrl;
      return hookOrigin.set(baseUrl);
    });

  /**
   * 受け口を設定に合わせる。中身がリレーに見えるので、`private-e2ee-only` のときは開かない。
   * リレーは未知の control の `type` で control を閉じるため、`/.well-known/k3-relay` で
   * 対応を確かめてから `hooks-open` を送る。
   */
  const syncHooks = hooksLock.withPermit(
    Effect.gen(function* () {
      const settings = yield* currentSettings;
      if (!wantsHooks(settings) || settings.remoteTransportPolicy !== "any") {
        yield* stopHookProbe;
        if (hooksOpen) yield* sendControl({ type: "hooks-close" });
        hooksOpen = false;
        yield* setHookBaseUrl(null);
        return;
      }
      const writer = controlWriter;
      const endpoint = endpoints;
      if (writer === undefined || endpoint === undefined || hooksOpen) return;
      if (hooksSupported === undefined) {
        if (hookProbe === undefined) {
          hookProbe = yield* Effect.forkIn(probeHookSupport(endpoint), layerScope);
        }
        return;
      }
      if (hooksSupported !== true) {
        yield* setHookBaseUrl(null);
        return;
      }
      const keys = yield* hostKeys;
      const salt = yield* withServices(loadHookSalt(directory));
      yield* writer({ type: "hooks-open", salt: encodeBase64url(salt) });
      hooksOpen = true;
      yield* setHookBaseUrl(`${endpoint.http}/h/${hookIngressKey(keys.publicKey, salt)}`);
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not open the K3 relay webhook ingress", cause),
      ),
      Effect.andThen(Effect.suspend(() => publish)),
    ),
  );

  /** 確かめられるまで、間をあけて確かめ直す。分かったら受け口を設定に合わせる。 */
  const probeHookSupport: (endpoint: RelayEndpoints) => Effect.Effect<void> = Effect.fn(
    "RelayConnector.probeHookSupport",
  )(function* (endpoint: RelayEndpoints) {
    while (true) {
      const supported = yield* relaySupportsHooks(endpoint).pipe(
        Effect.provideService(HttpClient.HttpClient, http),
      );
      if (supported !== undefined) {
        hooksSupported = supported;
        hookProbe = undefined;
        return yield* syncHooks;
      }
      yield* Effect.sleep(HOOK_SUPPORT_RETRY);
    }
  });

  const stopHookProbe = Effect.suspend(() => {
    const probe = hookProbe;
    hookProbe = undefined;
    return probe === undefined ? Effect.void : Fiber.interrupt(probe);
  });

  const syncMcp = mcpLock.withPermit(
    Effect.gen(function* () {
      const settings = yield* currentSettings;
      if (!wantsMcp(settings) || settings.remoteTransportPolicy !== "any") {
        yield* stopMcpProbe;
        if (mcpOpen) yield* sendControl({ type: "mcp-close" });
        mcpOpen = false;
        mcpBaseUrl = null;
        yield* interruptActiveMcpFibers;
        return;
      }
      const writer = controlWriter;
      const endpoint = endpoints;
      if (writer === undefined || endpoint === undefined || mcpOpen) return;
      if (mcpSupported === undefined) {
        if (mcpProbe === undefined) {
          mcpProbe = yield* Effect.forkIn(probeMcpSupport(endpoint), layerScope);
        }
        return;
      }
      if (mcpSupported !== true) {
        mcpBaseUrl = null;
        return;
      }
      const keys = yield* hostKeys;
      const salt = yield* withServices(loadMcpSalt(directory));
      yield* writer({ type: "mcp-open", salt: encodeBase64url(salt) });
      mcpOpen = true;
      mcpBaseUrl = `${endpoint.http}/m/${mcpIngressKey(keys.publicKey, salt)}`;
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not open the K3 relay MCP ingress", cause),
      ),
      Effect.andThen(Effect.suspend(() => publish)),
    ),
  );

  const probeMcpSupport: (endpoint: RelayEndpoints) => Effect.Effect<void> = Effect.fn(
    "RelayConnector.probeMcpSupport",
  )(function* (endpoint: RelayEndpoints) {
    while (true) {
      const supported = yield* relaySupportsMcp(endpoint).pipe(
        Effect.provideService(HttpClient.HttpClient, http),
      );
      if (supported !== undefined) {
        mcpSupported = supported;
        mcpProbe = undefined;
        return yield* syncMcp;
      }
      yield* Effect.sleep(HOOK_SUPPORT_RETRY);
    }
  });

  const hostLabelLock = yield* Semaphore.make(1);
  let controlGeneration = 0;
  let hostLabelSupported: boolean | undefined;
  let lastSentHostLabel: string | null | undefined;

  /** 旧リレーは未知の control type で接続を閉じるため、`.well-known` で対応を確認してからアカウント連携中のみ送る。 */
  const syncHostLabel = hostLabelLock.withPermit(
    Effect.gen(function* () {
      const generation = controlGeneration;
      const writer = controlWriter;
      const endpoint = endpoints;
      if (writer === undefined || endpoint === undefined) return;
      const isCurrentControl = () =>
        controlGeneration === generation && controlWriter === writer && endpoints === endpoint;
      const binding = yield* account.binding(endpoint.http);
      if (!isCurrentControl()) return;
      let desired: string | null = null;
      if (binding !== null) {
        const envLabel = Option.isSome(serverEnvironment)
          ? yield* serverEnvironment.value.getDescriptor.pipe(
              Effect.map((descriptor) => sanitizeHostLabel(descriptor.label)),
              Effect.orElseSucceed(() => null),
            )
          : null;
        if (!isCurrentControl()) return;
        desired =
          envLabel ?? (Option.isSome(hostHostname) ? sanitizeHostLabel(hostHostname.value) : null);
      }
      if (desired === null && lastSentHostLabel === undefined) return;
      if (desired === lastSentHostLabel) return;
      if (hostLabelSupported === undefined) {
        const json = yield* http.get(`${endpoint.http}/.well-known/k3-relay`).pipe(
          Effect.flatMap((response) =>
            response.status === 200 ? response.json : Effect.fail(null),
          ),
          Effect.timeout(HOST_LABEL_SUPPORT_CHECK_TIMEOUT),
          Effect.option,
        );
        if (!isCurrentControl() || json._tag === "None") return;
        const parsed = decodeHostLabelWellKnown(json.value);
        if (parsed._tag === "None") return;
        hostLabelSupported = parsed.value.hostLabel === true;
      }
      if (hostLabelSupported !== true || !isCurrentControl()) return;
      const sent = yield* Effect.result(writer({ type: "host-label", hostName: desired }));
      if (sent._tag === "Success" && isCurrentControl()) lastSentHostLabel = desired;
    }).pipe(Effect.ignore),
  );

  const stopMcpProbe = Effect.suspend(() => {
    const probe = mcpProbe;
    mcpProbe = undefined;
    return probe === undefined ? Effect.void : Fiber.interrupt(probe);
  });

  // ── Pairing ────────────────────────────────────────────────────────────────

  /** Hands a waiting pairing session its answer; a no-op when nothing waits. */
  const settlePending = (reply: PairingReplyMessage) =>
    Effect.suspend(() => {
      const pending = pendingDecision;
      pendingDecision = undefined;
      return pending === undefined ? Effect.void : Deferred.succeed(pending, Option.some(reply));
    });

  /** Detaches a superseded or dropped account socket without cancelling the pending approval. */
  const detachPendingDecision = (decision: Deferred.Deferred<Option.Option<PairingReplyMessage>>) =>
    pairingLock.withPermit(
      Effect.sync(() => {
        if (pendingDecision === decision) pendingDecision = undefined;
      }),
    );

  const stopPairingTimer = Effect.withFiber((self) => {
    const timer = pairingTimer;
    pairingTimer = undefined;
    return timer === undefined || timer === self ? Effect.void : Fiber.interrupt(timer);
  });

  /** Applies `tickPairing` under `pairingLock` and cleans up timers/pending state when expired. */
  const expirePairingLocked = Effect.fn("RelayConnector.expirePairingLocked")(function* (
    now: number,
  ) {
    const wasOpen = pairing.phase === "open";
    const expiringAccountDeviceId =
      pairing.phase === "awaiting-approval" && pendingRoute === "account"
        ? pairing.device.deviceId
        : undefined;
    const next = tickPairing(pairing, now);
    if (next === pairing) return false;
    pairing = next;
    const expiredReply = { type: "pairing-rejected", reason: "expired" } as const;
    if (expiringAccountDeviceId !== undefined) {
      recordCompletedAccountClaim(expiringAccountDeviceId, pendingAccountId, expiredReply, now);
      pendingAccountId = undefined;
    }
    if (wasOpen) yield* syncRelayWindow;
    yield* settlePending(expiredReply);
    yield* stopPairingTimer;
    yield* publish;
    return true;
  });

  /** Clears stale account pairing and cached replies when the host signs out or switches accounts. */
  const syncAccountPairingOnAccountChange = pairingLock.withPermit(
    Effect.gen(function* () {
      const relayUrl = endpoints?.http;
      const currentAccountId =
        relayUrl === undefined ? null : ((yield* account.binding(relayUrl))?.accountId ?? null);
      for (const [deviceId, entry] of completedAccountClaims) {
        if (currentAccountId === null || entry.accountId !== currentAccountId) {
          completedAccountClaims.delete(deviceId);
        }
      }
      const mismatchedPending =
        pairing.phase === "awaiting-approval" &&
        pendingRoute === "account" &&
        (currentAccountId === null || pendingAccountId !== currentAccountId);
      if (!mismatchedPending) return;
      if (accountPending !== undefined) {
        accountPending = undefined;
        yield* account.setPendingDevice(null, false);
      }
      pendingAccountId = undefined;
      pairing = cancelPairing(pairing);
      yield* settlePending({ type: "pairing-rejected", reason: "rejected" });
      yield* stopPairingTimer;
    }),
  );

  /** Clears in-flight account pairing state when the relay is turned off or its settings change. */
  const resetAccountPairingOnStop = pairingLock.withPermit(
    Effect.gen(function* () {
      completedAccountClaims.clear();
      const wasAccountPending = pairing.phase === "awaiting-approval" && pendingRoute === "account";
      if (!wasAccountPending && accountPending === undefined) return;
      if (accountPending !== undefined) {
        accountPending = undefined;
        yield* account.setPendingDevice(null, false);
      }
      pendingAccountId = undefined;
      if (wasAccountPending) {
        pairing = cancelPairing(pairing);
        yield* settlePending({ type: "pairing-rejected", reason: "rejected" });
        yield* stopPairingTimer;
      }
      yield* publish;
    }),
  );

  /** Applies the pairing clock once the window or the approval deadline passes. */
  const schedulePairingTimer = Effect.fn("RelayConnector.schedulePairingTimer")(function* (
    deadline: number,
  ) {
    yield* stopPairingTimer;
    const now = yield* Clock.currentTimeMillis;
    pairingTimer = yield* Effect.sleep(Math.max(0, deadline - now)).pipe(
      Effect.andThen(
        pairingLock.withPermit(
          Effect.gen(function* () {
            yield* expirePairingLocked(yield* Clock.currentTimeMillis);
          }),
        ),
      ),
      Effect.forkIn(layerScope),
    );
  });

  const requireUsable = Effect.gen(function* () {
    if (!policyAllowed) return yield* relayError("policy-disallowed");
    const settings = yield* currentSettings;
    if (!settings.relay.enabled) return yield* relayError("disabled");
    const resolved = relayEndpoints(settings.relay.url);
    if (resolved === null) return yield* relayError("internal");
    return resolved;
  });

  const createPairingOffer = pairingLock
    .withPermit(
      Effect.gen(function* () {
        const resolved = yield* requireUsable;
        const keys = yield* hostKeys.pipe(Effect.mapError(() => relayError("internal")));
        const now = yield* Clock.currentTimeMillis;
        const replacedReply = { type: "pairing-rejected", reason: "rejected" } as const;
        if (pairing.phase === "awaiting-approval" && pendingRoute === "account") {
          recordCompletedAccountClaim(
            pairing.device.deviceId,
            pendingAccountId,
            replacedReply,
            now,
          );
          pendingAccountId = undefined;
        }
        yield* settlePending(replacedReply);
        const opened = yield* withServices(
          openPairingWindow({
            hostIdentitySeed: keys.seed,
            relayUrl: resolved.http,
            now,
            previous: pairing,
          }),
        ).pipe(Effect.mapError(() => relayError("internal")));
        pairing = opened.state;
        addDeviceWindow = openAddDeviceWindow({ kind: "host-user" }, now);
        yield* syncRelayWindow;
        yield* schedulePairingTimer(opened.offer.expiresAt);
        yield* publish;
        return {
          link: opened.link,
          relayUrl: opened.offer.relayUrl,
          hostId: opened.offer.hostId,
          hostIdentityKey: encodeBase64url(opened.offer.hostIdentityKey),
          expiresAt: opened.offer.expiresAt,
        } satisfies K3RelayPairingOffer;
      }),
    )
    .pipe(Effect.withSpan("RelayConnector.createPairingOffer"));

  const closePairing = Effect.fn("RelayConnector.closePairing")(function* (
    reply: PairingReplyMessage,
    next: (state: HostPairingState) => HostPairingState,
  ) {
    if (pairing.phase !== "open" && pairing.phase !== "awaiting-approval") {
      return yield* relayError("no-pending-pairing");
    }
    const now = yield* Clock.currentTimeMillis;
    const wasOpen = pairing.phase === "open";
    if (pairing.phase === "awaiting-approval" && pendingRoute === "account") {
      recordCompletedAccountClaim(pairing.device.deviceId, pendingAccountId, reply, now);
      pendingAccountId = undefined;
    }
    pairing = next(pairing);
    if (wasOpen) yield* syncRelayWindow;
    yield* settlePending(reply);
    yield* stopPairingTimer;
    yield* publish;
  });

  const cancelPairingWindow = pairingLock
    .withPermit(closePairing({ type: "pairing-rejected", reason: "rejected" }, cancelPairing))
    .pipe(Effect.withSpan("RelayConnector.cancelPairing"));

  const rejectPendingPairing = pairingLock
    .withPermit(
      Effect.suspend(() =>
        pairing.phase === "awaiting-approval"
          ? closePairing(rejectPairing(pairing).reply, (state) => rejectPairing(state).state)
          : closePairing({ type: "pairing-rejected", reason: "rejected" }, cancelPairing),
      ),
    )
    .pipe(Effect.withSpan("RelayConnector.rejectPairing"));

  /**
   * Approves the device waiting in the pairing state. The caller holds `pairingLock` and has
   * already decided the device may skip the code comparison, or that the user compared it.
   */
  const approveLocked = Effect.fn("RelayConnector.approveLocked")(function* (deviceId: string) {
    if (!policyAllowed) return yield* relayError("policy-disallowed");
    const now = yield* Clock.currentTimeMillis;
    yield* expirePairingLocked(now);
    if (pairing.phase !== "awaiting-approval" || pairing.device.deviceId !== deviceId) {
      yield* publish;
      return yield* relayError("no-pending-pairing");
    }
    const waiting = pairing;
    const keys = yield* hostKeys.pipe(Effect.mapError(() => relayError("internal")));
    const credential = yield* auth
      .issueRelayDeviceBootstrapCredential({ deviceId, label: waiting.device.name })
      .pipe(Effect.mapError(() => relayError("internal")));
    const approved = yield* withServices(
      approvePairing(waiting, {
        hostIdentitySeed: keys.seed,
        ledger,
        bootstrapToken: credential.credential,
        now,
        approvedVia: pendingRoute,
      }),
    ).pipe(
      Effect.tapError(() => auth.revokeRelayDevice(deviceId).pipe(Effect.ignore)),
      Effect.mapError(() => relayError("internal")),
    );
    pairing = approved.state;
    pendingApproval = "compare-code";
    if (pendingRoute === "account") {
      recordCompletedAccountClaim(deviceId, pendingAccountId, approved.reply, now);
      pendingAccountId = undefined;
    }
    if (addDeviceWindow !== null) addDeviceWindow = consumeAddDeviceWindow(addDeviceWindow);
    // A grant the relay never learns would leave the device paired but locked out.
    yield* sendGrantRegistration(deviceId, approved.relayFrame);
    yield* settlePending(approved.reply);
    yield* stopPairingTimer;
    yield* publish;
    return toDevice(approved.device, sessions.values(), yield* notifier.registeredDeviceIds);
  });

  /** The user's approval: the compared code is required unless a one-tap offer still stands. */
  const approveDevice = Effect.fn("RelayConnector.approvePairing")(function* (
    deviceId: string,
    confirmationCode?: string,
  ) {
    return yield* pairingLock.withPermit(
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        yield* expirePairingLocked(now);
        if (
          policyAllowed &&
          pairing.phase === "awaiting-approval" &&
          pairing.device.deviceId === deviceId &&
          approvalNeedsCode({ mode: pendingApproval, window: addDeviceWindow, now }) &&
          confirmationCode !== pairing.confirmationCode
        ) {
          return yield* relayError("confirmation-required");
        }
        return yield* approveLocked(deviceId);
      }),
    );
  });

  /**
   * A claim inside an anonymous session opened through an account (`?account=1`, spec §20.3).
   * Unlike QR pairing it needs no open window: it waits for the user with codes to compare. The
   * relay's ticket is checked against the account this host signed in to; only a recorded
   * opt-out approves without the user.
   */
  const receiveAccountClaim = (transcriptHash: Uint8Array, message: unknown) =>
    pairingLock.withPermit(
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const relayUrl = endpoints?.http;
        const keys = yield* Effect.option(hostKeys);
        const binding = relayUrl === undefined ? null : yield* account.binding(relayUrl);
        if (relayUrl === undefined || keys._tag === "None") {
          return { reply: { type: "pairing-rejected", reason: "rejected" } } as const satisfies {
            reply: PairingReplyMessage;
          };
        }
        if (isAccountClaimCancelMessage(message)) {
          const verified = verifyAccountClaimCancel({
            transcriptHash,
            message,
            now,
            hostIdentityKey: keys.value.publicKey,
            binding,
          });
          if (!verified.ok) {
            const reason = verified.reason === "not-on-account" ? "invalid-claim" : verified.reason;
            return { reply: { type: "pairing-rejected", reason } } as const satisfies {
              reply: PairingReplyMessage;
            };
          }
          yield* expirePairingLocked(now);
          completedAccountClaims.delete(verified.deviceId);
          if (
            binding !== null &&
            pairing.phase === "awaiting-approval" &&
            pendingRoute === "account" &&
            pendingAccountId === binding.accountId &&
            pairing.device.deviceId === verified.deviceId
          ) {
            if (accountPending !== undefined) {
              accountPending = undefined;
              yield* account.setPendingDevice(null, true);
            }
            pendingAccountId = undefined;
            pairing = cancelPairing(pairing);
            yield* settlePending({ type: "pairing-rejected", reason: "rejected" });
            yield* stopPairingTimer;
            yield* publish;
          }
          return { reply: { type: "pairing-rejected", reason: "rejected" } } as const satisfies {
            reply: PairingReplyMessage;
          };
        }
        if (isAccountClaimResumeMessage(message)) {
          const verified = verifyAccountClaimResume({
            transcriptHash,
            message,
            now,
            hostIdentityKey: keys.value.publicKey,
            binding,
          });
          if (!verified.ok) {
            const reason = verified.reason === "not-on-account" ? "invalid-claim" : verified.reason;
            return { reply: { type: "pairing-rejected", reason } } as const satisfies {
              reply: PairingReplyMessage;
            };
          }
          yield* expirePairingLocked(now);
          const completed =
            binding === null
              ? undefined
              : peekCompletedAccountClaim(verified.deviceId, binding.accountId, now);
          if (completed !== undefined) {
            return { reply: completed } as const satisfies { reply: PairingReplyMessage };
          }
          if (
            binding !== null &&
            pairing.phase === "awaiting-approval" &&
            pendingRoute === "account" &&
            pendingAccountId === binding.accountId &&
            pairing.device.deviceId === verified.deviceId
          ) {
            const previous = pendingDecision;
            const pending = yield* Deferred.make<Option.Option<PairingReplyMessage>>();
            pendingDecision = pending;
            if (previous !== undefined) {
              yield* Deferred.succeed(previous, Option.none());
            }
            return { decision: pending } as const;
          }
          return { reply: { type: "pairing-rejected", reason: "expired" } } as const satisfies {
            reply: PairingReplyMessage;
          };
        }
        yield* expirePairingLocked(now);
        const wasOpen = pairing.phase === "open";
        const result = submitAccountClaim(pairing, {
          transcriptHash,
          message,
          now,
          relayUrl,
          hostIdentityKey: keys.value.publicKey,
          binding,
        });
        if (result.outcome.kind === "rejected") {
          const reason =
            result.outcome.reason === "not-on-account" ? "invalid-claim" : result.outcome.reason;
          return { reply: { type: "pairing-rejected", reason } } as const satisfies {
            reply: PairingReplyMessage;
          };
        }
        pairing = result.state;
        if (wasOpen) yield* syncRelayWindow;
        const deviceId = result.outcome.state.device.deviceId;
        completedAccountClaims.delete(deviceId);
        pendingRoute = "account";
        pendingAccountId = binding?.accountId;
        const decision = decideAccountApproval({
          policy: yield* account.approvalPolicy,
          window: addDeviceWindow,
          now,
        });
        const pending = yield* Deferred.make<Option.Option<PairingReplyMessage>>();
        pendingDecision = pending;
        if (decision.kind === "auto-approve") {
          // `approveLocked` answers through `pendingDecision`, as a user's approval does.
          const approved = yield* Effect.result(approveLocked(deviceId));
          if (approved._tag === "Failure") {
            if (pendingDecision === pending) pendingDecision = undefined;
            pendingAccountId = undefined;
            pairing = cancelPairing(pairing);
            yield* publish;
            return { reply: { type: "pairing-rejected", reason: "rejected" } } as const satisfies {
              reply: PairingReplyMessage;
            };
          }
          return { decision: pending } as const;
        }
        pendingApproval = decision.kind === "one-tap" ? "one-tap" : "compare-code";
        accountPending = deviceId;
        yield* account.setPendingDevice({ deviceId, oneTap: decision.kind === "one-tap" });
        yield* schedulePairingTimer(result.outcome.state.approvalDeadline);
        yield* publish;
        return { decision: pending } as const;
      }),
    );

  /**
   * A claim that arrived inside an anonymous pairing session. Only claims made while the host's
   * "Add device" window is open are considered; a verified one waits for the user's decision.
   */
  const receiveClaim = (transcriptHash: Uint8Array, message: unknown, route: PairingRoute) =>
    pairingLock.withPermit(
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        if (!isAddDeviceWindowOpen(addDeviceWindow, now)) {
          return {
            reply: { type: "pairing-rejected", reason: "no-window" },
          } as const satisfies { reply: PairingReplyMessage };
        }
        const wasOpen = pairing.phase === "open";
        const result = submitPairingClaim(pairing, { transcriptHash, message, now });
        pairing = result.state;
        if (result.outcome.kind === "rejected") {
          if (wasOpen && result.state.phase === "closed") {
            yield* syncRelayWindow;
            yield* stopPairingTimer;
          }
          yield* publish;
          return { reply: result.outcome.reply } as const;
        }
        const decision = yield* Deferred.make<Option.Option<PairingReplyMessage>>();
        pendingDecision = decision;
        pendingAccountId = undefined;
        pendingRoute = route;
        pendingApproval = pairingApprovalMode({
          policy: yield* account.approvalPolicy,
          window: addDeviceWindow,
          route,
          now,
        });
        // `S` is spent: the relay need not admit more pairing connections.
        yield* syncRelayWindow;
        if (pairing.phase === "awaiting-approval") {
          yield* schedulePairingTimer(pairing.approvalDeadline);
        }
        yield* publish;
        return { decision } as const;
      }),
    );

  /** The pairing session dropped while waiting; its device can no longer receive a grant. */
  const abandonClaim = (
    decision: Deferred.Deferred<Option.Option<PairingReplyMessage>>,
    interrupted = true,
  ) =>
    pairingLock.withPermit(
      Effect.gen(function* () {
        if (pendingDecision !== decision) return;
        if (accountPending !== undefined) {
          accountPending = undefined;
          yield* account.setPendingDevice(null, interrupted);
        }
        pendingDecision = undefined;
        pendingAccountId = undefined;
        pairing = cancelPairing(pairing);
        yield* stopPairingTimer;
        yield* publish;
      }),
    );

  // ── Introductions (spec §18.2) ─────────────────────────────────────────────

  const signalIntroduction = Effect.gen(function* () {
    const previous = introductionSignal;
    introductionSignal = yield* Deferred.make<void>();
    yield* Deferred.succeed(previous, undefined);
  });

  const settleIntroduction = (reply: PairingReplyMessage) =>
    Effect.suspend(() => {
      const pending = introductionDecision;
      introductionDecision = undefined;
      return pending === undefined ? Effect.void : Deferred.succeed(pending, reply);
    });

  const stopIntroductionTimer = Effect.suspend(() => {
    const timer = introductionTimer;
    introductionTimer = undefined;
    return timer === undefined ? Effect.void : Fiber.interrupt(timer);
  });

  /** Ends the introduction (the caller holds `pairingLock`), answering a waiting new device. */
  const endIntroduction = Effect.fn("RelayConnector.endIntroduction")(function* (
    next: HostIntroductionState,
    reply: PairingReplyMessage,
  ) {
    introduction = next;
    yield* settleIntroduction(reply);
    if (!isIntroductionLive(introduction)) yield* stopIntroductionTimer;
    yield* syncRelayWindow;
    yield* signalIntroduction;
    yield* publish;
  });

  const scheduleIntroductionTimer = Effect.fn("RelayConnector.scheduleIntroductionTimer")(
    function* (deadline: number) {
      yield* stopIntroductionTimer;
      const now = yield* Clock.currentTimeMillis;
      introductionTimer = yield* Effect.sleep(Math.max(0, deadline - now)).pipe(
        Effect.andThen(
          pairingLock.withPermit(
            Effect.gen(function* () {
              const next = tickIntroduction(introduction, yield* Clock.currentTimeMillis);
              if (next === introduction) return;
              introductionTimer = undefined;
              yield* endIntroduction(next, { type: "pairing-rejected", reason: "expired" });
            }),
          ),
        ),
        Effect.forkIn(layerScope),
      );
    },
  );

  /** Cancels the live introduction, if any, when `matches` it (the caller holds `pairingLock`). */
  const cancelIntroductionIf = (matches: (state: HostIntroductionState) => boolean) =>
    Effect.suspend(() =>
      isIntroductionLive(introduction) && matches(introduction)
        ? endIntroduction(closeIntroduction(introduction, "cancelled"), {
            type: "pairing-rejected",
            reason: "rejected",
          })
        : Effect.void,
    );

  /** `POST /api/relay/introduction`: the E2E-authenticated device opens a window here. */
  const openIntroductionRoute = Effect.fn("RelayConnector.openIntroduction")(function* (
    info: AuthenticatedSession,
    request: MuxHttpRequest,
  ) {
    const usable = yield* Effect.result(requireUsable);
    if (usable._tag === "Failure") return introductionError(403, "disabled");
    const body = yield* readSmallJson(request);
    const secret =
      typeof body === "object" && body !== null
        ? decodeIntroductionSecret((body as { readonly secret?: unknown }).secret)
        : null;
    const id = encodeBase64url(
      Uint8Array.from(
        yield* withServices(
          Effect.flatMap(SecureRandom.SecureRandom, (random) => random.randomBytes(16)),
        ),
      ),
    );
    return yield* pairingLock.withPermit(
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        while ((introductionOpenedAt[0] ?? now) <= now - INTRODUCTION_DAY_MS) {
          introductionOpenedAt.shift();
        }
        const previous = introduction;
        const result = openIntroduction({
          current: introduction,
          introducerDeviceId: info.device.deviceId,
          ledger: yield* ledger.list,
          secret,
          id,
          openedToday: introductionOpenedAt.length,
          now,
        });
        if (!result.ok) {
          const status = { "not-permitted": 403, limit: 429, busy: 409, "invalid-request": 400 }[
            result.reason
          ];
          return introductionError(status, result.reason);
        }
        // The same introducer started over: a new device waiting on the old window is refused.
        if (isIntroductionLive(previous)) {
          yield* settleIntroduction({ type: "pairing-rejected", reason: "rejected" });
        }
        introductionOpenedAt.push(now);
        introduction = result.state;
        yield* syncRelayWindow;
        yield* scheduleIntroductionTimer(result.expiresAt);
        yield* signalIntroduction;
        yield* publish;
        return jsonResponse(200, { introductionId: id, expiresAt: result.expiresAt });
      }),
    );
  });

  /** The live introduction, as its introducer may see it; another device sees none. */
  const introductionFor = (deviceId: string, introductionId: unknown) =>
    Effect.map(Clock.currentTimeMillis, (now) => {
      const state = tickIntroduction(introduction, now);
      return isIntroductionLive(state) &&
        state.introducerDeviceId === deviceId &&
        state.id === introductionId
        ? state
        : undefined;
    });

  /**
   * `POST /api/relay/introduction/claim`: the new device's claim, once it arrived. Waits a while
   * for it, so the introducer's screen shows the code without polling quickly.
   */
  const introductionClaimRoute = Effect.fn("RelayConnector.introductionClaim")(function* (
    info: AuthenticatedSession,
    request: MuxHttpRequest,
  ) {
    const body = yield* readSmallJson(request);
    const introductionId =
      typeof body === "object" && body !== null
        ? (body as { readonly introductionId?: unknown }).introductionId
        : undefined;
    const answer = (state: HostIntroductionState | undefined) => {
      if (state === undefined) return introductionError(409, "no-introduction");
      if (state.phase !== "claimed") return undefined;
      return jsonResponse(200, {
        phase: "claimed",
        introductionId: state.id,
        expiresAt: state.expiresAt,
        device: {
          alg: state.device.alg,
          dk: encodeBase64url(state.device.publicKey),
          name: state.device.name,
        },
        peers: encodeIntroductionPeers(state.peers),
      } satisfies K3RelayIntroductionClaimResponse);
    };
    const signal = introductionSignal;
    const first = answer(yield* introductionFor(info.device.deviceId, introductionId));
    if (first !== undefined) return first;
    yield* Deferred.await(signal).pipe(Effect.timeout(INTRODUCTION_CLAIM_WAIT), Effect.ignore);
    return (
      answer(yield* introductionFor(info.device.deviceId, introductionId)) ??
      jsonResponse(200, { phase: "open" } satisfies K3RelayIntroductionClaimResponse)
    );
  });

  /**
   * `POST /api/relay/introduction/approve`: the introducer's signed approval. Checked against the
   * ledger as it is now, so a revoked introducer, or one that lost `devices:invite`, approves
   * nothing. The new device gets the ordinary device's grant and credential, and no permission.
   */
  const approveIntroductionRoute = Effect.fn("RelayConnector.approveIntroduction")(function* (
    info: AuthenticatedSession,
    request: MuxHttpRequest,
  ) {
    const usable = yield* Effect.result(requireUsable);
    if (usable._tag === "Failure") return introductionError(403, "disabled");
    const message = yield* readSmallJson(request);
    const keys = yield* hostKeys.pipe(Effect.mapError(() => relayError("internal")));
    return yield* pairingLock.withPermit(
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const introducerId = info.device.deviceId;
        const verdict = verifyIntroductionApproval(introduction, {
          hostId: keys.hostId,
          sessionDeviceId: introducerId,
          introducer: yield* ledger.get(introducerId),
          message,
          now,
        });
        if (!verdict.ok) {
          const status =
            verdict.reason === "invalid-request"
              ? 400
              : verdict.reason === "no-introduction" || verdict.reason === "expired"
                ? 409
                : 403;
          return introductionError(status, verdict.reason);
        }
        if (introduction.phase !== "claimed" || introductionDecision === undefined) {
          return introductionError(409, "no-introduction");
        }
        if (introductionsApprovedSince(yield* ledger.list, now) >= INTRODUCTION_DAILY_LIMIT) {
          return introductionError(429, "limit");
        }
        const { device } = introduction;
        const credential = yield* auth.issueRelayDeviceBootstrapCredential({
          deviceId: device.deviceId,
          label: device.name,
        });
        const approved = yield* Effect.gen(function* () {
          const grant = yield* withServices(
            issueGrant({
              hostIdentitySeed: keys.seed,
              alg: device.alg,
              devicePublicKey: device.publicKey,
              now,
            }),
          );
          const existing = yield* ledger.get(device.deviceId);
          if (existing?.status !== "active") {
            yield* ledger.add({
              alg: device.alg,
              publicKey: device.publicKey,
              name: device.name,
              now,
              approvedVia: "introduction",
              introducedBy: introducerId,
            });
          }
          return grant;
        }).pipe(Effect.tapError(() => auth.revokeRelayDevice(device.deviceId).pipe(Effect.ignore)));
        yield* sendGrantRegistration(
          device.deviceId,
          grantRegisterFrame(approved, device.publicKey),
        );
        yield* endIntroduction(closeIntroduction(introduction, "approved"), {
          type: "pairing-accepted",
          grant: approved,
          bootstrapToken: credential.credential,
        });
        yield* Effect.logInfo("K3 relay device approved by introduction", {
          deviceId: device.deviceId,
          introducedBy: introducerId,
        });
        // Every device hears of it, so an unexpected introduction does not go unnoticed.
        yield* notifier.notifyIntroduction.pipe(Effect.ignore, Effect.forkIn(layerScope));
        return jsonResponse(200, { deviceId: device.deviceId });
      }),
    );
  });

  /** `POST /api/relay/introduction/cancel`: the introducer withdraws its window. */
  const cancelIntroductionRoute = Effect.fn("RelayConnector.cancelIntroduction")(function* (
    info: AuthenticatedSession,
    request: MuxHttpRequest,
  ) {
    const body = yield* readSmallJson(request);
    const introductionId =
      typeof body === "object" && body !== null
        ? (body as { readonly introductionId?: unknown }).introductionId
        : undefined;
    return yield* pairingLock.withPermit(
      Effect.gen(function* () {
        const live = yield* introductionFor(info.device.deviceId, introductionId);
        if (live === undefined) return introductionError(409, "no-introduction");
        yield* cancelIntroductionIf((state) => state === live);
        return jsonResponse(200, {});
      }),
    );
  });

  /** A claim from the new device, inside an anonymous pairing session. */
  const receiveIntroductionClaim = (transcriptHash: Uint8Array, message: unknown) =>
    pairingLock.withPermit(
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const keys = yield* Effect.option(hostKeys);
        if (keys._tag === "None") {
          return { reply: { type: "pairing-rejected", reason: "no-window" } } as const satisfies {
            reply: PairingReplyMessage;
          };
        }
        const wasOpen = introduction.phase === "open";
        const result = submitIntroductionClaim(introduction, {
          hostId: keys.value.hostId,
          transcriptHash,
          message,
          now,
        });
        introduction = result.state;
        if (result.outcome.kind === "rejected") {
          if (wasOpen && !isIntroductionLive(introduction)) {
            yield* stopIntroductionTimer;
            yield* syncRelayWindow;
            yield* signalIntroduction;
            yield* publish;
          }
          return {
            reply: { type: "pairing-rejected", reason: result.outcome.reason },
          } as const satisfies { reply: PairingReplyMessage };
        }
        const decision = yield* Deferred.make<PairingReplyMessage>();
        introductionDecision = decision;
        yield* syncRelayWindow;
        yield* signalIntroduction;
        yield* publish;
        return { decision } as const;
      }),
    );

  /** The new device's session dropped while waiting: its introduction is over. */
  const abandonIntroductionClaim = (decision: Deferred.Deferred<PairingReplyMessage>) =>
    pairingLock.withPermit(
      Effect.suspend(() => {
        if (introductionDecision !== decision) return Effect.void;
        introductionDecision = undefined;
        return endIntroduction(closeIntroduction(introduction, "cancelled"), {
          type: "pairing-rejected",
          reason: "rejected",
        });
      }),
    );

  /**
   * `POST /api/relay/devices/revoke`: a device with `devices:invite` revokes a lost device. Never
   * itself, another device with `devices:invite`, or anything outside the ledger (the owner's
   * sessions are not ledger devices).
   */
  const revokeByDeviceRoute = Effect.fn("RelayConnector.revokeByDevice")(function* (
    info: AuthenticatedSession,
    request: MuxHttpRequest,
  ) {
    const body = yield* readSmallJson(request);
    const targetId =
      typeof body === "object" && body !== null
        ? (body as { readonly deviceId?: unknown }).deviceId
        : undefined;
    if (typeof targetId !== "string") return introductionError(400, "invalid-request");
    if (!deviceCanInvite(yield* ledger.get(info.device.deviceId))) {
      return introductionError(403, "not-permitted");
    }
    const target = yield* ledger.get(targetId);
    if (target === undefined) return introductionError(404, "unknown-device");
    if (
      target.deviceId === info.device.deviceId ||
      (target.permissions ?? []).includes("devices:invite")
    ) {
      return introductionError(403, "protected-device");
    }
    if (target.status === "active") yield* revokeDevice(target.deviceId);
    return jsonResponse(200, { deviceId: target.deviceId });
  });

  const toPairingReplyOption = (
    value: PairingReplyMessage | Option.Option<PairingReplyMessage>,
  ): Option.Option<PairingReplyMessage> => (Option.isOption(value) ? value : Option.some(value));

  /** Answers one pairing session's claim with the host's decision, or abandons it. */
  const answerClaim = Effect.fn("RelayConnector.answerClaim")(function* <
    D extends PairingReplyMessage | Option.Option<PairingReplyMessage>,
  >(
    received: { readonly reply: PairingReplyMessage } | { readonly decision: Deferred.Deferred<D> },
    nextFrame: Effect.Effect<unknown, Socket.SocketError>,
    abandon: (decision: Deferred.Deferred<D>) => Effect.Effect<void>,
  ) {
    if ("reply" in received) return Option.some(received.reply);
    const answered: Option.Option<PairingReplyMessage> = yield* Effect.raceFirst(
      Deferred.await(received.decision).pipe(Effect.map(toPairingReplyOption)),
      // Anything more from the device, or its close, ends the claim.
      nextFrame.pipe(Effect.ignore, Effect.as(Option.none<PairingReplyMessage>())),
    ).pipe(Effect.onInterrupt(() => abandon(received.decision)));
    if (Option.isNone(answered)) yield* abandon(received.decision);
    return answered;
  });

  const servePairing = Effect.fn("RelayConnector.servePairing")(function* (
    socket: Socket.Socket,
    seed: Uint8Array,
    hostId: string,
    route: "qr" | "account",
  ) {
    const e2ee = yield* wrapServerSocketWithE2eeV2(socket, {
      environmentId: k3RelayE2eeEnvironmentId(hostId),
      identitySeed: seed,
      // Pairing sessions are anonymous; a device that authenticates here has no business pairing.
      verifyDevice: () => Effect.fail(new E2eeRejectedError({ reason: "host-policy" })),
      requireDeviceAuth: false,
      requireGrant: false,
      acceptV1: false,
      maxFrameBytes: PAIRING_MAX_FRAME_BYTES,
    });
    const reader = yield* e2ee.reader;
    const info = yield* e2ee.sessionInfo;
    if (info.version !== 2 || info.deviceAuthenticated) {
      return yield* e2ee.closeWithReason("host-policy");
    }
    const writer = yield* e2ee.writer;
    const frames = yield* reader.pull.pipe(Effect.timeout(PAIRING_CLAIM_TIMEOUT));
    const first = frames[0];
    const message = typeof first === "string" ? parseJson(first) : undefined;
    const extraFrames = frames.slice(1);
    const hasCancelFrame = (batch: ReadonlyArray<string | Uint8Array>) =>
      batch.some((frame) => {
        const parsed = typeof frame === "string" ? parseJson(frame) : undefined;
        return (
          typeof parsed === "object" &&
          parsed !== null &&
          (parsed as { readonly type?: unknown }).type === "account-claim-cancel"
        );
      });
    if (route === "account") {
      const receivedAt = yield* Clock.currentTimeMillis;
      yield* Effect.annotateCurrentSpan("relay.approval.receivedAt", receivedAt);
      const received = yield* receiveAccountClaim(info.transcriptHash, message);
      let reply: PairingReplyMessage;
      if ("reply" in received) {
        reply = received.reply;
      } else {
        if (hasCancelFrame(extraFrames)) {
          return yield* abandonClaim(received.decision, true);
        }
        // 明示的なキャンセル通知のときだけ承認待ちを取り下げる。ソケット切断（バックグラウンド移行等）は維持する。
        const waitOutcome = yield* Effect.raceFirst(
          Deferred.await(received.decision).pipe(
            Effect.map((reply) =>
              Option.isSome(reply)
                ? ({ kind: "reply", reply: reply.value } as const)
                : ({ kind: "detached" } as const),
            ),
          ),
          reader.pull.pipe(
            Effect.result,
            Effect.tap((result) =>
              Effect.annotateCurrentSpan({
                "relay.approval.end": result._tag === "Success" ? "unexpected-frame" : "read-ended",
                "relay.approval.transport":
                  result._tag === "Failure" && Socket.isSocketError(result.failure)
                    ? result.failure.reason._tag
                    : "other",
                "relay.approval.closeCode":
                  result._tag === "Failure" ? (closeCodeOf(result.failure) ?? 0) : 0,
              }),
            ),
            Effect.map((result) =>
              result._tag === "Success" && hasCancelFrame(result.success)
                ? ({ kind: "cancelled" } as const)
                : ({ kind: "disconnected" } as const),
            ),
          ),
        ).pipe(Effect.onInterrupt(() => detachPendingDecision(received.decision)));
        yield* Effect.annotateCurrentSpan(
          "relay.approval.waitMs",
          (yield* Clock.currentTimeMillis) - receivedAt,
        );
        if (waitOutcome.kind === "cancelled") return yield* abandonClaim(received.decision, true);
        if (waitOutcome.kind !== "reply") return yield* detachPendingDecision(received.decision);
        reply = waitOutcome.reply;
      }
      yield* Effect.annotateCurrentSpan("relay.approval.end", reply.type);
      // ハーフオープン切断（バックグラウンド移行直後など）ではホスト→リレーへの書き込みが成功しても
      // 端末に届かないことがあるため、completedAccountClaims はここでは消さず TTL または
      // 認証済みデバイス接続（serveDevice）確立時に破棄する。
      yield* writer.write(encodeFrame(reply));
      return yield* writer.write(new Socket.CloseEvent(1000));
    }
    // A claim here proves the offer's (or the introducer's) secret: it came through a QR code.
    const answered = isIntroductionClaimMessage(message)
      ? yield* answerClaim(
          yield* receiveIntroductionClaim(info.transcriptHash, message),
          reader.pull,
          abandonIntroductionClaim,
        )
      : yield* answerClaim(
          yield* receiveClaim(info.transcriptHash, message, "qr"),
          reader.pull,
          abandonClaim,
        );
    if (Option.isNone(answered)) return;
    yield* writer.write(encodeFrame(answered.value));
    yield* writer.write(new Socket.CloseEvent(1000));
  });

  // ── Device sessions ────────────────────────────────────────────────────────

  const verifyActiveDevice = ledgerVerifyDevice(ledger);

  const renewGrant = Effect.fn("RelayConnector.renewGrant")(function* (info: AuthenticatedSession) {
    const now = yield* Clock.currentTimeMillis;
    if (info.grant !== undefined && !grantNeedsRenewal(info.grant, now)) {
      return jsonResponse(200, { grant: null });
    }
    const keys = yield* hostKeys;
    const grant = yield* withServices(
      issueGrant({
        hostIdentitySeed: keys.seed,
        alg: info.device.alg,
        devicePublicKey: info.device.publicKey,
        now,
      }),
    );
    yield* sendGrantRegistration(
      info.device.deviceId,
      grantRegisterFrame(grant, info.device.publicKey),
    );
    return jsonResponse(200, { grant });
  });

  const issueBootstrap = Effect.fn("RelayConnector.issueBootstrap")(function* (
    info: AuthenticatedSession,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const deviceId = info.device.deviceId;
    const last = bootstrapIssuedAt.get(deviceId);
    if (last !== undefined && now - last < BOOTSTRAP_MIN_INTERVAL_MS) {
      return jsonResponse(429, { error: "too-many-requests" });
    }
    const device = yield* ledger.get(deviceId);
    if (device === undefined) return jsonResponse(403, { error: "unknown-device" });
    bootstrapIssuedAt.set(deviceId, now);
    const issued = yield* auth.issueRelayDeviceBootstrapCredential({
      deviceId,
      label: device.name,
    });
    return jsonResponse(200, {
      bootstrapToken: issued.credential,
      expiresAt: issued.expiresAt.epochMilliseconds,
    });
  });

  /**
   * The device's own notification key and kinds (spec §13). The device is the session's, never one
   * the body names, and the body carries only the public key and the kinds.
   */
  const notifyRoute = Effect.fn("RelayConnector.notifyRoute")(function* (
    info: AuthenticatedSession,
    method: string,
    test: boolean,
  ) {
    const deviceId = info.device.deviceId;
    if (test) {
      if (method !== "POST") return jsonResponse(405, { error: "method-not-allowed" });
      const delivery = yield* Effect.result(notifier.sendTest(deviceId));
      return delivery._tag === "Success"
        ? jsonResponse(200, { delivery: delivery.success })
        : jsonResponse(429, { error: "too-many-requests" });
    }
    switch (method) {
      case "GET":
        return jsonResponse(200, yield* notifier.status(deviceId));
      case "DELETE": {
        const result = yield* Effect.result(notifier.unregister(deviceId));
        if (result._tag === "Failure" || result.success) yield* publish;
        if (result._tag === "Failure") return jsonResponse(500, { error: result.failure.reason });
        return jsonResponse(200, yield* notifier.status(deviceId));
      }
      default:
        return jsonResponse(405, { error: "method-not-allowed" });
    }
  });

  const registerNotify = Effect.fn("RelayConnector.registerNotify")(function* (
    info: AuthenticatedSession,
    request: MuxHttpRequest,
  ) {
    const registration = decodeNotifyRegistration(yield* readSmallJson(request));
    if (registration._tag === "None") return jsonResponse(400, { error: "bad-request" });
    const result = yield* Effect.result(
      notifier.register(info.device.deviceId, registration.value),
    );
    if (result._tag === "Failure") {
      const reason = result.failure.reason;
      return jsonResponse(
        reason === "invalid-key" ? 400 : reason === "inactive-device" ? 403 : 500,
        { error: reason },
      );
    }
    yield* publish;
    return jsonResponse(200, result.success);
  });

  const introductionRoutes: Partial<
    Record<
      string,
      (info: AuthenticatedSession, request: MuxHttpRequest) => Effect.Effect<MuxHttpResponse<never>>
    >
  > = {
    [K3_RELAY_INTRODUCTION_PATH]: (info, request) =>
      orInternalError(openIntroductionRoute(info, request)),
    [K3_RELAY_INTRODUCTION_CLAIM_PATH]: (info, request) =>
      orInternalError(introductionClaimRoute(info, request)),
    [K3_RELAY_INTRODUCTION_APPROVE_PATH]: (info, request) =>
      orInternalError(approveIntroductionRoute(info, request)),
    [K3_RELAY_INTRODUCTION_CANCEL_PATH]: (info, request) =>
      orInternalError(cancelIntroductionRoute(info, request)),
    [K3_RELAY_DEVICE_REVOKE_PATH]: (info, request) =>
      orInternalError(revokeByDeviceRoute(info, request)),
  };

  /** The device-only routes; each call first re-checks the ledger, which may have changed. */
  const localRoutes =
    (info: AuthenticatedSession): RelayLocalRoute =>
    (request: MuxHttpRequest) => {
      const pathname = request.path.split("?")[0];
      const method = request.method.toUpperCase();
      if (pathname === K3_RELAY_NOTIFY_PATH || pathname === `${K3_RELAY_NOTIFY_PATH}/test`) {
        const route =
          method === "PUT" && pathname === K3_RELAY_NOTIFY_PATH
            ? orInternalError(registerNotify(info, request))
            : orInternalError(notifyRoute(info, method, pathname !== K3_RELAY_NOTIFY_PATH));
        return verifyActiveDevice(info.device).pipe(
          Effect.matchEffect({
            onFailure: (error) => Effect.succeed(jsonResponse(403, { error: error.reason })),
            onSuccess: () => route,
          }),
        );
      }
      const introductionRoute = introductionRoutes[pathname ?? ""];
      if (introductionRoute !== undefined) {
        if (method !== "POST") {
          return Effect.succeed(jsonResponse(405, { error: "method-not-allowed" }));
        }
        return verifyActiveDevice(info.device).pipe(
          Effect.matchEffect({
            onFailure: (error) => Effect.succeed(jsonResponse(403, { error: error.reason })),
            onSuccess: () => introductionRoute(info, request),
          }),
        );
      }
      if (pathname !== K3_RELAY_GRANT_PATH && pathname !== K3_RELAY_BOOTSTRAP_PATH) {
        return undefined;
      }
      if (method !== "POST") {
        return Effect.succeed(jsonResponse(405, { error: "method-not-allowed" }));
      }
      const route =
        pathname === K3_RELAY_GRANT_PATH
          ? orInternalError(renewGrant(info))
          : orInternalError(issueBootstrap(info));
      return verifyActiveDevice(info.device).pipe(
        Effect.matchEffect({
          onFailure: (error) => Effect.succeed(jsonResponse(403, { error: error.reason })),
          onSuccess: () => route,
        }),
      );
    };

  /**
   * 台帳にない端末が、今有効な共有のゲストの鍵なら、その共有。止まっているだけなら
   * `host-policy` で断り、ゲストのページが覚えたセッションを捨てないようにする。
   */
  const verifyGuestDevice = (device: { readonly deviceId: string }) =>
    guestShares
      .relayGuest(device.deviceId)
      .pipe(
        Effect.flatMap((guest) =>
          guest === null
            ? Effect.fail(new E2eeRejectedError({ reason: "unknown-device" }))
            : guest === "unavailable"
              ? Effect.fail(new E2eeRejectedError({ reason: "host-policy" }))
              : Effect.succeed(guest),
        ),
      );

  const serveDevice = Effect.fn("RelayConnector.serveDevice")(function* (
    sessionId: string,
    socket: Socket.Socket,
    seed: Uint8Array,
    hostId: string,
    relaySettings: K3RelaySettings,
  ) {
    let reserved = false;
    /** ゲストとして受けたなら、その共有。普段の端末なら undefined。 */
    let guestShareId: string | undefined;
    yield* Effect.addFinalizer(() =>
      Effect.suspend(() => {
        if (reserved) activeSessions -= 1;
        if (guestShareId !== undefined) {
          const left = (guestSessionCounts.get(guestShareId) ?? 1) - 1;
          if (left <= 0) guestSessionCounts.delete(guestShareId);
          else guestSessionCounts.set(guestShareId, left);
        }
        return reserved ? publish : Effect.void;
      }),
    );
    const reserveDevice = Effect.suspend(() => {
      if (activeSessions >= relaySettings.maxSessions) {
        return Effect.fail(new E2eeRejectedError({ reason: "limit" }));
      }
      activeSessions += 1;
      reserved = true;
      return Effect.void;
    });
    const reserveGuest = (shareId: string) =>
      Effect.suspend(() => {
        const open = guestSessionCounts.get(shareId) ?? 0;
        if (open >= GUEST_SESSIONS_PER_SHARE) {
          return Effect.fail(new E2eeRejectedError({ reason: "limit" }));
        }
        guestSessionCounts.set(shareId, open + 1);
        guestShareId = shareId;
        return Effect.void;
      });
    const e2ee = yield* wrapServerSocketWithE2eeV2(socket, {
      environmentId: k3RelayE2eeEnvironmentId(hostId),
      identitySeed: seed,
      verifyDevice: (device) =>
        verifyActiveDevice(device).pipe(
          Effect.matchEffect({
            onSuccess: () => reserveDevice,
            // 台帳にない端末は、ゲストのリンクの使い捨ての端末かもしれない。
            onFailure: (error) =>
              error.reason === "unknown-device"
                ? verifyGuestDevice(device).pipe(
                    Effect.flatMap((guest) => reserveGuest(guest.shareId)),
                  )
                : Effect.fail(error),
          }),
        ),
      requireDeviceAuth: true,
      requireGrant: true,
      acceptV1: false,
      maxFrameBytes: SESSION_MAX_FRAME_BYTES,
    });
    const authenticated: Effect.Effect<AuthenticatedSession, Socket.SocketError> =
      e2ee.sessionInfo.pipe(
        Effect.filterOrElse(
          (info: E2eeSessionInfo): info is AuthenticatedSession => info.deviceAuthenticated,
          () => Effect.die("The relay session is not device-authenticated."),
        ),
      );
    const mux = yield* makeMuxHost({
      socket: requireAuthenticatedDevice(e2ee),
      handler: (open, stream) =>
        Effect.flatMap(authenticated, (info) =>
          // verifyDevice が終わってから認証済みになるので、ここでは受け方が決まっている。
          guestShareId !== undefined
            ? makeGuestRelayMuxHandler({ relay: relayRouter, deviceId: info.device.deviceId })(
                open,
                stream,
              )
            : makeRelayMuxHandler({
                relay: relayRouter,
                deviceId: info.device.deviceId,
                local: localRoutes(info),
              })(open, stream),
        ),
      limits: muxLimitsFor(relaySettings),
    });
    const info = yield* authenticated;
    const deviceId = info.device.deviceId;
    if (guestShareId !== undefined) {
      guestSessions.set(sessionId, {
        deviceId,
        close: (reason) => Effect.ignore(e2ee.closeWithReason(reason)),
      });
      yield* Effect.addFinalizer(() => Effect.sync(() => guestSessions.delete(sessionId)));
      // 握手の間に共有が終わっていたら、ここで切る。
      if (Exit.isFailure(yield* Effect.exit(verifyGuestDevice(info.device)))) {
        return yield* Effect.ignore(e2ee.closeWithReason("revoked"));
      }
      return yield* mux.closed;
    }
    const liveSession: LiveSession = {
      deviceId,
      close: (reason) => Effect.ignore(e2ee.closeWithReason(reason)),
    };
    const displacedSession = sessions.get(sessionId);
    if (displacedSession !== undefined) {
      yield* displacedSession.close("limit");
    }
    sessions.set(sessionId, liveSession);
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        if (sessions.get(sessionId) === liveSession) {
          sessions.delete(sessionId);
        }
      }),
    );
    // A revocation that landed during the handshake must still cut this session.
    const recheck = yield* Effect.exit(verifyActiveDevice(info.device));
    if (Exit.isFailure(recheck)) {
      const failure = Option.getOrUndefined(Exit.findErrorOption(recheck));
      return yield* Effect.ignore(
        e2ee.closeWithReason(isE2eeRejectedError(failure) ? failure.reason : "host-policy"),
      );
    }
    yield* pairingLock.withPermit(
      Effect.sync(() => {
        completedAccountClaims.delete(deviceId);
      }),
    );
    yield* ledger.markSeen(deviceId, yield* Clock.currentTimeMillis).pipe(Effect.ignore);
    yield* publish;
    yield* mux.closed;
  });

  const peers = yield* PeerTransport.makeDirectory;
  const servePeer = Effect.fn("RelayConnector.servePeer")(function* (
    socket: Socket.Socket,
    seed: Uint8Array,
    hostId: string,
    settings: K3RelaySettings,
  ) {
    if (activeSessions >= settings.maxSessions) return;
    activeSessions += 1;
    yield* Effect.addFinalizer(() =>
      Effect.suspend(() => {
        activeSessions -= 1;
        return publish;
      }),
    );
    const channel = yield* wrapServerSocketWithE2eeV2(socket, {
      environmentId: k3RelayE2eeEnvironmentId(hostId),
      identitySeed: seed,
      verifyDevice: (device) =>
        device.alg === "ed25519"
          ? Effect.void
          : Effect.fail(new E2eeRejectedError({ reason: "host-policy" })),
      requireDeviceAuth: true,
      requireGrant: false,
      acceptV1: false,
      maxFrameBytes: SESSION_MAX_FRAME_BYTES,
    });
    const account = yield* peers.local;
    if (!account) return;
    const verifyMembership = Effect.gen(function* () {
      const info = yield* channel.sessionInfo.pipe(Effect.orElseSucceed(() => null));
      if (!info?.deviceAuthenticated) return null;
      const source = relayHostId(info.device.publicKey);
      const current = yield* peers.directory;
      if (
        !current ||
        current.account.accountId !== account.account.accountId ||
        current.account.signedInAt !== account.account.signedInAt ||
        current.account.relayUrl !== account.account.relayUrl
      )
        return null;
      return current.hosts.find((host) => host.hostId === source)?.membership ?? null;
    });
    // 同じ暗号化セッション内ではリレーが削除時に切断する。ホスト側でも定期的に双方の登録を照合する。
    const admitted = yield* Effect.cached(verifyMembership);
    const membership = Effect.gen(function* () {
      const binding = yield* admitted;
      if (!binding) return null;
      const here = yield* peers.local;
      return here?.account.signedInAt === account.account.signedInAt &&
        here.account.accountId === account.account.accountId &&
        here.account.relayUrl === account.account.relayUrl
        ? binding
        : null;
    });
    const mux = yield* makeMuxHost({
      socket: requireAuthenticatedDevice(channel),
      handler: (open, stream) =>
        Effect.flatMap(channel.sessionInfo, (info) =>
          info.deviceAuthenticated
            ? makePeerMuxHandler(relayRouter, info.device.deviceId, membership)(open, stream)
            : Effect.interrupt,
        ),
      limits: muxLimitsFor(settings),
    });
    yield* Effect.raceFirst(
      mux.closed,
      Effect.gen(function* () {
        const binding = yield* admitted;
        if (!binding) return;
        yield* publish;
        do {
          yield* Effect.sleep("30 seconds");
        } while ((yield* verifyMembership) === binding);
      }),
    );
  });

  const serveSession = (
    endpoint: RelayEndpoints,
    frame: { readonly sessionId: string; readonly token: string; readonly kind: string },
    seed: Uint8Array,
    hostId: string,
    relaySettings: K3RelaySettings,
  ) =>
    Effect.scoped(
      Effect.gen(function* () {
        const socket = yield* openRelayWebSocket(
          `${endpoint.ws}/v1/host/data/${frame.sessionId}?t=${frame.token}`,
          { maxPayload: RELAY_MAX_PAYLOAD },
        );
        if (frame.kind === "peer") return yield* servePeer(socket, seed, hostId, relaySettings);
        if (frame.kind === "pairing") return yield* servePairing(socket, seed, hostId, "qr");
        if (frame.kind === "account") return yield* servePairing(socket, seed, hostId, "account");
        return yield* serveDevice(frame.sessionId, socket, seed, hostId, relaySettings);
      }),
    ).pipe(
      withServices,
      Effect.catchCause((cause) =>
        Effect.logDebug(
          "K3 relay session ended",
          frame.kind === "peer" ? { kind: frame.kind } : { kind: frame.kind, cause },
        ),
      ),
    );

  /** リレーが受けた Webhook を 1 つ、data ソケットで受け取って配達し、返事を返す。 */
  const serveHook = (endpoint: RelayEndpoints, sessionId: string, token: string) =>
    Effect.scoped(
      Effect.gen(function* () {
        const socket = yield* openRelayWebSocket(
          `${endpoint.ws}/v1/host/data/${sessionId}?t=${token}`,
          { maxPayload: HOOK_SOCKET_MAX_PAYLOAD },
        );
        yield* serveHookSocket(socket, webhookDelivery.deliver);
      }),
    ).pipe(
      Effect.timeout(HOOK_SESSION_TIMEOUT),
      Effect.catchCause((cause) => Effect.logDebug("K3 relay webhook delivery ended", { cause })),
    );

  /** 外部 MCP クライアントの HTTP/SSE 要求を data ソケット経由で処理して返す。 */
  const serveMcp = (endpoint: RelayEndpoints, sessionId: string, token: string, baseUrl: string) =>
    Effect.scoped(
      Effect.gen(function* () {
        const socket = yield* openRelayWebSocket(
          `${endpoint.ws}/v1/host/data/${sessionId}?t=${token}`,
          { maxPayload: MCP_SOCKET_MAX_PAYLOAD },
        );
        yield* serveMcpSocket({ socket, mcpBaseUrl: baseUrl, relay: relayRouter });
      }),
    ).pipe(
      Effect.timeout(MCP_SESSION_TIMEOUT),
      Effect.catchCause((cause) => Effect.logDebug("K3 relay MCP delivery ended", { cause })),
    );

  // ── Control connection ─────────────────────────────────────────────────────

  const connectOnce = (
    endpoint: RelayEndpoints,
    seed: Uint8Array,
    hostId: string,
    relaySettings: K3RelaySettings,
    pairingScope: Scope.Scope,
    pairingSessions: { active: number },
    onReady: Effect.Effect<void>,
  ) =>
    Effect.scoped(
      Effect.gen(function* () {
        if (!(yield* isRegistered(directory, endpoint, hostId))) {
          yield* registerHost(endpoint, seed).pipe(
            Effect.provideService(HttpClient.HttpClient, http),
            Effect.tapError((cause) =>
              Effect.logDebug("Relay host registration failed", { cause }),
            ),
            Effect.mapError(() => new RelayControlError({ error: "registration-failed" })),
          );
          yield* recordRegistration(
            directory,
            endpoint,
            hostId,
            yield* Clock.currentTimeMillis,
          ).pipe(
            Effect.tapError((cause) =>
              Effect.logDebug("Relay registration persistence failed", { cause }),
            ),
            Effect.mapError(() => new RelayControlError({ error: "registration-failed" })),
          );
        }
        yield* setConnection({ registered: true });
        const socket = yield* openRelayWebSocket(`${endpoint.ws}/v1/host/control`, {
          maxPayload: RELAY_MAX_PAYLOAD,
        });
        const reader = yield* socket.reader;
        const writer = yield* socket.writer;
        const queued: Array<string | Uint8Array> = [];
        const nextMessage = Effect.gen(function* () {
          if (queued.length === 0) queued.push(...(yield* reader.pull));
          const frame = queued.shift();
          const value = typeof frame === "string" ? parseJson(frame) : undefined;
          return typeof value === "object" && value !== null
            ? (value as Record<string, unknown>)
            : {};
        });
        const challenge = yield* nextMessage.pipe(Effect.timeout(CONTROL_READY_TIMEOUT));
        const nonce = decodeBase64url(challenge.nonce, 32);
        if (challenge.type !== "nonce" || nonce === null) {
          return yield* new RelayControlError({ error: "network" });
        }
        const sig = signWithHostSeed(seed, relaySigningInput(LABEL_HOST_CONTROL, hostId, nonce));
        yield* writer.write(encodeFrame({ type: "auth", hostId, sig: encodeBase64url(sig) }));
        const ready = yield* nextMessage.pipe(Effect.timeout(CONTROL_READY_TIMEOUT));
        if (ready.type !== "ready") return yield* new RelayControlError({ error: "unauthorized" });
        controlGeneration += 1;
        controlWriter = (frame) => writer.write(encodeFrame(frame));
        hooksSupported = undefined;
        hooksOpen = false;
        mcpSupported = undefined;
        mcpOpen = false;
        hostLabelSupported = undefined;
        lastSentHostLabel = undefined;
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            controlGeneration += 1;
            controlWriter = undefined;
            hooksOpen = false;
            mcpOpen = false;
            hostLabelSupported = undefined;
            lastSentHostLabel = undefined;
          }).pipe(Effect.andThen(stopHookProbe), Effect.andThen(stopMcpProbe)),
        );
        yield* onReady;
        yield* grantOutbox.flush(controlWriter);
        yield* setConnection({ status: "connected", error: null });
        let activeClientSessions = 0;
        const controlScope = yield* Effect.scope;
        let activeHookSessions = 0;
        let activeMcpSessions = 0;
        const MAX_CONCURRENT_CLIENT_SESSIONS = 64;
        const MAX_CONCURRENT_PAIRING_SESSIONS = 8;
        const MAX_CONCURRENT_HOOK_SESSIONS = 16;
        const MAX_CONCURRENT_MCP_SESSIONS = 16;
        yield* syncRelayWindow;
        yield* syncHooks;
        yield* syncMcp;
        yield* Effect.forkScoped(syncHostLabel);
        while (true) {
          const message = yield* nextMessage;
          if (message.type !== "session-open") continue;
          const { sessionId, token, kind } = message;
          if (kind === "hook") {
            if (
              hooksOpen &&
              activeHookSessions < MAX_CONCURRENT_HOOK_SESSIONS &&
              typeof sessionId === "string" &&
              typeof token === "string" &&
              SESSION_ID_PATTERN.test(sessionId) &&
              DATA_TOKEN_PATTERN.test(token)
            ) {
              activeHookSessions += 1;
              yield* Effect.forkScoped(
                serveHook(endpoint, sessionId, token).pipe(
                  Effect.ensuring(
                    Effect.sync(() => {
                      activeHookSessions -= 1;
                    }),
                  ),
                ),
              );
            }
            continue;
          }
          if (kind === "mcp") {
            if (
              mcpOpen &&
              mcpBaseUrl !== null &&
              activeMcpSessions < MAX_CONCURRENT_MCP_SESSIONS &&
              typeof sessionId === "string" &&
              typeof token === "string" &&
              SESSION_ID_PATTERN.test(sessionId) &&
              DATA_TOKEN_PATTERN.test(token)
            ) {
              activeMcpSessions += 1;
              const baseUrl = mcpBaseUrl;
              let fiber: Fiber.Fiber<void> | undefined;
              fiber = yield* Effect.forkScoped(
                serveMcp(endpoint, sessionId, token, baseUrl).pipe(
                  Effect.ensuring(
                    Effect.sync(() => {
                      activeMcpSessions -= 1;
                      if (fiber !== undefined) activeMcpFibers.delete(fiber);
                    }),
                  ),
                ),
              );
              activeMcpFibers.add(fiber);
            }
            continue;
          }
          if (
            typeof sessionId !== "string" ||
            typeof token !== "string" ||
            (kind !== "peer" && kind !== "client" && kind !== "pairing" && kind !== "account") ||
            !SESSION_ID_PATTERN.test(sessionId) ||
            !DATA_TOKEN_PATTERN.test(token)
          ) {
            continue;
          }
          const isPairingKind = kind === "pairing" || kind === "account";
          if (
            (isPairingKind && pairingSessions.active >= MAX_CONCURRENT_PAIRING_SESSIONS) ||
            (!isPairingKind && activeClientSessions >= MAX_CONCURRENT_CLIENT_SESSIONS)
          ) {
            yield* Effect.logWarning("Skipping relay session-open over concurrency limit", {
              kind,
              sessionId,
            });
            continue;
          }
          // A spliced pairing/account socket no longer needs control. Keep it only for these settings.
          const targetScope = isPairingKind ? pairingScope : controlScope;
          const sessionScope = yield* Effect.uninterruptible(
            Effect.gen(function* () {
              const scope = yield* Scope.fork(targetScope);
              if (isPairingKind) pairingSessions.active += 1;
              else activeClientSessions += 1;
              yield* Scope.addFinalizer(
                scope,
                Effect.sync(() => {
                  if (isPairingKind) pairingSessions.active -= 1;
                  else activeClientSessions -= 1;
                }),
              );
              return scope;
            }),
          );
          yield* Effect.forkIn(
            serveSession(endpoint, { sessionId, token, kind }, seed, hostId, relaySettings).pipe(
              Effect.ensuring(Scope.close(sessionScope, Exit.void)),
            ),
            targetScope,
          );
        }
      }),
    ).pipe(
      Effect.catch((error) => {
        if (isRelayControlError(error)) return Effect.fail(error);
        const code = closeCodeOf(error);
        if (code === CLOSE_UNAUTHORIZED) {
          // The relay no longer knows this host (a reset database): register again next time.
          return forgetRegistration(directory).pipe(
            Effect.andThen(Effect.fail(new RelayControlError({ error: "unauthorized" }))),
          );
        }
        return Effect.fail(
          new RelayControlError({ error: code === CLOSE_BLOCKED ? "blocked" : "network" }),
        );
      }),
    );

  /** Keeps the control connection up for one settings value, with backoff and jitter. */
  const superviseConnection = Effect.fn("RelayConnector.superviseConnection")(function* (
    relaySettings: K3RelaySettings,
  ) {
    const resolved = relayEndpoints(relaySettings.url);
    endpoints = resolved ?? undefined;
    if (resolved === null) {
      return yield* setConnection({ status: "error", error: "invalid-url" });
    }
    const keys = yield* Effect.result(hostKeys);
    if (keys._tag === "Failure") {
      return yield* setConnection({ status: "error", error: "identity-unavailable" });
    }
    const { seed, hostId } = keys.success;
    const pairingScope = yield* Effect.scope;
    // Spliced pairing/account data sockets survive control reconnects, so their limit lives here too.
    const pairingSessions = { active: 0 };
    let attempt = 0;
    while (true) {
      yield* setConnection({ status: "connecting", hostId });
      const exit = yield* Effect.exit(
        connectOnce(
          resolved,
          seed,
          hostId,
          relaySettings,
          pairingScope,
          pairingSessions,
          Effect.sync(() => {
            attempt = 0;
          }),
        ),
      );
      const error =
        Exit.isFailure(exit) && Option.isSome(Exit.findErrorOption(exit))
          ? Option.getOrThrow(Exit.findErrorOption(exit)).error
          : "network";
      yield* setConnection({
        status: error === "network" ? "disconnected" : "error",
        error,
        ...(error === "registration-failed" || error === "unauthorized"
          ? { registered: false }
          : {}),
      });
      const ceiling = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** attempt);
      attempt = Math.min(attempt + 1, 16);
      yield* Effect.sleep(yield* Random.nextIntBetween(ceiling / 2, ceiling));
    }
  }, Effect.scoped);

  let running: Fiber.Fiber<void> | undefined;
  let appliedKey: string | undefined;
  const applySettings = Effect.fn("RelayConnector.applySettings")(function* (
    settings: ServerSettings,
  ) {
    // 通知、Webhook、外部 MCP の切り替えで、接続とセッションを落とさない。
    const {
      notifications: _notifications,
      webhooks: _webhooks,
      mcp: _mcp,
      ...connectionSettings
    } = settings.relay;
    const key = encodeFrame(connectionSettings);
    if (key === appliedKey) {
      yield* syncHooks;
      yield* syncMcp;
      yield* Effect.forkIn(syncHostLabel, layerScope);
      return;
    }
    appliedKey = key;
    // 別のリレーへの URL は、つなぎ直して確かめるまで出さない。
    hooksOpen = false;
    yield* setHookBaseUrl(null);
    mcpOpen = false;
    mcpBaseUrl = null;
    // Tell connected devices why before their sockets go with the connection.
    const live = [...sessions.values()];
    for (const session of live) yield* session.close("host-policy");
    if (running !== undefined) yield* Fiber.interrupt(running);
    running = undefined;
    yield* resetAccountPairingOnStop;
    if (!policyAllowed || !settings.relay.enabled) {
      return yield* setConnection({
        status: "disabled",
        error: policyAllowed ? null : "policy-disallowed",
      });
    }
    yield* publish;
    running = yield* Effect.forkIn(withServices(superviseConnection(settings.relay)), layerScope);
  });

  // The approval policy and host label live with the account; keep both synced with relay state.
  yield* account.changes.pipe(
    Stream.drop(1),
    Stream.runForEach(() =>
      syncAccountPairingOnAccountChange.pipe(
        Effect.andThen(publish),
        Effect.andThen(Effect.forkIn(syncHostLabel, layerScope)),
        Effect.asVoid,
      ),
    ),
    Effect.forkIn(layerScope),
  );
  const settingsChanges = yield* settingsService.subscribeChanges;
  // A standby server (during an update) shares this host key; connecting would evict the
  // active server's control socket, so the relay waits for activation.
  yield* ServerActivation.forkParked(
    Effect.gen(function* () {
      yield* applySettings(yield* currentSettings);
      yield* settingsChanges.pipe(Stream.runForEach(applySettings));
    }),
  );
  yield* Scope.addFinalizer(
    layerScope,
    Effect.suspend(() => (running === undefined ? Effect.void : Fiber.interrupt(running))),
  );

  // ── Ledger operations ──────────────────────────────────────────────────────

  const revokeDevice = Effect.fn("RelayConnector.revokeDevice")(function* (deviceId: string) {
    if (!policyAllowed) return yield* relayError("policy-disallowed");
    const now = yield* Clock.currentTimeMillis;
    const device = yield* ledger
      .revoke(deviceId, now)
      .pipe(
        Effect.mapError((error) =>
          error._tag === "DeviceLedgerError"
            ? relayError("unknown-device")
            : relayError("internal"),
        ),
      );
    const keys = yield* hostKeys.pipe(Effect.mapError(() => relayError("internal")));
    const revocation = yield* signRevocation({ hostIdentitySeed: keys.seed, deviceId, now }).pipe(
      Effect.mapError(() => relayError("internal")),
    );
    yield* pairingLock.withPermit(
      Effect.andThen(
        Effect.sync(() => {
          completedAccountClaims.delete(deviceId);
        }),
        cancelIntroductionIf(
          (state) => isIntroductionLive(state) && state.introducerDeviceId === deviceId,
        ),
      ),
    );
    yield* grantOutbox.drop(deviceId);
    yield* forgetRelayHandlesOf(deviceId);
    yield* notifier
      .unregister(deviceId)
      .pipe(
        Effect.catch((error) =>
          Effect.logWarning("失効端末の通知設定を保存できませんでした", error),
        ),
      );
    yield* sendRevocation(keys.hostId, revocation);
    yield* auth.revokeRelayDevice(deviceId).pipe(Effect.mapError(() => relayError("internal")));
    // Closing a session removes it from the map, so take the list first.
    const live = [...sessions.values()].filter((session) => session.deviceId === deviceId);
    for (const session of live) yield* session.close("revoked");
    yield* publish;
    return toDevice(device, sessions.values(), yield* notifier.registeredDeviceIds);
  });

  const renameDevice = Effect.fn("RelayConnector.renameDevice")(function* (
    deviceId: string,
    name: string,
  ) {
    const device = yield* ledger
      .rename(deviceId, name)
      .pipe(
        Effect.mapError((error) =>
          error._tag === "DeviceLedgerError"
            ? relayError(error.reason === "invalid-name" ? "invalid-name" : "unknown-device")
            : relayError("internal"),
        ),
      );
    yield* publish;
    return toDevice(device, sessions.values(), yield* notifier.registeredDeviceIds);
  });

  const setDevicePermissions = Effect.fn("RelayConnector.setDevicePermissions")(function* (
    deviceId: string,
    invite: boolean,
  ) {
    if (!policyAllowed) return yield* relayError("policy-disallowed");
    const device = yield* ledger
      .setPermissions(deviceId, invite ? ["devices:invite"] : [])
      .pipe(
        Effect.mapError((error) =>
          error._tag === "DeviceLedgerError"
            ? relayError(
                error.reason === "introduced-device" ? "introduced-device" : "unknown-device",
              )
            : relayError("internal"),
        ),
      );
    if (!invite) {
      yield* pairingLock.withPermit(
        cancelIntroductionIf(
          (state) => isIntroductionLive(state) && state.introducerDeviceId === deviceId,
        ),
      );
    }
    yield* publish;
    return toDevice(device, sessions.values(), yield* notifier.registeredDeviceIds);
  });

  const forgetSessionDevice = Effect.fn("RelayConnector.forgetSessionDevice")(function* (session: {
    readonly subject: string;
    readonly relayDeviceId: string | undefined;
  }) {
    const deviceId = EnvironmentAuth.relayPairedDeviceIdOf(session.subject);
    if (
      deviceId === undefined ||
      (session.relayDeviceId !== undefined && session.relayDeviceId !== deviceId)
    ) {
      return yield* relayError("not-a-relay-device");
    }
    yield* revokeDevice(deviceId);
  });

  // ゲスト共有に、リレーの経路・grant の登録・取り消しの口を貸す。ゲストの経路は
  // ネットワークからの接続にあたるので、「すべての経路を許す」設定のときだけ出す。
  yield* guestShares.attachRelay({
    route: Effect.gen(function* () {
      const view = yield* Ref.get(connection);
      const settings = yield* currentSettings;
      if (!policyAllowed || view.status !== "connected") return null;
      if (settings.remoteTransportPolicy !== "any") return "transport-policy" as const;
      const keys = yield* hostKeys;
      return { hostId: keys.hostId, relayUrl: settings.relay.url, hostIdentityKey: keys.publicKey };
    }).pipe(Effect.orElseSucceed(() => null)),
    registerGuest: Effect.fn("RelayConnector.registerGuest")(
      function* ({
        publicKey,
        expiresAt,
      }: {
        readonly publicKey: Uint8Array;
        readonly expiresAt: number;
      }) {
        const now = yield* Clock.currentTimeMillis;
        const keys = yield* hostKeys;
        const grant = yield* withServices(
          issueGrant({
            hostIdentitySeed: keys.seed,
            alg: "ed25519",
            devicePublicKey: publicKey,
            now,
            ttlMs: Math.floor(expiresAt - now),
          }),
        );
        yield* sendGrantRegistration(grant.deviceId, grantRegisterFrame(grant, publicKey));
        return grant;
      },
      Effect.orElseSucceed(() => null),
    ),
    revokeGuest: Effect.fn("RelayConnector.revokeGuest")(
      function* (deviceId: string) {
        yield* grantOutbox.drop(deviceId);
        const keys = yield* hostKeys;
        const now = yield* Clock.currentTimeMillis;
        const revocation = yield* signRevocation({ hostIdentitySeed: keys.seed, deviceId, now });
        yield* sendRevocation(keys.hostId, revocation);
        const live = [...guestSessions.values()].filter((session) => session.deviceId === deviceId);
        for (const session of live) yield* session.close("revoked");
      },
      (effect) => Effect.ignore(effect),
    ),
  });

  return RelayConnector.of({
    state: SubscriptionRef.get(output),
    changes: SubscriptionRef.changes(output),
    createPairingOffer,
    cancelPairing: cancelPairingWindow,
    approvePairing: approveDevice,
    rejectPairing: rejectPendingPairing,
    revokeDevice,
    renameDevice,
    setDevicePermissions,
    forgetSessionDevice,
  });
});

export const layer = Layer.effect(RelayConnector, make).pipe(
  // One account service, shared with the RPC handlers that sign the host in.
  Layer.provideMerge(RelayAccount.layer),
  // One notifier, shared with the watcher that turns thread events into notifications.
  Layer.provideMerge(RelayNotifier.layer),
  Layer.provide(RelayDeviceLedger.layer),
  Layer.provide(layerE2eeCrypto),
);
