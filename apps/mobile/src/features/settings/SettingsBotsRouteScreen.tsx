import { useNavigation } from "@react-navigation/native";
import { type Bot, type EnvironmentId, resolveEnvironmentMachineKind } from "@t3tools/contracts";
import { T, useGT } from "gt-react-native";
import { Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { emptyBotDraft, startBotDraft } from "../bots/bot-draft-state";
import { useEnvironmentBots } from "../bots/useBots";
import { useBotActions } from "../bots/useBotActions";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { useSettingsEnvironmentFilter, type SettingsTarget } from "./settings-environment-filter";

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
    <SettingsScreen title={gt("Bots")} menus={[environmentMenu]}>
      <ScrollView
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
              ? gt("Connect an environment to see its bots.")
              : gt("No environments match these filters. Change the filter above.")}
          </Text>
        )}
      </ScrollView>
    </SettingsScreen>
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
                  accessibilityLabel={gt("Open {name}", { name: bot.name })}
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
                    { id: "open", title: gt("Open") },
                    { id: "settings", title: gt("Bot settings") },
                    {
                      id: "conversation",
                      title: gt("New conversation"),
                      attributes: { disabled: !actions.canOperate },
                    },
                    {
                      id: "delete",
                      title: gt("Delete"),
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
                    accessibilityLabel={gt("Actions for {name}", { name: bot.name })}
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
