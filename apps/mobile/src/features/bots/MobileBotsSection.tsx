import { useNavigation } from "@react-navigation/native";
import IconBolt from "@tabler/icons-react-native/IconBolt";
import IconBrain from "@tabler/icons-react-native/IconBrain";
import IconCode from "@tabler/icons-react-native/IconCode";
import IconCompass from "@tabler/icons-react-native/IconCompass";
import IconCpu from "@tabler/icons-react-native/IconCpu";
import IconFlame from "@tabler/icons-react-native/IconFlame";
import IconPlanet from "@tabler/icons-react-native/IconPlanet";
import IconRadar from "@tabler/icons-react-native/IconRadar";
import IconRobot from "@tabler/icons-react-native/IconRobot";
import IconRocket from "@tabler/icons-react-native/IconRocket";
import IconShieldCheck from "@tabler/icons-react-native/IconShieldCheck";
import IconTerminal2 from "@tabler/icons-react-native/IconTerminal2";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { sortActiveThreadsByOrderKey } from "@t3tools/client-runtime/state/thread-sort";
import {
  botAvatarIndex,
  isListedThreadLineage,
  type Bot,
  type BotId,
  type EnvironmentId,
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
import { botOfThread, useEnvironmentBots } from "./useBots";

const MOBILE_BOT_AVATAR_VARIANTS = [
  { icon: IconRobot, color: "#0284c7" },
  { icon: IconTerminal2, color: "#7c3aed" },
  { icon: IconCompass, color: "#059669" },
  { icon: IconRocket, color: "#ea580c" },
  { icon: IconRadar, color: "#0891b2" },
  { icon: IconFlame, color: "#e11d48" },
  { icon: IconCpu, color: "#4f46e5" },
  { icon: IconBolt, color: "#d97706" },
  { icon: IconBrain, color: "#0d9488" },
  { icon: IconCode, color: "#db2777" },
  { icon: IconShieldCheck, color: "#16a34a" },
  { icon: IconPlanet, color: "#2563eb" },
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
  readonly selectedThreadKey?: string | null;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const { bots } = useEnvironmentBots(props.environmentId);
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

  if (props.environmentId === null || bots.length === 0) return null;

  const environmentId = props.environmentId;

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
          "flex-row items-center gap-2 rounded-lg py-1.5 pl-6 pr-3 active:opacity-70",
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
            accessibilityLabel={threadActivity === "waiting" ? gt("Waiting") : gt("Working")}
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
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((value) => !value)}
        className="flex-row items-center gap-2 px-5 py-2 active:opacity-70"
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
          {gt("Bots")}
        </Text>
        <Text className="text-xs text-foreground-muted">{bots.length}</Text>
      </Pressable>
      {expanded ? (
        <View className="gap-0.5 px-3">
          {bots.map((bot: Bot) => {
            const botThreads = threadsByBotId.get(bot.id) ?? [];
            const others = sortActiveThreadsByOrderKey(
              botThreads.filter((thread) => thread.id !== bot.homeThreadId),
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
                    accessibilityLabel={gt("Open {name}", { name: bot.name })}
                    onPress={() => openThreadById(bot.homeThreadId)}
                    className="min-w-0 flex-1 flex-row items-center gap-2.5 px-2.5 py-2 active:opacity-70"
                  >
                    <MobileBotIcon botId={bot.id} size={16} />
                    <View className="min-w-0 flex-1">
                      <Text className="text-sm font-medium text-foreground" numberOfLines={1}>
                        {bot.name}
                      </Text>
                      <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                        {bot.purpose ?? bot.modelSelection.model}
                      </Text>
                    </View>
                    {activity !== null ? (
                      <View
                        accessibilityLabel={activity === "waiting" ? gt("Waiting") : gt("Working")}
                        className={cn(
                          "h-2 w-2 rounded-full",
                          activity === "waiting" ? "bg-warning" : "bg-info",
                        )}
                      />
                    ) : null}
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt("Bot settings")}
                    onPress={() =>
                      navigation.navigate("SettingsBot", { environmentId, botId: bot.id })
                    }
                    className="h-9 w-9 items-center justify-center active:opacity-70"
                  >
                    <SymbolView
                      name="ellipsis"
                      size={16}
                      tintColorClassName="accent-icon-muted"
                      type="monochrome"
                    />
                  </Pressable>
                </View>
                {activeOthers.map((thread) => renderChildThread(bot, thread))}
                {settledOthers.length > 0 ? (
                  <>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ expanded: settledExpanded }}
                      onPress={() => toggleBotSettled(bot.id)}
                      className="flex-row items-center gap-1.5 rounded-lg py-1 pl-6 pr-3 active:opacity-70"
                    >
                      <SymbolView
                        name={settledExpanded ? "chevron.down" : "chevron.right"}
                        size={10}
                        tintColorClassName="accent-icon-muted"
                        type="monochrome"
                      />
                      <Text className="text-xs text-foreground-muted">
                        {gt("Settled", { $context: "thread list section" })} {settledOthers.length}
                      </Text>
                    </Pressable>
                    {visibleSettledOthers.map((thread) => renderChildThread(bot, thread))}
                  </>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}
