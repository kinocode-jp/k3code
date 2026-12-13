import { describe, expect, it } from "vite-plus/test";

import { isUneditedSeedSoul, k3GuideBotSoul } from "./k3GuideBot.ts";

describe("k3GuideBot", () => {
  it("generates Japanese and English SOUL.md within the 20,000 character contract limit", () => {
    const jaSoul = k3GuideBotSoul({ name: "K3", locale: "ja" });
    const enSoul = k3GuideBotSoul({ name: "K3", locale: "en" });

    expect(jaSoul.length).toBeLessThan(20_000);
    expect(enSoul.length).toBeLessThan(20_000);
    expect(jaSoul).toContain("~/.k3code/userdata/");
    expect(jaSoul).toContain("settings.json");
    expect(jaSoul).toContain("t3_mcp_server_update");
    expect(jaSoul).toContain("/settings/providers");
    expect(jaSoul).toContain("/settings/access");
    expect(enSoul).toContain("~/.k3code/userdata/");
    expect(enSoul).toContain("settings.json");
    expect(enSoul).toContain("t3_mcp_server_update");
  });

  it("detects unedited seed SOUL.md without matching customized souls", () => {
    const seed = [
      "# K3",
      "",
      "Ask me about K3 Code settings, importing from T3 Code, choosing a provider, or connecting your phone.",
      "",
      "## How I work",
      "",
      "- I start by reading and reporting. I change things only when I am asked to.",
      "- I say what I checked and what I did not.",
      "- I ask before anything that cannot be undone.",
      "",
    ].join("\n");

    expect(isUneditedSeedSoul("")).toBe(true);
    expect(isUneditedSeedSoul(seed)).toBe(true);
    expect(isUneditedSeedSoul(k3GuideBotSoul({ name: "K3", locale: "ja" }))).toBe(false);
    expect(isUneditedSeedSoul(`${seed}\n- Custom user rule\n`)).toBe(false);
  });
});
