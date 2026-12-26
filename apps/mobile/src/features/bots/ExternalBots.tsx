import { useAtomValue } from "@effect/atom-react";
import {
  addedExternalBots,
  EXTERNAL_BOTS,
  type ExternalBot,
} from "@t3tools/client-runtime/external-bots";
import type { EnvironmentId } from "@t3tools/contracts";
import type { MenuAction } from "@react-native-menu/menu";
import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { Alert, Image, type ImageSourcePropType, Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { cn } from "../../lib/cn";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useEnvironments } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useScaledTextRole } from "../settings/appearance/useScaledTextRole";

const EXTERNAL_BOT_LOGOS: Record<ExternalBot["id"], ImageSourcePropType> = {
  dots: require("../../../assets/external-bot-logos/chatgpt.png") as ImageSourcePropType,
  duet: require("../../../assets/external-bot-logos/claude.png") as ImageSourcePropType,
  muse: require("../../../assets/external-bot-logos/muse.png") as ImageSourcePropType,
  "grok-bot": require("../../../assets/external-bot-logos/grokbot.png") as ImageSourcePropType,
};

export function ExternalBotLogo({
  bot,
  size,
}: {
  readonly bot: ExternalBot;
  readonly size: number;
}) {
  return (
    <Image
      source={EXTERNAL_BOT_LOGOS[bot.id]}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.22) }}
      resizeMode="contain"
      accessibilityIgnoresInvertColors
    />
  );
}

/** Web のリンクは、そのサービスのアプリが入っていればアプリで開く。 */
export async function openExternalBotApp(bot: ExternalBot) {
  if (bot.appUrl !== undefined && (await tryOpenExternalUrl(bot.appUrl))) return;
  await tryOpenExternalUrl(bot.url);
}

/** タップは PC の画面を映す。専用アプリのボットはアプリを開く。 */
export function useOpenExternalBot() {
  const navigation = useNavigation();
  return (bot: ExternalBot) => {
    if (bot.appUrl === undefined) navigation.navigate("ExternalBot", { botId: bot.id });
    else void openExternalBotApp(bot);
  };
}

/** 行とチップで共通の、長押しと「…」の項目。 */
function useExternalBotMenu() {
  const gt = useGT();
  const navigation = useNavigation();
  const open = useOpenExternalBot();
  const { remove } = useExternalBotList();
  return (bot: ExternalBot) => {
    const actions: MenuAction[] = [
      ...(bot.appUrl === undefined ? [{ id: "open", title: gt`View on host` }] : []),
      { id: "app", title: gt`Open in app` },
      { id: "settings", title: gt`Bot settings` },
      { id: "remove", title: gt`Remove from bot list`, attributes: { destructive: true } },
    ];
    return {
      actions,
      onPressAction: ({ nativeEvent }: { nativeEvent: { event: string } }) => {
        if (nativeEvent.event === "open") open(bot);
        else if (nativeEvent.event === "app") void openExternalBotApp(bot);
        else if (nativeEvent.event === "settings") navigation.navigate("SettingsBots");
        else void remove(bot);
      },
    };
  };
}

/** ボットの一覧に並べる他社ボット。どの端末でも同じになるよう、サーバーの設定に持つ。 */
export function useExternalBotList() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    reportFailure: false,
  });
  const connected = environments.filter((environment) => environment.serverConfig !== null);
  const added = addedExternalBots(
    connected.map((environment) => environment.serverConfig?.settings.externalBots),
  );
  const idsOf = (environment: (typeof connected)[number]) =>
    environment.serverConfig?.settings.externalBots ?? [];

  const save = async (
    environmentId: EnvironmentId,
    externalBots: ReadonlyArray<string>,
    bot: ExternalBot,
    wanted: boolean,
  ) => {
    const saved = await updateSettings({ environmentId, input: { patch: { externalBots } } });
    // 古いサーバーは知らない項目を読み捨てるので、返ってきた値でも確かめる。
    const ok = saved._tag === "Success" && saved.value.externalBots.includes(bot.id) === wanted;
    if (!ok) {
      Alert.alert(
        gt`Could not update your bot list`,
        gt`Check the connection, and update K3 Code on that machine.`,
      );
    }
    return ok;
  };

  return {
    added,
    add: async (bot: ExternalBot, environmentId: EnvironmentId | undefined) => {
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

export type ExternalBotRowsVariant = "grouped" | "flat" | "sidebar";

function ExternalBotActionButtons({
  bot,
  compact = false,
  onOpenHost,
}: {
  readonly bot: ExternalBot;
  readonly compact?: boolean;
  readonly onOpenHost: () => void;
}) {
  const gt = useGT();
  const buttonShape = compact
    ? "min-h-[44px] min-w-[120px] rounded-lg px-2.5 py-2"
    : "min-h-[44px] min-w-[132px] rounded-xl px-3 py-2";
  return (
    <View className="flex-row flex-wrap items-stretch gap-2">
      {bot.appUrl === undefined ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`View ${{ name: bot.name }} on host`}
          onPress={onOpenHost}
          className={cn(
            "flex-1 flex-row items-center justify-center gap-1.5 border border-primary/25 bg-primary/10 active:opacity-70",
            buttonShape,
          )}
        >
          <SymbolView
            name="desktopcomputer"
            size={compact ? 13 : 14}
            tintColorClassName="accent-primary"
            type="monochrome"
          />
          <Text className="shrink text-center text-xs font-semibold text-primary" numberOfLines={2}>
            {gt`View on host`}
          </Text>
        </Pressable>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Open ${{ name: bot.name }} in app`}
        onPress={() => void openExternalBotApp(bot)}
        className={cn(
          "flex-1 flex-row items-center justify-center gap-1.5 border border-border bg-card active:opacity-70",
          buttonShape,
        )}
      >
        <SymbolView
          name="arrow.up.right"
          size={compact ? 12 : 13}
          tintColorClassName="accent-icon"
          type="monochrome"
        />
        <Text className="shrink text-center text-xs font-medium text-foreground" numberOfLines={2}>
          {gt`Open in app`}
        </Text>
      </Pressable>
    </View>
  );
}

/** ボットの一覧に、追加した他社ボットを並べる行。ホスト接続とスマホアプリ起動を分けて選べる。 */
export function ExternalBotRows({
  query = "",
  variant = "sidebar",
}: {
  readonly query?: string;
  readonly variant?: ExternalBotRowsVariant;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const open = useOpenExternalBot();
  const menu = useExternalBotMenu();
  const { added } = useExternalBotList();
  const titleTypography = useScaledTextRole("body");
  const threadIconSize = Math.round(titleTypography.fontSize * 1.25);
  const threadIconBox = threadIconSize + 18;
  const shown = added.filter(
    (bot) =>
      bot.name.toLocaleLowerCase().includes(query) || bot.maker.toLocaleLowerCase().includes(query),
  );
  if (shown.length === 0) return null;

  const openOnHost = (bot: ExternalBot) => navigation.navigate("ExternalBot", { botId: bot.id });

  if (variant === "grouped") {
    return (
      <View className="gap-2.5 px-3 pt-2.5">
        {shown.map((bot) => (
          <View key={bot.id} className="overflow-hidden rounded-2xl border border-border bg-card">
            <View className="flex-row items-center pl-3.5 pr-1.5">
              <View className="min-w-0 flex-1">
                <Menu {...menu(bot)} shouldOpenOnLongPress>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt`Open ${{ name: bot.name }}`}
                    onPress={() => open(bot)}
                    className="min-h-[58px] min-w-0 flex-row items-center gap-3 py-2.5 pr-1 active:opacity-70"
                  >
                    <View
                      className="items-center justify-center rounded-xl bg-surface-secondary"
                      style={{ width: threadIconBox, height: threadIconBox }}
                    >
                      <ExternalBotLogo bot={bot} size={threadIconSize} />
                    </View>
                    <View className="min-w-0 flex-1 gap-0.5">
                      <Text className="text-base font-semibold text-foreground" numberOfLines={1}>
                        {bot.name}
                      </Text>
                      <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                        {bot.maker}
                      </Text>
                    </View>
                  </Pressable>
                </Menu>
              </View>
              <Menu {...menu(bot)}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Actions for ${{ name: bot.name }}`}
                  className="size-[38px] items-center justify-center active:opacity-70"
                >
                  <SymbolView
                    name="ellipsis"
                    size={16}
                    tintColorClassName="accent-icon-muted"
                    type="monochrome"
                  />
                </Pressable>
              </Menu>
            </View>
            <View className="border-t border-border-subtle bg-surface-secondary/35 px-3 py-2">
              <ExternalBotActionButtons bot={bot} onOpenHost={() => openOnHost(bot)} />
            </View>
          </View>
        ))}
      </View>
    );
  }

  if (variant === "flat") {
    return (
      <View>
        {shown.map((bot) => (
          <View key={bot.id} className="border-b border-border-subtle/70 pb-2.5 pl-4 pr-2">
            <View className="flex-row items-center">
              <View className="min-w-0 flex-1">
                <Menu {...menu(bot)} shouldOpenOnLongPress>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt`Open ${{ name: bot.name }}`}
                    onPress={() => open(bot)}
                    className="min-h-[56px] min-w-0 flex-row items-center gap-3 py-2 pr-1 active:opacity-70"
                  >
                    <View
                      className="items-center justify-center rounded-xl bg-surface-secondary"
                      style={{ width: threadIconBox, height: threadIconBox }}
                    >
                      <ExternalBotLogo bot={bot} size={threadIconSize} />
                    </View>
                    <View className="min-w-0 flex-1 gap-0.5">
                      <Text className="text-base font-medium text-foreground" numberOfLines={1}>
                        {bot.name}
                      </Text>
                      <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                        {bot.maker}
                      </Text>
                    </View>
                  </Pressable>
                </Menu>
              </View>
              <Menu {...menu(bot)}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Actions for ${{ name: bot.name }}`}
                  className="size-[48px] items-center justify-center active:opacity-70"
                >
                  <SymbolView
                    name="ellipsis"
                    size={16}
                    tintColorClassName="accent-icon-muted"
                    type="monochrome"
                  />
                </Pressable>
              </Menu>
            </View>
            <View className="pr-2" style={{ paddingLeft: threadIconBox + 12 }}>
              <ExternalBotActionButtons bot={bot} compact onOpenHost={() => openOnHost(bot)} />
            </View>
          </View>
        ))}
      </View>
    );
  }

  return (
    <View className="gap-1.5 pt-1">
      {shown.map((bot) => (
        <View
          key={bot.id}
          className="overflow-hidden rounded-xl border border-border-subtle bg-card/70"
        >
          <View className="flex-row items-center">
            <View className="min-w-0 flex-1">
              <Menu {...menu(bot)} shouldOpenOnLongPress>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Open ${{ name: bot.name }}`}
                  onPress={() => open(bot)}
                  className="min-h-[46px] flex-row items-center gap-2.5 px-2.5 py-2 active:opacity-70"
                >
                  <View className="size-7 items-center justify-center rounded-lg bg-surface-secondary">
                    <ExternalBotLogo bot={bot} size={16} />
                  </View>
                  <View className="min-w-0 flex-1">
                    <Text className="text-sm font-medium text-foreground" numberOfLines={1}>
                      {bot.name}
                    </Text>
                    <Text className="text-[11px] text-foreground-muted" numberOfLines={1}>
                      {bot.maker}
                    </Text>
                  </View>
                </Pressable>
              </Menu>
            </View>
            <Menu {...menu(bot)}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Actions for ${{ name: bot.name }}`}
                className="size-[48px] items-center justify-center active:opacity-70"
              >
                <SymbolView
                  name="ellipsis"
                  size={14}
                  tintColorClassName="accent-icon-muted"
                  type="monochrome"
                />
              </Pressable>
            </Menu>
          </View>
          <View className="border-t border-border-subtle/70 bg-surface-secondary/30 px-2 py-1.5">
            <ExternalBotActionButtons bot={bot} compact onOpenHost={() => openOnHost(bot)} />
          </View>
        </View>
      ))}
    </View>
  );
}

/** ボットのバーに、追加した他社ボットを並べる。 */
export function ExternalBotChips() {
  const open = useOpenExternalBot();
  const menu = useExternalBotMenu();
  const { added } = useExternalBotList();
  return added.map((bot) => (
    <Menu key={bot.id} {...menu(bot)} shouldOpenOnLongPress>
      <Pressable
        accessibilityRole="button"
        onPress={() => open(bot)}
        className="min-h-[36px] flex-row items-center gap-1.5 rounded-full border border-border-subtle px-3 py-1.5 active:opacity-70"
      >
        <ExternalBotLogo bot={bot} size={14} />
        <Text className="text-xs text-foreground">{bot.name}</Text>
      </Pressable>
    </Menu>
  ));
}

/** 新しいボットの画面で、他社ボットを選んで一覧に追加する。 */
export function ExternalBotChoices({
  environmentId,
  onAdded,
}: {
  readonly environmentId: EnvironmentId;
  readonly onAdded: () => void;
}) {
  const gt = useGT();
  const { add } = useExternalBotList();
  const open = useOpenExternalBot();
  return (
    <View className="gap-2">
      <Text className="text-sm font-semibold text-foreground">{gt`Add an external bot`}</Text>
      <View className="flex-row flex-wrap gap-2">
        {EXTERNAL_BOTS.map((bot) => (
          <Pressable
            key={bot.id}
            accessibilityRole="button"
            onPress={async () => {
              if (!(await add(bot, environmentId))) return;
              onAdded();
              open(bot);
            }}
            className="min-h-[40px] flex-row items-center gap-1.5 rounded-full border border-border-subtle bg-card px-3 py-2 active:opacity-70"
          >
            <ExternalBotLogo bot={bot} size={16} />
            <Text className="text-xs font-medium text-foreground">{bot.name}</Text>
          </Pressable>
        ))}
      </View>
      <Text className="text-xs text-foreground-muted">
        {gt`It joins your bot list and opens in its own service.`}
      </Text>
    </View>
  );
}

/** 設定の「ボット」で、一覧に並べる他社ボットを足したり外したりする。 */
export function ExternalBotSettings() {
  const gt = useGT();
  const { added, add, remove } = useExternalBotList();
  const primary = useEnvironments().environments.find(
    (environment) => environment.serverConfig !== null,
  );
  const writable = useAtomValue(
    serverEnvironment.updateSettings.permissionAtom(primary?.environmentId ?? null),
  );
  if (primary === undefined) return null;
  return (
    <View className="gap-1">
      {EXTERNAL_BOTS.map((bot) => {
        const listed = added.includes(bot);
        return (
          <View key={bot.id} className="min-h-[52px] flex-row items-center gap-3 px-4 py-1.5">
            <View className="size-8 items-center justify-center rounded-lg bg-surface-secondary">
              <ExternalBotLogo bot={bot} size={18} />
            </View>
            <View className="min-w-0 flex-1">
              <Text className="text-base text-foreground" numberOfLines={1}>
                {bot.name}
              </Text>
              <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                {bot.maker}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              disabled={!writable}
              onPress={() => void (listed ? remove(bot) : add(bot, primary.environmentId))}
              className="min-h-[40px] justify-center px-2 active:opacity-70"
            >
              <Text className="text-sm text-primary">
                {listed ? gt`Remove from list` : gt`Add to list`}
              </Text>
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}
