import { hasRelayPlayer } from "./relayPlayback";
import {
  readRelayAssetRange,
  readRelayPlaybackRange,
  RELAY_ASSET_LIMITS,
  type RelayAssetCache,
} from "@t3tools/client-runtime/k3relay";
import { mediaKindFromPath } from "@t3tools/shared/mediaPreview";
import { requireOptionalNativeModule } from "expo";

import { uuidv4 } from "./uuid";

type Source = Parameters<RelayAssetCache["resolve"]>[0];
interface VideoRead {
  id: string;
  token: string;
  offset: number;
  size: number;
}
interface VideoBridge {
  startMediaServer?: () => Promise<number>;
  videoAuthority?: () => string | null;
  addListener(event: "onVideoRead", listener: (read: VideoRead) => void): void;
  addListener(event: "onVideoCancel", listener: (event: { id: string }) => void): void;
  completeVideoRead: (id: string, bytes: Uint8Array, total: number) => void;
}

const entries = new Map<string, string>();
const tokens = new Map<string, Source>();
const active = new Map<string, { token: string; controller: AbortController }>();
let bridge: VideoBridge | null = null;

export function isRelayVideoEvicted(url: string) {
  const match = /^(?:http:\/\/127\.0\.0\.1:\d+|content:\/\/[^/]+)\/([a-f0-9-]{36})\//iu.exec(url);
  return !!match?.[1] && !tokens.has(match[1]);
}
async function handleRead(native: VideoBridge, read: VideoRead) {
  const source = tokens.get(read.token);
  const controller = new AbortController();
  active.set(read.id, { token: read.token, controller });
  const timeout = setTimeout(() => controller.abort(), 25000);
  try {
    if (!source) throw new Error("動画の有効期限が切れました");
    entries.delete(source.key);
    entries.set(source.key, read.token);
    const { bytes, total } = await readRelayPlaybackRange(
      source,
      read.offset,
      read.size,
      controller.signal,
    );
    native.completeVideoRead(read.id, bytes, bytes.length || native.startMediaServer ? total : 0);
  } catch {
    native.completeVideoRead(read.id, new Uint8Array(0), native.startMediaServer ? -1 : 0);
  } finally {
    active.delete(read.id);
    clearTimeout(timeout);
  }
}

export function invalidateRelayVideo(key: string) {
  const entry = entries.get(key);
  if (!entry) return;
  tokens.delete(entry);
  for (const request of active.values()) {
    if (request.token === entry) request.controller.abort();
  }
  entries.delete(key);
}

export async function copyRelayVideo(
  uri: string,
  signal: AbortSignal,
  write: (bytes: Uint8Array) => Promise<void>,
) {
  const token = new URL(uri).pathname.split("/")[1];
  const source = token ? tokens.get(token) : undefined;
  if (!source) throw new Error("Relay video expired");
  let offset = 0;
  let expectedTotal: number | undefined;
  while (!signal.aborted) {
    const { bytes, total } = await readRelayAssetRange(source, offset, 524288, signal);
    if (signal.aborted) return;
    expectedTotal ??= total;
    if (total !== expectedTotal) throw new Error("Relay video size changed");
    await write(bytes);
    offset += bytes.length;
    if (offset === total) return;
  }
}

export async function relayVideoSize(uri: string) {
  const token = new URL(uri).pathname.split("/")[1];
  const source = token ? tokens.get(token) : undefined;
  if (!source) throw new Error("動画の有効期限が切れました");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);
  try {
    return (await readRelayAssetRange(source, 0, 1, controller.signal)).total;
  } finally {
    clearTimeout(timeout);
  }
}

export async function relayVideoUri(source: Source) {
  const kind = mediaKindFromPath(source.url);
  if (!/^(?:video|audio)\//iu.test(source.mimeType ?? "") && kind !== "video" && kind !== "audio") {
    return null;
  }
  const native = bridge ?? requireOptionalNativeModule<VideoBridge>("T3PreviewTunnel");
  if (!native) return null;
  const port = await native.startMediaServer?.().catch(() => null);
  const authority = port ? null : native.videoAuthority?.();
  if (!port && !authority) return null;
  if (bridge === null) {
    bridge = native;
    native.addListener("onVideoRead", (read) => void handleRead(native, read));
    if (native.startMediaServer) {
      native.addListener("onVideoCancel", ({ id }) => active.get(id)?.controller.abort());
    }
  }
  const token = entries.get(source.key) ?? uuidv4();
  entries.delete(source.key);
  entries.set(source.key, token);
  tokens.set(token, source);
  if (entries.size > RELAY_ASSET_LIMITS.maxEntries) {
    const busy = new Set(Array.from(active.values(), (request) => request.token));
    for (const [key, candidate] of entries) {
      if (busy.has(candidate) || hasRelayPlayer(candidate) || candidate === token) continue;
      invalidateRelayVideo(key);
      if (entries.size <= RELAY_ASSET_LIMITS.maxEntries) break;
    }
  }
  const name = new URL(source.url).pathname.split("/").at(-1);
  const base = port ? `http://127.0.0.1:${port}` : `content://${authority}`;
  return `${base}/${token}/${name}`;
}
