import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import {
  BOT_LOOK_AROUND_EVERY_MS,
  BOT_MEMORY_PATH,
  BOT_SOUL_PATH,
  type BotId,
  type EnvironmentId,
  type ProjectId,
  ScheduledTaskId,
  botLookAroundTaskId,
} from "@t3tools/contracts";
import { msg, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListRow } from "../../components/ui/ListRow";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useProjects, useThreadShells } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";
import { startBotDraft } from "./bot-draft-state";
import { useBot } from "./useBots";
import { useBotQuiet } from "./useBotQuiet";
import { useBotActions } from "./useBotActions";

const LOOK_AROUND_TITLE = msg("Look around");
const LOOK_AROUND_PROMPT = msg(
  "Look around. Check the folders you work in and what you were last asked to do. If something is waiting on your owner or looks stuck, say so in at most three short points, each with the next step you suggest. If nothing needs attention, answer only that nothing needs attention. Do not change anything.",
);

/**
 * A bot's own page: what it is, what waits on you, what it does on its own and what it
 * remembers. Everything the bot's card shows on web and desktop is set from here too.
 */
export function BotRouteScreen({
  route,
}: StaticScreenProps<{ readonly environmentId: EnvironmentId; readonly botId: BotId }>) {
  const { environmentId, botId } = route.params;
  const gt = useGT();
  const bot = useBot(environmentId, botId);
  return (
    <SettingsScreen title={bot?.name ?? gt("Bot")}>
      {bot === null ? (
        <Text className="p-5 text-base text-foreground-muted">
          {gt("This bot is no longer available.")}
        </Text>
      ) : (
        <BotPage environmentId={environmentId} botId={botId} />
      )}
    </SettingsScreen>
  );
}

function BotPage(props: { readonly environmentId: EnvironmentId; readonly botId: BotId }) {
  const { environmentId, botId } = props;
  const gt = useGT();
  const resolve = useMessages();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const actions = useBotActions(environmentId);
  const bot = useBot(environmentId, botId);
  const shells = useThreadShells();
  const projects = useProjects();
  const tasks = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
  );
  const upsertTask = useAtomCommand(serverEnvironment.upsertScheduledTask, {
    label: "bot look around create",
    reportFailure: false,
  });
  const setTaskEnabled = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    label: "bot look around toggle",
    reportFailure: false,
  });
  const [busy, setBusy] = useState(false);
  const quiet = useBotQuiet(environmentId, bot?.projectId ?? ("" as ProjectId));

  if (bot === null) return null;

  const project =
    projects.find((entry) => entry.environmentId === environmentId && entry.id === bot.projectId) ??
    null;
  // Folders someone gave the bot, not the ones found inside its own home.
  const folders = (project?.trackedFolders ?? []).filter((folder) => folder.discovered !== true);
  const waiting = shells.filter(
    (thread) =>
      thread.environmentId === environmentId &&
      thread.projectId === bot.projectId &&
      (thread.hasPendingApprovals || thread.hasPendingUserInput),
  );
  const taskId = ScheduledTaskId.make(botLookAroundTaskId(bot.id));
  const task = (tasks.data?.tasks ?? []).find((candidate) => candidate.id === taskId) ?? null;

  const toggleLookAround = async (enabled: boolean) => {
    if (busy || !actions.canOperate) return;
    setBusy(true);
    const result =
      task !== null
        ? await setTaskEnabled({ environmentId, input: { id: taskId, enabled } })
        : await upsertTask({
            environmentId,
            input: {
              id: taskId,
              title: resolve(LOOK_AROUND_TITLE),
              prompt: resolve(LOOK_AROUND_PROMPT),
              enabled: true,
              schedule: { type: "interval", everyMs: BOT_LOOK_AROUND_EVERY_MS },
              projectId: bot.projectId,
              threadId: bot.homeThreadId,
              workspaceStrategy: { type: "root" },
              modelSelection: bot.modelSelection,
              runtimeMode: bot.runtimeMode,
              interactionMode: bot.interactionMode,
            },
          });
    setBusy(false);
    actions.failure(gt("Could not change look around"), result);
  };

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      showsVerticalScrollIndicator={false}
      className="flex-1"
      contentContainerClassName="gap-5 px-5 pt-4"
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
    >
      {waiting.length === 0 ? null : (
        <SettingsSection title={gt("Needs you")}>
          {waiting.map((thread) => (
            <ListRow
              key={thread.id}
              icon="exclamationmark.circle"
              label={thread.title}
              detail={thread.hasPendingApprovals ? gt("Approval") : gt("Question")}
              onPress={() => actions.openThread(thread.id)}
            />
          ))}
        </SettingsSection>
      )}

      <SettingsSection title={gt("Bot")}>
        <ListRow
          icon="square.and.pencil"
          label={bot.name}
          description={bot.purpose ?? gt("No purpose written yet.")}
          detail={gt("Edit bot")}
          onPress={() => {
            startBotDraft({
              environmentId,
              botId: bot.id,
              templateId: null,
              name: bot.name,
              purpose: bot.purpose ?? "",
              folderProjectId: null,
              modelSelection: null,
              runtimeMode: null,
            });
            navigation.navigate("SettingsBotEdit", { environmentId, botId: bot.id });
          }}
        />
        <ListRow
          icon="bubble.left"
          label={gt("Open its home thread")}
          onPress={() => actions.openThread(bot.homeThreadId)}
        />
        <ListRow
          icon="plus.bubble"
          label={gt("New conversation")}
          disabled={!actions.canOperate}
          onPress={() => void actions.startConversation(bot)}
        />
      </SettingsSection>

      <SettingsSection title={gt("On its own")}>
        <SettingsSwitchRow
          icon="calendar.badge.clock"
          label={gt("Look around")}
          subtitle={gt("Checks every few hours for anything waiting on you.")}
          value={task?.enabled === true}
          disabled={busy || !actions.canOperate}
          onValueChange={(enabled) => void toggleLookAround(enabled)}
        />
        <ListRow
          icon="calendar.badge.clock"
          label={gt("Schedule work or react to a webhook")}
          onPress={() => navigation.navigate("SettingsScheduledTasks")}
        />
      </SettingsSection>

      <SettingsSection title={gt("What it remembers")}>
        <ListRow
          icon="doc.text"
          label={gt("Who it is")}
          detail={BOT_SOUL_PATH}
          onPress={() =>
            navigation.navigate("SettingsBotFile", { environmentId, botId, path: BOT_SOUL_PATH })
          }
        />
        <ListRow
          icon="list.number"
          label={gt("Facts it keeps")}
          detail={BOT_MEMORY_PATH}
          onPress={() =>
            navigation.navigate("SettingsBotFile", { environmentId, botId, path: BOT_MEMORY_PATH })
          }
        />
      </SettingsSection>

      <SettingsSection
        title={gt("Folders")}
        footer={gt("Folders are set under Settings, Projects, as for any project.")}
      >
        <ListRow
          icon="folder.fill"
          label={
            folders.length === 0 ? gt("Give it a folder to work in") : gt("Change its folders")
          }
          detail={
            folders.length === 0 ? undefined : folders.map((folder) => folder.name).join(", ")
          }
          onPress={() => navigation.navigate("SettingsProjectOverview")}
        />
      </SettingsSection>

      <SettingsSection
        title={gt("Notifications")}
        footer={gt(
          "Kept on this phone. A host reached through the K3 relay learns it the next time the phone connects, and only while relay notifications are on.",
        )}
      >
        <SettingsSwitchRow
          icon="bell.badge"
          label={gt("Tell me when it finishes")}
          subtitle={gt("It still tells you when it needs an approval or an answer.")}
          value={!quiet.quiet}
          disabled={!quiet.loaded}
          onValueChange={(notify) => void quiet.setQuiet(!notify)}
        />
        <ListRow
          icon="bell.badge"
          label={gt("Notifications")}
          onPress={() => navigation.navigate("SettingsNotifications")}
        />
      </SettingsSection>

      <View>
        <Button
          tone="danger"
          fullWidth
          disabled={!actions.canOperate}
          label={gt("Delete bot")}
          onPress={() => actions.remove(bot, () => navigation.goBack())}
        />
      </View>
    </ScrollView>
  );
}
