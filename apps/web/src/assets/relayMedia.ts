import {
  blobRelayAssetStore,
  makeRelayAssetCache,
  readRelayPlaybackRange,
  RELAY_ASSET_LIMITS,
  type RelayAssetCache,
} from "@t3tools/client-runtime/k3relay";
import { mediaMimeType } from "@t3tools/shared/mediaPreview";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";

type Source = Parameters<RelayAssetCache["resolve"]>[0];
const workerPath = "/k3-media-worker.js";
const mediaPath = "/__k3_media__/";

export function createWebRelayAssets(): RelayAssetCache {
  const files = makeRelayAssetCache(blobRelayAssetStore);
  const sources = new Map<string, { source: Source; mime: string }>();
  const tokens = new Map<string, string>();
  const reads = new Map<AbortController, string>();
  let installing: Promise<boolean> | undefined;

  const handleRead = async (event: MessageEvent) => {
    if (event.source !== navigator.serviceWorker.controller || event.data?.type !== "k3-media-read")
      return;
    const port = event.ports[0];
    if (!port) return;
    const { token, offset, size } = event.data;
    const entry = sources.get(token);
    const controller = new AbortController();
    port.onmessage = () => controller.abort();
    reads.set(controller, token);
    const timeout = setTimeout(() => controller.abort(), 25000);
    try {
      if (!entry || size > 1024 * 1024) return port.postMessage(null);
      tokens.delete(entry.source.key);
      tokens.set(entry.source.key, token);
      const { bytes, total } = await readRelayPlaybackRange(
        entry.source,
        offset,
        size,
        controller.signal,
      );
      port.postMessage({ bytes, total, mime: entry.mime }, [bytes.buffer]);
    } catch {
      port.postMessage(null);
    } finally {
      clearTimeout(timeout);
      reads.delete(controller);
      port.close();
    }
  };

  async function install() {
    const sw = navigator.serviceWorker;
    const script = new URL(workerPath, location.origin).href;
    if (sw.controller?.scriptURL === script) {
      sw.addEventListener("message", handleRead);
      return true;
    }
    const existing = await sw.getRegistration();
    if (
      existing &&
      [existing.active, existing.waiting, existing.installing].some(
        (worker) => worker && worker.scriptURL !== script,
      )
    )
      return false;
    sw.addEventListener("message", handleRead);
    if (!existing) await sw.register(workerPath);
    if (sw.controller?.scriptURL !== script) {
      await new Promise<void>((resolve) => {
        const finish = () => {
          sw.removeEventListener("controllerchange", finish);
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(finish, 3000);
        sw.addEventListener("controllerchange", finish);
      });
    }
    return sw.controller?.scriptURL === script;
  }

  function invalidate(key: string) {
    const token = tokens.get(key);
    if (token) {
      sources.delete(token);
      for (const [controller, active] of reads) {
        if (active === token) controller.abort();
      }
    }
    tokens.delete(key);
    files.invalidate(key);
  }

  return {
    ...files,
    isEvicted(url) {
      if (files.isEvicted(url)) return true;
      const prefix = location.origin + mediaPath;
      return url.startsWith(prefix) && !sources.has(url.slice(prefix.length, prefix.length + 36));
    },
    invalidate,
    invalidateUrl(url) {
      for (const [key, token] of tokens) {
        if (url.startsWith(location.origin + mediaPath + token + "/")) return invalidate(key);
      }
      files.invalidateUrl(url);
    },
    resolve(source) {
      const mime = /^(audio|video)\//iu.test(source.mimeType ?? "")
        ? source.mimeType?.split(";")[0]
        : mediaMimeType(source.url);
      if (
        !mime ||
        !/^(audio|video)\/[\w.+-]+$/iu.test(mime) ||
        typeof navigator === "undefined" ||
        !navigator.serviceWorker ||
        !globalThis.isSecureContext
      )
        return files.resolve(source);
      return Effect.gen(function* () {
        const ready = (installing ??= install()
          .catch(() => false)
          .finally(() => {
            installing = undefined;
          }));
        if (!(yield* Effect.promise(() => ready))) return yield* files.resolve(source);
        const token = tokens.get(source.key) ?? SecureRandom.uuidV4Unsafe();
        tokens.delete(source.key);
        tokens.set(source.key, token);
        sources.set(token, { source, mime });
        if (tokens.size > RELAY_ASSET_LIMITS.maxEntries) {
          const busy = new Set(reads.values());
          const prefix = location.origin + mediaPath;
          for (const player of document.querySelectorAll<HTMLMediaElement>("video,audio")) {
            for (const url of [player.src, player.currentSrc]) {
              if (url.startsWith(prefix)) busy.add(url.slice(prefix.length, prefix.length + 36));
            }
          }
          for (const [key, candidate] of tokens) {
            if (busy.has(candidate) || candidate === token) continue;
            invalidate(key);
            if (tokens.size <= RELAY_ASSET_LIMITS.maxEntries) break;
          }
        }
        const name = new URL(source.url).pathname.split("/").at(-1);
        return location.origin + mediaPath + token + "/" + name;
      });
    },
  };
}
