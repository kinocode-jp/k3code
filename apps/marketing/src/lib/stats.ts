const formatStars = (stars: number) =>
  stars < 1000 ? String(stars) : `${Math.floor(stars / 1000)}k+`;

// Runs at build time, so each deploy picks up the current count.
// Release builds pass K3CODE_GITHUB_STARS (or T3CODE_GITHUB_STARS) because shared IPs get rate limited.
async function fetchGithubStars(): Promise<string | null> {
  const releaseStars = Number(process.env.K3CODE_GITHUB_STARS ?? process.env.T3CODE_GITHUB_STARS);
  if (Number.isInteger(releaseStars) && releaseStars > 0) return formatStars(releaseStars);
  const token = process.env.GITHUB_TOKEN;
  try {
    const response = await fetch("https://api.github.com/repos/kinocode-jp/k3code", {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) throw new Error(`GitHub API responded ${response.status}`);
    const { stargazers_count: stars } = (await response.json()) as { stargazers_count: number };
    if (typeof stars !== "number") return null;
    return formatStars(stars);
  } catch (error) {
    console.warn("Could not fetch GitHub stars", error);
    return null;
  }
}

const DEFAULT_LATEST_VERSION = "0.2.11";
const REPO_BASE_URL = "https://github.com/kinocode-jp/k3code";

export interface BuildReleaseAsset {
  readonly name: string;
  readonly browser_download_url: string;
}

export interface LatestStableReleaseInfo {
  readonly version: string;
  readonly tag: string;
  readonly url: string;
  readonly assets: ReadonlyArray<BuildReleaseAsset>;
}

function buildFallbackAssets(version: string): ReadonlyArray<BuildReleaseAsset> {
  const base = `${REPO_BASE_URL}/releases/download/v${version}`;
  const names = [
    `K3-Code-${version}-arm64.dmg`,
    `K3-Code-${version}-x64.dmg`,
    `K3-Code-${version}-x64.exe`,
    `K3-Code-${version}-amd64.deb`,
    "K3-Code-x86_64.AppImage",
    `K3-Code-${version}-android.apk`,
  ];
  return names.map((name) => ({
    name,
    browser_download_url: `${base}/${name}`,
  }));
}

async function fetchLatestStableRelease(): Promise<LatestStableReleaseInfo> {
  const override = process.env.K3CODE_RELEASE_VERSION?.trim();
  if (override) {
    const version = override.replace(/^v/u, "");
    const tag = `v${version}`;
    return {
      version,
      tag,
      url: `${REPO_BASE_URL}/releases/tag/${tag}`,
      assets: buildFallbackAssets(version),
    };
  }

  const token = process.env.GITHUB_TOKEN;
  try {
    const response = await fetch(
      "https://api.github.com/repos/kinocode-jp/k3code/releases/latest",
      {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      },
    );
    if (!response.ok) throw new Error(`GitHub API responded ${response.status}`);
    const payload = (await response.json()) as {
      tag_name?: string;
      html_url?: string;
      assets?: Array<{ name?: string; browser_download_url?: string }>;
    };
    const rawTag = payload.tag_name?.trim();
    if (rawTag && rawTag.length > 0) {
      const version = rawTag.replace(/^v/u, "");
      const assets = Array.isArray(payload.assets)
        ? payload.assets
            .filter(
              (asset): asset is { name: string; browser_download_url: string } =>
                typeof asset?.name === "string" &&
                typeof asset?.browser_download_url === "string" &&
                asset.browser_download_url.startsWith(`${REPO_BASE_URL}/releases/download/`),
            )
            .map((asset) => ({
              name: asset.name,
              browser_download_url: asset.browser_download_url,
            }))
        : [];
      return {
        version,
        tag: rawTag,
        url:
          typeof payload.html_url === "string" && payload.html_url.startsWith(`${REPO_BASE_URL}/`)
            ? payload.html_url
            : `${REPO_BASE_URL}/releases/tag/${rawTag}`,
        assets: assets.length > 0 ? assets : buildFallbackAssets(version),
      };
    }
  } catch (error) {
    console.warn("Could not fetch latest K3 Code release version", error);
  }

  const tag = `v${DEFAULT_LATEST_VERSION}`;
  return {
    version: DEFAULT_LATEST_VERSION,
    tag,
    url: `${REPO_BASE_URL}/releases/tag/${tag}`,
    assets: buildFallbackAssets(DEFAULT_LATEST_VERSION),
  };
}

export interface RecentRelease {
  readonly tag: string;
  readonly name: string;
  readonly url: string;
  readonly publishedAt: string;
  readonly isPre: boolean;
  readonly summary: string;
}

async function fetchRecentReleases(): Promise<ReadonlyArray<RecentRelease>> {
  const token = process.env.GITHUB_TOKEN;
  try {
    const response = await fetch(
      "https://api.github.com/repos/kinocode-jp/k3code/releases?per_page=8",
      {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      },
    );
    if (!response.ok) throw new Error(`GitHub API responded ${response.status}`);
    const payload = (await response.json()) as Array<{
      tag_name?: string;
      name?: string;
      html_url?: string;
      published_at?: string;
      prerelease?: boolean;
      draft?: boolean;
      body?: string;
    }>;
    if (!Array.isArray(payload)) return [];
    return payload
      .filter((rel) => !rel.draft && typeof rel.tag_name === "string" && rel.tag_name.length > 0)
      .map((rel) => {
        const tag = String(rel.tag_name ?? "");
        const summary = String(rel.body ?? "")
          .replace(/\r/g, "")
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line.length > 0)
          .slice(0, 3)
          .join(" / ")
          .slice(0, 220);
        return {
          tag,
          name: String(rel.name || tag),
          url: String(rel.html_url || "https://github.com/kinocode-jp/k3code/releases"),
          publishedAt: String(rel.published_at ?? ""),
          isPre: Boolean(rel.prerelease || tag.includes("nightly")),
          summary,
        };
      });
  } catch (error) {
    console.warn("Could not fetch recent K3 Code releases", error);
    return [];
  }
}

const latestRelease = await fetchLatestStableRelease();

export const MARKETING_STATS = {
  githubStars: await fetchGithubStars(),
  latestVersion: latestRelease.version,
  latestTag: latestRelease.tag,
  latestReleaseUrl: latestRelease.url,
  latestAssets: latestRelease.assets,
  recentReleases: await fetchRecentReleases(),
  users: "500,000",
} as const;
