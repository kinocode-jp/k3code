import { useAtomValue } from "@effect/atom-react";
import { useIsFocused, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  EXTERNAL_BOTS,
  latestExternalBotTab,
  type ExternalBot,
} from "@t3tools/client-runtime/external-bots";
import {
  FILL_PREVIEW_VIEWPORT,
  ThreadId,
  type EnvironmentId,
  type PreviewSessionSnapshot,
  type PreviewTabId,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { useAppForeground } from "../../lib/appState";
import { appAtomRegistry } from "../../state/atom-registry";
import { useEnvironments } from "../../state/environments";
import { previewEnvironment } from "../../state/preview";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { PreviewStreamWebView, type PreviewStreamRef } from "../browser/PreviewStreamWebView";
import { openExternalBotApp } from "./ExternalBots";

interface BotTab {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly tabId: PreviewTabId;
}

/** 他社ボットを、通常のボットのように 1 画面で開く。中身は PC の内蔵ブラウザの映像。 */
export function ExternalBotRouteScreen({ route }: StaticScreenProps<{ readonly botId: string }>) {
  const navigation = useNavigation();
  const bot = EXTERNAL_BOTS.find((entry) => entry.id === route.params.botId);
  if (bot === undefined) {
    return <AppBar title="" onBack={() => navigation.goBack()} />;
  }
  return <ExternalBotScreen key={bot.id} bot={bot} />;
}

/** PC がそのボットを開いていればそのタブ、なければ新しく開いたタブを返す。 */
function useExternalBotTab(bot: ExternalBot) {
  const { environments } = useEnvironments();
  const listAll = useAtomCommand(previewEnvironment.listAll, { reportFailure: false });
  const open = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const close = useAtomCommand(previewEnvironment.close, { reportFailure: false });
  // `fresh` は、今あるタブを探さずに新しく開く。
  const [{ attempt, fresh, preferred }, setRequest] = useState<{
    attempt: number;
    fresh: boolean;
    preferred: EnvironmentId | null;
  }>({ attempt: 0, fresh: false, preferred: null });
  const [result, setResult] = useState<BotTab | "failed" | "closed" | null>(null);

  // PC のアプリを最優先にし、次に追加先の環境を選ぶ。内蔵ブラウザを映せない環境は対象外。
  const rank = (environment: (typeof environments)[number]) =>
    (environment.serverConfig?.environment.capabilities.serverSelfUpdate === "desktop-managed"
      ? 2
      : 0) + (environment.serverConfig?.settings.externalBots.includes(bot.id) ? 1 : 0);
  const targets = environments
    .filter(
      (environment) =>
        environment.connection.phase === "connected" &&
        environment.serverConfig?.environment.capabilities.serverBrowser,
    )
    .sort((a, b) => rank(b) - rank(a))
    .map((environment) => environment.environmentId);
  const targetKey = targets.join(" ");
  // 接続の途中で選ぶと、PC より先につながった別のマシンに開いてしまう。
  // 再接続中は、電源の切れた PC で待ち続けないように待たない。
  const waiting = environments.some(
    ({ connection, serverConfig }) =>
      connection.phase === "connecting" ||
      (connection.phase === "connected" && serverConfig === null),
  );
  const resolving = useRef<number | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- サーバーのタブを探し、なければ開く
  useEffect(() => {
    if (result !== null || waiting || targetKey === "" || resolving.current === attempt) return;
    resolving.current = attempt;
    // スレッドを固定すると、URL がログイン画面などに移っていても同じタブへ戻れる。
    const ownThreadId = ThreadId.make(`external-bot-${bot.id}`);
    void (async () => {
      const listed = await Promise.all(
        targets.map(async (environmentId) => {
          const list = await listAll({ environmentId, input: {} });
          return list._tag === "Success" ? { environmentId, sessions: list.value.sessions } : null;
        }),
      );
      const reachable = listed.filter((entry) => entry !== null);
      const newest = (
        pick: (sessions: ReadonlyArray<PreviewSessionSnapshot>) => PreviewSessionSnapshot | null,
      ) =>
        reachable
          .flatMap(({ environmentId, sessions }) => {
            const tab = pick(sessions);
            return tab === null ? [] : [{ environmentId, tab }];
          })
          .sort((a, b) => b.tab.updatedAt.localeCompare(a.tab.updatedAt))[0];
      // 開き直しの途中で次の開き直しが始まったら、古い結果は使わない。
      if (resolving.current !== attempt) return;
      // 画面が開いたタブはログイン画面などに移っていることがあるので、URL を問わず候補にする。
      const existing = fresh
        ? undefined
        : newest((sessions) => {
            const matched = latestExternalBotTab(bot, sessions);
            const own = sessions.findLast((session) => session.threadId === ownThreadId);
            if (own === undefined) return matched;
            return matched !== null && matched.updatedAt > own.updatedAt ? matched : own;
          });
      if (existing !== undefined) {
        setResult({
          environmentId: existing.environmentId,
          threadId: ThreadId.make(existing.tab.threadId),
          tabId: existing.tab.tabId,
        });
        return;
      }
      // タブの一覧を返せない古いサーバーには開かない。タップのたびにタブが増えてしまう。
      const openable = reachable.filter((entry) =>
        appAtomRegistry.get(previewEnvironment.open.permissionAtom(entry.environmentId)),
      );
      const environmentId = (
        openable.find((entry) => entry.environmentId === preferred) ?? openable[0]
      )?.environmentId;
      if (environmentId === undefined) {
        setResult("failed");
        return;
      }
      // 開き直すときは、この画面が前に開いたタブを残さない。PC で開いたタブは閉じない。
      if (fresh) {
        await Promise.all(
          reachable.flatMap((entry) =>
            entry.sessions
              .filter((session) => session.threadId === ownThreadId)
              .map((session) =>
                close({
                  environmentId: entry.environmentId,
                  input: { threadId: ownThreadId, tabId: session.tabId },
                }),
              ),
          ),
        );
      }
      const opened = await open({
        environmentId,
        input: {
          threadId: ownThreadId,
          url: bot.url,
          viewport: FILL_PREVIEW_VIEWPORT,
          runtime: "server",
        },
      });
      setResult(
        opened._tag === "Success"
          ? { environmentId, threadId: ownThreadId, tabId: opened.value.tabId }
          : "failed",
      );
    })();
    // targets は targetKey が変わらない限り同じ中身。
  }, [attempt, fresh, preferred, targetKey, waiting, result, bot, listAll, open, close, targets]);

  return {
    result: result === null && targetKey === "" && !waiting ? ("unavailable" as const) : result,
    markClosed: () => setResult("closed"),
    /** 引数がなければ、直前の開き直しの指定を引き継ぐ。 */
    retry: (reopen?: { readonly environmentId: EnvironmentId }) => {
      setResult(null);
      setRequest((value) => ({
        attempt: value.attempt + 1,
        fresh: reopen !== undefined || value.fresh,
        preferred: reopen?.environmentId ?? value.preferred,
      }));
    },
  };
}

function ExternalBotScreen({ bot }: { readonly bot: ExternalBot }) {
  const gt = useGT();
  const navigation = useNavigation();
  const { themeVariables } = useAppearancePreferences();
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const { result, markClosed, retry } = useExternalBotTab(bot);
  const streamRef = useRef<PreviewStreamRef>(null);
  const tookControl = useRef<string | null>(null);
  const target = result === null || typeof result === "string" ? null : result;
  const canOpen = useAtomValue(
    previewEnvironment.open.permissionAtom(target?.environmentId ?? null),
  );

  return (
    <SafeAreaView
      edges={["left", "right", "bottom"]}
      style={{ flex: 1, backgroundColor: themeVariables["--color-sheet-solid"] }}
    >
      <AppBar
        title={bot.name}
        onBack={() => navigation.goBack()}
        actions={[
          ...(target === null || !canOpen
            ? []
            : [
                {
                  accessibilityLabel: gt`Open a new page`,
                  icon: "plus" as const,
                  onPress: () => retry({ environmentId: target.environmentId }),
                },
              ]),
          {
            accessibilityLabel: gt`Open in app`,
            icon: "arrow.up.right",
            onPress: () => void openExternalBotApp(bot),
          },
        ]}
      />
      {target !== null ? (
        focused && foreground ? (
          <PreviewStreamWebView
            key={`${target.threadId}:${target.tabId}`}
            environmentId={target.environmentId}
            threadId={target.threadId}
            tabId={target.tabId}
            pdfUri={null}
            ref={streamRef}
            interactive
            background={themeVariables["--color-sheet-solid"]}
            onGone={markClosed}
            onControl={(control) => {
              // 開いた直後に操作を引き受け、ページをスマホの大きさに合わせる。
              // エージェントや別の端末が操作中のときは、タップされるまで奪わない。
              if (control === null) tookControl.current = null;
              else if (control.canOperate && tookControl.current !== target.tabId) {
                tookControl.current = target.tabId;
                if (control.controller === "unclaimed")
                  streamRef.current?.command({ type: "takeControl" });
              }
            }}
          />
        ) : (
          <View className="flex-1" />
        )
      ) : (
        <View className="flex-1 items-center justify-center gap-3 px-6">
          {result === null ? (
            <AppActivityIndicator color={themeVariables["--color-icon"]} />
          ) : (
            <>
              <Text className="text-center text-sm text-foreground-muted">
                {result === "unavailable"
                  ? gt`Connect to a computer running K3 Code to use this bot here.`
                  : result === "closed"
                    ? gt`This tab was closed.`
                    : gt`Could not open this bot. Check that K3 Code on your computer is up to date.`}
              </Text>
              {result === "failed" || result === "closed" ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => retry()}
                  className="min-h-[40px] justify-center px-3 active:opacity-70"
                >
                  <Text className="text-sm text-primary">{gt`Try again`}</Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                onPress={() => void openExternalBotApp(bot)}
                className="min-h-[40px] justify-center px-3 active:opacity-70"
              >
                <Text className="text-sm text-primary">{gt`Open in app`}</Text>
              </Pressable>
            </>
          )}
        </View>
      )}
    </SafeAreaView>
  );
}
