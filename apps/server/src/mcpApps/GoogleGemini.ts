// oxlint-disable-next-line effecttsgo/node-builtin-import -- PKCE チャレンジ・定数時間 state 照合・一時 ID 生成に必要。
import * as NodeCrypto from "node:crypto";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- OAuth ループバック応答を受ける一時ローカルサーバーに必要。
import * as NodeHttp from "node:http";
import * as NodeHttp2 from "node:http2";
import type {
  GoogleGeminiModel,
  GoogleGeminiOperation,
  GoogleUsageResult,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { ServerSecretStore } from "../auth/ServerSecretStore.ts";
import { ServerConfig } from "../config.ts";
import { GeminiSignedOut, runGeminiBrowser } from "./geminiBrowser.ts";
import { readClient } from "./GoogleWorkspace.ts";
import { ExternalLauncher } from "../process/externalLauncher.ts";
import {
  buildImageGenerationPrompt,
  buildProcessQueryWire,
  buildUserStatusRequest,
  decodeGeminiSubscriptionTier,
  decodeGeminiUsageInfo,
  decodeProcessQueryFrame,
  detectImageInfo,
  frameGrpcMessage,
  GrpcFrameReader,
  MAX_GRPC_RESPONSE_BYTES,
  normalizePublicYouTubeUrl,
  stripGeneratedImagePlaceholders,
  validateGeneratedImageUrl,
  type DecodedGeminiSource,
  type GeminiBalanceRow,
  type UploadedGeminiAttachment,
} from "./googleGeminiProtocol.ts";
import { GOOGLE_OAUTH_HTML_HEADERS, renderGoogleOAuthHtml } from "./googleOAuthHtml.ts";

export * from "./googleGeminiProtocol.ts";

const GEMINI_SECRET_KEY = "google-gemini-web-oauth";
const AUTH_URL = "https://accounts.google.com/o/oauth2/auth";
const TOKEN_URL = "https://www.googleapis.com/oauth2/v4/token";
const ROBIN_ORIGIN = "https://robinfrontend-pa.googleapis.com";
const UPLOAD_ORIGIN = "https://push.clients6.google.com";
const USAGE_INFO_RPC = "/assistant.mobile.robin.RobinService/GetUsageInfo";
const USER_STATUS_RPC = "/assistant.mobile.robin.RobinService/GetUserStatus";
const PROCESS_QUERY_RPC = "/assistant.mobile.robin.RobinService/ProcessQuery";
const USER_AGENT = "k3code-gemini/1.0";
const LOGIN_SCOPE = "https://www.googleapis.com/auth/flexible-api";
const QUOTA_SCOPES = [
  "https://www.googleapis.com/auth/assistant",
  "https://www.googleapis.com/auth/gemini",
] as const;

const MAX_UPLOAD_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_GENERATED_IMAGE_BYTES = 20 * 1024 * 1024;

export interface GeminiOAuthClient {
  readonly clientId: string;
  readonly clientSecret: string;
}

const StoredTokenSchema = Schema.Struct({
  refreshToken: Schema.NonEmptyString,
  accessToken: Schema.optional(Schema.String),
  expiresAtMs: Schema.optional(Schema.Number),
  agent: Schema.optional(Schema.Boolean),
  youtube: Schema.optional(Schema.Boolean),
});
type StoredToken = typeof StoredTokenSchema.Type;
const StoredTokenJson = Schema.fromJsonString(StoredTokenSchema);
const decodeStoredToken = Schema.decodeEffect(StoredTokenJson);
const encodeStoredToken = Schema.encodeEffect(StoredTokenJson);

class GeminiFailure extends Schema.TaggedError<GeminiFailure>()("GeminiFailure", {
  reason: Schema.Literals(["auth", "permission", "unavailable", "missing", "invalid", "failed"]),
}) {}
const isSignedOut = Schema.is(GeminiSignedOut);
const isGeminiFailure = Schema.is(GeminiFailure);
const failReason = (reason: GeminiFailure["reason"]) => new GeminiFailure({ reason });

const lock = Semaphore.makeUnsafe(1);
const browserLock = Semaphore.makeUnsafe(1);

declare const __K3CODE_GEMINI_OAUTH_CLIENT__: string | undefined;
const bundledGeminiClient =
  typeof __K3CODE_GEMINI_OAUTH_CLIENT__ === "string" ? __K3CODE_GEMINI_OAUTH_CLIENT__ : "";

export function parseGeminiOAuthClientJson(raw: string): GeminiOAuthClient | null {
  if (!raw.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(raw.replace(/^\uFEFF/, ""));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const container =
      "installed" in parsed &&
      parsed.installed &&
      typeof parsed.installed === "object" &&
      !Array.isArray(parsed.installed)
        ? (parsed.installed as Record<string, unknown>)
        : (parsed as Record<string, unknown>);
    const clientIdRaw =
      typeof container.client_id === "string"
        ? container.client_id
        : typeof container.clientId === "string"
          ? container.clientId
          : "";
    const clientSecretRaw =
      typeof container.client_secret === "string"
        ? container.client_secret
        : typeof container.clientSecret === "string"
          ? container.clientSecret
          : "";
    const clientId = clientIdRaw.trim();
    const clientSecret = clientSecretRaw.trim();
    if (!clientId) return null;
    return { clientId, clientSecret };
  } catch {
    return null;
  }
}

const GEMINI_CLIENT_FILE = "gemini-oauth.json";

const readGeminiOAuthClient = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig;
  const file = path.join(config.secretsDir, GEMINI_CLIENT_FILE);
  if (yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false))) {
    const raw = yield* fs.readFileString(file).pipe(Effect.orElseSucceed(() => ""));
    const parsed = parseGeminiOAuthClientJson(raw);
    if (parsed) return Option.some(parsed);
  }
  const envClientId = (yield* Config.String("GEMINI_OAUTH_CLIENT_ID").pipe(
    Config.withDefault(""),
  )).trim();
  if (envClientId) {
    const envClientSecret = Redacted.value(
      yield* Config.Redacted("GEMINI_OAUTH_CLIENT_SECRET").pipe(
        Config.withDefault(Redacted.make("")),
      ),
    ).trim();
    return Option.some({
      clientId: envClientId,
      clientSecret: envClientSecret,
    });
  }
  const bundled = parseGeminiOAuthClientJson(bundledGeminiClient);
  if (bundled) return Option.some(bundled);
  return Option.map(yield* readClient, (client) => ({
    clientId: client.client_id,
    clientSecret: client.client_secret,
  }));
});

/**
 * Stores the client a user pastes into their client: Google's own OAuth client for an installed
 * app, in the file this server reads first. Only the two fields the flow needs are kept.
 */
const saveGeminiOAuthClient = Effect.fn("GoogleGemini.saveOAuthClient")(
  function* (clientJson: string) {
    const client = parseGeminiOAuthClientJson(clientJson);
    if (client === null || !client.clientSecret) return "invalid" as const;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const config = yield* ServerConfig;
    const file = path.join(config.secretsDir, GEMINI_CLIENT_FILE);
    // oxlint-disable-next-line effecttsgo/global-json-in-effect -- Google のクライアント JSON 形式をそのまま書き戻す。
    const raw = JSON.stringify({ installed: client });
    const temporary = `${file}.tmp`;
    yield* fs.makeDirectory(config.secretsDir, { recursive: true }).pipe(Effect.ignore);
    yield* fs.writeFileString(temporary, raw);
    yield* fs.chmod(temporary, 0o600).pipe(Effect.ignore);
    yield* fs.rename(temporary, file);
    yield* fs.chmod(file, 0o600).pipe(Effect.ignore);
    return "saved" as const;
  },
  Effect.orElseSucceed(() => "failed" as const),
);

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && NodeCrypto.timingSafeEqual(a, b);
}

interface TokenExchangeResponse {
  readonly accessToken: string;
  readonly refreshToken: string | null;
  readonly expiresInSeconds: number | null;
}

async function exchangeOAuthToken(
  params: URLSearchParams,
  signal: AbortSignal,
): Promise<TokenExchangeResponse> {
  // oxlint-disable-next-line effecttsgo/global-fetch -- OAuth トークン交換と AbortSignal を直結させる境界。
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params,
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  });
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw failReason("failed");
  }
  const record =
    data && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : {};
  if (!response.ok || typeof record.access_token !== "string" || !record.access_token) {
    const code = typeof record.error === "string" ? record.error : "";
    if (
      response.status === 401 ||
      code === "invalid_grant" ||
      code === "invalid_client" ||
      code === "unauthorized_client" ||
      code === "access_denied"
    ) {
      throw failReason("auth");
    }
    throw failReason("failed");
  }
  const expiresRaw = Number(record.expires_in);
  return {
    accessToken: record.access_token,
    refreshToken:
      typeof record.refresh_token === "string" && record.refresh_token
        ? record.refresh_token
        : null,
    expiresInSeconds: Number.isFinite(expiresRaw) && expiresRaw > 0 ? expiresRaw : null,
  };
}

function computeExpiresAtMs(nowMs: number, expiresInSeconds: number | null): number {
  const ttlSeconds = expiresInSeconds !== null && expiresInSeconds > 0 ? expiresInSeconds : 3600;
  return nowMs + Math.max(60, ttlSeconds - 300) * 1000;
}

async function refreshScopedAccessToken(
  client: GeminiOAuthClient,
  refreshToken: string,
  nowMs: number,
  signal: AbortSignal,
): Promise<{ readonly accessToken: string; readonly expiresAtMs: number }> {
  const params = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: client.clientId,
    refresh_token: refreshToken,
    scope: QUOTA_SCOPES.join(" "),
  });
  if (client.clientSecret) params.set("client_secret", client.clientSecret);
  const grant = await exchangeOAuthToken(params, signal);
  return {
    accessToken: grant.accessToken,
    expiresAtMs: computeExpiresAtMs(nowMs, grant.expiresInSeconds),
  };
}

export type Http2Connector = (origin: string) => NodeHttp2.ClientHttp2Session;

async function callRobinUnaryGrpc(
  accessToken: string,
  rpcPath: string,
  requestPayload: Buffer,
  options?: {
    readonly signal?: AbortSignal | undefined;
    readonly timeoutMs?: number | undefined;
    readonly connect?: Http2Connector | undefined;
  },
): Promise<Buffer> {
  if (!accessToken || accessToken.length > 65_536 || /\s/.test(accessToken)) {
    throw failReason("auth");
  }
  const signal = options?.signal;
  const timeoutMs = options?.timeoutMs ?? 10_000;
  const connect = options?.connect ?? ((origin: string) => NodeHttp2.connect(origin));
  if (signal?.aborted) throw failReason("failed");
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

  return new Promise<Buffer>((resolve, reject) => {
    let session: NodeHttp2.ClientHttp2Session | undefined;
    let stream: NodeHttp2.ClientHttp2Stream | undefined;
    let settled = false;
    let httpStatus: number | null = null;
    let grpcStatus: number | null = null;
    let receivedBytes = 0;
    const messages: Buffer[] = [];
    const reader = new GrpcFrameReader();

    const finish = (err: GeminiFailure | null, result?: Buffer) => {
      if (settled) return;
      settled = true;
      combinedSignal.removeEventListener("abort", onAbort);
      try {
        stream?.close(
          err ? NodeHttp2.constants.NGHTTP2_CANCEL : NodeHttp2.constants.NGHTTP2_NO_ERROR,
        );
      } catch {
        // ignore close errors during teardown
      }
      try {
        session?.destroy();
      } catch {
        // ignore destroy errors during teardown
      }
      if (err) reject(err);
      else if (result) resolve(result);
      else reject(failReason("unavailable"));
    };

    const onAbort = () => finish(failReason(timeoutSignal.aborted ? "unavailable" : "failed"));

    const inspectHeaders = (headers: NodeHttp2.IncomingHttpHeaders) => {
      if (headers[":status"] !== undefined) {
        httpStatus = Number(headers[":status"]);
        if (httpStatus === 401 || httpStatus === 403) {
          finish(failReason("auth"));
          return;
        }
        if (httpStatus !== 200) {
          finish(failReason("unavailable"));
          return;
        }
      }
      if (headers["grpc-status"] !== undefined) {
        const raw = String(headers["grpc-status"]);
        if (!/^\d{1,2}$/.test(raw) || Number(raw) > 16) {
          finish(failReason("unavailable"));
          return;
        }
        grpcStatus = Number(raw);
        if (grpcStatus === 7 || grpcStatus === 16) {
          finish(failReason("auth"));
          return;
        }
        if (grpcStatus !== 0) {
          finish(failReason("unavailable"));
        }
      }
    };

    combinedSignal.addEventListener("abort", onAbort, { once: true });

    try {
      session = connect(ROBIN_ORIGIN);
      session.on("error", () => finish(failReason("unavailable")));
      stream = session.request({
        ":method": "POST",
        ":path": rpcPath,
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/grpc",
        te: "trailers",
        "grpc-timeout": `${timeoutMs}m`,
        "user-agent": USER_AGENT,
      });
      stream.on("response", inspectHeaders);
      stream.on("trailers", inspectHeaders);
      stream.on("data", (chunk: Buffer | string) => {
        if (settled) return;
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        receivedBytes += buf.length;
        if (receivedBytes > MAX_GRPC_RESPONSE_BYTES) {
          finish(failReason("unavailable"));
          return;
        }
        try {
          messages.push(...reader.push(buf));
          if (messages.length > 1) finish(failReason("unavailable"));
        } catch {
          finish(failReason("unavailable"));
        }
      });
      stream.on("error", () => finish(failReason("unavailable")));
      stream.on("close", () => {
        if (!settled) finish(failReason("unavailable"));
      });
      stream.on("end", () => {
        if (settled) return;
        try {
          reader.finish();
          if (httpStatus !== 200 || grpcStatus !== 0 || messages.length !== 1 || !messages[0]) {
            finish(failReason("unavailable"));
            return;
          }
          finish(null, messages[0]);
        } catch {
          finish(failReason("unavailable"));
        }
      });
      stream.end(frameGrpcMessage(requestPayload));
    } catch {
      finish(failReason("unavailable"));
    }
  });
}

interface ProcessQueryTurnResult {
  readonly text: string;
  readonly model: string | null;
  readonly sources: readonly DecodedGeminiSource[];
  readonly generatedImageUrls: readonly string[];
}

async function runProcessQueryTurn(
  accessToken: string,
  wire: Buffer,
  options?: {
    readonly signal?: AbortSignal | undefined;
    readonly timeoutMs?: number | undefined;
    readonly connect?: Http2Connector | undefined;
  },
): Promise<ProcessQueryTurnResult> {
  if (!accessToken || accessToken.length > 65_536 || /\s/.test(accessToken)) {
    throw failReason("auth");
  }
  const signal = options?.signal;
  const timeoutMs = options?.timeoutMs ?? 180_000;
  const connect = options?.connect ?? ((origin: string) => NodeHttp2.connect(origin));
  if (signal?.aborted) throw failReason("failed");
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

  return new Promise<ProcessQueryTurnResult>((resolve, reject) => {
    let session: NodeHttp2.ClientHttp2Session | undefined;
    let stream: NodeHttp2.ClientHttp2Stream | undefined;
    let settled = false;
    let httpStatus: number | null = null;
    let grpcStatus: number | null = null;
    let receivedBytes = 0;
    let latestText = "";
    let latestModel: string | null = null;
    let latestSources: readonly DecodedGeminiSource[] = [];
    let latestImageUrls: readonly string[] = [];
    const reader = new GrpcFrameReader();

    const finish = (err: GeminiFailure | null, result?: ProcessQueryTurnResult) => {
      if (settled) return;
      settled = true;
      combinedSignal.removeEventListener("abort", onAbort);
      try {
        stream?.close(
          err ? NodeHttp2.constants.NGHTTP2_CANCEL : NodeHttp2.constants.NGHTTP2_NO_ERROR,
        );
      } catch {
        // ignore close errors during teardown
      }
      try {
        session?.destroy();
      } catch {
        // ignore destroy errors during teardown
      }
      if (err) reject(err);
      else if (result) resolve(result);
      else reject(failReason("unavailable"));
    };

    const onAbort = () => finish(failReason(timeoutSignal.aborted ? "unavailable" : "failed"));

    const inspectHeaders = (headers: NodeHttp2.IncomingHttpHeaders) => {
      if (headers[":status"] !== undefined) {
        httpStatus = Number(headers[":status"]);
        if (httpStatus === 401 || httpStatus === 403) {
          finish(failReason("auth"));
          return;
        }
        if (httpStatus !== 200) {
          finish(failReason("unavailable"));
          return;
        }
      }
      if (headers["grpc-status"] !== undefined) {
        const raw = String(headers["grpc-status"]);
        if (!/^\d{1,2}$/.test(raw) || Number(raw) > 16) {
          finish(failReason("unavailable"));
          return;
        }
        grpcStatus = Number(raw);
        if (grpcStatus === 7 || grpcStatus === 16) {
          finish(failReason("auth"));
          return;
        }
        if (grpcStatus !== 0) {
          finish(failReason("unavailable"));
        }
      }
    };

    combinedSignal.addEventListener("abort", onAbort, { once: true });

    try {
      session = connect(ROBIN_ORIGIN);
      session.on("error", () => finish(failReason("unavailable")));
      stream = session.request({
        ":method": "POST",
        ":path": PROCESS_QUERY_RPC,
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/grpc",
        te: "trailers",
        "grpc-timeout": `${timeoutMs}m`,
        "user-agent": USER_AGENT,
      });
      stream.on("response", inspectHeaders);
      stream.on("trailers", inspectHeaders);
      stream.on("data", (chunk: Buffer | string) => {
        if (settled) return;
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        receivedBytes += buf.length;
        if (receivedBytes > MAX_GRPC_RESPONSE_BYTES) {
          finish(failReason("unavailable"));
          return;
        }
        try {
          for (const frame of reader.push(buf)) {
            const decoded = decodeProcessQueryFrame(frame);
            if (!decoded) continue;
            if (decoded.text !== null) latestText = decoded.text;
            if (decoded.model !== null) latestModel = decoded.model;
            if (decoded.sources.length > 0) latestSources = decoded.sources;
            if (decoded.generatedImageUrls.length > 0) {
              latestImageUrls = decoded.generatedImageUrls;
            }
          }
        } catch {
          finish(failReason("unavailable"));
        }
      });
      stream.on("error", () => finish(failReason("unavailable")));
      stream.on("close", () => {
        if (!settled) finish(failReason("unavailable"));
      });
      stream.on("end", () => {
        if (settled) return;
        try {
          reader.finish();
          if (httpStatus !== 200 || grpcStatus !== 0) {
            finish(failReason("unavailable"));
            return;
          }
          finish(null, {
            text: latestText,
            model: latestModel,
            sources: latestSources,
            generatedImageUrls: latestImageUrls,
          });
        } catch {
          finish(failReason("unavailable"));
        }
      });
      stream.end(wire);
    } catch {
      finish(failReason("unavailable"));
    }
  });
}

function validateUploadLocation(raw: string | string[] | undefined): URL {
  const value = Array.isArray(raw) ? (raw.length === 1 ? raw[0] : "") : (raw ?? "");
  if (!value || Buffer.byteLength(value) > 8192 || /[\x00-\x20\x7f\\]/.test(value)) {
    throw failReason("unavailable");
  }
  const parsed = URL.parse(value);
  if (
    !parsed ||
    parsed.protocol !== "https:" ||
    parsed.hostname !== "push.clients6.google.com" ||
    parsed.port !== "" ||
    parsed.username ||
    parsed.password ||
    parsed.hash ||
    !parsed.pathname.startsWith("/upload/")
  ) {
    throw failReason("unavailable");
  }
  return parsed;
}

async function http2SimpleRequest(
  session: NodeHttp2.ClientHttp2Session,
  headers: NodeHttp2.OutgoingHttpHeaders,
  body: Buffer | null,
  maxBodyBytes: number,
  signal: AbortSignal,
): Promise<{ readonly headers: NodeHttp2.IncomingHttpHeaders; readonly body: Buffer }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let responseHeaders: NodeHttp2.IncomingHttpHeaders | null = null;
    const chunks: Buffer[] = [];
    let size = 0;
    let stream: NodeHttp2.ClientHttp2Stream | undefined;

    const finish = (
      err: GeminiFailure | null,
      result?: { readonly headers: NodeHttp2.IncomingHttpHeaders; readonly body: Buffer },
    ) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      if (err) {
        try {
          stream?.close(NodeHttp2.constants.NGHTTP2_CANCEL);
        } catch {
          // ignore
        }
        reject(err);
      } else if (result) {
        resolve(result);
      } else {
        reject(failReason("unavailable"));
      }
    };
    const onAbort = () => finish(failReason("failed"));
    signal.addEventListener("abort", onAbort, { once: true });

    try {
      stream = session.request(headers);
      stream.on("response", (h) => {
        responseHeaders = h;
      });
      stream.on("data", (chunk: Buffer | string) => {
        if (settled) return;
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += buf.length;
        if (size > maxBodyBytes) {
          finish(failReason("unavailable"));
          return;
        }
        chunks.push(buf);
      });
      stream.on("error", () => finish(failReason("unavailable")));
      stream.on("close", () => {
        if (!settled) finish(failReason("unavailable"));
      });
      stream.on("end", () => {
        if (settled) return;
        const status = Number(responseHeaders?.[":status"]);
        if (!responseHeaders || status !== 200) {
          finish(failReason(status === 401 || status === 403 ? "auth" : "unavailable"));
          return;
        }
        finish(null, { headers: responseHeaders, body: Buffer.concat(chunks) });
      });
      if (body) stream.end(body);
      else stream.end();
    } catch {
      finish(failReason("unavailable"));
    }
  });
}

async function uploadImagesToGoogle(
  accessToken: string,
  images: readonly { readonly data: Buffer; readonly mimeType: string }[],
  signal: AbortSignal,
  connect?: Http2Connector,
): Promise<readonly UploadedGeminiAttachment[]> {
  if (images.length === 0) return [];
  const timeoutSignal = AbortSignal.timeout(60_000);
  const combinedSignal = AbortSignal.any([signal, timeoutSignal]);
  const session = (connect ?? ((origin: string) => NodeHttp2.connect(origin)))(UPLOAD_ORIGIN);
  const uploaded: UploadedGeminiAttachment[] = [];
  try {
    for (const image of images) {
      const startRes = await http2SimpleRequest(
        session,
        {
          ":method": "POST",
          ":path": "/upload/",
          authorization: `Bearer ${accessToken}`,
          "content-length": "0",
          "push-id": "feeds/mcudyrk2a4khkz",
          "x-tenant-id": "bard-storage",
          "x-goog-upload-protocol": "resumable",
          "x-goog-upload-command": "start",
          "x-goog-upload-content-type": image.mimeType,
          "x-goog-upload-content-length": String(image.data.length),
          "user-agent": USER_AGENT,
        },
        null,
        8192,
        combinedSignal,
      );
      if (String(startRes.headers["x-goog-upload-status"] ?? "").toLowerCase() !== "active") {
        throw failReason("unavailable");
      }
      const location = validateUploadLocation(startRes.headers["x-goog-upload-url"]);
      const finalRes = await http2SimpleRequest(
        session,
        {
          ":method": "PUT",
          ":path": `${location.pathname}${location.search}`,
          "content-length": String(image.data.length),
          "x-goog-upload-protocol": "resumable",
          "x-goog-upload-command": "upload, finalize",
          "x-goog-upload-offset": "0",
          "user-agent": USER_AGENT,
        },
        image.data,
        4096,
        combinedSignal,
      );
      if (String(finalRes.headers["x-goog-upload-status"] ?? "").toLowerCase() !== "final") {
        throw failReason("unavailable");
      }
      const blobId = new TextDecoder("utf-8", { fatal: true }).decode(finalRes.body).trim();
      if (!blobId || Buffer.byteLength(blobId) > 4096 || /\s|[\x00-\x1f\x7f]/.test(blobId)) {
        throw failReason("unavailable");
      }
      uploaded.push({ blobId, mimeType: image.mimeType });
    }
    return uploaded;
  } finally {
    try {
      session.destroy();
    } catch {
      // ignore
    }
  }
}

async function downloadGeneratedImage(
  rawUrl: string,
  accessToken: string,
  signal: AbortSignal,
): Promise<{
  readonly data: Buffer;
  readonly mimeType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
  readonly extension: "png" | "jpg" | "webp" | "gif";
  readonly width?: number | undefined;
  readonly height?: number | undefined;
}> {
  const targetUrl = validateGeneratedImageUrl(rawUrl);
  if (!targetUrl) throw failReason("unavailable");
  // oxlint-disable-next-line effecttsgo/global-fetch -- redirect: "error" で Bearer トークン漏洩を防ぎつつ画像ストリームを取得する境界。
  const response = await fetch(targetUrl, {
    method: "GET",
    redirect: "error",
    headers: {
      authorization: `Bearer ${accessToken}`,
      "user-agent": USER_AGENT,
      accept: "image/png, image/jpeg, image/webp, image/gif",
    },
    signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
  });
  if (response.status === 401 || response.status === 403) throw failReason("auth");
  if (response.status !== 200 || !response.body) throw failReason("unavailable");
  const declaredLen = response.headers.get("content-length");
  if (
    declaredLen !== null &&
    (!/^\d+$/.test(declaredLen) || Number(declaredLen) > MAX_GENERATED_IMAGE_BYTES)
  ) {
    throw failReason("unavailable");
  }
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > MAX_GENERATED_IMAGE_BYTES) {
        await reader.cancel().catch(() => {});
        throw failReason("unavailable");
      }
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    }
  } finally {
    reader.releaseLock();
  }
  if (total === 0) throw failReason("unavailable");
  const bytes = chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks, total);
  const info = detectImageInfo(bytes);
  if (!info) throw failReason("unavailable");
  return {
    data: bytes,
    mimeType: info.mimeType,
    extension: info.extension,
    ...(info.width !== undefined ? { width: info.width } : {}),
    ...(info.height !== undefined ? { height: info.height } : {}),
  };
}

async function startGeminiOAuthLoopback(client: GeminiOAuthClient, loginHint?: string) {
  const controller = new AbortController();
  const state = NodeCrypto.randomBytes(32).toString("base64url");
  const verifier = NodeCrypto.randomBytes(32).toString("base64url");
  const challenge = NodeCrypto.createHash("sha256").update(verifier).digest("base64url");
  const result = Promise.withResolvers<TokenExchangeResponse>();
  result.promise.catch(() => {});
  let used = false;
  let redirectUri = "";

  const server = NodeHttp.createServer(async (req, res) => {
    try {
      const url = URL.parse(req.url ?? "/", "http://127.0.0.1");
      if (req.method !== "GET" || !url || url.pathname !== "/") {
        res.writeHead(404).end();
        return;
      }
      if (used || !safeEqual(url.searchParams.get("state") ?? "", state)) {
        res
          .writeHead(400, GOOGLE_OAUTH_HTML_HEADERS)
          .end(renderGoogleOAuthHtml("invalid", req.headers["accept-language"]));
        return;
      }
      res.once("finish", () => server.closeAllConnections());
      const code = url.searchParams.get("code") ?? "";
      if (url.searchParams.has("error") || !code) {
        used = true;
        res
          .writeHead(400, GOOGLE_OAUTH_HTML_HEADERS)
          .end(renderGoogleOAuthHtml("declined", req.headers["accept-language"]));
        server.close();
        result.reject(failReason("auth"));
        return;
      }
      used = true;
      try {
        const params = new URLSearchParams({
          grant_type: "authorization_code",
          client_id: client.clientId,
          redirect_uri: redirectUri,
          code,
          code_verifier: verifier,
        });
        if (client.clientSecret) params.set("client_secret", client.clientSecret);
        const tokens = await exchangeOAuthToken(params, controller.signal);
        res
          .writeHead(200, GOOGLE_OAUTH_HTML_HEADERS)
          .end(renderGoogleOAuthHtml("success", req.headers["accept-language"]));
        result.resolve(tokens);
      } catch (cause) {
        if (!res.destroyed) {
          res
            .writeHead(400, GOOGLE_OAUTH_HTML_HEADERS)
            .end(renderGoogleOAuthHtml("failed", req.headers["accept-language"]));
        }
        result.reject(isGeminiFailure(cause) ? cause : failReason("failed"));
      } finally {
        server.close();
      }
    } catch {
      if (!res.destroyed) {
        res
          .writeHead(400, GOOGLE_OAUTH_HTML_HEADERS)
          .end(renderGoogleOAuthHtml("failed", req.headers["accept-language"]));
      }
      result.reject(failReason("failed"));
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw failReason("failed");
  }
  redirectUri = `http://localhost:${address.port}`;
  const trimmedHint = loginHint?.trim() ?? "";
  const authUrl = new URL(AUTH_URL);
  authUrl.search = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: LOGIN_SCOPE,
    access_type: "offline",
    prompt: "consent",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    ...(trimmedHint ? { login_hint: trimmedHint } : {}),
  }).toString();

  return {
    authUrl: authUrl.href,
    tokens: result.promise,
    close: () => {
      used = true;
      controller.abort();
      server.close();
      server.closeAllConnections();
    },
  };
}

const readStoredToken = Effect.gen(function* () {
  const store = yield* ServerSecretStore;
  const raw = yield* store.get(GEMINI_SECRET_KEY);
  if (Option.isNone(raw)) return Option.none<StoredToken>();
  const decoded = yield* decodeStoredToken(new TextDecoder().decode(raw.value)).pipe(Effect.option);
  return decoded;
});

const saveStoredToken = Effect.fn("GoogleGemini.saveStoredToken")(function* (token: StoredToken) {
  const store = yield* ServerSecretStore;
  const encoded = yield* encodeStoredToken(token).pipe(Effect.mapError(() => failReason("failed")));
  yield* store
    .set(GEMINI_SECRET_KEY, new TextEncoder().encode(encoded))
    .pipe(Effect.mapError(() => failReason("failed")));
});

function resolveAskModelSpec(model: GoogleGeminiModel | undefined): {
  readonly modeCategory: number | null;
  readonly thinkingLevel: number | null;
  readonly smartModelSelection: boolean;
} {
  switch (model ?? "pro") {
    case "auto":
      return { modeCategory: null, thinkingLevel: null, smartModelSelection: true };
    case "fast":
      return { modeCategory: 1, thinkingLevel: 0, smartModelSelection: false };
    case "thinking":
      return { modeCategory: 1, thinkingLevel: 2, smartModelSelection: false };
    case "pro":
      return { modeCategory: 3, thinkingLevel: 2, smartModelSelection: false };
  }
}

async function fetchBalancesWithToken(
  accessToken: string,
  signal: AbortSignal,
  connect?: Http2Connector,
): Promise<Extract<GoogleUsageResult, { kind: "balances" }>> {
  const [usagePayload, statusPayload] = await Promise.all([
    callRobinUnaryGrpc(accessToken, USAGE_INFO_RPC, Buffer.alloc(0), { signal, connect }),
    callRobinUnaryGrpc(accessToken, USER_STATUS_RPC, buildUserStatusRequest(), {
      signal,
      timeoutMs: 8_000,
      connect,
    }).catch(() => null),
  ]);
  let rows: readonly GeminiBalanceRow[];
  try {
    rows = decodeGeminiUsageInfo(usagePayload);
  } catch {
    throw failReason("unavailable");
  }
  let account = "";
  if (statusPayload) {
    try {
      account = decodeGeminiSubscriptionTier(statusPayload);
    } catch {
      account = "";
    }
  }
  return { kind: "balances", account, rows };
}

function isSafeAbsoluteFilePath(filePath: string, pathService: Path.Path): boolean {
  const trimmed = filePath.trim();
  if (!trimmed || trimmed.includes("\0")) return false;
  return pathService.isAbsolute(trimmed);
}

const loadLocalImages = Effect.fn("GoogleGemini.loadLocalImages")(function* (
  paths: readonly string[] | undefined,
) {
  if (!paths || paths.length === 0) return [] as readonly { data: Buffer; mimeType: string }[];
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const out: { data: Buffer; mimeType: string }[] = [];
  for (const filePath of paths) {
    if (!isSafeAbsoluteFilePath(filePath, path)) return yield* failReason("failed");
    const trimmed = filePath.trim();
    const stat = yield* fs.stat(trimmed).pipe(Effect.mapError(() => failReason("failed")));
    if (stat.type !== "File" || stat.size === 0n || stat.size > BigInt(MAX_UPLOAD_IMAGE_BYTES)) {
      return yield* failReason("failed");
    }
    const raw = yield* fs.readFile(trimmed).pipe(Effect.mapError(() => failReason("failed")));
    const buf = Buffer.from(raw);
    if (buf.length === 0 || buf.length > MAX_UPLOAD_IMAGE_BYTES) {
      return yield* failReason("failed");
    }
    const info = detectImageInfo(buf);
    if (!info) return yield* failReason("failed");
    out.push({ data: buf, mimeType: info.mimeType });
  }
  return out;
});

const ensureValidAccessToken = Effect.fn("GoogleGemini.ensureValidAccessToken")(function* (
  client: GeminiOAuthClient,
  stored: StoredToken,
) {
  const nowMs = yield* Clock.currentTimeMillis;
  const hasValid =
    typeof stored.accessToken === "string" &&
    stored.accessToken.length > 0 &&
    typeof stored.expiresAtMs === "number" &&
    stored.expiresAtMs > nowMs;
  if (hasValid) {
    return {
      stored,
      accessToken: stored.accessToken!,
      usedCache: true,
    } as const;
  }
  const scoped = yield* Effect.tryPromise({
    try: (signal) => refreshScopedAccessToken(client, stored.refreshToken, nowMs, signal),
    catch: (cause) => (isGeminiFailure(cause) ? cause : failReason("auth")),
  });
  const updated: StoredToken = {
    ...stored,
    accessToken: scoped.accessToken,
    expiresAtMs: scoped.expiresAtMs,
  };
  yield* saveStoredToken(updated);
  return {
    stored: updated,
    accessToken: scoped.accessToken,
    usedCache: false,
  } as const;
});

const runOperationWithToken = Effect.fn("GoogleGemini.runOperationWithToken")(function* (
  operation: GoogleGeminiOperation,
  client: GeminiOAuthClient,
  stored: StoredToken,
  options?: { readonly connect?: Http2Connector | undefined },
): Effect.fn.Return<
  GoogleUsageResult,
  GeminiFailure,
  FileSystem.FileSystem | Path.Path | ServerConfig | ServerSecretStore
> {
  const {
    accessToken,
    usedCache,
    stored: currentStored,
  } = yield* ensureValidAccessToken(client, stored);
  const runOnce = Effect.fn("GoogleGemini.runOnce")(function* (token: string) {
    switch (operation.op) {
      case "quota":
        return yield* Effect.tryPromise({
          try: (signal) => fetchBalancesWithToken(token, signal, options?.connect),
          catch: (cause) => (isGeminiFailure(cause) ? cause : failReason("unavailable")),
        });
      case "ask": {
        const localImages = yield* loadLocalImages(operation.imagePaths);
        const spec = resolveAskModelSpec(operation.model);
        const turn = yield* Effect.tryPromise({
          try: async (signal) => {
            const uploaded = await uploadImagesToGoogle(
              token,
              localImages,
              signal,
              options?.connect,
            );
            const wire = buildProcessQueryWire({
              userText: operation.prompt,
              systemText: operation.system,
              images: uploaded,
              modeCategory: spec.modeCategory,
              thinkingLevel: spec.thinkingLevel,
              smartModelSelection: spec.smartModelSelection,
              allowNativeTools: false,
              imageGeneration: false,
              clientInstanceId: NodeCrypto.randomUUID(),
            });
            return runProcessQueryTurn(token, wire, { signal, connect: options?.connect });
          },
          catch: (cause) => (isGeminiFailure(cause) ? cause : failReason("unavailable")),
        });
        return {
          kind: "gemini",
          text: turn.text,
          ...(turn.model ? { model: turn.model } : {}),
        } as const;
      }
      case "search": {
        const modeCategory = operation.model === "fast" ? 1 : 3;
        const turn = yield* Effect.tryPromise({
          try: (signal) => {
            const wire = buildProcessQueryWire({
              userText: operation.query,
              modeCategory,
              thinkingLevel: 2,
              smartModelSelection: false,
              allowNativeTools: true,
              imageGeneration: false,
              clientInstanceId: NodeCrypto.randomUUID(),
            });
            return runProcessQueryTurn(token, wire, { signal, connect: options?.connect });
          },
          catch: (cause) => (isGeminiFailure(cause) ? cause : failReason("unavailable")),
        });
        return {
          kind: "gemini",
          text: turn.text,
          ...(turn.model ? { model: turn.model } : {}),
          ...(turn.sources.length > 0 ? { sources: turn.sources } : {}),
        } as const;
      }
      case "youtube": {
        const normalizedUrl = normalizePublicYouTubeUrl(operation.url);
        if (!normalizedUrl) return yield* failReason("failed");
        const prompt = operation.prompt?.trim()
          ? `${operation.prompt.trim()}\n\nYouTube URL: ${normalizedUrl}`
          : `Summarize this YouTube video in detail: ${normalizedUrl}`;
        const turn = yield* Effect.tryPromise({
          try: (signal) => {
            const wire = buildProcessQueryWire({
              userText: prompt,
              modeCategory: 3,
              thinkingLevel: 2,
              smartModelSelection: false,
              allowNativeTools: true,
              imageGeneration: false,
              clientInstanceId: NodeCrypto.randomUUID(),
            });
            return runProcessQueryTurn(token, wire, { signal, connect: options?.connect });
          },
          catch: (cause) => (isGeminiFailure(cause) ? cause : failReason("unavailable")),
        });
        return {
          kind: "gemini",
          text: turn.text,
          ...(turn.model ? { model: turn.model } : {}),
          ...(turn.sources.length > 0 ? { sources: turn.sources } : {}),
        } as const;
      }
      case "generateImage": {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const config = yield* ServerConfig;
        const requestedOutput = operation.outputPath?.trim();
        if (requestedOutput !== undefined && !isSafeAbsoluteFilePath(requestedOutput, path)) {
          return yield* failReason("failed");
        }
        const refImages = yield* loadLocalImages(operation.referenceImagePaths);
        const effectivePrompt = buildImageGenerationPrompt(operation.prompt, operation.aspectRatio);
        const turn = yield* Effect.tryPromise({
          try: async (signal) => {
            const uploaded = await uploadImagesToGoogle(token, refImages, signal, options?.connect);
            const wire = buildProcessQueryWire({
              userText: effectivePrompt,
              images: uploaded,
              modeCategory: 1,
              thinkingLevel: 0,
              smartModelSelection: false,
              allowNativeTools: true,
              imageGeneration: true,
              clientInstanceId: NodeCrypto.randomUUID(),
            });
            return runProcessQueryTurn(token, wire, { signal, connect: options?.connect });
          },
          catch: (cause) => (isGeminiFailure(cause) ? cause : failReason("unavailable")),
        });
        const firstUrl = turn.generatedImageUrls[0];
        if (!firstUrl) {
          const cleaned = stripGeneratedImagePlaceholders(turn.text);
          if (cleaned) {
            return {
              kind: "gemini",
              text: cleaned,
              ...(turn.model ? { model: turn.model } : {}),
            } as const;
          }
          return yield* failReason("unavailable");
        }
        // 生成コミット後のダウンロード失敗は、外側の auth リトライで再生成されないよう必ず unavailable に変換する。
        const firstDownload = yield* Effect.tryPromise({
          try: (signal) => downloadGeneratedImage(firstUrl, token, signal),
          catch: (cause) => (isGeminiFailure(cause) ? cause : failReason("unavailable")),
        }).pipe(Effect.result);
        let downloaded: Awaited<ReturnType<typeof downloadGeneratedImage>>;
        if (firstDownload._tag === "Success") {
          downloaded = firstDownload.success;
        } else if (firstDownload.failure.reason === "auth") {
          const nowMs = yield* Clock.currentTimeMillis;
          const refreshed = yield* Effect.tryPromise({
            try: (signal) =>
              refreshScopedAccessToken(client, currentStored.refreshToken, nowMs, signal),
            catch: () => failReason("unavailable"),
          });
          yield* saveStoredToken({
            ...currentStored,
            accessToken: refreshed.accessToken,
            expiresAtMs: refreshed.expiresAtMs,
          }).pipe(Effect.mapError(() => failReason("unavailable")));
          downloaded = yield* Effect.tryPromise({
            try: (signal) => downloadGeneratedImage(firstUrl, refreshed.accessToken, signal),
            catch: () => failReason("unavailable"),
          });
        } else {
          return yield* failReason("unavailable");
        }

        const nowMs = yield* Clock.currentTimeMillis;
        const targetPath = requestedOutput
          ? requestedOutput
          : path.join(
              config.stateDir,
              "gemini-images",
              `gemini-${nowMs}-${NodeCrypto.randomBytes(4).toString("hex")}.${downloaded.extension}`,
            );
        yield* fs
          .makeDirectory(path.dirname(targetPath), { recursive: true })
          .pipe(Effect.mapError(() => failReason("failed")));
        yield* fs
          .writeFile(targetPath, downloaded.data)
          .pipe(Effect.mapError(() => failReason("failed")));
        const cleanedText = stripGeneratedImagePlaceholders(turn.text);
        return {
          kind: "gemini",
          ...(cleanedText ? { text: cleanedText } : {}),
          ...(turn.model ? { model: turn.model } : {}),
          images: [
            {
              path: targetPath,
              mimeType: downloaded.mimeType,
              ...(downloaded.width !== undefined ? { width: downloaded.width } : {}),
              ...(downloaded.height !== undefined ? { height: downloaded.height } : {}),
            },
          ],
        } as const;
      }
    }
  });

  const firstAttempt = yield* runOnce(accessToken).pipe(Effect.result);
  if (firstAttempt._tag === "Success") return firstAttempt.success;
  if (usedCache && firstAttempt.failure.reason === "auth") {
    const nowMs = yield* Clock.currentTimeMillis;
    const refreshed = yield* Effect.tryPromise({
      try: (signal) => refreshScopedAccessToken(client, currentStored.refreshToken, nowMs, signal),
      catch: (cause) => (isGeminiFailure(cause) ? cause : failReason("auth")),
    });
    yield* saveStoredToken({
      ...currentStored,
      accessToken: refreshed.accessToken,
      expiresAtMs: refreshed.expiresAtMs,
    });
    return yield* runOnce(refreshed.accessToken);
  }
  return yield* firstAttempt.failure;
});

export type GeminiInput =
  | {
      readonly action:
        | "gemini"
        | "geminiStatus"
        | "forgetGemini"
        | "connectGeminiChat"
        | "forgetGeminiChat";
    }
  | { readonly action: "connectGemini"; readonly email?: string | undefined }
  | { readonly action: "updateGeminiAccess"; readonly agent: boolean; readonly youtube: boolean }
  | { readonly action: "saveGeminiClient"; readonly clientJson: string }
  | { readonly action: "geminiTool"; readonly operation: GoogleGeminiOperation };

const runGemini = Effect.fn("GoogleGemini.run")(
  function* (
    input: GeminiInput,
    options?: {
      readonly connect?: Http2Connector | undefined;
      readonly agent?: boolean | undefined;
    },
  ) {
    const config = yield* ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const profile = path.join(config.stateDir, "gemini-chat-browser");
    const marker = path.join(profile, "k3-chat-enabled");
    const browser = (prompt: string | null) =>
      Effect.acquireUseRelease(
        Effect.sync(() => {
          const controller = new AbortController();
          const done = runGeminiBrowser(profile, prompt, controller.signal).catch(
            (error: unknown) =>
              failReason(isSignedOut(error) || prompt === null ? "auth" : "unavailable"),
          );
          return { controller, done };
        }),
        ({ done }) =>
          Effect.gen(function* () {
            const result = yield* Effect.promise(() => done);
            if (typeof result === "string") return result;
            if (prompt !== null && result.reason === "auth")
              yield* fs.remove(profile, { recursive: true, force: true });
            return yield* result;
          }),
        ({ controller, done }) =>
          Effect.promise(async () => {
            controller.abort();
            await done;
          }),
      );
    if (input.action === "connectGeminiChat" || input.action === "forgetGeminiChat") {
      if (options?.agent) return { kind: "error", reason: "permission" } as const;
      if (input.action === "forgetGeminiChat") {
        yield* fs.remove(profile, { recursive: true, force: true });
      } else {
        const connected = yield* fs.exists(marker);
        yield* browser(null).pipe(
          Effect.andThen(fs.writeFileString(marker, "1")),
          Effect.onError(() =>
            connected
              ? Effect.void
              : fs.remove(profile, { recursive: true, force: true }).pipe(Effect.ignore),
          ),
        );
      }
      return { kind: "done" } as const;
    }
    if (input.action === "geminiTool" && input.operation.op === "ask" && input.operation.chat) {
      if (!options?.agent || !(yield* fs.exists(marker)))
        return { kind: "error", reason: "permission" } as const;
      const prompt = input.operation.prompt;
      const text = yield* browser(prompt);
      return { kind: "gemini", text, model: "Gemini Web" } as const;
    }

    const store = yield* ServerSecretStore;
    const clientOption = yield* readGeminiOAuthClient;
    const existing = yield* input.action === "geminiStatus" && (yield* fs.exists(marker))
      ? readStoredToken.pipe(Effect.orElseSucceed(() => Option.none<StoredToken>()))
      : readStoredToken;
    if (input.action === "geminiStatus") {
      return {
        kind: "geminiStatus",
        ...((yield* fs.exists(marker)) ? { chat: true } : {}),
        configured: Option.isSome(clientOption),
        signedIn: Option.isSome(existing),
        agent: Option.isSome(existing) && existing.value.agent === true,
        youtube:
          Option.isSome(existing) &&
          existing.value.agent === true &&
          existing.value.youtube === true,
      } as const;
    }

    if (input.action === "forgetGemini") {
      if (options?.agent) return { kind: "error", reason: "permission" } as const;
      yield* store.remove(GEMINI_SECRET_KEY);
      return { kind: "done" } as const;
    }

    if (input.action === "updateGeminiAccess") {
      if (options?.agent) return { kind: "error", reason: "permission" } as const;
      if (Option.isNone(existing)) return { kind: "error", reason: "auth" } as const;
      const nextAgent = Boolean(input.agent);
      const nextYoutube = nextAgent && Boolean(input.youtube);
      yield* saveStoredToken({
        ...existing.value,
        agent: nextAgent,
        youtube: nextYoutube,
      });
      return {
        kind: "geminiStatus",
        ...((yield* fs.exists(marker)) ? { chat: true } : {}),
        configured: Option.isSome(clientOption),
        signedIn: true,
        agent: nextAgent,
        youtube: nextYoutube,
      } as const;
    }

    if (input.action === "saveGeminiClient") {
      if (options?.agent) return { kind: "error", reason: "permission" } as const;
      const saved = yield* saveGeminiOAuthClient(input.clientJson);
      if (saved !== "saved") return { kind: "error", reason: saved } as const;
      return {
        kind: "geminiStatus",
        ...((yield* fs.exists(marker)) ? { chat: true } : {}),
        configured: true,
        signedIn: Option.isSome(existing),
        agent: Option.isSome(existing) && existing.value.agent === true,
        youtube:
          Option.isSome(existing) &&
          existing.value.agent === true &&
          existing.value.youtube === true,
      } as const;
    }

    if (Option.isNone(clientOption)) {
      return { kind: "error", reason: "missing" } as const;
    }
    const client = clientOption.value;

    if (input.action === "connectGemini") {
      if (options?.agent) return { kind: "error", reason: "permission" } as const;
      const launcher = yield* ExternalLauncher;
      const loginTokens = yield* Effect.acquireUseRelease(
        Effect.tryPromise({
          try: () => startGeminiOAuthLoopback(client, input.email),
          catch: (cause) => (isGeminiFailure(cause) ? cause : failReason("failed")),
        }),
        (flow) =>
          Effect.gen(function* () {
            yield* launcher.launchBrowser(flow.authUrl);
            return yield* Effect.tryPromise({
              try: () => flow.tokens,
              catch: (cause) => (isGeminiFailure(cause) ? cause : failReason("auth")),
            }).pipe(Effect.timeout("180 seconds"));
          }),
        (flow) => Effect.sync(flow.close),
      );
      if (!loginTokens.refreshToken) {
        return { kind: "error", reason: "auth" } as const;
      }
      const nowMs = yield* Clock.currentTimeMillis;
      const scoped = yield* Effect.tryPromise({
        try: (signal) => refreshScopedAccessToken(client, loginTokens.refreshToken!, nowMs, signal),
        catch: (cause) => (isGeminiFailure(cause) ? cause : failReason("auth")),
      });
      const stored: StoredToken = {
        refreshToken: loginTokens.refreshToken,
        accessToken: scoped.accessToken,
        expiresAtMs: scoped.expiresAtMs,
        agent: false,
        youtube: false,
      };
      yield* saveStoredToken(stored);
      return yield* runOperationWithToken({ op: "quota" }, client, stored, options);
    }

    if (Option.isNone(existing)) {
      return { kind: "error", reason: "auth" } as const;
    }
    const stored = existing.value;

    if (input.action !== "geminiTool") {
      return yield* runOperationWithToken({ op: "quota" }, client, stored, options);
    }

    if (options?.agent) {
      if (stored.agent !== true) {
        return { kind: "error", reason: "permission" } as const;
      }
      if (input.operation.op === "youtube" && stored.youtube !== true) {
        return { kind: "error", reason: "permission" } as const;
      }
    }
    return yield* runOperationWithToken(input.operation, client, stored, options);
  },
  Effect.catch((cause) =>
    Effect.succeed({
      kind: "error",
      reason: isGeminiFailure(cause) ? cause.reason : "failed",
    } as const),
  ),
);
export const gemini = (...args: Parameters<typeof runGemini>) => {
  const [input] = args;
  const effect = runGemini(...args);
  if (input.action === "geminiStatus") return effect;
  const chat =
    input.action === "connectGeminiChat" ||
    input.action === "forgetGeminiChat" ||
    (input.action === "geminiTool" && input.operation.op === "ask" && input.operation.chat);
  return (chat ? browserLock : lock).withPermits(1)(effect);
};

export const geminiTool = Effect.fn("GoogleGemini.tool")(function* (
  operation: GoogleGeminiOperation,
  options?: { readonly connect?: Http2Connector | undefined },
) {
  return yield* gemini({ action: "geminiTool", operation }, { ...options, agent: true });
});
