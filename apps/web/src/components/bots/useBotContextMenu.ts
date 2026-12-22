import type { Bot, EnvironmentId } from "@t3tools/contracts";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react";
import type { MouseEvent } from "react";

import { contextMenuSourceOf } from "~/contextMenuSource";
import { readLocalApi } from "~/localApi";
import { menuWithSettings } from "~/settingTargets";
import {
  openBotIconDialog,
  openDeleteBotDialog,
  openEditBotDialog,
  openNewBotFromBotDialog,
} from "./BotDialogs";
import { BOT_MENU_PAGES, useBotActions } from "./useBotActions";
import { useBotCopy } from "./useBotCopy";

/** 右クリックはサイドバーのボットと同じ項目にそろえ、末尾に関係する設定を足す。 */
export function useBotContextMenu(environmentId: EnvironmentId) {
  const gt = useGT();
  const actions = useBotActions(environmentId);
  const botCopy = useBotCopy(environmentId);
  return (bot: Bot, event: MouseEvent) => {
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
            ...botCopy.items,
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
        case "copy-bot-info":
        case "copy-bot-id":
          botCopy.copy(bot, clicked.value);
          break;
        case "delete":
          openDeleteBotDialog(environmentId, bot.id);
          break;
        case "page:settings":
        case "page:history":
        case "page:automations":
        case "page:memory":
          actions.openSettings(bot.id, BOT_MENU_PAGES[clicked.value]);
          break;
      }
    })();
  };
}
