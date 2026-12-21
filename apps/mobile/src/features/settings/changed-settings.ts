import {
  DEFAULT_LANGUAGE,
  PROJECT_SCOPED_SERVER_SETTING_KEYS,
  DEFAULT_SERVER_SETTINGS,
  DEFAULT_READ_ALOUD_SETTINGS,
  type ServerSettings,
} from "@t3tools/contracts";
import { resolveMobileThemeIds, normalizeMobileThemeMode } from "@t3tools/shared/mobileTheme";
import {
  MOBILE_DEFAULT_STORED_LAYOUT,
  resolveSidebarRowLayout,
  isDefaultSidebarRowLayout,
} from "@t3tools/client-runtime/thread-row-layout";
import * as Equal from "effect/Equal";
import type { Preferences } from "../../persistence/mobile-preferences";
import { resolveAppearancePreferences } from "../../lib/appearancePreferences";
import { DEFAULT_COMPOSER_ENTER_BEHAVIOR } from "../../lib/composerEnterBehavior";
import { DEFAULT_FOLLOW_UP_BEHAVIOR } from "../../lib/followUpBehavior";
import {
  resolveMobileProjectGroupingSettings,
  DEFAULT_MOBILE_PROJECT_GROUPING_SETTINGS,
} from "../../state/project-grouping.logic";
import {
  resolveBottomBarTabOrder,
  resolveHiddenNavigationTabs,
} from "../layout/workspace/navigation-tab-order";
import { DEFAULT_K3_RELAY_NOTIFICATIONS } from "../agent-awareness/notification-defaults";
import type { SettingsPageTarget } from "./components/settings-page-targets";
import type { SettingsTopic } from "./settings-topics";

const projectKeys: ReadonlySet<string> = new Set(PROJECT_SCOPED_SERVER_SETTING_KEYS);
type Page = SettingsPageTarget | SettingsTopic;
const serverKeys = {
  suggestions: ["promptSuggestionsEnabled", "promptSuggestionCount", "promptSuggestionMode"],
  models: [
    "auxiliaryModelSelection",
    "textGenerationModelSelection",
    "reviewGuideModelSelection",
    "sourceControlWriterModelSelection",
    "speechPostProcessingModelSelection",
    "reviewGuideInstructions",
    "reviewGuidesEnabled",
    "threadTitleInstructions",
  ],
  automation: [
    "backgroundActivity",
    "automaticGitFetchInterval",
    "providerHealthRefreshInterval",
    "workflowsEnabled",
    "workflowSkippedRunsKept",
    "sidebarAutoSettleKeepPullRequests",
    "idleCompaction",
    "compactIdleThreads",
  ],
  gitAdvanced: [
    "worktreeCleanup",
    "worktreesDirectory",
    "addProjectBaseDirectory",
    "pullRequestMergeMethod",
    "sourceControlWritingStyle",
  ],
  connections: [
    "enableAgentDeviceAccess",
    "enableComputerUse",
    "enableDeviceSupport",
    "enablePreviewTunnel",
    "requireConnectDeviceApproval",
    "guestSharingEnabled",
    "remoteTransportPolicy",
    "e2eeMode",
    "mcpGatewayEnabled",
    "disabledAgentMcpServers",
  ],
  hostSpeech: ["speechAcceleration", "speechModelUnloadTimeout", "speechProjectCustomWords"],
  defaults: ["defaultThreadEnvMode", "defaultRuntimeMode"],
  streaming: ["responseStreamingMode"],
  access: ["enableAgentBrowserAccess", "enableComputerUse"],
  SettingsExternalMcp: ["externalCodeMcp"],
  limits: ["autoResumeLimitedThreads", "snoozeLimitedThreads", "spendLimits"],
  settlement: [
    "sidebarAutoSettleOnMerge",
    "sidebarAutoSettleOnClose",
    "sidebarAutoSettleAfterDays",
  ],
  groups: ["threadGroupsEnabled"],
  checkout: ["fastWorktreeCheckout"],
  compaction: ["backgroundCompactionEnabled"],
  feedback: ["agentFeedback"],
  SettingsFallbackModel: ["fallbackModelSelection"],
  SettingsEnvironmentSourceControl: [
    "defaultAutoPull",
    "removeAgentCreditsOnMerge",
    "reviewGuideVerify",
    "ghqCloneLayout",
    "sourceControlHosts",
  ],
  SettingsWorktrees: [
    "newWorktreesStartFromOrigin",
    "worktreeSubmodules",
    "branchNamingMode",
    "branchNamePrefix",
    "branchNameInstructions",
  ],
  SettingsEnvironmentMaintenance: [
    "enableProviderUpdateChecks",
    "continueThreadsAfterServerUpdate",
    "keepAwakeWhileAgentsWork",
  ],
} satisfies Partial<Record<Page, readonly (keyof ServerSettings)[]>>;

export function changedMobileSettings(
  p: Preferences,
  targets: readonly ServerSettings[],
  defaults: Pick<Preferences, "fontId" | "monoFontId" | "androidNavigationStyle">,
  context: { readonly projectSelected: boolean; readonly hasVoiceDestination: boolean },
): ReadonlySet<string> {
  const changed = new Set<string>();
  const mark = (page: Page, condition: boolean) => {
    if (condition) changed.add(page);
  };
  const appearance = resolveAppearancePreferences(p);
  mark(
    "themes",
    normalizeMobileThemeMode(p.themeMode) !== "system" ||
      !Equal.equals(resolveMobileThemeIds(p), resolveMobileThemeIds({})) ||
      (p.androidNavigationStyle !== undefined &&
        p.androidNavigationStyle !== defaults.androidNavigationStyle),
  );
  mark(
    "text",
    appearance.baseFontSize !== resolveAppearancePreferences({}).baseFontSize ||
      (p.fontId !== undefined && p.fontId !== defaults.fontId) ||
      (p.monoFontId !== undefined && p.monoFontId !== defaults.monoFontId) ||
      p.mathRenderingEnabled === true,
  );
  mark("terminal", appearance.terminalFontSize !== null);
  mark("code", appearance.codeFontSize !== null || appearance.codeWordBreak);
  mark("tools", (p.toolCallVisibility ?? "showAll") !== "showAll");
  mark("bars", p.usageLimitsShowUsed === true);
  mark("folders", p.boringSidebarEnabled === true);

  mark("defaults", !context.projectSelected && p.defaultThreadEnvironmentId != null);
  mark(
    "SettingsBots",
    (p.sidebarBotsLayout ?? "tab") !== "tab" || (p.botsListStyle ?? "flat") !== "flat",
  );
  mark("SettingsLanguage", (p.language ?? DEFAULT_LANGUAGE) !== DEFAULT_LANGUAGE);
  mark(
    "SettingsOrganization",
    (p.language ?? DEFAULT_LANGUAGE) !== DEFAULT_LANGUAGE ||
      p.workingShelfEnabled === false ||
      p.chatStatusSummaryEnabled === true ||
      p.sectionColorsEnabled === false ||
      p.useLastProjectForNewThreads === false ||
      !Equal.equals(
        resolveMobileProjectGroupingSettings(p),
        DEFAULT_MOBILE_PROJECT_GROUPING_SETTINGS,
      ),
  );
  mark(
    "SettingsThreadRows",
    !isDefaultSidebarRowLayout(
      resolveSidebarRowLayout(p.threadRowLayout ?? {}, MOBILE_DEFAULT_STORED_LAYOUT),
      MOBILE_DEFAULT_STORED_LAYOUT,
    ),
  );
  mark(
    "SettingsNavigation",
    !Equal.equals(resolveBottomBarTabOrder(p.navigationTabOrder), resolveBottomBarTabOrder()) ||
      !Equal.equals(
        resolveHiddenNavigationTabs(p.hiddenNavigationTabs),
        resolveHiddenNavigationTabs(),
      ),
  );
  mark(
    "SettingsKeyboard",
    (p.composerEnterBehavior ?? DEFAULT_COMPOSER_ENTER_BEHAVIOR) !==
      DEFAULT_COMPOSER_ENTER_BEHAVIOR,
  );
  mark(
    "SettingsFollowUp",
    (p.followUpBehavior ?? DEFAULT_FOLLOW_UP_BEHAVIOR) !== DEFAULT_FOLLOW_UP_BEHAVIOR ||
      p.streamingHapticsEnabled === true ||
      p.quickPromptsEnabled === false,
  );
  mark("SettingsQuickPrompts", p.quickPrompts !== undefined || p.quickPromptsEnabled === false);
  mark(
    "SettingsVoice",
    context.hasVoiceDestination ||
      !!p.microphones?.length ||
      !Equal.equals(p.readAloud ?? DEFAULT_READ_ALOUD_SETTINGS, DEFAULT_READ_ALOUD_SETTINGS),
  );
  mark(
    "SettingsNotifications",
    p.liveActivitiesEnabled === false ||
      !!p.quietBotProjects?.length ||
      !Equal.equals(
        p.k3relayNotifications ?? DEFAULT_K3_RELAY_NOTIFICATIONS,
        DEFAULT_K3_RELAY_NOTIFICATIONS,
      ),
  );
  mark("SettingsBots", !!p.customBotTemplates?.length);
  for (const settings of targets) {
    for (const [page, keys] of Object.entries(serverKeys)) {
      if (
        keys.some(
          (key) =>
            (!context.projectSelected || projectKeys.has(key)) &&
            !Equal.equals(settings[key], DEFAULT_SERVER_SETTINGS[key]),
        )
      )
        changed.add(page);
    }
    mark(
      "SettingsEnvironmentMaintenance",
      !context.projectSelected &&
        settings.storageCleanup.threadHistoryAfterDays !==
          DEFAULT_SERVER_SETTINGS.storageCleanup.threadHistoryAfterDays,
    );
  }
  return changed;
}
