import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import {
  type Bot,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  ThreadId,
  resolveEnvironmentMachineKind,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react-native";
import { Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { Menu } from "../../components/ui/Menu";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { uuidv4 } from "../../lib/uuid";
import { useThreadShells } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { useSettingsEnvironmentFilter, type SettingsTarget } from "./settings-environment-filter";

/**
 * Bots on a phone: see them, talk to them, start one. A bot's files, folders and automations are
 * set up where there is room for them, on web and desktop, and work the same from here.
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
  const environmentId = environment.environmentId;
  const bots = useEnvironmentQuery(serverEnvironment.botsLive({ environmentId, input: {} }));
  const canOperate = useAtomValue(serverEnvironment.createBot.permissionAtom(environmentId));
  const shells = useThreadShells();
  const createBot = useAtomCommand(serverEnvironment.createBot, {
    label: "bot create",
    reportFailure: false,
  });
  const deleteBot = useAtomCommand(serverEnvironment.deleteBot, {
    label: "bot delete",
    reportFailure: false,
  });
  const createThread = useAtomCommand(threadEnvironment.create, {
    label: "bot conversation",
    reportFailure: false,
  });
  const selectDetail = useSelectWorkspaceDetail();

  const failure = (title: string, result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      Dialog.alert(title, String(squashAtomCommandFailure(result)));
      return true;
    }
    return result._tag === "Failure";
  };
  const openThread = (threadId: ThreadId) =>
    selectDetail({
      name: "Thread",
      params: { environmentId: String(environmentId), threadId: String(threadId) },
    });

  // A phone has no room for a model picker here, so a new bot starts on the model this
  // environment used last; its owner changes that from the bot's own thread.
  const latest = shells
    .filter((thread) => thread.environmentId === environmentId)
    .sort((a, b) => (b.latestUserMessageAt ?? "").localeCompare(a.latestUserMessageAt ?? ""))
    .at(0);

  const startBot = () => {
    if (latest === undefined) {
      Dialog.alert(
        gt("Start a thread first"),
        gt("A new bot starts on the model you used last, and this environment has no threads yet."),
      );
      return;
    }
    Dialog.prompt({
      title: gt("New bot"),
      message: gt("Name it. You can say what it is for in its first message."),
      placeholder: gt("Release helper"),
      initialValue: "",
      confirmText: gt("Create bot"),
      onConfirm: (value) => {
        const name = value.trim();
        if (name.length === 0) return;
        void createBot({
          environmentId,
          input: {
            name,
            modelSelection: latest.modelSelection,
            runtimeMode: latest.runtimeMode,
            folders: [],
          },
        }).then((result) => {
          if (failure(gt("Could not create the bot"), result)) return;
          if (result._tag === "Success") openThread(result.value.bot.homeThreadId);
        });
      },
    });
  };

  const startConversation = async (bot: Bot) => {
    const threadId = ThreadId.make(uuidv4());
    const result = await createThread({
      environmentId,
      input: {
        threadId,
        projectId: bot.projectId,
        title: bot.name,
        modelSelection: bot.modelSelection,
        runtimeMode: bot.runtimeMode,
        interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
        branch: null,
        worktreePath: null,
      },
    });
    if (failure(gt("Could not start a conversation"), result)) return;
    openThread(threadId);
  };

  const remove = (bot: Bot) =>
    Dialog.alert(
      gt("Delete {name}?", { name: bot.name }),
      gt("Its conversations and its home folder stay, as an ordinary project."),
      [
        { text: gt("Cancel"), style: "cancel" },
        {
          text: gt("Delete"),
          style: "destructive",
          onPress: () =>
            void deleteBot({ environmentId, input: { id: bot.id } }).then((result) =>
              failure(gt("Could not delete the bot"), result),
            ),
        },
      ],
    );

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
      {bots.error ? (
        <Text className="p-4 text-base text-danger-foreground">{bots.error}</Text>
      ) : !bots.data ? (
        <Text className="p-4 text-base text-foreground-muted">
          <T>Loading bots…</T>
        </Text>
      ) : (
        <>
          {bots.data.bots.length === 0 ? (
            <Text className="p-4 text-base text-foreground-muted">
              <T>No bots yet.</T>
            </Text>
          ) : (
            bots.data.bots.map((bot, index) => (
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
                  onPress={() => openThread(bot.homeThreadId)}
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
                    {
                      id: "conversation",
                      title: gt("New conversation"),
                      attributes: { disabled: !canOperate },
                    },
                    {
                      id: "delete",
                      title: gt("Delete"),
                      attributes: { destructive: true, disabled: !canOperate },
                    },
                  ]}
                  onPressAction={({ nativeEvent }) => {
                    const action = nativeEvent.event;
                    if (action === "open") openThread(bot.homeThreadId);
                    else if (action === "conversation") void startConversation(bot);
                    else if (action === "delete") remove(bot);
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
            disabled={!canOperate}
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
