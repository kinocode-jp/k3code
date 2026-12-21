import { t3CodeOrchestrationSections } from "@t3tools/provider-core/server/orchestrationInstructions";
import { DEFAULT_UNIFIED_SETTINGS, DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { changedSettings } from "./changedSettings";
import { settingsCategories, settingLocation } from "./settingsCatalog";
import { describe, expect, it } from "vite-plus/test";
import { mSource, type Msg } from "gt-react";

import {
  guideSettingsIndex,
  settingsItem,
  filterAvailableSettingsSearchItems,
  getSettingsSearchTargetScope,
  isSettingsSearchScopeAvailable,
  searchSettings,
  settingsForThisPlatform,
  SETTINGS_NAV_LABELS,
  SETTINGS_SECTION_LABELS,
  type SettingsSearchItem,
} from "./settingsSearch";

it("文章の指示とテンプレート利用をホストごとに独立して判定する", () => {
  const base = DEFAULT_SERVER_SETTINGS.sourceControlWritingStyle;
  const changed = (patch: Partial<typeof base>) =>
    changedSettings(DEFAULT_UNIFIED_SETTINGS, [
      DEFAULT_SERVER_SETTINGS,
      { ...DEFAULT_SERVER_SETTINGS, sourceControlWritingStyle: { ...base, ...patch } },
    ]);
  expect(changed({ customInstructions: "短めに" })).toEqual(
    new Set(["source-control-writing-style"]),
  );
  expect(changed({ followChangeRequestTemplates: !base.followChangeRequestTemplates })).toEqual(
    new Set(["follow-change-request-templates"]),
  );
});
it("設定ガイドのデバイス案内が実際の設定の分類と一致する", () => {
  const index = guideSettingsIndex(mSource).join("\n");
  expect(index).toContain("Tools & automation → Simulators → Use devices");
  expect(index).toMatch(/Connections & access → Agent permissions → .*Agents can use devices/u);
  const instructions = t3CodeOrchestrationSections().join("\n");
  for (const id of ["device-hub", "agent-device-access", "storage-worktrees-location"] as const) {
    const item = settingsItem(id);
    const location = settingLocation(item)!;
    expect(instructions).toContain(
      [location.category.title, location.topic.title, item.title]
        .map((label) => mSource(label))
        .join(" → "),
    );
  }
  expect(index.length).toBeLessThan(15000);
});
const ITEMS: ReadonlyArray<SettingsSearchItem> = [
  {
    id: "word-wrap",
    title: "Word wrap",
    to: "/settings/general",
    searchTerms: ["long lines in code previews"],
  },
  {
    id: "network-access",
    title: "Network access",
    to: "/settings/access",
    searchTerms: ["remote pairing backend"],
  },
  {
    id: "providers",
    title: "Providers",
    to: "/settings/providers",
    searchTerms: ["claude codex agents"],
  },
  {
    id: "provider-updates",
    title: "Update checks",
    to: "/settings/general",
  },
  {
    id: "automatic-updates",
    title: "Automatic updates",
    to: "/settings/general",
  },
];

describe("searchSettings", () => {
  it("表示できるすべての項目には重複のない分類がある", () => {
    const ids = settingsCategories.flatMap((c) => c.topics.flatMap((t) => [...t.items]));
    expect(new Set(ids).size).toBe(ids.length);
    const items = settingsForThisPlatform(
      filterAvailableSettingsSearchItems({
        hasCloudPublicConfig: true,
        hasEnvironment: true,
        hasProviderSettingsEnvironment: true,
        canManageLocalBackend: true,
        isWslSettingsRowVisible: true,
        hasThreadAutoSettlement: true,
        hasMcpGatewayEnvironment: true,
        hasSecretProvidersEnvironment: true,
        hasKinocodeAccount: true,
      }),
    );
    expect(items.filter((item) => !settingLocation(item)).map((item) => item.id)).toEqual([]);
  });
  it("matches titles, sections, and remembered setting details", () => {
    expect(searchSettings("word", ITEMS).map((item) => item.id)).toEqual(["word-wrap"]);
    expect(searchSettings("network", ITEMS).map((item) => item.id)).toEqual(["network-access"]);
    expect(searchSettings("mobile", ITEMS).map((item) => item.id)).toEqual(["network-access"]);
    expect(searchSettings("claude", ITEMS).map((item) => item.id)).toEqual(["providers"]);
    expect(searchSettings("long lines", ITEMS).map((item) => item.id)).toEqual(["word-wrap"]);
    const spanish = (message: string | Msg) =>
      message === "Word wrap" ? "Ajuste de línea" : mSource(message);
    expect(searchSettings("ajuste", ITEMS, spanish).map((item) => item.id)).toEqual(["word-wrap"]);
    const sourceControlItems: ReadonlyArray<SettingsSearchItem> = [
      { id: "commit-style", title: "Commit style", to: "/settings/source-control" },
    ];
    for (const [section, nav] of [
      ["Versionshantering och ärenden", "Versioner och ärenden"],
      ["Page title", "Navigation: localized suffix"],
    ] as const) {
      const translate = (message: string | Msg) =>
        message === SETTINGS_NAV_LABELS["/settings/source-control"]
          ? nav
          : message === SETTINGS_SECTION_LABELS["/settings/source-control"]
            ? section
            : mSource(message);
      for (const query of [section, nav]) {
        expect(
          searchSettings(query, sourceControlItems, translate).map((item) => item.id),
          query,
        ).toEqual(["commit-style"]);
      }
    }
    for (const query of ["fallback", "fallback agent", "fallback model"]) {
      expect(searchSettings(query)[0]).toMatchObject({
        id: "fallback-model",
        to: "/settings/providers",
        scope: "environment-defaults",
      });
    }
  });

  it("shows the Tools page in nav and search only when an environment has the Labs MCP gateway on", () => {
    for (const enabled of [false, true]) {
      const searchPaths = searchSettings(
        "mcp",
        filterAvailableSettingsSearchItems({
          hasCloudPublicConfig: false,
          hasEnvironment: true,
          hasProviderSettingsEnvironment: true,
          canManageLocalBackend: false,
          isWslSettingsRowVisible: false,
          hasThreadAutoSettlement: false,
          hasMcpGatewayEnvironment: enabled,
        }),
      ).map((item) => item.to);

      expect(searchPaths.includes("/settings/tools")).toBe(enabled);
    }
  });

  it("finds settings by the section heading they sit under", () => {
    const ids = (query: string) => searchSettings(query).map((item) => item.id);
    expect(ids("creation")).toEqual(
      expect.arrayContaining([
        "storage-worktrees-location",
        "worktree-submodules",
        "start-from-origin",
      ]),
    );
    expect(ids("confirmations")).toEqual(
      expect.arrayContaining(["unpin-confirmation", "terminal-close-confirmation"]),
    );
  });

  it("matches query words across fields and ranks the strongest result first", () => {
    expect(searchSettings("pairing remote", ITEMS).map((item) => item.id)).toEqual([
      "network-access",
    ]);
    expect(
      searchSettings("remote pairing")
        .slice(0, 2)
        .map((item) => item.id),
    ).toEqual(["network-access", "k3-connect"]);
  });

  it("hides settings whose controls are unavailable", () => {
    const available = filterAvailableSettingsSearchItems({
      hasCloudPublicConfig: false,
      hasEnvironment: false,
      hasProviderSettingsEnvironment: false,
      canManageLocalBackend: false,
      isWslSettingsRowVisible: false,
      hasThreadAutoSettlement: false,
    });

    const gatedIds = new Set<string>([
      "follow-change-request-templates",
      "git-fetch-interval",
      "network-access",
      "publish-agent-activity",
      "provider-health-check-interval",
      "source-control-writer-model",
      "review-guide-model",
      "review-guide-instructions",
      "source-control-writing-style",
      "t3-connect",
      "hold-webhooks-while-offline",
      "tailscale-https",
      "wsl-backend",
      "auto-settle-inactive-threads",
      "auto-settle-merged-threads",
      "auto-settle-closed-threads",
      "days-before-auto-settle",
      "linked-environments",
      "agent-feedback",
    ]);
    expect(available.map((item) => item.id).filter((id) => gatedIds.has(id))).toEqual([]);
  });

  it("finds keybinding commands by label, command id, and default key", () => {
    expect(searchSettings("toggle sidebar")[0]?.id).toBe("keybinding-sidebar.toggle");
    expect(searchSettings("sidebar.toggle")[0]?.id).toBe("keybinding-sidebar.toggle");
    expect(searchSettings("mod+b")[0]?.id).toBe("keybinding-sidebar.toggle");
    expect(searchSettings("copy link")[0]).toMatchObject({
      id: "keybinding-thread.copyReference",
      to: "/settings/keybindings",
    });
  });

  it("opens Labs search results under All environments", () => {
    const labsItems = filterAvailableSettingsSearchItems({
      hasCloudPublicConfig: true,
      hasEnvironment: true,
      hasProviderSettingsEnvironment: true,
      canManageLocalBackend: true,
      isWslSettingsRowVisible: true,
      hasThreadAutoSettlement: true,
      hasPrimaryEnvironment: true,
      managedTunnelActive: true,
      hasPeerLinkHost: true,
      hasFastWorktreeCheckoutEnvironment: true,
      hasAgentFeedbackEnvironment: true,
      hasTextGeneratorsEnvironment: true,
      hasSecretProvidersEnvironment: true,
      hasMcpGatewayEnvironment: true,
    }).filter((item) => item.to === "/settings/labs");

    const blockedInAllScope = labsItems
      .filter(
        (item) =>
          !isSettingsSearchScopeAvailable(getSettingsSearchTargetScope(item.id)!.scope, "all"),
      )
      .map((item) => item.id);

    expect(blockedInAllScope).toEqual(["worktree-fast-checkout"]);
  });

  it("opens commit and pull request writing targets from project and checkout scopes", () => {
    for (const id of ["source-control-writing-style", "follow-change-request-templates"]) {
      const scope = getSettingsSearchTargetScope(id)!.scope;
      expect(isSettingsSearchScopeAvailable(scope, "project")).toBe(true);
      expect(isSettingsSearchScopeAvailable(scope, "checkout")).toBe(true);
    }
  });

  it("finds External Code MCP settings in Tools search", () => {
    expect(searchSettings("external code mcp")[0]).toMatchObject({
      id: "external-code-mcp",
      to: "/settings/tools",
    });
  });
});

it("クイックメニューの名称で対応する設定を検索できる", () => {
  expect(searchSettings("Gemini management")).toContainEqual(
    expect.objectContaining({ id: "colab-gpu" }),
  );
});
