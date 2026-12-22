import type { MenuAction } from "@react-native-menu/menu";
import { useNavigation } from "@react-navigation/native";
import { botReferenceText } from "@t3tools/client-runtime/state/thread-list";
import type { Bot, EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";

import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { useProjects } from "../../state/entities";
import { editBotDraft, emptyBotDraft, startBotDraft } from "./bot-draft-state";
import type { BotPageId } from "./BotRouteScreen";
import { useBotActions } from "./useBotActions";

const BOT_MENU_PAGES = ["settings", "history", "automations", "memory"] as const;

/**
 * ボット一覧で共通のメニュー。長押しはボットの設定を直接開き、「…」はここから項目を選ぶ。
 * PC のサイドバーの右クリックメニューと同じ並びにそろえる。
 */
export function useBotMenu(environmentId: EnvironmentId) {
  const gt = useGT();
  const navigation = useNavigation();
  const actions = useBotActions(environmentId);
  const projects = useProjects();
  const openPage = (bot: Bot, page: BotPageId) =>
    navigation.navigate("SettingsBot", { environmentId, botId: bot.id, page });
  const menuActions: MenuAction[] = [
    {
      id: "open",
      title: gt({ context: "verb, opens the bot's conversation" })`Open`,
      image: "bubble.left",
    },
    {
      id: "conversation",
      title: gt`New conversation`,
      image: "square.and.pencil",
      attributes: { disabled: !actions.canOperate },
    },
    {
      id: "bot-settings",
      title: gt`Bot settings`,
      image: "gearshape",
      subactions: [
        { id: "page:settings", title: gt`Settings` },
        { id: "page:history", title: gt`Run history` },
        { id: "page:automations", title: gt`Automations` },
        { id: "page:memory", title: gt`Memory` },
        {
          id: "edit",
          title: gt`Edit bot`,
          attributes: { disabled: !actions.canOperate },
        },
      ],
    },
    {
      id: "inherit",
      title: gt`Create bot from this one`,
      image: "doc.on.doc",
      attributes: { disabled: !actions.canOperate },
    },
    { id: "copy-bot-info", title: gt`Copy bot info for another AI`, image: "doc.on.doc" },
    { id: "copy-bot-id", title: gt`Copy bot ID`, image: "doc.on.doc" },
    {
      id: "delete",
      title: gt`Delete bot`,
      image: "trash",
      attributes: { destructive: true, disabled: !actions.canOperate },
    },
  ];
  const onPressAction = (bot: Bot, event: string) => {
    if (event === "open") actions.openThread(bot.homeThreadId);
    else if (event === "conversation") void actions.startConversation(bot);
    else if (event === "edit") {
      startBotDraft(editBotDraft(environmentId, bot));
      navigation.navigate("SettingsBotEdit", { environmentId, botId: bot.id });
    } else if (event === "inherit") {
      startBotDraft({
        ...emptyBotDraft(environmentId),
        createMode: "inherit",
        inheritFromBotId: bot.id,
      });
      navigation.navigate("SettingsBotNew", { environmentId });
    } else if (event === "copy-bot-id") {
      copyTextWithHaptic(bot.id, { target: "bot-id" });
    } else if (event === "copy-bot-info") {
      const project = projects.find(
        (candidate) => candidate.environmentId === environmentId && candidate.id === bot.projectId,
      );
      copyTextWithHaptic(botReferenceText(bot, environmentId, project?.workspaceRoot ?? null), {
        target: "bot-info",
      });
    } else if (event === "delete") actions.remove(bot);
    else {
      const page = BOT_MENU_PAGES.find((candidate) => event === "page:" + candidate);
      if (page) openPage(bot, page);
    }
  };
  return {
    canOperate: actions.canOperate,
    menuActions,
    onPressAction,
    openSettings: (bot: Bot) => openPage(bot, "settings"),
  };
}
