// @effect-diagnostics nodeBuiltinImport:off -- Effect's Crypto has no sync SHA-256.
import * as NodeCrypto from "node:crypto";

import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as Socket from "effect/socket/Socket";
import {
  HttpClient,
  type HttpRouter,
  type HttpServerError,
  type HttpServerRequest,
} from "effect/http";
import * as HttpEffect from "effect/http/HttpEffect";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";

import { decodeBase64url, encodeBase64url, relaySigningInput } from "@t3tools/shared/relay";

import { markRelayMcpIngressRequest } from "../../auth/transportSecurity.ts";
import type { RelayRouter } from "./RelayBridge.ts";
import type { RelayEndpoints } from "./hostRegistration.ts";

/**
 * K3 Relay 経由の外部 MCP（`/m/<key>/mcp` + OAuth 2.1）受け口。
 * Webhook の受け口（`RelayHookIngress.ts`）と同じくホスト鍵 + salt で 32 文字の base32 鍵を作り、
 * Streamable HTTP / SSE をチャンク単位でリレーの data ソケットへ流す。
 */

const LABEL_MCP_INGRESS = "k3relay-v1/mcp-ingress";
const SALT_BYTES = 16;
const SALT_FILE = "mcp-salt";
const FRAME_HEADER_MAX_BYTES = 32 * 1024;
const MCP_MAX_BODY_BYTES = 4 * 1024 * 1024;
const MCP_RESPONSE_CHUNK_MAX_BYTES = 1024 * 1024;
export const MCP_SOCKET_MAX_PAYLOAD = MCP_MAX_BODY_BYTES + FRAME_HEADER_MAX_BYTES + 5;

const FRAME_REQUEST = 1;
const FRAME_RESPONSE_HEAD = 2;
const FRAME_RESPONSE_CHUNK = 3;
const FRAME_RESPONSE_END = 4;

const ALLOWED_METHODS: ReadonlySet<string> = new Set(["GET", "POST", "DELETE", "OPTIONS"]);
const METHODS_WITHOUT_BODY = new Set(["GET", "HEAD", "OPTIONS"]);
const ALLOWED_PATHS: ReadonlySet<string> = new Set([
  "/mcp",
  "/.well-known/oauth-protected-resource/mcp",
  "/.well-known/oauth-authorization-server",
  "/oauth/mcp/register",
  "/oauth/mcp/authorize",
  "/oauth/mcp/consent",
  "/oauth/mcp/approval",
  "/oauth/mcp/decision",
  "/oauth/mcp/token",
  "/oauth/mcp/revoke",
]);
const ALLOWED_RESPONSE_HEADERS: ReadonlySet<string> = new Set([
  "content-type",
  "www-authenticate",
  "mcp-session-id",
  "location",
  "allow",
  "retry-after",
  "cache-control",
  "pragma",
  "vary",
  "access-control-allow-origin",
  "access-control-allow-methods",
  "access-control-allow-headers",
  "access-control-expose-headers",
  "access-control-max-age",
]);

const BASE32_ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";

const base32 = (bytes: Uint8Array): string => {
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = ((buffer << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET.charAt((buffer >>> (bits - 5)) & 31);
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET.charAt((buffer << (5 - bits)) & 31);
  return out;
};

export const mcpIngressKey = (hostIdentityKey: Uint8Array, salt: Uint8Array): string =>
  base32(
    NodeCrypto.createHash("sha256")
      .update(relaySigningInput(LABEL_MCP_INGRESS, hostIdentityKey, salt))
      .digest(),
  ).slice(0, 32);

export const loadMcpSalt = Effect.fn("RelayMcpIngress.loadMcpSalt")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(directory, SALT_FILE);
  const existing = yield* fs.readFileString(file).pipe(Effect.option);
  if (existing._tag === "Some") {
    const decoded = decodeBase64url(existing.value.trim(), SALT_BYTES);
    if (decoded !== null) return decoded;
  }
  const salt = yield* (yield* SecureRandom.SecureRandom).randomBytes(SALT_BYTES);
  yield* fs.makeDirectory(directory, { recursive: true, mode: 0o700 });
  yield* fs.writeFileString(file, `${encodeBase64url(salt)}\n`, { mode: 0o600 });
  return salt;
});

const MCP_SUPPORT_CHECK_TIMEOUT = "10 seconds";
const WellKnown = Schema.Struct({
  limits: Schema.Struct({ mcp: Schema.optionalKey(Schema.NullOr(Schema.Unknown)) }),
});
const decodeWellKnown = Schema.decodeUnknownOption(WellKnown);

export const relaySupportsMcp = Effect.fn("RelayMcpIngress.relaySupportsMcp")(function* (
  endpoints: RelayEndpoints,
) {
  const http = yield* HttpClient.HttpClient;
  const json = yield* http.get(`${endpoints.http}/.well-known/k3-relay`).pipe(
    Effect.flatMap((response) => (response.status === 200 ? response.json : Effect.fail(null))),
    Effect.timeout(MCP_SUPPORT_CHECK_TIMEOUT),
    Effect.option,
  );
  if (json._tag === "None") return undefined;
  const parsed = decodeWellKnown(json.value);
  if (parsed._tag === "None") return undefined;
  const mcp = parsed.value.limits.mcp;
  return typeof mcp === "object" && mcp !== null;
});

export interface DecodedMcpRequest {
  readonly method: string;
  readonly path: string;
  readonly query: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
}

const asStringRecord = (value: unknown): Record<string, string> | null => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const out: Record<string, string> = {};
  for (const [name, entry] of Object.entries(value)) {
    if (typeof entry !== "string") return null;
    out[name.toLowerCase()] = entry;
  }
  return out;
};

export const decodeMcpRequest = (frame: Uint8Array): DecodedMcpRequest | null => {
  if (frame.length < 5 || frame[0] !== FRAME_REQUEST) return null;
  const payload = frame.subarray(1);
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const length = view.getUint32(0, false);
  if (length > FRAME_HEADER_MAX_BYTES || 4 + length > payload.length) return null;
  let header: unknown;
  try {
    header = JSON.parse(new TextDecoder().decode(payload.subarray(4, 4 + length)));
  } catch {
    return null;
  }
  if (typeof header !== "object" || header === null) return null;
  const { v, method, path, query, headers } = header as Record<string, unknown>;
  const parsedHeaders = asStringRecord(headers);
  const body = payload.subarray(4 + length);
  if (
    v !== 1 ||
    typeof method !== "string" ||
    !ALLOWED_METHODS.has(method) ||
    typeof path !== "string" ||
    !ALLOWED_PATHS.has(path) ||
    typeof query !== "string" ||
    parsedHeaders === null ||
    body.length > MCP_MAX_BODY_BYTES
  ) {
    return null;
  }
  return { method, path, query, headers: parsedHeaders, body: new Uint8Array(body) };
};

const encodeMcpResponseHead = (
  status: number,
  headers: Readonly<Record<string, string>>,
): Uint8Array => {
  const json = new TextEncoder().encode(JSON.stringify({ status, headers }));
  const out = new Uint8Array(5 + json.length);
  out[0] = FRAME_RESPONSE_HEAD;
  new DataView(out.buffer).setUint32(1, json.length, false);
  out.set(json, 5);
  return out;
};

const encodeMcpResponseChunk = (chunk: Uint8Array): Uint8Array => {
  const out = new Uint8Array(1 + chunk.byteLength);
  out[0] = FRAME_RESPONSE_CHUNK;
  out.set(chunk, 1);
  return out;
};

const MCP_RESPONSE_END_FRAME = new Uint8Array([FRAME_RESPONSE_END]);

type RouterEffect = Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  HttpServerError.HttpServerError,
  HttpServerRequest.HttpServerRequest | Scope.Scope
>;

const routerEffect = (router: HttpRouter.HttpRouter): RouterEffect =>
  Effect.mapError(
    // @effect-diagnostics-next-line anyUnknownInErrorContext:off -- the router's own signature.
    router.asHttpEffect(),
    (error) => error as HttpServerError.HttpServerError,
  );

const INVALID_REQUEST_BODY = new TextEncoder().encode('{"error":"invalid_request"}');

function createBridgedMcpWebRequest(
  targetUrl: string,
  decoded: {
    readonly method: string;
    readonly headers: Readonly<Record<string, string>>;
    readonly body: Uint8Array;
  },
  mcpBaseUrl: string,
): { readonly controller: AbortController; readonly webRequest: Request } {
  const controller = new AbortController();
  const headers = new Headers();
  for (const [name, value] of Object.entries(decoded.headers)) {
    // ALLOWED_RESPONSE_HEADERS strips content-encoding, so compressed upstream bodies would arrive corrupt.
    if (name.toLowerCase() === "accept-encoding") continue;
    headers.set(name, value);
  }
  const init: RequestInit = {
    method: decoded.method,
    headers,
    signal: controller.signal,
    ...(METHODS_WITHOUT_BODY.has(decoded.method) ? {} : { body: new Uint8Array(decoded.body) }),
  };
  const webRequest = new Request(targetUrl, init);
  markRelayMcpIngressRequest({ source: webRequest }, mcpBaseUrl);
  return { controller, webRequest };
}

const collectResponseHeaders = (headers: Headers): Record<string, string> => {
  const out: Record<string, string> = {};
  headers.forEach((value, name) => {
    const lower = name.toLowerCase();
    if (ALLOWED_RESPONSE_HEADERS.has(lower)) out[lower] = value;
  });
  return out;
};

export const serveMcpSocket = Effect.fn("RelayMcpIngress.serveMcpSocket")(function* (input: {
  readonly socket: Socket.Socket;
  readonly mcpBaseUrl: string;
  readonly relay: RelayRouter;
}) {
  const reader = yield* input.socket.reader;
  const writer = yield* input.socket.writer;
  const frames = yield* reader.pull;
  const first = frames[0];
  const decoded = first instanceof Uint8Array ? decodeMcpRequest(first) : null;
  if (decoded === null) {
    yield* writer.write(
      encodeMcpResponseHead(400, {
        "content-type": "application/json",
        "cache-control": "no-store",
      }),
    );
    yield* writer.write(encodeMcpResponseChunk(INVALID_REQUEST_BODY));
    yield* writer.write(MCP_RESPONSE_END_FRAME);
    return;
  }

  const targetOrigin = new URL(input.mcpBaseUrl).origin;
  const targetUrl = new URL(
    `${targetOrigin}${decoded.path}${decoded.query === "" ? "" : `?${decoded.query}`}`,
  );
  const { controller, webRequest } = createBridgedMcpWebRequest(
    targetUrl.toString(),
    decoded,
    input.mcpBaseUrl,
  );

  const handler = HttpEffect.toWebHandlerWith<
    never,
    HttpServerRequest.HttpServerRequest | Scope.Scope
  >(input.relay.context)(routerEffect(input.relay.router));

  yield* reader.pull.pipe(
    Effect.forever,
    Effect.ignore,
    Effect.ensuring(Effect.sync(() => controller.abort())),
    Effect.forkScoped,
  );

  yield* Effect.ensuring(
    Effect.gen(function* () {
      const response = yield* Effect.promise(() => handler(webRequest));
      yield* writer.write(
        encodeMcpResponseHead(response.status, collectResponseHeaders(response.headers)),
      );
      if (response.body !== null) {
        const body = response.body;
        yield* Effect.acquireUseRelease(
          Effect.sync(() => body.getReader()),
          (bodyReader) =>
            Effect.gen(function* () {
              while (true) {
                const next = yield* Effect.promise(() => bodyReader.read());
                if (next.done) break;
                const value = next.value;
                if (value.byteLength === 0) continue;
                for (
                  let offset = 0;
                  offset < value.byteLength;
                  offset += MCP_RESPONSE_CHUNK_MAX_BYTES
                ) {
                  const slice = value.subarray(
                    offset,
                    Math.min(offset + MCP_RESPONSE_CHUNK_MAX_BYTES, value.byteLength),
                  );
                  yield* writer.write(encodeMcpResponseChunk(slice));
                }
              }
            }),
          (bodyReader) => Effect.promise(() => bodyReader.cancel().catch(() => {})),
        );
      }
      yield* writer.write(MCP_RESPONSE_END_FRAME);
    }),
    Effect.sync(() => controller.abort()),
  );
});
