import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useNavigation } from "@react-navigation/native";
import { AsyncResult } from "effect/reactivity";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { environmentServerConfigsAtom } from "../../state/server";
import { mobilePreferencesAtom } from "../../state/preferences";
import { openSettings } from "../settings/settings-navigation";
import { summarizeJ3Operations } from "./j3OpsSummary";

interface SummaryProps {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly compact?: boolean;
}

export function J3OpsSummaryBanner(props: SummaryProps) {
  const preferences = useAtomValue(mobilePreferencesAtom);
  if (!AsyncResult.isSuccess(preferences) || preferences.value.chatStatusSummaryEnabled !== true) {
    return null;
  }
  return <VisibleSummary {...props} />;
}

function VisibleSummary(props: SummaryProps) {
  const navigation = useNavigation();
  const gt = useGT();
  const serverConfigsByEnvironment = useAtomValue(environmentServerConfigsAtom);

  const summary = summarizeJ3Operations({
    threads: props.threads,
    serverConfigsByEnvironment,
    selectedEnvironmentId: props.selectedEnvironmentId,
  });

  if (summary.environmentCount === 0) {
    return null;
  }

  const hasActivity =
    summary.workingCount > 0 || summary.attentionCount > 0 || summary.failedCount > 0;

  if (!hasActivity) return null;
  return (
    <View className={cn("pb-2", props.compact ? "px-2" : "px-4")}>
      <Pressable
        accessibilityRole="button"
        accessibilityHint={gt`Long press to open sidebar settings`}
        onLongPress={() => openSettings(navigation, "SettingsOrganization")}
        onAccessibilityTap={() => openSettings(navigation, "SettingsOrganization")}
        className="min-h-[44px] flex-row flex-wrap items-center justify-between gap-2 rounded-2xl border border-border-subtle bg-card px-3 py-2 active:opacity-70"
      >
        <View className="flex-row flex-wrap items-center gap-2.5">
          {summary.workingCount > 0 ? (
            <View className="flex-row items-center gap-1">
              <SymbolView
                name="bolt.circle"
                size={13}
                tintColorClassName="accent-foreground"
                type="monochrome"
              />
              <Text className="text-xs font-t3-medium text-foreground">
                {gt`Working ${{ count: summary.workingCount }}`}
              </Text>
            </View>
          ) : null}

          {summary.attentionCount > 0 ? (
            <View className="flex-row items-center gap-1">
              <SymbolView
                name="exclamationmark.shield"
                size={13}
                tintColorClassName="accent-warning-foreground"
                type="monochrome"
              />
              <Text className="text-xs font-t3-medium text-warning-foreground">
                {gt`Needs you ${{ count: summary.attentionCount }}`}
              </Text>
            </View>
          ) : null}

          {summary.failedCount > 0 ? (
            <View className="flex-row items-center gap-1">
              <SymbolView
                name="exclamationmark.triangle"
                size={13}
                tintColorClassName="accent-danger-foreground"
                type="monochrome"
              />
              <Text className="text-xs font-t3-medium text-danger-foreground">
                {gt`Failed ${{ count: summary.failedCount }}`}
              </Text>
            </View>
          ) : null}
        </View>
      </Pressable>
    </View>
  );
}
