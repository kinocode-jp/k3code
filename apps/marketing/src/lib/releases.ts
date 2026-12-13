const REPO = "kinocode-jp/k3code";

export const RELEASES_URL = `https://github.com/${REPO}/releases`;
export const NIGHTLY_RELEASES_URL = `${RELEASES_URL}?q=nightly&expanded=true`;

const LATEST_API_URL = `https://api.github.com/repos/${REPO}/releases/latest`;
// GitHub's latest endpoint excludes prereleases; the newest nightly comes from the ordered release list.
const LIST_API_URL = `https://api.github.com/repos/${REPO}/releases?per_page=10`;

export type ReleaseChannel = "stable" | "nightly";

export function withChannel(href: string, channel: ReleaseChannel): string {
  const url = new URL(href, "https://t3.codes");
  if (channel === "nightly") url.searchParams.set("channel", "nightly");
  else url.searchParams.delete("channel");
  return `${url.pathname}${url.search}${url.hash}`;
}

export interface ReleaseAsset {
  name: string;
  browser_download_url: string;
}

export interface Release {
  tag_name: string;
  html_url: string;
  published_at: string;
  assets: ReleaseAsset[];
}

const RELEASE_CACHE_TTL_MS = 5 * 60 * 1000;

export interface FetchReleaseOptions {
  minVersion?: string;
}

interface CachedRelease {
  fetchedAt: number;
  release: Release;
}

function parseSemver(raw: string): [number, number, number] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/u.exec(raw.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i += 1) {
    if (pa[i]! !== pb[i]!) return pa[i]! - pb[i]!;
  }
  return 0;
}

export function isReleaseOlderThanVersion(release: Release, minVersion?: string): boolean {
  if (!minVersion) return false;
  return compareSemver(release.tag_name, minVersion) < 0;
}

function cacheKey(channel: ReleaseChannel) {
  return `k3code-${channel}-release`;
}

function readCachedRelease(
  channel: ReleaseChannel,
  now = Date.now(),
  minVersion?: string,
): Release | null {
  try {
    const raw = sessionStorage.getItem(cacheKey(channel));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedRelease>;
    if (
      typeof parsed?.fetchedAt !== "number" ||
      now - parsed.fetchedAt >= RELEASE_CACHE_TTL_MS ||
      !parsed.release?.assets
    ) {
      return null;
    }
    if (channel === "stable" && isReleaseOlderThanVersion(parsed.release, minVersion)) {
      return null;
    }
    return parsed.release;
  } catch {
    return null;
  }
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(`GitHub API responded ${response.status}`);
  return response.json();
}

async function fetchStable(): Promise<Release> {
  return fetchJson(LATEST_API_URL);
}

async function fetchNightly(): Promise<Release> {
  const list = await fetchJson<Release[]>(LIST_API_URL);
  const nightly = Array.isArray(list)
    ? list.find((release) => release.tag_name?.includes("-nightly."))
    : undefined;
  if (!nightly) throw new Error("No nightly release in the latest page");
  return nightly;
}

export async function fetchLatestRelease(
  channel: ReleaseChannel = "stable",
  options?: FetchReleaseOptions,
): Promise<Release> {
  const minVersion = channel === "stable" ? options?.minVersion : undefined;
  const cached = readCachedRelease(channel, Date.now(), minVersion);
  if (cached) return cached;

  const data = channel === "nightly" ? await fetchNightly() : await fetchStable();

  if (data?.assets) {
    try {
      const entry: CachedRelease = { fetchedAt: Date.now(), release: data };
      sessionStorage.setItem(cacheKey(channel), JSON.stringify(entry));
    } catch {}
  }

  return data;
}

// A load superseded by a newer one resolves undefined, even for the same channel.
export function createLatestReleaseLoader() {
  let latest = 0;
  return async (
    channel: ReleaseChannel,
    options?: FetchReleaseOptions,
  ): Promise<Release | undefined> => {
    const load = ++latest;
    try {
      const release = await fetchLatestRelease(channel, options);
      return load === latest ? release : undefined;
    } catch (error) {
      if (load === latest) throw error;
    }
  };
}
