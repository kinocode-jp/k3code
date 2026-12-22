import { deriveThreadTitleSeed } from "@t3tools/client-runtime/operations";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type Bot,
  type BotCollaborationPolicy,
  type BotId,
  type BotInheritanceOptions,
  type BrowserProfileId,
  type EnvironmentId,
  type ModelSelection,
  type ProjectIconOverride,
  type RuntimeMode,
  type ThreadId,
  botTag,
} from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { useMediaQuery } from "../../hooks/useMediaQuery";
import { m } from "../../i18n/messages";
import { newThreadId } from "../../lib/utils";
import { requestWorkspaceContentFocus } from "../../lib/workspaceFocus";
import { usePaneStore } from "../../panes/paneStore";
import { refreshProjectFaviconUrl } from "../../state/assets";
import { projectEnvironment } from "../../state/projects";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { buildThreadRouteParams, resolveThreadRouteTarget } from "../../threadRoutes";
import { isAppModalPage } from "../sidebar/mainAppLocation";
import { stackedThreadToast, toastManager } from "../ui/toast";

export type BotSettingsPage = "settings" | "history" | "automations" | "memory";

/** ボットの右クリックメニューの項目と、設定画面で開くページの対応。 */
export const BOT_MENU_PAGES = {
  "page:settings": "settings",
  "page:history": "history",
  "page:automations": "automations",
  "page:memory": "memory",
} as const satisfies Record<string, BotSettingsPage>;

export interface CreateBotInput {
  readonly name: string;
  readonly purpose: string | null;
  readonly modelSelection: ModelSelection;
  readonly runtimeMode: RuntimeMode;
  /** The first SOUL.md, for a bot started from a template. */
  readonly soul?: string;
  /** Optional persistent browser profile pinned to this bot. */
  readonly browserProfileId?: BrowserProfileId;
  readonly collaborationPolicy?: BotCollaborationPolicy;
  readonly allowedCallerBotIds?: ReadonlyArray<BotId>;
  readonly setupGuide?: true;
  readonly sharedSkillsEnabled?: boolean;
  /** Optional inheritance from an existing bot (personality, memory, skills). */
  readonly inheritFrom?: BotInheritanceOptions;
  /** The folders the bot works in, besides its own home. */
  readonly folders: ReadonlyArray<{ readonly path: string; readonly name: string }>;
}

export interface UpdateBotInput {
  readonly name?: string;
  readonly purpose?: string | null;
  readonly modelSelection?: ModelSelection;
  readonly runtimeMode?: RuntimeMode;
  readonly browserProfileId?: BrowserProfileId | null;
  readonly collaborationPolicy?: BotCollaborationPolicy;
  readonly allowedCallerBotIds?: ReadonlyArray<BotId>;
  readonly sharedSkillsEnabled?: boolean;
}

type CommandFailure = Parameters<typeof squashAtomCommandFailure>[0];

/**
 * Everything a surface can do to a bot. The sidebar, the bot's home and Settings all go through
 * here, so a bot behaves the same wherever it is changed and failures read the same.
 */
export function useBotActions(environmentId: EnvironmentId | null) {
  const gt = useGT();
  const router = useRouter();
  const isNarrowViewport = useMediaQuery("max-md");
  const createBot = useAtomCommand(serverEnvironment.createBot, {
    label: "bots create",
    reportFailure: false,
  });
  const upsertBot = useAtomCommand(serverEnvironment.upsertBot, {
    label: "bots upsert",
    reportFailure: false,
  });
  const deleteBot = useAtomCommand(serverEnvironment.deleteBot, {
    label: "bots delete",
    reportFailure: false,
  });
  const uploadBotIcon = useAtomCommand(serverEnvironment.uploadBotIcon, {
    label: "bots upload icon",
    reportFailure: false,
  });
  const updateProject = useOrchestrationCommand(projectEnvironment.update, {
    reportFailure: false,
  });
  const createThread = useAtomCommand(threadEnvironment.create, {
    label: "bots create thread",
    reportFailure: false,
  });
  const deleteThread = useAtomCommand(threadEnvironment.delete, {
    label: "bots discard thread",
    reportFailure: false,
  });
  const setThreadTag = useAtomCommand(threadEnvironment.setTag, {
    label: "bots tag thread",
    reportFailure: false,
  });

  // A subscribed hook, not a one-off read: a bare `environmentId` read can outlive the fetch
  // that resolves it, pinning every action here as disabled until something else happens to
  // subscribe to this environment's session.
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);

  const fail = (title: string, failure: CommandFailure | string) => {
    const description =
      typeof failure === "string"
        ? failure
        : (thrownErrorMessage(squashAtomCommandFailure(failure), m) ?? gt`An error occurred.`);
    toastManager.add(stackedThreadToast({ type: "error", title, description }));
  };

  /** Null when this connection may only read, after saying why nothing happened. */
  const writableEnvironment = (): EnvironmentId | null => {
    if (environmentId === null) return null;
    if (canOperate) return environmentId;
    fail(gt`Cannot change bots here`, gt`This connection cannot change bots.`);
    return null;
  };

  const openThread = (threadId: ThreadId) => {
    if (environmentId === null) return;
    const threadRef = scopeThreadRef(environmentId, threadId);
    if (!isNarrowViewport) {
      const modalOpen = isAppModalPage(router.state.location.pathname);
      const currentParams = router.state.matches[router.state.matches.length - 1]?.params ?? {};
      const currentRouteTarget = resolveThreadRouteTarget(currentParams);
      const isSameRouteTarget =
        currentRouteTarget?.kind === "server" &&
        scopedThreadKey(currentRouteTarget.threadRef) === scopedThreadKey(threadRef);
      if (!modalOpen && isSameRouteTarget) {
        if (usePaneStore.getState().focusOrFillEmptyPane({ kind: "server", threadRef })) {
          requestWorkspaceContentFocus();
        }
        return;
      }
      if (modalOpen) {
        if (usePaneStore.getState().focusOrFillEmptyPane({ kind: "server", threadRef })) {
          requestWorkspaceContentFocus();
        }
      }
    }
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
    });
  };

  /** 設定画面にある、このボットだけのページを開く。 */
  const openSettings = (botId: BotId, page: BotSettingsPage = "settings") => {
    if (environmentId === null) return;
    void router.navigate({
      to: "/settings/bots",
      // 設定画面の対象の絞り込み（`machine` など）には触れず、ほかの設定ページへ持ち越さない。
      search: { botHost: environmentId, botId, page },
    });
  };

  const createWithoutOpening = async (input: CreateBotInput): Promise<Bot | null> => {
    const environmentId = writableEnvironment();
    if (environmentId === null) return null;
    // The server makes the home folder, its project and the home thread in one step, so a bot
    // never exists half-made.
    const saved = await createBot({
      environmentId,
      input: {
        name: input.name,
        ...(input.purpose === null ? {} : { purpose: input.purpose }),
        modelSelection: input.modelSelection,
        runtimeMode: input.runtimeMode,
        ...(input.soul === undefined ? {} : { soul: input.soul }),
        ...(input.browserProfileId === undefined
          ? {}
          : { browserProfileId: input.browserProfileId }),
        ...(input.collaborationPolicy === undefined
          ? {}
          : { collaborationPolicy: input.collaborationPolicy }),
        ...(input.allowedCallerBotIds === undefined
          ? {}
          : { allowedCallerBotIds: [...input.allowedCallerBotIds] }),
        ...(input.setupGuide ? { setupGuide: true as const } : {}),
        ...(input.sharedSkillsEnabled === undefined
          ? {}
          : { sharedSkillsEnabled: input.sharedSkillsEnabled }),
        ...(input.inheritFrom === undefined ? {} : { inheritFrom: input.inheritFrom }),
        folders: input.folders,
      },
    });
    if (saved._tag === "Failure") {
      if (!isAtomCommandInterrupted(saved)) fail(gt`Could not create the bot`, saved);
      return null;
    }
    return saved.value.bot;
  };

  const create = async (input: CreateBotInput) => {
    const bot = await createWithoutOpening(input);
    if (bot) openThread(bot.homeThreadId);
    return bot;
  };

  const update = async (bot: Bot, patch: UpdateBotInput): Promise<boolean> => {
    const environmentId = writableEnvironment();
    if (environmentId === null) return false;
    const saved = await upsertBot({
      environmentId,
      input: {
        id: bot.id,
        ...(patch.name === undefined ? {} : { name: patch.name }),
        ...(patch.purpose === undefined ? {} : { purpose: patch.purpose }),
        enabled: bot.enabled,
        // The server falls back to the home thread's model when a save names none, so a save
        // that only renames still has to carry the bot's own.
        modelSelection: patch.modelSelection ?? bot.modelSelection,
        ...(patch.runtimeMode === undefined ? {} : { runtimeMode: patch.runtimeMode }),
        ...(patch.browserProfileId === undefined
          ? {}
          : { browserProfileId: patch.browserProfileId }),
        ...(patch.collaborationPolicy === undefined
          ? {}
          : { collaborationPolicy: patch.collaborationPolicy }),
        ...(patch.allowedCallerBotIds === undefined
          ? {}
          : { allowedCallerBotIds: [...patch.allowedCallerBotIds] }),
        ...(patch.sharedSkillsEnabled === undefined
          ? {}
          : { sharedSkillsEnabled: patch.sharedSkillsEnabled }),
      },
    });
    if (saved._tag === "Failure") {
      if (!isAtomCommandInterrupted(saved)) fail(gt`Could not save the bot`, saved);
      return false;
    }
    return true;
  };

  const remove = async (bot: Bot): Promise<boolean> => {
    const environmentId = writableEnvironment();
    if (environmentId === null) return false;
    const result = await deleteBot({ environmentId, input: { id: bot.id } });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) fail(gt`Could not delete the bot`, result);
      return false;
    }
    return true;
  };

  /** A second conversation with the same bot: same project and model, listed under it. */
  const startConversation = async (bot: Bot): Promise<ThreadId | null> => {
    const environmentId = writableEnvironment();
    if (environmentId === null) return null;
    const threadId = newThreadId();
    const created = await createThread({
      environmentId,
      input: {
        threadId,
        projectId: bot.projectId,
        title: deriveThreadTitleSeed({ text: "", attachments: [] }),
        modelSelection: bot.modelSelection,
        runtimeMode: bot.runtimeMode,
        interactionMode: bot.interactionMode,
        branch: null,
        worktreePath: null,
      },
    });
    if (created._tag === "Failure") {
      if (!isAtomCommandInterrupted(created)) {
        fail(gt`Could not start a conversation`, created);
      }
      return null;
    }
    const tagged = await setThreadTag({
      environmentId,
      input: { threadId, tag: botTag(bot.id), tagged: true },
    });
    if (tagged._tag === "Failure") {
      void deleteThread({ environmentId, input: { threadId, onlyIfUnused: true } });
      if (!isAtomCommandInterrupted(tagged)) fail(gt`Could not start a conversation`, tagged);
      return null;
    }
    openThread(threadId);
    return threadId;
  };

  const setIcon = async (
    bot: Bot,
    icon: ProjectIconOverride | null,
    workspaceRoot?: string | null,
  ): Promise<boolean> => {
    const environmentId = writableEnvironment();
    if (environmentId === null) return false;
    const result = await updateProject({
      environmentId,
      input: {
        projectId: bot.projectId,
        projectIcon: icon,
        faviconPath: null,
      },
    });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) fail(gt`Could not update the bot icon`, result);
      return false;
    }
    if (workspaceRoot) {
      refreshProjectFaviconUrl({ environmentId, cwd: workspaceRoot, faviconPath: null });
    }
    return true;
  };

  const uploadIcon = async (
    bot: Bot,
    input: { readonly filename: string; readonly contentBase64: string },
    workspaceRoot?: string | null,
  ): Promise<boolean> => {
    const environmentId = writableEnvironment();
    if (environmentId === null) return false;
    const result = await uploadBotIcon({
      environmentId,
      input: {
        botId: bot.id,
        filename: input.filename,
        contentBase64: input.contentBase64,
      },
    });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) fail(gt`Could not upload the bot icon`, result);
      return false;
    }
    if (workspaceRoot) {
      refreshProjectFaviconUrl({
        environmentId,
        cwd: workspaceRoot,
        faviconPath: result.value.faviconPath,
      });
    }
    return true;
  };

  return {
    canOperate,
    create,
    createWithoutOpening,
    update,
    remove,
    setIcon,
    uploadIcon,
    startConversation,
    openThread,
    openSettings,
  };
}
