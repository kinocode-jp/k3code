import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import {
  type Bot,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  type EnvironmentId,
  ThreadId,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { uuidv4 } from "../../lib/uuid";
import { serverEnvironment } from "../../state/server";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";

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
  const selectDetail = useSelectWorkspaceDetail();

  /** Tells the person what failed and answers whether it did; a cancelled command is not one. */
  const failure = (title: string, result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      Dialog.alert(title, String(squashAtomCommandFailure(result)));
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
        title: bot.name,
        modelSelection: bot.modelSelection,
        runtimeMode: bot.runtimeMode,
        interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
        branch: null,
        worktreePath: null,
      },
    });
    if (failure(gt("Could not start a conversation"), result)) return;
    openThread(threadId);
  };

  const remove = (bot: Bot, onDeleted?: () => void) =>
    Dialog.alert(
      gt("Delete {name}?", { name: bot.name }),
      gt("Its conversations and its home folder stay, as an ordinary project."),
      [
        { text: gt("Cancel"), style: "cancel" },
        {
          text: gt("Delete"),
          style: "destructive",
          onPress: () =>
            void deleteBot({ environmentId, input: { id: bot.id } }).then((result) => {
              if (!failure(gt("Could not delete the bot"), result)) onDeleted?.();
            }),
        },
      ],
    );

  return { canOperate, failure, openThread, startConversation, remove };
}
