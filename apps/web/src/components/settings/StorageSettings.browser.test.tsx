import { act, render, type Screen } from "../../../test/render";
import { RegistryProvider } from "@effect/atom-react";
import {
  DEFAULT_SERVER_SETTINGS,
  ThreadHistoryTrimDisabledError,
  type StorageCleanupReport,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { type ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

const state = vi.hoisted(() => ({
  settings: {} as typeof DEFAULT_SERVER_SETTINGS,
  targets: [] as Array<{ environmentId: string; settings: typeof DEFAULT_SERVER_SETTINGS }>,
  run: vi.fn(),
  update: vi.fn(),
  report: null as StorageCleanupReport | null,
  selected: null as string[] | null,
  threadHistoryTrim: false,
  /** When set, only these machines report the capability. */
  threadHistoryTrimOn: null as string[] | null,
  offline: [] as string[],
  maintainDenied: false,
  statusSubscriptions: [] as string[],
}));

vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const report = Atom.make(() => ({ _tag: "Success", value: state.report, waiting: false }));
  const allowed = Atom.make(true);
  const denied = Atom.make(false);
  const trimStatus = Atom.make(() => ({
    _tag: "Success",
    value: { lastTrimmedAt: null, nextTrimAt: null },
    waiting: false,
  }));
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      storageCleanupReport: (() => report) as never,
      runStorageCleanup: {
        ...actual.serverEnvironment.runStorageCleanup,
        permissionAtom: () => allowed,
      },
      trimThreadHistory: {
        ...actual.serverEnvironment.trimThreadHistory,
        permissionAtom: () => (state.maintainDenied ? denied : allowed),
      },
      threadHistoryTrim: ((args: { environmentId: string }) => {
        state.statusSubscriptions.push(args.environmentId);
        return trimStatus;
      }) as never,
    },
  };
});
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => state.run) as never,
}));
vi.mock(import("./SettingsScopeContext"), async (original) => ({
  ...(await original()),
  useSettingsScope: (() => {
    const environments = state.targets.map(({ environmentId, settings }) => ({
      environmentId,
      label: environmentId,
      serverConfig: {
        settings,
        environment: {
          capabilities: {
            storageCleanup: true,
            storageCleanupRun: true,
            settledWorktreeCleanup: true,
            threadHistoryTrim:
              state.threadHistoryTrim &&
              (state.threadHistoryTrimOn?.includes(environmentId) ?? true),
          },
        },
      },
    }));
    return {
      scope: { kind: "all", environmentIds: environments.map((entry) => entry.environmentId) },
      environment: environments.length === 1 ? environments[0]! : null,
      environments,
      connectedEnvironments: environments.filter(
        ({ environmentId }) => !state.offline.includes(environmentId),
      ),
      targets: state.selected
        ? state.targets.filter(({ environmentId }) => state.selected?.includes(environmentId))
        : state.targets,
      target: null,
    };
  }) as never,
}));
vi.mock(import("./useScopedSettings"), async (original) => ({
  ...(await original()),
  useScopedSettings: (() => state.settings) as never,
  useScopedSettingsMixed: () => false,
  useScopedSettingsWriteAllowed: () => true,
  useUpdateScopedSettings: () => state.update,
  useClearScopedSettings: () => vi.fn(),
}));
vi.mock(import("./settingsLayout"), async (original) => ({
  ...(await original()),
  SettingsPageContainer: (({ children }: { children: ReactNode }) => children) as never,
  SettingsRow: ({ title, description, status, control, children }) => (
    <div>
      <h3>{title}</h3>
      {description}
      {status && (
        <div
          data-testid={`${title === "Delete old browser artifacts" ? "artifact" : "logs"}-retention-status`}
        >
          {status}
        </div>
      )}
      {control}
      {children}
    </div>
  ),
  SettingResetButton: (() => null) as never,
}));
vi.mock(import("../ui/toast"), async (original) => {
  const actual = await original();
  return { ...actual, toastManager: { ...actual.toastManager, add: vi.fn() } };
});

vi.mock("../chat/GlobalVoiceInputIndicator", () => ({ GlobalVoiceInputIndicator: () => null }));

import { AppRouteModal } from "../AppRouteModal";
import { toastManager } from "../ui/toast";
import { StorageCleanupSections } from "./StorageSettings";

function setup() {
  state.settings = {
    ...DEFAULT_SERVER_SETTINGS,
    storageCleanup: {
      worktreeKeepWhen: "uncommitted-changes",
      worktreeAfterDays: null,
      worktreeSettledAfterDays: null,
      worktreeOnMerge: false,
      worktreeOnDelete: false,
      worktreeUnchanged: false,
      browserArtifactsAfterDays: null,
      logsAfterDays: null,
      threadHistoryAfterDays: null,
    },
    projectSettingsOverrides: {},
  };
  state.targets = ["env-a", "env-b"].map((environmentId) => ({
    environmentId,
    settings: state.settings,
  }));
  state.report = null;
  state.selected = null;
  state.threadHistoryTrim = false;
  state.threadHistoryTrimOn = null;
  state.offline = [];
  state.maintainDenied = false;
  state.run.mockReset();
  state.update.mockReset();
}

const panel = () => (
  <RegistryProvider>
    <StorageCleanupSections />
  </RegistryProvider>
);

const rule = "Delete old browser artifacts";
const ruleSwitch = (screen: Screen) => screen.getByRole("switch", { name: rule });
const daysInput = (screen: Screen) => screen.getByLabelText(`${rule} in days`);
const saves = () => state.update.mock.calls.map(([patch]) => patch.storageCleanup);
const withSavedAge = (days: number) => {
  state.settings = {
    ...state.settings,
    storageCleanup: { ...state.settings.storageCleanup, browserArtifactsAfterDays: days },
  };
};

it("saves a newly enabled retention rule only once its age is committed", async () => {
  setup();
  await using screen = await render(panel());
  await userEvent.click(ruleSwitch(screen));
  expect(state.update).not.toHaveBeenCalled();
  await expect.element(ruleSwitch(screen)).toBeChecked();
  await expect.element(daysInput(screen)).toHaveFocus();

  await userEvent.fill(daysInput(screen), "30");
  await userEvent.keyboard("{Enter}");
  expect(saves()).toEqual([{ browserArtifactsAfterDays: 30 }]);
  await expect.element(daysInput(screen)).toHaveFocus();
  await expect.element(ruleSwitch(screen)).toBeChecked();
});

it("discards an unsaved edit to a saved retention age on Escape without closing Settings", async () => {
  setup();
  withSavedAge(30);
  await using _screen = await render(
    <RegistryProvider>
      <AppRouteModal label="Settings">
        <StorageCleanupSections />
      </AppRouteModal>
    </RegistryProvider>,
    { router: "/settings/storage" },
  );
  const settings = page.getByRole("dialog", { name: "Settings" });
  const input = page.getByLabelText(`${rule} in days`);
  await expect.element(settings).toHaveFocus();

  for (const edit of ["1", "", "+"]) {
    await userEvent.fill(input, edit);
    await userEvent.keyboard("{Escape}");
    await expect.element(settings).toHaveAttribute("data-open");
    await expect.element(input).toHaveValue("30");
    await expect.element(input).toHaveFocus();
    expect(state.update).not.toHaveBeenCalled();
  }

  await userEvent.keyboard("5");
  await expect.element(input).toHaveValue("5");
  await userEvent.keyboard("{Escape}");
  await expect.element(settings).toHaveAttribute("data-open");
  await expect.element(input).toHaveValue("30");
  await expect.element(input).toHaveFocus();
  expect(state.update).not.toHaveBeenCalled();

  const paste = (text: string) =>
    act(() => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", text);
      input
        .element()
        .dispatchEvent(
          new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
        );
    });

  await paste("1");
  await expect.element(input).toHaveValue("1");
  await userEvent.keyboard("{Escape}");
  await expect.element(settings).toHaveAttribute("data-open");
  await expect.element(input).toHaveValue("30");
  await expect.element(input).toHaveFocus();
  expect(state.update).not.toHaveBeenCalled();

  await paste("+");
  await expect.element(input).toHaveValue("30");
  await userEvent.keyboard("{Escape}");
  await expect.element(settings).not.toBeInTheDocument();
  expect(state.update).not.toHaveBeenCalled();
});

it("keeps Settings and the typed age open on an IME Escape", async () => {
  setup();
  withSavedAge(30);
  await using _screen = await render(
    <RegistryProvider>
      <AppRouteModal label="Settings">
        <StorageCleanupSections />
      </AppRouteModal>
    </RegistryProvider>,
    { router: "/settings/storage" },
  );
  const settings = page.getByRole("dialog", { name: "Settings" });
  const input = page.getByLabelText(`${rule} in days`);
  await userEvent.fill(input, "5");

  for (const composition of [
    { isComposing: true, keyCode: 27 },
    { isComposing: false, keyCode: 229 },
  ]) {
    await act(() =>
      input.element().dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          ...composition,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    await expect.element(settings).toHaveAttribute("data-open");
    await expect.element(input).toHaveValue("5");
  }
  expect(state.update).not.toHaveBeenCalled();
});

it("saves a stepped first age only once it is committed", async () => {
  setup();
  await using screen = await render(panel());
  await userEvent.click(ruleSwitch(screen));
  await userEvent.click(screen.getByRole("button", { name: `Increase ${rule}` }));
  await userEvent.keyboard("{ArrowUp}");
  await expect.element(daysInput(screen)).toHaveValue("10");
  expect(state.update).not.toHaveBeenCalled();
  await userEvent.keyboard("{Enter}");
  expect(saves()).toEqual([{ browserArtifactsAfterDays: 10 }]);
});

it("trims thread history only on the machines picked in the settings scope", async () => {
  setup();
  state.threadHistoryTrim = true;
  state.settings = {
    ...state.settings,
    storageCleanup: { ...state.settings.storageCleanup, threadHistoryAfterDays: 30 },
  };
  state.targets = ["env-a", "env-b"].map((environmentId) => ({
    environmentId,
    settings: state.settings,
  }));
  state.selected = ["env-a"];
  state.run.mockResolvedValue({
    _tag: "Success",
    value: { dryRun: true, afterDays: 30, threadCount: 2, itemCount: 5, estimatedBytes: 1024 },
  });
  await using screen = await render(panel());
  const trimNow = Array.from(screen.container.querySelectorAll("button")).find(
    (button) => button.textContent === "Trim now",
  )!;
  await act(async () => trimNow.click());

  expect(state.run.mock.calls.map(([input]) => input.environmentId)).toEqual(["env-a"]);
});

it("shows an error, not the trimming toast, when the server says trimming was turned off", async () => {
  setup();
  state.threadHistoryTrim = true;
  state.settings = {
    ...state.settings,
    storageCleanup: { ...state.settings.storageCleanup, threadHistoryAfterDays: 30 },
  };
  state.targets = [{ environmentId: "env-a", settings: state.settings }];
  state.run
    .mockResolvedValueOnce({
      _tag: "Success",
      value: { dryRun: true, afterDays: 30, threadCount: 2, itemCount: 5, estimatedBytes: 1024 },
    })
    .mockResolvedValueOnce({
      _tag: "Failure",
      cause: Cause.fail(new ThreadHistoryTrimDisabledError()),
    });
  vi.mocked(toastManager.add).mockClear();
  await using screen = await render(panel());
  const clickButton = (label: string) =>
    act(async () =>
      Array.from(document.querySelectorAll("button"))
        .find((button) => button.textContent === label)!
        .click(),
    );
  await clickButton("Trim now");
  await clickButton("Trim threads");

  expect(screen.container).toBeTruthy();
  const toasts = vi.mocked(toastManager.add).mock.calls.map(([toast]) => toast);
  expect(toasts).toHaveLength(1);
  expect(toasts[0]).toMatchObject({
    type: "error",
    description: "Thread history trimming is turned off.",
  });
});

it("keeps the thread history switch usable when a selected machine is offline", async () => {
  setup();
  state.threadHistoryTrim = true;
  state.offline = ["env-b"];
  await using screen = await render(panel());

  await expect.element(screen.getByRole("switch", { name: "Trim old threads" })).not.toBeDisabled();
});

it("lets someone without maintenance access turn thread history trimming off, not on", async () => {
  setup();
  state.threadHistoryTrim = true;
  state.maintainDenied = true;
  state.settings = {
    ...state.settings,
    storageCleanup: { ...state.settings.storageCleanup, threadHistoryAfterDays: 30 },
  };
  state.targets = ["env-a", "env-b"].map((environmentId) => ({
    environmentId,
    settings: state.settings,
  }));
  await using screen = await render(panel());
  const trimSwitch = screen.getByRole("switch", { name: "Trim old threads" });

  await expect.element(trimSwitch).not.toBeDisabled();
  await expect.element(screen.getByLabelText("Trim old threads in days")).toBeDisabled();
  await userEvent.click(trimSwitch);
  expect(saves()).toEqual([{ threadHistoryAfterDays: null }]);
});

it("shows thread history when only some selected machines support it", async () => {
  setup();
  state.threadHistoryTrim = true;
  state.threadHistoryTrimOn = ["env-a"];
  await using screen = await render(panel());

  await expect.element(screen.getByRole("switch", { name: "Trim old threads" })).toBeVisible();
});

it("sends neither the status subscription nor the setting to a machine that lacks thread history", async () => {
  setup();
  state.threadHistoryTrim = true;
  state.threadHistoryTrimOn = ["env-x"];
  state.statusSubscriptions = [];
  state.settings = {
    ...state.settings,
    storageCleanup: { ...state.settings.storageCleanup, threadHistoryAfterDays: 30 },
  };
  state.targets = ["env-x", "env-y"].map((environmentId) => ({
    environmentId,
    settings: state.settings,
  }));
  await using screen = await render(panel());

  await userEvent.click(screen.getByRole("switch", { name: "Trim old threads" }));

  expect(state.statusSubscriptions).toEqual(["env-x"]);
  expect([...(state.update.mock.calls[0]?.[1]?.onlyEnvironmentIds ?? [])]).toEqual(["env-x"]);
});
