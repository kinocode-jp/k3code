import type { MenuAction } from "@react-native-menu/menu";
import { useNavigation } from "@react-navigation/native";
import { useAtomValue } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import { AsyncResult } from "effect/reactivity";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { staleThreadRowEnvironmentIdsAtom } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  threadAttention,
  sidebarBots,
  toggleBotPin,
} from "@t3tools/client-runtime/state/thread-list";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { sortActiveThreadsByOrderKey } from "@t3tools/client-runtime/state/thread-sort";
import { pendingThreadReason } from "../layout/workspace/tab-badges";
import {
  isListedThreadLineage,
  type Bot,
  type BotId,
  type EnvironmentId,
  type ScopedProjectRef,
  type ThreadId,
} from "@t3tools/contracts";
import {
  DEFAULT_MOBILE_BOTS_LAYOUT,
  type MobileBotsLayout,
} from "../../persistence/mobile-preferences";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { Menu } from "../../components/ui/Menu";
import { threadRowStatusLabel } from "../threads/thread-list-items";
import { botRowEmphasis } from "./bot-row-emphasis";
import { ExternalBotChips, ExternalBotRows, useExternalBotList } from "./ExternalBots";
import { MobileBotIcon } from "./MobileBotIcon";
import { botOfThread, useEnvironmentBots } from "./useBots";
import { useBotMenu } from "./useBotMenu";
import { emptyBotDraft, startBotDraft } from "./bot-draft-state";

export { MobileBotIcon };

function botActivity(threads: ReadonlyArray<EnvironmentThreadShell>): "waiting" | "working" | null {
  if (threads.some((thread) => thread.hasPendingApprovals || thread.hasPendingUserInput)) {
    return "waiting";
  }
  return threads.some((thread) => threadRuntimeIsActive(thread.runtime)) ? "working" : null;
}

function UnreadLabel() {
  const m = useMessages();
  const done = threadRowStatusLabel("ready", { goalActive: false, unread: true });
  return done?.label ? (
    <Text className={cn("text-xs", done.className)}>{m(done.label)}</Text>
  ) : null;
}

export type MobileSidebarPaneMode = "threads" | "bots";

export function useMobileBotsLayout(): MobileBotsLayout {
  const preferences = useAtomValue(mobilePreferencesAtom);
  return AsyncResult.isSuccess(preferences)
    ? (preferences.value.sidebarBotsLayout ?? DEFAULT_MOBILE_BOTS_LAYOUT)
    : DEFAULT_MOBILE_BOTS_LAYOUT;
}

export function MobileBotBookmarkBar(props: {
  readonly environmentId: EnvironmentId | null;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly attentionEnvironmentId: EnvironmentId | null;
  readonly now: string;
  readonly attentionProjects: readonly ScopedProjectRef[] | null;
  readonly selectedThreadKey?: string | null;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
  readonly position: "top" | "bottom";
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const selectTab = useSelectWorkspaceTab();
  const { bots } = useEnvironmentBots(props.environmentId);
  const externalBotCount = useExternalBotList().added.length;
  const botMenu = useBotMenu(props.environmentId ?? ("" as EnvironmentId));
  const preferences = useAtomValue(mobilePreferencesAtom);
  const pins = AsyncResult.isSuccess(preferences) ? (preferences.value.pinnedBotKeys ?? []) : [];

  const { threadsByBotId, threadById } = useMemo(() => {
    const byBot = new Map<string, Array<EnvironmentThreadShell>>();
    const byId = new Map<ThreadId, EnvironmentThreadShell>();
    if (props.environmentId === null || bots.length === 0) {
      return { threadsByBotId: byBot, threadById: byId };
    }
    for (const thread of props.threads) {
      if (thread.environmentId !== props.environmentId) continue;
      if (thread.archivedAt !== null || !isListedThreadLineage(thread.lineage)) continue;
      const bot = botOfThread(bots, thread);
      if (bot === null) continue;
      byId.set(thread.id, thread);
      const list = byBot.get(bot.id);
      if (list === undefined) byBot.set(bot.id, [thread]);
      else list.push(thread);
    }
    return { threadsByBotId: byBot, threadById: byId };
  }, [bots, props.environmentId, props.threads]);

  if (props.environmentId === null) return null;
  const environmentId = props.environmentId;
  const visibleBots = sidebarBots(bots, threadsByBotId, pins, environmentId, true);
  const hasBots = visibleBots.length > 0 || externalBotCount > 0;

  const openThreadById = (threadId: ThreadId) => {
    const thread = threadById.get(threadId);
    if (thread !== undefined) {
      props.onSelectThread(thread);
      return;
    }
    selectDetail({
      name: "Thread",
      params: { environmentId: String(environmentId), threadId: String(threadId) },
    });
  };

  const startBot = () => {
    startBotDraft(emptyBotDraft(environmentId));
    navigation.navigate("SettingsBotNew", { environmentId });
  };

  return (
    <View
      className={cn(
        "flex-row items-center gap-1.5 bg-surface-primary px-3 py-1.5",
        props.position === "top"
          ? "border-b border-border-subtle"
          : "border-t border-border-subtle",
      )}
    >
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        className="min-w-0 flex-1"
        contentContainerClassName="flex-row items-center gap-1.5 pr-2"
      >
        {hasBots ? (
          visibleBots.map((bot) => {
            const botThreads = sortActiveThreadsByOrderKey(threadsByBotId.get(bot.id) ?? []);
            let attentionCount = 0;
            let unreadCount = 0;
            for (const thread of botThreads) {
              if (threadAttention(thread, props.now)) attentionCount += 1;
              else if (
                thread.settledOverride !== "settled" &&
                pendingThreadReason(thread, props.now)
              )
                unreadCount += 1;
            }
            const activity = botActivity(botThreads);
            const isBotSelected =
              props.selectedThreadKey === scopedThreadKey(environmentId, bot.homeThreadId) ||
              botThreads.some(
                (t) => scopedThreadKey(environmentId, t.id) === props.selectedThreadKey,
              );
            const openBotThreads = botThreads.filter((t) => t.settledOverride !== "settled");
            const threadAction = (thread: EnvironmentThreadShell) => ({
              id: `thread:${thread.id}`,
              title: thread.title.trim() || bot.name,
              state:
                props.selectedThreadKey === scopedThreadKey(environmentId, thread.id)
                  ? ("on" as const)
                  : ("off" as const),
            });
            // 開いている会話は、対応済みでも折りたたまない。
            const shownThreads = botThreads.filter(
              (t) =>
                t.settledOverride !== "settled" ||
                props.selectedThreadKey === scopedThreadKey(environmentId, t.id),
            );
            const foldedThreads = botThreads.filter((t) => !shownThreads.includes(t));
            const menuActions = [
              ...(botThreads.length === 0
                ? [
                    {
                      id: `thread:${bot.homeThreadId}`,
                      title: bot.name,
                    },
                  ]
                : shownThreads.map(threadAction)),
              ...(foldedThreads.length === 0
                ? []
                : [
                    {
                      id: "settled",
                      title: `${gt({ context: "sidebar section" })`Settled`} ${foldedThreads.length}`,
                      subactions: foldedThreads.map(threadAction),
                    },
                  ]),
              {
                id: "new-conversation",
                title: gt`New conversation`,
                attributes: { disabled: !botMenu.canOperate },
              },
              {
                id: "bot-settings",
                title: gt`Bot settings`,
              },
            ];
            return (
              <MobileBotBookmarkChip
                key={bot.id}
                bot={bot}
                environmentId={environmentId}
                position={props.position}
                threadCount={openBotThreads.length}
                attentionCount={attentionCount}
                unreadCount={unreadCount}
                activity={activity}
                isBotSelected={isBotSelected}
                menuActions={menuActions}
                onSelectAction={(actionId) => {
                  if (actionId.startsWith("thread:")) {
                    openThreadById(actionId.slice("thread:".length) as ThreadId);
                    return;
                  }
                  if (actionId === "new-conversation") {
                    botMenu.onPressAction(bot, "conversation");
                    return;
                  }
                  if (actionId === "bot-settings") {
                    botMenu.openSettings(bot);
                  }
                }}
              />
            );
          })
        ) : (
          <Pressable
            accessibilityRole="button"
            disabled={!botMenu.canOperate}
            onPress={startBot}
            className="min-h-[36px] flex-row items-center gap-1.5 rounded-full border border-border-subtle px-3 py-1.5 active:opacity-70"
          >
            <SymbolView
              name="plus"
              size={13}
              tintColorClassName="accent-primary"
              type="monochrome"
            />
            <Text className="text-xs text-primary">{gt`New bot`}</Text>
          </Pressable>
        )}
        <ExternalBotChips />
      </ScrollView>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`New bot`}
        disabled={!botMenu.canOperate}
        onPress={startBot}
        className="size-[36px] items-center justify-center active:opacity-70"
      >
        <SymbolView
          name="plus"
          size={14}
          tintColorClassName={botMenu.canOperate ? "accent-icon" : "accent-icon-subtle"}
          type="monochrome"
        />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Manage bots`}
        onPress={() => selectTab("bots")}
        className="size-[36px] items-center justify-center active:opacity-70"
      >
        <SymbolView
          name="square.grid.2x2"
          size={14}
          tintColorClassName="accent-icon"
          type="monochrome"
        />
      </Pressable>
    </View>
  );
}

/**
 * Collapsible Bots section shown above the regular thread list on mobile so bot threads stay
 * separate from ordinary project threads.
 */
export function MobileBotsSection(props: {
  readonly environmentId: EnvironmentId | null;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly attentionEnvironmentId: EnvironmentId | null;
  readonly now: string;
  readonly attentionProjects: readonly ScopedProjectRef[] | null;
  readonly selectedThreadKey?: string | null;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
  readonly switcherMode?: MobileSidebarPaneMode;
  readonly onSelectSwitcherMode?: (mode: MobileSidebarPaneMode) => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const selectTab = useSelectWorkspaceTab();
  const { bots } = useEnvironmentBots(props.environmentId);
  const externalBotCount = useExternalBotList().added.length;
  const botMenu = useBotMenu(props.environmentId ?? ("" as EnvironmentId));
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const preferencesLoaded = AsyncResult.isSuccess(preferences);
  const pins = preferencesLoaded ? (preferences.value.pinnedBotKeys ?? []) : [];
  const collapsedBotKeys = preferencesLoaded ? (preferences.value.collapsedBotKeys ?? []) : [];
  const collapsedBotKeySet = useMemo(() => new Set(collapsedBotKeys), [collapsedBotKeys]);
  const botsLayout: MobileBotsLayout = preferencesLoaded
    ? (preferences.value.sidebarBotsLayout ?? DEFAULT_MOBILE_BOTS_LAYOUT)
    : DEFAULT_MOBILE_BOTS_LAYOUT;
  const expanded = preferencesLoaded && preferences.value.sidebarBotsSectionExpanded !== false;
  const syncing = useAtomValue(
    staleThreadRowEnvironmentIdsAtom,
    (ids) => props.environmentId !== null && ids.has(props.environmentId),
  );
  const [inbox, setInbox] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [expandedSettledBotIds, setExpandedSettledBotIds] = useState<ReadonlySet<BotId>>(
    () => new Set(),
  );

  const { threadsByBotId, threadById } = useMemo(() => {
    const byBot = new Map<string, Array<EnvironmentThreadShell>>();
    const byId = new Map<ThreadId, EnvironmentThreadShell>();
    if (props.environmentId === null || bots.length === 0) {
      return { threadsByBotId: byBot, threadById: byId };
    }
    for (const thread of props.threads) {
      if (thread.environmentId !== props.environmentId) continue;
      if (thread.archivedAt !== null || !isListedThreadLineage(thread.lineage)) continue;
      const bot = botOfThread(bots, thread);
      if (bot === null) continue;
      byId.set(thread.id, thread);
      const list = byBot.get(bot.id);
      if (list === undefined) byBot.set(bot.id, [thread]);
      else list.push(thread);
    }
    return { threadsByBotId: byBot, threadById: byId };
  }, [bots, props.environmentId, props.threads]);

  const attention = props.threads.filter(
    (t) =>
      (props.attentionEnvironmentId === null || t.environmentId === props.attentionEnvironmentId) &&
      (!props.attentionProjects ||
        props.attentionProjects.some(
          (ref) => ref.environmentId === t.environmentId && ref.projectId === t.projectId,
        )) &&
      isListedThreadLineage(t.lineage) &&
      threadAttention(t, props.now),
  );
  if (props.environmentId === null) return null;
  const needsAttention = new Set(attention);
  const isSwitcherMode = botsLayout === "switcher" && props.onSelectSwitcherMode !== undefined;
  const switcherPane: MobileSidebarPaneMode = props.switcherMode ?? "threads";
  const showBotsList = botsLayout === "inline" || (isSwitcherMode && switcherPane === "bots");
  const isStandalone = isSwitcherMode && switcherPane === "bots";
  const visibleBots = sidebarBots(
    bots,
    threadsByBotId,
    pins,
    props.environmentId,
    isStandalone || showAll,
  );
  const botAttentionCount = bots.reduce(
    (sum, bot) =>
      sum +
      (threadsByBotId.get(bot.id) ?? []).filter((thread) => needsAttention.has(thread)).length,
    0,
  );
  const botWorking = bots.some(
    (bot) => botActivity(threadsByBotId.get(bot.id) ?? []) === "working",
  );

  const environmentId = props.environmentId;
  const startBot = () => {
    startBotDraft(emptyBotDraft(environmentId));
    navigation.navigate("SettingsBotNew", { environmentId });
  };

  const openThreadById = (threadId: ThreadId) => {
    const thread = threadById.get(threadId);
    if (thread !== undefined) {
      props.onSelectThread(thread);
      return;
    }
    selectDetail({
      name: "Thread",
      params: { environmentId: String(environmentId), threadId: String(threadId) },
    });
  };

  const toggleSectionExpanded = () => {
    void savePreferences({
      transform: (current) => ({
        sidebarBotsSectionExpanded: current.sidebarBotsSectionExpanded === false,
      }),
    });
  };

  const toggleBotCollapsed = (botKey: string) => {
    void savePreferences({
      transform: (current) => {
        const next = new Set(current.collapsedBotKeys ?? []);
        if (!next.delete(botKey)) next.add(botKey);
        return { collapsedBotKeys: [...next] };
      },
    });
  };

  const toggleBotSettled = (botId: BotId) => {
    setExpandedSettledBotIds((current) => {
      const next = new Set(current);
      if (next.has(botId)) next.delete(botId);
      else next.add(botId);
      return next;
    });
  };

  const renderChildThread = (bot: Bot, thread: EnvironmentThreadShell) => {
    const threadKey = scopedThreadKey(environmentId, thread.id);
    const isSelected = props.selectedThreadKey === threadKey;
    const isSettled = thread.settledOverride === "settled";
    const threadActivity = botActivity([thread]);
    const emphasis = botRowEmphasis([thread], {
      now: props.now,
      selected: isSelected,
      syncing,
    });
    return (
      <Pressable
        key={thread.id}
        accessibilityRole="button"
        onPress={() => props.onSelectThread(thread)}
        className={cn(
          "min-h-[48px] flex-row items-center gap-2 rounded-lg py-1.5 pl-6 pr-3 active:opacity-70",
          emphasis.faded ? "opacity-55" : isSettled && !isSelected && "opacity-70",
          isSelected && "bg-surface-secondary",
        )}
      >
        <MobileBotIcon
          botId={bot.id}
          environmentId={environmentId}
          projectId={bot.projectId}
          botName={bot.name}
          size={13}
        />
        <Text className={cn("min-w-0 flex-1 text-xs", emphasis.titleClassName)} numberOfLines={1}>
          {thread.title}
        </Text>
        {threadActivity !== null ? (
          <View
            accessibilityLabel={threadActivity === "waiting" ? gt`Waiting` : gt`Working`}
            className={cn(
              "h-1.5 w-1.5 rounded-full",
              threadActivity === "waiting" ? "bg-warning" : "bg-info",
            )}
          />
        ) : emphasis.unread ? (
          <UnreadLabel />
        ) : null}
      </Pressable>
    );
  };

  if ((botsLayout === "tab" || botsLayout === "bar-bottom") && attention.length === 0) {
    return null;
  }

  return (
    <View className="mb-2 border-b border-border-subtle pb-2">
      {isSwitcherMode ? (
        <View className="mx-4 mb-2 flex-row rounded-xl bg-surface-secondary p-1">
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: switcherPane === "threads" }}
            onPress={() => props.onSelectSwitcherMode?.("threads")}
            className={cn(
              "min-h-[40px] flex-1 flex-row items-center justify-center gap-1.5 rounded-lg px-3",
              switcherPane === "threads" && "bg-surface-primary",
            )}
          >
            <Text
              className={cn(
                "text-sm",
                switcherPane === "threads"
                  ? "font-semibold text-foreground"
                  : "text-foreground-muted",
              )}
            >
              {gt`Threads`}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: switcherPane === "bots" }}
            onPress={() => props.onSelectSwitcherMode?.("bots")}
            className={cn(
              "min-h-[40px] flex-1 flex-row items-center justify-center gap-1.5 rounded-lg px-3",
              switcherPane === "bots" && "bg-surface-primary",
            )}
          >
            <SymbolView
              name="robot"
              size={14}
              tintColorClassName={switcherPane === "bots" ? "accent-icon" : "accent-icon-muted"}
              type="monochrome"
            />
            <Text
              className={cn(
                "text-sm",
                switcherPane === "bots" ? "font-semibold text-foreground" : "text-foreground-muted",
              )}
            >
              {gt`Bots`}
            </Text>
            {botAttentionCount > 0 ? (
              <View className="h-1.5 w-1.5 rounded-full bg-warning" />
            ) : botWorking ? (
              <View className="h-1.5 w-1.5 rounded-full bg-info" />
            ) : bots.length > 0 ? (
              <Text className="text-xs text-foreground-muted">{bots.length}</Text>
            ) : null}
          </Pressable>
        </View>
      ) : null}
      {botsLayout === "bar-top" ? (
        <MobileBotBookmarkBar
          environmentId={props.environmentId}
          threads={props.threads}
          attentionEnvironmentId={props.attentionEnvironmentId}
          now={props.now}
          attentionProjects={props.attentionProjects}
          selectedThreadKey={props.selectedThreadKey}
          onSelectThread={props.onSelectThread}
          position="top"
        />
      ) : null}
      {attention.length > 0 ? (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: inbox }}
            onPress={() => setInbox(!inbox)}
            className="min-h-[48px] flex-row items-center gap-2 px-5 py-2"
          >
            <SymbolView
              name={inbox ? "chevron.down" : "chevron.right"}
              size={12}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
            <Text className="flex-1 text-xs font-semibold text-foreground">{gt`Needs attention`}</Text>
            <Text className="text-xs text-warning">{attention.length}</Text>
          </Pressable>
          {inbox
            ? attention.map((t) => {
                const bot = t.environmentId === environmentId ? botOfThread(bots, t) : null;
                const reason = threadAttention(t, props.now);
                return (
                  <Pressable
                    key={scopedThreadKey(t.environmentId, t.id)}
                    accessibilityRole="button"
                    onPress={() => props.onSelectThread(t)}
                    className="min-h-[48px] flex-row items-center gap-2 px-5 py-2"
                  >
                    {bot ? (
                      <MobileBotIcon
                        botId={bot.id}
                        environmentId={environmentId}
                        projectId={bot.projectId}
                        botName={bot.name}
                        size={14}
                      />
                    ) : null}
                    <Text
                      numberOfLines={1}
                      className="flex-1 font-t3-medium text-sm text-foreground"
                    >
                      {bot ? bot.name + " / " : null}
                      {t.title}
                    </Text>
                    <Text className="text-xs text-warning">
                      {reason === "approval"
                        ? gt`Approval`
                        : reason === "question"
                          ? gt`Question`
                          : gt`Failed`}
                    </Text>
                  </Pressable>
                );
              })
            : null}
        </>
      ) : null}
      {showBotsList ? (
        <>
          <View className="flex-row items-center">
            {isStandalone ? (
              <View className="min-h-[48px] min-w-0 flex-1 flex-row items-center gap-2 py-2 pl-5">
                <SymbolView
                  name="robot"
                  size={14}
                  tintColorClassName="accent-icon-muted"
                  type="monochrome"
                />
                <Text className="flex-1 text-xs font-semibold uppercase tracking-wide text-foreground-muted">
                  {gt`Bots`}
                </Text>
                {bots.length + externalBotCount ? (
                  <Text className="text-xs text-foreground-muted">
                    {bots.length + externalBotCount}
                  </Text>
                ) : null}
              </View>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                onPress={toggleSectionExpanded}
                className="min-h-[48px] min-w-0 flex-1 flex-row items-center gap-2 py-2 pl-5 active:opacity-70"
              >
                <SymbolView
                  name={expanded ? "chevron.down" : "chevron.right"}
                  size={12}
                  tintColorClassName="accent-icon-muted"
                  type="monochrome"
                />
                <SymbolView
                  name="robot"
                  size={14}
                  tintColorClassName="accent-icon-muted"
                  type="monochrome"
                />
                <Text className="flex-1 text-xs font-semibold uppercase tracking-wide text-foreground-muted">
                  {gt`Bots`}
                </Text>
                {bots.length + externalBotCount ? (
                  <Text className="text-xs text-foreground-muted">
                    {bots.length + externalBotCount}
                  </Text>
                ) : null}
              </Pressable>
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Manage bots`}
              onPress={() => selectTab("bots")}
              className="size-[48px] items-center justify-center active:opacity-70"
            >
              <SymbolView
                name="square.grid.2x2"
                size={14}
                tintColorClassName="accent-icon"
                type="monochrome"
              />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`New bot`}
              disabled={!botMenu.canOperate}
              onPress={startBot}
              className="size-[48px] items-center justify-center active:opacity-70"
            >
              <SymbolView
                name="plus"
                size={14}
                tintColorClassName={botMenu.canOperate ? "accent-icon" : "accent-icon-subtle"}
                type="monochrome"
              />
            </Pressable>
          </View>
          {isStandalone || expanded ? (
            <View className="gap-0.5 px-3">
              {visibleBots.map((bot: Bot) => {
                const botThreads = threadsByBotId.get(bot.id) ?? [];
                const pinKey = environmentId + ":" + bot.id;
                const pinned = pins.includes(pinKey);
                const isNested = botThreads.length >= 2;
                const isCollapsed = isNested && collapsedBotKeySet.has(pinKey);
                const isExpanded = isNested && preferencesLoaded && !isCollapsed;
                const count = botThreads.filter((t) => needsAttention.has(t)).length;
                const sortedThreads = isExpanded ? sortActiveThreadsByOrderKey(botThreads) : [];
                const activeThreads = sortedThreads.filter(
                  (thread) => thread.settledOverride !== "settled",
                );
                const settledThreads = sortedThreads.filter(
                  (thread) => thread.settledOverride === "settled",
                );
                const settledExpanded = expandedSettledBotIds.has(bot.id);
                const visibleSettledThreads = settledExpanded
                  ? settledThreads
                  : settledThreads.filter(
                      (thread) =>
                        scopedThreadKey(environmentId, thread.id) === props.selectedThreadKey,
                    );
                const activity = botActivity(botThreads);
                const directThreadId =
                  botThreads.length === 1 ? botThreads[0]!.id : bot.homeThreadId;
                const directKey = scopedThreadKey(environmentId, directThreadId);
                const isDirectSelected = props.selectedThreadKey === directKey;
                const hasSelectedChild = botThreads.some(
                  (t) => scopedThreadKey(environmentId, t.id) === props.selectedThreadKey,
                );
                const emphasis = botRowEmphasis(botThreads, {
                  now: props.now,
                  selected: isNested ? isCollapsed && hasSelectedChild : isDirectSelected,
                  syncing,
                });
                return (
                  <View key={bot.id}>
                    <View
                      className={cn(
                        "flex-row items-center rounded-xl",
                        ((!isNested && isDirectSelected) || (isCollapsed && hasSelectedChild)) &&
                          "bg-surface-secondary",
                      )}
                    >
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={isNested ? bot.name : gt`Open ${{ name: bot.name }}`}
                        accessibilityState={isNested ? { expanded: isExpanded } : undefined}
                        accessibilityHint={gt`Long press for bot settings`}
                        onPress={() =>
                          isNested ? toggleBotCollapsed(pinKey) : openThreadById(directThreadId)
                        }
                        onLongPress={() => botMenu.openSettings(bot)}
                        className={cn(
                          "min-h-[48px] min-w-0 flex-1 flex-row items-center gap-2 px-2.5 py-2 active:opacity-70",
                          !isNested && emphasis.faded && "opacity-55",
                        )}
                      >
                        {isNested ? (
                          <SymbolView
                            name={isExpanded ? "chevron.down" : "chevron.right"}
                            size={12}
                            tintColorClassName="accent-icon-muted"
                            type="monochrome"
                          />
                        ) : null}
                        <MobileBotIcon
                          botId={bot.id}
                          environmentId={environmentId}
                          projectId={bot.projectId}
                          botName={bot.name}
                          size={16}
                        />
                        <View className="min-w-0 flex-1">
                          <Text
                            className={cn("text-sm", emphasis.titleClassName)}
                            numberOfLines={1}
                          >
                            {bot.name}
                          </Text>
                        </View>
                        {count ? (
                          <Text className="text-xs text-warning">
                            {gt`Needs attention`} {count}
                          </Text>
                        ) : activity === "working" ? (
                          <Text className="text-xs text-foreground-muted">{gt`Working`}</Text>
                        ) : emphasis.unread && !isExpanded ? (
                          <UnreadLabel />
                        ) : isNested ? (
                          <Text className="text-xs text-foreground-muted">
                            {botThreads.filter((t) => t.settledOverride !== "settled").length ||
                              null}
                          </Text>
                        ) : null}
                      </Pressable>
                      {AsyncResult.isSuccess(preferences) ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={
                            pinned
                              ? gt({ context: "verb, thread action" })`Unpin`
                              : gt({ context: "verb, thread action" })`Pin`
                          }
                          onPress={() =>
                            void Effect.runPromiseExit(
                              saveMobilePreferences.run(appAtomRegistry, {
                                pinnedBotKeys: toggleBotPin(pins, pinKey),
                              }),
                            )
                          }
                          className="size-[48px] items-center justify-center"
                        >
                          <SymbolView
                            name={pinned ? "pin.slash" : "pin"}
                            size={14}
                            tintColorClassName={pinned ? "accent-icon" : "accent-icon-muted"}
                            type="monochrome"
                          />
                        </Pressable>
                      ) : null}
                      <Menu
                        actions={botMenu.menuActions}
                        onPressAction={({ nativeEvent }) =>
                          botMenu.onPressAction(bot, nativeEvent.event)
                        }
                      >
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={gt`Actions for ${{ name: bot.name }}`}
                          className="size-[48px] items-center justify-center active:opacity-70"
                        >
                          <SymbolView
                            name="ellipsis"
                            size={16}
                            tintColorClassName="accent-icon-muted"
                            type="monochrome"
                          />
                        </Pressable>
                      </Menu>
                    </View>
                    {isExpanded ? (
                      <>
                        {activeThreads.map((thread) => renderChildThread(bot, thread))}
                        {settledThreads.length > 0 ? (
                          <>
                            <Pressable
                              accessibilityRole="button"
                              accessibilityState={{ expanded: settledExpanded }}
                              onPress={() => toggleBotSettled(bot.id)}
                              className="min-h-[48px] flex-row items-center gap-1.5 rounded-lg py-1 pl-6 pr-3 active:opacity-70"
                            >
                              <SymbolView
                                name={settledExpanded ? "chevron.down" : "chevron.right"}
                                size={10}
                                tintColorClassName="accent-icon-muted"
                                type="monochrome"
                              />
                              <Text className="text-xs text-foreground-muted">
                                {gt({ context: "thread list section" })`Settled`}{" "}
                                {settledThreads.length}
                              </Text>
                            </Pressable>
                            {visibleSettledThreads.map((thread) => renderChildThread(bot, thread))}
                          </>
                        ) : null}
                      </>
                    ) : null}
                  </View>
                );
              })}
              <ExternalBotRows />
              {bots.length === 0 ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={!botMenu.canOperate}
                  onPress={startBot}
                  className="min-h-[48px] flex-row items-center gap-2 px-2.5 py-2 active:opacity-70"
                >
                  <SymbolView
                    name="plus"
                    size={14}
                    tintColorClassName="accent-primary"
                    type="monochrome"
                  />
                  <Text className="text-sm text-primary">{gt`New bot`}</Text>
                </Pressable>
              ) : null}
              {!isStandalone && (showAll || visibleBots.length < bots.length) ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setShowAll(!showAll)}
                  className="min-h-[48px] justify-center px-3 py-2"
                >
                  <Text className="text-xs text-foreground-muted">
                    {showAll ? gt`Show less` : gt`All bots`}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

function MobileBotBookmarkChip(props: {
  readonly bot: Bot;
  readonly environmentId: EnvironmentId;
  readonly position: "top" | "bottom";
  readonly threadCount: number;
  readonly attentionCount: number;
  readonly unreadCount: number;
  readonly activity: "waiting" | "working" | null;
  readonly isBotSelected: boolean;
  readonly menuActions: MenuAction[];
  readonly onSelectAction: (actionId: string) => void;
}) {
  const {
    bot,
    environmentId,
    position,
    threadCount,
    attentionCount,
    unreadCount,
    activity,
    isBotSelected,
    menuActions,
    onSelectAction,
  } = props;
  const nudgeY = useSharedValue(0);
  const prevCountsRef = useRef<{ attention: number; unread: number } | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Trigger a finite directional nudge when a new bot notification arrives on the top or bottom bar.
  useEffect(() => {
    const prev = prevCountsRef.current;
    prevCountsRef.current = { attention: attentionCount, unread: unreadCount };
    if (prev === null) return;
    if (attentionCount > prev.attention || unreadCount > prev.unread) {
      const delta = position === "top" ? 4 : -4;
      nudgeY.value = withSequence(
        withTiming(delta, { duration: 150 }),
        withTiming(0, { duration: 160 }),
        withTiming(delta * 0.75, { duration: 140 }),
        withTiming(0, { duration: 160 }),
      );
    }
  }, [attentionCount, nudgeY, position, unreadCount]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: nudgeY.value }],
  }));

  return (
    <Animated.View style={animatedStyle}>
      <Menu
        title={bot.name}
        actions={menuActions}
        onPressAction={({ nativeEvent }) => onSelectAction(nativeEvent.event)}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={bot.name}
          className={cn(
            "min-h-[36px] flex-row items-center gap-1.5 rounded-full border px-3 py-1.5 active:opacity-70",
            attentionCount > 0
              ? "border-warning bg-warning/15"
              : unreadCount > 0
                ? "border-primary bg-primary/10"
                : isBotSelected
                  ? "border-border-subtle bg-surface-secondary"
                  : "border-border-subtle bg-surface-primary",
          )}
        >
          <MobileBotIcon
            botId={bot.id}
            environmentId={environmentId}
            projectId={bot.projectId}
            botName={bot.name}
            size={14}
          />
          <Text
            className={cn(
              "max-w-[120px] text-xs text-foreground",
              (isBotSelected || attentionCount > 0 || unreadCount > 0) && "font-semibold",
            )}
            numberOfLines={1}
          >
            {bot.name}
          </Text>
          {attentionCount > 0 ? (
            <View className="min-w-[18px] items-center justify-center rounded-full bg-warning px-1.5 py-0.5">
              <Text className="text-[10px] font-bold text-warning-foreground">
                {attentionCount + unreadCount}
              </Text>
            </View>
          ) : unreadCount > 0 ? (
            <View className="min-w-[18px] items-center justify-center rounded-full bg-primary px-1.5 py-0.5">
              <Text className="text-[10px] font-bold text-primary-foreground">{unreadCount}</Text>
            </View>
          ) : activity === "working" ? (
            <View className="h-1.5 w-1.5 rounded-full bg-info" />
          ) : threadCount >= 2 ? (
            <Text className="text-xs text-foreground-muted">{threadCount}</Text>
          ) : null}
          <SymbolView
            name="chevron.down"
            size={10}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        </Pressable>
      </Menu>
    </Animated.View>
  );
}
