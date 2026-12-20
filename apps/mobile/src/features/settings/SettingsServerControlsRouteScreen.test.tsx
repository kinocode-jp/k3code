import {
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ProviderInstanceId,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { Children, mocks } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => children,
  mocks: {
    branchNaming: { onChange: (_patch: ServerSettingsPatch) => {} },
    updateSettings: vi.fn(),
    alert: vi.fn(),
    targets: [] as ReturnType<typeof environment>[],
    readOnly: new Set<string>(),
    projectSelected: false,
    summaryEnabled: undefined as boolean | undefined,
    openSettings: vi.fn(),
    canOperateSkydive: true,
    skydiveState: {
      supported: false,
      installed: false,
      chatGptAppPath: null as string | null,
      skydiveVersion: null as string | null,
      shortcut: "Control+Space",
      platform: "linux",
    },
  },
}));

vi.mock("react-native", () => ({
  View: Children,
  TextInput: ({
    value,
    onChangeText,
    placeholder,
    onEndEditing,
  }: {
    value?: string;
    onChangeText?: (text: string) => void;
    placeholder?: string;
    onEndEditing?: (event: { nativeEvent: { text: string } }) => void;
  }) => (
    <input
      value={value}
      onChange={(event) => onChangeText?.(event.currentTarget.value)}
      placeholder={placeholder}
      onBlur={(event) => onEndEditing?.({ nativeEvent: { text: event.currentTarget.value } })}
    />
  ),
  Alert: { alert: mocks.alert },
  Pressable: ({
    children,
    disabled,
    onPress,
    onLongPress,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    disabled?: boolean;
    onPress: () => void;
    onLongPress?: () => void;
    accessibilityLabel?: string;
  }) => (
    <button
      disabled={disabled}
      onClick={onPress}
      onContextMenu={onLongPress}
      aria-label={accessibilityLabel}
    >
      {children}
    </button>
  ),
}));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: () =>
    AsyncResult.success({
      labsWarningAccepted: true,
      chatStatusSummaryEnabled: mocks.summaryEnabled,
    }),
  useAtomSet: () => () => {},
}));
vi.mock("../../state/presentation", () => ({
  environmentPresentations: { providersByEnvironmentAtom: {} },
}));
vi.mock("../../state/preferences", () => ({
  mobilePreferencesAtom: {},
  saveMobilePreferences: {},
}));
vi.mock("./components/AutoSettleDaysField", () => ({ AutoSettleDaysField: () => null }));
vi.mock("./MobileProviderFallbackSection", () => ({ MobileProviderFallbackSection: () => null }));
vi.mock("./CloudStorageSettings", () => ({ CloudStorageSettings: () => null }));
vi.mock("./GoogleSettings", () => ({ GoogleSettings: () => null }));
vi.mock("./components/IssueTrackerSection", () => ({ IssueTrackerSection: () => null }));
vi.mock("./components/ExternalCodeMcpMobileSection", () => ({
  ExternalCodeMcpMobileSection: () => null,
}));
vi.mock("./components/SourceControlProvidersSection", () => ({
  SourceControlProvidersSection: () => null,
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({}) }));
vi.mock("../../state/session", () => ({
  readEnvironmentScope: () => mocks.canOperateSkydive,
  useEnvironmentScope: () => mocks.canOperateSkydive,
  useEnvironmentsWithScope: () =>
    new Set(
      mocks.targets
        .map((target) => target.environmentId)
        .filter((environmentId) => !mocks.readOnly.has(environmentId)),
    ),
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: { updateSettings: {} },
  environmentServerConfigsAtom: {},
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("./settings-navigation", () => ({ openSettings: mocks.openSettings }));
vi.mock("../j3/j3OpsSummary", () => ({
  summarizeJ3Operations: () => ({
    environmentCount: 1,
    workingCount: 2,
    attentionCount: 1,
    failedCount: 3,
  }),
}));
vi.mock("../../state/computerUse", () => ({
  computerUseEnvironment: { setEnabled: {}, uninstall: {}, launchSkydive: {} },
  useComputerUseState: () => ({
    state: {
      supported: false,
      enabled: false,
      installState: "not-installed",
      permissions: null,
      lastError: null,
    },
    loaded: true,
    error: null,
  }),
  useSkydiveState: () => ({
    state: mocks.skydiveState,
    loaded: true,
    error: null,
    refresh: () => {},
  }),
}));
vi.mock("../../state/environments", () => ({ useEnvironments: () => ({ environments: [] }) }));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => mocks.updateSettings,
}));
vi.mock("../threads/thread-settings-options", () => ({
  RUNTIME_MODE_CHOICES: [],
  withManagedRuntimeModeLimits: (choices: readonly unknown[]) => choices,
}));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Children }));
vi.mock("../../components/ui/AppText", () => ({ AppText: Children }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Button", () => ({
  Button: ({
    label,
    disabled,
    onPress,
  }: {
    label: string;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button disabled={disabled} onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("./components/SettingsScreen", () => ({ SettingsScreen: Children }));
vi.mock("./components/SettingsEnvironmentFilterHeader", () => ({
  useSettingsEnvironmentMenu: () => ({
    title: "Filter",
    icon: "line.3.horizontal.decrease.circle",
    items: [],
  }),
}));
vi.mock("./components/DatabaseStorageNotice", () => ({ DatabaseStorageNotice: () => null }));
vi.mock("./components/ThreadHistoryTrimSection", () => ({ ThreadHistoryTrimSection: () => null }));
vi.mock("./components/SettingsSection", () => ({ SettingsSection: Children }));
vi.mock("../../components/ui/ListChoiceRow", () => ({ ListChoiceRow: () => null }));
vi.mock("./components/SettingsSwitchRow", () => ({
  SettingsSwitchRow: ({
    label,
    value,
    disabled,
    onValueChange,
  }: {
    label: string;
    value: boolean | null;
    disabled?: boolean;
    onValueChange: (value: boolean) => void;
  }) => (
    <button
      role="switch"
      aria-checked={value ?? "mixed"}
      disabled={disabled}
      onClick={() => onValueChange(!value)}
    >
      {label}
    </button>
  ),
}));
vi.mock("./components/SettingsRow", () => ({
  SettingsRow: ({
    label,
    value,
    disabled,
    onPress,
  }: {
    label: string;
    value?: string;
    disabled?: boolean;
    onPress?: () => void;
  }) => (
    <button type="button" data-settings-row={label} disabled={disabled} onClick={onPress}>
      {label}
      {value ? `: ${value}` : ""}
    </button>
  ),
}));
vi.mock("./components/BranchNamingSettings", () => ({
  BranchNamingSettings: (props: { onChange: (patch: ServerSettingsPatch) => void }) => {
    mocks.branchNaming.onChange = props.onChange;
    return null;
  },
}));
vi.mock("./settings-environment-filter", () => ({
  useSharedSettingsTargets: (hostOnly = false) => ({
    availableTargets: mocks.targets,
    scopedTargets: mocks.targets,
    selectedTargets: mocks.targets,
    projectGroups: [
      {
        key: "project",
        label: "Project",
        members: mocks.targets.flatMap(({ environmentId }) =>
          ["project", "second-checkout"].map((id) => ({
            project: { environmentId, id, workspaceRoot: `/work/${id}` },
          })),
        ),
      },
    ],
    selectedProjectKey: !hostOnly && mocks.projectSelected ? "project" : null,
  }),
}));

import {
  AutoSettleSettingsRows,
  SettingsLabsRouteScreen,
  WorkingSectionSettings,
} from "./ThreadSettingsSections";
import { J3OpsSummaryBanner } from "../j3/J3OpsSummaryBanner";
import {
  SettingsThreadsRouteScreen,
  SettingsWorktreesRouteScreen,
} from "./SettingsServerControlsRouteScreen";

function environment(environmentId: string, label: string) {
  return {
    environmentId,
    label,
    connection: { phase: "connected" },
    serverConfig: {
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        defaultAutoPull: false,
        sidebarAutoSettleOnMerge: false,
      },
      environment: {
        capabilities: { projectSettingsOverrides: true, threadAutoSettlement: true },
      },
    },
  };
}

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  root = createRoot(container);
  mocks.targets = [environment("local", "Local")];
  mocks.projectSelected = false;
  mocks.summaryEnabled = undefined;
  mocks.openSettings.mockReset();
  mocks.readOnly = new Set();
  mocks.canOperateSkydive = true;
  mocks.skydiveState = {
    supported: false,
    installed: false,
    chatGptAppPath: null,
    skydiveVersion: null,
    shortcut: "Control+Space",
    platform: "linux",
  };
  mocks.alert.mockReset();
  mocks.updateSettings.mockReset();
  mocks.updateSettings.mockResolvedValue(AsyncResult.success(undefined));
});

afterEach(() => {
  act(() => root.unmount());
});

it("状態別件数は初期非表示で、設定で有効にすると長押しで設定へ戻れる", () => {
  const render = () =>
    act(() =>
      root.render(
        <>
          <WorkingSectionSettings />
          <J3OpsSummaryBanner threads={[]} selectedEnvironmentId={null} />
        </>,
      ),
    );
  render();
  const toggle = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent === "Chat status summary",
  )!;
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  expect(container.textContent).not.toContain("Working 2");
  act(() => toggle.click());
  expect(mocks.updateSettings).toHaveBeenCalledWith({ chatStatusSummaryEnabled: true });
  mocks.summaryEnabled = true;
  render();
  const banner = Array.from(container.querySelectorAll("button")).find((button) =>
    button.textContent?.includes("Working 2"),
  )!;
  expect(banner.textContent).toContain("Failed 3");
  act(() => banner.click());
  expect(mocks.openSettings).not.toHaveBeenCalled();
  act(() => {
    banner.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
  });
  expect(mocks.openSettings).toHaveBeenCalledWith(expect.anything(), "SettingsOrganization");
  act(() => toggle.click());
  expect(mocks.updateSettings).toHaveBeenLastCalledWith({ chatStatusSummaryEnabled: false });
  mocks.summaryEnabled = false;
  render();
  expect(container.textContent).not.toContain("Working 2");
});

describe("SettingsServerControlsRouteScreen", () => {
  it("権限と自動整理を別々に開いても他の設定は表示せず、値も変更しない", () => {
    act(() => root.render(<SettingsThreadsRouteScreen route={{ params: { topic: "access" } }} />));
    expect(container.textContent).toContain("Agent browser access");
    expect(container.textContent).not.toContain("Auto-settle merged threads");
    act(() =>
      root.render(<SettingsThreadsRouteScreen route={{ params: { topic: "settlement" } }} />),
    );
    expect(container.textContent).not.toContain("Agent browser access");
    expect(container.textContent).toContain("Auto-settle merged threads");
    expect(mocks.updateSettings).not.toHaveBeenCalled();
  });
  it("異なる支出上限は空欄のまま離れても解除せず、入力した項目だけ保存する", () => {
    const remote = environment("remote", "Remote");
    remote.serverConfig.settings.spendLimits = {
      ...DEFAULT_SERVER_SETTINGS.spendLimits,
      perDayUsd: 30,
    };
    mocks.targets.push(remote);
    const write = vi.fn();
    act(() => root.render(<AutoSettleSettingsRows topic="limits" pending={false} write={write} />));
    const input = container.querySelector<HTMLInputElement>('input[placeholder="Mixed"]')!;
    act(() => {
      input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    expect(write).not.toHaveBeenCalled();
    input.value = "25";
    act(() => {
      input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    expect(write).toHaveBeenCalledExactlyOnceWith({ spendLimits: { perDayUsd: 25 } });
  });
  it("プロジェクトの支出上限を続けて入力しても保存中の他の項目を失わない", async () => {
    mocks.projectSelected = true;
    const pending = Promise.withResolvers<AsyncResult.Success<void>>();
    mocks.updateSettings.mockReturnValueOnce(pending.promise);
    act(() => root.render(<SettingsThreadsRouteScreen route={{ params: { topic: "limits" } }} />));
    const inputs = container.querySelectorAll("input");
    for (const [index, input] of inputs.entries()) {
      input.value = String((index + 1) * 10);
      act(() => {
        input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
      });
    }
    expect(mocks.updateSettings).toHaveBeenCalledOnce();
    await act(async () => pending.resolve(AsyncResult.success(undefined)));
    expect(mocks.updateSettings).toHaveBeenLastCalledWith({
      environmentId: "local",
      input: {
        patch: {
          projectSettingsOverrides: {
            project: { spendLimits: { perSessionUsd: 10, perDayUsd: 20, perMonthUsd: 30 } },
            "second-checkout": {
              spendLimits: { perSessionUsd: 10, perDayUsd: 20, perMonthUsd: 30 },
            },
          },
        },
      },
    });
  });
  it("プロジェクト選択中はホスト全体のベータ設定を書き換えられない", () => {
    mocks.targets = [environment("local", "Local"), environment("remote", "Remote")];
    mocks.projectSelected = true;
    act(() => root.render(<SettingsLabsRouteScreen route={{ params: { topic: "compaction" } }} />));
    expect(container.textContent).toContain("Select All projects");
    expect(container.querySelectorAll('[role="switch"]')).toHaveLength(0);
    mocks.projectSelected = false;
    act(() => root.render(<SettingsLabsRouteScreen route={{ params: { topic: "compaction" } }} />));
    const switches = container.querySelectorAll('[role="switch"]');
    expect(switches).toHaveLength(1);
    expect(switches[0]?.textContent).toBe("Background compaction");
    expect(mocks.updateSettings).not.toHaveBeenCalled();
  });
  it("sends a draft saved during a pending write once that write settles", async () => {
    const pending = Promise.withResolvers<AsyncResult.Success<void>>();
    mocks.updateSettings.mockReturnValueOnce(pending.promise);
    act(() => root.render(<SettingsWorktreesRouteScreen />));

    act(() => mocks.branchNaming.onChange({ branchNamingMode: "custom" }));
    act(() => mocks.branchNaming.onChange({ branchNameInstructions: "Use issue IDs." }));
    expect(mocks.updateSettings).toHaveBeenCalledOnce();

    await act(async () => pending.resolve(AsyncResult.success(undefined)));

    expect(mocks.updateSettings).toHaveBeenCalledTimes(2);
    expect(mocks.updateSettings).toHaveBeenLastCalledWith({
      environmentId: "local",
      input: {
        mobileShared: true,
        patch: { branchNamingMode: "custom", branchNameInstructions: "Use issue IDs." },
      },
    });
  });

  it("disables auto-settle when a selected environment cannot save settings", () => {
    const remote = environment("remote", "Remote");
    // Auto-settle rows skip a server without auto-settlement, but the page still saves to it.
    remote.serverConfig.environment.capabilities.threadAutoSettlement = false;
    mocks.targets = [environment("local", "Local"), remote];
    mocks.readOnly = new Set(["remote"]);
    act(() => root.render(<SettingsThreadsRouteScreen />));

    const autoSettle = [...container.querySelectorAll<HTMLButtonElement>('[role="switch"]')].find(
      (button) => button.textContent === "Auto-settle merged threads",
    )!;
    expect(autoSettle.disabled).toBe(true);
  });

  it("renders OpenAI Skydive row on macOS hosts and launches on press", async () => {
    mocks.skydiveState = {
      supported: true,
      installed: true,
      chatGptAppPath: "/Applications/ChatGPT.app",
      skydiveVersion: "26.1213.1002518",
      shortcut: "Option+Space",
      platform: "darwin",
    };
    act(() => root.render(<SettingsThreadsRouteScreen />));

    const skydiveButton = container.querySelector<HTMLButtonElement>(
      '[data-settings-row="OpenAI Skydive"]',
    );
    expect(skydiveButton).not.toBeNull();
    expect(skydiveButton?.disabled).toBe(false);

    await act(async () => {
      skydiveButton?.click();
    });
    expect(mocks.updateSettings).toHaveBeenCalledWith({
      environmentId: "local",
      input: {},
    });
  });

  it("disables OpenAI Skydive row when operate permission is missing", () => {
    mocks.canOperateSkydive = false;
    mocks.skydiveState = {
      supported: true,
      installed: true,
      chatGptAppPath: "/Applications/ChatGPT.app",
      skydiveVersion: "26.1213.1002518",
      shortcut: "Option+Space",
      platform: "darwin",
    };
    act(() => root.render(<SettingsThreadsRouteScreen />));

    const disabledButton = container.querySelector<HTMLButtonElement>(
      '[data-settings-row="OpenAI Skydive"]',
    );
    expect(disabledButton).not.toBeNull();
    expect(disabledButton?.disabled).toBe(true);
  });

  it("distinguishes approvals for the same tool in two checkouts on one environment", async () => {
    const remote = environment("remote", "Remote");
    const approval = {
      projectId: ProjectId.make("project"),
      instanceId: ProviderInstanceId.make("codex"),
      server: "t3-code-direct",
      tool: "delegate_task",
    } as const;
    const second = { ...approval, projectId: ProjectId.make("second-checkout") };
    remote.serverConfig.settings.codexMcpToolApprovals = [approval, second];
    mocks.targets = [environment("local", "Local"), remote];
    act(() => root.render(<SettingsThreadsRouteScreen />));

    const header = container.querySelector<HTMLButtonElement>(
      'button[aria-label="T3 Code tools, 2 always allowed"]',
    )!;
    expect(container.textContent).not.toContain("delegate_task");
    act(() => header.click());
    const revoke = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Revoke approval for delegate_task · /work/second-checkout · Codex · Remote"]',
    )!;
    await act(async () => revoke.click());

    expect(mocks.updateSettings).toHaveBeenCalledExactlyOnceWith({
      environmentId: "remote",
      input: { patch: { revokeCodexMcpToolApprovals: [second] } },
    });
  });

  it("resets only visible approvals in one write per environment", async () => {
    const local = environment("local", "Local");
    const remote = environment("remote", "Remote");
    const delegate = {
      projectId: ProjectId.make("project"),
      instanceId: ProviderInstanceId.make("codex"),
      server: "t3-code-direct",
      tool: "delegate_task",
    } as const;
    const schedule = { ...delegate, server: "t3-code", tool: "schedule_task" } as const;
    local.serverConfig.settings.codexMcpToolApprovals = [
      delegate,
      schedule,
      { ...delegate, projectId: ProjectId.make("another-project") },
    ];
    remote.serverConfig.settings.codexMcpToolApprovals = [schedule];
    mocks.targets = [local, remote];
    mocks.projectSelected = true;
    act(() => root.render(<SettingsThreadsRouteScreen />));
    const header = container.querySelector<HTMLButtonElement>(
      'button[aria-label="T3 Code tools, 3 always allowed"]',
    )!;
    act(() => header.click());
    const reset = container.querySelector<HTMLButtonElement>('button[aria-label="Reset all"]')!;
    await act(async () => reset.click());
    expect(mocks.updateSettings).toHaveBeenCalledTimes(2);
    expect(mocks.updateSettings).toHaveBeenCalledWith({
      environmentId: "local",
      input: { patch: { revokeCodexMcpToolApprovals: [delegate, schedule] } },
    });
    expect(mocks.updateSettings).toHaveBeenCalledWith({
      environmentId: "remote",
      input: { patch: { revokeCodexMcpToolApprovals: [schedule] } },
    });
  });
});
