import { type ExternalBot, showsExternalBot } from "@t3tools/client-runtime/external-bots";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthPreviewOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";

import { openUrlInPreview } from "~/browser/openFileInPreview";
import { isPreviewAvailableFor } from "~/browser/previewRuntime";
import { routeThreadRef, useBrowserThread } from "~/browser/useBrowserThread";
import { isElectron } from "~/env";
import { readLocalApi } from "~/localApi";
import {
  reconcilePreviewServerSessions,
  readThreadPreviewState,
  setActivePreviewTab,
} from "~/previewStateStore";
import { useRightPanelStore } from "~/rightPanelStore";
import { readLastActiveEnvironmentId } from "~/state/entities";
import { previewEnvironment } from "~/state/preview";
import { readEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import { toastManager } from "../ui/toast";

// 入口ごとにフックが別なので、連打で 2 つ目のタブが開かないよう全体で共有する。
const openingBots = new Set<ExternalBot["id"]>();

function openTabOf(bot: ExternalBot, threadRef: ScopedThreadRef): string | null {
  const { sessions, closingTabIds } = readThreadPreviewState(threadRef);
  for (const { tabId, navStatus } of Object.values(sessions)) {
    if (closingTabIds.has(tabId) || navStatus._tag === "Idle") continue;
    if (showsExternalBot(bot, navStatus.url)) return tabId;
  }
  return null;
}

function showOpenTab(bot: ExternalBot, threadRef: ScopedThreadRef): boolean {
  const tabId = openTabOf(bot, threadRef);
  if (tabId === null) return false;
  setActivePreviewTab(threadRef, tabId);
  useRightPanelStore.getState().openBrowser(threadRef, tabId);
  return true;
}

/** ボットを内蔵ブラウザか専用アプリで開く。どちらも使えなければ普段のブラウザで開く。 */
export function useOpenExternalBot() {
  const gt = useGT();
  const m = useMessages();
  const router = useRouter();
  const { hasBrowserThread, browserEnvironmentId, openBrowserThread } = useBrowserThread();
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const listPreviews = useAtomQueryRunner(previewEnvironment.list, {
    reportFailure: false,
    refresh: true,
  });

  const reportFailure = (bot: ExternalBot, error: unknown) =>
    toastManager.add({
      type: "error",
      title: gt`Could not open ${{ name: bot.name }}`,
      description: thrownErrorMessage(error, m) ?? bot.url,
    });

  const openInSystemBrowser = async (bot: ExternalBot) => {
    const opened = await settlePromise(async () => readLocalApi()?.shell.openExternal(bot.url));
    if (opened._tag === "Failure") reportFailure(bot, squashAtomCommandFailure(opened));
  };

  const openApp = (bot: ExternalBot, appUrl: string) => {
    // 開けるアプリがないことを確実に知る方法がないので、入手先への道を残す。
    toastManager.add({
      type: "info",
      title: gt`Opening ${{ name: bot.name }}`,
      actionProps: {
        children: gt`Get ${{ app: bot.name }}`,
        onClick: () => void openInSystemBrowser(bot),
      },
    });
    if (!isElectron) {
      window.location.assign(appUrl);
      return;
    }
    void readLocalApi()
      ?.shell.openExternal(appUrl)
      .catch(() => openInSystemBrowser(bot));
  };

  const openInApp = async (bot: ExternalBot) => {
    const onScreen = routeThreadRef(router.state.matches.at(-1)?.params ?? {});
    if (
      onScreen !== null &&
      isPreviewAvailableFor(onScreen.environmentId) &&
      showOpenTab(bot, onScreen)
    ) {
      return;
    }
    const environmentId = browserEnvironmentId(
      null,
      onScreen !== null && hasBrowserThread(onScreen.environmentId)
        ? onScreen.environmentId
        : readLastActiveEnvironmentId(hasBrowserThread),
    );
    if (
      environmentId === null ||
      !readEnvironmentScope(environmentId, AuthPreviewOperateScope) ||
      !isPreviewAvailableFor(environmentId)
    ) {
      return openInSystemBrowser(bot);
    }
    const thread = await settlePromise(() =>
      openBrowserThread(environmentId, gt`Could not open ${{ name: bot.name }}`),
    );
    if (thread._tag === "Failure") {
      reportFailure(bot, squashAtomCommandFailure(thread));
      return;
    }
    const threadRef = thread.value;
    if (threadRef === null) return;
    // 下書きは画面外だったので、手元のタブ一覧は欠けているか、別の場所で閉じられている。
    const tabs = await listPreviews({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId },
    });
    if (tabs._tag === "Success") reconcilePreviewServerSessions(threadRef, tabs.value);
    if (!showOpenTab(bot, threadRef)) {
      const result = await openUrlInPreview({ threadRef, url: bot.url, openPreview });
      if (result._tag === "Failure") {
        if (!isAtomCommandInterrupted(result)) reportFailure(bot, squashAtomCommandFailure(result));
        return;
      }
    }
    useRightPanelStore.getState().setMaximized(threadRef, true);
  };

  return {
    openExternalBot: (bot: ExternalBot) => {
      if (bot.appUrl !== undefined) {
        openApp(bot, bot.appUrl);
        return;
      }
      if (openingBots.has(bot.id)) return;
      openingBots.add(bot.id);
      void openInApp(bot).finally(() => openingBots.delete(bot.id));
    },
    openExternalBotInSystemBrowser: (bot: ExternalBot) => void openInSystemBrowser(bot),
  };
}
