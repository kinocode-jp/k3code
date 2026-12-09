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

export const MARKETING_STATS = {
  githubStars: await fetchGithubStars(),
  users: "500,000",
} as const;
