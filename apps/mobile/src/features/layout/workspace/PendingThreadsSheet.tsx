import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Sheet } from "../../../components/ui/Sheet";
import { SheetScrollView } from "../../../components/ui/SheetScrollView";
import { scopedThreadKey } from "../../../lib/scopedEntities";
import { serverEnvironment } from "../../../state/server";
import { emptyBotDraft, startBotDraft } from "../../bots/bot-draft-state";
import { botOfThread, useEnvironmentBots } from "../../bots/useBots";
import { useSettingsEnvironmentFilter } from "../../settings/settings-environment-filter";
import { threadRowStatusLabel } from "../../threads/thread-list-items";
import { useThreadListNow } from "../../threads/use-thread-list-now";
import { notificationTab, pendingThreadReason, type WorkspaceTabBadges } from "./tab-badges";
import { useNotificationBotProjects, useNotificationThreads } from "./use-workspace-tab-badges";
import { useSelectWorkspaceDetail } from "./useSelectWorkspaceDetail";

function BotThreadTitle({ thread }: { readonly thread: EnvironmentThreadShell }) {
  const { bots } = useEnvironmentBots(thread.environmentId);
  const bot = botOfThread(bots, thread);
  return bot && bot.name !== thread.title
    ? [bot.name, thread.title].filter(Boolean).join(" / ")
    : thread.title;
}

type NotificationTab = keyof WorkspaceTabBadges;

function canOpenTabSheet(tab: NotificationTab, badges: WorkspaceTabBadges): boolean {
  return tab === "bots" || badges[tab].count > 0;
}

export function usePendingThreadsSheet(badges: WorkspaceTabBadges) {
  const [tab, setTab] = useState<NotificationTab | null>(null);
  if (tab && !canOpenTabSheet(tab, badges)) setTab(null);
  return {
    showPending: (target: string) => {
      if ((target === "threads" || target === "bots") && canOpenTabSheet(target, badges)) {
        setTab(target);
      }
    },
    pendingSheet:
      tab && canOpenTabSheet(tab, badges) ? (
        <PendingThreadsSheet tab={tab} onClose={() => setTab(null)} />
      ) : null,
  };
}

function PendingThreadsSheet({
  tab,
  onClose,
}: {
  readonly tab: NotificationTab;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const threads = useNotificationThreads();
  const projects = useNotificationBotProjects();
  const now = useThreadListNow(threads);
  const selectDetail = useSelectWorkspaceDetail();
  const { selectedTargets } = useSettingsEnvironmentFilter();
  const primaryEnvironmentId = selectedTargets[0]?.environmentId ?? null;
  const canCreateBot = useAtomValue(
    serverEnvironment.createBot.permissionAtom(primaryEnvironmentId),
  );
  const canStartNewBot = primaryEnvironmentId !== null && canCreateBot;

  const pendingRows = threads.flatMap((thread) => {
    if (notificationTab(thread, projects) !== tab) return [];
    const reason = pendingThreadReason(thread, now);
    if (!reason) return [];
    return [{ thread, reason }];
  });

  return (
    <Sheet title={tab === "bots" ? gt`Bots` : gt`Needs attention`} onClose={onClose}>
      <SheetScrollView contentContainerClassName="px-5 py-3">
        {tab === "bots" ? (
          <View className="gap-1">
            <Pressable
              accessibilityRole="button"
              disabled={!canStartNewBot}
              className={`min-h-14 flex-row items-center gap-3 py-3 active:opacity-70 ${
                canStartNewBot ? "" : "opacity-40"
              }`}
              onPress={() => {
                if (!primaryEnvironmentId || !canCreateBot) return;
                onClose();
                startBotDraft(emptyBotDraft(primaryEnvironmentId));
                navigation.navigate("SettingsBotNew", { environmentId: primaryEnvironmentId });
              }}
            >
              <SymbolView
                name="plus"
                size={20}
                tintColorClassName={canStartNewBot ? "accent-primary" : "accent-icon-subtle"}
                type="monochrome"
              />
              <Text className="flex-1 text-base font-medium text-foreground">{gt`New bot`}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              className="min-h-14 flex-row items-center gap-3 py-3 active:opacity-70"
              onPress={() => {
                onClose();
                navigation.navigate("SettingsBots");
              }}
            >
              <SymbolView
                name="gearshape"
                size={20}
                tintColorClassName="accent-icon"
                type="monochrome"
              />
              <Text className="flex-1 text-base font-medium text-foreground">
                {gt`Bot settings`}
              </Text>
            </Pressable>
            {pendingRows.length > 0 ? (
              <View className="mt-2 border-t border-border pt-3">
                <Text className="pb-1 text-xs font-semibold uppercase tracking-wide text-foreground-muted">
                  {gt`Needs attention`}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}
        {pendingRows.map(({ thread, reason }) => {
          const status = threadRowStatusLabel(reason, {
            goalActive: thread.goal?.status === "active",
            unread: hasUnseenCompletion(thread),
          });
          return (
            <Pressable
              key={scopedThreadKey(thread.environmentId, thread.id)}
              accessibilityRole="button"
              className="min-h-14 flex-row items-center gap-3 py-3 active:opacity-70"
              onPress={() => {
                onClose();
                selectDetail({
                  name: "Thread",
                  params: { environmentId: thread.environmentId, threadId: thread.id },
                });
              }}
            >
              <Text className="flex-1 text-sm text-foreground" numberOfLines={2}>
                {tab === "bots" ? <BotThreadTitle thread={thread} /> : thread.title}
              </Text>
              {status?.label ? <Text className={status.className}>{m(status.label)}</Text> : null}
            </Pressable>
          );
        })}
      </SheetScrollView>
    </Sheet>
  );
}
