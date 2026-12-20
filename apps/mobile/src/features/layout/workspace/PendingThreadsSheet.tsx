import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { botOfThread, useEnvironmentBots } from "../../bots/useBots";
import { useGT, useMessages } from "gt-react-native";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import { threadRowStatusLabel } from "../../threads/thread-list-v2-items";
import { useState } from "react";
import { Pressable } from "react-native";
import { AppText as Text } from "../../../components/ui/AppText";
import { Sheet } from "../../../components/ui/Sheet";
import { SheetScrollView } from "../../../components/ui/SheetScrollView";
import { scopedThreadKey } from "../../../lib/scopedEntities";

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

export function usePendingThreadsSheet(badges: WorkspaceTabBadges) {
  const [tab, setTab] = useState<NotificationTab | null>(null);
  if (tab && !badges[tab].count) setTab(null);
  return {
    showPending: (target: string) => {
      if ((target === "threads" || target === "bots") && badges[target].count > 0) setTab(target);
    },
    pendingSheet:
      tab && badges[tab].count > 0 ? (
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
  const threads = useNotificationThreads();
  const projects = useNotificationBotProjects();
  const now = useThreadListNow(threads);
  const selectDetail = useSelectWorkspaceDetail();
  return (
    <Sheet title={gt`Needs attention`} onClose={onClose}>
      <SheetScrollView contentContainerClassName="px-5 py-3">
        {threads.map((thread) => {
          if (notificationTab(thread, projects) !== tab) return null;
          const reason = pendingThreadReason(thread, now);
          if (!reason) return null;
          const status = threadRowStatusLabel(reason, {
            goalActive: thread.goal?.status === "active",
            unread: hasUnseenCompletion(thread),
          });
          return (
            <Pressable
              key={scopedThreadKey(thread.environmentId, thread.id)}
              accessibilityRole="button"
              className="min-h-14 flex-row items-center gap-3 py-3"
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
