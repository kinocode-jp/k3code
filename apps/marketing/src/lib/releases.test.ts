import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  compareSemver,
  createLatestReleaseLoader,
  fetchLatestRelease,
  isReleaseOlderThanVersion,
  withChannel,
} from "./releases";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchLatestRelease", () => {
  it("rejects a GitHub API error response instead of returning it as a release", async () => {
    vi.stubGlobal("sessionStorage", { getItem: () => null });
    vi.stubGlobal("fetch", async () =>
      Response.json({ message: "API rate limit exceeded" }, { status: 403 }),
    );

    await expect(fetchLatestRelease("stable")).rejects.toThrow("403");
  });

  it("refetches once the cached release TTL expires or has no timestamp", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    });

    const v2 = {
      tag_name: "v0.2.2",
      html_url: "https://github.com/kinocode-jp/k3code/releases/tag/v0.2.2",
      published_at: "2026-12-09T08:00:00Z",
      assets: [],
    };
    const v3 = {
      tag_name: "v0.2.3",
      html_url: "https://github.com/kinocode-jp/k3code/releases/tag/v0.2.3",
      published_at: "2026-12-09T23:13:16Z",
      assets: [],
    };

    // Legacy entry without fetchedAt should be invalidated immediately.
    store.set("k3code-stable-release", JSON.stringify(v2));
    const fetchMock = vi.fn(async () => Response.json(v3));
    vi.stubGlobal("fetch", fetchMock);

    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    try {
      await expect(fetchLatestRelease("stable")).resolves.toEqual(v3);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // Within 5-minute TTL -> served from cache.
      nowSpy.mockReturnValue(1_000_000 + 4 * 60 * 1000);
      await expect(fetchLatestRelease("stable")).resolves.toEqual(v3);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // Past 5-minute TTL -> refetched.
      nowSpy.mockReturnValue(1_000_000 + 5 * 60 * 1000);
      await expect(fetchLatestRelease("stable")).resolves.toEqual(v3);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("ignores a cached stable release older than the SSR minVersion even within TTL", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    });

    const v027 = {
      tag_name: "v0.2.7",
      html_url: "https://github.com/kinocode-jp/k3code/releases/tag/v0.2.7",
      published_at: "2026-12-12T01:42:38Z",
      assets: [],
    };
    const v0210 = {
      tag_name: "v0.2.10",
      html_url: "https://github.com/kinocode-jp/k3code/releases/tag/v0.2.10",
      published_at: "2026-12-13T02:25:27Z",
      assets: [],
    };

    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(2_000_000);
    store.set(
      "k3code-stable-release",
      JSON.stringify({ fetchedAt: 2_000_000 - 10_000, release: v027 }),
    );

    const fetchMock = vi.fn(async () => Response.json(v0210));
    vi.stubGlobal("fetch", fetchMock);

    try {
      await expect(fetchLatestRelease("stable", { minVersion: "0.2.10" })).resolves.toEqual(v0210);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith(
        "https://api.github.com/repos/kinocode-jp/k3code/releases/latest",
        { cache: "no-store" },
      );
      expect(compareSemver("v0.2.7", "0.2.10")).toBeLessThan(0);
      expect(compareSemver("v0.2.10", "0.2.10")).toBe(0);
      expect(compareSemver("v0.2.11", "0.2.10")).toBeGreaterThan(0);
      expect(isReleaseOlderThanVersion(v027, "0.2.10")).toBe(true);
      expect(isReleaseOlderThanVersion(v0210, "0.2.10")).toBe(false);
    } finally {
      nowSpy.mockRestore();
    }
  });
});

describe("withChannel", () => {
  it("carries the nightly channel onto a localized language link", () => {
    expect(withChannel("/fr/download", "nightly")).toBe("/fr/download?channel=nightly");
    expect(withChannel("/download", "nightly")).toBe("/download?channel=nightly");
  });

  it("drops the channel when switching back to stable", () => {
    expect(withChannel("/fr/download?channel=nightly", "stable")).toBe("/fr/download");
  });
});

describe("createLatestReleaseLoader", () => {
  it("ignores an older load's failure once a newer load for the same channel resolved", async () => {
    const release = {
      tag_name: "v0.1.13",
      html_url: "https://github.com/pingdotgg/t3code/releases/tag/v0.1.13",
      published_at: "2026-12-01T00:00:00Z",
      assets: [
        { name: "T3-Code-0.1.13-x64.exe", browser_download_url: "https://example.com/x64.exe" },
      ],
    };
    const responses = [Promise.withResolvers<Response>(), Promise.withResolvers<Response>()];
    let call = 0;
    vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: () => {} });
    vi.stubGlobal("fetch", () => responses[call++]!.promise);

    const loadLatestRelease = createLatestReleaseLoader();
    const first = loadLatestRelease("stable");
    const second = loadLatestRelease("stable");
    responses[1]!.resolve(Response.json(release));
    await expect(second).resolves.toEqual(release);
    responses[0]!.resolve(new Response("", { status: 503 }));

    await expect(first).resolves.toBeUndefined();
  });
});
