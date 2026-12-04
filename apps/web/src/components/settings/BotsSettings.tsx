import { useAtomValue } from "@effect/atom-react";
import { T, useGT } from "gt-react";
import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";

import { Button } from "../ui/button";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { useEnvironmentBots } from "../../state/bots";
import { useProjects } from "../../state/entities";
import { openDeleteBotDialog, openEditBotDialog, openNewBotDialog } from "../bots/BotDialogs";
import { BotAvatar } from "../bots/BotAvatar";
import { useBotActions } from "../bots/useBotActions";
import { SettingsPageContainer, SettingsSection } from "./settingsLayout";

export function BotsSettings() {
  const gt = useGT();
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  const { bots, error } = useEnvironmentBots(primaryEnvironmentId);
  const actions = useBotActions(primaryEnvironmentId);
  const projects = useProjects();

  return (
    <SettingsPageContainer>
      <SettingsSection title={gt("Bots")}>
        <p className="text-xs text-muted-foreground">
          <T>
            A bot is a thread with its own purpose, memory and automations. Open one to talk to it.
          </T>
        </p>
        {error !== null ? (
          <p className="text-xs text-destructive">{error}</p>
        ) : bots.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            <T>No bots yet.</T>
          </p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {bots.map((bot) => {
              const project = projects.find(
                (candidate) =>
                  candidate.environmentId === primaryEnvironmentId &&
                  candidate.id === bot.projectId,
              );
              return (
                <li
                  key={bot.id}
                  className="flex items-center gap-3 rounded-lg border border-border px-3 py-2"
                >
                  {primaryEnvironmentId === null ? null : (
                    <BotAvatar
                      environmentId={primaryEnvironmentId}
                      bot={bot}
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{bot.name}</p>
                    <p className="truncate text-2xs text-muted-foreground">
                      {[project?.title, bot.purpose].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => actions.openThread(bot.homeThreadId)}
                  >
                    <T>Open</T>
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt("Edit {name}", { name: bot.name })}
                    disabled={!actions.canOperate}
                    onClick={() => {
                      if (primaryEnvironmentId !== null)
                        openEditBotDialog(primaryEnvironmentId, bot.id);
                    }}
                  >
                    <PencilIcon className="size-3.5" />
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt("Delete {name}", { name: bot.name })}
                    disabled={!actions.canOperate}
                    onClick={() => {
                      if (primaryEnvironmentId !== null)
                        openDeleteBotDialog(primaryEnvironmentId, bot.id);
                    }}
                  >
                    <Trash2Icon className="size-3.5" />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        <div>
          <Button
            size="xs"
            variant="outline"
            disabled={!actions.canOperate}
            onClick={openNewBotDialog}
          >
            <PlusIcon className="size-3.5" />
            <T>New bot</T>
          </Button>
        </div>
      </SettingsSection>
    </SettingsPageContainer>
  );
}
