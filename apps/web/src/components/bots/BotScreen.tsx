import { T, useGT } from "gt-react";
import { BotIcon, FileTextIcon, ListIcon, SettingsIcon } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import {
  BOT_MEMORY_PATH,
  BOT_SOUL_PATH,
  type EnvironmentId,
  type ThreadId,
  botIdOfTags,
} from "@t3tools/contracts";

import { useEnvironmentBots } from "~/state/bots";
import { useQuietThreadShell } from "~/state/entities";
import { cn } from "~/lib/utils";
import { ThreadDetailsSection } from "../chat/ThreadDetailsSection";
import { ThreadDetailsControl } from "../chat/ThreadDetailsControl";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_ROW_CLASS,
  THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS,
} from "../chat/threadDetailsPanelStyles";

/**
 * A bot's home: who it is, what it remembers, and what it runs on its own. Talking to a bot is
 * talking to the thread, so this panel sits beside the conversation rather than replacing it.
 *
 * It draws with the thread details panel's own rows, so a bot's card reads like every other card
 * in that panel instead of standing out as a second design.
 */
export function BotScreen(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { bots } = useEnvironmentBots(props.environmentId);
  const shell = useQuietThreadShell({
    environmentId: props.environmentId,
    threadId: props.threadId,
  });

  const bot =
    shell === null
      ? null
      : (bots.find((candidate) => botIdOfTags(shell.source.tags) === candidate.id) ?? null);
  if (bot === null) return null;

  const hasPurpose = bot.purpose !== undefined;

  return (
    <>
      <ThreadDetailsSection headingId="thread-details-bot-heading" title={gt("Bot")}>
        <div
          className={cn("flex items-start gap-2.5 py-1.5", THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS)}
        >
          <BotIcon className={cn(THREAD_DETAILS_PANEL_ICON_CLASS, "mt-0.5")} aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-foreground/80">{bot.name}</p>
          </div>
          <ThreadDetailsControl
            size="icon-xs"
            variant="ghost"
            part="icon"
            aria-label={gt("Manage bots")}
            onClick={() => void navigate({ to: "/settings/bots" })}
          >
            <SettingsIcon className="size-4" />
          </ThreadDetailsControl>
        </div>
        <p className="text-2xs leading-snug text-muted-foreground">
          {hasPurpose ? bot.purpose : <T>Automations and memory live in its workspace.</T>}
        </p>
      </ThreadDetailsSection>

      <ThreadDetailsSection
        headingId="thread-details-bot-memory-heading"
        title={gt("What it remembers")}
      >
        <ul className="m-0 flex list-none flex-col p-0">
          <li className={cn("flex items-center", THREAD_DETAILS_PANEL_ROW_CLASS)}>
            <FileTextIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
            <span className="min-w-0 flex-1 truncate font-mono text-2xs">{BOT_SOUL_PATH}</span>
            <span className="ms-2 shrink-0 truncate pe-1 text-2xs text-muted-foreground">
              <T>Who it is</T>
            </span>
          </li>
          <li className={cn("flex items-center", THREAD_DETAILS_PANEL_ROW_CLASS)}>
            <ListIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
            <span className="min-w-0 flex-1 truncate font-mono text-2xs">{BOT_MEMORY_PATH}</span>
            <span className="ms-2 shrink-0 truncate pe-1 text-2xs text-muted-foreground">
              <T>Facts it keeps</T>
            </span>
          </li>
        </ul>
      </ThreadDetailsSection>
    </>
  );
}
