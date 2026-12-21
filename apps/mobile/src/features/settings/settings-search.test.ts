import { mSource } from "gt-react-native";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts";
import { changedMobileSettings } from "./changed-settings";
import { readTopic } from "./settings-topics";
import { describe, expect, it } from "vite-plus/test";

import { filterSettingsSections } from "./settings-search";

const context = { projectSelected: false, hasVoiceDestination: false };
const defaults = {
  fontId: "dm-sans",
  monoFontId: "system",
  androidNavigationStyle: "material",
} as const;

it("変更した項目だけを端末と選択中のホストから抽出する", () => {
  expect([
    ...changedMobileSettings(
      { themeMode: "system", codeFontSize: null },
      [DEFAULT_SERVER_SETTINGS],
      defaults,
      context,
    ),
  ]).toEqual([]);
  const remote = {
    ...DEFAULT_SERVER_SETTINGS,
    sidebarAutoSettleOnMerge: !DEFAULT_SERVER_SETTINGS.sidebarAutoSettleOnMerge,
  };
  expect(
    changedMobileSettings(
      { terminalFontSize: 12 },
      [DEFAULT_SERVER_SETTINGS, remote],
      defaults,
      context,
    ),
  ).toEqual(new Set(["terminal", "settlement"]));
});
it("音声処理先を変更すると音声ページが残り、端末内に戻すと消える", () => {
  expect(
    changedMobileSettings({}, [], defaults, { ...context, hasVoiceDestination: true }),
  ).toEqual(new Set(["SettingsVoice"]));
  expect(changedMobileSettings({}, [], defaults, context).size).toBe(0);
});
it("プロジェクトではホスト専用の変更を除外し、適用可能な変更だけを表示する", () => {
  const host = {
    ...DEFAULT_SERVER_SETTINGS,
    autoResumeLimitedThreads: !DEFAULT_SERVER_SETTINGS.autoResumeLimitedThreads,
    threadGroupsEnabled: !DEFAULT_SERVER_SETTINGS.threadGroupsEnabled,
    storageCleanup: { ...DEFAULT_SERVER_SETTINGS.storageCleanup, threadHistoryAfterDays: 31 },
    defaultAutoPull: !DEFAULT_SERVER_SETTINGS.defaultAutoPull,
  };
  expect(changedMobileSettings({}, [host], defaults, context)).toEqual(
    new Set([
      "limits",
      "groups",
      "SettingsEnvironmentMaintenance",
      "SettingsEnvironmentSourceControl",
    ]),
  );
  expect(
    changedMobileSettings({}, [host], defaults, { ...context, projectSelected: true }),
  ).toEqual(new Set(["SettingsEnvironmentSourceControl"]));
});
it.each([
  ["Material", "themes"],
  ["One UI", "themes"],
  ["Spend limits", "limits"],
  ["Keep awake while agents work", "SettingsEnvironmentMaintenance"],
])("%s から設定に移動できる", (query, id) => {
  const rows = [
    { id: "themes", label: "テーマ" },
    { id: "limits", label: "使用量と予算" },
    { id: "SettingsEnvironmentMaintenance", label: "メンテナンス" },
  ];
  expect(
    filterSettingsSections([{ rows }], query).flatMap((section) =>
      section.rows.map((row) => row.id),
    ),
  ).toContain(id);
});
it("日本語の設定名の一部からメンテナンスに移動できる", () => {
  const rows = [{ id: "SettingsEnvironmentMaintenance", label: "メンテナンス" }];
  const result = filterSettingsSections([{ rows }], "スリープ", (message) => {
    const text = mSource(message);
    return text === "Keep awake while agents work" ? "エージェントの作業中はスリープしない" : text;
  });
  expect(result).toEqual([{ rows }]);
});
it("日本語と全角英字で分類内の項目を特定できる", () => {
  const sections = [
    {
      rows: [
        { id: "terminal", label: "ターミナル" },
        { id: "themes", label: "テーマ" },
      ],
    },
  ];
  for (const query of ["ターミナル", "ＴＥＲＭＩＮＡＬ"]) {
    expect(filterSettingsSections(sections, query)[0]?.rows.map((row) => row.id)).toEqual([
      "terminal",
    ]);
  }
  expect(readTopic({ topic: "terminal" }, "SettingsThreads")).toBeUndefined();
});
const SECTIONS = [
  { rows: [{ id: "usage", label: "Usage" }] },
  {
    title: "Connections",
    rows: [
      { id: "account", label: "K3 Account" },
      { id: "SettingsEnvironments", label: "Environments" },
    ],
  },
  {
    title: "Interface",
    rows: [
      { id: "SettingsAppearance", label: "Appearance" },
      { id: "SettingsFollowUp", label: "Chat" },
      { id: "SettingsKeyboard", label: "Keyboard" },
      { id: "SettingsVoice", label: "Voice" },
    ],
  },
  { title: "Code", rows: [{ id: "SettingsProjectOverview", label: "Projects" }] },
  {
    title: "Server settings",
    rows: [
      { id: "SettingsProviderAccounts", label: "Provider accounts" },
      { id: "SettingsEnvironmentSourceControl", label: "Source control & issues" },
    ],
  },
];

function visible(query: string) {
  return filterSettingsSections(SECTIONS, query).map((section) => [
    section.title ?? null,
    section.rows.map((row) => row.label),
  ]);
}

describe("filterSettingsSections", () => {
  it.each([
    {
      query: "",
      expected: SECTIONS.map((section) => [
        section.title ?? null,
        section.rows.map((row) => row.label),
      ]),
    },
    { query: "appear", expected: [["Interface", ["Appearance"]]] },
    { query: "dark mode", expected: [["Interface", ["Appearance"]]] },
    { query: "vibration", expected: [["Interface", ["Chat"]]] },
    { query: "haptics", expected: [["Interface", ["Chat"]]] },
    { query: "read aloud", expected: [["Interface", ["Voice"]]] },
    {
      query: "server settings",
      expected: [["Server settings", ["Provider accounts", "Source control & issues"]]],
    },
  ])("$query", ({ query, expected }) => {
    expect(visible(query)).toEqual(expected);
  });
});

it("クイックメニュー名と変更した設定から同じ画面に移動できる", () => {
  const row = { id: "google", label: "Google accounts" };
  expect(filterSettingsSections([{ rows: [row] }], "Gemini management", mSource)).toEqual([
    { rows: [row] },
  ]);
  const host = {
    ...DEFAULT_SERVER_SETTINGS,
    externalCodeMcp: {
      ...DEFAULT_SERVER_SETTINGS.externalCodeMcp,
      pauseWrites: !DEFAULT_SERVER_SETTINGS.externalCodeMcp.pauseWrites,
    },
  };
  expect(changedMobileSettings({}, [host], defaults, context)).toContain("SettingsExternalMcp");
});
