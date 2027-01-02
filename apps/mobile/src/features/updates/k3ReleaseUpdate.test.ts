import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  K3_DOWNLOAD_PAGE_URL,
  K3_RELEASES_API_URL,
  K3_RELEASES_PAGE_URL,
  checkK3ReleaseUpdate,
  fetchLatestK3Release,
  parseLatestK3Release,
  resetK3ReleaseUpdateStoreForTests,
} from "./k3ReleaseUpdate";

afterEach(() => {
  resetK3ReleaseUpdateStoreForTests();
});

describe("parseLatestK3Release", () => {
  it("detects a newer release and selects the trusted Android APK asset", () => {
    const result = parseLatestK3Release(
      {
        tag_name: "v0.2.9",
        html_url: "https://github.com/kinocode-jp/k3code/releases/tag/v0.2.9",
        assets: [
          {
            name: "K3-Code-0.2.9-arm64.dmg",
            browser_download_url:
              "https://github.com/kinocode-jp/k3code/releases/download/v0.2.9/K3-Code-0.2.9-arm64.dmg",
          },
          {
            state: "uploaded",
            name: "K3-Code-0.2.9-android.apk",
            browser_download_url:
              "https://github.com/kinocode-jp/k3code/releases/download/v0.2.9/K3-Code-0.2.9-android.apk",
          },
        ],
      },
      "0.2.4",
      "android",
      1_700_000_000_000,
    );

    expect(result).toEqual({
      status: "available",
      currentVersion: "0.2.4",
      latestVersion: "0.2.9",
      downloadUrl:
        "https://github.com/kinocode-jp/k3code/releases/download/v0.2.9/K3-Code-0.2.9-android.apk",
      releaseUrl: "https://github.com/kinocode-jp/k3code/releases/tag/v0.2.9",
      checkedAt: 1_700_000_000_000,
    });
  });

  it("iOS は公式ページを開き、Android は信頼できない APK を案内しない", () => {
    const iosResult = parseLatestK3Release(
      {
        tag_name: "v0.2.9",
        html_url: "https://example.com/evil",
        assets: [
          {
            name: "K3-Code-0.2.9-android.apk",
            browser_download_url: "https://example.com/K3-Code-0.2.9-android.apk",
          },
        ],
      },
      "0.2.8",
      "ios",
      1_700_000_000_000,
    );
    expect(iosResult).toEqual({
      status: "available",
      currentVersion: "0.2.8",
      latestVersion: "0.2.9",
      downloadUrl: K3_DOWNLOAD_PAGE_URL,
      releaseUrl: K3_RELEASES_PAGE_URL,
      checkedAt: 1_700_000_000_000,
    });

    const androidUntrusted = parseLatestK3Release(
      {
        tag_name: "v0.2.9",
        assets: [
          {
            name: "K3-Code-0.2.9-android.apk",
            state: "uploaded",
            browser_download_url: "https://evil.example/K3-Code-0.2.9-android.apk",
          },
        ],
      },
      "0.2.8",
      "android",
      1_700_000_000_000,
    );
    expect(androidUntrusted.status).toBe("awaiting-apk");
  });

  it("reports up-to-date when current version matches or exceeds latest", () => {
    expect(parseLatestK3Release({ tag_name: "v0.2.9" }, "0.2.9", "android", 100)).toEqual({
      status: "up-to-date",
      currentVersion: "0.2.9",
      latestVersion: "0.2.9",
      checkedAt: 100,
    });

    expect(parseLatestK3Release({ tag_name: "v0.2.9" }, "0.2.10", "android", 100)).toEqual({
      status: "up-to-date",
      currentVersion: "0.2.10",
      latestVersion: "0.2.9",
      checkedAt: 100,
    });
  });

  it("ignores prerelease or draft responses", () => {
    expect(
      parseLatestK3Release(
        { tag_name: "v0.3.0-nightly.1", prerelease: true },
        "0.2.9",
        "android",
        5,
      ),
    ).toEqual({
      status: "up-to-date",
      currentVersion: "0.2.9",
      latestVersion: "0.2.9",
      checkedAt: 5,
    });
  });
});

describe("fetchLatestK3Release", () => {
  it("APK が未添付または転送中なら通知せず、手動確認で新しい URL を取得する", async () => {
    const apk = {
      name: "K3-Code-0.2.9-android.apk",
      browser_download_url:
        "https://github.com/kinocode-jp/k3code/releases/download/v0.2.9/K3-Code-0.2.9-android.apk",
    };
    const release = (assets: unknown[]) => Response.json({ tag_name: "v0.2.9", assets });
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(release([]))
      .mockResolvedValueOnce(release([{ ...apk, state: "uploaded" }]));
    const options = { platform: "android", fetchImpl };
    expect((await checkK3ReleaseUpdate("0.2.8", options)).status).toBe("awaiting-apk");
    expect(
      parseLatestK3Release(
        {
          tag_name: "v0.2.9",
          assets: [{ ...apk, state: "starter" }],
        },
        "0.2.8",
        "android",
      ).status,
    ).toBe("awaiting-apk");
    expect(await checkK3ReleaseUpdate("0.2.8", { ...options, force: true })).toMatchObject({
      status: "available",
      downloadUrl: apk.browser_download_url,
    });
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(K3_RELEASES_API_URL);
    expect(fetchImpl.mock.calls[1]?.[0]).toEqual(
      expect.stringContaining(`${K3_RELEASES_API_URL}?check=`),
    );
  });

  it("handles HTTP errors cleanly", async () => {
    const mockFetch = vi.fn(
      async () => new Response("rate limited", { status: 403 }),
    ) as unknown as typeof fetch;
    const result = await fetchLatestK3Release({
      currentVersion: "0.2.8",
      platform: "android",
      fetchImpl: mockFetch,
      now: () => 42,
    });

    expect(result).toEqual({
      status: "error",
      reason: "http-error",
      httpStatus: 403,
      checkedAt: 42,
    });
  });
});
