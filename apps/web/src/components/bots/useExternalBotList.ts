import { useAtomValue } from "@effect/atom-react";
import { addedExternalBots, type ExternalBot } from "@t3tools/client-runtime/external-bots";
import { useGT } from "gt-react";

import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { useEnvironments } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";

/** ボットの一覧に並べる他社ボット。どの端末でも同じになるよう、サーバーの設定に持つ。 */
export function useExternalBotList() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    reportFailure: false,
  });
  const connected = environments.filter((environment) => environment.serverConfig !== null);
  const added = addedExternalBots(
    connected.map((environment) => environment.serverConfig?.settings.externalBots),
  );
  // 追加先の指定がない画面からは、主の PC（なければ最初につながった PC）に足す。
  const defaultEnvironmentId =
    connected.find((environment) => environment.environmentId === primaryEnvironmentId)
      ?.environmentId ??
    connected[0]?.environmentId ??
    null;

  const save = async (
    environmentId: (typeof connected)[number]["environmentId"],
    externalBots: ReadonlyArray<string>,
    bot: ExternalBot,
    wanted: boolean,
  ) => {
    const saved = await updateSettings({ environmentId, input: { patch: { externalBots } } });
    // 古いサーバーは知らない項目を読み捨てるので、返ってきた値でも確かめる。
    const ok = saved._tag === "Success" && saved.value.externalBots.includes(bot.id) === wanted;
    if (!ok) {
      toastManager.add({
        type: "error",
        title: gt`Could not update your bot list`,
        description: gt`Check the connection, and update K3 Code on that machine.`,
      });
    }
    return ok;
  };

  const idsOf = (environment: (typeof connected)[number]) =>
    environment.serverConfig?.settings.externalBots ?? [];

  return {
    added,
    add: async (bot: ExternalBot, environmentId = defaultEnvironmentId) => {
      const target = connected.find((environment) => environment.environmentId === environmentId);
      if (target === undefined) return false;
      const ids = idsOf(target);
      if (ids.includes(bot.id)) return true;
      return save(target.environmentId, [...ids, bot.id], bot, true);
    },
    remove: async (bot: ExternalBot) => {
      await Promise.all(
        connected
          .filter((environment) => idsOf(environment).includes(bot.id))
          .map((environment) =>
            save(
              environment.environmentId,
              idsOf(environment).filter((id) => id !== bot.id),
              bot,
              false,
            ),
          ),
      );
    },
  };
}
