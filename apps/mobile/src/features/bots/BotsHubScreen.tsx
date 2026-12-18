import { useNavigation } from "@react-navigation/native";
import { isBotAutomation } from "@t3tools/client-runtime/state/thread-list";
import {
  type Bot,
  type EnvironmentId,
  type ScheduledTask,
  botLookAroundTaskId,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ListRow } from "../../components/ui/ListRow";
import { Menu } from "../../components/ui/Menu";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useVisibleThreadShells } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSettingsEnvironmentMenu } from "../settings/components/SettingsEnvironmentFilterHeader";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";
import { useSettingsEnvironmentFilter } from "../settings/settings-environment-filter";
import { emptyBotDraft, startBotDraft } from "./bot-draft-state";
import { botOfThread, useEnvironmentBots } from "./useBots";
import { useBotActions } from "./useBotActions";
import { useBotMenu } from "./useBotMenu";

/** ボットを一か所で管理するタブ。作成、編集、削除と、各ボットのジョブ（自動化）をここで扱う。 */
export function BotsHubScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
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
          selectedTargets.map((target) => (
            <EnvironmentBots
              key={target.environmentId}
              environmentId={target.environmentId}
              label={target.label}
            />
          ))
        ) : (
          <Text className="px-2 text-base text-foreground-muted">
            {availableTargets.length === 0
              ? gt`Connect an environment to see its bots.`
              : gt`No environments match these filters. Change the filter above.`}
          </Text>
        )}
        <SettingsSection>
          <ListRow
            icon="doc.on.doc"
            label={gt`Manage bot templates`}
            onPress={() => navigation.navigate("SettingsBots")}
          />
        </SettingsSection>
      </ScrollView>
    </SettingsScreen>
  );
}

function EnvironmentBots(props: { readonly environmentId: EnvironmentId; readonly label: string }) {
  const { environmentId } = props;
  const gt = useGT();
  const navigation = useNavigation();
  const { bots, loaded, error } = useEnvironmentBots(environmentId);
  const actions = useBotActions(environmentId);
  const tasks = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
  ).data?.tasks;
  const startBot = () => {
    startBotDraft(emptyBotDraft(environmentId));
    navigation.navigate("SettingsBotNew", { environmentId });
  };
  return (
    <SettingsSection title={props.label}>
      {error ? (
        <Text className="p-4 text-base text-danger-foreground">{error}</Text>
      ) : !loaded ? (
        <Text className="p-4 text-base text-foreground-muted">{gt`Loading bots…`}</Text>
      ) : (
        <>
          {bots.length === 0 ? (
            <Text className="p-4 text-base text-foreground-muted">{gt`No bots yet.`}</Text>
          ) : (
            bots.map((bot, index) => (
              <BotCard
                key={bot.id}
                environmentId={environmentId}
                bot={bot}
                tasks={tasks ?? []}
                first={index === 0}
              />
            ))
          )}
          <ListRow
            icon="plus"
            label={gt`New bot`}
            disabled={!actions.canOperate}
            onPress={startBot}
          />
        </>
      )}
    </SettingsSection>
  );
}

function BotCard(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly tasks: readonly ScheduledTask[];
  readonly first: boolean;
}) {
  const { environmentId, bot } = props;
  const gt = useGT();
  const navigation = useNavigation();
  const actions = useBotActions(environmentId);
  const botMenu = useBotMenu(environmentId);
  const shells = useVisibleThreadShells();
  const setTaskEnabled = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    label: "bot job toggle",
    reportFailure: false,
  });
  const [busy, setBusy] = useState(false);
  const threadIds = new Set(
    shells
      .filter((t) => t.environmentId === environmentId && botOfThread([bot], t) !== null)
      .map((t) => t.id),
  );
  const lookAroundId = botLookAroundTaskId(bot.id);
  const jobs = props.tasks.filter(
    (task) => task.id === lookAroundId || isBotAutomation(task, bot, threadIds),
  );
  return (
    <View className={props.first ? undefined : "border-t border-border-subtle"}>
      <View className="flex-row items-start gap-1 px-4 py-3">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Open ${{ name: bot.name }}`}
          accessibilityHint={gt`Long press for bot settings`}
          onPress={() => actions.openThread(bot.homeThreadId)}
          onLongPress={() => botMenu.openSettings(bot)}
          className="min-w-0 flex-1 gap-1 active:opacity-70"
        >
          <View className="flex-row items-center gap-2">
            <SymbolView
              name="robot"
              size={15}
              tintColorClassName="accent-primary"
              type="monochrome"
            />
            <Text textRole="body" className="min-w-0 flex-1 text-foreground" numberOfLines={1}>
              {bot.name}
            </Text>
          </View>
          <Text className="text-sm text-foreground-muted" numberOfLines={2}>
            {bot.purpose ?? gt`No purpose written yet.`}
          </Text>
        </Pressable>
        <Menu
          actions={botMenu.menuActions}
          onPressAction={({ nativeEvent }) => botMenu.onPressAction(bot, nativeEvent.event)}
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
      {jobs.map((job) => (
        <SettingsSwitchRow
          key={job.id}
          icon="calendar.badge.clock"
          label={job.id === lookAroundId ? gt`Look around` : job.title}
          value={job.enabled}
          disabled={busy || !actions.canOperate}
          onValueChange={async (enabled) => {
            setBusy(true);
            const result = await setTaskEnabled({ environmentId, input: { id: job.id, enabled } });
            setBusy(false);
            actions.failure(gt`Could not change automation`, result);
          }}
        />
      ))}
      <ListRow
        icon="calendar.badge.clock"
        label={jobs.length === 0 ? gt`Add a job` : gt`Manage jobs`}
        onPress={() =>
          navigation.navigate("SettingsBot", { environmentId, botId: bot.id, page: "automations" })
        }
      />
    </View>
  );
}
