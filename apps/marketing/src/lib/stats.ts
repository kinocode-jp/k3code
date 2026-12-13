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

async function fetchLatestVersion(): Promise<string> {
  const override = process.env.K3CODE_RELEASE_VERSION?.trim();
  if (override) return override.replace(/^v/u, "");
  const token = process.env.GITHUB_TOKEN;
  try {
    const response = await fetch(
      "https://api.github.com/repos/kinocode-jp/k3code/releases/latest",
      {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      },
    );
    if (!response.ok) throw new Error(`GitHub API responded ${response.status}`);
    const { tag_name: tag } = (await response.json()) as { tag_name?: string };
    if (typeof tag === "string" && tag.trim().length > 0) return tag.trim().replace(/^v/u, "");
  } catch (error) {
    console.warn("Could not fetch latest K3 Code release version", error);
  }
  return "0.2.10";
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

export const MARKETING_STATS = {
  githubStars: await fetchGithubStars(),
  latestVersion: await fetchLatestVersion(),
  recentReleases: await fetchRecentReleases(),
  users: "500,000",
} as const;
