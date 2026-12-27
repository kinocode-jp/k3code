import * as Effect from "effect/Effect";
import { it, expect } from "@effect/vitest";
import { createWebRelayAssets } from "./relayMedia";

it.effect("大きなリレー音声を丸ごとダウンロードせず再生位置を変更できる", () =>
  Effect.gen(function* () {
    const cache = createWebRelayAssets();
    const total = 128 * 1024 * 1024;
    const blocks: number[] = [];
    const wav = new DataView(new ArrayBuffer(44));
    for (const [i, value] of [
      [0, "RIFF"],
      [8, "WAVEfmt "],
      [36, "data"],
    ] as const) {
      new Uint8Array(wav.buffer).set(new TextEncoder().encode(value), i);
    }
    for (const [i, value] of [
      [4, total - 8],
      [16, 16],
      [24, 44100],
      [28, 88200],
      [40, total - 44],
    ] as const)
      wav.setUint32(i, value, true);
    for (const [i, value] of [
      [20, 1],
      [22, 1],
      [32, 2],
      [34, 16],
    ] as const)
      wav.setUint16(i, value, true);
    const audio = new Audio();
    try {
      const url = yield* cache.resolve({
        key: "test",
        url: "https://host/music.wav",
        mimeType: "audio/wav",
        fetch: async (_, init) => {
          const match = /^bytes=(\d+)-(\d+)$/u.exec(new Headers(init?.headers).get("range") ?? "");
          if (!match) throw new Error("範囲指定がありません");
          const start = Number(match[1]);
          const end = Math.min(Number(match[2]), total - 1);
          const bytes = new Uint8Array(end - start + 1);
          if (start < 44) bytes.set(new Uint8Array(wav.buffer).subarray(start, end + 1));
          blocks.push(start);
          return new Response(bytes, {
            status: 206,
            headers: { "Content-Range": "bytes " + start + "-" + end + "/" + total },
          });
        },
      });
      expect(blocks).toHaveLength(0);
      const loaded = new Promise<void>((resolve, reject) => {
        audio.onloadedmetadata = () => resolve();
        audio.onerror = () => reject(new Error(audio.error?.message));
      });
      audio.preload = "metadata";
      audio.src = url;
      yield* Effect.promise(() => loaded);
      expect(audio.duration).toBeGreaterThan(1300);
      yield* Effect.promise(
        () =>
          new Promise<void>((resolve, reject) => {
            audio.onseeked = () => resolve();
            audio.onerror = () => reject(new Error(audio.error?.message));
            audio.currentTime = 1300;
          }),
      );
      expect(blocks.some((offset) => offset > 64 * 1024 * 1024)).toBe(true);
      expect(blocks.length).toBeLessThan(64);
    } finally {
      audio.removeAttribute("src");
      audio.load();
      cache.invalidate("test");
      yield* Effect.promise(async () =>
        (await navigator.serviceWorker.getRegistration())?.unregister(),
      );
    }
  }),
);
