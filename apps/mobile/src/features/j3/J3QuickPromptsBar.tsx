import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { mobilePreferencesAtom } from "../../state/preferences";
import {
  resolveVisibleQuickPrompts,
  type QuickPromptItem,
  type SelectedModelUsageSummary,
} from "./quickPrompts";

export function J3QuickPromptsBar(props: {
  readonly visible: boolean;
  readonly disabled: boolean;
  readonly onSelectPrompt: (prompt: string) => void;
  readonly usageSummary?: SelectedModelUsageSummary | null;
  readonly onPressUsageLimits?: () => void;
  readonly onOpenSettings?: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [collapsed, setCollapsed] = useState(false);
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const preferences = AsyncResult.isSuccess(preferencesResult)
    ? preferencesResult.value
    : undefined;

  if (!props.visible) return null;

  const quickPromptsEnabled = preferences?.quickPromptsEnabled !== false;
  const presets = resolveVisibleQuickPrompts(quickPromptsEnabled, preferences?.quickPrompts, m);
  const hasPrompts = quickPromptsEnabled && presets.length > 0;
  const usageSummary = props.usageSummary ?? null;

  if (!hasPrompts && !usageSummary) return null;

  const handlePress = (preset: QuickPromptItem) => {
    if (props.disabled) return;
    void Haptics.selectionAsync();
    props.onSelectPrompt(preset.prompt);
  };

  const usagePill = usageSummary ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`${{ label: usageSummary.windowLabel }}: ${{ percent: usageSummary.remainingPercent }}% left`}
      disabled={props.disabled || !props.onPressUsageLimits}
      onPress={() => {
        if (!props.onPressUsageLimits) return;
        void Haptics.selectionAsync();
        props.onPressUsageLimits();
      }}
      className={cn(
        "shrink-0 flex-row items-center gap-1 rounded-full border px-2.5 py-1 active:opacity-75",
        usageSummary.tone === "critical"
          ? "border-danger-border bg-danger"
          : usageSummary.tone === "low"
            ? "border-warning-border bg-warning"
            : "border-border-subtle bg-card/95",
      )}
    >
      <SymbolView
        name="chart.bar.xaxis"
        size={12}
        tintColorClassName={
          usageSummary.tone === "critical"
            ? "accent-danger-foreground"
            : usageSummary.tone === "low"
              ? "accent-warning-foreground"
              : "accent-foreground-muted"
        }
        type="monochrome"
      />
      <Text
        className={cn(
          "text-xs font-t3-medium tabular-nums",
          usageSummary.tone === "critical"
            ? "text-danger-foreground"
            : usageSummary.tone === "low"
              ? "text-warning-foreground"
              : "text-foreground",
        )}
        numberOfLines={1}
      >
        {gt`${{ percent: usageSummary.remainingPercent }}% left`}
      </Text>
    </Pressable>
  ) : null;

  if (!hasPrompts) {
    return <View className="mb-1.5 flex-row items-center justify-end px-1">{usagePill}</View>;
  }

  if (collapsed) {
    return (
      <View className="mb-1.5 flex-row items-center justify-between gap-2 px-1">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Show quick prompts`}
          onPress={() => setCollapsed(false)}
          className="flex-row items-center gap-1 rounded-full border border-border-subtle bg-card/90 px-2.5 py-1"
        >
          <SymbolView
            name="bolt.circle"
            size={12}
            tintColorClassName="accent-foreground-muted"
            type="monochrome"
          />
          <Text className="text-xs font-t3-medium text-foreground-muted">{gt`Quick prompts`}</Text>
        </Pressable>
        {usagePill}
      </View>
    );
  }

  return (
    <View className="mb-1.5 flex-row items-center gap-1.5">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Hide quick prompts`}
        onPress={() => setCollapsed(true)}
        className="size-7 shrink-0 items-center justify-center rounded-full border border-border-subtle bg-card/90"
      >
        <SymbolView
          name="bolt.circle"
          size={13}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
      </Pressable>
      <ScrollView
        horizontal
        keyboardShouldPersistTaps="handled"
        showsHorizontalScrollIndicator={false}
        className="min-w-0 flex-1"
        contentContainerStyle={{ gap: 6, paddingRight: 8 }}
      >
        {presets.map((preset) => (
          <Pressable
            key={preset.id}
            accessibilityRole="button"
            accessibilityLabel={preset.label}
            disabled={props.disabled}
            onPress={() => handlePress(preset)}
            className="flex-row items-center gap-1.5 rounded-full border border-border-subtle bg-card/95 px-2.5 py-1 active:opacity-75"
          >
            <SymbolView
              name={preset.icon}
              size={12}
              tintColorClassName="accent-foreground-muted"
              type="monochrome"
            />
            <Text className="text-xs font-t3-medium text-foreground" numberOfLines={1}>
              {preset.label}
            </Text>
          </Pressable>
        ))}
        {props.onOpenSettings ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Customize quick prompts`}
            disabled={props.disabled}
            onPress={props.onOpenSettings}
            className="size-7 items-center justify-center rounded-full border border-border-subtle bg-card/90 active:opacity-75"
          >
            <SymbolView
              name="slider.horizontal.3"
              size={12}
              tintColorClassName="accent-foreground-muted"
              type="monochrome"
            />
          </Pressable>
        ) : null}
      </ScrollView>
      {usagePill}
    </View>
  );
}
