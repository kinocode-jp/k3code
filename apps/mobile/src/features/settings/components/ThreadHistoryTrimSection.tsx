import { useAtomValue } from "@effect/atom-react";
import { describeThreadHistoryTrimSchedule } from "@t3tools/client-runtime/state/threadHistoryTrim";
import {
  AuthEnvironmentMaintainScope,
  AuthSettingsWriteScope,
  type EnvironmentId,
} from "@t3tools/contracts";
import { Atom, AsyncResult } from "effect/reactivity";
import { useGT, useMessages, plural, part } from "gt-react-native";
import { useMemo } from "react";
import { View } from "react-native";

import * as Dialog from "../../../components/ui/Dialog";
import { ListActionRow as SettingsActionRow } from "../../../components/ui/ListActionRow";
import { NumberField } from "../../../components/ui/NumberField";
import { AppText as Text } from "../../../components/ui/AppText";
import { useNowMinuteMs } from "../../../lib/clock";
import { useThreadHistoryTrim, trimTargets, trimDaysOf } from "./useThreadHistoryTrim";
import { serverEnvironment } from "../../../state/server";
import { useEnvironmentsWithScope } from "../../../state/session";
import { useAtomCommand } from "../../../state/use-atom-command";
import type { SettingsTarget } from "../settings-environment-filter";
import { useSettingsWriter } from "../useSettingsWriter";
import { SettingsSection } from "./SettingsSection";
import { SettingsSwitchRow } from "./SettingsSwitchRow";

const MIN_DAYS = 1;
const MAX_DAYS = 3650;

const formatTrimDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });

// Turns thread history trimming on and off, and trims now after showing what qualifies.
// The server only offers it from versions that trim; only an environment's maintainers change it.
export function ThreadHistoryTrimSection({
  targets,
}: {
  readonly targets: readonly SettingsTarget[];
}) {
  const gt = useGT();
  const resolve = useMessages();
  const preview = useAtomCommand(serverEnvironment.previewThreadHistoryTrim, {
    label: "thread history trim preview",
    reportFailure: false,
  });
  const trim = useAtomCommand(serverEnvironment.trimThreadHistory, {
    label: "thread history trim",
    reportFailure: false,
  });
  const writeSettings = useSettingsWriter();
  const nowMs = useNowMinuteMs();
  const supported = trimTargets(targets);
  const maintainers = useEnvironmentsWithScope(supported, AuthEnvironmentMaintainScope);
  const writers = useEnvironmentsWithScope(supported, AuthSettingsWriteScope);
  const supportedKey = supported.map((target) => target.environmentId).join("\n");
  const statusesAtom = useMemo(
    () =>
      Atom.make((get) =>
        supportedKey === ""
          ? []
          : (supportedKey.split("\n") as EnvironmentId[]).map((environmentId) =>
              get(serverEnvironment.threadHistoryTrim({ environmentId, input: {} })),
            ),
      ),
    [supportedKey],
  );
  const statuses = useAtomValue(statusesAtom);

  const controls = useThreadHistoryTrim({
    supported,
    maintainers,
    writers,
    preview,
    trim,
    writeSettings,
    dialog: Dialog,
  });
  if (!controls) return null;
  const { days, canChange, pending, saveDays, checkTrim } = controls;
  const schedule = supported.flatMap((target, index) => {
    const status = statuses[index];
    if (trimDaysOf(target) === null || status === undefined || !AsyncResult.isSuccess(status)) {
      return [];
    }
    const text = describeThreadHistoryTrimSchedule({
      status: status.value,
      nowMs,
      formatDate: formatTrimDate,
      resolve,
    });
    return [supported.length > 1 ? `${target.label}: ${text}` : text];
  });

  return (
    <SettingsSection title={gt`Thread history`} footer={controls.footer}>
      <SettingsSwitchRow
        icon="clock"
        label={gt`Trim old threads`}
        subtitle={gt`After this many days without use, a thread's finished tool output and reasoning are deleted to save space. Messages, plans, file changes and attachments stay, and you can still search and continue the thread. Running, pinned and snoozed threads and threads with an open pull request are skipped.`}
        value={days === "mixed" ? null : days !== null}
        disabled={!controls.canToggle}
        onValueChange={controls.toggle}
      />
      {typeof days === "number" ? (
        <View className="flex-row items-center gap-4 border-t border-border-subtle px-4 py-4 android:min-h-14 android:py-3">
          <View className="w-[22px] android:w-6" />
          <Text className="flex-1 text-foreground text-lg android:text-base">
            {gt`Days without use`}
          </Text>
          <NumberField
            value={days}
            min={MIN_DAYS}
            max={MAX_DAYS}
            disabled={!canChange}
            label={gt`Days without use`}
            formatValue={(value) =>
              gt`${plural({ count: value }, { one: part`${{ count: value }} day`, other: part`${{ count: value }} days` })}`
            }
            onValueChange={saveDays}
          />
        </View>
      ) : null}
      <View className="border-t border-border-subtle">
        <SettingsActionRow
          icon="trash"
          label={
            pending === "preview"
              ? gt`Checking…`
              : pending === "trim"
                ? gt`Trimming…`
                : gt`Trim now`
          }
          description={[
            gt`Shows how many threads qualify, then deletes their old output once you confirm.`,
            ...schedule,
          ].join("\n")}
          disabled={!controls.canRun}
          loading={pending !== null}
          onPress={() => void checkTrim()}
        />
      </View>
    </SettingsSection>
  );
}
