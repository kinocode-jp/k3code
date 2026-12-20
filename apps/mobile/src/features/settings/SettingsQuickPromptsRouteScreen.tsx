import { useSharedQuickPrompts } from "../j3/useSharedQuickPrompts";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Menu } from "../../components/ui/Menu";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { cn } from "../../lib/cn";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  DEFAULT_QUICK_PROMPT_ICON,
  deleteQuickPrompt,
  resolveQuickPrompts,
  setQuickPromptEnabled,
  toStoredQuickPrompts,
  type QuickPromptItem,
} from "../j3/quickPrompts";
import { QuickPromptSheet, type QuickPromptDraft } from "./QuickPromptSheet";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

export function SettingsQuickPromptsRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);

  const preferencesReady = AsyncResult.isSuccess(preferencesResult) && !preferencesResult.waiting;
  const preferences = AsyncResult.isSuccess(preferencesResult)
    ? preferencesResult.value
    : undefined;
  const quickPromptsEnabled = preferences?.quickPromptsEnabled !== false;
  const { entries, savePrompts, environments, environmentId, selectHost } = useSharedQuickPrompts();
  const prompts = resolveQuickPrompts(entries, m);
  const isCustomized = entries !== undefined;

  const [draft, setDraft] = useState<QuickPromptDraft | null>(null);

  const savePromptItems = (nextItems: ReadonlyArray<QuickPromptItem>) => {
    void savePrompts(toStoredQuickPrompts(nextItems));
  };

  const openCreateDraft = () => {
    setDraft({
      isBuiltin: false,
      label: "",
      prompt: "",
      icon: DEFAULT_QUICK_PROMPT_ICON,
    });
  };

  const openEditDraft = (item: QuickPromptItem) => {
    setDraft({
      id: item.id,
      isBuiltin: item.isBuiltin,
      label: item.label,
      prompt: item.prompt,
      icon: item.icon,
    });
  };

  const confirmDelete = (targetId: string, label: string) => {
    Dialog.confirm({
      title: gt`Delete quick prompt?`,
      message: label.trim() || undefined,
      confirmText: gt`Delete`,
      destructive: true,
      onConfirm: () => {
        savePromptItems(deleteQuickPrompt(prompts, targetId));
        setDraft(null);
      },
    });
  };

  const handleRestoreDefaults = () => {
    Dialog.confirm({
      title: gt`Restore default quick prompts?`,
      message: gt`Custom prompts will be removed and built-in prompts will reset to defaults.`,
      confirmText: gt`Restore`,
      destructive: true,
      onConfirm: () => {
        void savePrompts(null);
      },
    });
  };

  return (
    <SettingsScreen title={gt`Quick prompts`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-4 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <SettingsSection
          footer={gt`Show quick prompt chips above the composer when the draft is empty.`}
        >
          <SettingsSwitchRow
            label={gt`Show quick prompts`}
            value={quickPromptsEnabled}
            disabled={!preferencesReady}
            onValueChange={(value) => {
              void savePreferences({ quickPromptsEnabled: value });
            }}
          />
        </SettingsSection>

        {environments.length > 1 && (
          <SettingsSection title={gt`Environment`}>
            {environments.map((host) => (
              <Pressable
                key={host.environmentId}
                accessibilityRole="radio"
                accessibilityState={{ checked: environmentId === host.environmentId }}
                className="flex-row items-center gap-2 px-4 py-3"
                onPress={() => void selectHost(host.environmentId)}
              >
                <Text>
                  {environmentId === host.environmentId ? "✓ " : ""}
                  {host.label}
                </Text>
              </Pressable>
            ))}
          </SettingsSection>
        )}
        <SettingsSection
          title={gt`Prompts`}
          footer={gt`Tap a prompt to edit its title, text, or icon. Use the switch to show or hide it.`}
        >
          {prompts.length === 0 ? (
            <View className="px-4 py-4">
              <Text className="text-sm text-foreground-muted">
                {gt`No quick prompts configured yet.`}
              </Text>
            </View>
          ) : (
            prompts.map((item, index) => (
              <View
                key={item.id}
                className={cn(
                  "flex-row items-center gap-3 px-4 py-3",
                  index > 0 && "border-t border-border-subtle",
                )}
              >
                <Menu
                  actions={[
                    { id: "edit", title: gt`Edit`, image: "pencil" },
                    {
                      id: item.enabled ? "hide" : "show",
                      title: item.enabled
                        ? gt`Hide from the composer`
                        : gt`Show above the composer`,
                      image: item.enabled ? "eye.slash" : "eye",
                    },
                    {
                      id: "delete",
                      title: gt`Delete`,
                      image: "trash",
                      attributes: { destructive: true },
                    },
                  ]}
                  className="min-w-0 flex-1"
                  onPressAction={({ nativeEvent }) => {
                    if (!preferencesReady) return;
                    if (nativeEvent.event === "edit") openEditDraft(item);
                    else if (nativeEvent.event === "delete") confirmDelete(item.id, item.label);
                    else
                      savePromptItems(
                        setQuickPromptEnabled(prompts, item.id, nativeEvent.event === "show"),
                      );
                  }}
                  shouldOpenOnLongPress
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt`Edit ${{ label: item.label }}`}
                    disabled={!preferencesReady}
                    onPress={() => openEditDraft(item)}
                    className="flex-row items-center gap-3 active:opacity-70"
                  >
                    <View className="size-8 shrink-0 items-center justify-center rounded-full bg-subtle">
                      <SymbolView
                        name={item.icon}
                        size={16}
                        tintColorClassName={
                          item.enabled ? "accent-foreground" : "accent-foreground-muted"
                        }
                        type="monochrome"
                      />
                    </View>
                    <View className="min-w-0 flex-1 gap-0.5">
                      <Text
                        textRole="body"
                        className={cn(
                          "font-t3-medium",
                          item.enabled ? "text-foreground" : "text-foreground-muted",
                        )}
                        numberOfLines={1}
                      >
                        {item.label}
                      </Text>
                      <Text textRole="footnote" className="text-foreground-muted" numberOfLines={2}>
                        {item.prompt}
                      </Text>
                    </View>
                    <SymbolView
                      name="pencil"
                      size={15}
                      tintColorClassName="accent-foreground-muted"
                      type="monochrome"
                    />
                  </Pressable>
                </Menu>
                <ThemedSwitch
                  accessibilityLabel={gt`Show ${{ label: item.label }}`}
                  disabled={!preferencesReady}
                  value={item.enabled}
                  onValueChange={(enabled) => {
                    savePromptItems(setQuickPromptEnabled(prompts, item.id, enabled));
                  }}
                />
              </View>
            ))
          )}
        </SettingsSection>

        <View className="gap-2.5 pt-1">
          <Button
            label={gt`Add quick prompt`}
            icon="plus"
            tone="secondary"
            fullWidth
            disabled={!preferencesReady}
            onPress={openCreateDraft}
          />
          {isCustomized ? (
            <Button
              label={gt`Restore default prompts`}
              tone="text"
              fullWidth
              disabled={!preferencesReady}
              onPress={handleRestoreDefaults}
            />
          ) : null}
        </View>
      </ScrollView>

      {draft ? (
        <QuickPromptSheet initial={draft} onClose={() => setDraft(null)} onDelete={confirmDelete} />
      ) : null}
    </SettingsScreen>
  );
}
