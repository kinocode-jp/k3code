import { useAtomValue } from "@effect/atom-react";
import type { Bot, EnvironmentId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  MessageSquarePlusIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { type MouseEvent, useState } from "react";

import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { contextMenuSourceOf } from "~/contextMenuSource";
import { readLocalApi } from "~/localApi";
import { menuWithSettings } from "~/settingTargets";
import { useProjects } from "../../state/entities";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { useEnvironmentBots } from "../../state/bots";
import { AppRouteModal, AppRouteModalClose } from "../AppRouteModal";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { BotAvatar } from "./BotAvatar";
import {
  openBotIconDialog,
  openDeleteBotDialog,
  openEditBotDialog,
  openNewBotDialog,
  openNewBotFromBotDialog,
} from "./BotDialogs";
import { BotAutomations, requestBotPage } from "./BotScreen";
import { useBotActions } from "./useBotActions";

/** ボットを一か所で管理するページ。作成、編集、削除と、各ボットのジョブ（自動化）をここで扱う。 */
export function BotsPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  const { bots, loaded, error } = useEnvironmentBots(environmentId);
  const actions = useBotActions(environmentId);
  return (
    <AppRouteModal label={gt`Bots`}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex min-h-12 shrink-0 items-center gap-2 border-b ps-5 pe-2">
          <h1 className="min-w-0 flex-1 truncate text-sm font-medium">
            <T>Bots</T>
          </h1>
          <Button
            size="xs"
            variant="outline"
            disabled={!actions.canOperate}
            onClick={openNewBotDialog}
          >
            <PlusIcon className="size-3.5" />
            <T>New bot</T>
          </Button>
          <AppRouteModalClose />
        </header>
        <ScrollArea className="min-h-0 flex-1" observeContent>
          <WorkspacePageContainer className="flex flex-col gap-3">
            {error !== null ? (
              <p className="text-sm text-destructive">{error}</p>
            ) : environmentId === null ? (
              <p className="text-sm text-muted-foreground">
                <T>Connect an environment to see its bots.</T>
              </p>
            ) : !loaded ? (
              <p className="text-sm text-muted-foreground">
                <T>Loading bots…</T>
              </p>
            ) : bots.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                <T>No bots yet.</T>
              </p>
            ) : (
              bots.map((bot) => <BotCard key={bot.id} environmentId={environmentId} bot={bot} />)
            )}
            <button
              type="button"
              className="self-start text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
              onClick={() => void navigate({ to: "/settings/bots" })}
            >
              <T>Manage bot templates</T>
            </button>
          </WorkspacePageContainer>
        </ScrollArea>
      </div>
    </AppRouteModal>
  );
}

const BOT_PAGES = {
  "page:settings": "settings",
  "page:history": "history",
  "page:automations": "automations",
  "page:memory": "memory",
} as const;

function BotCard(props: { readonly environmentId: EnvironmentId; readonly bot: Bot }) {
  const { environmentId, bot } = props;
  const gt = useGT();
  const actions = useBotActions(environmentId);
  const projects = useProjects();
  const [jobsOpen, setJobsOpen] = useState(false);
  const project = projects.find(
    (candidate) => candidate.environmentId === environmentId && candidate.id === bot.projectId,
  );
  // 右クリックはサイドバーのボットと同じ項目にそろえ、末尾に関係する設定を足す。
  const openMenu = (event: MouseEvent) => {
    event.preventDefault();
    const position = { x: event.clientX, y: event.clientY };
    const source = contextMenuSourceOf(event);
    void (async () => {
      const api = readLocalApi();
      if (!api) return;
      const clicked = await settlePromise(() =>
        menuWithSettings(api.contextMenu, ["bots", "scheduled-tasks"], environmentId)(
          [
            {
              id: "open" as const,
              label: gt({ context: "verb, opens the bot's conversation" })`Open`,
            },
            {
              id: "new-conversation" as const,
              label: gt`New conversation`,
              disabled: !actions.canOperate,
            },
            {
              id: "bot-settings" as const,
              label: gt`Bot settings`,
              children: [
                { id: "page:settings" as const, label: gt`Settings` },
                { id: "page:history" as const, label: gt`Run history` },
                { id: "page:automations" as const, label: gt`Automations` },
                { id: "page:memory" as const, label: gt`Memory` },
                { id: "icon" as const, label: gt`Change icon`, disabled: !actions.canOperate },
                { id: "edit" as const, label: gt`Edit bot`, disabled: !actions.canOperate },
              ],
            },
            {
              id: "inherit" as const,
              label: gt`Create bot from this one`,
              disabled: !actions.canOperate,
            },
            {
              id: "delete" as const,
              label: gt`Delete bot`,
              destructive: true,
              disabled: !actions.canOperate,
              separatorBefore: true,
            },
          ],
          position,
          source,
        ),
      );
      if (clicked._tag === "Failure" || clicked.value === null) return;
      switch (clicked.value) {
        case "open":
          actions.openThread(bot.homeThreadId);
          break;
        case "new-conversation":
          void actions.startConversation(bot);
          break;
        case "icon":
          openBotIconDialog(environmentId, bot.id);
          break;
        case "edit":
          openEditBotDialog(environmentId, bot.id);
          break;
        case "inherit":
          openNewBotFromBotDialog(environmentId, bot.id);
          break;
        case "delete":
          openDeleteBotDialog(environmentId, bot.id);
          break;
        case "page:settings":
        case "page:history":
        case "page:automations":
        case "page:memory":
          requestBotPage(bot.id, BOT_PAGES[clicked.value]);
          actions.openThread(bot.homeThreadId);
          break;
      }
    })();
  };
  return (
    <section className="rounded-lg border bg-card" onContextMenu={openMenu}>
      <div className="flex flex-wrap items-start gap-3 p-3">
        <button
          type="button"
          aria-label={gt`Change icon for ${{ name: bot.name }}`}
          disabled={!actions.canOperate}
          onClick={() => openBotIconDialog(environmentId, bot.id)}
          className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-muted disabled:pointer-events-none"
        >
          <BotAvatar
            environmentId={environmentId}
            bot={bot}
            className="size-5 text-muted-foreground"
          />
        </button>
        <div className="min-w-[min(100%,11rem)] flex-1 space-y-0.5">
          <p className="truncate text-sm font-medium text-foreground">{bot.name}</p>
          <p className="line-clamp-2 text-xs text-muted-foreground">
            {[project?.title, bot.purpose ?? gt`No purpose written yet.`]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            size="xs"
            variant="ghost"
            className="whitespace-nowrap"
            onClick={() => actions.openThread(bot.homeThreadId)}
          >
            <T>Open</T>
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`New conversation`}
            title={gt`New conversation`}
            disabled={!actions.canOperate}
            onClick={() => void actions.startConversation(bot)}
          >
            <MessageSquarePlusIcon className="size-3.5" />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Create bot from ${{ name: bot.name }}`}
            disabled={!actions.canOperate}
            onClick={() => openNewBotFromBotDialog(environmentId, bot.id)}
          >
            <CopyIcon className="size-3.5" />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Edit ${{ name: bot.name }}`}
            title={gt`Edit bot`}
            disabled={!actions.canOperate}
            onClick={() => openEditBotDialog(environmentId, bot.id)}
          >
            <PencilIcon className="size-3.5" />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Delete ${{ name: bot.name }}`}
            title={gt`Delete bot`}
            disabled={!actions.canOperate}
            onClick={() => openDeleteBotDialog(environmentId, bot.id)}
          >
            <Trash2Icon className="size-3.5" />
          </Button>
        </div>
      </div>
      <button
        type="button"
        aria-expanded={jobsOpen}
        className="flex w-full items-center gap-1.5 border-t px-3 py-2 text-start text-xs text-muted-foreground hover:text-foreground"
        onClick={() => setJobsOpen(!jobsOpen)}
      >
        {jobsOpen ? (
          <ChevronDownIcon className="size-3.5" aria-hidden />
        ) : (
          <ChevronRightIcon className="size-3.5" aria-hidden />
        )}
        <T>Jobs</T>
      </button>
      {jobsOpen ? (
        <div className="border-t px-3 py-2">
          <BotAutomations environmentId={environmentId} bot={bot} />
        </div>
      ) : null}
    </section>
  );
}
