// @effect-diagnostics nodeBuiltinImport:off -- Effect's Crypto has no sync SHA-256.
import * as NodeCrypto from "node:crypto";

import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Socket from "effect/socket/Socket";
import { HttpClient } from "effect/http";

import { decodeBase64url, encodeBase64url, relaySigningInput } from "@t3tools/shared/relay";

import {
  WEBHOOK_MAX_BODY_BYTES,
  type WebhookDeliveryReply,
  type WebhookDeliveryRequest,
} from "../../scheduledTasks/webhookDelivery.ts";
import type { RelayEndpoints } from "./hostRegistration.ts";

/**
 * K3 Relay 経由の Webhook（infra/k3-relay/docs/WEBHOOKS.md）。受け口の鍵は
 * `base32(sha256(lp("k3relay-v1/hook-ingress") ‖ lp(Hk) ‖ lp(salt)))` の先頭 32 文字で、リレーは
 * `infra/k3-relay/src/hooks.ts` で同じ計算をする。salt を変えれば URL も変わる。
 */

const LABEL_HOOK_INGRESS = "k3relay-v1/hook-ingress";
const SALT_BYTES = 16;
const SALT_FILE = "hook-salt";
const FRAME_HEADER_MAX_BYTES = 32 * 1024;
const RESPONSE_BODY_MAX_BYTES = 4 * 1024;
/** 本文の上限に、ヘッダーの分を足したもの。data ソケットはこれより大きいフレームを受けない。 */
export const HOOK_SOCKET_MAX_PAYLOAD = WEBHOOK_MAX_BODY_BYTES + FRAME_HEADER_MAX_BYTES + 4;
const METHODS: ReadonlySet<string> = new Set(["GET", "POST", "PUT", "PATCH"]);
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

export const hookIngressKey = (hostIdentityKey: Uint8Array, salt: Uint8Array): string =>
  base32(
    NodeCrypto.createHash("sha256")
      .update(relaySigningInput(LABEL_HOOK_INGRESS, hostIdentityKey, salt))
      .digest(),
  ).slice(0, 32);

/** 状態ディレクトリの salt。なければ作る（0600）。 */
export const loadHookSalt = Effect.fn("RelayHookIngress.loadHookSalt")(function* (
  directory: string,
) {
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

const HOOK_SUPPORT_CHECK_TIMEOUT = "10 seconds";

const WellKnown = Schema.Struct({
  limits: Schema.Struct({ hooks: Schema.optionalKey(Schema.NullOr(Schema.Unknown)) }),
});
const decodeWellKnown = Schema.decodeUnknownOption(WellKnown);

/**
 * リレーが受け口を持つか。未知の control の `type` を受けるとリレーは control を閉じるので、
 * `hooks-open` を送る前に必ず確かめる。読めなければ undefined（あとでもう一度確かめる）。
 */
export const relaySupportsHooks = Effect.fn("RelayHookIngress.relaySupportsHooks")(function* (
  endpoints: RelayEndpoints,
) {
  const http = yield* HttpClient.HttpClient;
  const json = yield* http.get(`${endpoints.http}/.well-known/k3-relay`).pipe(
    Effect.flatMap((response) => (response.status === 200 ? response.json : Effect.fail(null))),
    Effect.timeout(HOOK_SUPPORT_CHECK_TIMEOUT),
    Effect.option,
  );
  if (json._tag === "None") return undefined;
  const parsed = decodeWellKnown(json.value);
  if (parsed._tag === "None") return undefined;
  const hooks = parsed.value.limits.hooks;
  return typeof hooks === "object" && hooks !== null;
});

const asStringRecord = (value: unknown): Record<string, string> | null => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const out: Record<string, string> = {};
  for (const [name, entry] of Object.entries(value)) {
    if (typeof entry !== "string") return null;
    out[name.toLowerCase()] = entry;
  }
  return out;
};

const decodeComponent = (value: unknown): string | null => {
  if (typeof value !== "string" || value === "") return null;
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
};

/**
 * リレーからの 1 フレーム（u32 のヘッダー長、JSON のヘッダー、本文）を配達の要求にする。
 * `receivedAt` はリレーが言うだけの値なので使わない。
 */
export const decodeHookRequest = (frame: Uint8Array): WebhookDeliveryRequest | null => {
  if (frame.length < 4) return null;
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  const length = view.getUint32(0, false);
  if (length > FRAME_HEADER_MAX_BYTES || 4 + length > frame.length) return null;
  let header: unknown;
  try {
    header = JSON.parse(new TextDecoder().decode(frame.subarray(4, 4 + length)));
  } catch {
    return null;
  }
  if (typeof header !== "object" || header === null) return null;
  const { v, method, rawHookId, rawToken, query, headers } = header as Record<string, unknown>;
  const hookId = decodeComponent(rawHookId);
  const token = decodeComponent(rawToken);
  const parsedHeaders = asStringRecord(headers);
  const body = frame.subarray(4 + length);
  if (
    v !== 1 ||
    typeof method !== "string" ||
    !METHODS.has(method) ||
    hookId === null ||
    token === null ||
    typeof query !== "string" ||
    parsedHeaders === null ||
    body.length > WEBHOOK_MAX_BODY_BYTES
  ) {
    return null;
  }
  return { hookId, token, method, query, headers: parsedHeaders, body: new Uint8Array(body) };
};

/** 返事の 1 フレーム。本文は 4 KiB まで（超えたら空のオブジェクトにする）。 */
export const encodeHookReply = (reply: WebhookDeliveryReply): Uint8Array => {
  const encoder = new TextEncoder();
  const json = encoder.encode(JSON.stringify(reply.body));
  const body = json.length > RESPONSE_BODY_MAX_BYTES ? encoder.encode("{}") : json;
  const header = encoder.encode(
    JSON.stringify({
      status: reply.status,
      outcome: reply.outcome,
      contentType: "application/json",
    }),
  );
  const out = new Uint8Array(4 + header.length + body.length);
  new DataView(out.buffer).setUint32(0, header.length, false);
  out.set(header, 4);
  out.set(body, 4 + header.length);
  return out;
};

const BAD_REQUEST: WebhookDeliveryReply = {
  status: 400,
  body: { error: "invalid_request" },
  outcome: "invalid",
};

/** data ソケットで要求を 1 つ受け、配達し、返事を 1 つ返す。ソケットはスコープが閉じる。 */
export const serveHookSocket = Effect.fn("RelayHookIngress.serveHookSocket")(function* (
  socket: Socket.Socket,
  deliver: (request: WebhookDeliveryRequest) => Effect.Effect<WebhookDeliveryReply>,
) {
  const reader = yield* socket.reader;
  const writer = yield* socket.writer;
  const frames = yield* reader.pull;
  const first = frames[0];
  const request = first instanceof Uint8Array ? decodeHookRequest(first) : null;
  const reply = request === null ? BAD_REQUEST : yield* deliver(request);
  yield* writer.write(encodeHookReply(reply));
});
