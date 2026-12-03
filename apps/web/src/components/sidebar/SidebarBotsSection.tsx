import { useAtomValue } from "@effect/atom-react";
import { T, useGT } from "gt-react";
import { BotIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { type EnvironmentId, botIdOfTags } from "@t3tools/contracts";

import { cn } from "~/lib/utils";
import { useThreadShells } from "~/state/entities";
import { useEnvironmentBots } from "~/state/bots";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";

const BOTS_EXPANDED_KEY = "t3-sidebar-bots-expanded";

function readExpanded(): boolean {
  try {
    return window.localStorage.getItem(BOTS_EXPANDED_KEY) !== "false";
  } catch {
    return true;
  }
}

/**
 * A bot is a thread tagged `bot:<id>`. Its home thread opens its chat; its other conversations
 * list beneath it, so one bot's work stays together without a second conversation model.
 */
export function SidebarBotsSection() {
  const gt = useGT();
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  const { bots } = useEnvironmentBots(environmentId);
  const shells = useThreadShells();
  const [expanded, setExpanded] = useState(readExpanded);

  if (bots.length === 0) return null;

  const homeByBotId = new Map<string, { id: string; title: string }>();
  const othersByBotId = new Map<string, Array<{ id: string; title: string }>>();
  for (const thread of shells) {
    if (environmentId !== null && thread.environmentId !== environmentId) continue;
    const botId = botIdOfTags(thread.source.tags);
    if (botId === null) continue;
    const bot = bots.find((candidate) => candidate.id === botId);
    const row = { id: thread.id, title: thread.title };
    if (bot !== undefined && bot.homeThreadId === thread.id) {
      homeByBotId.set(botId, row);
      continue;
    }
    const others = othersByBotId.get(botId);
    if (others === undefined) othersByBotId.set(botId, [row]);
    else others.push(row);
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

  return (
    <section aria-labelledby="sidebar-bots-heading" className="px-1">
      <CollapsibleSectionHeader
        id="sidebar-bots-heading"
        expanded={expanded}
        onClick={toggle}
        accessory={<span className="text-2xs text-sidebar-muted-foreground">{bots.length}</span>}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <BotIcon className="size-3.5 shrink-0" aria-hidden />
          <T>Bots</T>
        </span>
      </CollapsibleSectionHeader>
      {expanded ? (
        <ul role="list" className="m-0 flex list-none flex-col gap-px p-0">
          {bots.map((bot) => {
            const home = homeByBotId.get(bot.id) ?? null;
            const others = othersByBotId.get(bot.id) ?? [];
            return (
              <li key={bot.id} className="list-none">
                {home !== null ? (
                  <Link
                    to="/threads/$environmentId/$threadId"
                    params={{
                      environmentId: environmentId as EnvironmentId,
                      threadId: home.id as never,
                    }}
                    className={cn(
                      "flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-xs",
                      "text-sidebar-foreground hover:bg-sidebar-row-hover",
                    )}
                  >
                    <BotIcon
                      className="size-3.5 shrink-0 text-sidebar-muted-foreground"
                      aria-hidden
                    />
                    <span className="min-w-0 truncate font-medium">{bot.name}</span>
                    <span className="ml-auto shrink-0 text-2xs text-sidebar-muted-foreground">
                      {gt("Home")}
                    </span>
                  </Link>
                ) : null}
                {others.map((thread) => (
                  <Link
                    key={thread.id}
                    to="/threads/$environmentId/$threadId"
                    params={{
                      environmentId: environmentId as EnvironmentId,
                      threadId: thread.id as never,
                    }}
                    className="flex min-w-0 items-center gap-2 ps-7 pe-2 py-1 text-2xs text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
                  >
                    <span className="min-w-0 truncate">{thread.title}</span>
                  </Link>
                ))}
              </li>
            );
          })}
        </ul>
      ) : null}
      <div className="px-1 pb-1">
        <Link
          to="/settings/bots"
          className="flex items-center gap-1.5 rounded-md px-2 py-1 text-2xs text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
        >
          <PlusIcon className="size-3" aria-hidden />
          <T>New bot</T>
        </Link>
      </div>
    </section>
  );
}
