import { compareSemverVersions, parseSemver } from "@t3tools/shared/semver";
import { useCallback, useEffect, useSyncExternalStore } from "react";

export const K3_RELEASES_API_URL =
  "https://api.github.com/repos/kinocode-jp/k3code/releases/latest";
export const K3_DOWNLOAD_PAGE_URL = "https://k3code.kinocode.jp/download";
export const K3_RELEASES_PAGE_URL = "https://github.com/kinocode-jp/k3code/releases";

const TRUSTED_RELEASE_DOWNLOAD_PREFIX = "https://github.com/kinocode-jp/k3code/releases/download/";
const TRUSTED_RELEASE_PAGE_PREFIX = "https://github.com/kinocode-jp/k3code/releases/";
const AUTO_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const APK_RECHECK_INTERVAL_MS = 60_000;
const FETCH_TIMEOUT_MS = 10_000;

export type K3ReleaseUpdateErrorReason =
  | "invalid-response"
  | "invalid-version"
  | "http-error"
  | "timeout"
  | "network";

export type K3ReleaseUpdateState =
  | { readonly status: "idle"; readonly checkedAt: number | null }
  | { readonly status: "checking"; readonly checkedAt: number | null }
  | { readonly status: "awaiting-apk"; readonly checkedAt: number }
  | {
      readonly status: "available";
      readonly currentVersion: string;
      readonly latestVersion: string;
      readonly downloadUrl: string;
      readonly releaseUrl: string;
      readonly checkedAt: number;
    }
  | {
      readonly status: "up-to-date";
      readonly currentVersion: string;
      readonly latestVersion: string;
      readonly checkedAt: number;
    }
  | {
      readonly status: "error";
      readonly reason: K3ReleaseUpdateErrorReason;
      readonly httpStatus?: number;
      readonly checkedAt: number;
    };

interface GithubReleaseAssetPayload {
  readonly state?: unknown;
  readonly name?: unknown;
  readonly browser_download_url?: unknown;
}

interface GithubLatestReleasePayload {
  readonly tag_name?: unknown;
  readonly html_url?: unknown;
  readonly draft?: unknown;
  readonly prerelease?: unknown;
  readonly assets?: unknown;
}

function isTrustedGithubReleaseDownloadUrl(url: string): boolean {
  return url.startsWith(TRUSTED_RELEASE_DOWNLOAD_PREFIX);
}

function isTrustedGithubReleasePageUrl(url: string): boolean {
  return url.startsWith(TRUSTED_RELEASE_PAGE_PREFIX);
}

export function resolveAndroidApkUrl(assets: unknown): string | null {
  if (!Array.isArray(assets)) return null;
  for (const entry of assets) {
    if (!entry || typeof entry !== "object") continue;
    const asset = entry as GithubReleaseAssetPayload;
    const name = typeof asset.name === "string" ? asset.name : "";
    const url = typeof asset.browser_download_url === "string" ? asset.browser_download_url : "";
    if (
      asset.state === "uploaded" &&
      name.toLowerCase().endsWith(".apk") &&
      isTrustedGithubReleaseDownloadUrl(url)
    ) {
      return url;
    }
  }
  return null;
}

export function parseLatestK3Release(
  payload: unknown,
  currentVersion: string,
  platform: string = "android",
  now: number = Date.now(),
): K3ReleaseUpdateState {
  if (!payload || typeof payload !== "object") {
    return { status: "error", reason: "invalid-response", checkedAt: now };
  }
  const release = payload as GithubLatestReleasePayload;
  if (release.draft === true || release.prerelease === true) {
    return {
      status: "up-to-date",
      currentVersion,
      latestVersion: currentVersion,
      checkedAt: now,
    };
  }
  const rawTag = typeof release.tag_name === "string" ? release.tag_name.trim() : "";
  const latestVersion = rawTag.replace(/^v/u, "");
  if (!latestVersion || parseSemver(latestVersion) === null) {
    return { status: "error", reason: "invalid-version", checkedAt: now };
  }
  if (parseSemver(currentVersion) === null) {
    return {
      status: "up-to-date",
      currentVersion,
      latestVersion,
      checkedAt: now,
    };
  }
  if (compareSemverVersions(latestVersion, currentVersion) > 0) {
    const rawHtmlUrl = typeof release.html_url === "string" ? release.html_url.trim() : "";
    const releaseUrl = isTrustedGithubReleasePageUrl(rawHtmlUrl)
      ? rawHtmlUrl
      : K3_RELEASES_PAGE_URL;
    const downloadUrl =
      platform === "android" ? resolveAndroidApkUrl(release.assets) : K3_DOWNLOAD_PAGE_URL;
    if (downloadUrl === null) return { status: "awaiting-apk", checkedAt: now };
    return {
      status: "available",
      currentVersion,
      latestVersion,
      downloadUrl,
      releaseUrl,
      checkedAt: now,
    };
  }
  return {
    status: "up-to-date",
    currentVersion,
    latestVersion,
    checkedAt: now,
  };
}

export async function fetchLatestK3Release(options: {
  readonly force?: boolean;
  readonly currentVersion: string;
  readonly platform?: string;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
}): Promise<K3ReleaseUpdateState> {
  const fetchFn = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    // 手動確認では APK 添付前の応答を HTTP キャッシュから再利用しない。
    const url = options.force ? `${K3_RELEASES_API_URL}?check=${now()}` : K3_RELEASES_API_URL;
    const response = await fetchFn(url, {
      headers: { Accept: "application/vnd.github+json" },
      signal: controller.signal,
    });
    if (!response.ok) {
      return {
        status: "error",
        reason: "http-error",
        httpStatus: response.status,
        checkedAt: now(),
      };
    }
    const payload: unknown = await response.json();
    return parseLatestK3Release(payload, options.currentVersion, options.platform, now());
  } catch (error) {
    const reason: K3ReleaseUpdateErrorReason =
      error instanceof Error && error.name === "AbortError" ? "timeout" : "network";
    return { status: "error", reason, checkedAt: now() };
  } finally {
    clearTimeout(timer);
  }
}

let storeState: K3ReleaseUpdateState = { status: "idle", checkedAt: null };
let inFlightCheck: Promise<K3ReleaseUpdateState> | null = null;
const storeListeners = new Set<() => void>();

function setStoreState(next: K3ReleaseUpdateState): void {
  storeState = next;
  for (const listener of storeListeners) listener();
}

function subscribeStore(listener: () => void): () => void {
  storeListeners.add(listener);
  return () => storeListeners.delete(listener);
}

function getStoreSnapshot(): K3ReleaseUpdateState {
  return storeState;
}

export function resetK3ReleaseUpdateStoreForTests(): void {
  storeState = { status: "idle", checkedAt: null };
  inFlightCheck = null;
}

export async function checkK3ReleaseUpdate(
  currentVersion: string,
  options?: {
    readonly platform?: string;
    readonly force?: boolean;
    readonly fetchImpl?: typeof fetch;
  },
): Promise<K3ReleaseUpdateState> {
  if (inFlightCheck) return inFlightCheck;
  const now = Date.now();
  if (
    !options?.force &&
    storeState.checkedAt !== null &&
    storeState.status !== "error" &&
    now - storeState.checkedAt <
      (storeState.status === "awaiting-apk" ? APK_RECHECK_INTERVAL_MS : AUTO_CHECK_INTERVAL_MS)
  ) {
    return storeState;
  }
  const previousCheckedAt = storeState.checkedAt;
  setStoreState({ status: "checking", checkedAt: previousCheckedAt });
  inFlightCheck = fetchLatestK3Release({
    currentVersion,
    force: options?.force === true,
    ...(options?.platform ? { platform: options.platform } : {}),
    ...(options?.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  })
    .then((result) => {
      setStoreState(result);
      return result;
    })
    .finally(() => {
      inFlightCheck = null;
    });
  return inFlightCheck;
}

export function useK3ReleaseUpdate(
  currentVersion: string,
  platform: string,
): {
  readonly state: K3ReleaseUpdateState;
  readonly checkNow: () => Promise<K3ReleaseUpdateState>;
} {
  const state = useSyncExternalStore(subscribeStore, getStoreSnapshot, getStoreSnapshot);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- triggers throttled external GitHub Releases HTTP check on mount
  useEffect(() => {
    if (!currentVersion || currentVersion === "0.0.0") return;
    void checkK3ReleaseUpdate(currentVersion, { platform });
  }, [currentVersion, platform]);

  const checkNow = useCallback(
    () => checkK3ReleaseUpdate(currentVersion, { platform, force: true }),
    [currentVersion, platform],
  );

  return { state, checkNow };
}
