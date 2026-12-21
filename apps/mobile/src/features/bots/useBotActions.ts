import { deriveThreadTitleSeed } from "@t3tools/client-runtime/operations";
import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import {
  type Bot,
  botTag,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  type EnvironmentId,
  type ProjectIconOverride,
  ThreadId,
} from "@t3tools/contracts";
import { botNotificationImageTag } from "@t3tools/shared/notify";
import { useGT } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { uuidv4 } from "../../lib/uuid";
import { projectEnvironment } from "../../state/projects";
import { serverEnvironment } from "../../state/server";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  cacheBotNotificationIcon,
  removeBotNotificationIcon,
} from "../agent-awareness/botNotificationIcons";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { forgetQuietBot } from "./useBotQuiet";

/** What a person does with a bot from any screen: open it, talk to it anew, delete it. */
export function useBotActions(environmentId: EnvironmentId) {
  const gt = useGT();
  const canOperate = useAtomValue(serverEnvironment.createBot.permissionAtom(environmentId));
  const deleteBot = useAtomCommand(serverEnvironment.deleteBot, {
    label: "bot delete",
    reportFailure: false,
  });
  const createThread = useAtomCommand(threadEnvironment.create, {
    label: "bot conversation",
    reportFailure: false,
  });
  const setTag = useAtomCommand(threadEnvironment.setTag, {
    label: "bot tag conversation",
    reportFailure: false,
  });
  const discard = useAtomCommand(threadEnvironment.delete, {
    label: "bot discard conversation",
    reportFailure: false,
  });
  const uploadBotIcon = useAtomCommand(serverEnvironment.uploadBotIcon, {
    label: "bot upload icon",
    reportFailure: false,
  });
  const updateProject = useAtomCommand(projectEnvironment.update, {
    label: "bot icon update",
    reportFailure: false,
  });
  const selectDetail = useSelectWorkspaceDetail();

  /** Tells the person what failed and answers whether it did; a cancelled command is not one. */
  const failure = (title: string, result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      // The server's own words ("That file is too large to save."), not the error's shape.
      Dialog.alert(
        title,
        thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`,
      );
      return true;
    }
    return result._tag === "Failure";
  };

  const openThread = (threadId: ThreadId) =>
    selectDetail({
      name: "Thread",
      params: { environmentId: String(environmentId), threadId: String(threadId) },
    });

  const startConversation = async (bot: Bot) => {
    const threadId = ThreadId.make(uuidv4());
    const result = await createThread({
      environmentId,
      input: {
        threadId,
        projectId: bot.projectId,
        title: deriveThreadTitleSeed({ text: "", attachments: [] }),
        modelSelection: bot.modelSelection,
        runtimeMode: bot.runtimeMode,
        interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
        branch: null,
        worktreePath: null,
      },
    });
    if (failure(gt`Could not start a conversation`, result)) return;
    const tagged = await setTag({
      environmentId,
      input: { threadId, tag: botTag(bot.id), tagged: true },
    });
    if (failure(gt`Could not start a conversation`, tagged)) {
      void discard({ environmentId, input: { threadId, onlyIfUnused: true } });
      return;
    }
    openThread(threadId);
  };

  const remove = (bot: Bot, onDeleted?: () => void) =>
    Dialog.alert(
      gt`Delete ${{ name: bot.name }}?`,
      gt`Its conversations and its home folder stay, as an ordinary project.`,
      [
        { text: gt`Cancel`, style: "cancel" },
        {
          text: gt`Delete`,
          style: "destructive",
          onPress: () =>
            void deleteBot({ environmentId, input: { id: bot.id } }).then((result) => {
              if (failure(gt`Could not delete the bot`, result)) return;
              // The project stays as an ordinary one: it must not stay silent with no switch left.
              void forgetQuietBot(environmentId, bot.projectId);
              void removeBotNotificationIcon(environmentId, bot.id);
              onDeleted?.();
            }),
        },
      ],
    );

  const setIcon = async (bot: Bot, icon: ProjectIconOverride | null) => {
    const result = await updateProject({
      environmentId,
      input: {
        projectId: bot.projectId,
        projectIcon: icon,
        faviconPath: null,
      },
    });
    if (failure(gt`Could not update the bot icon`, result)) return false;
    void removeBotNotificationIcon(environmentId, bot.id);
    return true;
  };

  const uploadIcon = async (
    bot: Bot,
    input: { readonly filename: string; readonly contentBase64: string },
  ) => {
    const result = await uploadBotIcon({
      environmentId,
      input: {
        botId: bot.id,
        filename: input.filename,
        contentBase64: input.contentBase64,
      },
    });
    if (failure(gt`Could not upload the bot icon`, result)) return false;
    const faviconPath = result._tag === "Success" ? result.value.faviconPath : null;
    if (faviconPath && /\.(?:png|jpe?g|webp|gif)$/i.test(faviconPath)) {
      void cacheBotNotificationIcon(
        environmentId,
        bot.id,
        botNotificationImageTag(faviconPath),
        input.contentBase64,
      );
    } else {
      void removeBotNotificationIcon(environmentId, bot.id);
    }
    return true;
  };

  return { canOperate, failure, openThread, startConversation, remove, setIcon, uploadIcon };
}
