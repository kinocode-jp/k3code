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
  return "0.2.9";
}

export const MARKETING_STATS = {
  githubStars: await fetchGithubStars(),
  latestVersion: await fetchLatestVersion(),
  users: "500,000",
} as const;
