// @effect-diagnostics nodeBuiltinImport:off -- the relay is a plain Node server.
import * as NodeCrypto from "node:crypto";

import { base32, lengthPrefixed } from "./bytes.ts";

/**
 * Webhook の受け口（docs/WEBHOOKS.md）。リレーが中身を平文で見る、ただ一つの場所。送り手は
 * `/h/<ingressKey>/<hookId>/<token>` に送り、リレーは使い捨ての data ソケットでホストへ渡す。
 * ここにあるものは保存もログへの出力もしない。登録の表はメモリにだけ置く。
 */

export const HOOK_INGRESS_LABEL = "k3relay-v1/hook-ingress";
export const HOOK_SALT_BYTES = 16;
/** 片道 1 フレーム: u32 ビッグエンディアンのヘッダー長、JSON のヘッダー、本文の順。 */
export const HOOK_FRAME_HEADER_MAX_BYTES = 32 * 1024;
export const HOOK_RESPONSE_BODY_MAX_BYTES = 4 * 1024;
export const HOOK_METHODS: ReadonlySet<string> = new Set(["GET", "POST", "PUT", "PATCH"]);

export const HOOK_PATH =
  /^\/h\/([a-z2-7]{32})\/([A-Za-z0-9._~%:-]{1,256})\/([A-Za-z0-9._~%-]{1,256})$/u;

/** `base32(sha256(lp(label) ‖ lp(Hk) ‖ lp(salt)))` の先頭 32 文字。ホストも同じ計算をする。 */
export function hookIngressKey(hk: Uint8Array, salt: Uint8Array): string {
  const digest = NodeCrypto.createHash("sha256")
    .update(lengthPrefixed(HOOK_INGRESS_LABEL, hk, salt))
    .digest();
  return base32(digest).slice(0, 32);
}

/** `key → hostId`（メモリだけ）。1 ホストに鍵は 1 つで、新しい `hooks-open` が置き換える。 */
export class HookRegistry {
  readonly #byKey = new Map<string, string>();
  readonly #byHost = new Map<string, string>();

  open(hostId: string, key: string): void {
    this.close(hostId);
    const holder = this.#byKey.get(key);
    if (holder !== undefined && holder !== hostId) return;
    this.#byKey.set(key, hostId);
    this.#byHost.set(hostId, key);
  }

  close(hostId: string): void {
    const key = this.#byHost.get(hostId);
    if (key === undefined) return;
    this.#byHost.delete(hostId);
    if (this.#byKey.get(key) === hostId) this.#byKey.delete(key);
  }

  lookup(key: string): string | undefined {
    return this.#byKey.get(key);
  }

  get size(): number {
    return this.#byHost.size;
  }
}

/** 直近の窓の中の、キーごとのバイト数。 */
export class ByteWindow {
  readonly #entries = new Map<string, Array<{ at: number; bytes: number }>>();

  private readonly windowMs: number;
  private readonly max: number;
  private readonly now: () => number;

  constructor(windowMs: number, max: number, now: () => number) {
    this.windowMs = windowMs;
    this.max = max;
    this.now = now;
  }

  #recent(key: string): Array<{ at: number; bytes: number }> {
    const entries = this.#entries.get(key);
    if (!entries) return [];
    const cutoff = this.now() - this.windowMs;
    let start = 0;
    while (start < entries.length && (entries[start]?.at ?? 0) <= cutoff) start += 1;
    if (start > 0) entries.splice(0, start);
    if (entries.length === 0) this.#entries.delete(key);
    return entries;
  }

  used(key: string): number {
    return this.#recent(key).reduce((total, entry) => total + entry.bytes, 0);
  }

  /** 上限（`max` を渡せばそれ）まであと何バイト足せるか。記録はしない。 */
  remaining(key: string, max = this.max): number {
    return Math.max(0, max - this.used(key));
  }

  add(key: string, bytes: number): void {
    this.reserve(key, bytes);
  }

  /**
   * 読む前に見込みの量を記録し、読み終えたら返す関数で実際の量に直す。確かめてから足すまでの間に、
   * 同時に読んでいる分だけ上限を超えないようにするため。
   */
  reserve(key: string, bytes: number): (actual: number) => void {
    const entry = { at: this.now(), bytes: Math.max(0, bytes) };
    const entries = this.#recent(key);
    if (entries.length === 0) this.#entries.set(key, entries);
    entries.push(entry);
    return (actual) => {
      entry.bytes = Math.max(0, actual);
    };
  }

  sweep(): void {
    for (const key of this.#entries.keys()) this.#recent(key);
  }
}

/** キーごとの同時数。`acquire` は解放の関数を返し、満杯（`max` を渡せばそれ）なら null。 */
export class KeyedSlots {
  readonly #counts = new Map<string, number>();

  private readonly max: number;

  constructor(max: number) {
    this.max = max;
  }

  acquire(key: string, max = this.max): (() => void) | null {
    const current = this.#counts.get(key) ?? 0;
    if (current >= max) return null;
    this.#counts.set(key, current + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const remaining = (this.#counts.get(key) ?? 1) - 1;
      if (remaining <= 0) this.#counts.delete(key);
      else this.#counts.set(key, remaining);
    };
  }
}

// ホップごとのヘッダー、接続元のアドレス、リレーだけが付けてよいものは落とす。ホストは
// `x-t3-*` の配達の証明とトレースの文脈を T3 Connect からだけ信じ、送り手からは信じない。
const DROPPED_HEADERS: ReadonlySet<string> = new Set([
  "host",
  "connection",
  "keep-alive",
  "transfer-encoding",
  "te",
  "trailer",
  "upgrade",
  "content-length",
  "expect",
  "cookie",
  "x-real-ip",
  "forwarded",
  "via",
  "true-client-ip",
  "traceparent",
  "tracestate",
  "b3",
]);
const DROPPED_HEADER_PREFIXES = ["proxy-", "cf-", "x-forwarded-", "x-b3-", "x-t3-"];
const MAX_FORWARDED_HEADERS = 64;
const MAX_HEADER_VALUE_BYTES = 8 * 1024;

/**
 * ホストが要る送り手のヘッダー（種類、イベント名、署名）だけを、件数と大きさの上限の中で渡す。
 * ホップごとのもの、アドレス、リレー専用のものは渡さない。
 */
export function forwardedHookHeaders(
  raw: Readonly<Record<string, string | ReadonlyArray<string> | undefined>>,
): Record<string, string> {
  const connection = Object.entries(raw).find(([name]) => name.toLowerCase() === "connection")?.[1];
  const nominated = new Set(
    (Array.isArray(connection) ? connection.join(",") : String(connection ?? ""))
      .split(",")
      .map((name) => name.trim().toLowerCase())
      .filter((name) => name !== ""),
  );
  const out: Record<string, string> = {};
  let count = 0;
  for (const [name, value] of Object.entries(raw)) {
    const lower = name.toLowerCase();
    if (
      value === undefined ||
      DROPPED_HEADERS.has(lower) ||
      nominated.has(lower) ||
      DROPPED_HEADER_PREFIXES.some((prefix) => lower.startsWith(prefix))
    ) {
      continue;
    }
    const text = Array.isArray(value) ? value.join(", ") : String(value);
    if (Buffer.byteLength(text) > MAX_HEADER_VALUE_BYTES) continue;
    if (count >= MAX_FORWARDED_HEADERS) break;
    out[lower] = text;
    count += 1;
  }
  return out;
}

export interface HookRequestHeader {
  readonly v: 1;
  readonly method: string;
  readonly rawHookId: string;
  readonly rawToken: string;
  readonly query: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly receivedAt: string;
}

export interface HookResponseHeader {
  readonly status: number;
  readonly outcome: string;
  readonly contentType: string;
}

export function encodeHookFrame(header: object, body: Uint8Array): Buffer {
  const json = Buffer.from(JSON.stringify(header), "utf8");
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32BE(json.length, 0);
  return Buffer.concat([prefix, json, Buffer.from(body)]);
}

/** 1 フレームのヘッダーと本文。形が違えば null。 */
export function decodeHookFrame(
  frame: Buffer,
): { readonly header: Record<string, unknown>; readonly body: Buffer } | null {
  if (frame.length < 4) return null;
  const length = frame.readUInt32BE(0);
  if (length > HOOK_FRAME_HEADER_MAX_BYTES || 4 + length > frame.length) return null;
  try {
    const value: unknown = JSON.parse(frame.subarray(4, 4 + length).toString("utf8"));
    if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
    return { header: value as Record<string, unknown>, body: frame.subarray(4 + length) };
  } catch {
    return null;
  }
}

const CONTENT_TYPE = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+\/[A-Za-z0-9!#$%&'*+.^_`|~-]+(;[ -~]{0,120})?$/u;

/** ホストの返事を確かめる: まともな状態コード、素直な Content-Type、小さな本文。 */
export function parseHookResponse(
  frame: Buffer,
): { readonly header: HookResponseHeader; readonly body: Buffer } | null {
  const decoded = decodeHookFrame(frame);
  if (!decoded) return null;
  const { status, outcome, contentType } = decoded.header;
  if (typeof status !== "number" || !Number.isInteger(status) || status < 200 || status > 599) {
    return null;
  }
  if (typeof outcome !== "string" || !/^[a-z_]{1,40}$/u.test(outcome)) return null;
  if (typeof contentType !== "string" || !CONTENT_TYPE.test(contentType)) return null;
  if (decoded.body.length > HOOK_RESPONSE_BODY_MAX_BYTES) return null;
  return { header: { status, outcome, contentType }, body: decoded.body };
}

/** 件数の表にトークンそのものを持たないよう、戻せない形にする。 */
export const hookUrlKey = (key: string, rawHookId: string, rawToken: string): string =>
  NodeCrypto.createHash("sha256")
    .update(lengthPrefixed(key, rawHookId, rawToken))
    .digest("base64url");

/** リレーが送り手に返す結果の種類。本文に ID は入れない。 */
export type HookResult =
  | "delivered"
  | "offline"
  | "rate-limited"
  | "too-large"
  | "busy"
  | "timeout"
  | "degraded"
  | "bad-request"
  | "error";

/** `/metrics` で数えるホストの結果。ほかは `other` に数える。 */
export const HOOK_HOST_OUTCOMES: ReadonlySet<string> = new Set([
  "accepted",
  "duplicate",
  "coalesced",
  "prompt_too_long",
  "filtered",
  "not_found",
  "rejected_signature",
  "disabled",
  "blocked_by_policy",
  "rate_limited",
  "queue_full",
  "expired",
  "invalid",
  "method_not_allowed",
  "body_too_large",
  "error",
]);
