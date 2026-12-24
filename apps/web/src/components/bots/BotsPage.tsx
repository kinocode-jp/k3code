import { type Bot, type EnvironmentId, resolveEnvironmentMachineKind } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  MessageSquarePlusIcon,
  PencilIcon,
  PlusIcon,
  Settings2Icon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";

import { useProjects } from "../../state/entities";
import { type EnvironmentPresentation, useEnvironments } from "../../state/environments";
import { useEnvironmentBots } from "../../state/bots";
import { textDirection } from "../../textDirection";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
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
import { BotAutomations } from "./BotScreen";
import { ExternalBotsSection } from "./ExternalBots";
import { useBotActions } from "./useBotActions";
import { useBotContextMenu } from "./useBotContextMenu";

/** ボットを一か所で管理するページ。作成、編集、削除と、各ボットのジョブ（自動化）をここで扱う。 */
export function BotsPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const connected = useEnvironments().environments.filter(
    (environment) => environment.connection.phase === "connected",
  );
  return (
    <AppRouteModal label={gt`Bots`}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex min-h-12 shrink-0 items-center gap-2 border-b ps-5 pe-2">
          <h1 className="min-w-0 flex-1 truncate text-sm font-medium">
            <T>Bots</T>
          </h1>
          <AppRouteModalClose />
        </header>
        <ScrollArea className="min-h-0 flex-1" observeContent>
          <WorkspacePageContainer className="flex flex-col gap-6">
            {connected.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                <T>Connect an environment to see its bots.</T>
              </p>
            ) : (
              connected.map((environment) => (
                <EnvironmentBotCards key={environment.environmentId} environment={environment} />
              ))
            )}
            <ExternalBotsSection />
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

function EnvironmentBotCards(props: { readonly environment: EnvironmentPresentation }) {
  const { environmentId, label, serverConfig } = props.environment;
  const { bots, loaded, error } = useEnvironmentBots(environmentId);
  const actions = useBotActions(environmentId);
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <EnvironmentMachineIcon
          kind={resolveEnvironmentMachineKind(serverConfig)}
          className="size-3.5 shrink-0 text-muted-foreground"
        />
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium" dir={textDirection(label)}>
          {label}
        </h2>
        <Button
          size="xs"
          variant="outline"
          disabled={!actions.canOperate}
          onClick={() => openNewBotDialog(environmentId)}
        >
          <PlusIcon className="size-3.5" />
          <T>New bot</T>
        </Button>
      </div>
      {error !== null ? (
        <p className="text-sm text-destructive">{error}</p>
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
    </section>
  );
}

function BotCard(props: { readonly environmentId: EnvironmentId; readonly bot: Bot }) {
  const { environmentId, bot } = props;
  const gt = useGT();
  const actions = useBotActions(environmentId);
  const openMenu = useBotContextMenu(environmentId);
  const projects = useProjects();
  const [jobsOpen, setJobsOpen] = useState(false);
  const project = projects.find(
    (candidate) => candidate.environmentId === environmentId && candidate.id === bot.projectId,
  );
  return (
    <section className="rounded-lg border bg-card" onContextMenu={(event) => openMenu(bot, event)}>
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
            aria-label={gt`Bot settings`}
            title={gt`Bot settings`}
            onClick={() => actions.openSettings(bot.id)}
          >
            <Settings2Icon className="size-3.5" />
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
