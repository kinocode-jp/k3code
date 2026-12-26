import { threadListEnvironmentsAtom } from "../../state/presentation";
import { visibleBotRows } from "@t3tools/shared/k3GuideBot";
import { EXTERNAL_BOTS } from "@t3tools/client-runtime/external-bots";
import { useAtomValue } from "@effect/atom-react";
import type { MenuAction } from "@react-native-menu/menu";
import { useNavigation } from "@react-navigation/native";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  sidebarBots,
  threadAttention,
  toggleBotPin,
} from "@t3tools/client-runtime/state/thread-list";
import {
  resolveThreadActivityTimestamp,
  sortActiveThreadsByOrderKey,
} from "@t3tools/client-runtime/state/thread-sort";
import { resolveThreadListRowStatus } from "@t3tools/client-runtime/state/thread-status";
import {
  isListedThreadLineage,
  type Bot,
  type BotId,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { AsyncResult } from "effect/reactivity";
import { msg, useGT, useMessages } from "gt-react-native";
import { use, useMemo, useState } from "react";
import {
  Pressable,
  ScrollView as HorizontalScrollView,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { RelativeTime } from "../../components/RelativeTime";
import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction, AppBarMenu } from "../../components/ui/AppBar.types";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { Menu } from "../../components/ui/Menu";
import { ScreenContent } from "../../components/ui/ScreenContent";
import {
  ScreenScrollView as ScrollView,
  ScreenScrollViewBottomInset,
  ScreenScrollViewSurface,
} from "../../components/ui/ScreenScrollView";
import { cn } from "../../lib/cn";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useDeviceType } from "../../native/native-layout-metrics";
import { NativePrimaryColumnContext } from "../../native/v5-workspace-context";
import {
  DEFAULT_MOBILE_BOTS_LIST_STYLE,
  MOBILE_BOTS_LIST_STYLES,
  nextMobileBotsListStyle,
  type MobileBotsListStyle,
} from "../../persistence/mobile-preferences";
import { appAtomRegistry } from "../../state/atom-registry";
import { useVisibleThreadShells } from "../../state/entities";
import { staleThreadRowEnvironmentIdsAtom } from "../../state/threads";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { ThreadSwipeable } from "../home/thread-swipe-actions";
import { buildThreadTitleRegenerationMenuItems } from "../threads/thread-title-regeneration-menu";
import { useThreadListActions } from "../home/useThreadListActions";
import { useCompactWorkspaceTabs } from "../layout/workspace/useSystemWorkspaceTabBar";
import { useSettingsEnvironmentMenu } from "../settings/components/SettingsEnvironmentFilterHeader";
import { useSettingsEnvironmentFilter } from "../settings/settings-environment-filter";
import { useSidebarRowThreadKey } from "../threads/useSidebarRowThreadKey";
import { useScaledTextRole } from "../settings/appearance/useScaledTextRole";
import { useThreadListNow } from "../threads/use-thread-list-now";
import { emptyBotDraft, startBotDraft } from "./bot-draft-state";
import { ExternalBotRows, useOpenExternalBot } from "./ExternalBots";
import { MobileBotIcon } from "./MobileBotsSection";
import { botRowEmphasis } from "./bot-row-emphasis";
import { useBotActions } from "./useBotActions";
import { useBotMenu } from "./useBotMenu";
import { pendingThreadReason } from "../layout/workspace/tab-badges";
import { botOfThread, useConnectedBots, useEnvironmentBots } from "./useBots";

const BOT_LIST_STYLE_MENU_LABELS: Record<MobileBotsListStyle, string> = {
  flat: msg("Thread list (default)"),
  adjacent: msg("By bot, conversations only"),
  grouped: msg("Nested under bot names"),
};

type ThreadActivityKind = "approval" | "question" | "failed" | "working" | "unread" | null;

function threadActivityKind(thread: EnvironmentThreadShell, now: string): ThreadActivityKind {
  const attention = threadAttention(thread, now);
  if (attention !== null) return attention;
  const status = resolveThreadListRowStatus(thread);
  if (status === "working" || status === "connecting") return "working";
  if (status === "failed") return "failed";
  return pendingThreadReason(thread, now) === null ? null : "unread";
}

function summarizeBotThreads(threads: ReadonlyArray<EnvironmentThreadShell>, now: string) {
  let attentionCount = 0;
  let attentionKind: "approval" | "question" | "failed" | null = null;
  let working = false;
  let unread = false;
  for (const thread of threads) {
    const pending = pendingThreadReason(thread, now);
    const attention = pending ? threadAttention(thread, now) : null;
    if (attention !== null) {
      attentionCount += 1;
      if (attentionKind === null) attentionKind = attention;
      continue;
    }
    const status = resolveThreadListRowStatus(thread);
    if (status === "working" || status === "connecting") {
      working = true;
    } else if (pending) {
      unread = true;
    }
  }
  return { attentionCount, attentionKind, working, unread };
}

function StatusPillOrTime(props: {
  readonly activity: ThreadActivityKind;
  readonly timestamp: string | null;
}) {
  const gt = useGT();
  if (props.activity === "approval") {
    return (
      <View className="rounded-full bg-warning/15 px-2 py-0.5">
        <Text className="text-[11px] font-semibold text-warning">{gt`Approval`}</Text>
      </View>
    );
  }
  if (props.activity === "question") {
    return (
      <View className="rounded-full bg-warning/15 px-2 py-0.5">
        <Text className="text-[11px] font-semibold text-warning">{gt`Question`}</Text>
      </View>
    );
  }
  if (props.activity === "failed") {
    return (
      <View className="rounded-full bg-danger/15 px-2 py-0.5">
        <Text className="text-[11px] font-semibold text-danger-foreground">{gt`Failed`}</Text>
      </View>
    );
  }
  if (props.activity === "working") {
    return (
      <View className="rounded-full bg-info/15 px-2 py-0.5">
        <Text className="text-[11px] font-semibold text-info">{gt`Working`}</Text>
      </View>
    );
  }
  if (props.timestamp !== null) {
    return (
      <Text className="text-xs text-foreground-muted">
        <RelativeTime timestamp={props.timestamp} />
      </Text>
    );
  }
  return null;
}

/**
 * モバイルのボットタブ。
 * デフォルトは通常スレッド一覧と同じフラット表示＋上部ボット絞り込みチップ（案B）。
 * ヘッダーボタンまたはオプションメニューから、ボットごとのグループカード＋ツリー線表示（案A）へ即切替できる。
 */
export function BotsHubScreen() {
  const gt = useGT();
  const resolve = useMessages();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const navigation = useNavigation();
  const openExternalBot = useOpenExternalBot();
  const deviceType = useDeviceType();
  const compactTabs = useCompactWorkspaceTabs();
  const primaryColumn = use(NativePrimaryColumnContext);
  const selectedThreadKey = useSidebarRowThreadKey(primaryColumn?.selectedThreadKey ?? null);
  const { availableTargets, selectedTargets } = useSettingsEnvironmentFilter();
  const environmentMenu = useSettingsEnvironmentMenu();
  const shells = useVisibleThreadShells();
  const now = useThreadListNow(shells);
  const [searchQuery, setSearchQuery] = useState("");
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const listStyle: MobileBotsListStyle = AsyncResult.isSuccess(preferencesResult)
    ? (preferencesResult.value.botsListStyle ?? DEFAULT_MOBILE_BOTS_LIST_STYLE)
    : DEFAULT_MOBILE_BOTS_LIST_STYLE;
  const pins = AsyncResult.isSuccess(preferencesResult)
    ? (preferencesResult.value.pinnedBotKeys ?? [])
    : [];
  const collapsedBotKeys = AsyncResult.isSuccess(preferencesResult)
    ? (preferencesResult.value.collapsedBotKeys ?? [])
    : [];
  const collapsedBotKeySet = useMemo(() => new Set(collapsedBotKeys), [collapsedBotKeys]);
  const toggleBotCollapsed = (botKey: string) => {
    void savePreferences({
      transform: (current) => {
        const next = new Set(current.collapsedBotKeys ?? []);
        if (!next.delete(botKey)) next.add(botKey);
        return { collapsedBotKeys: [...next] };
      },
    });
  };

  const primaryEnvironmentId = selectedTargets[0]?.environmentId ?? null;
  const connectedBots = useConnectedBots();
  const selectedHosts = new Map(
    selectedTargets.map(
      ({ environmentId }) => [environmentId, connectedBots.get(environmentId) ?? []] as const,
    ),
  );
  const visible = visibleBotRows(selectedHosts, primaryEnvironmentId);
  const canCreateInPrimary = useAtomValue(
    serverEnvironment.createBot.permissionAtom(primaryEnvironmentId),
  );
  const startNewBot = (environmentId: EnvironmentId) => {
    startBotDraft(emptyBotDraft(environmentId));
    navigation.navigate("SettingsBotNew", { environmentId });
  };

  const next = nextMobileBotsListStyle(listStyle);
  const toggleListStyle = () => {
    void savePreferences({ botsListStyle: next });
  };

  const actions: ReadonlyArray<AppBarAction> = [
    {
      accessibilityLabel:
        next === "flat"
          ? gt`Switch to flat thread list`
          : next === "grouped"
            ? gt`Switch to grouped bot view`
            : resolve(BOT_LIST_STYLE_MENU_LABELS.adjacent),
      icon:
        next === "grouped"
          ? "folder"
          : next === "flat"
            ? "line.3.horizontal"
            : "list.bullet.indent",
      onPress: toggleListStyle,
    },
    ...(primaryEnvironmentId
      ? [
          {
            accessibilityLabel: gt`New bot`,
            icon: "plus" as const,
            disabled: !canCreateInPrimary,
            onPress: () => startNewBot(primaryEnvironmentId),
          },
        ]
      : []),
  ];

  const optionsMenu: AppBarMenu = {
    title: gt`Bot options`,
    icon: "ellipsis.circle",
    items: [
      {
        id: "bot-list-style",
        title: gt`Bot list view`,
        items: MOBILE_BOTS_LIST_STYLES.map((style) => ({
          id: `style:${style}`,
          title: resolve(BOT_LIST_STYLE_MENU_LABELS[style]),
          selected: listStyle === style,
          onPress: () => void savePreferences({ botsListStyle: style }),
        })),
      },
      {
        id: "external-bots",
        title: gt`External bots`,
        items: EXTERNAL_BOTS.map((bot) => ({
          id: `external:${bot.id}`,
          title: bot.name,
          onPress: () => openExternalBot(bot),
        })),
      },
      {
        id: "bot-settings",
        title: gt`Bot settings`,
        icon: "gearshape",
        onPress: () => navigation.navigate("SettingsBots"),
      },
    ],
  };

  const menus: ReadonlyArray<AppBarMenu> =
    availableTargets.length > 1 ? [environmentMenu, optionsMenu] : [optionsMenu];

  const normalizedQuery = searchQuery.trim().toLocaleLowerCase();

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={gt`Bots`}
        actions={actions}
        menus={menus}
        hideBottomBorder
        search={{
          value: searchQuery,
          onChangeText: setSearchQuery,
          placeholder: gt`Search bots and conversations`,
          compactPlaceholder: gt({ context: "search field placeholder" })`Search`,
          mode: "inline",
          compactToolbar: width < 700,
        }}
      />
      <ScreenScrollViewBottomInset value={deviceType === "pad" || compactTabs ? 80 : 0}>
        <ScreenScrollViewSurface value="bg-screen">
          <ScreenContent>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              contentInsetAdjustmentBehavior="automatic"
              showsVerticalScrollIndicator={false}
              className="flex-1"
              contentContainerClassName="pb-6 pt-1"
              contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 88 }}
            >
              {selectedTargets.length > 0 ? (
                selectedTargets.map((target) => (
                  <EnvironmentBotThreads
                    key={target.environmentId}
                    visibleBots={
                      connectedBots.has(target.environmentId)
                        ? (visible.get(target.environmentId) ?? [])
                        : undefined
                    }
                    environmentId={target.environmentId}
                    label={selectedTargets.length > 1 ? target.label : null}
                    shells={shells}
                    now={now}
                    pins={pins}
                    collapsedBotKeys={collapsedBotKeySet}
                    onToggleBotCollapsed={toggleBotCollapsed}
                    preferencesLoaded={AsyncResult.isSuccess(preferencesResult)}
                    canPin={AsyncResult.isSuccess(preferencesResult)}
                    listStyle={listStyle}
                    searchQuery={normalizedQuery}
                    selectedThreadKey={selectedThreadKey}
                    onCreateBot={() => startNewBot(target.environmentId)}
                  />
                ))
              ) : (
                <EmptyState
                  variant="plain"
                  title={
                    availableTargets.length === 0
                      ? gt`No environments connected`
                      : gt`No matching environments`
                  }
                  detail={
                    availableTargets.length === 0
                      ? gt`Connect an environment to see its bots.`
                      : gt`No environments match these filters. Change the filter above.`
                  }
                />
              )}
              <ExternalBotRows
                query={normalizedQuery}
                variant={listStyle === "grouped" ? "grouped" : "flat"}
              />
            </ScrollView>
          </ScreenContent>
        </ScreenScrollViewSurface>
      </ScreenScrollViewBottomInset>
    </View>
  );
}

function EnvironmentBotThreads(props: {
  readonly visibleBots: readonly Bot[] | undefined;
  readonly environmentId: EnvironmentId;
  readonly label: string | null;
  readonly shells: ReadonlyArray<EnvironmentThreadShell>;
  readonly now: string;
  readonly pins: ReadonlyArray<string>;
  readonly collapsedBotKeys: ReadonlySet<string>;
  readonly onToggleBotCollapsed: (botKey: string) => void;
  readonly preferencesLoaded: boolean;
  readonly canPin: boolean;
  readonly listStyle: MobileBotsListStyle;
  readonly searchQuery: string;
  readonly selectedThreadKey: string | null;
  readonly onCreateBot: () => void;
}) {
  const { environmentId, shells, now, pins, searchQuery } = props;
  const gt = useGT();
  // The thread list sizes a row's icon from its title, and bot rows read as the same kind of row.
  const titleTypography = useScaledTextRole("body");
  const threadIconSize = Math.round(titleTypography.fontSize * 1.25);
  const threadIconBox = threadIconSize + 18;
  const { bots: allBots, loaded, error } = useEnvironmentBots(environmentId);
  const bots = searchQuery.length > 0 ? allBots : (props.visibleBots ?? allBots);
  const actions = useBotActions(environmentId);
  const botMenu = useBotMenu(environmentId);
  const syncing = useAtomValue(staleThreadRowEnvironmentIdsAtom, (ids) => ids.has(environmentId));
  const threadListActions = useThreadListActions();
  const { titleRegenerationEnvironmentIds } = useAtomValue(threadListEnvironmentsAtom);
  const theme = useUniwindTheme();
  const { width } = useWindowDimensions();
  const resolve = useMessages();
  const [selectedBotId, setSelectedBotId] = useState<BotId | null>(null);
  const [flatSettledExpanded, setFlatSettledExpanded] = useState(false);
  const [expandedSettledBotIds, setExpandedSettledBotIds] = useState<ReadonlySet<BotId>>(
    () => new Set(),
  );

  const { threadsByBotId, botByThreadId, allBotThreads } = useMemo(() => {
    const byBot = new Map<string, Array<EnvironmentThreadShell>>();
    const byThread = new Map<ThreadId, Bot>();
    const all: Array<EnvironmentThreadShell> = [];
    if (bots.length === 0) {
      return { threadsByBotId: byBot, botByThreadId: byThread, allBotThreads: all };
    }
    for (const thread of shells) {
      if (thread.environmentId !== environmentId) continue;
      if (thread.archivedAt !== null || !isListedThreadLineage(thread.lineage)) continue;
      const bot = botOfThread(allBots, thread);
      if (bot === null || !bots.some((visible) => visible.id === bot.id)) continue;
      all.push(thread);
      byThread.set(thread.id, bot);
      const list = byBot.get(bot.id);
      if (list === undefined) byBot.set(bot.id, [thread]);
      else list.push(thread);
    }
    return {
      threadsByBotId: byBot,
      botByThreadId: byThread,
      allBotThreads: sortActiveThreadsByOrderKey(all),
    };
  }, [allBots, bots, environmentId, shells]);

  const orderedBots = useMemo(
    () => sidebarBots(bots, threadsByBotId, pins, environmentId, true),
    [bots, environmentId, pins, threadsByBotId],
  );

  const activeSelectedBot =
    selectedBotId === null ? null : (orderedBots.find((bot) => bot.id === selectedBotId) ?? null);

  const toggleBotSettled = (botId: BotId) => {
    setExpandedSettledBotIds((current) => {
      const next = new Set(current);
      if (next.has(botId)) next.delete(botId);
      else next.add(botId);
      return next;
    });
  };

  const togglePin = (bot: Bot) => {
    const pinKey = `${environmentId}:${bot.id}`;
    void Effect.runPromiseExit(
      saveMobilePreferences.run(appAtomRegistry, {
        pinnedBotKeys: toggleBotPin(pins, pinKey),
      }),
    );
  };

  const buildBotMenuActions = (bot: Bot): MenuAction[] => {
    const pinKey = `${environmentId}:${bot.id}`;
    const pinned = pins.includes(pinKey);
    return [
      ...botMenu.menuActions.slice(0, 2),
      ...(props.canPin
        ? [
            {
              id: "toggle-pin",
              title: pinned
                ? gt({ context: "verb, thread action" })`Unpin`
                : gt({ context: "verb, thread action" })`Pin`,
              image: pinned ? "pin.slash" : "pin",
            },
          ]
        : []),
      ...botMenu.menuActions.slice(2),
    ];
  };

  const handleBotMenuAction = (bot: Bot, event: string) => {
    if (event === "toggle-pin") {
      togglePin(bot);
      return;
    }
    botMenu.onPressAction(bot, event);
  };

  const buildThreadMenuActions = (thread: EnvironmentThreadShell): MenuAction[] => {
    const isSettled = thread.settledOverride === "settled";
    return [
      {
        id: "bot-settings",
        title: gt`Bot settings`,
        image: "gearshape",
      },
      {
        id: "bot-new-conversation",
        title: gt`New conversation`,
        image: "square.and.pencil",
        attributes: { disabled: !actions.canOperate },
      },
      ...buildThreadTitleRegenerationMenuItems(
        {
          supported: titleRegenerationEnvironmentIds.has(environmentId) && actions.canOperate,
          isRegenerating: thread.titleRegeneration != null,
        },
        resolve,
      ),
      {
        id: "rename",
        title: gt`Rename`,
        image: "pencil",
      },
      {
        id: isSettled ? "unsettle" : "settle",
        title: isSettled
          ? gt({ context: "verb, thread action" })`Unsettle`
          : gt({ context: "verb, thread action" })`Settle`,
        image: "checkmark.circle",
      },
      {
        id: "archive",
        title: gt({ context: "verb, thread action" })`Archive`,
        image: "archivebox",
      },
      {
        id: "delete",
        title: gt`Delete`,
        image: "trash",
        attributes: { destructive: true },
      },
    ];
  };

  const handleThreadMenuAction = (bot: Bot, thread: EnvironmentThreadShell, event: string) => {
    if (event === "bot-settings") botMenu.openSettings(bot);
    else if (event === "bot-new-conversation") void actions.startConversation(bot);
    else if (event === "regenerate-title") void threadListActions.regenerateThreadTitle(thread);
    else if (event === "rename") threadListActions.renameThread(thread);
    else if (event === "settle") void threadListActions.settleThread(thread);
    else if (event === "unsettle") threadListActions.unsettleThread(thread);
    else if (event === "archive") threadListActions.archiveThread(thread);
    else if (event === "delete") threadListActions.confirmDeleteThread(thread);
  };

  const flatFilteredThreads = useMemo(() => {
    const ordered =
      props.listStyle === "adjacent"
        ? orderedBots.flatMap((bot) =>
            sortActiveThreadsByOrderKey(threadsByBotId.get(bot.id) ?? []),
          )
        : allBotThreads;
    return ordered.filter((thread) => {
      const bot = botByThreadId.get(thread.id);
      if (bot === undefined) return false;
      if (activeSelectedBot !== null && bot.id !== activeSelectedBot.id) return false;
      if (searchQuery.length === 0) return true;
      return (
        thread.title.toLocaleLowerCase().includes(searchQuery) ||
        bot.name.toLocaleLowerCase().includes(searchQuery) ||
        (bot.purpose?.toLocaleLowerCase().includes(searchQuery) ?? false)
      );
    });
  }, [
    activeSelectedBot,
    allBotThreads,
    botByThreadId,
    searchQuery,
    props.listStyle,
    orderedBots,
    threadsByBotId,
  ]);

  const flatBotsWithoutThreads = useMemo(() => {
    return orderedBots.filter((bot) => {
      if ((threadsByBotId.get(bot.id)?.length ?? 0) > 0) return false;
      if (activeSelectedBot !== null && bot.id !== activeSelectedBot.id) return false;
      if (searchQuery.length === 0) return true;
      return (
        bot.name.toLocaleLowerCase().includes(searchQuery) ||
        (bot.purpose?.toLocaleLowerCase().includes(searchQuery) ?? false)
      );
    });
  }, [activeSelectedBot, orderedBots, searchQuery, threadsByBotId]);

  const flatActiveThreads = useMemo(
    () => flatFilteredThreads.filter((thread) => thread.settledOverride !== "settled"),
    [flatFilteredThreads],
  );
  const flatSettledThreads = useMemo(
    () => flatFilteredThreads.filter((thread) => thread.settledOverride === "settled"),
    [flatFilteredThreads],
  );
  const flatSettledVisible = searchQuery.length > 0 || flatSettledExpanded;

  const groupedBots = useMemo(() => {
    if (searchQuery.length === 0) {
      return orderedBots.map((bot) => ({
        bot,
        threads: sortActiveThreadsByOrderKey(threadsByBotId.get(bot.id) ?? []),
      }));
    }
    const entries: Array<{
      readonly bot: Bot;
      readonly threads: ReadonlyArray<EnvironmentThreadShell>;
    }> = [];
    for (const bot of orderedBots) {
      const botThreads = sortActiveThreadsByOrderKey(threadsByBotId.get(bot.id) ?? []);
      const botMatches =
        bot.name.toLocaleLowerCase().includes(searchQuery) ||
        (bot.purpose?.toLocaleLowerCase().includes(searchQuery) ?? false);
      const matchingThreads = botThreads.filter((thread) =>
        thread.title.toLocaleLowerCase().includes(searchQuery),
      );
      if (botMatches) {
        entries.push({ bot, threads: botThreads });
      } else if (matchingThreads.length > 0) {
        entries.push({ bot, threads: matchingThreads });
      }
    }
    return entries;
  }, [orderedBots, searchQuery, threadsByBotId]);

  const renderConversation = (
    thread: EnvironmentThreadShell,
    bot: Bot,
    nested: boolean,
    content: React.ReactNode,
  ) => {
    const settled = thread.settledOverride === "settled";
    const label = settled
      ? gt({ context: "verb, thread action" })`Unsettle`
      : gt({ context: "verb, thread action" })`Settle`;
    const archive = gt({ context: "verb, thread action" })`Archive`;
    const menuActions = buildThreadMenuActions(thread);
    const selected = props.selectedThreadKey === scopedThreadKey(environmentId, thread.id);
    const { faded } = botRowEmphasis([thread], { now, selected, syncing });
    return (
      <ThreadSwipeable
        key={scopedThreadKey(environmentId, thread.id)}
        threadKey={scopedThreadKey(environmentId, thread.id)}
        threadTitle={thread.title}
        backgroundColor={theme[nested ? "--color-card" : "--color-screen"]}
        fullSwipeWidth={width - (nested ? 64 : 32)}
        fullSwipeAction="primary"
        enableTrackpadSwipe
        primaryAction={{
          label,
          accessibilityLabel: label,
          icon: "checkmark.circle",
          onPress: () => handleThreadMenuAction(bot, thread, settled ? "unsettle" : "settle"),
        }}
        secondaryAction={{
          label: archive,
          accessibilityLabel: archive,
          icon: "archivebox",
          onPress: () => handleThreadMenuAction(bot, thread, "archive"),
        }}
        onDelete={() => threadListActions.confirmDeleteThread(thread)}
        resetKey={String(thread.settledOverride)}
      >
        {(close) => (
          <View
            className={cn(
              nested
                ? "flex-row items-center rounded-xl pr-1"
                : "flex-row items-center border-b border-border-subtle/70 pl-4 pr-2",
              selected ? "bg-surface-secondary" : faded ? "opacity-55" : settled && "opacity-70",
            )}
          >
            {nested ? <View className="-ml-3.5 mr-2 h-px w-3 bg-border" /> : null}
            <Menu
              style={{ flex: 1, minWidth: 0 }}
              shouldOpenOnLongPress
              actions={menuActions}
              onPressAction={({ nativeEvent }) =>
                handleThreadMenuAction(bot, thread, nativeEvent.event)
              }
            >
              <Pressable
                accessibilityRole="button"
                accessibilityHint={gt`Thread options`}
                onPress={() => {
                  close();
                  actions.openThread(thread.id);
                }}
                className={
                  nested
                    ? "min-h-[48px] min-w-0 flex-row items-center gap-2 py-2 pr-1 active:opacity-70"
                    : "min-h-[60px] min-w-0 flex-row items-center gap-3 py-2.5 pr-1 active:opacity-70"
                }
              >
                {content}
              </Pressable>
            </Menu>
            <Menu
              actions={menuActions}
              onPressAction={({ nativeEvent }) =>
                handleThreadMenuAction(bot, thread, nativeEvent.event)
              }
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Thread options`}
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
        )}
      </ThreadSwipeable>
    );
  };

  const renderFlatThreadRow = (thread: EnvironmentThreadShell) => {
    const bot = botByThreadId.get(thread.id);
    if (bot === undefined) return null;
    const threadKey = scopedThreadKey(environmentId, thread.id);
    const isSelected = props.selectedThreadKey === threadKey;

    const activity = threadActivityKind(thread, now);
    const timestamp = resolveThreadActivityTimestamp(thread) ?? thread.createdAt;
    const title = thread.title.trim() || bot.name;
    return renderConversation(
      thread,
      bot,
      false,
      <>
        <View
          className="relative items-center justify-center rounded-xl bg-surface-secondary"
          style={{ width: threadIconBox, height: threadIconBox }}
        >
          <MobileBotIcon
            botId={bot.id}
            environmentId={environmentId}
            projectId={bot.projectId}
            botName={bot.name}
            size={threadIconSize}
          />
          {activity === "approval" || activity === "question" ? (
            <View className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-warning" />
          ) : activity === "failed" ? (
            <View className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-danger" />
          ) : activity === "working" ? (
            <View className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-info" />
          ) : activity === "unread" ? (
            <View className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-primary" />
          ) : null}
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row items-center gap-2">
            <Text
              className={cn(
                "min-w-0 flex-1 text-base",
                botRowEmphasis([thread], { now, selected: isSelected, syncing }).titleClassName,
              )}
              numberOfLines={1}
            >
              {title}
            </Text>
            <StatusPillOrTime activity={activity} timestamp={timestamp} />
          </View>
          <Text className="text-xs text-foreground-muted" numberOfLines={1}>
            {bot.name}
          </Text>
        </View>
      </>,
    );
  };

  if (loaded && !error && allBots.length && !bots.length) return null;
  return (
    <View>
      {props.label !== null ? (
        <View className="px-4 pb-1 pt-3">
          <Text className="text-xs font-semibold uppercase tracking-wide text-foreground-muted">
            {props.label}
          </Text>
        </View>
      ) : null}

      {error ? (
        <Text className="px-4 py-3 text-sm text-danger-foreground">{error}</Text>
      ) : !loaded ? (
        <Text className="px-4 py-4 text-sm text-foreground-muted">{gt`Loading bots…`}</Text>
      ) : bots.length === 0 ? (
        <EmptyState
          variant="plain"
          title={gt`No bots yet.`}
          detail={gt`Create a bot to keep ongoing conversations, shared memory, and skills in one place.`}
          actionLabel={actions.canOperate ? gt`New bot` : undefined}
          onAction={actions.canOperate ? props.onCreateBot : undefined}
        />
      ) : props.listStyle !== "grouped" ? (
        <View>
          <HorizontalScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerClassName="flex-row items-center gap-2 px-4 pb-3 pt-1"
          >
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: activeSelectedBot === null }}
              onPress={() => setSelectedBotId(null)}
              className={cn(
                "min-h-[34px] flex-row items-center gap-1.5 rounded-full border px-3 py-1.5 active:opacity-80",
                activeSelectedBot === null ? "border-primary bg-primary" : "border-border bg-card",
              )}
            >
              <Text
                className={cn(
                  "text-xs font-semibold",
                  activeSelectedBot === null ? "text-primary-foreground" : "text-foreground-muted",
                )}
              >
                {gt`All`}
              </Text>
              <Text
                className={cn(
                  "text-xs",
                  activeSelectedBot === null
                    ? "text-primary-foreground/80"
                    : "text-foreground-muted",
                )}
              >
                {allBotThreads.length}
              </Text>
            </Pressable>

            {orderedBots.map((bot) => {
              const botThreads = threadsByBotId.get(bot.id) ?? [];
              const summary = summarizeBotThreads(botThreads, now);
              const openCount = botThreads.filter((t) => t.settledOverride !== "settled").length;
              const selected = activeSelectedBot?.id === bot.id;
              return (
                <Pressable
                  key={bot.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityHint={gt`Long press for bot settings`}
                  onPress={() => setSelectedBotId(selected ? null : bot.id)}
                  onLongPress={() => botMenu.openSettings(bot)}
                  className={cn(
                    "min-h-[34px] flex-row items-center gap-1.5 rounded-full border px-3 py-1.5 active:opacity-80",
                    selected ? "border-primary bg-primary" : "border-border bg-card",
                  )}
                >
                  <MobileBotIcon
                    botId={bot.id}
                    environmentId={environmentId}
                    projectId={bot.projectId}
                    botName={bot.name}
                    size={13}
                  />
                  <Text
                    className={cn(
                      "text-xs font-medium",
                      selected ? "text-primary-foreground" : "text-foreground",
                    )}
                    numberOfLines={1}
                  >
                    {bot.name}
                  </Text>
                  {summary.attentionCount > 0 ? (
                    <View className="h-1.5 w-1.5 rounded-full bg-warning" />
                  ) : summary.working ? (
                    <View className="h-1.5 w-1.5 rounded-full bg-info" />
                  ) : openCount >= 2 ? (
                    <Text
                      className={cn(
                        "text-[11px]",
                        selected ? "text-primary-foreground/80" : "text-foreground-muted",
                      )}
                    >
                      {openCount}
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
          </HorizontalScrollView>

          {activeSelectedBot !== null ? (
            <View className="mx-4 mb-2 flex-row items-center gap-2 rounded-xl border border-border bg-card px-3 py-2">
              <View className="size-8 items-center justify-center rounded-lg bg-surface-secondary">
                <MobileBotIcon
                  botId={activeSelectedBot.id}
                  environmentId={environmentId}
                  projectId={activeSelectedBot.projectId}
                  botName={activeSelectedBot.name}
                  size={16}
                />
              </View>
              <View className="min-w-0 flex-1">
                <Text className="text-sm font-semibold text-foreground" numberOfLines={1}>
                  {activeSelectedBot.name}
                </Text>
                {activeSelectedBot.purpose ? (
                  <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                    {activeSelectedBot.purpose}
                  </Text>
                ) : null}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`New conversation`}
                disabled={!actions.canOperate}
                onPress={() => void actions.startConversation(activeSelectedBot)}
                className="size-[36px] items-center justify-center rounded-full active:opacity-70"
              >
                <SymbolView
                  name="square.and.pencil"
                  size={16}
                  tintColorClassName={actions.canOperate ? "accent-primary" : "accent-icon-subtle"}
                  type="monochrome"
                />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Bot settings for ${{ name: activeSelectedBot.name }}`}
                onPress={() => botMenu.openSettings(activeSelectedBot)}
                className="size-[36px] items-center justify-center rounded-full active:opacity-70"
              >
                <SymbolView
                  name="gearshape"
                  size={16}
                  tintColorClassName="accent-icon"
                  type="monochrome"
                />
              </Pressable>
              <Menu
                actions={buildBotMenuActions(activeSelectedBot)}
                onPressAction={({ nativeEvent }) =>
                  handleBotMenuAction(activeSelectedBot, nativeEvent.event)
                }
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Actions for ${{ name: activeSelectedBot.name }}`}
                  className="size-[36px] items-center justify-center rounded-full active:opacity-70"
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
          ) : null}

          <View className="border-t border-border-subtle">
            {flatActiveThreads.length === 0 &&
            flatSettledThreads.length === 0 &&
            flatBotsWithoutThreads.length === 0 ? (
              <EmptyState
                variant="plain"
                title={gt`No matching bots`}
                detail={gt`Try a different search term.`}
              />
            ) : (
              <>
                {flatActiveThreads.map(renderFlatThreadRow)}
                {flatBotsWithoutThreads.map((bot) => (
                  <View
                    key={`home:${bot.id}`}
                    className="flex-row items-center border-b border-border-subtle/70 pl-4 pr-2"
                  >
                    <Pressable
                      accessibilityRole="button"
                      accessibilityHint={gt`Long press for bot settings`}
                      onPress={() => actions.openThread(bot.homeThreadId)}
                      onLongPress={() => botMenu.openSettings(bot)}
                      className="min-h-[60px] min-w-0 flex-1 flex-row items-center gap-3 py-2.5 pr-1 active:opacity-70"
                    >
                      <View className="size-9 items-center justify-center rounded-xl bg-surface-secondary">
                        <MobileBotIcon
                          botId={bot.id}
                          environmentId={environmentId}
                          projectId={bot.projectId}
                          botName={bot.name}
                          size={18}
                        />
                      </View>
                      <View className="min-w-0 flex-1 gap-0.5">
                        <Text className="text-[15px] font-medium text-foreground" numberOfLines={1}>
                          {bot.name}
                        </Text>
                        <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                          {bot.purpose ?? gt`Start chatting`}
                        </Text>
                      </View>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={gt`Bot settings for ${{ name: bot.name }}`}
                      onPress={() => botMenu.openSettings(bot)}
                      className="size-[40px] items-center justify-center active:opacity-70"
                    >
                      <SymbolView
                        name="gearshape"
                        size={16}
                        tintColorClassName="accent-icon-muted"
                        type="monochrome"
                      />
                    </Pressable>
                  </View>
                ))}
                {flatSettledThreads.length > 0 ? (
                  <>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ expanded: flatSettledVisible }}
                      onPress={() => setFlatSettledExpanded((value) => !value)}
                      className="min-h-[44px] flex-row items-center gap-2 border-b border-border-subtle/70 px-4 py-2 active:opacity-70"
                    >
                      <SymbolView
                        name={flatSettledVisible ? "chevron.down" : "chevron.right"}
                        size={11}
                        tintColorClassName="accent-icon-muted"
                        type="monochrome"
                      />
                      <Text className="text-xs font-medium text-foreground-muted">
                        {gt({ context: "thread list section" })`Settled`}{" "}
                        {flatSettledThreads.length}
                      </Text>
                    </Pressable>
                    {flatSettledVisible ? flatSettledThreads.map(renderFlatThreadRow) : null}
                  </>
                ) : null}
              </>
            )}
          </View>
        </View>
      ) : (
        <View className="gap-2.5 px-3 pt-1">
          {groupedBots.length === 0 ? (
            <EmptyState
              variant="plain"
              title={gt`No matching bots`}
              detail={gt`Try a different search term.`}
            />
          ) : (
            groupedBots.map(({ bot, threads: botThreads }) => {
              const pinKey = `${environmentId}:${bot.id}`;
              const pinned = pins.includes(pinKey);
              const isNested = botThreads.length > 0;
              const canToggleCollapse = isNested && searchQuery.length === 0;
              const isCollapsed = canToggleCollapse && props.collapsedBotKeys.has(pinKey);
              const isExpanded =
                isNested && (searchQuery.length > 0 || (props.preferencesLoaded && !isCollapsed));
              const summary = summarizeBotThreads(botThreads, now);
              const directKey = scopedThreadKey(environmentId, bot.homeThreadId);
              const isDirectSelected = props.selectedThreadKey === directKey;
              const hasSelectedChild = botThreads.some(
                (thread) => scopedThreadKey(environmentId, thread.id) === props.selectedThreadKey,
              );
              const activeThreads = isExpanded
                ? botThreads.filter((thread) => thread.settledOverride !== "settled")
                : [];
              const settledThreads = isExpanded
                ? botThreads.filter((thread) => thread.settledOverride === "settled")
                : [];
              const settledExpanded = searchQuery.length > 0 || expandedSettledBotIds.has(bot.id);
              const visibleSettledThreads = settledExpanded
                ? settledThreads
                : settledThreads.filter(
                    (thread) =>
                      scopedThreadKey(environmentId, thread.id) === props.selectedThreadKey,
                  );

              const renderTreeChildRow = (thread: EnvironmentThreadShell) => {
                const threadKey = scopedThreadKey(environmentId, thread.id);
                const isSelected = props.selectedThreadKey === threadKey;

                const activity = threadActivityKind(thread, now);
                const timestamp = resolveThreadActivityTimestamp(thread) ?? thread.createdAt;
                return renderConversation(
                  thread,
                  bot,
                  true,
                  <>
                    {activity === "approval" || activity === "question" ? (
                      <View className="h-2 w-2 rounded-full bg-warning" />
                    ) : activity === "failed" ? (
                      <View className="h-2 w-2 rounded-full bg-danger" />
                    ) : activity === "working" ? (
                      <View className="h-2 w-2 rounded-full bg-info" />
                    ) : activity === "unread" ? (
                      <View className="h-2 w-2 rounded-full bg-primary" />
                    ) : (
                      <SymbolView
                        name="bubble.left"
                        size={16}
                        tintColorClassName="accent-icon-muted"
                        type="monochrome"
                      />
                    )}
                    <Text
                      className={cn(
                        "min-w-0 flex-1 text-base",
                        botRowEmphasis([thread], { now, selected: isSelected, syncing })
                          .titleClassName,
                      )}
                      numberOfLines={1}
                    >
                      {thread.title.trim() || bot.name}
                    </Text>
                    <StatusPillOrTime activity={activity} timestamp={timestamp} />
                  </>,
                );
              };

              return (
                <View
                  key={bot.id}
                  className="overflow-hidden rounded-2xl border border-border bg-card"
                >
                  <View
                    className={cn(
                      "flex-row items-center pl-3.5 pr-1.5",
                      isExpanded && "border-b border-border-subtle bg-surface-secondary/40",
                      ((!isNested && isDirectSelected) || (isCollapsed && hasSelectedChild)) &&
                        "bg-surface-secondary",
                    )}
                  >
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={isNested ? bot.name : gt`Open ${{ name: bot.name }}`}
                      accessibilityState={canToggleCollapse ? { expanded: isExpanded } : undefined}
                      accessibilityHint={gt`Long press for bot settings`}
                      onPress={() => {
                        if (canToggleCollapse) props.onToggleBotCollapsed(pinKey);
                        else if (!isNested) actions.openThread(bot.homeThreadId);
                      }}
                      onLongPress={() => botMenu.openSettings(bot)}
                      className="min-h-[58px] min-w-0 flex-1 flex-row items-center gap-3 py-2.5 pr-1 active:opacity-70"
                    >
                      <View
                        className="relative items-center justify-center rounded-xl bg-surface-secondary"
                        style={{ width: threadIconBox, height: threadIconBox }}
                      >
                        <MobileBotIcon
                          botId={bot.id}
                          environmentId={environmentId}
                          projectId={bot.projectId}
                          botName={bot.name}
                          size={threadIconSize}
                        />
                        {summary.attentionCount > 0 ? (
                          <View className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-warning" />
                        ) : summary.working ? (
                          <View className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-info" />
                        ) : summary.unread ? (
                          <View className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-primary" />
                        ) : null}
                      </View>
                      <View className="min-w-0 flex-1 gap-0.5">
                        <View className="flex-row items-center gap-1.5">
                          <Text
                            className="min-w-0 flex-1 text-base font-semibold text-foreground"
                            numberOfLines={1}
                          >
                            {bot.name}
                          </Text>
                          {pinned ? (
                            <SymbolView
                              name="pin"
                              size={11}
                              tintColorClassName="accent-icon-muted"
                              type="monochrome"
                            />
                          ) : null}
                          {isNested && botThreads.some((t) => t.settledOverride !== "settled") ? (
                            <View className="rounded-full bg-surface-secondary px-2 py-0.5">
                              <Text className="text-[11px] font-semibold text-foreground-muted">
                                {botThreads.filter((t) => t.settledOverride !== "settled").length}
                              </Text>
                            </View>
                          ) : null}
                        </View>
                        {bot.purpose ? (
                          <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                            {bot.purpose}
                          </Text>
                        ) : null}
                      </View>
                      {canToggleCollapse ? (
                        <SymbolView
                          name={isExpanded ? "chevron.down" : "chevron.right"}
                          size={12}
                          tintColorClassName="accent-icon-muted"
                          type="monochrome"
                        />
                      ) : null}
                    </Pressable>

                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={gt`Bot settings for ${{ name: bot.name }}`}
                      onPress={() => botMenu.openSettings(bot)}
                      className="size-[38px] items-center justify-center active:opacity-70"
                    >
                      <SymbolView
                        name="gearshape"
                        size={16}
                        tintColorClassName="accent-icon-muted"
                        type="monochrome"
                      />
                    </Pressable>

                    <Menu
                      actions={buildBotMenuActions(bot)}
                      onPressAction={({ nativeEvent }) =>
                        handleBotMenuAction(bot, nativeEvent.event)
                      }
                    >
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={gt`Actions for ${{ name: bot.name }}`}
                        className="size-[38px] items-center justify-center active:opacity-70"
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
                    <View className="ml-8 border-l border-border py-1.5 pl-3.5 pr-2">
                      {activeThreads.map(renderTreeChildRow)}
                      {visibleSettledThreads.map(renderTreeChildRow)}
                      <View className="flex-row items-center justify-between pt-1">
                        <View className="flex-row items-center">
                          <View className="-ml-3.5 mr-2 h-px w-3 bg-border" />
                          {settledThreads.length > 0 ? (
                            <Pressable
                              accessibilityRole="button"
                              accessibilityState={{ expanded: settledExpanded }}
                              onPress={() => toggleBotSettled(bot.id)}
                              className="min-h-[34px] flex-row items-center gap-1 rounded-lg px-1.5 py-1 active:opacity-70"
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
                          ) : null}
                        </View>
                        <Pressable
                          accessibilityRole="button"
                          disabled={!actions.canOperate}
                          onPress={() => void actions.startConversation(bot)}
                          className="min-h-[34px] flex-row items-center gap-1 rounded-lg px-2 py-1 active:opacity-70"
                        >
                          <SymbolView
                            name="plus"
                            size={11}
                            tintColorClassName={
                              actions.canOperate ? "accent-primary" : "accent-icon-subtle"
                            }
                            type="monochrome"
                          />
                          <Text
                            className={cn(
                              "text-xs font-medium",
                              actions.canOperate ? "text-primary" : "text-foreground-muted",
                            )}
                          >
                            {gt`New conversation`}
                          </Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : null}
                </View>
              );
            })
          )}
        </View>
      )}
    </View>
  );
}
