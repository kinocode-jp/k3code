import type { GoogleGeminiAspectRatio, GoogleUsageResult } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

const ROBIN_COMPATIBILITY_VERSION = "1.135.1.1291";
const MAX_GRPC_FRAME_BYTES = 1024 * 1024;
export const MAX_GRPC_RESPONSE_BYTES = 8 * 1024 * 1024;
const MAX_PROTO_FIELDS = 100_000;
const MAX_PROTO_DEPTH = 32;
const MAX_PROTO_FIELD_NUMBER = 0x1fff_ffff;
const utf8Fatal = new TextDecoder("utf-8", { fatal: true });

const SUBSCRIPTION_TIER_LABELS: Readonly<Record<number, string>> = {
  1: "Free",
  2: "AI Pro",
  3: "AI Ultra",
  4: "AI Plus",
  5: "Ultra/Neon",
};

const IMAGE_GENERATION_CAPABILITIES = [1, 374, 579] as const;
const SUBSCRIPTION_TIER_CAPABILITY = 529;

const PUBLIC_YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
]);
const YOUTUBE_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const GENERATED_IMAGE_PATH_RE = /^\/gg-dl\/[A-Za-z0-9_-]{16,1024}(?:=[A-Za-z0-9_-]{1,32})?$/;
const IMAGE_PLACEHOLDER_RE =
  /https?:\/\/googleusercontent\.com\/(?:generated_image_content|image_generation_content)\/[^\s]+/gi;

const SUPPORTED_IMAGE_EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

export interface ProtoField {
  readonly number: number;
  readonly wire: number;
  readonly payload: Buffer;
}

function encodeVarint(value: number | bigint): Buffer {
  let n = BigInt(value);
  if (n < 0n || n > 0xffff_ffff_ffff_ffffn) throw new RangeError("Varint out of uint64 range");
  const out: number[] = [];
  do {
    out.push(Number(n & 0x7fn) | (n > 0x7fn ? 0x80 : 0));
    n >>= 7n;
  } while (n > 0n);
  return Buffer.from(out);
}

export function encodeVarintField(fieldNumber: number, value: number | bigint): Buffer {
  return Buffer.concat([encodeVarint(BigInt(fieldNumber) * 8n), encodeVarint(value)]);
}

export function encodeLengthDelimited(fieldNumber: number, payload: Buffer): Buffer {
  return Buffer.concat([
    encodeVarint(BigInt(fieldNumber) * 8n + 2n),
    encodeVarint(payload.length),
    payload,
  ]);
}

function encodeStringField(fieldNumber: number, value: string): Buffer {
  return encodeLengthDelimited(fieldNumber, Buffer.from(value, "utf8"));
}

function readVarint(
  input: Buffer,
  start: number,
): { readonly value: bigint; readonly end: number } {
  let value = 0n;
  for (let i = 0; i < 10; i++) {
    const byte = input[start + i];
    if (byte === undefined) throw new Error("Truncated varint");
    if (i === 9 && byte > 1) throw new Error("Varint overflows uint64");
    value |= BigInt(byte & 0x7f) << BigInt(i * 7);
    if ((byte & 0x80) === 0) return { value, end: start + i + 1 };
  }
  throw new Error("Invalid varint");
}

function parseProtobuf(input: Buffer): readonly ProtoField[] {
  if (input.length > MAX_GRPC_RESPONSE_BYTES) throw new RangeError("Protobuf payload too large");
  let count = 0;
  function readSequence(
    start: number,
    groupNumber: number | null,
    depth: number,
  ): { readonly fields: ProtoField[]; readonly end: number; readonly contentEnd: number } {
    if (depth > MAX_PROTO_DEPTH) throw new Error("Protobuf nesting exceeds limit");
    const fields: ProtoField[] = [];
    let pos = start;
    while (pos < input.length) {
      if (++count > MAX_PROTO_FIELDS) throw new Error("Protobuf field count exceeds limit");
      const fieldStart = pos;
      const key = readVarint(input, pos);
      pos = key.end;
      const number = Number(key.value >> 3n);
      const wire = Number(key.value & 7n);
      if (number < 1 || number > MAX_PROTO_FIELD_NUMBER) throw new Error("Invalid field number");
      if (wire === 4) {
        if (number !== groupNumber) throw new Error("Unmatched end group");
        return { fields, end: pos, contentEnd: fieldStart };
      }
      let payloadStart = pos;
      let payloadEnd: number | undefined;
      if (wire === 0) {
        pos = readVarint(input, pos).end;
      } else if (wire === 1) {
        pos += 8;
      } else if (wire === 5) {
        pos += 4;
      } else if (wire === 2) {
        const len = readVarint(input, pos);
        if (len.value > BigInt(MAX_GRPC_RESPONSE_BYTES)) throw new Error("Oversized length field");
        payloadStart = len.end;
        pos = payloadStart + Number(len.value);
      } else if (wire === 3) {
        const nested = readSequence(pos, number, depth + 1);
        payloadEnd = nested.contentEnd;
        pos = nested.end;
      } else {
        throw new Error("Unsupported wire type");
      }
      if (pos > input.length) throw new Error("Truncated protobuf field");
      fields.push({
        number,
        wire,
        payload: input.subarray(payloadStart, payloadEnd ?? pos),
      });
    }
    if (groupNumber !== null) throw new Error("Unterminated group");
    return { fields, end: pos, contentEnd: pos };
  }
  return readSequence(0, null, 0).fields;
}

function singleField(
  fields: readonly ProtoField[],
  number: number,
  wire: number,
): ProtoField | null {
  const matched = fields.filter((field) => field.number === number);
  if (matched.length > 1 || matched.some((field) => field.wire !== wire)) {
    throw new Error(`Invalid singular field ${number}`);
  }
  return matched[0] ?? null;
}

function optionalStringField(
  fields: readonly ProtoField[],
  number: number,
  maxBytes = 4096,
): string {
  const found = fields.find((field) => field.number === number && field.wire === 2);
  if (!found || !found.payload.length || found.payload.length > maxBytes) return "";
  try {
    return utf8Fatal.decode(found.payload);
  } catch {
    return "";
  }
}

function decodeBoundedInt(field: ProtoField | null, max = Number.MAX_SAFE_INTEGER): number | null {
  if (!field) return null;
  if (!field.payload.length || field.payload.length > 10) throw new Error("Invalid varint payload");
  const last = field.payload.at(-1);
  if (last === undefined || (last & 0x80) !== 0) throw new Error("Unterminated varint payload");
  let n = 0n;
  for (let i = 0; i < field.payload.length; i++) {
    const byte = field.payload[i];
    if (byte === undefined) throw new Error("Truncated varint payload");
    n |= BigInt(byte & 0x7f) << BigInt(i * 7);
  }
  if (n > BigInt(max)) throw new Error("Integer out of range");
  return Number(n);
}

function decodeTimestamp(payload: Buffer): string {
  if (payload.length > 128) throw new Error("Timestamp payload too large");
  const fields = parseProtobuf(payload);
  const seconds = decodeBoundedInt(singleField(fields, 1, 0), 253_402_300_799);
  const nanos = decodeBoundedInt(singleField(fields, 2, 0), 999_999_999);
  if (seconds === null) return "";
  const ms = seconds * 1000 + Math.floor((nanos ?? 0) / 1e6);
  const dt = DateTime.make(ms);
  return Option.isSome(dt) ? DateTime.formatIso(dt.value) : "";
}

export function frameGrpcMessage(payload: Buffer): Buffer {
  if (payload.length > MAX_GRPC_FRAME_BYTES) throw new RangeError("gRPC frame exceeds budget");
  const header = Buffer.alloc(5);
  header.writeUInt32BE(payload.length, 1);
  return Buffer.concat([header, payload]);
}

export class GrpcFrameReader {
  private readonly header = Buffer.allocUnsafe(5);
  private headerBytes = 0;
  private expectedLength: number | null = null;
  private payloadChunks: Buffer[] = [];
  private payloadBytes = 0;
  private closed = false;

  push(chunk: Buffer): Buffer[] {
    if (this.closed) throw new Error("Reader already closed");
    const frames: Buffer[] = [];
    let offset = 0;
    while (offset < chunk.length) {
      if (this.expectedLength === null) {
        const take = Math.min(5 - this.headerBytes, chunk.length - offset);
        chunk.copy(this.header, this.headerBytes, offset, offset + take);
        this.headerBytes += take;
        offset += take;
        if (this.headerBytes < 5) continue;
        if (this.header[0] !== 0) throw new Error("Compressed gRPC responses are not supported");
        const length = this.header.readUInt32BE(1);
        if (length > MAX_GRPC_FRAME_BYTES) throw new RangeError("gRPC frame exceeds budget");
        if (length === 0) {
          frames.push(Buffer.alloc(0));
          this.headerBytes = 0;
          continue;
        }
        this.expectedLength = length;
        continue;
      }
      const take = Math.min(this.expectedLength - this.payloadBytes, chunk.length - offset);
      const owned = Buffer.from(chunk.subarray(offset, offset + take));
      offset += take;
      this.payloadBytes += take;
      if (this.payloadChunks.length === 0 && this.payloadBytes === this.expectedLength) {
        frames.push(owned);
        this.headerBytes = 0;
        this.expectedLength = null;
        this.payloadBytes = 0;
        continue;
      }
      this.payloadChunks.push(owned);
      if (this.payloadBytes === this.expectedLength) {
        frames.push(Buffer.concat(this.payloadChunks, this.expectedLength));
        this.headerBytes = 0;
        this.expectedLength = null;
        this.payloadChunks = [];
        this.payloadBytes = 0;
      }
    }
    return frames;
  }

  finish(): void {
    this.closed = true;
    if (this.headerBytes > 0 || this.expectedLength !== null) {
      throw new Error("Truncated gRPC stream");
    }
  }
}

interface RequestMetadataOptions {
  readonly clientType: number;
  readonly uiSource: number;
  readonly languageCode: string;
  readonly interfaceLanguageCode: string;
  readonly clientVersion?: string | undefined;
  readonly clientInstanceId?: string | undefined;
  readonly triggerType?: number | undefined;
  readonly subscriptionTierCapability?: boolean | undefined;
  readonly imageGenerationCapabilities?: boolean | undefined;
}

function buildRequestMetadata(options: RequestMetadataOptions): Buffer {
  const fields: Buffer[] = [];
  if (options.triggerType !== undefined) {
    fields.push(encodeLengthDelimited(1, encodeVarintField(1, options.triggerType)));
  }
  fields.push(encodeLengthDelimited(2, encodeStringField(1, options.interfaceLanguageCode)));
  if (options.clientVersion !== undefined) {
    fields.push(encodeLengthDelimited(3, encodeStringField(1, options.clientVersion)));
  }
  fields.push(encodeVarintField(4, options.clientType));
  fields.push(encodeVarintField(5, options.uiSource));
  const capabilities: number[] = [];
  if (options.imageGenerationCapabilities) capabilities.push(...IMAGE_GENERATION_CAPABILITIES);
  if (options.subscriptionTierCapability) capabilities.push(SUBSCRIPTION_TIER_CAPABILITY);
  if (capabilities.length > 0) {
    fields.push(
      encodeLengthDelimited(
        6,
        encodeLengthDelimited(2, Buffer.concat(capabilities.map((cap) => encodeVarint(cap)))),
      ),
    );
  }
  fields.push(encodeStringField(7, options.languageCode));
  if (options.clientInstanceId !== undefined) {
    fields.push(encodeStringField(23, options.clientInstanceId));
  }
  return Buffer.concat(fields);
}

export function buildUserStatusRequest(): Buffer {
  return encodeLengthDelimited(
    1,
    buildRequestMetadata({
      clientType: 21,
      uiSource: 1,
      languageCode: "en",
      interfaceLanguageCode: "en",
      subscriptionTierCapability: true,
    }),
  );
}

export interface UploadedGeminiAttachment {
  readonly blobId: string;
  readonly mimeType: string;
}

export interface ProcessQueryWireOptions {
  readonly userText: string;
  readonly systemText?: string | undefined;
  readonly images?: readonly UploadedGeminiAttachment[] | undefined;
  readonly modeCategory: number | null;
  readonly thinkingLevel: number | null;
  readonly smartModelSelection: boolean;
  readonly allowNativeTools: boolean;
  readonly imageGeneration: boolean;
  readonly clientInstanceId: string;
}

const FRAME2_LEAD = Buffer.concat([encodeVarintField(1, 1), encodeVarint(1007n * 8n + 2n)]);
const FRAME2_INNER_TAG = encodeVarint(1n * 8n + 2n);
const FRAME3_WIRE = frameGrpcMessage(
  Buffer.concat([
    encodeVarintField(1, 1),
    encodeLengthDelimited(1007, encodeLengthDelimited(2, Buffer.alloc(0))),
  ]),
);

export function buildProcessQueryWire(options: ProcessQueryWireOptions): Buffer {
  const metadata = buildRequestMetadata({
    clientType: 21,
    uiSource: 1,
    languageCode: "en",
    interfaceLanguageCode: "en",
    clientVersion: ROBIN_COMPATIBILITY_VERSION,
    clientInstanceId: options.clientInstanceId,
    triggerType: 1,
    imageGenerationCapabilities: options.imageGeneration,
  });

  const attachmentFields = (options.images ?? []).map((image, index) => {
    const ext = SUPPORTED_IMAGE_EXTENSIONS[image.mimeType] ?? "png";
    const blob = Buffer.concat([
      encodeStringField(1, image.blobId),
      encodeVarintField(2, 1),
      encodeStringField(3, image.mimeType),
      encodeVarintField(4, 1),
    ]);
    return encodeLengthDelimited(
      3,
      Buffer.concat([
        encodeLengthDelimited(1, blob),
        encodeStringField(2, `image-${index + 1}.${ext}`),
      ]),
    );
  });

  const clientGenerateFields: Buffer[] = [
    encodeLengthDelimited(
      1,
      Buffer.concat([encodeStringField(1, options.userText), ...attachmentFields]),
    ),
    encodeVarintField(5, 1),
  ];
  if (options.imageGeneration) {
    clientGenerateFields.push(encodeLengthDelimited(8, encodeVarintField(1, 1)));
  }
  clientGenerateFields.push(encodeLengthDelimited(13, metadata));
  clientGenerateFields.push(encodeVarintField(15, options.allowNativeTools ? 0 : 1));
  if (options.systemText !== undefined && options.systemText.length > 0) {
    clientGenerateFields.push(encodeLengthDelimited(29, encodeStringField(4, options.systemText)));
  }
  // temporaryChat = 1 でユーザーアカウントの会話履歴を汚さない。
  clientGenerateFields.push(encodeVarintField(31, 1));
  clientGenerateFields.push(encodeVarintField(55, 0));
  clientGenerateFields.push(encodeVarintField(56, options.smartModelSelection ? 1 : 0));
  if (options.modeCategory !== null) {
    clientGenerateFields.push(encodeVarintField(47, options.modeCategory));
  }
  if (options.thinkingLevel !== null) {
    clientGenerateFields.push(encodeVarintField(48, options.thinkingLevel));
  }

  const template = Buffer.concat(clientGenerateFields);
  const initialBody = Buffer.concat([
    encodeLengthDelimited(1, metadata),
    encodeLengthDelimited(1001, encodeLengthDelimited(1, template)),
    encodeLengthDelimited(1004, Buffer.alloc(0)),
  ]);
  const initialFramePayload = Buffer.concat([
    encodeVarintField(1, 1),
    encodeLengthDelimited(1000, initialBody),
  ]);

  const textBytes = Buffer.from(options.userText, "utf8");
  const textLenVarint = encodeVarint(textBytes.length);
  const innerLen = FRAME2_INNER_TAG.length + textLenVarint.length + textBytes.length;
  const outerLenVarint = encodeVarint(innerLen);
  const frame2Payload = Buffer.concat([
    FRAME2_LEAD,
    outerLenVarint,
    FRAME2_INNER_TAG,
    textLenVarint,
    textBytes,
  ]);

  return Buffer.concat([
    frameGrpcMessage(initialFramePayload),
    frameGrpcMessage(frame2Payload),
    FRAME3_WIRE,
  ]);
}

export type GeminiBalanceRow = Extract<GoogleUsageResult, { kind: "balances" }>["rows"][number];

export function decodeGeminiUsageInfo(payload: Buffer): readonly GeminiBalanceRow[] {
  const root = parseProtobuf(payload);
  const groups = root.filter((field) => field.number === 3);
  if (groups.length > 16) throw new Error("Too many usage groups");
  const rows: GeminiBalanceRow[] = [];
  for (const group of groups) {
    if (group.wire !== 2 || group.payload.length > 64 * 1024)
      throw new Error("Invalid usage group");
    const groupFields = parseProtobuf(group.payload);
    const groupRows = groupFields.filter((field) => field.number === 2);
    if (groupRows.length > 32) throw new Error("Too many usage rows");
    for (const row of groupRows) {
      if (row.wire !== 2 || row.payload.length > 16 * 1024) throw new Error("Invalid usage row");
      const rowFields = parseProtobuf(row.payload);
      const timeField = singleField(rowFields, 1, 2);
      const percentField = singleField(rowFields, 2, 5);
      const labelField = singleField(rowFields, 3, 2);
      let remaining = "N/A";
      let hasPercent = false;
      if (percentField) {
        const pctUsed = percentField.payload.readFloatLE(0);
        if (!Number.isFinite(pctUsed) || pctUsed < 0 || pctUsed > 1) {
          throw new Error("Invalid usage percentage");
        }
        const usedPercent = Math.round(pctUsed * 100);
        remaining = `${Math.max(0, Math.min(100, 100 - usedPercent))}%`;
        hasPercent = true;
      }
      const label =
        labelField && labelField.payload.length <= 512 ? utf8Fatal.decode(labelField.payload) : "";
      const until = timeField ? decodeTimestamp(timeField.payload) : "";
      if (label || hasPercent) {
        rows.push({
          label: label || "Usage",
          remaining,
          until,
          scope: "",
          status: "",
        });
      }
    }
  }
  if (rows.length > 32) throw new Error("Too many total usage rows");
  return rows;
}

export function decodeGeminiSubscriptionTier(payload: Buffer): string {
  const fields = parseProtobuf(payload);
  const tier = decodeBoundedInt(singleField(fields, 21, 0), 0x7fff_ffff);
  if (tier === null) return "";
  return SUBSCRIPTION_TIER_LABELS[tier] ?? "";
}

export interface DecodedGeminiSource {
  readonly title: string;
  readonly url: string;
}

export interface DecodedGeminiFrame {
  readonly text: string | null;
  readonly model: string | null;
  readonly completed: boolean;
  readonly sources: readonly DecodedGeminiSource[];
  readonly generatedImageUrls: readonly string[];
}

function isSafePublicWebUrl(raw: string): boolean {
  if (!raw || raw.length > 4096 || /[\s\x00-\x1f\x7f]/.test(raw)) return false;
  const parsed = URL.parse(raw);
  if (!parsed) return false;
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
  if (parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
    return false;
  }
  if (/^(?:127\.|10\.|192\.168\.|169\.254\.|0\.|\[?::1\]?|\[?fc|\[?fd|\[?fe80)/i.test(host)) {
    return false;
  }
  return true;
}

function parseSafe(bytes: Buffer): readonly ProtoField[] {
  if (!bytes.length) return [];
  try {
    return parseProtobuf(bytes);
  } catch {
    return [];
  }
}

function extractSourcesFromModelFields(modelFields: readonly ProtoField[]): DecodedGeminiSource[] {
  const seen = new Set<string>();
  const sources: DecodedGeminiSource[] = [];
  for (const field of modelFields) {
    if (field.number !== 14 || field.wire !== 2) continue;
    const srcFields = parseSafe(field.payload);
    const webAction = srcFields.find((f) => f.number === 8 && f.wire === 2);
    if (!webAction) continue;
    const actionFields = parseSafe(webAction.payload);
    const url = optionalStringField(actionFields, 1, 4096);
    if (!isSafePublicWebUrl(url) || seen.has(url)) continue;
    seen.add(url);
    const title =
      optionalStringField(srcFields, 5, 512) ||
      optionalStringField(srcFields, 3, 512) ||
      URL.parse(url)?.hostname ||
      url;
    sources.push({ title, url });
    if (sources.length >= 24) break;
  }
  return sources;
}

function extractGeneratedImageUrlsFromModelFields(modelFields: readonly ProtoField[]): string[] {
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const treeField of modelFields) {
    if (treeField.number !== 5 || treeField.wire !== 2) continue;
    for (const nodeField of parseSafe(treeField.payload)) {
      if (nodeField.number !== 1 || nodeField.wire !== 2) continue;
      for (const blockField of parseSafe(nodeField.payload)) {
        if (blockField.number !== 21 || blockField.wire !== 2) continue;
        for (const imgField of parseSafe(blockField.payload)) {
          if (imgField.number !== 1 || imgField.wire !== 2) continue;
          const img = parseSafe(imgField.payload);
          const p3 = img.find((f) => f.number === 3 && f.wire === 2);
          const c31 = p3 ? parseSafe(p3.payload).find((f) => f.number === 1 && f.wire === 2) : null;
          const w311 = c31
            ? parseSafe(c31.payload).find((f) => f.number === 1 && f.wire === 2)
            : null;
          const a3114 = w311
            ? parseSafe(w311.payload).find((f) => f.number === 4 && f.wire === 2)
            : null;
          const url =
            optionalStringField(img, 1, 2048) ||
            (a3114 ? optionalStringField(parseSafe(a3114.payload), 4, 2048) : "");
          if (url && !seen.has(url)) {
            seen.add(url);
            urls.push(url);
          }
        }
      }
    }
  }
  return urls;
}

export function decodeProcessQueryFrame(frameBytes: Buffer): DecodedGeminiFrame | null {
  const outer = parseSafe(frameBytes);
  const ext1003 = outer.find((field) => field.number === 1003 && field.wire === 2);
  if (!ext1003 || !ext1003.payload.length) return null;
  const wrapper = parseSafe(ext1003.payload);
  const inner = wrapper.find((field) => field.number === 1 && field.wire === 2);
  if (!inner || !inner.payload.length) return null;
  const fields = parseSafe(inner.payload);
  const completedField = fields.find((field) => field.number === 9 && field.wire === 0) ?? null;
  let completed = false;
  if (completedField) {
    try {
      completed = decodeBoundedInt(completedField, 1) === 1;
    } catch {
      completed = false;
    }
  }
  const modelDisplay =
    optionalStringField(fields, 52, 256) || optionalStringField(fields, 30, 256) || null;
  let text: string | null = null;
  const sources: DecodedGeminiSource[] = [];
  const generatedImageUrls: string[] = [];

  for (const modelField of fields) {
    if (modelField.number !== 1 || modelField.wire !== 2) continue;
    const modelFields = parseSafe(modelField.payload);
    if (text === null) {
      const displayField = modelFields.find((field) => field.number === 2 && field.wire === 2);
      if (displayField) {
        const displayText = optionalStringField(
          parseSafe(displayField.payload),
          1,
          MAX_GRPC_FRAME_BYTES,
        );
        if (displayText.length > 0) text = displayText;
      }
    }
    sources.push(...extractSourcesFromModelFields(modelFields));
    generatedImageUrls.push(...extractGeneratedImageUrlsFromModelFields(modelFields));
  }

  return { text, model: modelDisplay, completed, sources, generatedImageUrls };
}

export function stripGeneratedImagePlaceholders(text: string): string {
  return text.replace(IMAGE_PLACEHOLDER_RE, "").trim();
}

export function buildImageGenerationPrompt(
  prompt: string,
  aspectRatio?: GoogleGeminiAspectRatio,
): string {
  const base = prompt.trim();
  if (!aspectRatio) return base;
  return `${base}\n\nAspect ratio: ${aspectRatio}.`;
}

export function normalizePublicYouTubeUrl(rawUrl: string): string | null {
  if (!rawUrl.trim() || rawUrl.length > 2048) return null;
  const parsed = URL.parse(rawUrl.trim());
  if (!parsed) return null;
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (parsed.username || parsed.password || parsed.port) return null;
  const host = parsed.hostname.toLowerCase();
  if (!PUBLIC_YOUTUBE_HOSTS.has(host)) return null;
  if (host === "youtu.be") {
    const match = /^\/([A-Za-z0-9_-]{11})\/?$/.exec(parsed.pathname);
    return match?.[1] ? `https://www.youtube.com/watch?v=${match[1]}` : null;
  }
  if (parsed.pathname === "/watch") {
    const id = parsed.searchParams.get("v");
    return id && YOUTUBE_VIDEO_ID_RE.test(id) ? `https://www.youtube.com/watch?v=${id}` : null;
  }
  const match = /^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})\/?$/.exec(parsed.pathname);
  return match?.[1] ? `https://www.youtube.com/watch?v=${match[1]}` : null;
}

export function validateGeneratedImageUrl(rawUrl: string): string | null {
  if (!rawUrl || rawUrl.length > 2048 || /[\s\x00-\x1f\x7f]/.test(rawUrl)) return null;
  const parsed = URL.parse(rawUrl);
  if (!parsed) return null;
  if (
    parsed.protocol !== "https:" ||
    parsed.hostname !== "lh3.googleusercontent.com" ||
    parsed.port !== "" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.search !== "" ||
    parsed.hash !== "" ||
    !GENERATED_IMAGE_PATH_RE.test(parsed.pathname)
  ) {
    return null;
  }
  const fullPath = parsed.pathname.includes("=") ? parsed.pathname : `${parsed.pathname}=s0`;
  return `https://lh3.googleusercontent.com${fullPath}`;
}

export interface DetectedImageInfo {
  readonly mimeType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
  readonly extension: "png" | "jpg" | "webp" | "gif";
  readonly width?: number | undefined;
  readonly height?: number | undefined;
}

export function detectImageInfo(bytes: Buffer): DetectedImageInfo | null {
  if (bytes.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return {
      mimeType: "image/png",
      extension: "png",
      width: bytes.readUInt32BE(16),
      height: bytes.readUInt32BE(20),
    };
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mimeType: "image/jpeg", extension: "jpg" };
  }
  // GIF87a / GIF89a
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return {
      mimeType: "image/gif",
      extension: "gif",
      width: bytes.readUInt16LE(6),
      height: bytes.readUInt16LE(8),
    };
  }
  // WebP: RIFF....WEBP
  if (
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { mimeType: "image/webp", extension: "webp" };
  }
  return null;
}
