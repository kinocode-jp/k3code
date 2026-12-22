import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { botReferenceText } from "@t3tools/client-runtime/state/thread-list";
import type { Bot, EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { readProject } from "../../state/entities";
import { stackedThreadToast, toastManager } from "../ui/toast";

/** どのボットのメニューにも出す、別のスレッドの AI にボットを伝えるためのコピー項目。 */
export function useBotCopy(environmentId: EnvironmentId) {
  const gt = useGT();
  const m = useMessages();
  const { copyToClipboard } = useCopyToClipboard<{ title: string }>({
    onCopy: ({ title }) => {
      toastManager.add({ type: "success", title });
    },
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Failed to copy the bot`,
          description: thrownErrorMessage(error, m) ?? gt`An error occurred.`,
        }),
      );
    },
  });
  return {
    items: [
      {
        id: "copy-bot-info" as const,
        label: gt`Copy bot info for another AI`,
        separatorBefore: true,
      },
      { id: "copy-bot-id" as const, label: gt`Copy bot ID` },
    ],
    copy: (bot: Bot, what: "copy-bot-info" | "copy-bot-id") => {
      if (what === "copy-bot-id") {
        copyToClipboard(bot.id, { title: gt`Bot ID copied` });
        return;
      }
      const project = readProject({ environmentId, projectId: bot.projectId });
      copyToClipboard(botReferenceText(bot, environmentId, project?.workspaceRoot ?? null), {
        title: gt`Bot info copied`,
      });
    },
  };
}
