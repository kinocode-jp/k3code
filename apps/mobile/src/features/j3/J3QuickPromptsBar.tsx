import { useSharedQuickPrompts } from "./useSharedQuickPrompts";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useNavigation } from "@react-navigation/native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { BrowserPreviewButton } from "../browser/browser-preview-button";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { useAtomCommand } from "../../state/use-atom-command";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import type { SelectedModelUsageSummary } from "@t3tools/shared/usageLimits";
import { formatUsageWindowLabel } from "@t3tools/shared/usageLimitsCopy";

import { QuickPromptSheet } from "../settings/QuickPromptSheet";
import { openSettingsTopic } from "../settings/settings-navigation";
import { resolveVisibleQuickPrompts, type QuickPromptItem } from "./quickPrompts";

export function J3QuickPromptsBar(props: {
  readonly visible: boolean;
  readonly showPrompts: boolean;
  readonly disabled: boolean;
  readonly onSelectPrompt: (prompt: string) => void;
  readonly usageSummary?: SelectedModelUsageSummary | null;
  readonly browserPreview?:
    | { readonly count: number; readonly onPress: () => void }
    | null
    | undefined;
  readonly usageLimitsOpen: boolean;
  readonly onPressUsageLimits?: () => void;
  readonly bot?: {
    readonly name: string;
    readonly open: boolean;
    readonly onPress: (() => void) | undefined;
    readonly onLongPress: () => void;
  } | null;
  readonly onOpenSettings?: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const [editing, setEditing] = useState<QuickPromptItem | null>(null);
  const [options, setOptions] = useState(false);
  const { entries } = useSharedQuickPrompts();
  const save = useAtomCommand(saveMobilePreferences);
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const preferences = AsyncResult.isSuccess(preferencesResult)
    ? preferencesResult.value
    : undefined;
  const collapsed = preferences?.quickPromptsCollapsed !== false;
  const setCollapsed = (next: boolean) => {
    void save({ quickPromptsCollapsed: next });
  };

  if (!props.visible && !props.browserPreview && !props.bot) return null;

  const quickPromptsEnabled =
    props.visible && props.showPrompts && preferences?.quickPromptsEnabled !== false;
  const presets = resolveVisibleQuickPrompts(quickPromptsEnabled, entries, m);
  const hasPrompts = quickPromptsEnabled && presets.length > 0;
  const usageSummary = props.visible ? props.usageSummary : null;
  const tabs = props.browserPreview ? (
    <BrowserPreviewButton {...props.browserPreview} inComposer />
  ) : null;

  if (!hasPrompts && !usageSummary && !tabs && !props.bot) return null;

  const handlePress = (preset: QuickPromptItem) => {
    if (props.disabled) return;
    void Haptics.selectionAsync();
    props.onSelectPrompt(preset.prompt);
  };

  const usagePill = usageSummary ? (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: props.usageLimitsOpen }}
      accessibilityLabel={gt`${{
        label: formatUsageWindowLabel(
          {
            id: usageSummary.windowId,
            label: usageSummary.windowLabel,
            ...(usageSummary.windowDurationMins !== undefined
              ? { windowDurationMins: usageSummary.windowDurationMins }
              : {}),
          },
          m,
        ),
      }}: ${{ percent: usageSummary.remainingPercent }}% left`}
      disabled={props.disabled || !props.onPressUsageLimits}
      onPress={() => {
        if (!props.onPressUsageLimits) return;
        void Haptics.selectionAsync();
        props.onPressUsageLimits();
      }}
      className="shrink-0 justify-center active:opacity-75"
      style={{ minHeight: 48 }}
    >
      <View
        className={cn(
          "flex-row items-center gap-1 rounded-full border px-2.5 py-1",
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
          {usageSummary.remainingPercent}%
        </Text>
      </View>
    </Pressable>
  ) : null;

  const bot = props.bot;
  const botPill = bot ? (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: bot.open }}
      accessibilityLabel={gt`Bot: ${{ name: bot.name }}`}
      accessibilityHint={gt`Long press for bot settings`}
      onPress={() => {
        void Haptics.selectionAsync();
        // 説明パネルを出せない画面では、タップでも設定を開く。
        (bot.onPress ?? bot.onLongPress)();
      }}
      onLongPress={() => {
        void Haptics.selectionAsync();
        bot.onLongPress();
      }}
      className="shrink justify-center active:opacity-75"
      style={{ minHeight: 48, maxWidth: 140 }}
    >
      <View
        className={cn(
          "flex-row items-center gap-1 rounded-full border px-2.5 py-1",
          bot.open ? "border-primary bg-card" : "border-border-subtle bg-card/95",
        )}
      >
        <SymbolView name="robot" size={12} tintColorClassName="accent-primary" type="monochrome" />
        <Text className="shrink text-xs font-t3-medium text-foreground" numberOfLines={1}>
          {bot.name}
        </Text>
      </View>
    </Pressable>
  ) : null;

  // バッジの押せる高さ（48pt）を行の高さにして、チップとバッジを同じ中心線にそろえる。
  const rowStyle = usagePill || botPill ? { minHeight: 48, marginBottom: 1 } : undefined;

  if (!hasPrompts) {
    return (
      <View className="mb-1.5 flex-row items-center gap-2" style={rowStyle}>
        {botPill}
        <View className="flex-1" />
        {tabs}
        {usagePill}
      </View>
    );
  }

  return (
    <View className="mb-1.5 flex-row items-center gap-1.5" style={rowStyle}>
      {botPill}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: !collapsed }}
        accessibilityLabel={collapsed ? gt`Show quick prompts` : gt`Hide quick prompts`}
        onPress={() => (options ? setOptions(false) : setCollapsed(!collapsed))}
        onLongPress={() => {
          void Haptics.selectionAsync();
          setOptions(!options);
        }}
        hitSlop={6}
        className="size-7 shrink-0 items-center justify-center rounded-full border border-border-subtle bg-card/90"
      >
        <SymbolView
          name="bolt.circle"
          size={16}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
      </Pressable>
      {options ? (
        <View className="min-w-0 flex-1 flex-row items-center gap-2">
          <Text className="shrink text-xs font-t3-medium text-foreground">{gt`Show quick prompts`}</Text>
          <ThemedSwitch
            accessibilityLabel={gt`Show quick prompts`}
            value={quickPromptsEnabled}
            onValueChange={(value) => {
              setOptions(false);
              void save({
                quickPromptsEnabled: value,
                ...(value ? {} : { quickPromptsCollapsed: true }),
              });
            }}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Suggest next prompt`}
            onPress={() => {
              setOptions(false);
              openSettingsTopic(navigation, "suggestions");
            }}
            hitSlop={6}
            className="ml-auto flex-row items-center gap-1 rounded-full border border-border-subtle bg-card/95 px-2.5 py-1 active:opacity-75"
          >
            <SymbolView
              name="text.bubble"
              size={12}
              tintColorClassName="accent-foreground-muted"
              type="monochrome"
            />
            <Text className="text-xs font-t3-medium text-foreground" numberOfLines={1}>
              {gt`Suggest next prompt`}
            </Text>
          </Pressable>
        </View>
      ) : collapsed ? (
        <View className="flex-1" />
      ) : (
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
              onLongPress={() => {
                void Haptics.selectionAsync();
                setEditing(preset);
              }}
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
      )}
      {tabs}
      {usagePill}
      {editing && <QuickPromptSheet initial={editing} onClose={() => setEditing(null)} />}
    </View>
  );
}
