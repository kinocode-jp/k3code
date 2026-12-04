import { useAtomValue } from "@effect/atom-react";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { T, useGT, useMessages } from "gt-react";
import {
  BotIcon,
  EllipsisIcon,
  MessageSquarePlusIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { type Bot, type BotId, type EnvironmentId } from "@t3tools/contracts";

import { cn } from "~/lib/utils";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useThreadShells } from "~/state/entities";
import { botOfThread, useEnvironmentBots } from "~/state/bots";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { openDeleteBotDialog, openEditBotDialog, openNewBotDialog } from "../bots/BotDialogs";
import { BotAvatar } from "../bots/BotAvatar";
import { useBotActions } from "../bots/useBotActions";
import { runtimeModeConfig } from "../chat/runtimeModeConfig";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";

const BOTS_EXPANDED_KEY = "t3-sidebar-bots-expanded";

function readExpanded(): boolean {
  try {
    return window.localStorage.getItem(BOTS_EXPANDED_KEY) !== "false";
  } catch {
    return true;
  }
}

/** What a bot is doing right now, read from all of its conversations at once. */
function botActivity(threads: ReadonlyArray<EnvironmentThreadShell>): "waiting" | "working" | null {
  if (threads.some((thread) => thread.hasPendingApprovals || thread.hasPendingUserInput)) {
    return "waiting";
  }
  return threads.some((thread) => threadRuntimeIsActive(thread.runtime)) ? "working" : null;
}

/**
 * A bot is a thread tagged `bot:<id>`. Its home thread opens its chat; its other conversations
 * list beneath it, so one bot's work stays together without a second conversation model.
 */
export function SidebarBotsSection() {
  const gt = useGT();
  const resolve = useMessages();
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  const { bots } = useEnvironmentBots(environmentId);
  const actions = useBotActions(environmentId);
  const shells = useThreadShells();
  const [expanded, setExpanded] = useState(readExpanded);
  const [menuBotId, setMenuBotId] = useState<BotId | null>(null);

  if (environmentId === null) return null;

  const threadsByBotId = new Map<string, Array<EnvironmentThreadShell>>();
  for (const thread of shells) {
    if (thread.environmentId !== environmentId) continue;
    const bot = botOfThread(bots, thread);
    if (bot === null) continue;
    const threads = threadsByBotId.get(bot.id);
    if (threads === undefined) threadsByBotId.set(bot.id, [thread]);
    else threads.push(thread);
  }

  const toggle = () => {
    const next = !expanded;
    setExpanded(next);
    try {
      window.localStorage.setItem(BOTS_EXPANDED_KEY, String(next));
    } catch {
      // A blocked localStorage still toggles this session.
    }
  };

  const botRow = (bot: Bot) => {
    const threads = threadsByBotId.get(bot.id) ?? [];
    const others = threads.filter((thread) => thread.id !== bot.homeThreadId);
    const activity = botActivity(threads);
    const menuOpen = menuBotId === bot.id;
    return (
      <li key={bot.id} className="list-none">
        <div
          className="group/bot relative flex items-center rounded-md hover:bg-sidebar-row-hover"
          onContextMenu={(event) => {
            event.preventDefault();
            setMenuBotId(bot.id);
          }}
        >
          <Link
            to="/threads/$environmentId/$threadId"
            params={{ environmentId: environmentId as EnvironmentId, threadId: bot.homeThreadId }}
            title={bot.purpose ?? bot.name}
            className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-xs text-sidebar-foreground"
          >
            <BotAvatar
              environmentId={environmentId}
              bot={bot}
              className="size-3.5 shrink-0 text-sidebar-muted-foreground"
            />
            <span className="flex min-w-0 flex-col">
              <span className="truncate font-medium">{bot.name}</span>
              <span className="truncate text-2xs text-sidebar-muted-foreground">
                {bot.modelSelection.model} · {resolve(runtimeModeConfig[bot.runtimeMode].label)}
              </span>
            </span>
            {activity !== null ? (
              <span
                role="img"
                aria-label={activity === "waiting" ? gt("Waiting for you") : gt("Working")}
                className={cn(
                  "size-1.5 shrink-0 rounded-full",
                  activity === "waiting" ? "bg-warning" : "bg-info",
                )}
              />
            ) : null}
          </Link>
          <Menu open={menuOpen} onOpenChange={(next) => setMenuBotId(next ? bot.id : null)}>
            <MenuTrigger
              render={
                <button
                  type="button"
                  aria-label={gt("Actions for {name}", { name: bot.name })}
                  className={cn(
                    "me-1 inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-muted-foreground hover:text-sidebar-foreground focus-visible:opacity-100",
                    menuOpen ? "opacity-100" : "opacity-0 group-hover/bot:opacity-100",
                  )}
                />
              }
            >
              <EllipsisIcon className="size-3.5" aria-hidden />
            </MenuTrigger>
            <MenuPopup align="start">
              <MenuItem
                disabled={!actions.canOperate}
                onClick={() => void actions.startConversation(bot)}
              >
                <MessageSquarePlusIcon aria-hidden />
                <T>New conversation</T>
              </MenuItem>
              <MenuItem
                disabled={!actions.canOperate}
                onClick={() => openEditBotDialog(environmentId, bot.id)}
              >
                <PencilIcon aria-hidden />
                <T>Edit bot</T>
              </MenuItem>
              <MenuSeparator />
              <MenuItem
                variant="destructive"
                disabled={!actions.canOperate}
                onClick={() => openDeleteBotDialog(environmentId, bot.id)}
              >
                <Trash2Icon aria-hidden />
                <T>Delete bot</T>
              </MenuItem>
            </MenuPopup>
          </Menu>
        </div>
        {others.map((thread) => (
          <Link
            key={thread.id}
            to="/threads/$environmentId/$threadId"
            params={{ environmentId: environmentId as EnvironmentId, threadId: thread.id }}
            className="flex min-w-0 items-center gap-2 rounded-md py-1 ps-7 pe-2 text-2xs text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
          >
            <span className="min-w-0 truncate">{thread.title}</span>
          </Link>
        ))}
      </li>
    );
  };

  return (
    <section aria-labelledby="sidebar-bots-heading" className="px-1">
      <CollapsibleSectionHeader
        id="sidebar-bots-heading"
        expanded={expanded}
        onClick={toggle}
        accessory={
          bots.length > 0 ? (
            <span className="text-2xs text-sidebar-muted-foreground">{bots.length}</span>
          ) : undefined
        }
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <BotIcon className="size-3.5 shrink-0" aria-hidden />
          <T>Bots</T>
        </span>
      </CollapsibleSectionHeader>
      {expanded ? (
        <>
          {bots.length > 0 ? (
            <ul role="list" className="m-0 flex list-none flex-col gap-px p-0">
              {bots.map(botRow)}
            </ul>
          ) : null}
          <div className="pb-1">
            <button
              type="button"
              onClick={openNewBotDialog}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-2xs text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
            >
              <PlusIcon className="size-3.5" aria-hidden />
              <T>New bot</T>
            </button>
          </div>
        </>
      ) : null}
    </section>
  );
}
