import {
  isThreadHistoryTrimDisabled,
  planThreadHistoryAfterDaysWrites,
  sumThreadHistoryTrimReports,
  uniformThreadHistoryAfterDays,
} from "@t3tools/client-runtime/state/threadHistoryTrim";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import {
  SUGGESTED_THREAD_HISTORY_AFTER_DAYS,
  type EnvironmentId,
  type ThreadHistoryTrimReport,
} from "@t3tools/contracts";
import { formatBytes } from "@t3tools/shared/formatBytes";
import { useGT, plural, part } from "gt-react-native";
import { useState } from "react";
import type * as Dialog from "../../../components/ui/Dialog";
import type { SettingsTarget } from "../settings-environment-filter";
import { managedSettingReason, resolveMobileSettingsTargets } from "../settings-scoped-server";
import type { useSettingsWriter } from "../useSettingsWriter";

export const trimTargets = (targets: readonly SettingsTarget[]) =>
  targets.filter(
    (target) => target.serverConfig.environment.capabilities.threadHistoryTrim === true,
  );

type TrimCommand = (input: {
  environmentId: EnvironmentId;
  input: Record<string, never>;
}) => Promise<AtomCommandResult<ThreadHistoryTrimReport, unknown>>;

export function useThreadHistoryTrim({
  supported,
  maintainers,
  writers,
  preview,
  trim,
  writeSettings,
  dialog,
}: {
  readonly supported: readonly SettingsTarget[];
  readonly maintainers: ReadonlySet<EnvironmentId>;
  readonly writers: ReadonlySet<EnvironmentId>;
  readonly preview: TrimCommand;
  readonly trim: TrimCommand;
  readonly writeSettings: ReturnType<typeof useSettingsWriter>;
  readonly dialog: Pick<typeof Dialog, "alert" | "confirm">;
}) {
  const gt = useGT();
  const [pending, setPending] = useState<"preview" | "trim" | null>(null);

  if (supported.length === 0) return null;

  const scoped = resolveMobileSettingsTargets(supported, null);
  const canMaintain = supported.every((target) => maintainers.has(target.environmentId));
  const canWrite = supported.every((target) => writers.has(target.environmentId));
  const managed = managedSettingReason(scoped, ["storageCleanup.threadHistoryAfterDays"]);
  const days = uniformThreadHistoryAfterDays(supported.map(trimDaysOf));
  const editable = canWrite && managed === undefined && pending === null;
  // Turning trimming off deletes nothing, so settings write is enough; turning it on or changing
  // the days needs maintenance access.
  const canTurnOff = editable && days !== null;
  const canChange = editable && canMaintain;
  const runnable = supported.filter(
    (target) => maintainers.has(target.environmentId) && trimDaysOf(target) !== null,
  );

  const saveDays = (next: number | null) => {
    void writeSettings(
      scoped,
      planThreadHistoryAfterDaysWrites(
        supported.map((target) => target.environmentId),
        next,
      ),
    );
  };

  const runOn = async (
    command: typeof trim,
    list: readonly SettingsTarget[],
    failureTitle: (label: string) => string,
  ) => {
    const results = await Promise.all(
      list.map(async (target) => {
        const result = await command({ environmentId: target.environmentId, input: {} });
        if (result._tag === "Success") return { target, report: result.value };
        if (!isAtomCommandInterrupted(result)) {
          const failure = squashAtomCommandFailure(result);
          dialog.alert(
            failureTitle(target.label),
            isThreadHistoryTrimDisabled(failure)
              ? gt`Thread history trimming is turned off.`
              : String(failure),
          );
        }
        return null;
      }),
    );
    return results.filter((result) => result !== null);
  };

  const confirmTrim = async (
    confirming: ReadonlyArray<{
      readonly target: SettingsTarget;
      readonly report: ThreadHistoryTrimReport;
    }>,
  ) => {
    setPending("trim");
    const results = await runOn(
      trim,
      confirming.filter(({ report }) => report.threadCount > 0).map(({ target }) => target),
      (label) => gt`Could not trim threads on ${{ label }}`,
    ).finally(() => setPending(null));
    if (results.length === 0) return;
    // The server queues the pass without estimating again, so the size is the preview's.
    const { threadCount, estimatedBytes } = sumThreadHistoryTrimReports(
      confirming
        .filter(({ target }) =>
          results.some((result) => result.target.environmentId === target.environmentId),
        )
        .map(({ report }) => report),
    );
    dialog.alert(
      gt`${plural({ count: threadCount }, { one: part`Trimming ${{ count: threadCount }} thread`, other: part`Trimming ${{ count: threadCount }} threads` })}`,
      gt`About ${{ size: formatBytes(estimatedBytes) }} of tool output and reasoning is being removed.`,
    );
  };

  const checkTrim = async () => {
    setPending("preview");
    const results = await runOn(
      preview,
      runnable,
      (label) => gt`Could not check old threads on ${{ label }}`,
    ).finally(() => setPending(null));
    if (results.length === 0) return;
    const { threadCount, estimatedBytes } = sumThreadHistoryTrimReports(
      results.map(({ report }) => report),
    );
    if (threadCount === 0) {
      dialog.alert(gt`Nothing to trim`, gt`No threads have gone unused long enough yet.`);
      return;
    }
    dialog.confirm({
      title: gt`Trim old threads?`,
      message: gt`${plural({ count: threadCount }, { one: part`Delete tool output and reasoning from ${{ count: threadCount }} unused thread, about ${{ size: formatBytes(estimatedBytes) }}? Messages, plans, file changes and attachments are kept. This can't be undone.`, other: part`Delete tool output and reasoning from ${{ count: threadCount }} unused threads, about ${{ size: formatBytes(estimatedBytes) }}? Messages, plans, file changes and attachments are kept. This can't be undone.` })}`,
      confirmText: gt`Trim threads`,
      destructive: true,
      onConfirm: () => void confirmTrim(results),
    });
  };

  return {
    days,
    canChange,
    canToggle: canChange || canTurnOff,
    pending,
    saveDays,
    checkTrim,
    canRun: pending === null && runnable.length > 0,
    footer: !canMaintain
      ? gt`Changing thread history trimming needs maintenance access to this environment.`
      : managed,
    toggle: (on: boolean) => {
      if (!on && canTurnOff) saveDays(null);
      else if (on && canChange) saveDays(SUGGESTED_THREAD_HISTORY_AFTER_DAYS);
    },
  };
}

export function trimDaysOf(target: SettingsTarget) {
  return target.serverConfig.settings.storageCleanup.threadHistoryAfterDays;
}
