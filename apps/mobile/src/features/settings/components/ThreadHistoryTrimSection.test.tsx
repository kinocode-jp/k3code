import {
  DEFAULT_SERVER_SETTINGS,
  ThreadHistoryTrimDisabledError,
  type ThreadHistoryTrimReport,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { act, createRef, useImperativeHandle } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { trimTargets, useThreadHistoryTrim } from "./useThreadHistoryTrim";
import type { SettingsTarget } from "../settings-environment-filter";

const mocks = {
  preview: vi.fn(),
  trim: vi.fn(),
  writeSettings: vi.fn(),
  alert: vi.fn(),
  confirm: vi.fn(),
  withoutMaintain: false,
  maintainOnly: null as string | null,
};
type Targets = readonly SettingsTarget[];
function target(options: { days: number | null; capable?: boolean; id?: string }) {
  return {
    environmentId: options.id ?? "local",
    label: options.id ?? "Local",
    serverConfig: {
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        storageCleanup: {
          ...DEFAULT_SERVER_SETTINGS.storageCleanup,
          threadHistoryAfterDays: options.days,
        },
      },
      environment: {
        capabilities: options.capable === false ? {} : { threadHistoryTrim: true },
      },
    },
  } as unknown as Targets[number];
}

const report = (threadCount: number): ThreadHistoryTrimReport => ({
  dryRun: true,
  afterDays: 30,
  threadCount,
  itemCount: threadCount * 10,
  estimatedBytes: 2048,
});

// The server only queues the pass, so a real trim answers with zeros.
const zeroReport: ThreadHistoryTrimReport = {
  ...report(0),
  dryRun: false,
  estimatedBytes: 0,
};

let root: Root;
type Controls = ReturnType<typeof useThreadHistoryTrim>;
const controls = createRef<{ value: Controls }>();
function Harness({ targets }: { targets: Targets }) {
  const supported = trimTargets(targets);
  const ids = supported.map((t) => t.environmentId);
  const result = useThreadHistoryTrim({
    supported,
    writers: new Set(ids),
    maintainers: new Set(
      ids.filter(
        (id) => !mocks.withoutMaintain && (!mocks.maintainOnly || mocks.maintainOnly === id),
      ),
    ),
    writeSettings: mocks.writeSettings,
    dialog: mocks,
    preview: mocks.preview,
    trim: mocks.trim,
  });
  useImperativeHandle(controls, () => ({ value: result }));
  return null;
}
const render = (...targets: Targets) => act(() => root.render(<Harness targets={targets} />));

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  root = createRoot(document.createElement("div"));
  mocks.withoutMaintain = false;
  mocks.maintainOnly = null;
  for (const mock of [mocks.preview, mocks.trim, mocks.writeSettings, mocks.alert, mocks.confirm]) {
    mock.mockReset();
  }
  mocks.writeSettings.mockResolvedValue(undefined);
});

afterEach(() => {
  act(() => root.unmount());
});

describe("ThreadHistoryTrimSection", () => {
  it("renders nothing for a server that cannot trim thread history", () => {
    render(target({ days: null, capable: false }));
    expect(controls.current!.value).toBeNull();
  });

  it("turns trimming on at 30 days, changes the days, and turns it off again", () => {
    render(target({ days: null }));
    expect(controls.current!.value!.days).toBeNull();

    act(() => controls.current!.value!.toggle(true));
    expect(mocks.writeSettings).toHaveBeenLastCalledWith(expect.anything(), [
      { environmentId: "local", patch: { storageCleanup: { threadHistoryAfterDays: 30 } } },
    ]);

    render(target({ days: 30 }));
    expect(controls.current!.value!.days).toBe(30);
    act(() => controls.current!.value!.saveDays(31));
    expect(mocks.writeSettings).toHaveBeenLastCalledWith(expect.anything(), [
      { environmentId: "local", patch: { storageCleanup: { threadHistoryAfterDays: 31 } } },
    ]);

    act(() => controls.current!.value!.toggle(false));
    expect(mocks.writeSettings).toHaveBeenLastCalledWith(expect.anything(), [
      { environmentId: "local", patch: { storageCleanup: { threadHistoryAfterDays: null } } },
    ]);
  });

  it("cannot trim now while the days are unset", () => {
    render(target({ days: null }));
    expect(controls.current!.value!.canRun).toBe(false);

    render(target({ days: 30 }));
    expect(controls.current!.value!.canRun).toBe(true);
  });

  it("shows what qualifies and trims only after confirmation", async () => {
    mocks.preview.mockResolvedValue({ _tag: "Success", value: report(3) });
    mocks.trim.mockResolvedValue({ _tag: "Success", value: zeroReport });
    render(target({ days: 30 }));

    await act(async () => controls.current!.value!.checkTrim());
    expect(mocks.preview).toHaveBeenCalledWith({ environmentId: "local", input: {} });
    expect(mocks.trim).not.toHaveBeenCalled();
    expect(mocks.confirm).toHaveBeenCalledOnce();
    expect(mocks.confirm.mock.calls[0]![0]).toMatchObject({
      title: "Trim old threads?",
      destructive: true,
    });
    expect(mocks.confirm.mock.calls[0]![0].message).toContain("3 unused threads");

    await act(async () => mocks.confirm.mock.calls[0]![0].onConfirm());
    expect(mocks.trim).toHaveBeenCalledWith({ environmentId: "local", input: {} });
  });

  it("reports the previewed count and size even though the server returns zero", async () => {
    mocks.preview.mockResolvedValue({ _tag: "Success", value: report(3) });
    mocks.trim.mockResolvedValue({ _tag: "Success", value: zeroReport });
    render(target({ days: 30 }));

    await act(async () => controls.current!.value!.checkTrim());
    await act(async () => mocks.confirm.mock.calls[0]![0].onConfirm());
    expect(mocks.alert).toHaveBeenCalledWith(
      "Trimming 3 threads",
      expect.stringContaining("2.0 KB"),
    );
  });

  it("says trimming is off, not that it started, when the server refuses the trim", async () => {
    mocks.preview.mockResolvedValue({ _tag: "Success", value: report(3) });
    mocks.trim.mockResolvedValue({
      _tag: "Failure",
      cause: Cause.fail(new ThreadHistoryTrimDisabledError()),
    });
    render(target({ days: 30 }));

    await act(async () => controls.current!.value!.checkTrim());
    await act(async () => mocks.confirm.mock.calls[0]![0].onConfirm());
    expect(mocks.alert).toHaveBeenCalledOnce();
    expect(mocks.alert).toHaveBeenCalledWith(
      expect.stringContaining("Could not trim threads"),
      "Thread history trimming is turned off.",
    );
  });

  it("trims the environments with maintenance access when others lack it", async () => {
    mocks.maintainOnly = "a";
    mocks.preview.mockResolvedValue({ _tag: "Success", value: report(2) });
    mocks.trim.mockResolvedValue({ _tag: "Success", value: zeroReport });
    render(target({ days: 30, id: "a" }), target({ days: 30, id: "b" }));

    expect(controls.current!.value!.canRun).toBe(true);
    await act(async () => controls.current!.value!.checkTrim());
    expect(mocks.preview).toHaveBeenCalledTimes(1);
    expect(mocks.preview).toHaveBeenCalledWith({ environmentId: "a", input: {} });
    await act(async () => mocks.confirm.mock.calls[0]![0].onConfirm());
    expect(mocks.trim).toHaveBeenCalledTimes(1);
    expect(controls.current!.value!.footer).toContain("needs maintenance access");
  });

  it("says so, without asking to confirm, when nothing qualifies", async () => {
    mocks.preview.mockResolvedValue({ _tag: "Success", value: report(0) });
    render(target({ days: 30 }));

    await act(async () => controls.current!.value!.checkTrim());
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.alert).toHaveBeenCalledWith(
      "Nothing to trim",
      "No threads have gone unused long enough yet.",
    );
  });

  it("can only turn trimming off without maintenance access", () => {
    mocks.withoutMaintain = true;
    render(target({ days: 30 }));

    expect(controls.current!.value!.canToggle).toBe(true);
    expect(controls.current!.value!.canChange).toBe(false);
    expect(controls.current!.value!.canRun).toBe(false);
    expect(controls.current!.value!.footer).toContain("needs maintenance access");

    act(() => controls.current!.value!.toggle(false));
    expect(mocks.writeSettings).toHaveBeenLastCalledWith(expect.anything(), [
      { environmentId: "local", patch: { storageCleanup: { threadHistoryAfterDays: null } } },
    ]);
  });

  it("cannot turn trimming on without maintenance access", () => {
    mocks.withoutMaintain = true;
    render(target({ days: null }));

    expect(controls.current!.value!.canToggle).toBe(false);
  });
});
