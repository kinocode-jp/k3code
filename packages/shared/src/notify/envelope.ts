import * as Schema from "effect/Schema";
import { randomBytes } from "@noble/hashes/utils.js";
import { sha256 } from "@noble/hashes/sha2.js";

import { encodeBase64url } from "../relay/encoding.ts";
import {
  HPKE_ENC_BYTES,
  HPKE_KEY_BYTES,
  HPKE_TAG_BYTES,
  HpkeError,
  hpkeOpen,
  hpkeSeal,
} from "./hpke.ts";

/**
 * The envelope a host seals to one device's notification key `Nk` (spec §13): the relay and
 * APNs / FCM carry it opaque. The layout is mirrored by the iOS extension and the Android service
 * and written out in infra/k3-relay/docs/NOTIFICATIONS.md; change it only with a new version.
 */

const NOTIFY_ENVELOPE_VERSION = 1;
const NOTIFY_KEY_ID_BYTES = 8;
export const NOTIFY_HEADER_BYTES = 1 + NOTIFY_KEY_ID_BYTES;
const NOTIFY_PAD_BUCKETS = [256, 512, 1024] as const;
const MAX_PADDED = NOTIFY_PAD_BUCKETS[NOTIFY_PAD_BUCKETS.length - 1]!;
export const NOTIFY_MAX_ENVELOPE_BYTES =
  NOTIFY_HEADER_BYTES + HPKE_ENC_BYTES + MAX_PADDED + HPKE_TAG_BYTES;
const NOTIFY_MIN_ENVELOPE_BYTES =
  NOTIFY_HEADER_BYTES + HPKE_ENC_BYTES + NOTIFY_PAD_BUCKETS[0] + HPKE_TAG_BYTES;
export const NOTIFY_TITLE_MAX_CHARS = 80;
export const NOTIFY_TEXT_MAX_CHARS = 200;
export const NOTIFY_BOT_NAME_MAX_CHARS = 80;
const NOTIFY_QUESTION_ID_MAX_CHARS = 128;
/** An alert older than this is dropped: it is stale, or the relay is replaying it. */
export const NOTIFY_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const NOTIFY_FUTURE_SKEW_MS = 5 * 60 * 1000;

const INFO = new TextEncoder().encode("k3relay-v1/notify");
const KEY_ID_LABEL = new TextEncoder().encode("k3relay-v1/notify-key-id");
const ID_PATTERN = /^[A-Za-z0-9_-]{22}$/u;
const REF_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/u;
const BOT_ID_PATTERN = /^[A-Za-z0-9_-]{1,40}$/u;
const BOT_ICON_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const BOT_HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/u;
const BOT_IMAGE_TAG_PATTERN = /^[a-f0-9]{16}$/u;

/** Short deterministic revision tag derived from a bot's uploaded favicon path. */
export const botNotificationImageTag = (faviconPath: string): string =>
  hex(sha256(new TextEncoder().encode(faviconPath)).subarray(0, 8));
const BOT_COLORS = new Set([
  "gray",
  "red",
  "orange",
  "amber",
  "yellow",
  "lime",
  "green",
  "emerald",
  "teal",
  "cyan",
  "sky",
  "blue",
  "indigo",
  "violet",
  "purple",
  "fuchsia",
  "pink",
  "rose",
]);

/**
 * `device`: a device joined the host by introduction; sent regardless of the device's choices.
 * `activity`: 作業状況の集約。通知としては出さず、ウィジェットと常時表示の通知を描き直す。
 */
const NOTIFY_KINDS = [
  "approval",
  "input",
  "completed",
  "failed",
  "test",
  "device",
  "activity",
] as const;
export type NotifyKind = (typeof NOTIFY_KINDS)[number];

/** 作業状況の行の段階。`stale` は端末が自分で決めるので、封筒には入れない。 */
const NOTIFY_ACTIVITY_PHASES = [
  "starting",
  "running",
  "waiting_for_approval",
  "waiting_for_input",
  "completed",
  "failed",
] as const;
export type NotifyActivityPhase = (typeof NOTIFY_ACTIVITY_PHASES)[number];
/** 行はこの数まで。スレッド ID が長くても、0 埋めの最大の段（1024 バイト）に収める。 */
export const NOTIFY_ACTIVITY_MAX_ROWS = 6;
const NOTIFY_ACTIVITY_MAX_COUNT = 9_999;

export interface NotifyActivityRow {
  /** スレッド ID。題名は入れない（中身を最小限にする）。 */
  readonly thread: string;
  readonly phase: NotifyActivityPhase;
}

/** ホスト 1 台ぶんの作業状況。`active` は動いている数、`attention` は人を待っている数。 */
export interface NotifyActivity {
  readonly active: number;
  readonly attention: number;
  readonly rows: ReadonlyArray<NotifyActivityRow>;
}

/** Bot identity and avatar hints so mobile can render rich bot-specific notifications. */
export interface NotifyBot {
  readonly id: string;
  readonly name: string;
  readonly icon?: string;
  readonly color?: string;
  readonly eyeColor?: string;
  readonly bodyColor?: string;
  readonly imageTag?: string;
  readonly emoji?: string;
  readonly monogram?: string;
}

/**
 * End-to-end encrypted notification payload sealed to the device's `Nk`.
 * Optional `title`, `text`, `requestId`, `questionId`, and `bot` let the device render meaningful
 * summaries / agent questions, bot avatars, and inline direct replies without exposing plaintext to the relay.
 */
export interface NotifyPayload {
  readonly v: 1;
  /** Random per notification, so a replayed envelope is recognised. */
  readonly id: string;
  readonly ts: number;
  readonly kind: NotifyKind;
  readonly env: string;
  readonly thread?: string;
  readonly title?: string;
  readonly text?: string;
  readonly requestId?: string;
  readonly questionId?: string;
  /** `kind` が `activity` のときだけある。 */
  readonly activity?: NotifyActivity;
  readonly bot?: NotifyBot;
}

export type NotifyOpenFailure =
  | "malformed"
  | "unknown-key"
  | "open-failed"
  | "bad-payload"
  | "stale"
  | "replayed";

export type NotifyOpenResult =
  | {
      readonly ok: true;
      readonly payload: NotifyPayload;
      readonly keyId: string;
    }
  | { readonly ok: false; readonly reason: NotifyOpenFailure };

export class NotifyPayloadError extends Schema.TaggedError<NotifyPayloadError>()(
  "NotifyPayloadError",
  { problem: Schema.String },
) {
  override get message(): string {
    return `The notification payload is invalid: ${this.problem}.`;
  }
}

const hex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

// 通常のプッシュ通知ではプロバイダーの要求 ID を開示せず、端末上の質問と照合する。
export const notificationRequestKey = (requestId: string): string =>
  hex(sha256(new TextEncoder().encode(`notification-request:${requestId}`)));

/** `sha256("k3relay-v1/notify-key-id" ‖ Nk)`, first 8 bytes, in hex: which key a device needs. */
export const notifyKeyId = (publicKey: Uint8Array): string => {
  if (publicKey.length !== HPKE_KEY_BYTES) throw new HpkeError({ reason: "invalid-key" });
  const input = new Uint8Array(KEY_ID_LABEL.length + publicKey.length);
  input.set(KEY_ID_LABEL);
  input.set(publicKey, KEY_ID_LABEL.length);
  return hex(sha256(input).subarray(0, NOTIFY_KEY_ID_BYTES));
};

export const newNotifyId = (): string => encodeBase64url(randomBytes(16));

const isRef = (value: unknown): value is string =>
  typeof value === "string" && REF_PATTERN.test(value);

const isCount = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isSafeInteger(value) &&
  value >= 0 &&
  value <= NOTIFY_ACTIVITY_MAX_COUNT;

const validateActivity = (value: unknown): NotifyActivity | null => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).some((key) => key !== "active" && key !== "attention" && key !== "rows")
  ) {
    return null;
  }
  if (!isCount(record.active) || !isCount(record.attention) || !Array.isArray(record.rows)) {
    return null;
  }
  if (record.rows.length > NOTIFY_ACTIVITY_MAX_ROWS) return null;
  const rows: NotifyActivityRow[] = [];
  for (const row of record.rows as ReadonlyArray<unknown>) {
    if (typeof row !== "object" || row === null || Array.isArray(row)) return null;
    const fields = row as Record<string, unknown>;
    if (Object.keys(fields).some((key) => key !== "thread" && key !== "phase")) return null;
    if (!isRef(fields.thread)) return null;
    if (!NOTIFY_ACTIVITY_PHASES.includes(fields.phase as NotifyActivityPhase)) return null;
    rows.push({ thread: fields.thread, phase: fields.phase as NotifyActivityPhase });
  }
  return { active: record.active, attention: record.attention, rows };
};

const validateBot = (value: unknown): NotifyBot | null => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const allowed = new Set([
    "id",
    "name",
    "icon",
    "color",
    "eyeColor",
    "bodyColor",
    "imageTag",
    "emoji",
    "monogram",
  ]);
  for (const key of Object.keys(record)) if (!allowed.has(key)) return null;
  if (typeof record.id !== "string" || !BOT_ID_PATTERN.test(record.id)) return null;
  if (
    typeof record.name !== "string" ||
    record.name.length === 0 ||
    [...record.name].length > NOTIFY_BOT_NAME_MAX_CHARS
  ) {
    return null;
  }
  if (
    record.icon !== undefined &&
    (typeof record.icon !== "string" ||
      record.icon.length === 0 ||
      record.icon.length > 64 ||
      !BOT_ICON_PATTERN.test(record.icon))
  ) {
    return null;
  }
  if (
    record.color !== undefined &&
    (typeof record.color !== "string" || !BOT_COLORS.has(record.color))
  ) {
    return null;
  }
  if (
    record.eyeColor !== undefined &&
    (typeof record.eyeColor !== "string" || !BOT_HEX_COLOR_PATTERN.test(record.eyeColor))
  ) {
    return null;
  }
  if (
    record.bodyColor !== undefined &&
    (typeof record.bodyColor !== "string" ||
      (!BOT_COLORS.has(record.bodyColor) && !BOT_HEX_COLOR_PATTERN.test(record.bodyColor)))
  ) {
    return null;
  }
  if (
    record.imageTag !== undefined &&
    (typeof record.imageTag !== "string" || !BOT_IMAGE_TAG_PATTERN.test(record.imageTag))
  ) {
    return null;
  }
  if (
    record.emoji !== undefined &&
    (typeof record.emoji !== "string" || record.emoji.length === 0 || [...record.emoji].length > 32)
  ) {
    return null;
  }
  if (
    record.monogram !== undefined &&
    (typeof record.monogram !== "string" ||
      record.monogram.length === 0 ||
      [...record.monogram].length > 32)
  ) {
    return null;
  }
  return {
    id: record.id,
    name: record.name,
    ...(record.icon === undefined ? {} : { icon: record.icon }),
    ...(record.color === undefined ? {} : { color: record.color }),
    ...(record.eyeColor === undefined ? {} : { eyeColor: record.eyeColor }),
    ...(record.bodyColor === undefined ? {} : { bodyColor: record.bodyColor }),
    ...(record.imageTag === undefined ? {} : { imageTag: record.imageTag }),
    ...(record.emoji === undefined ? {} : { emoji: record.emoji }),
    ...(record.monogram === undefined ? {} : { monogram: record.monogram }),
  };
};

/** The payload with every field checked, or a reason it is not one. */
const validatePayload = (value: unknown): NotifyPayload | string => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "not an object";
  const record = value as Record<string, unknown>;
  const allowed = new Set([
    "v",
    "id",
    "ts",
    "kind",
    "env",
    "thread",
    "title",
    "text",
    "requestId",
    "questionId",
    "activity",
    "bot",
  ]);
  for (const key of Object.keys(record)) if (!allowed.has(key)) return `unknown field ${key}`;
  if (record.v !== 1) return "version";
  if (typeof record.id !== "string" || !ID_PATTERN.test(record.id)) return "id";
  if (typeof record.ts !== "number" || !Number.isSafeInteger(record.ts) || record.ts < 0) {
    return "ts";
  }
  if (!NOTIFY_KINDS.includes(record.kind as NotifyKind)) return "kind";
  if (!isRef(record.env)) return "env";
  if (record.thread !== undefined && !isRef(record.thread)) return "thread";
  if (
    record.title !== undefined &&
    (typeof record.title !== "string" ||
      record.title.length === 0 ||
      [...record.title].length > NOTIFY_TITLE_MAX_CHARS)
  ) {
    return "title";
  }
  if (
    record.text !== undefined &&
    (typeof record.text !== "string" ||
      record.text.length === 0 ||
      [...record.text].length > NOTIFY_TEXT_MAX_CHARS)
  ) {
    return "text";
  }
  if (record.requestId !== undefined && !isRef(record.requestId)) return "requestId";
  if (
    record.questionId !== undefined &&
    (typeof record.questionId !== "string" ||
      record.questionId.length === 0 ||
      [...record.questionId].length > NOTIFY_QUESTION_ID_MAX_CHARS)
  ) {
    return "questionId";
  }
  const activity = record.activity === undefined ? undefined : validateActivity(record.activity);
  if (activity === null || (record.kind === "activity") !== (activity !== undefined)) {
    return "activity";
  }
  const bot = record.bot === undefined ? undefined : validateBot(record.bot);
  if (bot === null || (record.kind === "activity" && bot !== undefined)) {
    return "bot";
  }
  return {
    v: 1,
    id: record.id,
    ts: record.ts,
    kind: record.kind as NotifyKind,
    env: record.env,
    ...(record.thread === undefined ? {} : { thread: record.thread as string }),
    ...(record.title === undefined ? {} : { title: record.title as string }),
    ...(record.text === undefined ? {} : { text: record.text as string }),
    ...(record.requestId === undefined ? {} : { requestId: record.requestId as string }),
    ...(record.questionId === undefined ? {} : { questionId: record.questionId as string }),
    ...(activity === undefined ? {} : { activity }),
    ...(bot === undefined ? {} : { bot }),
  };
};

const encodePayload = (payload: NotifyPayload): Uint8Array =>
  new TextEncoder().encode(
    JSON.stringify({
      v: payload.v,
      id: payload.id,
      ts: payload.ts,
      kind: payload.kind,
      env: payload.env,
      ...(payload.thread === undefined ? {} : { thread: payload.thread }),
      ...(payload.title === undefined ? {} : { title: payload.title }),
      ...(payload.text === undefined ? {} : { text: payload.text }),
      ...(payload.requestId === undefined ? {} : { requestId: payload.requestId }),
      ...(payload.questionId === undefined ? {} : { questionId: payload.questionId }),
      ...(payload.activity === undefined
        ? {}
        : {
            activity: {
              active: payload.activity.active,
              attention: payload.activity.attention,
              rows: payload.activity.rows.map((row) => ({ thread: row.thread, phase: row.phase })),
            },
          }),
      ...(payload.bot === undefined
        ? {}
        : {
            bot: {
              id: payload.bot.id,
              name: payload.bot.name,
              ...(payload.bot.icon === undefined ? {} : { icon: payload.bot.icon }),
              ...(payload.bot.color === undefined ? {} : { color: payload.bot.color }),
              ...(payload.bot.eyeColor === undefined ? {} : { eyeColor: payload.bot.eyeColor }),
              ...(payload.bot.bodyColor === undefined ? {} : { bodyColor: payload.bot.bodyColor }),
              ...(payload.bot.imageTag === undefined ? {} : { imageTag: payload.bot.imageTag }),
              ...(payload.bot.emoji === undefined ? {} : { emoji: payload.bot.emoji }),
              ...(payload.bot.monogram === undefined ? {} : { monogram: payload.bot.monogram }),
            },
          }),
    }),
  );

/**
 * 収まらないときは、作業状況の行または本文（`text`）を後ろから落として最大の段に収める。
 */
const fitPayload = (payload: NotifyPayload): Uint8Array => {
  let current = payload;
  let json = encodePayload(current);

  if (json.length + 2 > MAX_PADDED && current.activity !== undefined) {
    const base = current;
    const activity = current.activity;
    let rows = activity.rows.length;
    while (json.length + 2 > MAX_PADDED && rows > 0) {
      rows -= 1;
      current = {
        ...base,
        activity: { ...activity, rows: activity.rows.slice(0, rows) },
      };
      json = encodePayload(current);
    }
  }

  if (json.length + 2 > MAX_PADDED && current.text !== undefined) {
    const base = current;
    const chars = [...current.text];
    while (json.length + 2 > MAX_PADDED && chars.length > 4) {
      chars.length = Math.max(4, chars.length - 8);
      current = { ...base, text: `${chars.join("").trimEnd()}…` };
      json = encodePayload(current);
    }
  }

  if (json.length + 2 > MAX_PADDED && current.title !== undefined) {
    const base = current;
    const chars = [...current.title];
    while (json.length + 2 > MAX_PADDED && chars.length > 4) {
      chars.length = Math.max(4, chars.length - 8);
      current = { ...base, title: `${chars.join("").trimEnd()}…` };
      json = encodePayload(current);
    }
  }

  if (json.length + 2 > MAX_PADDED && current.text !== undefined) {
    const { text: _droppedText, ...withoutText } = current;
    current = withoutText;
    json = encodePayload(current);
  }

  if (json.length + 2 > MAX_PADDED && current.title !== undefined) {
    const { title: _droppedTitle, ...withoutTitle } = current;
    current = withoutTitle;
    json = encodePayload(current);
  }

  if (json.length + 2 > MAX_PADDED && current.bot !== undefined) {
    const strippedBot: NotifyBot = {
      id: current.bot.id,
      name: current.bot.name,
      ...(current.bot.color === undefined ? {} : { color: current.bot.color }),
    };
    const base: NotifyPayload = { ...current, bot: strippedBot };
    current = base;
    json = encodePayload(current);

    const nameChars = [...strippedBot.name];
    while (json.length + 2 > MAX_PADDED && nameChars.length > 4) {
      nameChars.length = Math.max(4, nameChars.length - 8);
      current = {
        ...base,
        bot: { ...strippedBot, name: `${nameChars.join("").trimEnd()}…` },
      };
      json = encodePayload(current);
    }

    if (json.length + 2 > MAX_PADDED) {
      const { bot: _droppedBot, ...withoutBot } = current;
      current = withoutBot;
      json = encodePayload(current);
    }
  }

  if (
    json.length + 2 > MAX_PADDED &&
    (current.requestId !== undefined || current.questionId !== undefined)
  ) {
    const {
      requestId: _droppedRequestId,
      questionId: _droppedQuestionId,
      ...withoutReply
    } = current;
    current = withoutReply;
    json = encodePayload(current);
  }

  return json;
};

const pad = (json: Uint8Array): Uint8Array => {
  const bucket = NOTIFY_PAD_BUCKETS.find((size) => json.length + 2 <= size);
  if (bucket === undefined) throw new NotifyPayloadError({ problem: "too large" });
  const out = new Uint8Array(bucket);
  out[0] = json.length >>> 8;
  out[1] = json.length & 0xff;
  out.set(json, 2);
  return out;
};

const unpad = (padded: Uint8Array): Uint8Array | null => {
  if (!(NOTIFY_PAD_BUCKETS as ReadonlyArray<number>).includes(padded.length)) return null;
  const length = ((padded[0] ?? 0) << 8) | (padded[1] ?? 0);
  if (length + 2 > padded.length) return null;
  for (let index = 2 + length; index < padded.length; index += 1) {
    if (padded[index] !== 0) return null;
  }
  return padded.subarray(2, 2 + length);
};

/** Seals one notification to one device key. A fresh ephemeral key every time. */
export const sealNotification = (input: {
  readonly recipientPublicKey: Uint8Array;
  readonly payload: NotifyPayload;
}): Uint8Array => {
  const payload = validatePayload(input.payload);
  if (typeof payload === "string") {
    throw new NotifyPayloadError({ problem: payload });
  }
  const json = fitPayload(payload);
  const header = new Uint8Array(NOTIFY_HEADER_BYTES);
  header[0] = NOTIFY_ENVELOPE_VERSION;
  const keyId = notifyKeyId(input.recipientPublicKey);
  for (let index = 0; index < NOTIFY_KEY_ID_BYTES; index += 1) {
    header[1 + index] = Number.parseInt(keyId.slice(index * 2, index * 2 + 2), 16);
  }
  const { enc, ciphertext } = hpkeSeal({
    recipientPublicKey: input.recipientPublicKey,
    info: INFO,
    aad: header,
    plaintext: pad(json),
  });
  const out = new Uint8Array(header.length + enc.length + ciphertext.length);
  out.set(header);
  out.set(enc, header.length);
  out.set(ciphertext, header.length + enc.length);
  return out;
};

/** Which key an envelope is for, without opening it. */
export const notifyEnvelopeKeyId = (envelope: Uint8Array): string | null => {
  if (
    envelope.length < NOTIFY_MIN_ENVELOPE_BYTES ||
    envelope.length > NOTIFY_MAX_ENVELOPE_BYTES ||
    envelope[0] !== NOTIFY_ENVELOPE_VERSION
  ) {
    return null;
  }
  return hex(envelope.subarray(1, NOTIFY_HEADER_BYTES));
};

/**
 * Remembers recent notification ids, so the same envelope delivered twice (a relay replaying it,
 * or APNs redelivering) is shown once. Bounded; older ids fall out, and the age check covers them.
 */
export interface NotifyReplayGuard {
  /** False when the id was seen already; records it otherwise. */
  readonly accept: (id: string) => boolean;
}

export const makeNotifyReplayGuard = (capacity = 512): NotifyReplayGuard => {
  const seen = new Set<string>();
  return {
    accept: (id) => {
      if (seen.has(id)) return false;
      seen.add(id);
      if (seen.size > capacity) {
        const oldest = seen.values().next().value;
        if (oldest !== undefined) seen.delete(oldest);
      }
      return true;
    },
  };
};

/**
 * Opens an envelope with the device's key for its key id. The checks run in this order, and each
 * failure has its own reason: layout, key, AEAD, payload, age, then replay.
 */
export const openNotification = (input: {
  readonly envelope: Uint8Array;
  readonly secretKeyFor: (keyId: string) => Uint8Array | undefined;
  readonly now: number;
  readonly replay?: NotifyReplayGuard;
  readonly maxAgeMs?: number;
}): NotifyOpenResult => {
  const keyId = notifyEnvelopeKeyId(input.envelope);
  if (keyId === null) return { ok: false, reason: "malformed" };
  const secretKey = input.secretKeyFor(keyId);
  if (secretKey === undefined || secretKey.length !== HPKE_KEY_BYTES) {
    return { ok: false, reason: "unknown-key" };
  }
  const header = input.envelope.subarray(0, NOTIFY_HEADER_BYTES);
  const enc = input.envelope.subarray(NOTIFY_HEADER_BYTES, NOTIFY_HEADER_BYTES + HPKE_ENC_BYTES);
  const ciphertext = input.envelope.subarray(NOTIFY_HEADER_BYTES + HPKE_ENC_BYTES);
  let padded: Uint8Array;
  try {
    padded = hpkeOpen({ enc, recipientSecretKey: secretKey, info: INFO, aad: header, ciphertext });
  } catch {
    return { ok: false, reason: "open-failed" };
  }
  const json = unpad(padded);
  if (json === null) return { ok: false, reason: "bad-payload" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(json));
  } catch {
    return { ok: false, reason: "bad-payload" };
  }
  const payload = validatePayload(parsed);
  if (typeof payload === "string") return { ok: false, reason: "bad-payload" };
  const maxAge = input.maxAgeMs ?? NOTIFY_MAX_AGE_MS;
  if (payload.ts < input.now - maxAge || payload.ts > input.now + NOTIFY_FUTURE_SKEW_MS) {
    return { ok: false, reason: "stale" };
  }
  if (input.replay !== undefined && !input.replay.accept(payload.id)) {
    return { ok: false, reason: "replayed" };
  }
  return { ok: true, payload, keyId };
};
