import { describe, expect, it } from "vite-plus/test";

import {
  isLegacyGuideSoul,
  isUneditedSeedSoul,
  k3GuideBotSoul,
  visibleBotRows,
} from "./k3GuideBot.ts";

describe("k3GuideBot", () => {
  it("接続先ごとの設定ガイドを一つにまとめ、同名の自作 Bot と元の会話を残す", () => {
    const local = {
      name: "K3",
      purpose:
        "K3 Code の設定で迷ったら、ここで質問してください。T3 Code からの移行、プロバイダ選び、スマホの接続もお手伝いします。",
      enabled: true,
    };
    const remote = {
      name: "K3 Guide",
      purpose:
        "Ask me about K3 Code settings, importing from T3 Code, choosing a provider, or connecting your phone.",
      enabled: true,
    };
    const custom = { name: "K3", purpose: "開発の相談", enabled: true };
    const renamed = { ...local, id: "k3-abc123", name: "K3設定", purpose: "設定用" };
    expect(
      visibleBotRows(
        new Map([
          ["pc", [renamed]],
          ["remote", [remote]],
        ]),
        "pc",
      ).has("remote"),
    ).toBe(false);
    const edited = { ...local, setupGuide: true, name: "相談", purpose: "手伝って" };
    const manual = { ...local, setupGuide: false };
    expect(
      visibleBotRows(
        new Map([
          ["pc", [edited]],
          ["remote", [remote, manual]],
        ]),
        "pc",
      ).get("remote"),
    ).toEqual([manual]);
    const hosts = new Map([
      ["pc", [local]],
      ["remote", [remote, custom]],
    ]);
    expect(visibleBotRows(hosts, "pc").get("remote")).toEqual([custom]);
    expect(visibleBotRows(hosts, "remote").has("pc")).toBe(false);
    expect(hosts.get("pc")).toEqual([local]);
    expect(visibleBotRows(new Map([["remote", [remote]]]), "pc").get("remote")).toEqual([remote]);
    expect(
      visibleBotRows(
        new Map([
          ["pc", [{ ...local, enabled: false }]],
          ["remote", [remote]],
        ]),
        "pc",
      ).get("remote"),
    ).toEqual([remote]);
  });
  it("明示した無効な接続先を優先し、切断中は有効な接続先に戻す", () => {
    const disabled = { name: "設定", setupGuide: true, enabled: false };
    const enabled = { ...disabled, enabled: true };
    const entries = [
      ["pc", [enabled]],
      ["remote", [disabled]],
    ] as const;
    for (const hosts of [new Map(entries), new Map([...entries].reverse())]) {
      expect([...visibleBotRows(hosts, "pc", "remote").keys()]).toEqual(["remote"]);
      expect([...visibleBotRows(hosts, "pc", "offline").keys()]).toEqual(["pc"]);
    }
  });
  it("旧ガイドの原稿を識別し、手動テンプレートは除外する", () => {
    expect(isLegacyGuideSoul(k3GuideBotSoul({ locale: "ja" }))).toBe(true);
    expect(
      isLegacyGuideSoul(
        k3GuideBotSoul({ name: "K3 Guide", locale: "en" }).replaceAll("\n", "\r\n"),
      ),
    ).toBe(true);
    expect(isLegacyGuideSoul(k3GuideBotSoul({ name: "My Bot", locale: "en" }))).toBe(false);
    expect(isLegacyGuideSoul("# K3\n\n自作用")).toBe(false);
  });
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
