import * as NodeCrypto from "node:crypto";
import * as NodeEvents from "node:events";
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
import type * as NodeStream from "node:stream";

import { WebSocket, WebSocketServer, type RawData } from "ws";

import {
  ACCOUNT_LABELS,
  ACCOUNT_RENEW_PATH,
  AccountHttpError,
  AccountService,
  bindSigningInput,
} from "./account.ts";
import { base64url, decodeBase64url } from "./bytes.ts";
import { publicLimits, type RelayConfig } from "./config.ts";
import {
  LABELS,
  deviceIdOf,
  hostIdOf,
  isDeviceAlg,
  isId,
  keyLength,
  parseGrant,
  revokeSigningInput,
  signatureLength,
  signingInput,
  verifyGrantSignature,
  verifySignature,
  type DeviceAlg,
  type Grant,
} from "./crypto.ts";
import { createAlertNotifier } from "./alerts.ts";
import { FairScheduler } from "./fair.ts";
import { K3_FAVICON_ICO, K3_FAVICON_PNG, K3_FAVICON_SVG } from "./favicon.ts";
import {
  ByteWindow,
  HOOK_FRAME_HEADER_MAX_BYTES,
  HOOK_METHODS,
  HOOK_PATH,
  HOOK_RESPONSE_BODY_MAX_BYTES,
  HOOK_SALT_BYTES,
  HookRegistry,
  KeyedSlots,
  encodeHookFrame,
  forwardedHookHeaders,
  hookIngressKey,
  hookUrlKey,
  parseHookResponse,
  type HookResponseHeader,
  type HookResult,
} from "./hooks.ts";
import {
  MCP_FRAME_HEADER_MAX_BYTES,
  MCP_FRAME_RESPONSE_CHUNK,
  MCP_FRAME_RESPONSE_END,
  MCP_FRAME_RESPONSE_HEAD,
  MCP_METHODS,
  MCP_RESPONSE_CHUNK_MAX_BYTES,
  MCP_SALT_BYTES,
  encodeMcpRequestFrame,
  mcpIngressKey,
  parseMcpIngressRoute,
  parseMcpResponseChunkFrame,
  parseMcpResponseHeadFrame,
  type McpResult,
  type ParsedMcpIngressRoute,
} from "./mcp.ts";
import { SelfPing } from "./keepalive.ts";
import { ExpiringSet, PreAuthLimiter, SlidingWindow, ipKey } from "./limits.ts";
import { Metrics, type AccountEndSource, type DisconnectReason } from "./metrics.ts";
import {
  checkSolution,
  issueChallenge,
  registrationSigningInput,
  type ChallengeCheck,
} from "./pow.ts";
import { PushGateway, createPushGateway, isPushPlatform, isPushToken } from "./push.ts";
import { BufferBudget, Splice, type EarlyMessage } from "./splice.ts";
import { RelayStore, SCHEMA_HASH } from "./store.ts";
import { HostThrottle } from "./throttle.ts";
import { TrafficGuard, type HostPolicy } from "./traffic.ts";
import { UsageMeter } from "./usage.ts";

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const MAX_BODY_BYTES = 8 * 1024;
const MAX_EARLY_BYTES = 64 * 1024;
const GRANT_FUTURE_SKEW_MS = 5 * MINUTE_MS;
const REVOKE_SKEW_MS = 5 * MINUTE_MS;
const NONCE_BYTES = 32;
const HOST_ID_PATH = /^\/v1\/client\/([a-z2-7]{32})$/u;
const STATUS_PATH = /^\/v1\/client\/([a-z2-7]{32})\/status$/u;
const PUSH_PATH = /^\/v1\/client\/([a-z2-7]{32})\/push(\/remove)?$/u;
const DATA_PATH = /^\/v1\/host\/data\/([0-9a-f]{32})$/u;
const ACCOUNT_OAUTH_PATH = /^\/v1\/account\/oauth\/([a-z]{1,16})\/(start|callback)$/u;
const ACCOUNT_API_PATHS: Readonly<Record<string, ReadonlyArray<string>>> = {
  "/v1/account/device/leave": [],
  "/v1/account/hosts": [],
  "/v1/account/hosts/add": [],
  "/v1/account/hosts/remove": ["hostId"],
  "/v1/account/hosts/token": ["hostId", "dalg", "dk", "dsig"],
  "/v1/account/host-requests": [],
  "/v1/account/host-requests/approve": ["requestId", "hk"],
  "/v1/account/host-requests/reject": ["requestId"],
  "/v1/account/delete": [],
  [ACCOUNT_RENEW_PATH]: [],
};
const CLIENT_NONCE = /^[A-Za-z0-9_-]{16,64}$/u;

// WebSocket close codes the relay itself sends (4xxx is application space).
export const CLOSE = {
  badRequest: 4400,
  unauthorized: 4401,
  revoked: 4403,
  hostOffline: 4404,
  timeout: 4408,
  replaced: 4409,
  grantExpired: 4410,
  blocked: 4423,
  limit: 4429,
} as const;

const UNAUTHORIZED_BODY = JSON.stringify({ error: "unauthorized" });

// A stand-in key so a request for an unknown host costs the same signature checks as a known one.
const DUMMY_HK = NodeCrypto.generateKeyPairSync("ed25519")
  .publicKey.export({ type: "spki", format: "der" })
  .subarray(-32);

export interface Logger {
  info(event: string, fields?: Readonly<Record<string, string | number | boolean>>): void;
  error(event: string, fields?: Readonly<Record<string, string | number | boolean>>): void;
}

export const stdoutLogger: Logger = {
  info: (event, fields) =>
    process.stdout.write(`${JSON.stringify({ level: "info", event, ...fields })}\n`),
  error: (event, fields) =>
    process.stderr.write(`${JSON.stringify({ level: "error", event, ...fields })}\n`),
};

export interface RelayOptions {
  readonly config: RelayConfig;
  readonly logger?: Logger;
  readonly now?: () => number;
  /** For the alarm webhook. Tests pass their own. */
  readonly fetch?: typeof fetch;
}

export interface Relay {
  readonly events: NodeEvents.EventEmitter;
  readonly metrics: Metrics;
  readonly store: RelayStore;
  /** Re-reads the blocklist now, and cuts off hosts that were blocked since the last read. */
  syncBlocked(): void;
  listen(): Promise<number>;
  close(): Promise<void>;
}

interface Control {
  readonly hostId: string;
  readonly ws: WebSocket;
  accounted: boolean;
  messages: SlidingWindow;
  /** メモリ内のみ保持する表示名。DB・ログ・メトリクスには一切出さない。 */
  hostName: string | null;
}

interface Session {
  readonly openedAt: number;
  readonly id: string;
  readonly hostId: string;
  readonly kind: "client" | "pairing" | "account" | "peer";
  readonly peer?: { readonly owner: string; readonly source: string };
  readonly deviceId: string | null;
  readonly token: Buffer;
  tokenSpent: boolean;
  readonly tokenExpiresAt: number;
  readonly client: WebSocket;
  readonly early: EarlyMessage[];
  earlyBytes: number;
  hostWs: WebSocket | null;
  splice: Splice | null;
  ended: boolean;
  setupTimer: NodeJS.Timeout | null;
  lifetimeTimer: NodeJS.Timeout | null;
}

/** Webhook の 1 回の配達。本文を持つのは、ホストの data が張られて渡すまでの間だけ。 */
interface HookSession {
  readonly id: string;
  readonly hostId: string;
  readonly token: Buffer;
  tokenSpent: boolean;
  readonly tokenExpiresAt: number;
  readonly frame: Buffer;
  ws: WebSocket | null;
  ended: boolean;
  settle: (outcome: HookDelivery) => void;
}

/** 時間切れがこの回数続いたホストは、同時数を 1 にする。正しく返せば戻す。 */
const HOOK_SLOW_STRIKES = 2;
/** 時間切れの記録を忘れるまでの時間。返事のないまま送られなくなったホストを、いつまでも抑えない。 */
const HOOK_SLOW_FORGET_MS = 10 * MINUTE_MS;

type HookBodyRead =
  | { readonly kind: "ok"; readonly size: number; readonly body: Buffer }
  | { readonly kind: "too-large" | "over-budget" | "slow" | "aborted"; readonly size: number };

type HookDelivery =
  | { readonly kind: "answer"; readonly header: HookResponseHeader; readonly body: Buffer }
  | { readonly kind: "offline" | "timeout" | "error" | "gone" };

/** 外部 MCP（`/mcp` + OAuth）の 1 回のやり取り。ヘッダーと本文チャンクを順次流す。 */
interface McpSession {
  readonly id: string;
  readonly hostId: string;
  readonly key: string;
  readonly token: Buffer;
  tokenSpent: boolean;
  readonly tokenExpiresAt: number;
  readonly frame: Buffer;
  ws: WebSocket | null;
  ended: boolean;
  headSent: boolean;
  draining: boolean;
  bytesOut: number;
  touchIdle: () => void;
  onFrame: (ws: WebSocket, frame: Buffer) => void;
  settle: (outcome: McpDelivery) => void;
}

type McpDelivery =
  | { readonly kind: "delivered"; readonly bytesOut: number }
  | { readonly kind: "offline" | "timeout" | "error" | "gone"; readonly bytesOut: number };

interface PairingState {
  expiresAt: number;
  attempts: number[];
  active: number;
}

type DeviceCheck =
  | { readonly kind: "unauthorized" }
  | { readonly kind: "revoked"; readonly deviceId: string }
  | { readonly kind: "expired"; readonly deviceId: string }
  | { readonly kind: "ok"; readonly deviceId: string; readonly grant: Grant };

interface Liveness {
  alive: boolean;
  readonly onTimeout: () => void;
}

class HttpError extends Error {
  readonly status: number;
  readonly body: string;

  constructor(status: number, body: string) {
    super(body);
    this.status = status;
    this.body = body;
  }
}

/**
 * `ws` takes `maxPayload` once, per server. The relay starts at the small pre-auth value and
 * raises it for a socket once it has authenticated. If `ws` ever changes this internal, the
 * socket is dropped instead of silently keeping the wrong limit (a test covers it).
 */
function setMaxPayload(ws: WebSocket, bytes: number): boolean {
  const receiver = (ws as unknown as { _receiver?: { _maxPayload?: unknown } })._receiver;
  if (!receiver || typeof receiver._maxPayload !== "number") {
    ws.terminate();
    return false;
  }
  receiver._maxPayload = bytes;
  return true;
}

function rejectUpgrade(socket: NodeStream.Duplex, status: number, text: string): void {
  socket.write(
    `HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\nCache-Control: no-store\r\n\r\n`,
  );
  socket.destroy();
}

function sendJson(res: NodeHttp.ServerResponse, status: number, body: string): void {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
}

/**
 * ブラウザ（K3 Code のデスクトップ画面、Web、モバイルの WebView）が relay のアカウント API を
 * 直接呼ぶため、CORS を許可する。認証は Cookie ではなく署名付きの本文・ヘッダーで行うので、
 * 資格情報つきの要求は許可せず、オリジンは固定しない（デスクトップは k3code://app から呼ぶ）。
 */
function applyCors(req: NodeHttp.IncomingMessage, res: NodeHttp.ServerResponse): void {
  const requested = req.headers["access-control-request-headers"];
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    typeof requested === "string" && requested.length > 0 && requested.length <= 512
      ? requested
      : "Content-Type, Authorization",
  );
  res.setHeader("Access-Control-Max-Age", "600");
  res.setHeader("Vary", "Access-Control-Request-Headers");
}

function isCorsPath(path: string): boolean {
  return path === "/health" || path === "/.well-known/k3-relay" || path.startsWith("/v1/");
}

function sendIcon(
  res: NodeHttp.ServerResponse,
  contentType: string,
  body: Buffer,
  isHead: boolean,
  extraHeaders?: Record<string, string>,
): void {
  res.writeHead(200, {
    "Content-Type": contentType,
    "Content-Length": body.byteLength,
    "Cache-Control": "public, max-age=86400",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  });
  if (isHead) {
    res.end();
    return;
  }
  res.end(body);
}

function sanitizeHostLabel(value: string | null): string | null {
  if (value === null) return null;
  const trimmed = value.replace(/[\u0000-\u001f\u007f]/gu, "").trim();
  return trimmed.length === 0 ? null : trimmed.slice(0, 64);
}

function parseJsonObject(data: Buffer | string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(typeof data === "string" ? data : data.toString("utf8"));
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function hasExactKeys(record: Record<string, unknown>, keys: ReadonlyArray<string>): boolean {
  const actual = Object.keys(record).sort();
  const expected = keys.toSorted();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

const isMessageText = (data: RawData, isBinary: boolean): Buffer | null =>
  isBinary || !Buffer.isBuffer(data) ? null : data;

export function createRelay(options: RelayOptions): Relay {
  return new RelayServer(options);
}

class RelayServer implements Relay {
  readonly events = new NodeEvents.EventEmitter();
  readonly store: RelayStore;
  readonly metrics: Metrics;
  readonly #config: RelayConfig;
  readonly #logger: Logger;
  readonly #now: () => number;
  readonly #http: NodeHttp.Server;
  readonly #wss: WebSocketServer;
  readonly #controls = new Map<string, Control>();
  readonly #sessions = new Map<string, Session>();
  readonly #hostSessions = new Map<string, Set<Session>>();
  readonly #deviceSessions = new Map<string, number>();
  readonly #pairing = new Map<string, PairingState>();
  readonly #liveness = new Map<WebSocket, Liveness>();
  readonly #preAuth: PreAuthLimiter;
  readonly #statusLimit: SlidingWindow;
  readonly #registrationsByIp: SlidingWindow;
  readonly #recentRegistrations: SlidingWindow;
  readonly #statusNonces: ExpiringSet;
  readonly #powUsed: ExpiringSet;
  readonly #powSecret: Buffer;
  #blocked: ReadonlySet<string>;
  readonly #policies = new Map<string, HostPolicy & { baseWeight: number; until: number }>();
  readonly #traffic: TrafficGuard;
  readonly #throttle: HostThrottle;
  readonly #selfPing: SelfPing | null;
  readonly #usage: UsageMeter;
  readonly #scheduler: FairScheduler;
  readonly #budget: BufferBudget;
  readonly #timers: NodeJS.Timeout[] = [];
  readonly #sockets = new Set<NodeNet.Socket>();
  readonly #webSockets = new Set<WebSocket>();
  /** Null when no sign-in provider is configured: every account route answers 404 then. */
  readonly #accounts: AccountService | null;
  readonly #accountAdmissions: SlidingWindow;
  readonly #push: PushGateway;
  readonly #pushPerHost: SlidingWindow;
  readonly #pushPerDevice: SlidingWindow;
  readonly #pushRegistrations: SlidingWindow;
  readonly #pushNonces: ExpiringSet;
  readonly #hooks = new HookRegistry();
  readonly #hookSessions = new Map<string, HookSession>();
  readonly #hookSlots: KeyedSlots;
  readonly #hookHostSlots: KeyedSlots;
  readonly #hookIpSlots: KeyedSlots;
  readonly #hookPerUrl: SlidingWindow;
  readonly #hookPerKey: SlidingWindow;
  readonly #hookOverall: SlidingWindow;
  readonly #hookHostBytes: ByteWindow;
  readonly #hookOverallBytes: ByteWindow;
  readonly #hookIpBytes: ByteWindow;
  readonly #hookPerIp: SlidingWindow;
  readonly #hookMisses: SlidingWindow;
  /** ホストごとの、続けて時間切れになった回数と、最後の時刻。 */
  readonly #hookStrikes = new Map<string, { count: number; at: number }>();
  readonly #mcp = new HookRegistry();
  readonly #mcpSessions = new Map<string, McpSession>();
  readonly #mcpSlots: KeyedSlots;
  readonly #mcpHostSlots: KeyedSlots;
  readonly #mcpIpSlots: KeyedSlots;
  readonly #mcpPerKey: SlidingWindow;
  readonly #mcpOverall: SlidingWindow;
  readonly #mcpHostBytes: ByteWindow;
  readonly #mcpOverallBytes: ByteWindow;
  readonly #mcpIpBytes: ByteWindow;
  readonly #mcpPerIp: SlidingWindow;
  readonly #mcpMisses: SlidingWindow;
  readonly #mcpStrikes = new Map<string, { count: number; at: number }>();
  #closing = false;

  constructor(options: RelayOptions) {
    this.#config = options.config;
    this.#logger = options.logger ?? stdoutLogger;
    this.#now = options.now ?? (() => Date.now());
    const config = this.#config;
    const now = this.#now;

    this.store = new RelayStore(config.dbPath);
    this.#usage = new UsageMeter(this.store, now);
    this.#budget = new BufferBudget(config.bufferBudgetBytes);
    this.#scheduler = new FairScheduler({
      bytesPerSecond: config.globalBandwidthBytesPerSec,
      burstBytes: config.globalBurstBytes,
      quantumBytes: config.fairQuantumBytes,
      now: () => performance.now(),
      schedule: (callback, delayMs) => {
        const timer = setTimeout(callback, delayMs);
        timer.unref();
        return () => clearTimeout(timer);
      },
    });
    this.#traffic = new TrafficGuard({
      totalBytes: () => this.#usage.totalBytes(),
      now,
      budgetBytes: config.egressBudgetBytes,
      warnFraction: config.egressWarnFraction,
      degradedFraction: config.egressDegradedFraction,
      degradedHostBytesPerSec: config.degradedHostBytesPerSec,
      pressureWeightFactor: config.pressureWeightFactor,
      onAlert: createAlertNotifier({
        logger: this.#logger,
        webhookUrl: config.alertWebhookUrl,
        fetch: options.fetch ?? fetch,
      }),
      onLevelChange: () => this.#policies.clear(),
    });
    this.#throttle = new HostThrottle({
      capFor: (hostId) => this.#policy(hostId).capBytesPerSec,
      now: () => performance.now(),
      schedule: (callback, delayMs) => {
        const timer = setTimeout(callback, delayMs);
        timer.unref();
        return () => clearTimeout(timer);
      },
    });
    this.#selfPing = config.selfPingUrl
      ? new SelfPing({
          url: config.selfPingUrl,
          intervalMs: config.selfPingIntervalMs,
          fetch: options.fetch ?? fetch,
          logger: this.#logger,
        })
      : null;
    this.metrics = new Metrics(
      {
        sessions: () => this.#sessions.size,
        waitingSessions: () => [...this.#sessions.values()].filter((s) => !s.splice).length,
        controls: () => this.#controls.size,
        sockets: () => this.#webSockets.size,
        bufferedBytes: () => this.#budget.used,
        traffic: () => this.#traffic.status(),
        selfPing: () => ({
          enabled: this.#selfPing !== null && config.selfPingIntervalMs > 0,
          ok: this.#selfPing?.ok ?? 0,
          failed: this.#selfPing?.failed ?? 0,
        }),
      },
      now,
    );
    this.#preAuth = new PreAuthLimiter(
      config.preAuthMaxConcurrentPerIp,
      config.preAuthPerMinutePerIp,
      now,
    );
    this.#statusLimit = new SlidingWindow(MINUTE_MS, config.statusPerMinutePerDevice, now);
    this.#registrationsByIp = new SlidingWindow(DAY_MS, config.registrationsPerIpPerDay, now);
    this.#recentRegistrations = new SlidingWindow(MINUTE_MS, Number.MAX_SAFE_INTEGER, now);
    this.#statusNonces = new ExpiringSet(now);
    this.#powUsed = new ExpiringSet(now);
    this.#powSecret = config.powSecret
      ? NodeCrypto.createHash("sha256").update(config.powSecret).digest()
      : NodeCrypto.randomBytes(32);
    this.#blocked = new Set([...config.blockedHosts, ...this.store.blockedHosts()]);
    this.#accounts =
      config.accountProviders.length > 0
        ? new AccountService({
            config,
            store: this.store,
            fetch: options.fetch ?? fetch,
            now,
            onProviderError: (provider, step) =>
              this.#logger.error("account-provider-failed", { provider, step }),
          })
        : null;
    this.#accountAdmissions = new SlidingWindow(
      HOUR_MS,
      config.accountAdmissionsPerHostPerHour,
      now,
    );
    this.#push = createPushGateway(config, {
      now,
      fetch: options.fetch ?? fetch,
      onUpstreamError: (platform, status) =>
        this.#logger.error("push-upstream-failed", { platform, status }),
    });
    this.#pushPerHost = new SlidingWindow(MINUTE_MS, config.pushPerMinutePerHost, now);
    this.#pushPerDevice = new SlidingWindow(MINUTE_MS, config.pushPerMinutePerDevice, now);
    this.#pushRegistrations = new SlidingWindow(
      MINUTE_MS,
      config.pushRegistrationsPerMinutePerDevice,
      now,
    );
    this.#pushNonces = new ExpiringSet(now);
    this.#hookSlots = new KeyedSlots(config.hookMaxConcurrent);
    this.#hookHostSlots = new KeyedSlots(config.hookMaxConcurrentPerHost);
    this.#hookIpSlots = new KeyedSlots(config.hookMaxConcurrentPerIp);
    this.#hookPerUrl = new SlidingWindow(MINUTE_MS, config.hookPerMinutePerUrl, now);
    this.#hookPerKey = new SlidingWindow(MINUTE_MS, config.hookPerMinutePerKey, now);
    this.#hookOverall = new SlidingWindow(MINUTE_MS, config.hookPerMinute, now);
    this.#hookHostBytes = new ByteWindow(MINUTE_MS, config.hookBytesPerMinutePerHost, now);
    this.#hookOverallBytes = new ByteWindow(MINUTE_MS, config.hookBytesPerMinute, now);
    this.#hookIpBytes = new ByteWindow(MINUTE_MS, config.hookBytesPerMinutePerIp, now);
    this.#hookPerIp = new SlidingWindow(MINUTE_MS, config.hookPerMinutePerIp, now);
    this.#hookMisses = new SlidingWindow(MINUTE_MS, config.hookMissesPerMinutePerIp, now);
    this.#mcpSlots = new KeyedSlots(config.mcpMaxConcurrent);
    this.#mcpHostSlots = new KeyedSlots(config.mcpMaxConcurrentPerHost);
    this.#mcpIpSlots = new KeyedSlots(config.mcpMaxConcurrentPerIp);
    this.#mcpPerKey = new SlidingWindow(MINUTE_MS, config.mcpPerMinutePerKey, now);
    this.#mcpOverall = new SlidingWindow(MINUTE_MS, config.mcpPerMinute, now);
    this.#mcpHostBytes = new ByteWindow(MINUTE_MS, config.mcpBytesPerMinutePerHost, now);
    this.#mcpOverallBytes = new ByteWindow(MINUTE_MS, config.mcpBytesPerMinute, now);
    this.#mcpIpBytes = new ByteWindow(MINUTE_MS, config.mcpBytesPerMinutePerIp, now);
    this.#mcpPerIp = new SlidingWindow(MINUTE_MS, config.mcpPerMinutePerIp, now);
    this.#mcpMisses = new SlidingWindow(MINUTE_MS, config.mcpMissesPerMinutePerIp, now);

    this.#wss = new WebSocketServer({
      noServer: true,
      maxPayload: config.preAuthMaxPayload,
      maxFragments: config.maxFragments,
      perMessageDeflate: false,
      clientTracking: false,
    });
    this.#http = NodeHttp.createServer({ maxHeaderSize: 8 * 1024 }, (req, res) =>
      this.#onRequest(req, res),
    );
    this.#http.headersTimeout = 10_000;
    this.#http.requestTimeout = 15_000;
    this.#http.keepAliveTimeout = 5_000;
    this.#http.maxConnections = config.maxControlConnections + config.maxSessions * 2 + 200;
    this.#http.on("upgrade", (req, socket, head) => {
      try {
        this.#onUpgrade(req, socket, head);
      } catch (error) {
        this.#logger.error("upgrade-failed", { code: errorCode(error) });
        socket.destroy();
      }
    });
    this.#http.on("clientError", (_error, socket) => socket.destroy());
    this.#http.on("connection", (socket) => {
      this.#sockets.add(socket);
      socket.on("close", () => this.#sockets.delete(socket));
    });
  }

  async listen(): Promise<number> {
    const config = this.#config;
    await new Promise<void>((resolve, reject) => {
      this.#http.once("error", reject);
      this.#http.listen(config.port, config.host, () => {
        this.#http.off("error", reject);
        resolve();
      });
    });
    this.#every(config.pingIntervalMs, () => this.#heartbeat());
    this.#every(MINUTE_MS, () => this.#sweep());
    this.#every(30_000, () => this.#usage.flush());
    this.#every(HOUR_MS, () => this.#purge());
    this.#every(1_000, () => this.metrics.sample());
    this.#every(config.trafficCheckMs, () => this.#traffic.evaluate());
    this.#every(config.blockedPollMs, () => this.syncBlocked());
    this.#selfPing?.start();
    this.#purge();
    this.#traffic.evaluate();
    const address = this.#http.address();
    this.#logger.info("listening", {
      port: typeof address === "object" && address ? address.port : 0,
    });
    return typeof address === "object" && address ? address.port : 0;
  }

  async close(): Promise<void> {
    if (this.#closing) return;
    this.#closing = true;
    for (const timer of this.#timers) clearInterval(timer);
    this.#scheduler.close();
    this.#throttle.close();
    this.#selfPing?.stop();
    this.#push.close();
    for (const session of this.#sessions.values()) {
      this.#endSession(session, "shutdown", 1001, "shutdown");
    }
    for (const session of this.#hookSessions.values()) session.settle({ kind: "offline" });
    for (const session of this.#mcpSessions.values()) {
      session.settle({ kind: "offline", bytesOut: session.bytesOut });
    }
    for (const ws of this.#webSockets) ws.close(1001, "shutdown");
    const closed = new Promise<void>((resolve) => this.#http.close(() => resolve()));
    this.#http.closeIdleConnections();
    for (const socket of this.#sockets) {
      const timer = setTimeout(() => socket.destroy(), 500);
      timer.unref();
      socket.once("close", () => clearTimeout(timer));
    }
    await closed;
    this.#usage.flush();
    this.store.close();
    this.#logger.info("closed");
  }

  /**
   * The blocklist is the `BLOCKED_HOSTS` setting plus the table that `cli block` writes, so a
   * block reaches a running relay within `blockedPollMs`. Control and data sockets of a newly
   * blocked host are closed at once, and its new connections are refused.
   */
  syncBlocked(): void {
    const next = new Set([...this.#config.blockedHosts, ...this.store.blockedHosts()]);
    const added = [...next].filter((hostId) => !this.#blocked.has(hostId));
    this.#blocked = next;
    for (const hostId of added) this.#cutOff(hostId);
  }

  #cutOff(hostId: string): void {
    this.#closePeerSessions(undefined, hostId);
    this.#closeHooks(hostId, true);
    this.#closeMcp(hostId, true);
    for (const session of this.#hostSessions.get(hostId) ?? []) {
      this.#endSession(session, "blocked", CLOSE.blocked, "blocked");
    }
    const control = this.#controls.get(hostId);
    if (control && !control.accounted) {
      control.accounted = true;
      this.metrics.recordDisconnect("blocked");
      control.ws.close(CLOSE.blocked, "blocked");
    }
  }

  /** A throw inside a socket handler must cost that socket, not the process. */
  #guard(ws: WebSocket, work: () => void): void {
    try {
      work();
    } catch (error) {
      this.#logger.error("handler-failed", { code: errorCode(error) });
      ws.terminate();
    }
  }

  #every(ms: number, work: () => void): void {
    const timer = setInterval(() => {
      try {
        work();
      } catch (error) {
        this.#logger.error("timer-failed", { code: errorCode(error) });
      }
    }, ms);
    timer.unref();
    this.#timers.push(timer);
  }

  #clientKey(req: NodeHttp.IncomingMessage): string {
    let address = req.socket.remoteAddress ?? "";
    if (this.#config.trustProxy) {
      const forwarded = req.headers["x-forwarded-for"];
      const last = (Array.isArray(forwarded) ? forwarded.join(",") : (forwarded ?? ""))
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part !== "")
        .at(-1);
      if (last) address = last;
    }
    return ipKey(address);
  }

  #sweep(): void {
    this.#preAuth.sweep();
    this.#statusLimit.sweep();
    this.#registrationsByIp.sweep();
    this.#recentRegistrations.sweep();
    this.#statusNonces.sweep();
    this.#powUsed.sweep();
    this.#throttle.sweep();
    this.#accounts?.sweep();
    this.#accountAdmissions.sweep();
    this.#pushPerHost.sweep();
    this.#pushPerDevice.sweep();
    this.#pushRegistrations.sweep();
    this.#pushNonces.sweep();
    this.#hookPerUrl.sweep();
    this.#hookPerKey.sweep();
    this.#hookOverall.sweep();
    this.#hookHostBytes.sweep();
    this.#hookOverallBytes.sweep();
    this.#hookIpBytes.sweep();
    this.#hookPerIp.sweep();
    this.#hookMisses.sweep();
    this.#mcpPerKey.sweep();
    this.#mcpOverall.sweep();
    this.#mcpHostBytes.sweep();
    this.#mcpOverallBytes.sweep();
    this.#mcpIpBytes.sweep();
    this.#mcpPerIp.sweep();
    this.#mcpMisses.sweep();
    const strikeCutoff = this.#now() - HOOK_SLOW_FORGET_MS;
    for (const [hostId, strike] of this.#hookStrikes) {
      if (strike.at <= strikeCutoff) this.#hookStrikes.delete(hostId);
    }
    for (const [hostId, strike] of this.#mcpStrikes) {
      if (strike.at <= strikeCutoff) this.#mcpStrikes.delete(hostId);
    }
    const now = this.#now();
    for (const [hostId, state] of this.#pairing) {
      state.attempts = state.attempts.filter((at) => at > now - HOUR_MS);
      if (state.attempts.length === 0 && state.active === 0 && state.expiresAt <= now) {
        this.#pairing.delete(hostId);
      }
    }
    for (const [hostId, entry] of this.#policies)
      if (entry.until <= now) this.#policies.delete(hostId);
  }

  #purge(): void {
    const result = this.store.purge(this.#now(), {
      hostIdleDays: this.#config.hostIdleRetentionDays,
      grantAfterExpiryDays: this.#config.grantRetentionAfterExpiryDays,
      revocationDays: this.#config.revocationRetentionDays,
      inviteAfterUseDays: this.#config.inviteRetentionAfterUseDays,
      pushTargetIdleDays: this.#config.pushTargetIdleDays,
    });
    this.#logger.info("purged", { ...result });
  }

  #heartbeat(): void {
    for (const [ws, liveness] of this.#liveness) {
      if (!liveness.alive) {
        liveness.onTimeout();
        continue;
      }
      liveness.alive = false;
      try {
        ws.ping();
      } catch {
        ws.terminate();
      }
    }
  }

  #track(ws: WebSocket, onTimeout: () => void): void {
    const liveness: Liveness = { alive: true, onTimeout };
    this.#liveness.set(ws, liveness);
    ws.on("pong", () => {
      liveness.alive = true;
    });
    ws.once("close", () => this.#liveness.delete(ws));
  }

  /**
   * How the relay treats a host right now: its weight (age and monthly quota, then squeezed
   * further when the relay as a whole is short of egress) and its ceiling in degraded mode.
   * Kept for 30 seconds, and dropped whenever the traffic level changes.
   */
  #policy(hostId: string): HostPolicy & { baseWeight: number } {
    const now = this.#now();
    const cached = this.#policies.get(hostId);
    if (cached && cached.until > now) return cached;
    const config = this.#config;
    const host = this.store.getHost(hostId);
    let baseWeight = 1;
    if (host && Math.floor(now / DAY_MS) - host.registeredDay < config.newHostAgeDays) {
      baseWeight = config.newHostWeight;
    }
    const overQuota = this.#usage.monthBytes(hostId) > config.monthlyQuotaBytes;
    if (overQuota) baseWeight *= config.overQuotaWeight;
    const policy = {
      ...this.#traffic.policyFor(baseWeight, overQuota),
      baseWeight,
      until: now + 30_000,
    };
    this.#policies.set(hostId, policy);
    return policy;
  }

  #onRequest(req: NodeHttp.IncomingMessage, res: NodeHttp.ServerResponse): void {
    this.#route(req, res).catch((error: unknown) => {
      if (error instanceof HttpError) {
        sendJson(res, error.status, error.body);
        return;
      }
      this.#logger.error("request-failed", { code: errorCode(error) });
      if (!res.headersSent) sendJson(res, 500, JSON.stringify({ error: "internal" }));
      else res.destroy();
    });
  }

  async #route(req: NodeHttp.IncomingMessage, res: NodeHttp.ServerResponse): Promise<void> {
    const path = (req.url ?? "/").split("?")[0] ?? "/";
    const method = req.method ?? "GET";

    if (isCorsPath(path)) {
      applyCors(req, res);
      if (method === "OPTIONS") {
        res.writeHead(204, { "Cache-Control": "no-store", "Content-Length": "0" });
        res.end();
        return;
      }
    }

    if (method === "GET" && path === "/health") {
      if (!this.store.ping()) throw new HttpError(503, JSON.stringify({ ok: false }));
      sendJson(res, 200, JSON.stringify({ ok: true }));
      return;
    }
    if (method === "GET" || method === "HEAD") {
      const isHead = method === "HEAD";
      if (path === "/favicon.ico") {
        sendIcon(res, "image/x-icon", K3_FAVICON_ICO, isHead);
        return;
      }
      if (path === "/favicon-32x32.png" || path === "/apple-touch-icon.png") {
        sendIcon(res, "image/png", K3_FAVICON_PNG, isHead);
        return;
      }
      if (path === "/favicon.svg") {
        sendIcon(res, "image/svg+xml; charset=utf-8", K3_FAVICON_SVG, isHead, {
          "Content-Security-Policy": "default-src 'none'; sandbox",
        });
        return;
      }
    }
    if (method === "GET" && path === "/.well-known/k3-relay") {
      sendJson(
        res,
        200,
        JSON.stringify({
          name: "k3-relay",
          protocol: 1,
          gitCommit: this.#config.gitCommit,
          imageDigest: this.#config.imageDigest,
          schemaHash: SCHEMA_HASH,
          hostLabel: true,
          desktopSignIn: this.#accounts !== null,
          deviceContinuity: this.#accounts !== null,
          limits: publicLimits(this.#config),
          ...(this.#accounts
            ? {
                accounts: {
                  providers: this.#accounts.providerKinds(),
                  issuer: this.#accounts.issuer,
                  key: base64url(this.#accounts.tokens.publicKey),
                },
              }
            : {}),
          ...(this.#push.enabled ? { push: { platforms: this.#push.platforms() } } : {}),
        }),
      );
      return;
    }
    if (method === "GET" && path === "/metrics") {
      if (!this.#isLocalRequest(req))
        throw new HttpError(404, JSON.stringify({ error: "not-found" }));
      sendJson(res, 200, JSON.stringify(this.metrics.snapshot()));
      return;
    }

    const key = this.#clientKey(req);
    if (path.startsWith("/h/") && this.#config.hookIngress) {
      await this.#hookIngress(req, res, method, path, key);
      return;
    }
    const mcpRoute = this.#config.mcpIngress ? parseMcpIngressRoute(path) : null;
    if (mcpRoute !== null) {
      await this.#mcpIngress(req, res, method, mcpRoute, key);
      return;
    }
    if (method === "POST" && path === "/v1/hosts") {
      this.#admitRequest(key);
      await this.#register(req, res, key);
      return;
    }
    if (method === "POST" && path === "/v1/grants/revoke") {
      this.#admitRequest(key);
      await this.#revokeOverHttp(req, res);
      return;
    }
    const status = STATUS_PATH.exec(path);
    if (method === "POST" && status?.[1]) {
      this.#admitRequest(key);
      await this.#status(req, res, status[1]);
      return;
    }
    const push = PUSH_PATH.exec(path);
    if (method === "POST" && push?.[1] && this.#push.enabled) {
      this.#admitRequest(key);
      await this.#pushRegister(req, res, push[1], push[2] !== undefined);
      return;
    }
    if (method === "POST" && path === "/v1/push/send" && this.#push.enabled) {
      this.#admitRequest(key);
      await this.#pushSend(req, res);
      return;
    }
    if (path.startsWith("/v1/account/") && this.#accounts) {
      await this.#accountRoute(this.#accounts, req, res, method, path, key);
      return;
    }
    throw new HttpError(404, JSON.stringify({ error: "not-found" }));
  }

  /**
   * Webhook の受け口（docs/WEBHOOKS.md）。全体・鍵ごと・URL ごとの枠は、鍵が見つかったときだけ
   * 数える（でたらめな鍵で、ほかのホストの枠を使い切らせない）。見つからない要求は IP ごとの
   * 別の枠で数える。パス、トークン、本文、ヘッダー、hostId、IP は、ログにも指標にも出さない。
   */
  async #hookIngress(
    req: NodeHttp.IncomingMessage,
    res: NodeHttp.ServerResponse,
    method: string,
    path: string,
    clientKey: string,
  ): Promise<void> {
    const config = this.#config;
    const declared = Number(req.headers["content-length"] ?? "0");
    // 本文を読まずに返すときは接続を閉じる。閉じないと Node が残りの本文を読み捨てに行く。
    let unread = declared !== 0 || req.headers["transfer-encoding"] !== undefined;
    const reply = (
      result: HookResult,
      status: number,
      error: string,
      headers: Readonly<Record<string, string>> = {},
    ) => {
      this.metrics.recordHook(result);
      res.writeHead(status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        ...(unread ? { Connection: "close" } : {}),
        ...headers,
      });
      res.end(JSON.stringify({ error }));
    };
    const limited = () => {
      this.metrics.rejections += 1;
      reply("rate-limited", 429, "rate-limited", { "Retry-After": "60" });
    };
    const busy = () => {
      this.metrics.rejections += 1;
      reply("busy", 503, "busy", { "Retry-After": "5" });
    };
    const match = HOOK_PATH.exec(path);
    const [, key = "", rawHookId = "", rawToken = ""] = match ?? [];
    if (!match) throw new HttpError(404, JSON.stringify({ error: "not-found" }));
    if (!HOOK_METHODS.has(method)) {
      return reply("bad-request", 405, "method-not-allowed", { Allow: "GET, POST, PUT, PATCH" });
    }
    if (!this.#hookPerIp.tryHit(clientKey)) return limited();
    if (!Number.isFinite(declared) || declared < 0 || declared > config.hookMaxBodyBytes) {
      return reply("too-large", 413, "too-large");
    }
    const hostId = this.#hooks.lookup(key);
    const control = hostId === undefined ? undefined : this.#controls.get(hostId);
    if (
      hostId === undefined ||
      !control ||
      control.ws.readyState !== WebSocket.OPEN ||
      this.#blocked.has(hostId)
    ) {
      if (!this.#hookMisses.tryHit(clientKey)) return limited();
      // 預からない。送り手の再送に任せる。
      return reply("offline", 503, "offline", { "Retry-After": "60" });
    }
    const urlKey = hookUrlKey(key, rawHookId, rawToken);
    // 全体の件数は、通すと決まってから数える（ほかのホストの断られた要求で全体を減らさない）。
    if (
      this.#hookOverall.count("all") >= config.hookPerMinute ||
      this.#hookPerKey.count(key) >= config.hookPerMinutePerKey ||
      this.#hookPerUrl.count(urlKey) >= config.hookPerMinutePerUrl
    ) {
      return limited();
    }
    this.#hookPerKey.tryHit(key);
    this.#hookPerUrl.tryHit(urlKey);
    const baseWeight = this.#policy(hostId).baseWeight;
    if (!this.#traffic.admitsNewSession(baseWeight)) {
      this.metrics.rejections += 1;
      return reply("degraded", 503, "degraded", { "Retry-After": "60" });
    }
    // 重みが 1 未満のホストは、ホストごとのバイト数と同時数を小さくする。招待なしで登録した
    // ホストを並べて、全体の枠を埋めさせない。
    const young = baseWeight < 1;
    const hostBytes = young
      ? Math.floor(config.hookBytesPerMinutePerHost / 2)
      : config.hookBytesPerMinutePerHost;
    // 全体とホストごとの同時数は読み終えてから取る。IP ごとの同時数は読んでいる間だけ持つので、
    // 1 つの IP からの遅い本文でほかの送り手をふさげず、返事の遅いホストが共有の IP の枠を埋めない。
    const releaseIp = this.#hookIpSlots.acquire(clientKey);
    if (!releaseIp) return busy();
    let release: (() => void) | null = null;
    try {
      // chunked（content-length なし）でも効くよう、読む前に見込みの量を予約し、読みながら打ち切る。
      const budget = Math.min(
        this.#hookOverallBytes.remaining("all"),
        this.#hookHostBytes.remaining(hostId, hostBytes),
        this.#hookIpBytes.remaining(clientKey),
      );
      if (declared > budget) return limited();
      const expected = declared > 0 ? declared : Math.min(config.hookMaxBodyBytes, budget);
      const settles = [
        this.#hookOverallBytes.reserve("all", expected),
        this.#hookHostBytes.reserve(hostId, expected),
        this.#hookIpBytes.reserve(clientKey, expected),
      ];
      const read = await this.#readLimitedBody(
        req,
        config.hookMaxBodyBytes,
        budget,
        config.hookBodyTimeoutMs,
      );
      releaseIp();
      for (const settle of settles) settle(read.size);
      switch (read.kind) {
        case "too-large":
          return reply("too-large", 413, "too-large");
        case "over-budget":
          return limited();
        case "slow":
          return reply("bad-request", 408, "body-timeout");
        case "aborted":
          this.metrics.recordHook("error");
          return;
      }
      unread = false;
      // 読んでいる間に閉じられたか、置き換わった。閉じたホストへは届けない。
      if (this.#hooks.lookup(key) !== hostId) {
        return reply("offline", 503, "offline", { "Retry-After": "60" });
      }
      const hostSlots =
        (this.#hookStrikes.get(hostId)?.count ?? 0) >= HOOK_SLOW_STRIKES
          ? 1
          : young
            ? Math.min(config.hookMaxConcurrentPerHost, config.hookMaxConcurrentPerNewHost)
            : config.hookMaxConcurrentPerHost;
      const releaseHost = this.#hookHostSlots.acquire(hostId, hostSlots);
      const releaseAll = releaseHost ? this.#hookSlots.acquire("all") : null;
      if (!releaseHost || !releaseAll) {
        releaseHost?.();
        return busy();
      }
      if (!this.#hookOverall.tryHit("all")) {
        releaseAll();
        releaseHost();
        return limited();
      }
      release = () => {
        releaseAll();
        releaseHost();
      };
      const bodyLength = read.body.length;
      const queryIndex = (req.url ?? "").indexOf("?");
      const frame = encodeHookFrame(
        {
          v: 1,
          method,
          rawHookId,
          rawToken,
          query: queryIndex === -1 ? "" : (req.url ?? "").slice(queryIndex + 1),
          headers: forwardedHookHeaders(req.headers),
          receivedAt: new Date(this.#now()).toISOString(),
        },
        read.body,
      );
      const delivery = await this.#deliverHook(hostId, frame, res);
      this.metrics.hookBytesIn += bodyLength;
      if (delivery.kind === "answer") this.#hookStrikes.delete(hostId);
      if (delivery.kind === "timeout") {
        const strike = this.#hookStrikes.get(hostId);
        this.#hookStrikes.set(hostId, { count: (strike?.count ?? 0) + 1, at: this.#now() });
      }
      switch (delivery.kind) {
        case "answer": {
          this.metrics.hookBytesOut += delivery.body.length;
          this.#usage.add(hostId, bodyLength + delivery.body.length);
          this.metrics.recordHook("delivered", delivery.header.outcome);
          res.writeHead(delivery.header.status, {
            "Content-Type": delivery.header.contentType,
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            // 返事はリレーのオリジンで返る。描画も実行もさせない。
            "Content-Security-Policy": "sandbox; default-src 'none'",
          });
          res.end(delivery.body);
          return;
        }
        case "offline":
          return reply("offline", 503, "offline", { "Retry-After": "60" });
        case "timeout":
          return reply("timeout", 504, "timeout");
        case "gone":
          this.metrics.recordHook("error");
          return;
        case "error":
          return reply("error", 502, "bad-gateway");
      }
    } finally {
      release?.();
      releaseIp();
    }
  }

  /**
   * 本文を読む。`max` を超えたら too-large、`budget`（1 分のバイト数の残り）を超えたら
   * over-budget、`timeoutMs` までに読み終わらなければ slow。どれも、そこで読むのをやめる。
   * `size` は、どの結果でも、そこまでに届いたバイト数。
   */
  #readLimitedBody(
    req: NodeHttp.IncomingMessage,
    max: number,
    budget: number,
    timeoutMs: number,
  ): Promise<HookBodyRead> {
    return new Promise((resolve) => {
      const chunks: Buffer[] = [];
      let size = 0;
      const finish = (kind: HookBodyRead["kind"]) => {
        clearTimeout(timer);
        req.off("data", onData);
        req.off("end", onEnd);
        req.off("error", onAbort);
        req.off("close", onAbort);
        if (kind === "ok") return resolve({ kind, size, body: Buffer.concat(chunks) });
        req.pause();
        resolve({ kind, size });
      };
      const onData = (chunk: Buffer) => {
        size += chunk.length;
        if (size > max) return finish("too-large");
        if (size > budget) return finish("over-budget");
        chunks.push(chunk);
      };
      const onEnd = () => finish("ok");
      const onAbort = () => finish("aborted");
      const timer = setTimeout(() => finish("slow"), timeoutMs);
      timer.unref();
      req.on("data", onData);
      req.once("end", onEnd);
      req.once("error", onAbort);
      req.once("close", onAbort);
    });
  }

  /**
   * フック専用のセッションを作り、control で `session-open`（`kind: "hook"`）を送る。ホストが
   * data を張ったらフレームを 1 つ渡し、返事のフレームを 1 つ待つ。`hookTimeoutMs` で打ち切る。
   */
  #deliverHook(hostId: string, frame: Buffer, res: NodeHttp.ServerResponse): Promise<HookDelivery> {
    return new Promise((resolve) => {
      const control = this.#controls.get(hostId);
      if (!control || control.ws.readyState !== WebSocket.OPEN) {
        resolve({ kind: "offline" });
        return;
      }
      const token = NodeCrypto.randomBytes(16);
      const id = NodeCrypto.randomBytes(16).toString("hex");
      const timer = setTimeout(
        () => session.settle({ kind: "timeout" }),
        this.#config.hookTimeoutMs,
      );
      timer.unref();
      const session: HookSession = {
        id,
        hostId,
        token,
        tokenSpent: false,
        tokenExpiresAt: this.#now() + this.#config.dataTokenTtlMs,
        frame,
        ws: null,
        ended: false,
        settle: (outcome) => {
          if (session.ended) return;
          session.ended = true;
          clearTimeout(timer);
          this.#hookSessions.delete(id);
          if (session.ws && session.ws.readyState === WebSocket.OPEN) session.ws.close(1000, "");
          resolve(outcome);
        },
      };
      this.#hookSessions.set(id, session);
      res.once("close", () => session.settle({ kind: "gone" }));
      control.ws.send(
        JSON.stringify({
          type: "session-open",
          kind: "hook",
          sessionId: id,
          token: base64url(token),
        }),
      );
    });
  }

  #onHookDataSocket(ws: WebSocket, session: HookSession): void {
    this.#webSockets.add(ws);
    ws.on("error", () => {});
    ws.once("close", () => {
      this.#webSockets.delete(ws);
      session.settle({ kind: "error" });
    });
    if (session.ended) {
      ws.close(1000, "closed");
      return;
    }
    if (!setMaxPayload(ws, 4 + HOOK_FRAME_HEADER_MAX_BYTES + HOOK_RESPONSE_BODY_MAX_BYTES)) return;
    session.ws = ws;
    ws.once("message", (data, isBinary) => {
      const parsed = isBinary && Buffer.isBuffer(data) ? parseHookResponse(data) : null;
      session.settle(parsed ? { kind: "answer", ...parsed } : { kind: "error" });
    });
    ws.send(session.frame, { binary: true });
  }

  /**
   * 外部 MCP（`/m/<key>/...` + OAuth `.well-known`）の受け口。Streamable HTTP と SSE をそのまま
   * ホストへ中継する。本文・トークン・鍵・hostId・IP は一切保存・記録しない。
   */
  async #mcpIngress(
    req: NodeHttp.IncomingMessage,
    res: NodeHttp.ServerResponse,
    method: string,
    route: ParsedMcpIngressRoute,
    clientKey: string,
  ): Promise<void> {
    const config = this.#config;
    const declared = Number(req.headers["content-length"] ?? "0");
    let unread = declared !== 0 || req.headers["transfer-encoding"] !== undefined;
    const reply = (
      result: McpResult,
      status: number,
      error: string,
      headers: Readonly<Record<string, string>> = {},
    ) => {
      this.metrics.recordMcp(result);
      if (res.headersSent) {
        res.destroy();
        return;
      }
      res.writeHead(status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        ...(unread ? { Connection: "close" } : {}),
        ...headers,
      });
      res.end(JSON.stringify({ error }));
    };
    const limited = () => {
      this.metrics.rejections += 1;
      reply("rate-limited", 429, "rate-limited", { "Retry-After": "60" });
    };
    const busy = () => {
      this.metrics.rejections += 1;
      reply("busy", 503, "busy", { "Retry-After": "5" });
    };
    if (!MCP_METHODS.has(method)) {
      return reply("bad-request", 405, "method-not-allowed", {
        Allow: "GET, POST, DELETE, OPTIONS",
      });
    }
    if (!this.#mcpPerIp.tryHit(clientKey)) return limited();
    if (!Number.isFinite(declared) || declared < 0 || declared > config.mcpMaxBodyBytes) {
      return reply("too-large", 413, "too-large");
    }
    const hostId = this.#mcp.lookup(route.key);
    const control = hostId === undefined ? undefined : this.#controls.get(hostId);
    if (
      hostId === undefined ||
      !control ||
      control.ws.readyState !== WebSocket.OPEN ||
      this.#blocked.has(hostId)
    ) {
      if (!this.#mcpMisses.tryHit(clientKey)) return limited();
      return reply("offline", 503, "offline", { "Retry-After": "60" });
    }
    if (
      this.#mcpOverall.count("all") >= config.mcpPerMinute ||
      this.#mcpPerKey.count(route.key) >= config.mcpPerMinutePerKey
    ) {
      return limited();
    }
    this.#mcpPerKey.tryHit(route.key);
    const baseWeight = this.#policy(hostId).baseWeight;
    if (!this.#traffic.admitsNewSession(baseWeight)) {
      this.metrics.rejections += 1;
      return reply("degraded", 503, "degraded", { "Retry-After": "60" });
    }
    const young = baseWeight < 1;
    const hostBytes = young
      ? Math.floor(config.mcpBytesPerMinutePerHost / 2)
      : config.mcpBytesPerMinutePerHost;
    const releaseIp = this.#mcpIpSlots.acquire(clientKey);
    if (!releaseIp) return busy();
    let release: (() => void) | null = null;
    try {
      const budget = Math.min(
        this.#mcpOverallBytes.remaining("all"),
        this.#mcpHostBytes.remaining(hostId, hostBytes),
        this.#mcpIpBytes.remaining(clientKey),
      );
      if (declared > budget) return limited();
      const expected = declared > 0 ? declared : Math.min(config.mcpMaxBodyBytes, budget);
      const settles = [
        this.#mcpOverallBytes.reserve("all", expected),
        this.#mcpHostBytes.reserve(hostId, expected),
        this.#mcpIpBytes.reserve(clientKey, expected),
      ];
      const read = await this.#readLimitedBody(
        req,
        config.mcpMaxBodyBytes,
        budget,
        config.mcpBodyTimeoutMs,
      );
      releaseIp();
      for (const settle of settles) settle(read.size);
      switch (read.kind) {
        case "too-large":
          return reply("too-large", 413, "too-large");
        case "over-budget":
          return limited();
        case "slow":
          return reply("bad-request", 408, "body-timeout");
        case "aborted":
          this.metrics.recordMcp("error");
          return;
      }
      unread = false;
      if (this.#mcp.lookup(route.key) !== hostId) {
        return reply("offline", 503, "offline", { "Retry-After": "60" });
      }
      const hostSlots =
        (this.#mcpStrikes.get(hostId)?.count ?? 0) >= HOOK_SLOW_STRIKES
          ? 1
          : young
            ? Math.min(config.mcpMaxConcurrentPerHost, config.mcpMaxConcurrentPerNewHost)
            : config.mcpMaxConcurrentPerHost;
      const releaseHost = this.#mcpHostSlots.acquire(hostId, hostSlots);
      const releaseAll = releaseHost ? this.#mcpSlots.acquire("all") : null;
      if (!releaseHost || !releaseAll) {
        releaseHost?.();
        return busy();
      }
      if (!this.#mcpOverall.tryHit("all")) {
        releaseAll();
        releaseHost();
        return limited();
      }
      release = () => {
        releaseAll();
        releaseHost();
      };
      req.setTimeout(config.mcpTimeoutMs + 5_000);
      res.setTimeout(config.mcpTimeoutMs + 5_000);
      const bodyLength = read.body.length;
      const queryIndex = (req.url ?? "").indexOf("?");
      const frame = encodeMcpRequestFrame(
        {
          v: 1,
          method,
          path: route.targetPath,
          query: queryIndex === -1 ? "" : (req.url ?? "").slice(queryIndex + 1),
          headers: forwardedHookHeaders(req.headers),
        },
        read.body,
      );
      const delivery = await this.#deliverMcp(hostId, route.key, frame, res);
      this.metrics.mcpBytesIn += bodyLength;
      this.metrics.mcpBytesOut += delivery.bytesOut;
      if (delivery.bytesOut > 0 || delivery.kind === "delivered") {
        this.#usage.add(hostId, bodyLength + delivery.bytesOut);
      }
      if (delivery.kind === "delivered") this.#mcpStrikes.delete(hostId);
      if (delivery.kind === "timeout") {
        const strike = this.#mcpStrikes.get(hostId);
        this.#mcpStrikes.set(hostId, { count: (strike?.count ?? 0) + 1, at: this.#now() });
      }
      switch (delivery.kind) {
        case "delivered":
          this.metrics.recordMcp("delivered");
          return;
        case "offline":
          return reply("offline", 503, "offline", { "Retry-After": "60" });
        case "timeout":
          return reply("timeout", 504, "timeout");
        case "gone":
          this.metrics.recordMcp("error");
          if (res.headersSent && !res.writableEnded) res.destroy();
          return;
        case "error":
          return reply("error", 502, "bad-gateway");
      }
    } finally {
      release?.();
      releaseIp();
    }
  }

  #deliverMcp(
    hostId: string,
    key: string,
    frame: Buffer,
    res: NodeHttp.ServerResponse,
  ): Promise<McpDelivery> {
    return new Promise((resolve) => {
      const control = this.#controls.get(hostId);
      if (!control || control.ws.readyState !== WebSocket.OPEN) {
        resolve({ kind: "offline", bytesOut: 0 });
        return;
      }
      const token = NodeCrypto.randomBytes(16);
      const id = NodeCrypto.randomBytes(16).toString("hex");
      const maxTimer = setTimeout(
        () => session.settle({ kind: "timeout", bytesOut: session.bytesOut }),
        this.#config.mcpTimeoutMs,
      );
      maxTimer.unref();
      let idleTimer: NodeJS.Timeout | null = null;
      const armIdle = () => {
        if (idleTimer !== null) clearTimeout(idleTimer);
        idleTimer = setTimeout(
          () => session.settle({ kind: "timeout", bytesOut: session.bytesOut }),
          this.#config.mcpIdleTimeoutMs,
        );
        idleTimer.unref();
      };
      armIdle();
      const session: McpSession = {
        id,
        hostId,
        key,
        token,
        tokenSpent: false,
        tokenExpiresAt: this.#now() + this.#config.dataTokenTtlMs,
        frame,
        ws: null,
        ended: false,
        headSent: false,
        draining: false,
        bytesOut: 0,
        touchIdle: armIdle,
        onFrame: (ws, data) => {
          if (session.ended || data.length === 0) return;
          const kind = data[0];
          if (kind === MCP_FRAME_RESPONSE_HEAD) {
            if (session.headSent) {
              session.settle({ kind: "error", bytesOut: session.bytesOut });
              return;
            }
            const head = parseMcpResponseHeadFrame(data, key);
            if (!head) {
              session.settle({ kind: "error", bytesOut: session.bytesOut });
              return;
            }
            session.headSent = true;
            session.touchIdle();
            const contentType = head.headers["content-type"]?.toLowerCase() ?? "";
            const csp = contentType.startsWith("text/html")
              ? "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'"
              : "sandbox; default-src 'none'";
            res.writeHead(head.status, {
              ...head.headers,
              "x-content-type-options": "nosniff",
              "content-security-policy": csp,
            });
            return;
          }
          if (kind === MCP_FRAME_RESPONSE_CHUNK) {
            if (!session.headSent) {
              session.settle({ kind: "error", bytesOut: session.bytesOut });
              return;
            }
            const chunk = parseMcpResponseChunkFrame(data);
            if (!chunk || session.bytesOut + chunk.length > this.#config.mcpMaxResponseBytes) {
              session.settle({ kind: "error", bytesOut: session.bytesOut });
              return;
            }
            session.bytesOut += chunk.length;
            session.touchIdle();
            if (!res.write(chunk) && ws.readyState === WebSocket.OPEN && !session.draining) {
              session.draining = true;
              ws.pause();
              res.once("drain", () => {
                session.draining = false;
                if (!session.ended && ws.readyState === WebSocket.OPEN) ws.resume();
              });
            }
            return;
          }
          if (kind === MCP_FRAME_RESPONSE_END && data.length === 1) {
            if (!session.headSent) {
              session.settle({ kind: "error", bytesOut: session.bytesOut });
              return;
            }
            res.end();
            session.settle({ kind: "delivered", bytesOut: session.bytesOut });
            return;
          }
          session.settle({ kind: "error", bytesOut: session.bytesOut });
        },
        settle: (outcome) => {
          if (session.ended) return;
          session.ended = true;
          clearTimeout(maxTimer);
          if (idleTimer !== null) clearTimeout(idleTimer);
          this.#mcpSessions.delete(id);
          if (session.ws && session.ws.readyState === WebSocket.OPEN) session.ws.close(1000, "");
          resolve(outcome);
        },
      };
      this.#mcpSessions.set(id, session);
      res.once("close", () => {
        if (!res.writableEnded) session.settle({ kind: "gone", bytesOut: session.bytesOut });
      });
      control.ws.send(
        JSON.stringify({
          type: "session-open",
          kind: "mcp",
          sessionId: id,
          token: base64url(token),
        }),
      );
    });
  }

  #onMcpDataSocket(ws: WebSocket, session: McpSession): void {
    this.#webSockets.add(ws);
    ws.on("error", () => {});
    ws.once("close", () => {
      this.#webSockets.delete(ws);
      session.settle({ kind: "error", bytesOut: session.bytesOut });
    });
    if (session.ended) {
      ws.close(1000, "closed");
      return;
    }
    if (!setMaxPayload(ws, 1 + MCP_FRAME_HEADER_MAX_BYTES + MCP_RESPONSE_CHUNK_MAX_BYTES)) return;
    session.ws = ws;
    ws.on("message", (data, isBinary) => {
      if (!isBinary || !Buffer.isBuffer(data)) {
        session.settle({ kind: "error", bytesOut: session.bytesOut });
        return;
      }
      session.onFrame(ws, data);
    });
    ws.send(session.frame, { binary: true });
  }

  /** Accounts (spec section 20). Only reached when at least one provider is configured. */
  async #accountRoute(
    accounts: AccountService,
    req: NodeHttp.IncomingMessage,
    res: NodeHttp.ServerResponse,
    method: string,
    path: string,
    key: string,
  ): Promise<void> {
    const notFound = () => new HttpError(404, JSON.stringify({ error: "not-found" }));
    const wrap = async (work: () => Promise<void>) => {
      try {
        await work();
      } catch (error) {
        if (error instanceof AccountHttpError) throw new HttpError(error.status, error.body);
        throw error;
      }
    };
    if (method === "GET" && path === "/v1/account/providers") {
      sendJson(res, 200, JSON.stringify({ providers: accounts.providerKinds() }));
      return;
    }
    const oauth = ACCOUNT_OAUTH_PATH.exec(path);
    if (oauth) {
      const [, provider = "", step] = oauth;
      if (!accounts.hasProvider(provider)) throw notFound();
      if (step === "start" && method === "POST") {
        this.#admitRequest(key);
        const body = await this.#readJson(req);
        await wrap(async () => {
          const authorizeUrl = accounts.start(provider, body, key);
          sendJson(res, 200, JSON.stringify({ authorizeUrl }));
        });
        return;
      }
      if (step === "callback" && method === "GET") {
        this.#admitRequest(key);
        const query = new URL(req.url ?? "/", "http://relay.invalid").searchParams;
        const result = await accounts.callback(provider, query);
        if (result.kind === "redirect") {
          res.writeHead(302, {
            Location: result.location,
            "Cache-Control": "no-store",
            "Referrer-Policy": "no-referrer",
          });
          res.end();
        } else {
          res.writeHead(400, {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
          });
          res.end("Sign-in failed. Go back to K3 Code and try again.\n");
        }
        return;
      }
      throw notFound();
    }
    if (method === "POST" && path === "/v1/account/token") {
      this.#admitRequest(key);
      const body = await this.#readJson(req);
      await wrap(async () => sendJson(res, 200, JSON.stringify(accounts.redeem(body))));
      return;
    }
    if (
      method === "POST" &&
      (path === "/v1/account/peers" ||
        path === "/v1/account/directory" ||
        path === "/v1/account/directory/leave")
    ) {
      this.#admitRequest(key);
      const body = await this.#readJson(req);
      await wrap(async () => {
        const { owner, hostId } = accounts.verifyDirectoryHost(path, body);
        if (path === "/v1/account/directory/leave") {
          this.#removeAccountHost(owner, hostId);
          const control = this.#controls.get(hostId);
          if (control && !this.store.hostHasAccount(hostId)) control.hostName = null;
          sendJson(res, 200, JSON.stringify({ ok: true }));
          return;
        }
        if (this.#blocked.has(hostId)) throw new AccountHttpError(403, "forbidden");
        if (path === "/v1/account/peers") {
          const members = this.store.accountHostMemberships(owner);
          const self = members.get(hostId);
          if (!self) throw new AccountHttpError(403, "forbidden");
          const hosts = [...members].flatMap(([id, membership]) => {
            const host = this.store.getHost(id);
            if (!host || id === hostId || this.#blocked.has(id)) return [];
            const control = this.#controls.get(id);
            const online = control !== undefined && control.ws.readyState === WebSocket.OPEN;
            return [
              {
                hostId: id,
                hk: base64url(host.hk),
                membership: self + membership,
                online,
                hostName: online ? control.hostName : null,
              },
            ];
          });
          sendJson(res, 200, JSON.stringify({ hosts }));
          return;
        }
        const { hostIds, devices } = accounts.hostDirectory(owner, hostId);
        const paired = this.store.pairedComputers(owner, hostId);
        const hosts = hostIds
          .filter((id) => this.store.getHost(id) !== undefined)
          .map((hostId) => {
            const control = this.#controls.get(hostId);
            const online = control !== undefined && control.ws.readyState === WebSocket.OPEN;
            return {
              hostId,
              online,
              hostName: online ? control.hostName : null,
              pairedDeviceId: paired.get(hostId) ?? null,
            };
          });
        sendJson(res, 200, JSON.stringify({ hosts, devices }));
      });
      return;
    }
    if (method === "POST" && path === "/v1/account/host-requests/create") {
      this.#admitRequest(key);
      const body = await this.#readJson(req);
      await wrap(async () =>
        sendJson(res, 200, JSON.stringify(accounts.createHostRequest(body, key))),
      );
      return;
    }
    if (method === "POST" && path === "/v1/account/host-requests/poll") {
      this.#admitRequest(key);
      const body = await this.#readJson(req);
      await wrap(async () => sendJson(res, 200, JSON.stringify(accounts.pollHostRequest(body))));
      return;
    }
    if (method === "POST" && path === "/v1/account/host-requests/claim") {
      this.#admitRequest(key);
      const body = await this.#readJson(req);
      await wrap(async () => {
        const claimed = accounts.claimHostRequest(body);
        this.#closePeerSessions(claimed.accountId, String(body.hostId));
        sendJson(res, 200, JSON.stringify(claimed));
      });
      return;
    }
    if (method === "POST" && path === "/v1/account/host-requests/cancel") {
      this.#admitRequest(key);
      const body = await this.#readJson(req);
      await wrap(async () => sendJson(res, 200, JSON.stringify(accounts.cancelHostRequest(body))));
      return;
    }
    const params = ACCOUNT_API_PATHS[path];
    if (method !== "POST" || params === undefined) throw notFound();
    this.#admitRequest(key);
    const body = await this.#readJson(req);
    await wrap(async () => {
      const caller = accounts.authenticate(path, body, params);
      sendJson(res, 200, JSON.stringify(this.#accountCall(accounts, path, caller)));
    });
  }

  #accountCall(
    accounts: AccountService,
    path: string,
    caller: ReturnType<AccountService["authenticate"]>,
  ): Record<string, unknown> {
    const forbidden = () => new AccountHttpError(403, "forbidden");
    const day = Math.floor(this.#now() / DAY_MS);
    switch (path) {
      case "/v1/account/device/leave": {
        if (caller.use !== "device") throw forbidden();
        accounts.forgetDevice(caller.accountId, caller.boundId);
        return { ok: true };
      }
      case "/v1/account/hosts": {
        // A host's own session (from the host's sign-in) registers it; only devices list hosts.
        if (caller.use !== "device") throw forbidden();
        const hosts = this.store
          .accountHostIds(caller.accountId)
          .map((hostId) => this.store.getHost(hostId))
          .filter((host) => host !== undefined)
          .map((host) => {
            const control = this.#controls.get(host.hostId);
            const online = control !== undefined && control.ws.readyState === WebSocket.OPEN;
            return {
              hostId: host.hostId,
              hk: base64url(host.hk),
              online,
              hostName: online ? control.hostName : null,
            };
          });
        return { hosts };
      }
      case "/v1/account/hosts/add": {
        if (caller.use !== "host") throw forbidden();
        const hostId = caller.boundId;
        if (!this.store.getHost(hostId)) throw new AccountHttpError(409, "host-not-registered");
        if (
          !this.store.accountHasHost(caller.accountId, hostId) &&
          this.store.accountHostCount(caller.accountId) >= this.#config.maxHostsPerAccount
        ) {
          throw new AccountHttpError(429, "limit");
        }
        this.store.addAccountHost(caller.accountId, hostId, day);
        this.#closePeerSessions(caller.accountId, hostId);
        return { hostId };
      }
      case "/v1/account/hosts/remove": {
        const [hostId = ""] = caller.values;
        if (!isId(hostId)) throw new AccountHttpError(400, "bad-request");
        // A host can take itself off the list; a device can take any host off its own list.
        if (caller.use === "host" && hostId !== caller.boundId) throw forbidden();
        this.#removeAccountHost(caller.accountId, hostId);
        if (!this.store.hostHasAccount(hostId)) {
          const control = this.#controls.get(hostId);
          if (control) control.hostName = null;
        }
        return { ok: true };
      }
      case "/v1/account/hosts/token": {
        if (caller.use !== "device") throw forbidden();
        const [hostId = "", dalg = "", dk = "", dsig = ""] = caller.values;
        const host = isId(hostId) ? this.store.getHost(hostId) : undefined;
        // Its own word, so a device tells this from a relay that answers 404 for a while.
        if (!this.store.accountHasHost(caller.accountId, hostId)) {
          throw new AccountHttpError(404, "host-not-on-account");
        }
        // Listed hosts all have a record, so this is only a host dropped since the device listed.
        if (!host) throw new AccountHttpError(404, "not-found");
        if (!isDeviceAlg(dalg)) throw new AccountHttpError(400, "bad-request");
        const deviceKey = decodeBase64url(dk, keyLength(dalg));
        const deviceSig = decodeBase64url(dsig, signatureLength);
        // The device key the ticket names must have signed for this host itself.
        if (
          !deviceKey ||
          !deviceSig ||
          !verifySignature(dalg, deviceKey, bindSigningInput(hostId, caller.boundId), deviceSig)
        ) {
          throw new AccountHttpError(401, "unauthorized");
        }
        const deviceId = deviceIdOf(dalg, deviceKey);
        const ticket = accounts.hostToken(caller.accountId, hostId, deviceId);
        accounts.proposePairing(caller.accountId, caller.boundId, hostId, deviceId);
        return { ...ticket, hostId, hk: base64url(host.hk) };
      }
      case "/v1/account/host-requests": {
        if (caller.use !== "device") throw forbidden();
        return accounts.listHostRequests(caller.accountId);
      }
      case "/v1/account/host-requests/approve": {
        if (caller.use !== "device") throw forbidden();
        const [requestId = "", hk = ""] = caller.values;
        return accounts.approveHostRequest(caller.accountId, requestId, hk);
      }
      case "/v1/account/host-requests/reject": {
        if (caller.use !== "device") throw forbidden();
        const [requestId = ""] = caller.values;
        return accounts.rejectHostRequest(caller.accountId, requestId);
      }
      case ACCOUNT_RENEW_PATH: {
        if (caller.use !== "device") throw forbidden();
        return accounts.renew(caller);
      }
      case "/v1/account/delete": {
        if (caller.use !== "device") throw forbidden();
        const hostIds = this.store.accountHostIds(caller.accountId);
        this.store.deleteAccount(caller.accountId);
        this.#closePeerSessions(caller.accountId);
        for (const hostId of hostIds) {
          if (!this.store.hostHasAccount(hostId)) {
            const control = this.#controls.get(hostId);
            if (control) control.hostName = null;
          }
        }
        return { ok: true };
      }
    }
    throw new AccountHttpError(404, "not-found");
  }

  /** `/metrics` is for the machine itself. A proxied request always carries forwarding headers. */
  #isLocalRequest(req: NodeHttp.IncomingMessage): boolean {
    const address = req.socket.remoteAddress ?? "";
    const loopback = address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
    const proxied =
      req.headers["x-forwarded-for"] !== undefined ||
      req.headers.forwarded !== undefined ||
      req.headers["x-real-ip"] !== undefined;
    return loopback && !proxied;
  }

  #admitRequest(key: string): void {
    if (!this.#preAuth.hit(key)) {
      this.metrics.rejections += 1;
      throw new HttpError(429, JSON.stringify({ error: "rate-limited" }));
    }
  }

  async #readJson(req: NodeHttp.IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      if (size > MAX_BODY_BYTES) throw new HttpError(413, JSON.stringify({ error: "too-large" }));
      chunks.push(chunk as Buffer);
    }
    const body = parseJsonObject(Buffer.concat(chunks));
    if (!body) throw new HttpError(400, JSON.stringify({ error: "bad-request" }));
    return body;
  }

  #powDifficulty(): number {
    const config = this.#config;
    const busy = this.#recentRegistrations.count("all") > config.powLoadThresholdPerMinute;
    return Math.min(32, config.powBaseDifficulty + (busy ? config.powLoadExtraDifficulty : 0));
  }

  async #register(
    req: NodeHttp.IncomingMessage,
    res: NodeHttp.ServerResponse,
    key: string,
  ): Promise<void> {
    const body = await this.#readJson(req);
    const hk = decodeBase64url(body.hk, 32);
    if (!hk) throw new HttpError(400, JSON.stringify({ error: "bad-request" }));
    const now = this.#now();

    if (body.challenge === undefined) {
      const challenge = issueChallenge(this.#powSecret, hk, now, this.#powDifficulty());
      sendJson(res, 428, JSON.stringify({ error: "pow-required", challenge }));
      return;
    }

    if (this.#registrationsByIp.count(key) >= this.#config.registrationsPerIpPerDay) {
      this.metrics.rejections += 1;
      throw new HttpError(429, JSON.stringify({ error: "rate-limited" }));
    }
    const check: ChallengeCheck = checkSolution(
      this.#powSecret,
      hk,
      body.challenge,
      body.nonce,
      now,
      this.#config.powTtlMs,
    );
    if (!check.ok) {
      throw new HttpError(
        check.reason === "malformed" ? 400 : 403,
        JSON.stringify({ error: `pow-${check.reason}` }),
      );
    }
    const sig = decodeBase64url(body.sig, signatureLength);
    if (
      !sig ||
      typeof body.nonce !== "string" ||
      !verifySignature("ed25519", hk, registrationSigningInput(hk, check.mac, body.nonce), sig)
    ) {
      throw new HttpError(401, UNAUTHORIZED_BODY);
    }
    if (!this.#powUsed.add(check.mac, this.#config.powTtlMs * 2)) {
      throw new HttpError(409, JSON.stringify({ error: "pow-replayed" }));
    }

    const hostId = hostIdOf(hk);
    if (this.store.getHost(hostId)) {
      sendJson(res, 200, JSON.stringify({ hostId }));
      return;
    }
    if (this.#config.requireInvite) {
      const invite = typeof body.invite === "string" ? body.invite : "";
      const hash = NodeCrypto.createHash("sha256").update(invite).digest();
      if (invite === "" || !this.store.consumeInvite(hash, now)) {
        throw new HttpError(403, JSON.stringify({ error: "invite-required" }));
      }
    }
    if (this.store.hostCount() >= this.#config.maxHosts) {
      throw new HttpError(503, JSON.stringify({ error: "full" }));
    }
    this.store.insertHost(hostId, hk, Math.floor(now / DAY_MS));
    this.#registrationsByIp.tryHit(key);
    this.#recentRegistrations.tryHit("all");
    sendJson(res, 201, JSON.stringify({ hostId }));
  }

  async #revokeOverHttp(
    req: NodeHttp.IncomingMessage,
    res: NodeHttp.ServerResponse,
  ): Promise<void> {
    const body = await this.#readJson(req);
    if (!hasExactKeys(body, ["hostId", "deviceId", "issuedAt", "sig"]) || !isId(body.hostId)) {
      throw new HttpError(401, UNAUTHORIZED_BODY);
    }
    if (!this.#applyRevocation(body.hostId, body.deviceId, body.issuedAt, body.sig)) {
      throw new HttpError(401, UNAUTHORIZED_BODY);
    }
    sendJson(res, 200, JSON.stringify({ ok: true }));
  }

  /** Verifies the host's signature and records the revocation. Returns false when invalid. */
  #applyRevocation(hostId: string, deviceId: unknown, issuedAt: unknown, sig: unknown): boolean {
    const now = this.#now();
    const signature = decodeBase64url(sig, signatureLength);
    const parsed =
      isId(deviceId) && typeof issuedAt === "number" && Number.isSafeInteger(issuedAt) && signature
        ? { deviceId, issuedAt, signature }
        : null;
    const host = this.store.getHost(hostId);
    const verified = verifySignature(
      "ed25519",
      host?.hk ?? DUMMY_HK,
      revokeSigningInput(hostId, parsed?.deviceId ?? "", parsed?.issuedAt ?? 0),
      parsed?.signature ?? Buffer.alloc(signatureLength),
    );
    if (!host || !parsed || !verified) return false;
    if (Math.abs(now - parsed.issuedAt) > REVOKE_SKEW_MS) return false;
    this.store.upsertRevocation(
      hostId,
      parsed.deviceId,
      parsed.issuedAt,
      parsed.signature.toString("base64url"),
      now,
    );
    this.store.deletePushTarget(hostId, parsed.deviceId);
    for (const session of this.#hostSessions.get(hostId) ?? []) {
      if (session.deviceId === parsed.deviceId) {
        this.#endSession(session, "revoked", CLOSE.revoked, "revoked");
      }
    }
    return true;
  }

  async #status(
    req: NodeHttp.IncomingMessage,
    res: NodeHttp.ServerResponse,
    hostId: string,
  ): Promise<void> {
    const body = await this.#readJson(req);
    const fail = () => {
      throw new HttpError(401, UNAUTHORIZED_BODY);
    };
    if (!hasExactKeys(body, ["alg", "dk", "grant", "ts", "nonce", "sig"])) return fail();
    const { alg, ts, nonce } = body;
    if (!isDeviceAlg(alg)) return fail();
    const dk = decodeBase64url(body.dk, keyLength(alg));
    const sig = decodeBase64url(body.sig, signatureLength);
    if (!dk || !sig || typeof ts !== "number" || !Number.isSafeInteger(ts)) return fail();
    if (typeof nonce !== "string" || !CLIENT_NONCE.test(nonce)) return fail();

    if (!this.#statusLimit.tryHit(deviceIdOf(alg, dk))) {
      this.metrics.rejections += 1;
      throw new HttpError(429, JSON.stringify({ error: "rate-limited" }));
    }
    const check = this.#checkDevice(
      hostId,
      alg,
      dk,
      body.grant,
      (deviceId) => signingInput(LABELS.status, hostId, deviceId, String(ts), nonce),
      sig,
    );
    const fresh = Math.abs(this.#now() - ts) <= this.#config.statusMaxSkewMs;
    if (check.kind === "unauthorized" || !fresh) return fail();
    if (
      !this.#statusNonces.add(`${check.deviceId}:${nonce}`, this.#config.statusMaxSkewMs * 2 + 1000)
    ) {
      return fail();
    }
    if (check.kind === "revoked") {
      throw new HttpError(403, JSON.stringify({ error: "revoked" }));
    }
    if (check.kind === "expired") {
      throw new HttpError(403, JSON.stringify({ error: "grant-expired" }));
    }
    sendJson(
      res,
      200,
      JSON.stringify({
        online: this.#controls.has(hostId),
        state: this.#hostState(hostId),
        month: {
          bytes: this.#usage.monthBytes(hostId),
          limit: this.#config.monthlyQuotaBytes,
        },
      }),
    );
  }

  /**
   * A device registers (or removes) the push token that reaches it for one host. Signed with its
   * `Dk` over the token, with a live grant; removal works for a device that is revoked or expired
   * too. The token is the only thing stored, next to the ids the relay already knows.
   */
  async #pushRegister(
    req: NodeHttp.IncomingMessage,
    res: NodeHttp.ServerResponse,
    hostId: string,
    remove: boolean,
  ): Promise<void> {
    const body = await this.#readJson(req);
    const fail = () => {
      throw new HttpError(401, UNAUTHORIZED_BODY);
    };
    const keys = remove
      ? ["alg", "dk", "grant", "ts", "nonce", "sig"]
      : ["alg", "dk", "grant", "ts", "nonce", "platform", "token", "sig"];
    if (!hasExactKeys(body, keys)) return fail();
    const { alg, ts, nonce, platform, token } = body;
    if (!isDeviceAlg(alg)) return fail();
    const dk = decodeBase64url(body.dk, keyLength(alg));
    const sig = decodeBase64url(body.sig, signatureLength);
    if (!dk || !sig || typeof ts !== "number" || !Number.isSafeInteger(ts)) return fail();
    if (typeof nonce !== "string" || !CLIENT_NONCE.test(nonce)) return fail();
    if (!remove && (!isPushPlatform(platform) || !isPushToken(platform, token))) {
      throw new HttpError(400, JSON.stringify({ error: "bad-request" }));
    }
    if (!this.#pushRegistrations.tryHit(deviceIdOf(alg, dk))) {
      this.metrics.rejections += 1;
      throw new HttpError(429, JSON.stringify({ error: "rate-limited" }));
    }
    const check = this.#checkDevice(
      hostId,
      alg,
      dk,
      body.grant,
      (deviceId) =>
        remove
          ? signingInput(LABELS.pushRemove, hostId, deviceId, String(ts), nonce)
          : signingInput(
              LABELS.pushRegister,
              hostId,
              deviceId,
              String(ts),
              nonce,
              String(platform),
              String(token),
            ),
      sig,
    );
    const fresh = Math.abs(this.#now() - ts) <= this.#config.statusMaxSkewMs;
    if (check.kind === "unauthorized" || !fresh) return fail();
    if (
      !this.#pushNonces.add(
        `device:${check.deviceId}:${nonce}`,
        this.#config.statusMaxSkewMs * 2 + 1000,
      )
    ) {
      return fail();
    }
    if (remove) {
      this.store.deletePushTarget(hostId, check.deviceId);
      sendJson(res, 200, JSON.stringify({ ok: true }));
      return;
    }
    if (check.kind === "revoked") throw new HttpError(403, JSON.stringify({ error: "revoked" }));
    if (check.kind === "expired") {
      throw new HttpError(403, JSON.stringify({ error: "grant-expired" }));
    }
    if (this.#blocked.has(hostId)) throw new HttpError(403, JSON.stringify({ error: "blocked" }));
    if (!isPushPlatform(platform) || typeof token !== "string") return fail();
    if (!this.#push.supports(platform)) {
      throw new HttpError(503, JSON.stringify({ error: "push-unavailable" }));
    }
    if (
      !this.store.getPushTarget(hostId, check.deviceId) &&
      this.store.pushTargetCount(hostId) >= this.#config.maxPushTargetsPerHost
    ) {
      throw new HttpError(429, JSON.stringify({ error: "limit" }));
    }
    this.store.upsertPushTarget(
      hostId,
      check.deviceId,
      platform,
      token,
      Math.floor(this.#now() / DAY_MS),
    );
    sendJson(res, 200, JSON.stringify({ ok: true }));
  }

  /**
   * The host hands over one sealed notification for one of its own devices: signed with `Hk`
   * over the envelope, fresh, never twice. The target is looked up under the signing host's id,
   * so no host can reach another host's devices. The envelope is passed on and then forgotten.
   */
  async #pushSend(req: NodeHttp.IncomingMessage, res: NodeHttp.ServerResponse): Promise<void> {
    const body = await this.#readJson(req);
    const fail = () => {
      throw new HttpError(401, UNAUTHORIZED_BODY);
    };
    if (!hasExactKeys(body, ["hostId", "deviceId", "ts", "nonce", "envelope", "sig"])) {
      return fail();
    }
    const envelope = decodeBase64url(body.envelope);
    if (!envelope || envelope.length === 0) {
      throw new HttpError(400, JSON.stringify({ error: "bad-request" }));
    }
    if (envelope.length > this.#config.pushMaxEnvelopeBytes) {
      throw new HttpError(413, JSON.stringify({ error: "too-large" }));
    }
    const { hostId, deviceId, ts, nonce } = body;
    const sig = decodeBase64url(body.sig, signatureLength);
    const parsed =
      isId(hostId) &&
      isId(deviceId) &&
      typeof ts === "number" &&
      Number.isSafeInteger(ts) &&
      typeof nonce === "string" &&
      CLIENT_NONCE.test(nonce) &&
      sig
        ? { hostId, deviceId, ts, nonce, sig }
        : null;
    const host = parsed ? this.store.getHost(parsed.hostId) : undefined;
    const verified = verifySignature(
      "ed25519",
      host?.hk ?? DUMMY_HK,
      signingInput(
        LABELS.pushSend,
        parsed?.hostId ?? "",
        parsed?.deviceId ?? "",
        String(parsed?.ts ?? 0),
        parsed?.nonce ?? "",
        envelope,
      ),
      parsed?.sig ?? Buffer.alloc(signatureLength),
    );
    if (!parsed || !host || !verified) return fail();
    if (Math.abs(this.#now() - parsed.ts) > this.#config.statusMaxSkewMs) return fail();
    if (
      !this.#pushNonces.add(
        `host:${parsed.hostId}:${parsed.nonce}`,
        this.#config.statusMaxSkewMs * 2 + 1000,
      )
    ) {
      return fail();
    }
    if (this.#blocked.has(parsed.hostId)) {
      throw new HttpError(403, JSON.stringify({ error: "blocked" }));
    }
    // The device's own limit first, so a busy device does not spend its host's budget.
    const deviceKey = `${parsed.hostId}:${parsed.deviceId}`;
    if (
      this.#pushPerDevice.count(deviceKey) >= this.#config.pushPerMinutePerDevice ||
      !this.#pushPerHost.tryHit(parsed.hostId) ||
      !this.#pushPerDevice.tryHit(deviceKey)
    ) {
      this.metrics.rejections += 1;
      throw new HttpError(429, JSON.stringify({ error: "rate-limited" }));
    }
    const target = this.store.getPushTarget(parsed.hostId, parsed.deviceId);
    if (!target) throw new HttpError(404, JSON.stringify({ error: "no-target" }));
    const result = await this.#push.send(target.platform, target.token, String(body.envelope));
    switch (result) {
      case "ok":
        this.store.touchPushTarget(
          parsed.hostId,
          parsed.deviceId,
          Math.floor(this.#now() / DAY_MS),
        );
        sendJson(res, 200, JSON.stringify({ ok: true }));
        return;
      case "gone":
        this.store.deletePushTarget(parsed.hostId, parsed.deviceId, target.token);
        throw new HttpError(410, JSON.stringify({ error: "gone" }));
      case "unavailable":
        throw new HttpError(503, JSON.stringify({ error: "push-unavailable" }));
      case "failed":
        throw new HttpError(502, JSON.stringify({ error: "upstream" }));
    }
  }

  /** What a device may tell its user about why the relay is slow for them, if it is. */
  #hostState(hostId: string): "ok" | "squeezed" | "blocked" {
    if (this.#blocked.has(hostId)) return "blocked";
    return this.#policy(hostId).squeezed ? "squeezed" : "ok";
  }

  /**
   * Device signature plus grant. Both signatures are always checked, whatever the host, so a
   * missing host, a bad signature and a bad grant all take the same path and come back as one
   * `unauthorized`. Revoked and expired are only told to a device that proved itself.
   */
  #checkDevice(
    hostId: string,
    alg: DeviceAlg,
    dk: Buffer,
    rawGrant: unknown,
    message: (deviceId: string) => Buffer,
    sig: Buffer,
  ): DeviceCheck {
    const host = this.store.getHost(hostId);
    const deviceId = deviceIdOf(alg, dk);
    const signatureOk = verifySignature(alg, dk, message(deviceId), sig);
    const grant = parseGrant(rawGrant);
    const grantOk = grant !== null && verifyGrantSignature(grant, host?.hk ?? DUMMY_HK);
    if (
      !host ||
      !signatureOk ||
      !grant ||
      !grantOk ||
      grant.hostId !== hostId ||
      grant.deviceId !== deviceId ||
      grant.alg !== alg
    ) {
      return { kind: "unauthorized" };
    }
    const now = this.#now();
    if (grant.issuedAt > now + GRANT_FUTURE_SKEW_MS) return { kind: "unauthorized" };
    const revokedAt = this.store.getRevokedAt(hostId, deviceId);
    if (revokedAt !== undefined && grant.issuedAt <= revokedAt)
      return { kind: "revoked", deviceId };
    if (grant.expiresAt <= now) return { kind: "expired", deviceId };
    return { kind: "ok", deviceId, grant };
  }

  #onUpgrade(req: NodeHttp.IncomingMessage, socket: NodeStream.Duplex, head: Buffer): void {
    socket.on("error", () => socket.destroy());
    if (this.#closing) return rejectUpgrade(socket, 503, "Service Unavailable");
    let url: URL;
    try {
      url = new URL(req.url ?? "/", "http://relay.invalid");
    } catch {
      return rejectUpgrade(socket, 400, "Bad Request");
    }
    const path = url.pathname;
    const dataMatch = DATA_PATH.exec(path);
    const clientMatch = HOST_ID_PATH.exec(path);
    if (path !== "/v1/host/control" && !dataMatch && !clientMatch) {
      return rejectUpgrade(socket, 404, "Not Found");
    }

    const release = this.#preAuth.admit(this.#clientKey(req));
    if (!release) {
      this.metrics.rejections += 1;
      return rejectUpgrade(socket, 429, "Too Many Requests");
    }
    socket.once("close", release);

    if (path === "/v1/host/control") {
      if (this.#controls.size >= this.#config.maxControlConnections) {
        this.metrics.rejections += 1;
        return rejectUpgrade(socket, 503, "Service Unavailable");
      }
      this.#wss.handleUpgrade(req, socket, head, (ws) => this.#onControlSocket(ws, release));
      return;
    }

    if (dataMatch?.[1]) {
      const hookSession = this.#hookSessions.get(dataMatch[1]);
      if (hookSession) {
        const hookToken = decodeBase64url(url.searchParams.get("t") ?? "", 16);
        if (!hookToken || !this.#acceptHookToken(hookSession, hookToken)) {
          return rejectUpgrade(socket, 401, "Unauthorized");
        }
        release();
        this.#wss.handleUpgrade(req, socket, head, (ws) => this.#onHookDataSocket(ws, hookSession));
        return;
      }
      const mcpSession = this.#mcpSessions.get(dataMatch[1]);
      if (mcpSession) {
        const mcpToken = decodeBase64url(url.searchParams.get("t") ?? "", 16);
        if (!mcpToken || !this.#acceptHookToken(mcpSession, mcpToken)) {
          return rejectUpgrade(socket, 401, "Unauthorized");
        }
        release();
        this.#wss.handleUpgrade(req, socket, head, (ws) => this.#onMcpDataSocket(ws, mcpSession));
        return;
      }
      const session = this.#sessions.get(dataMatch[1]);
      const token = decodeBase64url(url.searchParams.get("t") ?? "", 16);
      if (!session || !token || !this.#acceptDataToken(session, token)) {
        return rejectUpgrade(socket, 401, "Unauthorized");
      }
      release();
      this.#wss.handleUpgrade(req, socket, head, (ws) => this.#onDataSocket(ws, session));
      return;
    }

    const hostId = clientMatch?.[1];
    if (!hostId) return rejectUpgrade(socket, 404, "Not Found");
    const peer = url.searchParams.get("peer") === "1";
    if (peer || url.searchParams.get("account") === "1") {
      const accounts = this.#accounts;
      if (!accounts || this.#blocked.has(hostId) || !this.store.getHost(hostId)) {
        return rejectUpgrade(socket, 404, "Not Found");
      }
      if (!peer && !this.#accountAdmissions.tryHit(hostId)) {
        this.metrics.rejections += 1;
        return rejectUpgrade(socket, 429, "Too Many Requests");
      }
      this.#wss.handleUpgrade(req, socket, head, (ws) =>
        this.#onAccountSocket(ws, accounts, hostId, release, peer),
      );
      return;
    }
    if (url.searchParams.get("pairing") === "1") {
      const admission = this.#pairingAdmission(hostId);
      if (admission !== "ok") {
        this.metrics.rejections += 1;
        return admission === "limit"
          ? rejectUpgrade(socket, 429, "Too Many Requests")
          : rejectUpgrade(socket, 404, "Not Found");
      }
      this.#wss.handleUpgrade(req, socket, head, (ws) =>
        this.#onPairingSocket(ws, hostId, release),
      );
      return;
    }
    this.#wss.handleUpgrade(req, socket, head, (ws) => this.#onClientSocket(ws, hostId, release));
  }

  /** Single use: the token is spent the first time it is presented correctly. */
  #acceptDataToken(session: Session, token: Buffer): boolean {
    if (session.ended || session.tokenSpent || session.splice) return false;
    if (this.#now() > session.tokenExpiresAt) return false;
    if (!NodeCrypto.timingSafeEqual(session.token, token)) return false;
    session.tokenSpent = true;
    return true;
  }

  #acceptHookToken(
    session: {
      readonly ended: boolean;
      tokenSpent: boolean;
      readonly tokenExpiresAt: number;
      readonly token: Buffer;
    },
    token: Buffer,
  ): boolean {
    if (session.ended || session.tokenSpent) return false;
    if (this.#now() > session.tokenExpiresAt) return false;
    if (!NodeCrypto.timingSafeEqual(session.token, token)) return false;
    session.tokenSpent = true;
    return true;
  }

  #pairingAdmission(hostId: string): "ok" | "closed" | "limit" {
    const now = this.#now();
    const state = this.#pairing.get(hostId);
    if (this.#blocked.has(hostId)) return "closed";
    if (!this.#controls.has(hostId) || !state || state.expiresAt <= now) return "closed";
    state.attempts = state.attempts.filter((at) => at > now - HOUR_MS);
    if (state.active >= this.#config.pairingMaxConcurrent) return "limit";
    if (state.attempts.length >= this.#config.pairingAttemptsPerHour) return "limit";
    return "ok";
  }

  #onControlSocket(ws: WebSocket, release: () => void): void {
    this.#webSockets.add(ws);
    ws.on("error", () => {});
    ws.once("close", () => {
      this.#webSockets.delete(ws);
      release();
    });
    const nonce = NodeCrypto.randomBytes(NONCE_BYTES);
    const timer = setTimeout(
      () => this.#closeEarly(ws, CLOSE.timeout, "timeout", "auth-timeout"),
      this.#config.authTimeoutMs,
    );
    ws.once("close", () => clearTimeout(timer));
    ws.send(JSON.stringify({ type: "nonce", nonce: base64url(nonce) }));

    let control: Control | null = null;
    let answered = false;
    ws.on("message", (data, isBinary) =>
      this.#guard(ws, () => {
        if (control) {
          this.#onControlMessage(control, data, isBinary);
          return;
        }
        if (answered) return this.#closeEarly(ws, CLOSE.badRequest, "bad-request", "auth-failed");
        answered = true;
        clearTimeout(timer);
        const hostId = this.#authenticateControl(data, isBinary, nonce);
        if (!hostId) return this.#closeEarly(ws, CLOSE.unauthorized, "unauthorized", "auth-failed");
        if (this.#blocked.has(hostId)) {
          return this.#closeEarly(ws, CLOSE.blocked, "blocked", "blocked");
        }
        control = this.#adoptControl(ws, hostId);
        release();
      }),
    );
  }

  #authenticateControl(data: RawData, isBinary: boolean, nonce: Buffer): string | null {
    const text = isMessageText(data, isBinary);
    const body = text ? parseJsonObject(text) : null;
    const claimed = body && hasExactKeys(body, ["type", "hostId", "sig"]) ? body : null;
    const sig = decodeBase64url(claimed?.sig, signatureLength);
    const hostId =
      claimed && claimed.type === "auth" && isId(claimed.hostId) ? claimed.hostId : null;
    const host = hostId ? this.store.getHost(hostId) : undefined;
    const ok = verifySignature(
      "ed25519",
      host?.hk ?? DUMMY_HK,
      signingInput(LABELS.hostControl, hostId ?? "", nonce),
      sig ?? Buffer.alloc(signatureLength),
    );
    return host && hostId && sig && ok ? hostId : null;
  }

  #adoptControl(ws: WebSocket, hostId: string): Control {
    if (!setMaxPayload(ws, this.#config.controlMaxPayload)) {
      return {
        hostId,
        ws,
        accounted: true,
        messages: new SlidingWindow(MINUTE_MS, 0, this.#now),
        hostName: null,
      };
    }
    const previous = this.#controls.get(hostId);
    const control: Control = {
      hostId,
      ws,
      accounted: false,
      messages: new SlidingWindow(MINUTE_MS, this.#config.controlMessagesPerMinute, this.#now),
      hostName: null,
    };
    this.#controls.set(hostId, control);
    if (previous) {
      // 新しい control が `hooks-open` / `mcp-open` を送り直すまで、受け口は閉じておく（オフにしたホストへ
      // 送り続けない）。古い control へ送った `session-open` には、もう誰も答えない。
      this.#closeHooks(hostId, true);
      this.#closeMcp(hostId, true);
      previous.accounted = true;
      this.metrics.recordDisconnect("replaced");
      previous.ws.close(CLOSE.replaced, "replaced");
    }
    this.store.touchHost(hostId, Math.floor(this.#now() / DAY_MS));
    this.#track(ws, () => {
      this.metrics.recordDisconnect("ping-timeout");
      control.accounted = true;
      ws.terminate();
    });
    ws.once("close", () => {
      if (this.#controls.get(hostId) === control) {
        this.#controls.delete(hostId);
        this.#closeHooks(hostId, true);
        this.#closeMcp(hostId, true);
        const state = this.#pairing.get(hostId);
        if (state) state.expiresAt = 0;
        for (const session of this.#hostSessions.get(hostId) ?? []) {
          if (!session.splice) {
            this.#endSession(session, "host-offline", CLOSE.hostOffline, "host-offline");
          }
        }
      }
      if (!control.accounted) this.metrics.recordDisconnect("normal");
    });
    ws.send(JSON.stringify({ type: "ready" }));
    return control;
  }

  /** 受け口の登録を消し、フックのセッションを終える。`closeActive` はブロック時に進行中データソケットも切る。 */
  #closeHooks(hostId: string, closeActive = false): void {
    this.#hooks.close(hostId);
    for (const session of this.#hookSessions.values()) {
      if (session.hostId === hostId && (closeActive || session.ws === null)) {
        session.settle({ kind: "offline" });
      }
    }
  }

  #closeMcp(hostId: string, closeActive = false): void {
    this.#mcp.close(hostId);
    for (const session of this.#mcpSessions.values()) {
      if (session.hostId === hostId && (closeActive || session.ws === null)) {
        session.settle({ kind: session.headSent ? "gone" : "offline", bytesOut: session.bytesOut });
      }
    }
  }

  #onControlMessage(control: Control, data: RawData, isBinary: boolean): void {
    const text = isMessageText(data, isBinary);
    const body = text ? parseJsonObject(text) : null;
    // 置き換わった古い control から遅れて届いたものは、新しい control の状態を変えさせない。
    // `revoke` だけは通す。署名付きで何度効かせても同じで、ホストはつなぎ直しても送り直さない。
    if (this.#controls.get(control.hostId) !== control) {
      if (body?.type === "revoke" && control.messages.tryHit("messages")) {
        this.#applyRevocation(control.hostId, body.deviceId, body.issuedAt, body.sig);
      }
      return;
    }
    if (!control.messages.tryHit("messages")) {
      this.metrics.rejections += 1;
      return this.#closeControl(control, CLOSE.limit, "limit");
    }
    if (!body || typeof body.type !== "string") {
      return this.#closeControl(control, CLOSE.badRequest, "bad-request");
    }
    switch (body.type) {
      case "pairing-open": {
        const requested = body.expiresAt;
        if (typeof requested !== "number" || !Number.isSafeInteger(requested)) {
          return this.#closeControl(control, CLOSE.badRequest, "bad-request");
        }
        const now = this.#now();
        const state = this.#pairing.get(control.hostId) ?? {
          expiresAt: 0,
          attempts: [],
          active: 0,
        };
        state.expiresAt = Math.min(requested, now + this.#config.pairingWindowMaxMs);
        this.#pairing.set(control.hostId, state);
        return;
      }
      case "pairing-close": {
        const state = this.#pairing.get(control.hostId);
        if (state) state.expiresAt = 0;
        return;
      }
      case "grant-register":
        return this.#registerGrant(control, body);
      case "hooks-open":
        return this.#openHooks(control, body);
      case "hooks-close":
        return this.#closeHooks(control.hostId, true);
      case "mcp-open":
        return this.#openMcp(control, body);
      case "mcp-close":
        return this.#closeMcp(control.hostId, true);
      case "host-label": {
        if (
          !hasExactKeys(body, ["type", "hostName"]) ||
          (body.hostName !== null && typeof body.hostName !== "string")
        ) {
          control.ws.send(JSON.stringify({ type: "error", code: "invalid-host-label" }));
          return;
        }
        control.hostName = sanitizeHostLabel(body.hostName);
        return;
      }
      case "revoke": {
        const ok = this.#applyRevocation(control.hostId, body.deviceId, body.issuedAt, body.sig);
        if (!ok) control.ws.send(JSON.stringify({ type: "error", code: "invalid-revocation" }));
        return;
      }
      default:
        return this.#closeControl(control, CLOSE.badRequest, "bad-request");
    }
  }

  /** 受け口の鍵は、ホストの `Hk` と送られた salt から、リレーが自分で計算し直す。 */
  #openHooks(control: Control, body: Record<string, unknown>): void {
    const reply = (code: string) => control.ws.send(JSON.stringify({ type: "error", code }));
    if (!this.#config.hookIngress) return reply("hooks-disabled");
    const salt = hasExactKeys(body, ["type", "salt"])
      ? decodeBase64url(body.salt, HOOK_SALT_BYTES)
      : null;
    const host = this.store.getHost(control.hostId);
    if (!salt || !host) return reply("invalid-hooks");
    this.#hooks.open(control.hostId, hookIngressKey(host.hk, salt));
  }

  #openMcp(control: Control, body: Record<string, unknown>): void {
    const reply = (code: string) => control.ws.send(JSON.stringify({ type: "error", code }));
    if (!this.#config.mcpIngress) return reply("mcp-disabled");
    const salt = hasExactKeys(body, ["type", "salt"])
      ? decodeBase64url(body.salt, MCP_SALT_BYTES)
      : null;
    const host = this.store.getHost(control.hostId);
    if (!salt || !host) return reply("invalid-mcp");
    this.#mcp.open(control.hostId, mcpIngressKey(host.hk, salt));
  }

  #registerGrant(control: Control, body: Record<string, unknown>): void {
    const reply = (code: string) => control.ws.send(JSON.stringify({ type: "error", code }));
    const grant = hasExactKeys(body, ["type", "grant", "dk"]) ? parseGrant(body.grant) : null;
    const host = this.store.getHost(control.hostId);
    if (!grant || !host || grant.hostId !== control.hostId) return reply("invalid-grant");
    const dk = decodeBase64url(body.dk, keyLength(grant.alg));
    if (!dk || deviceIdOf(grant.alg, dk) !== grant.deviceId) return reply("invalid-grant");
    if (!verifyGrantSignature(grant, host.hk)) return reply("invalid-grant");
    const now = this.#now();
    if (grant.expiresAt <= now) return reply("invalid-grant");
    if (!this.store.hasGrant(control.hostId, grant.deviceId)) {
      if (this.store.liveGrantCount(control.hostId, now) >= this.#config.maxGrantsPerHost) {
        return reply("limit");
      }
      if (this.store.grantCount(control.hostId) >= this.#config.maxGrantRowsPerHost) {
        this.store.deleteDeadGrants(control.hostId, now);
        if (this.store.grantCount(control.hostId) >= this.#config.maxGrantRowsPerHost) {
          return reply("limit");
        }
      }
    }
    this.store.upsertGrant({
      hostId: grant.hostId,
      deviceId: grant.deviceId,
      dk,
      alg: grant.alg,
      grantJson: JSON.stringify(grant),
      issuedAt: grant.issuedAt,
      expiresAt: grant.expiresAt,
    });
    if (this.#accounts && grant.issuedAt <= now + GRANT_FUTURE_SKEW_MS) {
      const revokedAt = this.store.getRevokedAt(grant.hostId, grant.deviceId);
      if (revokedAt === undefined || grant.issuedAt > revokedAt)
        this.store.confirmPairing(grant.hostId, grant.deviceId, now);
    }
  }

  #closeControl(control: Control, code: number, text: string): void {
    control.ws.close(code, text);
  }

  #closeEarly(ws: WebSocket, code: number, text: string, reason: DisconnectReason): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    this.metrics.recordDisconnect(reason);
    ws.close(code, text);
  }

  #onClientSocket(ws: WebSocket, hostId: string, release: () => void): void {
    this.#webSockets.add(ws);
    ws.on("error", () => {});
    ws.once("close", () => {
      this.#webSockets.delete(ws);
      release();
    });
    const nonce = NodeCrypto.randomBytes(NONCE_BYTES);
    const timer = setTimeout(
      () => this.#closeEarly(ws, CLOSE.timeout, "timeout", "auth-timeout"),
      this.#config.authTimeoutMs,
    );
    ws.once("close", () => clearTimeout(timer));
    ws.send(JSON.stringify({ type: "nonce", nonce: base64url(nonce) }));

    let answered = false;
    ws.on("message", (data, isBinary) =>
      this.#guard(ws, () => {
        if (answered) return this.#closeEarly(ws, CLOSE.badRequest, "bad-request", "auth-failed");
        answered = true;
        clearTimeout(timer);
        const verdict = this.#authenticateClient(hostId, nonce, data, isBinary);
        if (verdict.kind === "bad-request") {
          return this.#closeEarly(ws, CLOSE.badRequest, "bad-request", "auth-failed");
        }
        if (verdict.kind === "unauthorized") {
          return this.#closeEarly(ws, CLOSE.unauthorized, "unauthorized", "auth-failed");
        }
        if (verdict.kind === "revoked") {
          return this.#closeEarly(ws, CLOSE.revoked, "revoked", "revoked");
        }
        if (verdict.kind === "expired") {
          return this.#closeEarly(ws, CLOSE.grantExpired, "grant-expired", "auth-failed");
        }
        release();
        this.#openSession(ws, hostId, "client", verdict.deviceId);
      }),
    );
  }

  #authenticateClient(
    hostId: string,
    nonce: Buffer,
    data: RawData,
    isBinary: boolean,
  ): { kind: "bad-request" } | DeviceCheck {
    const text = isMessageText(data, isBinary);
    const body = text ? parseJsonObject(text) : null;
    if (
      !body ||
      !hasExactKeys(body, ["type", "alg", "dk", "grant", "sig"]) ||
      body.type !== "auth"
    ) {
      return { kind: "bad-request" };
    }
    const alg = body.alg;
    if (!isDeviceAlg(alg)) return { kind: "bad-request" };
    const dk = decodeBase64url(body.dk, keyLength(alg));
    const sig = decodeBase64url(body.sig, signatureLength);
    if (!dk || !sig) return { kind: "bad-request" };
    return this.#checkDevice(
      hostId,
      alg,
      dk,
      body.grant,
      (deviceId) => signingInput(LABELS.client, hostId, deviceId, nonce),
      sig,
    );
  }

  /**
   * `?account=1`: a device that signed in knocks on one of its account's hosts. The relay checks
   * the host-access ticket and the device's signature, then opens an anonymous E2E session like
   * pairing. The host checks the ticket again and asks its user (spec section 20.3).
   */
  #onAccountSocket(
    ws: WebSocket,
    accounts: AccountService,
    hostId: string,
    release: () => void,
    peer: boolean,
  ): void {
    this.#webSockets.add(ws);
    ws.on("error", () => {});
    ws.once("close", () => {
      this.#webSockets.delete(ws);
      release();
    });
    const nonce = NodeCrypto.randomBytes(NONCE_BYTES);
    const timer = setTimeout(
      () => this.#closeEarly(ws, CLOSE.timeout, "timeout", "auth-timeout"),
      this.#config.authTimeoutMs,
    );
    ws.once("close", () => clearTimeout(timer));
    ws.send(JSON.stringify({ type: "nonce", nonce: base64url(nonce) }));
    let answered = false;
    ws.on("message", (data, isBinary) =>
      this.#guard(ws, () => {
        if (answered) return this.#closeEarly(ws, CLOSE.badRequest, "bad-request", "auth-failed");
        answered = true;
        clearTimeout(timer);
        const text = isMessageText(data, isBinary);
        const body = text ? parseJsonObject(text) : null;
        if (
          !body ||
          !hasExactKeys(body, ["type", "alg", "dk", "token", "sig"]) ||
          body.type !== "auth" ||
          !isDeviceAlg(body.alg)
        ) {
          return this.#closeEarly(ws, CLOSE.badRequest, "bad-request", "auth-failed");
        }
        const dk = decodeBase64url(body.dk, keyLength(body.alg));
        const sig = decodeBase64url(body.sig, signatureLength);
        const deviceId = dk ? deviceIdOf(body.alg, dk) : "";
        if (peer) {
          const owner = body.token;
          const source = dk && body.alg === "ed25519" ? hostIdOf(dk) : null;
          if (
            !dk ||
            !sig ||
            !source ||
            source === hostId ||
            !isId(owner) ||
            !verifySignature(
              "ed25519",
              dk,
              signingInput("k3relay-v1/peer", hostId, owner, nonce),
              sig,
            ) ||
            this.#blocked.has(source) ||
            !this.store.getHost(source) ||
            !this.store.accountHasHost(owner, source) ||
            !this.store.accountHasHost(owner, hostId)
          ) {
            return this.#closeEarly(ws, CLOSE.unauthorized, "unauthorized", "auth-failed");
          }
          release();
          this.#openSession(ws, hostId, "peer", deviceId, { owner, source });
          return;
        }
        const signed =
          dk !== null &&
          sig !== null &&
          verifySignature(
            body.alg,
            dk,
            signingInput(ACCOUNT_LABELS.client, hostId, deviceId, nonce),
            sig,
          );
        if (!signed || !accounts.admits(body.token, hostId, deviceId)) {
          return this.#closeEarly(ws, CLOSE.unauthorized, "unauthorized", "auth-failed");
        }
        const waiting = [...(this.#hostSessions.get(hostId) ?? [])].filter(
          (session) => session.kind === "account",
        ).length;
        if (waiting >= this.#config.accountMaxConcurrentPerHost) {
          this.metrics.rejections += 1;
          return this.#closeEarly(ws, CLOSE.limit, "limit", "limit");
        }
        release();
        this.#openSession(ws, hostId, "account", deviceId);
      }),
    );
  }

  #onPairingSocket(ws: WebSocket, hostId: string, release: () => void): void {
    this.#webSockets.add(ws);
    ws.on("error", () => {});
    ws.once("close", () => {
      this.#webSockets.delete(ws);
      release();
    });
    release();
    const state = this.#pairing.get(hostId);
    if (state) state.attempts.push(this.#now());
    this.#openSession(ws, hostId, "pairing", null);
  }

  #removeAccountHost(owner: string, hostId: string): void {
    this.store.removeAccountHost(owner, hostId);
    this.#closePeerSessions(owner, hostId);
  }

  #closePeerSessions(owner: string | undefined, hostId?: string): void {
    for (const session of this.#sessions.values()) {
      if (
        session.peer &&
        (owner === undefined || session.peer.owner === owner) &&
        (hostId === undefined || session.hostId === hostId || session.peer.source === hostId)
      ) {
        this.#endSession(session, "revoked", CLOSE.revoked, "revoked");
      }
    }
  }

  /** Creates the session for an accepted client, and tells the host to open its data socket. */
  #openSession(
    ws: WebSocket,
    hostId: string,
    kind: Session["kind"],
    deviceId: string | null,
    peer?: Session["peer"],
  ): void {
    const config = this.#config;
    if (this.#blocked.has(hostId)) {
      return this.#closeEarly(ws, CLOSE.blocked, "blocked", "blocked");
    }
    const control = this.#controls.get(hostId);
    if (!control || control.ws.readyState !== WebSocket.OPEN) {
      return this.#closeEarly(ws, CLOSE.hostOffline, "host-offline", "host-offline");
    }
    const hostSessions = this.#hostSessions.get(hostId) ?? new Set<Session>();
    const deviceKey = `${hostId}:${deviceId ?? ""}`;
    const state = this.#pairing.get(hostId);
    if (
      this.#sessions.size >= config.maxSessions ||
      hostSessions.size >= config.maxSessionsPerHost ||
      (deviceId !== null &&
        (this.#deviceSessions.get(deviceKey) ?? 0) >= config.maxSessionsPerDevice) ||
      (kind === "pairing" && state && state.active >= config.pairingMaxConcurrent)
    ) {
      this.metrics.rejections += 1;
      return this.#closeEarly(ws, CLOSE.limit, "limit", "limit");
    }
    // Degraded mode (spec section 9): the lowest-priority hosts wait until the month turns.
    if (!this.#traffic.admitsNewSession(this.#policy(hostId).baseWeight)) {
      this.metrics.rejections += 1;
      return this.#closeEarly(ws, CLOSE.limit, "degraded", "degraded");
    }

    const token = NodeCrypto.randomBytes(16);
    const session: Session = {
      ...(peer ? { peer } : {}),
      openedAt: this.#now(),
      id: NodeCrypto.randomBytes(16).toString("hex"),
      hostId,
      kind,
      deviceId,
      token,
      tokenSpent: false,
      tokenExpiresAt: this.#now() + config.dataTokenTtlMs,
      client: ws,
      early: [],
      earlyBytes: 0,
      hostWs: null,
      splice: null,
      ended: false,
      setupTimer: null,
      lifetimeTimer: null,
    };
    this.#sessions.set(session.id, session);
    hostSessions.add(session);
    this.#hostSessions.set(hostId, hostSessions);
    if (deviceId !== null)
      this.#deviceSessions.set(deviceKey, (this.#deviceSessions.get(deviceKey) ?? 0) + 1);
    if (kind === "pairing" && state) state.active += 1;
    this.metrics.recordSessionOpened();

    if (!setMaxPayload(ws, config.postAuthMaxPayload)) {
      this.#finishSession(session, "error");
      return;
    }
    ws.removeAllListeners("message");
    ws.on("message", (data, isBinary) => {
      if (session.splice) return;
      session.earlyBytes += (data as Buffer).length;
      if (session.earlyBytes > MAX_EARLY_BYTES) {
        this.#endSession(session, "oversize", 1009, "too-large");
        return;
      }
      session.early.push({ data: data as Buffer, isBinary });
    });
    ws.once("close", (code) => {
      if (!session.splice) this.#finishSession(session, "normal", "client", code);
    });
    this.#track(ws, () =>
      this.#endSession(session, "ping-timeout", 1001, "ping-timeout", "client-ping-timeout"),
    );

    session.setupTimer = setTimeout(
      () => this.#endSession(session, "setup-timeout", CLOSE.timeout, "timeout"),
      config.sessionSetupMs,
    );
    session.setupTimer.unref();
    if (kind === "pairing" || kind === "account") {
      session.lifetimeTimer = setTimeout(
        () => this.#endSession(session, "normal", 1000, `${kind}-expired`),
        kind === "pairing" ? config.pairingSessionMaxMs : config.accountSessionMaxMs,
      );
      session.lifetimeTimer.unref();
    }

    control.ws.send(
      JSON.stringify({
        type: "session-open",
        sessionId: session.id,
        token: base64url(token),
        kind,
        ...(deviceId === null ? {} : { deviceId }),
      }),
    );
    ws.send(JSON.stringify({ type: "accepted" }));
  }

  #onDataSocket(ws: WebSocket, session: Session): void {
    this.#webSockets.add(ws);
    ws.on("error", () => {});
    ws.once("close", () => {
      this.#webSockets.delete(ws);
    });
    if (session.ended) {
      ws.close(1000, "closed");
      return;
    }
    if (!setMaxPayload(ws, this.#config.postAuthMaxPayload)) return;
    session.hostWs = ws;
    if (session.setupTimer) clearTimeout(session.setupTimer);
    session.setupTimer = null;
    this.#track(ws, () =>
      this.#endSession(session, "ping-timeout", 1001, "ping-timeout", "host-ping-timeout"),
    );

    const splice = new Splice(
      {
        config: this.#config,
        scheduler: this.#scheduler,
        throttle: this.#throttle,
        budget: this.#budget,
        usage: this.#usage,
        metrics: this.metrics,
        events: this.events,
        hostWeight: (hostId) => this.#policy(hostId).weight,
      },
      session.id,
      session.hostId,
      session.client,
      ws,
      (reason, source, code) => this.#finishSession(session, reason, source, code),
    );
    session.splice = splice;
    session.client.removeAllListeners("message");
    splice.start(session.early.splice(0));
    this.events.emit("spliced", { sessionId: session.id });
  }

  /** Ends a session from the relay's side. Safe to call more than once. */
  #endSession(
    session: Session,
    reason: DisconnectReason,
    code: number,
    text: string,
    source: AccountEndSource = "relay",
  ): void {
    if (session.ended) return;
    if (session.splice) {
      session.splice.end(reason, code, text, undefined, source);
      return;
    }
    this.#finishSession(session, reason, source, code);
    if (session.client.readyState === WebSocket.OPEN) session.client.close(code, text);
    if (session.hostWs && session.hostWs.readyState === WebSocket.OPEN) {
      session.hostWs.close(code, text);
    }
  }

  #finishSession(
    session: Session,
    reason: DisconnectReason,
    source: AccountEndSource = "relay",
    code?: number,
  ): void {
    if (session.ended) return;
    session.ended = true;
    if (session.kind === "account")
      this.metrics.recordAccountDisconnect(source, reason, this.#now() - session.openedAt, code);
    this.metrics.recordDisconnect(reason);
    if (session.setupTimer) clearTimeout(session.setupTimer);
    if (session.lifetimeTimer) clearTimeout(session.lifetimeTimer);
    this.#sessions.delete(session.id);
    const hostSessions = this.#hostSessions.get(session.hostId);
    hostSessions?.delete(session);
    if (hostSessions?.size === 0) this.#hostSessions.delete(session.hostId);
    if (session.deviceId !== null) {
      const key = `${session.hostId}:${session.deviceId}`;
      const remaining = (this.#deviceSessions.get(key) ?? 1) - 1;
      if (remaining <= 0) this.#deviceSessions.delete(key);
      else this.#deviceSessions.set(key, remaining);
    }
    if (session.kind === "pairing") {
      const state = this.#pairing.get(session.hostId);
      if (state) state.active = Math.max(0, state.active - 1);
    }
  }
}

function errorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : "unknown";
}
