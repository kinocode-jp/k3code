import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { type Bot, type EnvironmentId, resolveEnvironmentMachineKind } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { T, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Menu } from "../../components/ui/Menu";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import type { CustomBotTemplatePreference } from "../../persistence/mobile-preferences";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { emptyBotDraft, startBotDraft } from "../bots/bot-draft-state";
import { BOT_TEMPLATES, createCustomBotTemplateId } from "../bots/botTemplates";
import { useEnvironmentBots } from "../bots/useBots";
import { useBotActions } from "../bots/useBotActions";
import { FormField } from "./components/SettingsFormRows";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { useSettingsEnvironmentFilter, type SettingsTarget } from "./settings-environment-filter";

interface TemplateDraft {
  readonly id: string | null;
  readonly name: string;
  readonly purpose: string;
  readonly watches: string;
  readonly does: string;
  readonly reports: string;
}

const EMPTY_TEMPLATE_DRAFT: TemplateDraft = {
  id: null,
  name: "",
  purpose: "",
  watches: "",
  does: "",
  reports: "",
};

/**
 * Bots on a phone: see them, talk to them, make one, and open a bot's own page for everything
 * that web and desktop set on its card: who it is, what it remembers, what it does on its own.
 */
export function SettingsBotsRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { availableTargets, selectedTargets } = useSettingsEnvironmentFilter();
  const environmentMenu = useSettingsEnvironmentMenu();

  return (
    <SettingsScreen title={gt`Bots`} menus={[environmentMenu]}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-5 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {selectedTargets.length > 0 ? (
          selectedTargets.map((environment) => (
            <EnvironmentBots key={environment.environmentId} environment={environment} />
          ))
        ) : (
          <Text className="px-2 text-base text-foreground-muted">
            {availableTargets.length === 0
              ? gt`Connect an environment to see its bots.`
              : gt`No environments match these filters. Change the filter above.`}
          </Text>
        )}
        <BotTemplatesSection />
      </ScrollView>
    </SettingsScreen>
  );
}

function BotTemplatesSection() {
  const gt = useGT();
  const resolve = useMessages();
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const customTemplates: ReadonlyArray<CustomBotTemplatePreference> = AsyncResult.isSuccess(
    preferencesResult,
  )
    ? (preferencesResult.value.customBotTemplates ?? [])
    : [];
  const [draft, setDraft] = useState<TemplateDraft | null>(null);

  const persistTemplates = (next: ReadonlyArray<CustomBotTemplatePreference>) => {
    void savePreferences({ customBotTemplates: next });
  };

  const saveDraft = () => {
    if (draft === null) return;
    const name = draft.name.trim();
    const purpose = draft.purpose.trim();
    if (!name || !purpose) return;
    const entry: CustomBotTemplatePreference = {
      id: draft.id ?? createCustomBotTemplateId(),
      name,
      purpose,
      watches: draft.watches.trim(),
      does: draft.does.trim(),
      reports: draft.reports.trim(),
    };
    const next =
      draft.id !== null && customTemplates.some((item) => item.id === draft.id)
        ? customTemplates.map((item) => (item.id === draft.id ? entry : item))
        : [...customTemplates, entry];
    persistTemplates(next);
    setDraft(null);
  };

  return (
    <>
      <SettingsSection
        title={gt`Bot templates`}
        footer={gt`Create, edit, or delete your own bot templates. Saved templates appear when creating a new bot.`}
      >
        {customTemplates.length === 0 ? (
          <Text className="p-4 text-base text-foreground-muted">
            <T>No custom templates yet.</T>
          </Text>
        ) : (
          customTemplates.map((template, index) => (
            <View
              key={template.id}
              className={
                index === 0
                  ? "flex-row items-start gap-1 px-4 py-3"
                  : "flex-row items-start gap-1 border-t border-border-subtle px-4 py-3"
              }
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Edit ${{ name: template.name }}`}
                onPress={() => setDraft({ ...template })}
                className="min-w-0 flex-1 gap-1 active:opacity-70"
              >
                <Text textRole="body" className="text-foreground" numberOfLines={1}>
                  {template.name}
                </Text>
                <Text className="text-sm text-foreground-muted" numberOfLines={2}>
                  {template.purpose}
                </Text>
              </Pressable>
              <Menu
                actions={[
                  { id: "edit", title: gt`Edit` },
                  { id: "delete", title: gt`Delete`, attributes: { destructive: true } },
                ]}
                onPressAction={({ nativeEvent }) => {
                  if (nativeEvent.event === "edit") {
                    setDraft({ ...template });
                  } else if (nativeEvent.event === "delete") {
                    persistTemplates(customTemplates.filter((item) => item.id !== template.id));
                    if (draft?.id === template.id) setDraft(null);
                  }
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Actions for ${{ name: template.name }}`}
                  className="h-11 w-11 items-center justify-center"
                >
                  <SymbolView
                    name="ellipsis"
                    size={18}
                    tintColorClassName="accent-icon"
                    type="monochrome"
                  />
                </Pressable>
              </Menu>
            </View>
          ))
        )}

        {draft !== null ? (
          <View className="border-t border-border-subtle">
            <FormField
              label={gt`Template name`}
              value={draft.name}
              placeholder={gt`e.g. Support helper`}
              onChange={(value) =>
                setDraft((current) => (current ? { ...current, name: value } : null))
              }
            />
            <FormField
              label={gt`What it is for`}
              value={draft.purpose}
              placeholder={gt`One sentence describing this bot's role`}
              borderTop
              onChange={(value) =>
                setDraft((current) => (current ? { ...current, purpose: value } : null))
              }
            />
            <FormField
              label={gt`What I watch`}
              value={draft.watches}
              borderTop
              onChange={(value) =>
                setDraft((current) => (current ? { ...current, watches: value } : null))
              }
            />
            <FormField
              label={gt`What I do`}
              value={draft.does}
              borderTop
              onChange={(value) =>
                setDraft((current) => (current ? { ...current, does: value } : null))
              }
            />
            <FormField
              label={gt`How I report`}
              value={draft.reports}
              borderTop
              onChange={(value) =>
                setDraft((current) => (current ? { ...current, reports: value } : null))
              }
            />
            <View className="flex-row items-center gap-2 border-t border-border-subtle px-4 py-3">
              <Button
                label={gt`Save template`}
                disabled={!draft.name.trim() || !draft.purpose.trim()}
                onPress={saveDraft}
              />
              <Button label={gt`Cancel`} tone="text" onPress={() => setDraft(null)} />
            </View>
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            onPress={() => setDraft(EMPTY_TEMPLATE_DRAFT)}
            className="flex-row items-center gap-2 border-t border-border-subtle px-4 py-3 active:opacity-70"
          >
            <SymbolView
              name="plus"
              size={16}
              tintColorClassName="accent-primary"
              type="monochrome"
            />
            <Text textRole="body" className="text-primary">
              <T>New template</T>
            </Text>
          </Pressable>
        )}
      </SettingsSection>

      <SettingsSection title={gt`Built-in templates`}>
        {BOT_TEMPLATES.map((template, index) => {
          const label = resolve(template.name);
          const purpose = resolve(template.purpose);
          return (
            <View
              key={template.id}
              className={
                index === 0
                  ? "flex-row items-center gap-2 px-4 py-3"
                  : "flex-row items-center gap-2 border-t border-border-subtle px-4 py-3"
              }
            >
              <View className="min-w-0 flex-1 gap-1">
                <Text textRole="body" className="text-foreground" numberOfLines={1}>
                  {label}
                </Text>
                <Text className="text-sm text-foreground-muted" numberOfLines={2}>
                  {purpose}
                </Text>
              </View>
              <Button
                label={gt`Customize`}
                tone="text"
                onPress={() =>
                  setDraft({
                    id: null,
                    name: label,
                    purpose,
                    watches: resolve(template.watches),
                    does: resolve(template.does),
                    reports: resolve(template.reports),
                  })
                }
              />
            </View>
          );
        })}
      </SettingsSection>
    </>
  );
}

function EnvironmentBots({ environment }: { readonly environment: SettingsTarget }) {
  const gt = useGT();
  const navigation = useNavigation();
  const environmentId: EnvironmentId = environment.environmentId;
  const { bots, loaded, error } = useEnvironmentBots(environmentId);
  const actions = useBotActions(environmentId);

  const openSettings = (bot: Bot) =>
    navigation.navigate("SettingsBot", { environmentId, botId: bot.id });
  const startBot = () => {
    startBotDraft(emptyBotDraft(environmentId));
    navigation.navigate("SettingsBotNew", { environmentId });
  };

  return (
    <SettingsSection
      title={environment.label}
      titleIcon={
        <EnvironmentMachineSymbol
          kind={resolveEnvironmentMachineKind(environment.serverConfig)}
          size={16}
          tintColorClassName={
            Platform.OS === "android" ? "accent-primary" : "accent-foreground-muted"
          }
        />
      }
    >
      {error ? (
        <Text className="p-4 text-base text-danger-foreground">{error}</Text>
      ) : !loaded ? (
        <Text className="p-4 text-base text-foreground-muted">
          <T>Loading bots…</T>
        </Text>
      ) : (
        <>
          {bots.length === 0 ? (
            <Text className="p-4 text-base text-foreground-muted">
              <T>No bots yet.</T>
            </Text>
          ) : (
            bots.map((bot, index) => (
              <View
                key={bot.id}
                className={
                  index === 0
                    ? "flex-row items-start gap-1 px-4 py-3"
                    : "flex-row items-start gap-1 border-t border-border-subtle px-4 py-3"
                }
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Open ${{ name: bot.name }}`}
                  onPress={() => actions.openThread(bot.homeThreadId)}
                  className="min-w-0 flex-1 gap-1 active:opacity-70"
                >
                  <Text textRole="body" className="text-foreground" numberOfLines={1}>
                    {bot.name}
                  </Text>
                  <Text className="text-sm text-foreground-muted" numberOfLines={2}>
                    {bot.purpose ?? bot.modelSelection.model}
                  </Text>
                </Pressable>
                <Menu
                  actions={[
                    { id: "open", title: gt`Open` },
                    { id: "settings", title: gt`Bot settings` },
                    {
                      id: "conversation",
                      title: gt`New conversation`,
                      attributes: { disabled: !actions.canOperate },
                    },
                    {
                      id: "delete",
                      title: gt`Delete`,
                      attributes: { destructive: true, disabled: !actions.canOperate },
                    },
                  ]}
                  onPressAction={({ nativeEvent }) => {
                    const action = nativeEvent.event;
                    if (action === "open") actions.openThread(bot.homeThreadId);
                    else if (action === "settings") openSettings(bot);
                    else if (action === "conversation") void actions.startConversation(bot);
                    else if (action === "delete") actions.remove(bot);
                  }}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt`Actions for ${{ name: bot.name }}`}
                    className="h-11 w-11 items-center justify-center"
                  >
                    <SymbolView
                      name="ellipsis"
                      size={18}
                      tintColorClassName="accent-icon"
                      type="monochrome"
                    />
                  </Pressable>
                </Menu>
              </View>
            ))
          )}
          <Pressable
            accessibilityRole="button"
            disabled={!actions.canOperate}
            onPress={startBot}
            className="flex-row items-center gap-2 border-t border-border-subtle px-4 py-3 active:opacity-70"
          >
            <SymbolView
              name="plus"
              size={16}
              tintColorClassName="accent-primary"
              type="monochrome"
            />
            <Text textRole="body" className="text-primary">
              <T>New bot</T>
            </Text>
          </Pressable>
        </>
      )}
    </SettingsSection>
  );
}
