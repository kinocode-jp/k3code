import * as NodeCrypto from "node:crypto";

import { base32, lengthPrefixed } from "./bytes.ts";
import { decodeHookFrame, encodeHookFrame } from "./hooks.ts";

export const MCP_INGRESS_LABEL = "k3relay-v1/mcp-ingress";
export const MCP_SALT_BYTES = 16;
export const MCP_FRAME_HEADER_MAX_BYTES = 32 * 1024;
export const MCP_RESPONSE_CHUNK_MAX_BYTES = 1024 * 1024;

export const MCP_FRAME_REQUEST = 1;
export const MCP_FRAME_RESPONSE_HEAD = 2;
export const MCP_FRAME_RESPONSE_CHUNK = 3;
export const MCP_FRAME_RESPONSE_END = 4;

export const MCP_METHODS: ReadonlySet<string> = new Set(["GET", "POST", "DELETE", "OPTIONS"]);

const MCP_KEY_PATTERN = /^([a-z2-7]{32})$/u;
const CONTROL_CHAR_PATTERN = /[\r\n\0]/u;

export function mcpIngressKey(hk: Uint8Array, salt: Uint8Array): string {
  const digest = NodeCrypto.createHash("sha256")
    .update(lengthPrefixed(MCP_INGRESS_LABEL, hk, salt))
    .digest();
  return base32(digest).slice(0, 32);
}

export interface ParsedMcpIngressRoute {
  readonly key: string;
  readonly targetPath: string;
}

/**
 * `/m/<key>/...` および OAuth path-aware `.well-known/.../m/<key>` だけを許可し、
 * ホストへ渡す正規化済みパスへ変換する。`..` や未許可パスはすべて null。
 */
export function parseMcpIngressRoute(rawPath: string): ParsedMcpIngressRoute | null {
  if (CONTROL_CHAR_PATTERN.test(rawPath)) return null;
  if (rawPath.startsWith("/m/")) {
    const rest = rawPath.slice(3);
    const slash = rest.indexOf("/");
    if (slash <= 0) return null;
    const rawKey = rest.slice(0, slash);
    if (!MCP_KEY_PATTERN.test(rawKey)) return null;
    const tail = rest.slice(slash);
    if (tail === "/mcp") return { key: rawKey, targetPath: "/mcp" };
    if (
      tail === "/.well-known/oauth-protected-resource" ||
      tail === "/.well-known/oauth-protected-resource/mcp"
    ) {
      return { key: rawKey, targetPath: "/.well-known/oauth-protected-resource/mcp" };
    }
    if (
      tail === "/.well-known/oauth-authorization-server" ||
      tail === "/.well-known/openid-configuration"
    ) {
      return { key: rawKey, targetPath: "/.well-known/oauth-authorization-server" };
    }
    if (tail === "/connect-agent") return { key: rawKey, targetPath: "/connect-agent" };
    const oauthMatch =
      /^\/oauth\/mcp\/(register|authorize|consent|approval|decision|token|revoke)$/u.exec(tail);
    if (oauthMatch?.[1]) {
      return { key: rawKey, targetPath: `/oauth/mcp/${oauthMatch[1]}` };
    }
    return null;
  }

  const protectedWellKnown =
    /^\/\.well-known\/oauth-protected-resource\/m\/([a-z2-7]{32})(\/mcp)?$/u.exec(rawPath);
  if (protectedWellKnown?.[1]) {
    return {
      key: protectedWellKnown[1],
      targetPath: "/.well-known/oauth-protected-resource/mcp",
    };
  }
  const authWellKnown =
    /^\/\.well-known\/(?:oauth-authorization-server|openid-configuration)\/m\/([a-z2-7]{32})(\/mcp)?$/u.exec(
      rawPath,
    );
  if (authWellKnown?.[1]) {
    return {
      key: authWellKnown[1],
      targetPath: "/.well-known/oauth-authorization-server",
    };
  }
  return null;
}

export interface McpRequestHeader {
  readonly v: 1;
  readonly method: string;
  readonly path: string;
  readonly query: string;
  readonly headers: Readonly<Record<string, string>>;
}

export interface McpResponseHead {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
}

export function encodeMcpRequestFrame(header: McpRequestHeader, body: Uint8Array): Buffer {
  const payload = encodeHookFrame(header, body);
  return Buffer.concat([Buffer.from([MCP_FRAME_REQUEST]), payload]);
}

export function encodeMcpResponseHeadFrame(head: McpResponseHead): Buffer {
  const payload = encodeHookFrame(head, new Uint8Array(0));
  return Buffer.concat([Buffer.from([MCP_FRAME_RESPONSE_HEAD]), payload]);
}

export function encodeMcpResponseChunkFrame(chunk: Uint8Array): Buffer {
  return Buffer.concat([Buffer.from([MCP_FRAME_RESPONSE_CHUNK]), Buffer.from(chunk)]);
}

export function encodeMcpResponseEndFrame(): Buffer {
  return Buffer.from([MCP_FRAME_RESPONSE_END]);
}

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

const isSafeRedirectLocation = (location: string, key: string): boolean => {
  if (location.startsWith(`/m/${key}/`)) return true;
  if (location.startsWith("https://")) return true;
  return /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/u.test(location);
};

export function parseMcpResponseHeadFrame(frame: Buffer, key: string): McpResponseHead | null {
  if (frame.length < 5 || frame[0] !== MCP_FRAME_RESPONSE_HEAD) return null;
  const decoded = decodeHookFrame(frame.subarray(1));
  if (!decoded || decoded.body.length !== 0) return null;
  const { status, headers } = decoded.header;
  if (typeof status !== "number" || !Number.isInteger(status) || status < 200 || status > 599) {
    return null;
  }
  if (typeof headers !== "object" || headers === null || Array.isArray(headers)) return null;
  const safeHeaders: Record<string, string> = {};
  let count = 0;
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    if (!ALLOWED_RESPONSE_HEADERS.has(lower)) continue;
    if (typeof value !== "string" || CONTROL_CHAR_PATTERN.test(value) || value.length > 8 * 1024) {
      return null;
    }
    if (lower === "location" && !isSafeRedirectLocation(value, key)) return null;
    if (count >= 32) break;
    safeHeaders[lower] = value;
    count += 1;
  }
  return { status, headers: safeHeaders };
}

export function parseMcpResponseChunkFrame(frame: Buffer): Buffer | null {
  if (frame.length < 1 || frame[0] !== MCP_FRAME_RESPONSE_CHUNK) return null;
  const chunk = frame.subarray(1);
  if (chunk.length > MCP_RESPONSE_CHUNK_MAX_BYTES) return null;
  return chunk;
}

export type McpResult =
  | "delivered"
  | "offline"
  | "rate-limited"
  | "too-large"
  | "busy"
  | "timeout"
  | "degraded"
  | "bad-request"
  | "error";
