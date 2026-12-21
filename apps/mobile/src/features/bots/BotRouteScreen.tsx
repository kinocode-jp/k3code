import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import {
  BOT_LOOK_AROUND_EVERY_MS,
  BOT_MEMORY_PATH,
  BOT_REFLECT_EVERY_MS,
  BOT_SOUL_PATH,
  BOT_USER_PATH,
  type BotId,
  type BotSkillSummary,
  type ThreadId,
  type EnvironmentId,
  type ProjectId,
  ScheduledTaskId,
  botLookAroundTaskId,
  botReflectTaskId,
} from "@t3tools/contracts";
import {
  botRunInput,
  botRunLabels,
  isBotAutomation,
} from "@t3tools/client-runtime/state/thread-list";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { requestThreadMessageJump } from "../threads/threadMessageJump";
import { orchestrationEnvironment } from "../../state/orchestration";
import { msg, useGT, useMessages, useLocale } from "gt-react-native";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListRow } from "../../components/ui/ListRow";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useProjects, useVisibleThreadShells } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";
import { useScheduledTaskEditor } from "../settings/scheduled-task-editor";
import { startScheduledTaskEditor } from "../settings/scheduled-task-editor-state";
import { changeDraftBot } from "../settings/scheduledTaskDraft";
import { useSettingsEnvironmentFilter } from "../settings/settings-environment-filter";
import { editBotDraft, startBotDraft } from "./bot-draft-state";
import { BotIconPickerSection } from "./BotIconPickerSection";
import { useBot, useEnvironmentBots, botOfThread } from "./useBots";
import { useBotQuiet } from "./useBotQuiet";
import { useBotActions } from "./useBotActions";

const LOOK_AROUND_TITLE = msg("Look around");
const LOOK_AROUND_PROMPT = msg(
  "Look around. Check the folders you work in and what you were last asked to do. If something is waiting on your owner or looks stuck, say so in at most three short points, each with the next step you suggest. If nothing needs attention, answer only that nothing needs attention. Do not change anything.",
);
const REFLECT_TITLE = msg("Reflect & improve");
const REFLECT_PROMPT = msg(
  "Run a self-improvement reflection over your recent conversations. Use t3_thread_list and t3_thread_read to review recent wins, mistakes, and owner feedback across your threads. Then: (1) use t3_bot_memory to deduplicate and refine MEMORY.md, move long details to memory/<topic>.md, and update USER.md with owner preferences; (2) use t3_bot_skill to capture recurring multi-step workflows as SKILL.md playbooks or patch pitfalls in existing skills; (3) never overwrite SOUL.md; if you recommend changing SOUL.md, propose the exact diff and reason here for owner approval. End with a brief summary of what you learned.",
);

/**
 * A bot's own page: what it is, what waits on you, what it does on its own and what it
 * remembers. Everything the bot's card shows on web and desktop is set from here too.
 */
export function BotRouteScreen({
  route,
}: StaticScreenProps<{
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly page?: BotPageId;
}>) {
  const { environmentId, botId, page } = route.params;
  const gt = useGT();
  const bot = useBot(environmentId, botId);
  return (
    <SettingsScreen title={bot?.name ?? gt`Bot`}>
      {bot === null ? (
        <Text className="p-5 text-base text-foreground-muted">
          {gt`This bot is no longer available.`}
        </Text>
      ) : (
        <BotPage key={page} environmentId={environmentId} botId={botId} page={page} />
      )}
    </SettingsScreen>
  );
}

export type BotPageId = "home" | "history" | "automations" | "memory" | "settings";

function BotPage(props: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly page: BotPageId | undefined;
}) {
  const { environmentId, botId } = props;
  const gt = useGT();
  const resolve = useMessages();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const actions = useBotActions(environmentId);
  const { draftForEnvironment } = useScheduledTaskEditor();
  const { availableTargets } = useSettingsEnvironmentFilter();
  const bot = useBot(environmentId, botId);
  const { bots } = useEnvironmentBots(environmentId);
  const shells = useVisibleThreadShells();
  const locale = useLocale();
  const [selected, setSelected] = useState<ThreadId | null | undefined>(undefined);
  const history =
    bot === null
      ? []
      : shells
          .filter(
            (t) =>
              t.environmentId === environmentId &&
              !t.archivedAt &&
              botOfThread(bots, t)?.id === bot.id,
          )
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const selectedThread = history.find(
    (t) => t.id === (selected === undefined ? bot?.homeThreadId : selected),
  );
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
  const upsertBot = useAtomCommand(serverEnvironment.upsertBot, {
    label: "bot settings toggle",
    reportFailure: false,
  });
  const listBotSkills = useAtomCommand(serverEnvironment.listBotSkills, {
    label: "bot list skills",
    reportFailure: false,
  });
  const promoteBotSkill = useAtomCommand(serverEnvironment.promoteBotSkill, {
    label: "bot share skill",
    reportFailure: false,
  });
  const [page, setPage] = useState<BotPageId>(props.page ?? "home");
  const [skills, setSkills] = useState<ReadonlyArray<BotSkillSummary> | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches bot skills when the memory tab opens
  useEffect(() => {
    if (page !== "memory") return;
    let cancelled = false;
    void listBotSkills({ environmentId, input: { botId } }).then((result) => {
      if (cancelled) return;
      setSkills(result._tag === "Success" ? result.value.skills : []);
    });
    return () => {
      cancelled = true;
    };
  }, [botId, environmentId, listBotSkills, page]);
  const runs = useEnvironmentQuery(
    page === "history" && selectedThread
      ? orchestrationEnvironment.botRuns({ environmentId, input: botRunInput(selectedThread) })
      : null,
  );
  const tabs = [
    ["home", gt`Home`],
    ["history", gt`Run history`],
    ["automations", gt`Automations`],
    ["memory", gt`Memory`],
    ["settings", gt`Settings`],
  ] as const;
  const [busy, setBusy] = useState(false);
  const quiet = useBotQuiet(environmentId, bot?.projectId ?? ("" as ProjectId));

  if (bot === null) return null;

  const project =
    projects.find((entry) => entry.environmentId === environmentId && entry.id === bot.projectId) ??
    null;
  // Folders someone gave the bot, not the ones found inside its own home.
  const folders = (project?.trackedFolders ?? []).filter((folder) => folder.discovered !== true);
  const waiting = history.filter(
    (thread) =>
      thread.environmentId === environmentId &&
      (thread.hasPendingApprovals || thread.hasPendingUserInput),
  );
  const taskId = ScheduledTaskId.make(botLookAroundTaskId(bot.id));
  const task = (tasks.data?.tasks ?? []).find((candidate) => candidate.id === taskId) ?? null;
  const reflectId = ScheduledTaskId.make(botReflectTaskId(bot.id));
  const reflectTask =
    (tasks.data?.tasks ?? []).find((candidate) => candidate.id === reflectId) ?? null;

  const threadIds = new Set(history.map((t) => t.id));
  const automations = (tasks.data?.tasks ?? []).filter(
    (t) => t.id !== taskId && t.id !== reflectId && isBotAutomation(t, bot, threadIds),
  );
  const time = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "medium" });
  const toggleReflect = async (enabled: boolean) => {
    if (busy || !actions.canOperate) return;
    setBusy(true);
    const result =
      reflectTask !== null
        ? await setTaskEnabled({ environmentId, input: { id: reflectId, enabled } })
        : await upsertTask({
            environmentId,
            input: {
              id: reflectId,
              title: resolve(REFLECT_TITLE),
              prompt: resolve(REFLECT_PROMPT),
              enabled: true,
              schedule: { type: "interval", everyMs: BOT_REFLECT_EVERY_MS },
              projectId: bot.projectId,
              threadId: bot.homeThreadId,
              workspaceStrategy: { type: "root" },
              modelSelection: bot.modelSelection,
              runtimeMode: bot.runtimeMode,
              interactionMode: bot.interactionMode,
            },
          });
    setBusy(false);
    actions.failure(gt`Could not change self-improvement reflection`, result);
  };
  const updateBotToggle = async (patch: {
    readonly collaborationPolicy?: "all" | "off";
    readonly sharedSkillsEnabled?: boolean;
  }) => {
    if (busy || !actions.canOperate) return;
    setBusy(true);
    const result = await upsertBot({
      environmentId,
      input: {
        id: bot.id,
        enabled: bot.enabled,
        modelSelection: bot.modelSelection,
        ...(patch.collaborationPolicy === undefined
          ? {}
          : { collaborationPolicy: patch.collaborationPolicy }),
        ...(patch.sharedSkillsEnabled === undefined
          ? {}
          : { sharedSkillsEnabled: patch.sharedSkillsEnabled }),
      },
    });
    setBusy(false);
    actions.failure(gt`Could not update bot settings`, result);
  };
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
    actions.failure(gt`Could not change look around`, result);
  };

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      showsVerticalScrollIndicator={false}
      className="flex-1"
      contentContainerClassName="gap-5 px-5 pt-4"
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
    >
      <View className="flex-row flex-wrap gap-1">
        {tabs.map(([id, label]) => (
          <Pressable
            key={id}
            accessibilityRole="tab"
            accessibilityState={{ selected: page === id }}
            onPress={() => setPage(id)}
            className={
              page === id
                ? "min-h-[48px] justify-center rounded-xl bg-foreground px-2"
                : "min-h-[48px] justify-center px-2"
            }
          >
            <Text
              className={
                page === id
                  ? "text-xs font-semibold text-screen"
                  : "text-xs font-medium text-foreground"
              }
            >
              {label}
            </Text>
          </Pressable>
        ))}
      </View>
      {page === "history" ? (
        <SettingsSection title={gt`Run history`}>
          {history.map((t) => (
            <View key={t.id}>
              <ListRow
                icon="bubble.left"
                label={t.title}
                detail={selectedThread?.id === t.id ? "−" : "+"}
                onPress={() => setSelected(selectedThread?.id === t.id ? null : t.id)}
              />
              {selectedThread?.id === t.id ? (
                <View className="ps-4">
                  <ListRow
                    icon="bubble.left"
                    label={gt`Open thread`}
                    onPress={() => actions.openThread(t.id)}
                  />
                  {runs.error ? (
                    <ListRow label={gt`Retry`} description={runs.error} onPress={runs.refresh} />
                  ) : runs.data === null ? (
                    <Text className="px-4 py-3 text-sm text-foreground-muted">{gt`Loading…`}</Text>
                  ) : runs.data.length === 0 ? (
                    <Text className="px-4 py-3 text-sm text-foreground-muted">{gt`No runs yet`}</Text>
                  ) : (
                    runs.data.map((run) => (
                      <ListRow
                        key={run.id}
                        label={"#" + run.ordinal + " · " + time.format(run.at)}
                        detail={resolve(botRunLabels[run.status])}
                        onPress={() => {
                          requestThreadMessageJump(
                            scopedThreadKey(environmentId, t.id),
                            run.userMessageId,
                          );
                          actions.openThread(t.id);
                        }}
                      />
                    ))
                  )}
                </View>
              ) : null}
            </View>
          ))}
        </SettingsSection>
      ) : null}
      {page === "home" ? (
        <>
          {waiting.length === 0 ? null : (
            <SettingsSection title={gt`Needs you`}>
              {waiting.map((thread) => (
                <ListRow
                  key={thread.id}
                  icon="exclamationmark.circle"
                  label={thread.title}
                  detail={thread.hasPendingApprovals ? gt`Approval` : gt`Question`}
                  onPress={() => actions.openThread(thread.id)}
                />
              ))}
            </SettingsSection>
          )}

          <SettingsSection title={gt`Bot`}>
            <ListRow
              icon="square.and.pencil"
              label={bot.name}
              description={bot.purpose ?? gt`No purpose written yet.`}
              detail={gt`Edit bot`}
              onPress={() => {
                startBotDraft(editBotDraft(environmentId, bot));
                navigation.navigate("SettingsBotEdit", { environmentId, botId: bot.id });
              }}
            />
            <ListRow
              icon="bubble.left"
              label={gt`Open its home thread`}
              onPress={() => actions.openThread(bot.homeThreadId)}
            />
            <ListRow
              icon="plus.bubble"
              label={gt`New conversation`}
              disabled={!actions.canOperate}
              onPress={() => void actions.startConversation(bot)}
            />
          </SettingsSection>
        </>
      ) : null}
      {page === "automations" ? (
        <>
          <SettingsSection title={gt`On its own`}>
            <SettingsSwitchRow
              icon="calendar.badge.clock"
              label={gt`Look around`}
              subtitle={gt`Checks every few hours for anything waiting on you.`}
              value={task?.enabled === true}
              disabled={busy || !actions.canOperate}
              onValueChange={(enabled) => void toggleLookAround(enabled)}
            />
            <SettingsSwitchRow
              icon="arrow.clockwise"
              label={gt`Reflect & improve`}
              subtitle={gt`Reviews recent conversations daily to distill memory and refine skills.`}
              value={reflectTask?.enabled === true}
              disabled={busy || !actions.canOperate}
              onValueChange={(enabled) => void toggleReflect(enabled)}
            />
            {automations.map((item) => (
              <SettingsSwitchRow
                key={item.id}
                icon="calendar.badge.clock"
                label={item.title}
                subtitle={history.find((t) => t.id === item.threadId)?.title ?? bot.name}
                value={item.enabled}
                disabled={busy || !actions.canOperate}
                onValueChange={async (enabled) => {
                  setBusy(true);
                  const result = await setTaskEnabled({
                    environmentId,
                    input: { id: item.id, enabled },
                  });
                  setBusy(false);
                  actions.failure(gt`Could not change automation`, result);
                }}
              />
            ))}
            <ListRow
              icon="calendar.badge.clock"
              label={gt`Schedule work for this bot or react to a webhook`}
              onPress={() => {
                const target = availableTargets.find(
                  (entry) => entry.environmentId === environmentId,
                );
                if (!target) {
                  navigation.navigate("SettingsScheduledTasks");
                  return;
                }
                startScheduledTaskEditor({
                  environmentId,
                  environmentLabel: target.label,
                  draft: changeDraftBot(draftForEnvironment(environmentId), bot),
                });
                navigation.navigate("SettingsScheduledTaskNew");
              }}
            />
          </SettingsSection>
        </>
      ) : null}
      {page === "memory" ? (
        <>
          <SettingsSection title={gt`What it remembers`}>
            <ListRow
              icon="doc.text"
              label={gt`Who it is`}
              detail={BOT_SOUL_PATH}
              onPress={() =>
                navigation.navigate("SettingsBotFile", {
                  environmentId,
                  botId,
                  path: BOT_SOUL_PATH,
                })
              }
            />
            <ListRow
              icon="person.crop.circle"
              label={gt`About you`}
              detail={BOT_USER_PATH}
              onPress={() =>
                navigation.navigate("SettingsBotFile", {
                  environmentId,
                  botId,
                  path: BOT_USER_PATH,
                })
              }
            />
            <ListRow
              icon="list.number"
              label={gt`Facts it keeps`}
              detail={BOT_MEMORY_PATH}
              onPress={() =>
                navigation.navigate("SettingsBotFile", {
                  environmentId,
                  botId,
                  path: BOT_MEMORY_PATH,
                })
              }
            />
          </SettingsSection>
          <SettingsSection
            title={gt`Skills`}
            footer={gt`Procedural playbooks (SKILL.md) automatically loaded across providers.`}
          >
            {skills === null ? (
              <Text className="p-4 text-sm text-foreground-muted">{gt`Loading…`}</Text>
            ) : skills.length === 0 ? (
              <Text className="p-4 text-sm text-foreground-muted">
                {gt`No skills yet. Bots create and refine skills as they learn.`}
              </Text>
            ) : (
              skills.map((skill) => (
                <ListRow
                  key={`${skill.scope}:${skill.name}`}
                  icon="doc.text"
                  label={skill.name}
                  description={skill.description || undefined}
                  detail={skill.scope === "shared" ? gt`Shared` : undefined}
                  onPress={() => {
                    const summary = skill.description
                      ? `${skill.description}\n\n${skill.location}`
                      : skill.location;
                    if (skill.scope === "bot" && actions.canOperate) {
                      Dialog.alert(skill.name, summary, [
                        { text: gt`Close`, style: "cancel" },
                        {
                          text: gt`Share with all bots`,
                          onPress: () => {
                            void promoteBotSkill({
                              environmentId,
                              input: { botId, name: skill.name },
                            }).then((result) => {
                              if (actions.failure(gt`Could not share skill`, result)) return;
                              void listBotSkills({ environmentId, input: { botId } }).then(
                                (listed) => {
                                  if (listed._tag === "Success") setSkills(listed.value.skills);
                                },
                              );
                            });
                          },
                        },
                      ]);
                      return;
                    }
                    Dialog.alert(skill.name, summary);
                  }}
                />
              ))
            )}
          </SettingsSection>
        </>
      ) : null}
      {page === "settings" ? (
        <>
          <BotIconPickerSection environmentId={environmentId} bot={bot} />
          <SettingsSection
            title={gt`Collaboration & skills`}
            footer={gt`Control whether other bots on this host can contact this bot and whether it loads shared skills.`}
          >
            <SettingsSwitchRow
              icon="person.2"
              label={gt`Allow other bots to ask`}
              subtitle={gt`Lets collaborating bots reach this bot via t3_bot_ask.`}
              value={bot.collaborationPolicy !== "off"}
              disabled={busy || !actions.canOperate}
              onValueChange={(enabled) =>
                void updateBotToggle({ collaborationPolicy: enabled ? "all" : "off" })
              }
            />
            <SettingsSwitchRow
              icon="square.grid.2x2"
              label={gt`Shared bot skills`}
              subtitle={gt`Automatically load reusable skills from this host's shared pool.`}
              value={bot.sharedSkillsEnabled}
              disabled={busy || !actions.canOperate}
              onValueChange={(enabled) => void updateBotToggle({ sharedSkillsEnabled: enabled })}
            />
          </SettingsSection>
          <SettingsSection
            title={gt`Folders`}
            footer={gt`Folders are set under Settings, Projects, as for any project.`}
          >
            <ListRow
              icon="folder.fill"
              label={
                folders.length === 0 ? gt`Give it a folder to work in` : gt`Change its folders`
              }
              detail={
                folders.length === 0 ? undefined : folders.map((folder) => folder.name).join(", ")
              }
              onPress={() => navigation.navigate("SettingsProjectOverview")}
            />
          </SettingsSection>
          <SettingsSection
            title={gt`Notifications`}
            footer={gt`Kept on this phone and sent to the hosts it is connected to through the K3 relay, only while relay notifications are on.`}
          >
            <SettingsSwitchRow
              icon="bell.badge"
              label={gt`Tell me when it finishes`}
              subtitle={gt`It still tells you when it needs an approval or an answer.`}
              value={!quiet.quiet}
              disabled={!quiet.loaded}
              onValueChange={(notify) => void quiet.setQuiet(!notify)}
            />
            <ListRow
              icon="bell.badge"
              label={gt`Notifications`}
              onPress={() => navigation.navigate("SettingsNotifications")}
            />
          </SettingsSection>
          <View>
            <Button
              tone="danger"
              fullWidth
              disabled={!actions.canOperate}
              label={gt`Delete bot`}
              onPress={() => actions.remove(bot, () => navigation.goBack())}
            />
          </View>
        </>
      ) : null}
    </ScrollView>
  );
}
