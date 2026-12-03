import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { BotIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import * as Cause from "effect/Cause";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  AuthOrchestrationOperateScope,
  type Bot,
  type BotId,
  type EnvironmentId,
  type ThreadId,
  botIdOfTags,
} from "@t3tools/contracts";

import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";

import { Button } from "../ui/button";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Input } from "../ui/input";
import { useAtomCommand } from "../../state/use-atom-command";
import { m } from "../../i18n/messages";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { useEnvironmentBots } from "../../state/bots";
import { useThreadShells } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { SettingsPageContainer, SettingsSection } from "./settingsLayout";

/** A new bot's id: readable and unique enough for the tag it names. */
function newBotId(name: string): BotId {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  const suffix = Math.random().toString(36).slice(2, 6);
  return ((slug.length === 0 ? "bot" : slug) + "-" + suffix) as BotId;
}

export function BotsSettings() {
  const gt = useGT();
  const navigate = useNavigate();
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  const { bots, error } = useEnvironmentBots(primaryEnvironmentId);
  const shells = useThreadShells();
  const upsertBot = useAtomCommand(serverEnvironment.upsertBot, {
    label: "settings bots upsert",
    reportFailure: false,
  });
  const deleteBot = useAtomCommand(serverEnvironment.deleteBot, {
    label: "settings bots delete",
    reportFailure: false,
  });
  const [busy, setBusy] = useState(false);
  const [newBotName, setNewBotName] = useState("");
  const [newHomeThreadId, setNewHomeThreadId] = useState<string>("");

  const botlessThreads = shells.filter(
    (thread) =>
      thread.environmentId === primaryEnvironmentId && botIdOfTags(thread.source.tags) === null,
  );

  const reportFailure = (title: string, error: unknown) => {
    // Command failures arrive as AsyncResult failures; a plain string is already readable.
    const cause =
      typeof error === "object" && error !== null && "_tag" in error && "cause" in error
        ? (error as { readonly cause: Cause.Cause<unknown> }).cause
        : null;
    const description =
      typeof error === "string"
        ? error
        : cause !== null
          ? (thrownErrorMessage(Cause.squash(cause), m) ?? String(error))
          : String(error);
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title,
        description,
      }),
    );
  };

  const canOperate =
    primaryEnvironmentId !== null &&
    readEnvironmentScope(primaryEnvironmentId, AuthOrchestrationOperateScope);

  const create = async () => {
    if (primaryEnvironmentId === null || busy) return;
    if (!canOperate) {
      reportFailure(gt("Cannot change bots here"), gt("This connection cannot change bots."));
      return;
    }
    if (newHomeThreadId.length === 0) return;
    setBusy(true);
    const id = newBotId(newBotName.trim().length === 0 ? "bot" : newBotName.trim());
    const result = await upsertBot({
      environmentId: primaryEnvironmentId,
      input: {
        id,
        homeThreadId: newHomeThreadId as ThreadId,
        ...(newBotName.trim().length === 0 ? {} : { name: newBotName.trim() }),
        enabled: true,
      },
    });
    setBusy(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      reportFailure(gt("Could not create the bot"), result);
      return;
    }
    setNewBotName("");
    setNewHomeThreadId("");
  };

  const remove = async (bot: Bot) => {
    if (primaryEnvironmentId === null || busy) return;
    if (!canOperate) {
      reportFailure(gt("Cannot change bots here"), gt("This connection cannot change bots."));
      return;
    }
    setBusy(true);
    const result = await deleteBot({ environmentId: primaryEnvironmentId, input: { id: bot.id } });
    setBusy(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      reportFailure(gt("Could not delete the bot"), result);
    }
  };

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
            {bots.map((bot) => (
              <li
                key={bot.id}
                className="flex items-center gap-3 rounded-lg border border-border px-3 py-2"
              >
                <BotIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{bot.name}</p>
                  {bot.purpose !== undefined ? (
                    <p className="truncate text-2xs text-muted-foreground">{bot.purpose}</p>
                  ) : null}
                </div>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() =>
                    void navigate({
                      to: "/threads/$environmentId/$threadId",
                      params: {
                        environmentId: primaryEnvironmentId as EnvironmentId,
                        threadId: bot.homeThreadId as ThreadId,
                      },
                    })
                  }
                >
                  <T>Open</T>
                </Button>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt("Delete {name}", { name: bot.name })}
                  disabled={busy}
                  onClick={() => void remove(bot)}
                >
                  <Trash2Icon className="size-3.5" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </SettingsSection>

      <SettingsSection title={gt("Start a bot")}>
        <p className="text-xs text-muted-foreground">
          <T>
            Pick a thread to be the bot's home. The bot keeps that conversation, and its memory and
            automations live in the same workspace.
          </T>
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={newBotName}
            placeholder={gt("Bot name")}
            aria-label={gt("Bot name")}
            className="h-8 w-48"
            onChange={(event) => setNewBotName(event.target.value)}
          />
          <select
            aria-label={gt("Home thread")}
            className="h-8 rounded-md border border-border bg-background px-2 text-xs"
            value={newHomeThreadId}
            onChange={(event) => setNewHomeThreadId(event.target.value)}
          >
            <option value="">{gt("Choose a thread")}</option>
            {botlessThreads.map((thread) => (
              <option key={thread.id} value={thread.id}>
                {thread.title}
              </option>
            ))}
          </select>
          <Button
            size="xs"
            variant="outline"
            disabled={busy || newHomeThreadId.length === 0}
            onClick={() => void create()}
          >
            <PlusIcon className="size-3.5" />
            <T>Create bot</T>
          </Button>
        </div>
      </SettingsSection>
    </SettingsPageContainer>
  );
}
