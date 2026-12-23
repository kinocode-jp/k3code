import {
  DEFAULT_UNIFIED_SETTINGS,
  type UnifiedSettings,
  type ServerSettings,
} from "@t3tools/contracts/settings";
import * as Equal from "effect/Equal";
import type { SettingsSearchItemId } from "./settingsSearch";

const fields: Partial<Record<SettingsSearchItemId, readonly (keyof UnifiedSettings)[]>> = {
  "storage-worktrees-location": ["worktreesDirectory"],
  "project-defaults": ["projectSettingsOverrides"],
  "default-model": ["defaultModelSelection"],
  "fallback-model": ["fallbackModelSelection"],
  "default-thread-environment": ["defaultThreadEnvironmentId"],
  "default-permissions": ["defaultRuntimeMode"],
  "color-scheme": ["defaultAppearance"],
  theme: ["defaultTheme"],
  "diff-color-scheme": ["diffColorScheme"],
  "chat-width": ["chatWidth"],
  "html-preview-width": ["htmlPreviewWidth"],
  "thread-details-items": ["threadDetailsItems", "threadDetailsOrder", "threadDetailsUsageEnabled"],
  "sidebar-row-layout": ["sidebarRowLayout"],
  "effort-display": ["effortDisplay"],
  "math-rendering": ["mathRenderingEnabled"],
  "panel-animations": ["panelAnimationDurationMs"],
  "environment-identification": ["environmentIdentificationMode"],
  "interface-font": ["fontSizeInterface", "fontFamilySans"],
  "prompt-font": ["fontSizePrompt", "fontFamilyComposer"],
  "code-font": ["fontSizeCode", "fontFamilyCode"],
  "terminal-font": ["fontSizeTerminal", "fontFamilyTerminal"],
  "font-smoothing": ["fontSmoothing"],
  "word-wrap": ["wordWrap"],
  "composer-context": ["persistComposerContextStrip"],
  "project-grouping": ["sidebarProjectGroupingMode", "sidebarProjectGroupingOverrides"],
  "project-order": ["sidebarProjectSortOrder"],
  "snooze-options": ["snoozePresets"],
  "snooze-limited-threads": ["snoozeLimitedThreads"],
  "auto-resume-limited-threads": ["autoResumeLimitedThreads"],
  "provider-fallback-on-error": ["providerFallbackOnError"],
  "provider-fallback-chain": ["providerFallbackChain"],
  "provider-fallback-error-classes": ["providerFallbackErrorClasses"],
  "provider-fallback-max-attempts": ["providerFallbackMaxAttempts"],
  "sidebar-bots-layout": ["sidebarBotsLayout"],
  "working-shelf": ["sidebarWorkingShelfEnabled"],
  "section-colors": ["sidebarSectionColorsEnabled"],
  "boring-sidebar": ["boringSidebarEnabled"],
  "thread-groups": ["threadGroupsEnabled"],
  "boring-sidebar-multiline": ["boringSidebarMultilineRows"],
  "thread-popout-windows": ["threadPopoutWindowsEnabled"],
  "tool-call-visibility": ["toolCallVisibility"],
  "screen-reader-announcements": ["screenReaderAnnouncements"],
  "screen-reader-window-title": ["screenReaderWindowTitle"],
  "guest-links": ["guestSharingEnabled"],
  "workflows-beta": ["workflowsEnabled"],
  "workflow-skipped-runs": ["workflowSkippedRunsKept"],
  "background-compaction-beta": ["backgroundCompactionEnabled"],
  "mcp-gateway-beta": ["mcpGatewayEnabled"],
  "simlock-hosts": ["simlockDeviceHostsEnabled"],
  "worktree-fast-checkout": ["fastWorktreeCheckout"],
  "read-aloud": ["readAloud"],
  "voice-microphone": ["voiceMicrophone", "voiceMicrophones"],
  "dictation-shortcut-mode": ["voiceShortcutMode"],
  "speech-language": ["speechLanguage", "speechTranslateToEnglish"],
  "speech-dictionary": ["speechCustomWords"],
  "speech-project-dictionary": ["speechProjectCustomWords"],
  "speech-post-processing-model": ["speechPostProcessingModelSelection"],
  "speech-correction-word": ["speechCorrectionWord"],
  "speech-silence-filtering": ["speechSilenceFiltering"],
  "remove-filler-words": ["speechRemoveFillerWords"],
  "speech-post-processing": ["speechPostProcessingPrompt"],
  "speech-models": ["speechModelId"],
  "speech-hardware": ["speechAcceleration", "speechModelUnloadTimeout"],
  "speech-streaming": ["speechStreaming"],
  "auto-settle-inactive-threads": ["sidebarAutoSettleAfterDays"],
  "compact-idle-threads": ["compactIdleThreads", "idleCompaction"],
  "auto-settle-merged-threads": ["sidebarAutoSettleOnMerge"],
  "auto-settle-closed-threads": ["sidebarAutoSettleOnClose"],
  "keep-threads-with-pull-requests": ["sidebarAutoSettleKeepPullRequests"],
  "thread-notifications": ["notificationMode"],
  "in-app-notifications": ["inAppNotificationsEnabled"],
  language: ["language"],
  "usage-limits-show-used": ["usageLimitsShowUsed"],
  "time-format": ["timestampFormat"],
  "response-streaming": ["responseStreamingMode"],
  "hide-whitespace-changes": ["diffIgnoreWhitespace"],
  "default-diff-file-state": ["diffFilesCollapsed"],
  "diff-layout": ["diffLayout"],
  "proactive-panels": ["proactivePanelsEnabled"],
  "skills-in-slash-menu": ["showSkillsInSlashMenu"],
  "composer-rich-text": ["composerRichTextEnabled"],
  "send-shortcut": ["sendShortcut"],
  "follow-up-behavior": ["followUpBehavior"],
  "side-thread-open-target": ["sideThreadOpenTarget"],
  "provider-update-checks": ["enableProviderUpdateChecks"],
  "continue-threads-after-server-update": ["continueThreadsAfterServerUpdate"],
  "keep-awake-while-agents-work": ["keepAwakeWhileAgentsWork"],
  "background-activity": ["backgroundActivity", "backgroundActivityProfile"],
  "new-threads": ["defaultThreadEnvMode"],
  "worktree-submodules": ["worktreeSubmodules"],
  "start-from-origin": ["newWorktreesStartFromOrigin"],
  "add-project-starts-in": ["addProjectBaseDirectory"],
  "ghq-clone-layout": ["ghqCloneLayout"],
  "unpin-confirmation": ["confirmThreadUnpin"],
  "archive-confirmation": ["confirmThreadArchive"],
  "delete-confirmation": ["confirmThreadDelete"],
  "terminal-close-confirmation": ["confirmTerminalClose"],
  "quit-confirmation": ["confirmQuit"],
  "text-generation-model": ["textGenerationModelSelection"],
  "mobile-settings-override": ["mobileSettingsOverride"],
  "prompt-suggestions": [
    "promptSuggestionsEnabled",
    "promptSuggestionMode",
    "promptSuggestionCount",
  ],
  "thread-title-instructions": ["threadTitleInstructions"],
  "telemetry-export": ["observability"],
  "agent-feedback": ["agentFeedback"],
  "snap-shot-enabled": ["snapShotEnabled"],
  "snap-shot-accessibility": ["snapShotIncludeAccessibility"],
  "snap-shot-shortcut": ["snapShotShortcut"],
  "snap-shot-sound": ["snapShotPlaySound", "snapShotSound"],
  "snap-shot-flash": ["snapShotFlash"],
  "snap-shot-animations": ["snapShotAnimations"],
  providers: ["providerInstances"],
  "usage-providers": ["usageLimitSources"],
  "text-generators": ["textGenerators"],
  "provider-health-check-interval": ["providerHealthRefreshInterval"],
  "mcp-servers": ["mcpServers"],
  "external-code-mcp": ["externalCodeMcp"],
  "agent-browser-access": ["enableAgentBrowserAccess"],
  "device-sources": ["deviceHosts", "easDeviceHosts", "simlockDeviceHosts"],
  "agent-device-access": ["enableAgentDeviceAccess"],
  "device-hub": ["enableDeviceSupport"],
  "desktop-automation": ["enableComputerUse"],
  "openai-skydive": ["skydiveShortcut"],
  "browser-profiles": ["browserProfiles"],
  "browser-default-profile": ["browserDefaultProfileId"],
  "browser-default-viewport": ["browserDefaultViewport"],
  "browser-default-zoom": ["browserDefaultZoomFactor"],
  "browser-default-appearance": ["browserDefaultAppearance"],
  "browser-recording-frame-rate": ["browserRecordingFrameRate"],
  "browser-recording-key-presses": ["browserRecordingShowKeyPresses"],
  "browser-recording-mouse-presses": ["browserRecordingShowMousePresses"],
  "browser-link-target": ["browserLinkTarget"],
  "browser-search-engine": ["browserSearchEngine", "browserCustomSearchUrl"],
  "pull-request-links-open-in-app": ["pullRequestLinksOpenInApp"],
  "browser-auto-show-floating-preview": ["browserAutoShowFloatingPreview"],
  "automatic-pull": ["defaultAutoPull"],
  "remove-agent-credits-on-merge": ["removeAgentCreditsOnMerge"],
  "pull-request-merge-method": ["pullRequestMergeMethod", "pullRequestMergeMethodOverrides"],
  "source-control": ["sourceControlHosts"],
  "git-fetch-interval": ["automaticGitFetchInterval"],
  "worktree-branch-naming": ["branchNamingMode", "branchNamePrefix", "branchNameInstructions"],

  "source-control-writer-model": ["sourceControlWriterModelSelection"],
  "review-guides": ["reviewGuidesEnabled"],
  "review-guide-model": ["reviewGuideModelSelection"],
  "review-guide-instructions": ["reviewGuideInstructions"],
  "review-guide-verify": ["reviewGuideVerify"],
  "auxiliary-model": ["auxiliaryModelSelection"],
  "spend-limits": ["spendLimits"],
  "project-actions": ["defaultProjectScripts"],
  "environment-icon": ["environmentIcon"],
  "connect-device-approval": ["requireConnectDeviceApproval"],
  "preview-tunnel": ["enablePreviewTunnel"],
  "load-balancing": ["loadBalancingEnabled", "loadBalancingWeights"],
  "secret-providers": ["secretProviders"],
  "setting-appearance-contrast": ["appearanceContrast"],
  "setting-glass-opacity": ["glassOpacity"],
};

export function changedSettings(settings: UnifiedSettings, targets: readonly ServerSettings[]) {
  const changed = new Set<string>();
  const defaults = DEFAULT_UNIFIED_SETTINGS;
  if ([settings, ...targets].some((target) => target.mcpServers["colab-gpu"] !== undefined)) {
    changed.add("colab-gpu");
  }
  // 解除すると null になるので、既定値の undefined との比較はしない。
  if ([settings, ...targets].some((target) => target.mail != null)) changed.add("mail");
  for (const [id, keys] of Object.entries(fields)) {
    if (
      keys?.some(
        (key) =>
          !Equal.equals(settings[key], defaults[key]) ||
          targets.some(
            (target) =>
              Object.hasOwn(target, key) &&
              !Equal.equals(target[key as keyof ServerSettings], defaults[key]),
          ),
      )
    )
      changed.add(id);
  }
  for (const { storageCleanup: current, sourceControlWritingStyle: style } of [
    settings,
    ...targets,
  ]) {
    const standard = defaults.sourceControlWritingStyle;
    if (style.mode !== standard.mode || style.customInstructions !== standard.customInstructions)
      changed.add("source-control-writing-style");
    if (style.followChangeRequestTemplates !== standard.followChangeRequestTemplates)
      changed.add("follow-change-request-templates");
    const base = defaults.storageCleanup;
    if (current.threadHistoryAfterDays !== base.threadHistoryAfterDays)
      changed.add("storage-thread-history");
    if (
      current.logsAfterDays !== base.logsAfterDays ||
      current.browserArtifactsAfterDays !== base.browserArtifactsAfterDays
    )
      changed.add("storage-artifacts");
    if (!Equal.equals(current.worktreeKeepWhen, base.worktreeKeepWhen))
      changed.add("storage-worktree-keep-when");
    if (
      Object.keys(current).some(
        (key) =>
          key.startsWith("worktree") &&
          key !== "worktreeKeepWhen" &&
          !Equal.equals(current[key as keyof typeof current], base[key as keyof typeof base]),
      )
    )
      changed.add("storage-worktrees");
  }
  return changed;
}
