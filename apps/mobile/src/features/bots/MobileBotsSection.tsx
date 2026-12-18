import { useNavigation } from "@react-navigation/native";
import IconAlien from "@tabler/icons-react-native/IconAlien";
import IconBat from "@tabler/icons-react-native/IconBat";
import IconBug from "@tabler/icons-react-native/IconBug";
import IconButterfly from "@tabler/icons-react-native/IconButterfly";
import IconCat from "@tabler/icons-react-native/IconCat";
import IconDeer from "@tabler/icons-react-native/IconDeer";
import IconDog from "@tabler/icons-react-native/IconDog";
import IconFish from "@tabler/icons-react-native/IconFish";
import IconGhost from "@tabler/icons-react-native/IconGhost";
import IconHorse from "@tabler/icons-react-native/IconHorse";
import IconPig from "@tabler/icons-react-native/IconPig";
import IconRobot from "@tabler/icons-react-native/IconRobot";
import { useAtomValue } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import { AsyncResult } from "effect/reactivity";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import {
  threadAttention,
  sidebarBots,
  toggleBotPin,
} from "@t3tools/client-runtime/state/thread-list";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { sortActiveThreadsByOrderKey } from "@t3tools/client-runtime/state/thread-sort";
import {
  botAvatarIndex,
  isListedThreadLineage,
  type Bot,
  type BotId,
  type EnvironmentId,
  type ScopedProjectRef,
  type ThreadId,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { Menu } from "../../components/ui/Menu";
import { botOfThread, useEnvironmentBots } from "./useBots";
import { useBotMenu } from "./useBotMenu";
import { emptyBotDraft, startBotDraft } from "./bot-draft-state";

const MOBILE_BOT_AVATAR_VARIANTS = [
  { icon: IconRobot, color: "#0284c7" },
  { icon: IconCat, color: "#7c3aed" },
  { icon: IconDog, color: "#059669" },
  { icon: IconButterfly, color: "#ea580c" },
  { icon: IconDeer, color: "#0891b2" },
  { icon: IconPig, color: "#e11d48" },
  { icon: IconHorse, color: "#4f46e5" },
  { icon: IconFish, color: "#d97706" },
  { icon: IconGhost, color: "#0d9488" },
  { icon: IconBug, color: "#db2777" },
  { icon: IconBat, color: "#16a34a" },
  { icon: IconAlien, color: "#2563eb" },
] as const;

function MobileBotIcon(props: { readonly botId: BotId; readonly size: number }) {
  const variant =
    MOBILE_BOT_AVATAR_VARIANTS[botAvatarIndex(props.botId, MOBILE_BOT_AVATAR_VARIANTS.length)] ??
    MOBILE_BOT_AVATAR_VARIANTS[0];
  const Icon = variant.icon;
  return <Icon color={variant.color} size={props.size} strokeWidth={2} />;
}

function botActivity(threads: ReadonlyArray<EnvironmentThreadShell>): "waiting" | "working" | null {
  if (threads.some((thread) => thread.hasPendingApprovals || thread.hasPendingUserInput)) {
    return "waiting";
  }
  return threads.some((thread) => threadRuntimeIsActive(thread.runtime)) ? "working" : null;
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
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const selectTab = useSelectWorkspaceTab();
  const { bots } = useEnvironmentBots(props.environmentId);
  const botMenu = useBotMenu(props.environmentId ?? ("" as EnvironmentId));
  const preferences = useAtomValue(mobilePreferencesAtom);
  const pins = AsyncResult.isSuccess(preferences) ? (preferences.value.pinnedBotKeys ?? []) : [];
  const [inbox, setInbox] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [history, setHistory] = useState<BotId | null>(null);
  const [expanded, setExpanded] = useState(true);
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
  const visibleBots = sidebarBots(bots, threadsByBotId, pins, props.environmentId, showAll);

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
    return (
      <Pressable
        key={thread.id}
        accessibilityRole="button"
        onPress={() => props.onSelectThread(thread)}
        className={cn(
          "min-h-[48px] flex-row items-center gap-2 rounded-lg py-1.5 pl-6 pr-3 active:opacity-70",
          isSettled && !isSelected && "opacity-70",
          isSelected && "bg-surface-secondary",
        )}
      >
        <MobileBotIcon botId={bot.id} size={13} />
        <Text
          className={cn(
            "min-w-0 flex-1 text-xs",
            isSelected ? "font-medium text-foreground" : "text-foreground-muted",
          )}
          numberOfLines={1}
        >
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
        ) : null}
      </Pressable>
    );
  };

  return (
    <View className="mb-2 border-b border-border-subtle pb-2">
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
                    {bot ? <MobileBotIcon botId={bot.id} size={14} /> : null}
                    <Text numberOfLines={1} className="flex-1 text-sm text-foreground">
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
      <View className="flex-row items-center">
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded((value) => !value)}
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
          {bots.length ? (
            <Text className="text-xs text-foreground-muted">{bots.length}</Text>
          ) : null}
        </Pressable>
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
      {expanded ? (
        <View className="gap-0.5 px-3">
          {visibleBots.map((bot: Bot) => {
            const botThreads = threadsByBotId.get(bot.id) ?? [];
            const pinKey = environmentId + ":" + bot.id;
            const pinned = pins.includes(pinKey);
            const count = botThreads.filter((t) => needsAttention.has(t)).length;
            const others = sortActiveThreadsByOrderKey(
              history === bot.id
                ? botThreads.filter((thread) => thread.id !== bot.homeThreadId)
                : [],
            );
            const activeOthers = others.filter((thread) => thread.settledOverride !== "settled");
            const settledOthers = others.filter((thread) => thread.settledOverride === "settled");
            const settledExpanded = expandedSettledBotIds.has(bot.id);
            const visibleSettledOthers = settledExpanded
              ? settledOthers
              : settledOthers.filter(
                  (thread) => scopedThreadKey(environmentId, thread.id) === props.selectedThreadKey,
                );
            const activity = botActivity(botThreads);
            const homeKey = scopedThreadKey(environmentId, bot.homeThreadId);
            const isHomeSelected = props.selectedThreadKey === homeKey;
            return (
              <View key={bot.id}>
                <View
                  className={cn(
                    "flex-row items-center rounded-xl",
                    isHomeSelected && "bg-surface-secondary",
                  )}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt`Open ${{ name: bot.name }}`}
                    accessibilityHint={gt`Long press for bot settings`}
                    onPress={() => openThreadById(bot.homeThreadId)}
                    onLongPress={() => botMenu.openSettings(bot)}
                    className="min-h-[48px] min-w-0 flex-1 flex-row items-center gap-2.5 px-2.5 py-2 active:opacity-70"
                  >
                    <MobileBotIcon botId={bot.id} size={16} />
                    <View className="min-w-0 flex-1">
                      <Text className="text-sm font-medium text-foreground" numberOfLines={1}>
                        {bot.name}
                      </Text>
                    </View>
                    {count ? (
                      <Text className="text-xs text-warning">
                        {gt`Needs attention`} {count}
                      </Text>
                    ) : activity === "working" ? (
                      <Text className="text-xs text-foreground-muted">{gt`Working`}</Text>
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
                  {botThreads.some((t) => t.id !== bot.homeThreadId) ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={gt`Run history`}
                      accessibilityState={{ expanded: history === bot.id }}
                      onPress={() => setHistory(history === bot.id ? null : bot.id)}
                      className="size-[48px] items-center justify-center"
                    >
                      <SymbolView
                        name={history === bot.id ? "chevron.down" : "chevron.right"}
                        size={12}
                        tintColorClassName="accent-icon-muted"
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
                {activeOthers.map((thread) => renderChildThread(bot, thread))}
                {settledOthers.length > 0 ? (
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
                        {gt({ context: "thread list section" })`Settled`} {settledOthers.length}
                      </Text>
                    </Pressable>
                    {visibleSettledOthers.map((thread) => renderChildThread(bot, thread))}
                  </>
                ) : null}
              </View>
            );
          })}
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
          {showAll || visibleBots.length < bots.length ? (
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
    </View>
  );
}
