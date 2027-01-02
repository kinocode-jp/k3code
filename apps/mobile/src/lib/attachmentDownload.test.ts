import { retainRelayPlayback } from "./relayPlayback";
import { it } from "@effect/vitest";
import { afterEach, beforeEach, describe, expect, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  videoBridge: vi.fn(),
  directories: new Set<string>(),
  deleted: vi.fn(),
  download: vi.fn(),
  copy: vi.fn(),
  write: vi.fn(),
  share: vi.fn(),
  shareFromSource: vi.fn(),
  available: vi.fn(),
  open: vi.fn(),
  uuid: vi.fn(),
}));

vi.mock("expo-file-system", () => {
  class Directory {
    readonly uri: string;

    constructor(...parts: Array<string | Directory>) {
      this.uri = parts.map((part) => (typeof part === "string" ? part : part.uri)).join("/");
    }

    get name(): string {
      return this.uri.split("/").at(-1)!;
    }

    get exists(): boolean {
      return mocks.directories.has(this.uri);
    }

    create(): void {
      mocks.directories.add(this.uri);
    }

    list(): Directory[] {
      const prefix = `${this.uri}/`;
      return [...mocks.directories]
        .filter((uri) => uri.startsWith(prefix) && !uri.slice(prefix.length).includes("/"))
        .map((uri) => new Directory(uri));
    }

    delete(): void {
      mocks.deleted(this.uri);
      mocks.directories.delete(this.uri);
    }
  }

  class File {
    static downloadFileAsync = mocks.download;
    readonly uri: string;

    constructor(source: Directory | string, name?: string) {
      this.uri = typeof source === "string" ? source : `${source.uri}/${encodeURIComponent(name!)}`;
    }

    create(): void {}
    write = mocks.write;
    delete() {
      mocks.deleted(this.uri);
    }
    async copy(destination: File): Promise<void> {
      await mocks.copy(this.uri, destination.uri);
    }
  }

  return { Directory, File, Paths: { cache: "file:///cache" } };
});

vi.mock("expo", () => ({
  requireOptionalNativeModule: () => mocks.videoBridge(),
  requireNativeModule: () => ({ openFile: mocks.open }),
}));

vi.mock("expo-sharing", () => ({
  isAvailableAsync: mocks.available,
  shareAsync: mocks.share,
}));

vi.mock("./uuid", () => ({ uuidv4: mocks.uuid }));
vi.mock("./shareFileFromSource", () => ({ shareFileFromSource: mocks.shareFromSource }));

import {
  downloadAndShareAttachment,
  downloadAttachmentForPreview,
  shareLocalAttachment,
} from "./attachmentDownload";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { relayAssets } from "./relayAssetFiles";
import { copyRelayVideo, relayVideoSize } from "./relayVideo";
import { readRelayAssetRange } from "@t3tools/client-runtime/k3relay";
import { isForegroundHandoffActive } from "./foreground-handoff";

it("リレー動画の4 GiB先にシークして末尾だけを取得する", async () => {
  const offset = 2 ** 32;
  const bytes = new Uint8Array([7, 9]);
  const fetch = vi.fn(
    async () =>
      new Response(bytes, {
        status: 206,
        headers: { "Content-Range": "bytes 4294967296-4294967297/4294967298" },
      }),
  );
  const signal = new AbortController().signal;
  const source = { key: "video", url: "https://host/clip.mp4", fetch };
  expect(await readRelayAssetRange(source, offset, 524288, signal)).toEqual({
    bytes,
    total: offset + 2,
  });
  expect(fetch).toHaveBeenCalledExactlyOnceWith(source.url, {
    headers: { Range: "bytes=4294967296-4295491583" },
    signal,
    maxBufferedBytes: 524288,
  });
});

it.each([
  [200, null],
  [206, "bytes 1-2/100"],
  [206, "bytes 0-1/100"],
  [416, "bytes */100"],
] as const)("リレー動画の不正な範囲や欠落を拒否する %i %s", async (status, range) => {
  const source = {
    key: "video",
    url: "https://host/clip.mp4",
    fetch: async () =>
      new Response(new Uint8Array([1]), {
        status,
        headers: range ? { "Content-Range": range } : {},
      }),
  };
  await expect(readRelayAssetRange(source, 0, 2, new AbortController().signal)).rejects.toThrow();
});

it.effect("Androidのリレー動画は再生要求まで取得せず、URL再発行後は新しい接続から読み込む", () =>
  Effect.gen(function* () {
    const complete = Promise.withResolvers<Uint8Array>();
    const addListener = vi.fn();
    const videoAuthority = vi.fn().mockReturnValue("app.relayvideo");
    const startMediaServer = vi.fn().mockResolvedValue(0);
    mocks.videoBridge.mockReturnValueOnce({
      startMediaServer,
      addListener,
      videoAuthority,
      completeVideoRead: (id: string, bytes: Uint8Array) => {
        if (id === "1") complete.resolve(bytes);
      },
    });
    const source = {
      key: "stream",
      url: "https://host/first/movie",
      mimeType: "Video/MP4",
      fetch: vi.fn(),
    };
    try {
      const uri = yield* relayAssets.resolve(source);
      expect(uri).toMatch(/^content:\/\/app\.relayvideo\//u);
      for (const audio of [
        { key: "voice", url: "https://host/voice", mimeType: "audio/aac" },
        { key: "song", url: "https://host/song.mp3?revision=2" },
      ]) {
        const audioUri = yield* relayAssets.resolve({ ...audio, fetch: source.fetch });
        expect(audioUri).toMatch(/^content:\/\/app\.relayvideo\//u);
        relayAssets.invalidate(audio.key);
      }
      expect(source.fetch).not.toHaveBeenCalled();
      startMediaServer.mockResolvedValueOnce(49152);
      const ios = yield* relayAssets.resolve({
        ...source,
        key: "ios",
        url: "https://host/clip.mp4",
      });
      expect(ios).toMatch(/^http:\/\/127\.0\.0\.1:49152\/[^/]+\/clip\.mp4$/u);
      expect(source.fetch).not.toHaveBeenCalled();
      const cancelled = Promise.withResolvers<void>();
      const started = Promise.withResolvers<void>();
      source.fetch.mockImplementationOnce(
        (_, init) =>
          new Promise((_, reject) => {
            started.resolve();
            init.signal.addEventListener("abort", () => {
              cancelled.resolve();
              reject(new Error("シークで中断"));
            });
          }),
      );
      addListener.mock.calls[0]?.[1]({
        id: "seek",
        token: new URL(ios).pathname.split("/")[1],
        offset: 0,
        size: 524288,
      });
      yield* Effect.promise(() => started.promise);
      addListener.mock.calls[1]?.[1]({ id: "seek" });
      yield* Effect.promise(() => cancelled.promise);
      source.fetch.mockClear();
      relayAssets.invalidate("ios");
      const token = new URL(uri).pathname.split("/")[1];
      const fetch = vi.fn(
        async () =>
          new Response(new Uint8Array([7]), {
            status: 206,
            headers: { "Content-Range": "bytes 0-0/1" },
          }),
      );
      expect(yield* relayAssets.resolve({ ...source, url: "https://host/new/movie", fetch })).toBe(
        uri,
      );
      expect(fetch).not.toHaveBeenCalled();
      const release = retainRelayPlayback(uri);
      try {
        for (let i = 0; i < 513; i++) {
          yield* relayAssets.resolve({ ...source, key: "other-" + i });
        }
      } finally {
        release?.();
        for (let i = 0; i < 513; i++) relayAssets.invalidate("other-" + i);
      }
      addListener.mock.calls[0]?.[1]({ id: "1", token, offset: 0, size: 524288 });
      expect(yield* Effect.promise(() => complete.promise)).toEqual(new Uint8Array([7]));
      expect(source.fetch).not.toHaveBeenCalled();
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(yield* Effect.promise(() => relayVideoSize(uri))).toBe(1);
      expect(fetch).toHaveBeenLastCalledWith(
        "https://host/new/movie",
        expect.objectContaining({ headers: { Range: "bytes=0-0" } }),
      );
      fetch.mockClear().mockResolvedValueOnce(
        new Response(new Uint8Array(524288), {
          status: 206,
          headers: { "Content-Range": "bytes 0-524287/79757651" },
        }),
      );
      yield* Effect.promise(() => {
        const controller = new AbortController();
        return copyRelayVideo(uri, controller.signal, async () => {
          controller.abort();
        });
      });
      expect(fetch).toHaveBeenCalledTimes(1);
      const write = vi.fn(async () => {});
      for (const range of ["0-524287/2097152", "524288-1048575/1048576"]) {
        fetch.mockResolvedValueOnce(
          new Response(new Uint8Array(524288), {
            status: 206,
            headers: { "Content-Range": "bytes " + range },
          }),
        );
      }
      yield* Effect.promise(async (signal) => {
        await expect(copyRelayVideo(uri, signal, write)).rejects.toThrow("size changed");
      });
      expect(write).toHaveBeenCalledTimes(1);
    } finally {
      videoAuthority.mockReset();
      relayAssets.invalidate(source.key);
    }
  }),
);

it.effect("リレーの保存に失敗したファイルを再生用に返さず、再試行で保存し直す", () =>
  Effect.gen(function* () {
    const request = {
      key: "retry-video",
      url: "https://host/video.mp4",
      fetch: async () => new Response(new Uint8Array([1, 2, 3])),
    };
    mocks.write.mockRejectedValueOnce(new Error("write failed")).mockResolvedValueOnce(undefined);
    const failure = yield* Effect.flip(relayAssets.resolve(request));
    expect(failure.reason).toBe("store");
    expect(mocks.deleted).toHaveBeenCalledOnce();
    const uri = yield* relayAssets.resolve(request);
    expect(uri).toMatch(/^file:.*video\.mp4$/);
    expect(mocks.write).toHaveBeenCalledTimes(2);
    relayAssets.invalidate(request.key);
  }),
);

it.effect.each(["preview.html", "clip.mp4", "photo.png"])(
  "リレーの書き込みが完了するまで %s のURLを公開しない",
  (name) =>
    Effect.gen(function* () {
      const started = Promise.withResolvers<void>();
      const saved = Promise.withResolvers<void>();
      const bytes = new Uint8Array([0, 127, 255]);
      mocks.write.mockImplementationOnce(() => {
        started.resolve();
        return saved.promise;
      });
      const request = {
        key: name,
        url: "https://host/api/assets/file/token/" + name,
        fetch: vi.fn(async () => new Response(bytes)),
      };
      const pending = yield* Effect.forkChild(relayAssets.resolve(request));
      yield* Effect.promise(() => started.promise);
      try {
        expect(mocks.write).toHaveBeenCalledWith(bytes);
        expect(relayAssets.stats().inFlight).toBe(1);
      } finally {
        saved.resolve();
      }
      const uri = yield* Fiber.join(pending);
      expect(uri).toContain("file:///cache/k3relay-assets/");
      expect(uri.endsWith(name)).toBe(true);
      expect(yield* relayAssets.resolve(request)).toBe(uri);
      expect(request.fetch).toHaveBeenCalledOnce();
      relayAssets.invalidate(name);
    }),
);
const NOW = 1_787_990_400_000;
const input = {
  url: "https://chosen-environment.example/api/assets/signed-token/report.pdf",
  attachment: { name: "report.pdf", mimeType: "application/pdf" },
};

beforeEach(() => {
  mocks.open.mockReset();
  mocks.open.mockResolvedValue(undefined);
  mocks.directories.clear();
  mocks.deleted.mockReset();
  mocks.download.mockReset();
  mocks.copy.mockReset();
  mocks.write.mockReset();
  mocks.share.mockReset();
  mocks.shareFromSource.mockReset();
  mocks.available.mockReset();
  mocks.uuid.mockReset();
  mocks.download.mockImplementation(async (_url: string, file: { uri: string }) => file);
  mocks.copy.mockResolvedValue(undefined);
  mocks.share.mockResolvedValue(undefined);
  mocks.shareFromSource.mockResolvedValue(undefined);
  mocks.available.mockResolvedValue(true);
  let sequence = 0;
  mocks.uuid.mockImplementation(
    () => `00000000-0000-4000-8000-${String(++sequence).padStart(12, "0")}`,
  );
  vi.spyOn(Date, "now").mockReturnValue(NOW);
});

afterEach(() => {
  vi.restoreAllMocks();
  expect(isForegroundHandoffActive()).toBe(false);
});

describe("downloadAndShareAttachment", () => {
  it("リレーのキャッシュから元の名前で複製し、長押しした位置から共有する", async () => {
    const url = "file:///cache/k3relay-assets/id-archive.zip";
    await downloadAndShareAttachment({
      url,
      attachment: { name: "資料.zip", mimeType: "application/zip" },
      signal: new AbortController().signal,
      sourceIdentifier: "attachment-1",
    });
    expect(mocks.download).not.toHaveBeenCalled();
    expect(mocks.copy).toHaveBeenCalledWith(
      url,
      expect.stringContaining(encodeURIComponent("資料.zip")),
    );
    expect(mocks.shareFromSource).toHaveBeenCalledWith(
      mocks.copy.mock.calls[0]![1],
      { mimeType: "application/zip", dialogTitle: "資料.zip" },
      "attachment-1",
    );
    expect(mocks.deleted).not.toHaveBeenCalled();
  });

  it("downloads the chosen environment's signed URL and shares the local file", async () => {
    const controller = new AbortController();
    await downloadAndShareAttachment({ ...input, signal: controller.signal });

    expect(mocks.download).toHaveBeenCalledWith(
      input.url,
      expect.objectContaining({ uri: expect.stringMatching(/\/report\.pdf$/) }),
      { signal: controller.signal },
    );
    expect(mocks.share).toHaveBeenCalledWith(
      expect.stringMatching(/^file:\/\/\/cache\/.+\/report\.pdf$/),
      {
        mimeType: "application/pdf",
        dialogTitle: "report.pdf",
      },
    );
    expect(mocks.deleted).not.toHaveBeenCalled();
  });

  it.each([
    ["../../résumé.pdf", "application/pdf", "résumé.pdf"],
    ["Generated clip", "video/mp4", "Generated clip.mp4"],
  ])("uses a safe basename for %j (%s)", async (name, mimeType, expected) => {
    await downloadAndShareAttachment({
      ...input,
      attachment: { name, mimeType },
      signal: new AbortController().signal,
    });
    const file = mocks.download.mock.calls[0]![1] as { uri: string };
    expect(decodeURIComponent(file.uri.split("/").at(-1)!)).toBe(expected);
  });
});

describe("attachment preview files", () => {
  it("downloads for playback without requiring a share sheet and removes the file on close", async () => {
    mocks.available.mockResolvedValue(false);
    const file = await downloadAttachmentForPreview({
      ...input,
      signal: new AbortController().signal,
    });
    expect(file?.uri.endsWith("/report.pdf")).toBe(true);
    expect(mocks.available).not.toHaveBeenCalled();
    expect(mocks.deleted).not.toHaveBeenCalled();
    file?.dispose();
    file?.dispose();
    expect(mocks.deleted).toHaveBeenCalledTimes(1);
  });

  it("copies a local original before sharing without downloading or deleting the source", async () => {
    const uri = "file:///documents/draft/report.pdf";
    await shareLocalAttachment({
      uri,
      attachment: input.attachment,
      signal: new AbortController().signal,
    });
    expect(mocks.copy).toHaveBeenCalledWith(
      uri,
      expect.stringMatching(/^file:\/\/\/cache\/.+\/report\.pdf$/),
    );
    expect(mocks.share).toHaveBeenCalledWith(mocks.copy.mock.calls[0]![1], expect.any(Object));
    expect(mocks.download).not.toHaveBeenCalled();
    expect(mocks.deleted).not.toHaveBeenCalled();
  });
});
