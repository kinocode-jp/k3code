import * as NodeWorkerThreads from "node:worker_threads";

import { readImageDimensions } from "@t3tools/shared/imageDimensions";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

/** スマホの本文は最大 480pt で表示する。高密度の画面でも粗く見えない長辺。 */
const MAX_EDGE_PX = 1280;
const JPEG_QUALITY = 75;
/** これ以下の画像は、縮小しても待ち時間がほとんど変わらない。 */
const MIN_SOURCE_BYTES = 200 * 1024;
export const IMAGE_PREVIEW_MAX_SOURCE_BYTES = 64 * 1024 * 1024;
/** 展開すると 1 画素 4 バイト以上になるため、メモリの上限として画素数を抑える。 */
const MAX_SOURCE_PIXELS = 25_000_000;
/** 元の大きさのこの割合を超える縮小版は、画質を落とすだけなので使わない。 */
const MAX_PREVIEW_RATIO = 0.8;
const PREVIEW_TIMEOUT = "10 seconds";
const MAX_CACHE_BYTES = 16 * 1024 * 1024;
const MAX_CACHE_ENTRIES = 512;

export interface ImagePreview {
  readonly bytes: Uint8Array;
  readonly mimeType: "image/jpeg" | "image/png";
}

class ImagePreviewError extends Schema.TaggedError<ImagePreviewError>()("ImagePreviewError", {
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return "Failed to scale an image down.";
  }
}

// 展開と圧縮は 1 枚で数百ミリ秒 CPU を使うため、チャットの配信を止めないよう別スレッドで行う。
// jpeg-js は EXIF を書き戻すので、向きの情報は残る。
const previewWorkerSource = `
const { parentPort, workerData } = require("node:worker_threads");
const load = require("node:module").createRequire(workerData.baseUrl);
const jpeg = load("jpeg-js");
const { PNG } = load("pngjs");
const source = Buffer.from(workerData.bytes);
const { width, height, data, exifBuffer } =
  source[0] === 0x89
    ? PNG.sync.read(source)
    : jpeg.decode(source, { useTArray: true, maxMemoryUsageInMB: 1024 });
const ratio = Math.min(1, workerData.maxEdge / Math.max(width, height));
const outWidth = Math.max(1, Math.round(width * ratio));
const outHeight = Math.max(1, Math.round(height * ratio));
const stepX = width / outWidth;
const stepY = height / outHeight;
let opaque = true;
for (let i = 3; i < data.length; i += 4) {
  if (data[i] !== 255) {
    opaque = false;
    break;
  }
}
// 面積で重み付けした平均。色はアルファを掛けて足し、透明な画素の色がにじまないようにする。
const row = new Float64Array(outWidth * 4);
const readRow = (y) => {
  row.fill(0);
  for (let x = 0; x < outWidth; x += 1) {
    const from = x * stepX;
    const to = Math.min(width, from + stepX);
    for (let sx = Math.floor(from); sx < to; sx += 1) {
      const weight = Math.min(sx + 1, to) - Math.max(sx, from);
      const at = (y * width + sx) * 4;
      const alpha = data[at + 3] * weight;
      row[x * 4] += data[at] * alpha;
      row[x * 4 + 1] += data[at + 1] * alpha;
      row[x * 4 + 2] += data[at + 2] * alpha;
      row[x * 4 + 3] += alpha;
    }
  }
};
const out = Buffer.alloc(outWidth * outHeight * 4);
const sum = new Float64Array(outWidth * 4);
let loaded = -1;
for (let y = 0; y < outHeight; y += 1) {
  sum.fill(0);
  const from = y * stepY;
  const to = Math.min(height, from + stepY);
  for (let sy = Math.floor(from); sy < to; sy += 1) {
    const weight = Math.min(sy + 1, to) - Math.max(sy, from);
    if (loaded !== sy) {
      readRow(sy);
      loaded = sy;
    }
    for (let i = 0; i < sum.length; i += 1) sum[i] += row[i] * weight;
  }
  for (let x = 0; x < outWidth; x += 1) {
    const at = (y * outWidth + x) * 4;
    const alpha = sum[x * 4 + 3];
    if (alpha === 0) continue;
    out[at] = Math.round(sum[x * 4] / alpha);
    out[at + 1] = Math.round(sum[x * 4 + 1] / alpha);
    out[at + 2] = Math.round(sum[x * 4 + 2] / alpha);
    out[at + 3] = Math.round(alpha / (stepX * stepY));
  }
}
const image = { width: outWidth, height: outHeight, data: out };
parentPort.postMessage(
  opaque
    ? {
        mimeType: "image/jpeg",
        bytes: jpeg.encode({ ...image, exifBuffer }, workerData.quality).data,
      }
    : { mimeType: "image/png", bytes: PNG.sync.write(image) },
);
`;

const runPreviewWorker = (bytes: Uint8Array) =>
  Effect.callback<ImagePreview, ImagePreviewError>((resume) => {
    const fail = (cause: unknown) => resume(Effect.fail(new ImagePreviewError({ cause })));
    const worker = new NodeWorkerThreads.Worker(previewWorkerSource, {
      eval: true,
      workerData: {
        bytes,
        baseUrl: import.meta.url,
        maxEdge: MAX_EDGE_PX,
        quality: JPEG_QUALITY,
      },
    });
    worker.once("message", (preview: ImagePreview) => resume(Effect.succeed(preview)));
    worker.once("error", fail);
    worker.once("exit", (code) => fail(`Preview worker exited with ${code}`));
    return Effect.promise(() => worker.terminate());
  });

const isPng = (bytes: Uint8Array) => bytes[0] === 0x89 && bytes[1] === 0x50;
const isJpeg = (bytes: Uint8Array) => bytes[0] === 0xff && bytes[1] === 0xd8;

// acTL（動き）と eXIf（向き）は pngjs が落とすため、縮小すると表示が変わる。
const hasUnsupportedPngChunk = (bytes: Uint8Array) => {
  const header = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.length, 64 * 1024));
  return header.includes("acTL", 0, "latin1") || header.includes("eXIf", 0, "latin1");
};

const isPreviewable = (bytes: Uint8Array) => {
  if (bytes.length <= MIN_SOURCE_BYTES || bytes.length > IMAGE_PREVIEW_MAX_SOURCE_BYTES) {
    return false;
  }
  if (!isJpeg(bytes) && !(isPng(bytes) && !hasUnsupportedPngChunk(bytes))) return false;
  const dimensions = readImageDimensions(bytes);
  return dimensions !== null && dimensions.width * dimensions.height <= MAX_SOURCE_PIXELS;
};

const workers = Semaphore.makeUnsafe(2);
// 順序が使った順を表す。null は「縮小しても得にならない」と分かった画像。
const cache = new Map<string, ImagePreview | null>();
let cachedBytes = 0;

const remember = (key: string, preview: ImagePreview | null) => {
  if (cache.has(key)) return;
  cache.set(key, preview);
  cachedBytes += preview?.bytes.length ?? 0;
  for (const [oldest, entry] of cache) {
    if (cachedBytes <= MAX_CACHE_BYTES && cache.size <= MAX_CACHE_ENTRIES) break;
    cache.delete(oldest);
    cachedBytes -= entry?.bytes.length ?? 0;
  }
};

/** 本文に表示するための縮小版。元の画像をそのまま送るべきときは null。 */
export const makeImagePreview = Effect.fn("makeImagePreview")(function* (bytes: Uint8Array) {
  if (!isPreviewable(bytes)) return null;
  const digest = yield* Digest.Digest;
  const key = yield* digest.digestHex(Digest.sha256, bytes);
  const cached = cache.get(key);
  if (cached !== undefined) {
    cache.delete(key);
    cache.set(key, cached);
    return cached;
  }
  return yield* runPreviewWorker(bytes).pipe(
    Effect.timeout(PREVIEW_TIMEOUT),
    workers.withPermit,
    Effect.map((preview) =>
      preview.bytes.length <= bytes.length * MAX_PREVIEW_RATIO ? preview : null,
    ),
    Effect.tap((preview) => Effect.sync(() => remember(key, preview))),
    Effect.tapError((cause) => Effect.logWarning("Failed to scale an image down.", { cause })),
    Effect.orElseSucceed(() => null),
  );
});
