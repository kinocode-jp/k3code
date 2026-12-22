import { confirmAndInstallLocalUpdate } from "../sidebar/SidebarUpdatePill";
import { useResizeImageAttachments } from "../../hooks/useResizeImageAttachments";
import { DEFAULT_RESIZE_IMAGE_ATTACHMENTS } from "../../hooks/useResizeImageAttachments";
import { useSeparateFonts } from "./useSeparateFonts";
import { useSettingsTopic } from "./useSettingsPage";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";

import { useAtomValue } from "@effect/atom-react";
import { NotificationSettings } from "./NotificationSettings";
import { SidebarNavigationSettings } from "./SidebarNavigationSettings";
import {
  useHiddenNavigationEntries,
  useNavigationEntryOrder,
} from "../../hooks/useHiddenNavigationEntries";
import { CheckIcon } from "lucide-react";
import { threadPopoutsSupported } from "~/threadPopoutStore";

import { msg, T, useGT, useMessages, plural, part, type Msg } from "gt-react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";
import {
  type DesktopUpdateChannel,
  IDLE_COMPACTION_MODES,
  type IdleCompactionMode,
  globalIdleCompaction,
  ProviderDriverKind,
  type ProviderInstanceId,
  type SidebarProjectGroupingMode,
} from "@t3tools/contracts";
import {
  DEFAULT_UNIFIED_SETTINGS,
  type DiffLayout,
  MAX_SIDEBAR_AUTO_SETTLE_AFTER_DAYS,
  MIN_SIDEBAR_AUTO_SETTLE_AFTER_DAYS,
  type ResponseStreamingMode,
  type QuitConfirmationMode,
  SidebarBotsLayout,
  SidebarProjectSortOrder,
  ScreenReaderAnnouncements,
  ToolCallVisibility,
} from "@t3tools/contracts/settings";
import {
  managedUpdatesDenial,
  managedUpdatesMessage,
} from "@t3tools/client-runtime/contract-labels";
import { desktopDownloadPage, desktopUpdateChannelOf } from "@t3tools/shared/cliRelease";
import { createModelSelection, pickModelSelection } from "@t3tools/shared/model";
import { resolvePastedPath } from "@t3tools/shared/path";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import { APP_VERSION, HOSTED_APP_CHANNEL, HOSTED_APP_CHANNEL_LABEL } from "../../branding";
import { AboutVersionTitle } from "./AboutVersionTitle";
import { CliCommandSettingsRow } from "./CliCommandSettingsRow";
import { MobileAppSettingsRow } from "./MobileAppSettingsRow";
import { SpendLimitsSettingsSection } from "./SpendLimitsSettings";
import {
  canCheckForUpdate,
  getDesktopUpdateButtonTooltip,
  getDesktopUpdateDisabledReason,
  isDesktopUpdateButtonDisabled,
  manualUpdateGuidance,
  resolveDesktopUpdateButtonAction,
} from "../../components/desktopUpdate.logic";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import { isElectron } from "../../env";
import { buildHostedChannelSelectionUrl, type HostedAppChannel } from "../../hostedPairing";
import {
  readAppearanceModePreference,
  readThemeHalves,
  readThemePreference,
  useTheme,
} from "../../hooks/useTheme";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";
import { useScopedModelDisabledReason } from "./useScopedModelAvailability";
import { useOptionalSettingsScope, useSettingsScope } from "./SettingsScopeContext";
import { localSidebarRowLayoutSetAt } from "../../hooks/useDefaultTheme";
import { scopedIdleCompaction } from "./scopedSettings";
import { ProjectDefaultsSettings } from "./ProjectDefaultsSettings";
import { ThreadTitleInstructionsSettings } from "./ThreadTitleInstructionsSettings";
import { SnoozePresetsRow, sameSnoozePresets } from "./SnoozePresetsSettings";
import { useDesktopUpdateState } from "../../state/desktopUpdate";
import { usePrimaryManagedPolicy } from "../../state/managedPolicy";
import {
  getTextGenerationModelOptionsByInstance,
  resolveAppModelSelectionState,
  selectsPlanAgent,
} from "../../modelSelection";
import { useTextGenerationTargets } from "../../textGenerators";
import { ensureLocalApi, readLocalApi } from "../../localApi";
import { isDefaultSidebarRowLayout, resolveSidebarRowLayout } from "../sidebar/sidebarRowLayout";
import {
  isDefaultThreadDetailsOrder,
  isDefaultThreadDetailsVisibility,
  resolveThreadDetailsOrder,
  resolveThreadDetailsVisibility,
  RESET_THREAD_DETAILS_ITEMS,
} from "../chat/threadDetailsItems";
import { isMacPlatform } from "../../lib/utils";
import {
  useEnvironmentProvidersIgnoringCheckedAt,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import { Button } from "../ui/button";
import { DraftInput } from "../ui/draft-input";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { ScopedSwitch } from "./ScopedSwitch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  autoSettleDaysField,
  cancelAutoSettleDaysField,
  commitAutoSettleDaysField,
  editAutoSettleDaysField,
  failAutoSettleDaysField,
  getChangedBrowserSettingLabels,
  getChangedTypographySettingLabels,
  hasChangedBackgroundActivitySettings,
  isProjectGroupingEnabled,
  projectGroupingModeFromToggle,
  readLastEnabledProjectGroupingMode,
  rememberEnabledProjectGroupingMode,
  syncAutoSettleDaysField,
} from "./SettingsPanels.logic";
import {
  HelpTooltip,
  SETTINGS_PICKER_TRIGGER_CLASSNAME,
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { nativeLanguageName, SYSTEM_LANGUAGE } from "@t3tools/client-runtime/locales";
import { SUPPORTED_LOCALES } from "../../i18n/locales";
import { BackgroundActivitySettingsRow } from "./BackgroundActivitySettings";
import { LegacyImportSettingsRow } from "./LegacyImportSettings";
import { AdvancedSettings } from "./AdvancedSettings";
import { PullRequestLinksOpenInAppSetting } from "./IntegrationsSettings";
import { StorageCleanupSections } from "./StorageSettings";
import { UpdateTrackSwitchDialog } from "./UpdateTrackSwitchDialog";
import { environmentIdsKey } from "~/state/environmentAtomList";
import { environmentSessionStatesAtom } from "~/state/session";
import { useCheckProviderUpdates } from "../ProviderUpdatesAction";
import { canUpdateServer } from "../ServerUpdateAction";
import { updateFromMicrosoftStore } from "../desktopUpdate.toast";
import { downloadLocalUpdate } from "../sidebar/SidebarUpdatePill";
import { useUpdateEverythingRun } from "../sidebar/updateEverythingRun";
import { awaitsTrackSwitch, channelSwitchLabel } from "../sidebar/updateEverything.logic";
import { isHostedByThisApp } from "../sidebar/useUpdateEverything";

const RESPONSE_STREAMING_MODE_LABELS: Record<ResponseStreamingMode, string> = {
  turn: msg("Wait for the full response"),
  paragraph: msg("Show finished paragraphs"),
};

const RESPONSE_STREAMING_MODE_DESCRIPTIONS: Record<ResponseStreamingMode, string> = {
  turn: msg("Text appears once the agent finishes its turn."),
  paragraph: msg("Each paragraph or code block appears as soon as it is complete."),
};

const SIDEBAR_BOTS_LAYOUT_LABELS: Record<SidebarBotsLayout, string> = {
  inline: msg("Sidebar section"),
  switcher: msg("Sidebar switcher"),
  "bar-top": msg("Top bookmark bar"),
  "bar-bottom": msg("Bottom bookmark bar"),
};

const SIDEBAR_PROJECT_SORT_ORDER_LABELS: Record<SidebarProjectSortOrder, string> = {
  updated_at: msg("Last user message"),
  created_at: msg("Created at"),
  manual: msg("Manual"),
};
const isSidebarProjectSortOrder = Schema.is(SidebarProjectSortOrder);

const TIMESTAMP_FORMAT_LABELS = {
  locale: msg("System default"),
  "12-hour": msg("12-hour"),
  "24-hour": msg("24-hour"),
};

const DIFF_LAYOUT_LABELS: Record<DiffLayout, string | Msg> = {
  stacked: msg({ context: "diff layout" })`Stacked`,
  split: msg({ context: "diff layout" })`Split`,
};

const QUIT_CONFIRMATION_MODE_LABELS: Record<QuitConfirmationMode, string> = {
  direct: msg("Direct"),
  hold: msg("Hold"),
  "double-click": msg("Double press"),
};

const DEFAULT_DRIVER_KIND = ProviderDriverKind.make("codex");
function AboutVersionSection() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const messages = useMessages();
  const updateState = useDesktopUpdateState();
  const [switchChannel, setSwitchChannel] = useState<DesktopUpdateChannel | null>(null);
  const [isUpdateActionPending, setIsUpdateActionPending] = useState(false);
  const { environments } = useEnvironments();
  const sessionStates = useAtomValue(
    environmentSessionStatesAtom(
      environmentIdsKey(environments.map(({ environmentId }) => environmentId)),
    ),
  );
  // A second run would replace the first run's progress and local download.
  const updateRun = useUpdateEverythingRun();
  const checkProviderUpdates = useCheckProviderUpdates();

  const hasDesktopBridge = typeof window !== "undefined" && Boolean(window.desktopBridge);
  const selectedUpdateChannel = updateState?.channel ?? "latest";
  // The desktop updates this machine, whose policy the primary environment reports.
  const primaryPolicy = usePrimaryManagedPolicy();
  const updatesDenial = hasDesktopBridge
    ? managedUpdatesDenial(primaryPolicy, messages)
    : undefined;
  const nightlyDeniedBy =
    hasDesktopBridge && primaryPolicy?.limits?.updates?.allowNightly === false
      ? primaryPolicy.organization
      : undefined;
  const selectedHostedAppChannel = hasDesktopBridge ? null : HOSTED_APP_CHANNEL;
  // A switch that failed part way leaves this app or a server on the other track.
  // With its updater off, a switch cannot move this app, so it is not counted.
  const appOffTrack =
    updateState?.enabled !== false && desktopUpdateChannelOf(APP_VERSION) !== selectedUpdateChannel;
  const unswitchedMachines =
    (appOffTrack ? 1 : 0) +
    environments.filter(
      (environment, index) =>
        environment.connection.phase === "connected" &&
        canUpdateServer(sessionStates[index]!) &&
        awaitsTrackSwitch(
          {
            serverConfig: environment.serverConfig,
            hostedByThisApp: isHostedByThisApp(environment),
          },
          selectedUpdateChannel,
          messages,
        ),
    ).length;

  const handleButtonClick = async () => {
    const bridge = window.desktopBridge;
    if (!bridge) return;

    const action = updateState ? resolveDesktopUpdateButtonAction(updateState) : "none";

    if (action === "download") {
      void downloadLocalUpdate(bridge, { notifyDownloaded: false });
      return;
    }

    if (action === "install" && updateState) {
      if (isUpdateActionPending) return;
      setIsUpdateActionPending(true);
      void confirmAndInstallLocalUpdate(bridge, updateState).finally(() =>
        setIsUpdateActionPending(false),
      );
      return;
    }

    if (typeof bridge.checkForUpdate !== "function") return;
    if (!updateState?.storeUpdate) void checkProviderUpdates();
    void bridge
      .checkForUpdate()
      .then((result) => {
        if (!result.checked) {
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: gt`Could not check for updates`,
              description:
                updatesDenial ??
                result.state.message ??
                gt`Automatic updates are not available in this build.`,
            }),
          );
        }
      })
      .catch((error: unknown) => {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Could not check for updates`,
            description:
              error instanceof Error
                ? (thrownErrorMessage(error, messages) ?? error.message)
                : gt`Update check failed.`,
          }),
        );
      });
  };

  const action = updateState ? resolveDesktopUpdateButtonAction(updateState) : "none";
  const store = updateState?.storeUpdate;
  const storeVersionRow = store
    ? (() => {
        const version = store.version;
        const description =
          store.status === "error"
            ? gt`Could not check for updates`
            : version
              ? gt`Update v${{ version }} available`
              : store.status === "current"
                ? gt`Up to Date`
                : gt`Updates are managed by Microsoft Store.`;
        return (
          <SettingsRow
            id={setting("app-version").id}
            title={<AboutVersionTitle />}
            description={description}
            control={
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={store.status === "checking" || store.status === "installing"}
                  onClick={handleButtonClick}
                >
                  {store.status === "checking" ? gt`Checking…` : gt`Check for Updates`}
                </Button>
                {(version || store.status === "error") && (
                  <Button
                    size="sm"
                    disabled={store.status === "installing"}
                    onClick={updateFromMicrosoftStore}
                  >
                    {store.status === "installing"
                      ? gt`Updating through Microsoft Store…`
                      : gt`Update in Microsoft Store`}
                  </Button>
                )}
              </div>
            }
          />
        );
      })()
    : null;
  const disabledReason = getDesktopUpdateDisabledReason(updateState, updatesDenial, messages);
  const buttonTooltip =
    action === "none" && disabledReason !== null
      ? null
      : updateState
        ? getDesktopUpdateButtonTooltip(updateState, messages)
        : null;
  const buttonDisabled =
    action === "none"
      ? !canCheckForUpdate(updateState)
      : isDesktopUpdateButtonDisabled(updateState);

  const actionLabel: Record<string, string> = { download: gt`Download`, install: gt`Install` };
  const statusLabel: Record<string, string> = {
    checking: gt`Checking…`,
    downloading: gt`Downloading…`,
    // Off its track, "up to date" only means no switch is pending; Review moves it.
    ...(appOffTrack ? {} : { "up-to-date": gt`Up to Date` }),
  };
  const buttonLabel =
    actionLabel[action] ?? statusLabel[updateState?.status ?? ""] ?? gt`Check for Updates`;
  const description =
    updateState?.status === "manual" && updateState.availableVersion && !updatesDenial ? (
      <>
        {gt`Update ${{ version: updateState.availableVersion }} available`}.{" "}
        {messages(manualUpdateGuidance)}{" "}
        <Button
          size="xs"
          variant="link"
          onClick={() =>
            void ensureLocalApi().shell.openExternal(desktopDownloadPage(updateState.channel))
          }
        >
          <T>Open downloads</T>
        </Button>
      </>
    ) : updateState?.enabled === false && disabledReason === null ? (
      messages(manualUpdateGuidance)
    ) : action === "download" || action === "install" ? (
      gt`Update available.`
    ) : (
      (disabledReason ?? gt`Current version of the application.`)
    );

  return (
    <>
      {storeVersionRow ?? (
        <SettingsRow
          id={setting("app-version").id}
          title={<AboutVersionTitle />}
          description={description}
          managed={updatesDenial}
          control={
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={buttonDisabled || isUpdateActionPending}
                    onClick={handleButtonClick}
                  >
                    {buttonLabel}
                  </Button>
                }
              />
              {buttonTooltip ? <TooltipPopup>{buttonTooltip}</TooltipPopup> : null}
            </Tooltip>
          }
        />
      )}
      {hasDesktopBridge ? (
        <SettingsRow
          {...setting("update-track")}
          description={
            nightlyDeniedBy !== undefined ? (
              selectedUpdateChannel === "nightly" ? (
                gt`${{ policy: managedUpdatesMessage(nightlyDeniedBy, messages) }} Nightly builds are not available; switch to Stable to keep getting updates.`
              ) : (
                gt`${{ policy: managedUpdatesMessage(nightlyDeniedBy, messages) }} Nightly builds are not available.`
              )
            ) : unswitchedMachines > 0 ? (
              <>
                {gt`${plural(
                  { count: unswitchedMachines },
                  {
                    one: part`${{ count: unswitchedMachines }} machine still runs ${{
                      track: channelSwitchLabel(
                        selectedUpdateChannel === "nightly" ? "latest" : "nightly",
                        messages,
                      ),
                    }}.`,
                    other: part`${{ count: unswitchedMachines }} machines still run ${{
                      track: channelSwitchLabel(
                        selectedUpdateChannel === "nightly" ? "latest" : "nightly",
                        messages,
                      ),
                    }}.`,
                  },
                )}`}{" "}
                {/* The dialog moves what it can and says why it skips the rest. */}
                <Button
                  size="xs"
                  variant="link"
                  disabled={updateRun !== null}
                  onClick={() => setSwitchChannel(selectedUpdateChannel)}
                >
                  <T>Review</T>
                </Button>
              </>
            ) : (
              gt`Switches this app and every connected machine whose database the target release supports.`
            )
          }
          managed={updatesDenial}
          control={
            <Select
              value={selectedUpdateChannel}
              onValueChange={(value) => {
                if (value !== selectedUpdateChannel) {
                  setSwitchChannel(value as DesktopUpdateChannel);
                }
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-full sm:w-40"
                aria-label={gt`Update track`}
                disabled={switchChannel !== null || updateRun !== null}
              >
                <SelectValue>{channelSwitchLabel(selectedUpdateChannel, messages)}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem hideIndicator value="latest">
                  <T>Stable</T>
                </SelectItem>
                <SelectItem
                  hideIndicator
                  value="nightly"
                  disabled={nightlyDeniedBy !== undefined && selectedUpdateChannel !== "nightly"}
                >
                  <T>Nightly</T>
                </SelectItem>
              </SelectPopup>
            </Select>
          }
        />
      ) : selectedHostedAppChannel ? (
        <SettingsRow
          {...setting("update-track")}
          description={gt`Switches the hosted app release channel.`}
          control={
            <Select
              value={selectedHostedAppChannel}
              onValueChange={(value) => {
                if (value === selectedHostedAppChannel) return;
                const channelUrl = buildHostedChannelSelectionUrl({
                  channel: value as HostedAppChannel,
                });
                if (channelUrl !== null) window.location.assign(channelUrl);
              }}
            >
              <SelectTrigger size="sm" className="w-full sm:w-40" aria-label={gt`Update track`}>
                <SelectValue>{HOSTED_APP_CHANNEL_LABEL}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem hideIndicator value="latest">
                  <T>Latest</T>
                </SelectItem>
                <SelectItem hideIndicator value="nightly">
                  <T>Nightly</T>
                </SelectItem>
              </SelectPopup>
            </Select>
          }
        />
      ) : null}
      {hasDesktopBridge ? <CliCommandSettingsRow /> : null}
      {switchChannel === null ? null : (
        <UpdateTrackSwitchDialog channel={switchChannel} onClose={() => setSwitchChannel(null)} />
      )}
    </>
  );
}

export function useSettingsRestore(onRestored?: () => void) {
  const [separateFonts, setSeparateFonts] = useSeparateFonts();
  const messages = useMessages();
  const gt = useGT();
  const { custom: customOrder, setOrder } = useNavigationEntryOrder();
  const [hiddenNavigationEntries, setHiddenNavigationEntries] = useHiddenNavigationEntries();
  const [resizeImageAttachments, setResizeImageAttachments] = useResizeImageAttachments();
  const {
    theme,
    setTheme,
    followSystem,
    setFollowSystem,
    setThemeHalf,
    clearThemeHalves,
    themeHalves,
  } = useTheme();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();

  const isTextGenerationModelDirty = !Equal.equals(
    settings.textGenerationModelSelection ?? null,
    DEFAULT_UNIFIED_SETTINGS.textGenerationModelSelection ?? null,
  );
  const isBackgroundActivityDirty = hasChangedBackgroundActivitySettings(settings);

  const changedSettingLabels = [
    ...(separateFonts ? [gt`Separate fonts`] : []),
    ...(hiddenNavigationEntries.length > 0 || customOrder ? [gt`Navigation entries`] : []),
    ...(theme !== "system" ? [gt`Theme`] : []),
    ...(!followSystem ? [gt`Follow system`] : []),
    ...(themeHalves !== null ? [gt`Theme mix`] : []),
    ...(settings.appearanceContrast !== DEFAULT_UNIFIED_SETTINGS.appearanceContrast
      ? [gt`Contrast`]
      : []),
    ...(settings.glassOpacity !== DEFAULT_UNIFIED_SETTINGS.glassOpacity ? [gt`Glass opacity`] : []),
    ...(settings.diffColorScheme !== DEFAULT_UNIFIED_SETTINGS.diffColorScheme
      ? [gt`Diff colors`]
      : []),
    ...(settings.chatWidth !== DEFAULT_UNIFIED_SETTINGS.chatWidth ? [gt`Chat width`] : []),
    ...(settings.htmlPreviewWidth !== DEFAULT_UNIFIED_SETTINGS.htmlPreviewWidth
      ? [gt`HTML preview width`]
      : []),
    ...(settings.effortDisplay !== DEFAULT_UNIFIED_SETTINGS.effortDisplay
      ? [gt`Effort display`]
      : []),
    ...(settings.mathRenderingEnabled !== DEFAULT_UNIFIED_SETTINGS.mathRenderingEnabled
      ? [gt`Render math`]
      : []),
    ...(settings.panelAnimationDurationMs !== DEFAULT_UNIFIED_SETTINGS.panelAnimationDurationMs
      ? [gt`Panel animations`]
      : []),
    ...(settings.environmentIdentificationMode !==
    DEFAULT_UNIFIED_SETTINGS.environmentIdentificationMode
      ? [gt`Environment identification`]
      : []),
    ...(settings.language !== DEFAULT_UNIFIED_SETTINGS.language ? [gt`Language`] : []),
    ...(settings.usageLimitsShowUsed ? [gt`Show usage consumed`] : []),
    ...(settings.timestampFormat !== DEFAULT_UNIFIED_SETTINGS.timestampFormat
      ? [gt`Time format`]
      : []),
    ...(settings.notificationMode !== DEFAULT_UNIFIED_SETTINGS.notificationMode
      ? [gt`Thread notifications`]
      : []),
    ...(settings.inAppNotificationsEnabled !== DEFAULT_UNIFIED_SETTINGS.inAppNotificationsEnabled
      ? [gt`In-app notifications`]
      : []),
    ...(threadPopoutsSupported &&
    settings.threadPopoutWindowsEnabled !== DEFAULT_UNIFIED_SETTINGS.threadPopoutWindowsEnabled
      ? [gt`Use separate windows`]
      : []),
    ...(settings.sidebarProjectGroupingMode !== DEFAULT_UNIFIED_SETTINGS.sidebarProjectGroupingMode
      ? [gt`Project Grouping`]
      : []),
    ...(settings.sidebarProjectSortOrder !== DEFAULT_UNIFIED_SETTINGS.sidebarProjectSortOrder
      ? [gt`Project order`]
      : []),
    ...(settings.sidebarBotsLayout !== DEFAULT_UNIFIED_SETTINGS.sidebarBotsLayout
      ? [gt`Bot display`]
      : []),
    ...(settings.sidebarWorkingShelfEnabled !== DEFAULT_UNIFIED_SETTINGS.sidebarWorkingShelfEnabled
      ? [gt`Working section`]
      : []),
    ...(settings.sidebarSectionColorsEnabled !==
    DEFAULT_UNIFIED_SETTINGS.sidebarSectionColorsEnabled
      ? [gt`Section colors`]
      : []),
    ...(settings.sidebarAutoSettleAfterDays !== DEFAULT_UNIFIED_SETTINGS.sidebarAutoSettleAfterDays
      ? [gt`Auto-settle inactive threads`]
      : []),
    ...(settings.sidebarAutoSettleKeepPullRequests !==
    DEFAULT_UNIFIED_SETTINGS.sidebarAutoSettleKeepPullRequests
      ? [gt`Keep threads with a PR`]
      : []),
    ...(settings.sidebarAutoSettleOnMerge !== DEFAULT_UNIFIED_SETTINGS.sidebarAutoSettleOnMerge
      ? [gt`Auto-settle merged threads`]
      : []),
    ...(settings.sidebarAutoSettleOnClose !== DEFAULT_UNIFIED_SETTINGS.sidebarAutoSettleOnClose
      ? [gt`Auto-settle closed threads`]
      : []),
    ...(settings.autoResumeLimitedThreads !== DEFAULT_UNIFIED_SETTINGS.autoResumeLimitedThreads
      ? [gt`Resume after usage limits`]
      : []),
    ...(settings.snoozeLimitedThreads !== DEFAULT_UNIFIED_SETTINGS.snoozeLimitedThreads
      ? [gt`Snooze until limits reset`]
      : []),
    ...(settings.providerFallbackOnError !== DEFAULT_UNIFIED_SETTINGS.providerFallbackOnError
      ? [gt`Auto-fallback on provider error`]
      : []),
    ...(!Equal.equals(
      settings.providerFallbackChain,
      DEFAULT_UNIFIED_SETTINGS.providerFallbackChain,
    )
      ? [gt`Secondary provider chain`]
      : []),
    ...(!Equal.equals(
      settings.providerFallbackErrorClasses,
      DEFAULT_UNIFIED_SETTINGS.providerFallbackErrorClasses,
    )
      ? [gt`Fallback error triggers`]
      : []),
    ...(settings.providerFallbackMaxAttempts !==
    DEFAULT_UNIFIED_SETTINGS.providerFallbackMaxAttempts
      ? [gt`Max consecutive fallbacks`]
      : []),
    ...(!sameSnoozePresets(settings.snoozePresets, DEFAULT_UNIFIED_SETTINGS.snoozePresets)
      ? [gt`Snooze options`]
      : []),
    ...(settings.wordWrap !== DEFAULT_UNIFIED_SETTINGS.wordWrap ? [gt`Word wrap`] : []),
    ...(settings.persistComposerContextStrip !==
    DEFAULT_UNIFIED_SETTINGS.persistComposerContextStrip
      ? [gt`Composer context`]
      : []),
    ...(settings.sharedPanelWidth !== DEFAULT_UNIFIED_SETTINGS.sharedPanelWidth
      ? [gt`Shared panel width`]
      : []),
    ...getChangedTypographySettingLabels(settings, messages),
    ...(!isDefaultSidebarRowLayout(resolveSidebarRowLayout(settings.sidebarRowLayout))
      ? [gt`Sidebar thread rows`]
      : []),
    ...(!isDefaultThreadDetailsVisibility(resolveThreadDetailsVisibility(settings)) ||
    !isDefaultThreadDetailsOrder(resolveThreadDetailsOrder(settings))
      ? [gt`Thread details`]
      : []),
    ...(settings.diffFilesCollapsed !== DEFAULT_UNIFIED_SETTINGS.diffFilesCollapsed
      ? [gt`Default diff file state`]
      : []),
    ...(settings.diffIgnoreWhitespace !== DEFAULT_UNIFIED_SETTINGS.diffIgnoreWhitespace
      ? [gt`Diff whitespace changes`]
      : []),
    ...(settings.diffLayout !== DEFAULT_UNIFIED_SETTINGS.diffLayout ? [gt`Diff layout`] : []),
    ...(settings.proactivePanelsEnabled !== DEFAULT_UNIFIED_SETTINGS.proactivePanelsEnabled
      ? [gt`Open subagents, pull requests, and changes panels proactively`]
      : []),
    ...(settings.showSkillsInSlashMenu !== DEFAULT_UNIFIED_SETTINGS.showSkillsInSlashMenu
      ? [gt`Show skills in slash menu`]
      : []),
    ...(settings.composerRichTextEnabled !== DEFAULT_UNIFIED_SETTINGS.composerRichTextEnabled
      ? [gt`Rich text composer`]
      : []),
    ...(settings.sendShortcut !== DEFAULT_UNIFIED_SETTINGS.sendShortcut ? [gt`Send shortcut`] : []),
    ...(resizeImageAttachments !== DEFAULT_RESIZE_IMAGE_ATTACHMENTS
      ? [gt`Resize image attachments`]
      : []),
    ...(settings.followUpBehavior !== DEFAULT_UNIFIED_SETTINGS.followUpBehavior
      ? [gt`Follow-up behavior`]
      : []),
    ...(settings.sideThreadOpenTarget !== DEFAULT_UNIFIED_SETTINGS.sideThreadOpenTarget
      ? [gt`Open subagents and side chats in`]
      : []),
    ...(settings.toolCallVisibility !== DEFAULT_UNIFIED_SETTINGS.toolCallVisibility
      ? [gt`Tool calls in chat`]
      : []),
    ...(settings.openThreadsAtLastUserMessage !==
    DEFAULT_UNIFIED_SETTINGS.openThreadsAtLastUserMessage
      ? [gt`Open threads at the start of the latest message`]
      : []),
    ...(settings.screenReaderAnnouncements !== DEFAULT_UNIFIED_SETTINGS.screenReaderAnnouncements
      ? [gt`Screen reader announcements`]
      : []),
    ...(settings.screenReaderWindowTitle !== DEFAULT_UNIFIED_SETTINGS.screenReaderWindowTitle
      ? [gt`Screen reader window title`]
      : []),
    ...(settings.responseStreamingMode !== DEFAULT_UNIFIED_SETTINGS.responseStreamingMode
      ? [gt`Response streaming`]
      : []),
    ...(settings.enableProviderUpdateChecks !== DEFAULT_UNIFIED_SETTINGS.enableProviderUpdateChecks
      ? [gt`Provider update checks`]
      : []),
    ...(settings.continueThreadsAfterServerUpdate !==
    DEFAULT_UNIFIED_SETTINGS.continueThreadsAfterServerUpdate
      ? [gt`Continue threads after restarts`]
      : []),
    ...(isBackgroundActivityDirty ? [gt`Background activity`] : []),
    ...(settings.keepAwakeWhileAgentsWork !== DEFAULT_UNIFIED_SETTINGS.keepAwakeWhileAgentsWork
      ? [gt`Keep awake while agents work`]
      : []),
    ...(settings.defaultThreadEnvMode !== DEFAULT_UNIFIED_SETTINGS.defaultThreadEnvMode
      ? [gt`New thread mode`]
      : []),
    ...(settings.defaultThreadEnvironmentId !== DEFAULT_UNIFIED_SETTINGS.defaultThreadEnvironmentId
      ? [gt`Default thread environment`]
      : []),
    ...(settings.newWorktreesStartFromOrigin !==
    DEFAULT_UNIFIED_SETTINGS.newWorktreesStartFromOrigin
      ? [gt`New worktrees start from remote`]
      : []),
    ...(settings.addProjectBaseDirectory !== DEFAULT_UNIFIED_SETTINGS.addProjectBaseDirectory
      ? [gt`Add project base directory`]
      : []),
    ...(settings.ghqCloneLayout !== DEFAULT_UNIFIED_SETTINGS.ghqCloneLayout
      ? [gt`Clone into host folders`]
      : []),
    ...(settings.confirmThreadUnpin !== DEFAULT_UNIFIED_SETTINGS.confirmThreadUnpin
      ? [gt`Unpin confirmation`]
      : []),
    ...(settings.confirmThreadArchive !== DEFAULT_UNIFIED_SETTINGS.confirmThreadArchive
      ? [gt`Archive confirmation`]
      : []),
    ...(settings.confirmTerminalClose !== DEFAULT_UNIFIED_SETTINGS.confirmTerminalClose
      ? [gt`Terminal close confirmation`]
      : []),
    ...(settings.confirmThreadDelete !== DEFAULT_UNIFIED_SETTINGS.confirmThreadDelete
      ? [gt`Delete confirmation`]
      : []),
    ...(settings.confirmQuit !== DEFAULT_UNIFIED_SETTINGS.confirmQuit ? [gt`Quit shortcut`] : []),
    ...(isTextGenerationModelDirty ? [gt`Text generation model`] : []),
    ...(settings.threadTitleInstructions !== DEFAULT_UNIFIED_SETTINGS.threadTitleInstructions
      ? [gt`Thread title instructions`]
      : []),
    ...getChangedBrowserSettingLabels(settings, messages),
    ...(settings.enableAgentBrowserAccess !== DEFAULT_UNIFIED_SETTINGS.enableAgentBrowserAccess
      ? [gt`Agent browser access`]
      : []),
  ];

  const restoreDefaults = async () => {
    if (changedSettingLabels.length === 0) return;
    const api = readLocalApi();
    const confirmed = await (api ?? ensureLocalApi()).dialogs.confirm(
      [
        gt`Restore default settings?`,
        gt`This will reset: ${{ settings: changedSettingLabels.join(", ") }}.`,
      ].join("\n"),
      { variant: "destructive" },
    );
    if (!confirmed) return;

    // Reset only dirty theme keys so storage failures cannot block other settings; re-read after confirmation
    // for safe rollback.
    let previousTheme = theme;
    try {
      previousTheme = readThemePreference();
    } catch {}
    const liveHalves = readThemeHalves();
    const needsThemeReset = previousTheme !== "system";
    const needsMixReset = liveHalves !== null;
    const needsFollowSystemReset = readAppearanceModePreference(previousTheme) !== "system";
    const notifyThemeRestoreFailure = () => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Couldn’t restore theme settings`,
          description: gt`Try again.`,
        }),
      );
    };
    // Restore the base preference before the mix because restoring the base clears the mix.
    const previousHalves = liveHalves;
    const rollbackThemeState = () => {
      if (needsThemeReset) setTheme(previousTheme);
      if (previousHalves?.light) setThemeHalf("light", previousHalves.light);
      if (previousHalves?.dark) setThemeHalf("dark", previousHalves.dark);
    };
    if (needsThemeReset && !setTheme("system")) {
      notifyThemeRestoreFailure();
      return;
    }
    if (needsMixReset && !clearThemeHalves()) {
      rollbackThemeState();
      notifyThemeRestoreFailure();
      return;
    }
    if (needsFollowSystemReset && !setFollowSystem(true)) {
      rollbackThemeState();
      notifyThemeRestoreFailure();
      return;
    }
    updateSettings({
      appearanceContrast: DEFAULT_UNIFIED_SETTINGS.appearanceContrast,
      diffColorScheme: DEFAULT_UNIFIED_SETTINGS.diffColorScheme,
      chatWidth: DEFAULT_UNIFIED_SETTINGS.chatWidth,
      htmlPreviewWidth: DEFAULT_UNIFIED_SETTINGS.htmlPreviewWidth,
      effortDisplay: DEFAULT_UNIFIED_SETTINGS.effortDisplay,
      mathRenderingEnabled: DEFAULT_UNIFIED_SETTINGS.mathRenderingEnabled,
      language: DEFAULT_UNIFIED_SETTINGS.language,
      usageLimitsShowUsed: DEFAULT_UNIFIED_SETTINGS.usageLimitsShowUsed,
      timestampFormat: DEFAULT_UNIFIED_SETTINGS.timestampFormat,
      notificationMode: DEFAULT_UNIFIED_SETTINGS.notificationMode,
      inAppNotificationsEnabled: DEFAULT_UNIFIED_SETTINGS.inAppNotificationsEnabled,
      ...(threadPopoutsSupported
        ? { threadPopoutWindowsEnabled: DEFAULT_UNIFIED_SETTINGS.threadPopoutWindowsEnabled }
        : {}),
      wordWrap: DEFAULT_UNIFIED_SETTINGS.wordWrap,
      persistComposerContextStrip: DEFAULT_UNIFIED_SETTINGS.persistComposerContextStrip,
      sharedPanelWidth: DEFAULT_UNIFIED_SETTINGS.sharedPanelWidth,
      diffFilesCollapsed: DEFAULT_UNIFIED_SETTINGS.diffFilesCollapsed,
      diffIgnoreWhitespace: DEFAULT_UNIFIED_SETTINGS.diffIgnoreWhitespace,
      diffLayout: DEFAULT_UNIFIED_SETTINGS.diffLayout,
      proactivePanelsEnabled: DEFAULT_UNIFIED_SETTINGS.proactivePanelsEnabled,
      showSkillsInSlashMenu: DEFAULT_UNIFIED_SETTINGS.showSkillsInSlashMenu,
      composerRichTextEnabled: DEFAULT_UNIFIED_SETTINGS.composerRichTextEnabled,
      sendShortcut: DEFAULT_UNIFIED_SETTINGS.sendShortcut,
      followUpBehavior: DEFAULT_UNIFIED_SETTINGS.followUpBehavior,
      sideThreadOpenTarget: DEFAULT_UNIFIED_SETTINGS.sideThreadOpenTarget,
      toolCallVisibility: DEFAULT_UNIFIED_SETTINGS.toolCallVisibility,
      openThreadsAtLastUserMessage: DEFAULT_UNIFIED_SETTINGS.openThreadsAtLastUserMessage,
      screenReaderAnnouncements: DEFAULT_UNIFIED_SETTINGS.screenReaderAnnouncements,
      screenReaderWindowTitle: DEFAULT_UNIFIED_SETTINGS.screenReaderWindowTitle,
      environmentIdentificationMode: DEFAULT_UNIFIED_SETTINGS.environmentIdentificationMode,
      glassOpacity: DEFAULT_UNIFIED_SETTINGS.glassOpacity,
      panelAnimationDurationMs: DEFAULT_UNIFIED_SETTINGS.panelAnimationDurationMs,
      sidebarProjectGroupingMode: DEFAULT_UNIFIED_SETTINGS.sidebarProjectGroupingMode,
      sidebarProjectSortOrder: DEFAULT_UNIFIED_SETTINGS.sidebarProjectSortOrder,
      sidebarBotsLayout: DEFAULT_UNIFIED_SETTINGS.sidebarBotsLayout,
      sidebarWorkingShelfEnabled: DEFAULT_UNIFIED_SETTINGS.sidebarWorkingShelfEnabled,
      sidebarSectionColorsEnabled: DEFAULT_UNIFIED_SETTINGS.sidebarSectionColorsEnabled,
      sidebarAutoSettleAfterDays: DEFAULT_UNIFIED_SETTINGS.sidebarAutoSettleAfterDays,
      sidebarAutoSettleKeepPullRequests: DEFAULT_UNIFIED_SETTINGS.sidebarAutoSettleKeepPullRequests,
      sidebarAutoSettleOnMerge: DEFAULT_UNIFIED_SETTINGS.sidebarAutoSettleOnMerge,
      sidebarAutoSettleOnClose: DEFAULT_UNIFIED_SETTINGS.sidebarAutoSettleOnClose,
      autoResumeLimitedThreads: DEFAULT_UNIFIED_SETTINGS.autoResumeLimitedThreads,
      snoozeLimitedThreads: DEFAULT_UNIFIED_SETTINGS.snoozeLimitedThreads,
      providerFallbackOnError: DEFAULT_UNIFIED_SETTINGS.providerFallbackOnError,
      providerFallbackChain: DEFAULT_UNIFIED_SETTINGS.providerFallbackChain,
      providerFallbackErrorClasses: DEFAULT_UNIFIED_SETTINGS.providerFallbackErrorClasses,
      providerFallbackMaxAttempts: DEFAULT_UNIFIED_SETTINGS.providerFallbackMaxAttempts,
      snoozePresets: DEFAULT_UNIFIED_SETTINGS.snoozePresets,
      responseStreamingMode: DEFAULT_UNIFIED_SETTINGS.responseStreamingMode,
      enableProviderUpdateChecks: DEFAULT_UNIFIED_SETTINGS.enableProviderUpdateChecks,
      continueThreadsAfterServerUpdate: DEFAULT_UNIFIED_SETTINGS.continueThreadsAfterServerUpdate,
      backgroundActivity: DEFAULT_UNIFIED_SETTINGS.backgroundActivity,
      keepAwakeWhileAgentsWork: DEFAULT_UNIFIED_SETTINGS.keepAwakeWhileAgentsWork,
      backgroundActivityProfile: DEFAULT_UNIFIED_SETTINGS.backgroundActivityProfile,
      automaticGitFetchInterval: DEFAULT_UNIFIED_SETTINGS.automaticGitFetchInterval,
      providerHealthRefreshInterval: DEFAULT_UNIFIED_SETTINGS.providerHealthRefreshInterval,
      defaultThreadEnvMode: DEFAULT_UNIFIED_SETTINGS.defaultThreadEnvMode,
      defaultThreadEnvironmentId: DEFAULT_UNIFIED_SETTINGS.defaultThreadEnvironmentId,
      newWorktreesStartFromOrigin: DEFAULT_UNIFIED_SETTINGS.newWorktreesStartFromOrigin,
      addProjectBaseDirectory: DEFAULT_UNIFIED_SETTINGS.addProjectBaseDirectory,
      ghqCloneLayout: DEFAULT_UNIFIED_SETTINGS.ghqCloneLayout,
      confirmThreadArchive: DEFAULT_UNIFIED_SETTINGS.confirmThreadArchive,
      confirmTerminalClose: DEFAULT_UNIFIED_SETTINGS.confirmTerminalClose,
      confirmThreadDelete: DEFAULT_UNIFIED_SETTINGS.confirmThreadDelete,
      confirmThreadUnpin: DEFAULT_UNIFIED_SETTINGS.confirmThreadUnpin,
      confirmQuit: DEFAULT_UNIFIED_SETTINGS.confirmQuit,
      textGenerationModelSelection: DEFAULT_UNIFIED_SETTINGS.textGenerationModelSelection,
      threadTitleInstructions: DEFAULT_UNIFIED_SETTINGS.threadTitleInstructions,
      sidebarRowLayout: DEFAULT_UNIFIED_SETTINGS.sidebarRowLayout,
      sidebarRowLayoutSetAt: localSidebarRowLayoutSetAt(),
      ...RESET_THREAD_DETAILS_ITEMS,
      fontFamilySans: DEFAULT_UNIFIED_SETTINGS.fontFamilySans,
      fontFamilyComposer: DEFAULT_UNIFIED_SETTINGS.fontFamilyComposer,
      fontFamilyCode: DEFAULT_UNIFIED_SETTINGS.fontFamilyCode,
      fontFamilyTerminal: DEFAULT_UNIFIED_SETTINGS.fontFamilyTerminal,
      fontSizeInterface: DEFAULT_UNIFIED_SETTINGS.fontSizeInterface,
      fontSizePrompt: DEFAULT_UNIFIED_SETTINGS.fontSizePrompt,
      fontSizeCode: DEFAULT_UNIFIED_SETTINGS.fontSizeCode,
      fontSizeTerminal: DEFAULT_UNIFIED_SETTINGS.fontSizeTerminal,
      fontSmoothing: DEFAULT_UNIFIED_SETTINGS.fontSmoothing,
      browserDefaultViewport: DEFAULT_UNIFIED_SETTINGS.browserDefaultViewport,
      browserDefaultZoomFactor: DEFAULT_UNIFIED_SETTINGS.browserDefaultZoomFactor,
      browserDefaultAppearance: DEFAULT_UNIFIED_SETTINGS.browserDefaultAppearance,
      browserRecordingFrameRate: DEFAULT_UNIFIED_SETTINGS.browserRecordingFrameRate,
      browserRecordingShowKeyPresses: DEFAULT_UNIFIED_SETTINGS.browserRecordingShowKeyPresses,
      browserRecordingShowMousePresses: DEFAULT_UNIFIED_SETTINGS.browserRecordingShowMousePresses,
      browserLinkTarget: DEFAULT_UNIFIED_SETTINGS.browserLinkTarget,
      browserSearchEngine: DEFAULT_UNIFIED_SETTINGS.browserSearchEngine,
      browserCustomSearchUrl: DEFAULT_UNIFIED_SETTINGS.browserCustomSearchUrl,
      browserAutoShowFloatingPreview: DEFAULT_UNIFIED_SETTINGS.browserAutoShowFloatingPreview,
      pullRequestLinksOpenInApp: DEFAULT_UNIFIED_SETTINGS.pullRequestLinksOpenInApp,
      enableAgentBrowserAccess: DEFAULT_UNIFIED_SETTINGS.enableAgentBrowserAccess,
    });
    setSeparateFonts(false);
    setHiddenNavigationEntries([]);
    setOrder([]);
    setResizeImageAttachments(DEFAULT_RESIZE_IMAGE_ATTACHMENTS);
    onRestored?.();
  };

  return {
    changedSettingLabels,
    restoreDefaults,
  };
}

const AUTO_SETTLE_DEFAULT_DAYS = DEFAULT_UNIFIED_SETTINGS.sidebarAutoSettleAfterDays ?? 7;

function AutoSettleDaysInput({
  value,
  onCommit,
}: {
  value: number;
  onCommit: (days: number, options: { onFailed: () => void }) => void;
}) {
  const gt = useGT();
  const [stored, setField] = useState(() => autoSettleDaysField(value));
  const field = syncAutoSettleDaysField(stored, value);
  if (field !== stored) setField(field);

  const commit = () => {
    const next = commitAutoSettleDaysField(field);
    setField(next.field);
    if (next.submit === null) return;
    const { revision } = next.field;
    onCommit(next.submit, {
      onFailed: () => setField((current) => failAutoSettleDaysField(current, revision)),
    });
  };

  return (
    <Input
      size="sm"
      type="number"
      min={MIN_SIDEBAR_AUTO_SETTLE_AFTER_DAYS}
      max={MAX_SIDEBAR_AUTO_SETTLE_AFTER_DAYS}
      className="w-full sm:w-24"
      value={field.draft}
      onChange={(event) => setField(editAutoSettleDaysField(field, event.target.value))}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) {
          // Base UI's Escape dismiss skips isComposing, not a bare keyCode 229 from an IME.
          if (event.key === "Escape") event.stopPropagation();
          return;
        }
        if (event.key === "Enter") commit();
        if (event.key === "Escape" && field.dirty) {
          // An unhandled Escape closes the settings page, and the blur that follows would save.
          event.preventDefault();
          event.stopPropagation();
          setField(cancelAutoSettleDaysField(field));
        }
      }}
      aria-label={gt`Days of inactivity before auto-settle`}
    />
  );
}

function WindowSettings() {
  const searchableSetting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const gt = useGT();
  return (
    <SettingsSection id="windows" title={gt`Windows`}>
      <SettingsRow
        {...searchableSetting("thread-popout-windows")}
        devicePreference
        description={gt`Drag a thread out or use the pop-out button on a panel. Close the window to bring it back.`}
        control={
          <Switch
            checked={settings.threadPopoutWindowsEnabled}
            onCheckedChange={(checked) =>
              updateSettings({ threadPopoutWindowsEnabled: Boolean(checked) })
            }
            aria-label={searchableSetting("thread-popout-windows").title}
          />
        }
      />
    </SettingsSection>
  );
}

export function GeneralSettingsPanel({ anchor }: { anchor: string }) {
  const group = ["thread-notifications", "in-app-notifications", "notifications"].includes(anchor)
    ? "notifications"
    : ["thread-popout-windows", "windows"].includes(anchor)
      ? "windows"
      : [
            "unpin-confirmation",
            "archive-confirmation",
            "delete-confirmation",
            "terminal-close-confirmation",
            "quit-confirmation",
            "confirmations",
          ].includes(anchor)
        ? "confirmations"
        : ["language", "time-format", "display"].includes(anchor)
          ? "language"
          : anchor === "usage-limits-show-used"
            ? "usage"
            : anchor === "legacy-import"
              ? "legacy-import"
              : "sidebar";
  const gt = useGT();
  const m = useMessages();
  const setting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const lastEnabledProjectGroupingMode = useRef<SidebarProjectGroupingMode>(
    readLastEnabledProjectGroupingMode(),
  );
  const languageValue = SUPPORTED_LOCALES.includes(settings.language)
    ? settings.language
    : SYSTEM_LANGUAGE;

  return (
    <SettingsPageContainer>
      {group === "notifications" ? (
        <SettingsSection id="notifications" title={gt`Notifications`}>
          <NotificationSettings />
          <SettingsRow
            {...setting("in-app-notifications")}
            description={
              <T>
                Show a toast when another thread finishes, fails, or needs input or approval while
                this app has focus.
              </T>
            }
            control={
              <Switch
                checked={settings.inAppNotificationsEnabled}
                onCheckedChange={(checked) =>
                  updateSettings({ inAppNotificationsEnabled: checked })
                }
                aria-label={gt`In-app notifications`}
              />
            }
          />
        </SettingsSection>
      ) : null}
      {group === "windows" && threadPopoutsSupported ? <WindowSettings /> : null}
      {group === "sidebar" ? (
        <SettingsSection id="sidebar" title={gt`Sidebar`}>
          <SettingsRow
            {...setting("sidebar-bots-layout")}
            description={
              <T>
                Show bots inline in the sidebar, toggle between Threads and Bots, or pin a
                scrollable bookmark bar at the top or bottom of the window.
              </T>
            }
            resetAction={
              settings.sidebarBotsLayout !== DEFAULT_UNIFIED_SETTINGS.sidebarBotsLayout ? (
                <SettingResetButton
                  ariaLabel={gt`Reset bot display to default`}
                  onClick={() =>
                    updateSettings({
                      sidebarBotsLayout: DEFAULT_UNIFIED_SETTINGS.sidebarBotsLayout,
                    })
                  }
                />
              ) : null
            }
            control={
              <div className="w-full sm:w-56">
                <Select
                  value={settings.sidebarBotsLayout}
                  onValueChange={(value) => {
                    if (
                      value === "inline" ||
                      value === "switcher" ||
                      value === "bar-top" ||
                      value === "bar-bottom"
                    ) {
                      updateSettings({ sidebarBotsLayout: value });
                    }
                  }}
                >
                  <SelectTrigger size="sm" className="w-full min-w-0" aria-label={gt`Bot display`}>
                    <SelectValue>
                      {m(SIDEBAR_BOTS_LAYOUT_LABELS[settings.sidebarBotsLayout])}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end" alignItemWithTrigger={false}>
                    {SidebarBotsLayout.literals.map((layout) => (
                      <SelectItem hideIndicator key={layout} value={layout}>
                        {layout === DEFAULT_UNIFIED_SETTINGS.sidebarBotsLayout
                          ? gt`Sidebar section (default)`
                          : m(SIDEBAR_BOTS_LAYOUT_LABELS[layout])}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            }
          />
          <SettingsRow
            {...setting("project-grouping")}
            description={<T>Combine matching repositories across environments.</T>}
            resetAction={
              settings.sidebarProjectGroupingMode !==
              DEFAULT_UNIFIED_SETTINGS.sidebarProjectGroupingMode ? (
                <SettingResetButton
                  ariaLabel={gt`Reset project grouping to default`}
                  onClick={() =>
                    updateSettings({
                      sidebarProjectGroupingMode:
                        DEFAULT_UNIFIED_SETTINGS.sidebarProjectGroupingMode,
                    })
                  }
                />
              ) : null
            }
            control={
              <Switch
                checked={isProjectGroupingEnabled(settings.sidebarProjectGroupingMode)}
                onCheckedChange={(checked) => {
                  if (!checked && settings.sidebarProjectGroupingMode !== "separate") {
                    lastEnabledProjectGroupingMode.current = settings.sidebarProjectGroupingMode;
                    rememberEnabledProjectGroupingMode(settings.sidebarProjectGroupingMode);
                  }
                  updateSettings({
                    sidebarProjectGroupingMode: projectGroupingModeFromToggle(
                      checked,
                      lastEnabledProjectGroupingMode.current,
                    ),
                  });
                }}
                aria-label={gt`Project grouping`}
              />
            }
          />
          <AdvancedSettings
            targetIds={[
              setting("navigation-entries").id,
              setting("project-order").id,
              setting("working-shelf").id,
              setting("section-colors").id,
            ]}
          >
            <SidebarNavigationSettings />
            <SettingsRow
              {...setting("project-order")}
              description={
                <T>Order of projects in the sidebar project picker and command palette.</T>
              }
              resetAction={
                settings.sidebarProjectSortOrder !==
                DEFAULT_UNIFIED_SETTINGS.sidebarProjectSortOrder ? (
                  <SettingResetButton
                    ariaLabel={gt`Reset project order to default`}
                    onClick={() =>
                      updateSettings({
                        sidebarProjectSortOrder: DEFAULT_UNIFIED_SETTINGS.sidebarProjectSortOrder,
                      })
                    }
                  />
                ) : null
              }
              control={
                <Select
                  value={settings.sidebarProjectSortOrder}
                  onValueChange={(value) => {
                    if (isSidebarProjectSortOrder(value)) {
                      updateSettings({ sidebarProjectSortOrder: value });
                    }
                  }}
                >
                  <SelectTrigger
                    size="sm"
                    className="w-full sm:w-44"
                    aria-label={gt`Project order`}
                  >
                    <SelectValue>
                      {m(SIDEBAR_PROJECT_SORT_ORDER_LABELS[settings.sidebarProjectSortOrder])}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end" alignItemWithTrigger={false}>
                    {SidebarProjectSortOrder.literals.map((sortOrder) => (
                      <SelectItem hideIndicator key={sortOrder} value={sortOrder}>
                        {m(SIDEBAR_PROJECT_SORT_ORDER_LABELS[sortOrder])}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              }
            />
            <SettingsRow
              {...setting("working-shelf")}
              description={gt`Fold running and monitoring threads into a separate Working section.`}
              tooltip={gt`Useful when running several background agents so Active only shows threads waiting on you. Threads jump back up when they need you.`}
              resetAction={
                settings.sidebarWorkingShelfEnabled !==
                DEFAULT_UNIFIED_SETTINGS.sidebarWorkingShelfEnabled ? (
                  <SettingResetButton
                    ariaLabel={gt`Reset working section to default`}
                    onClick={() =>
                      updateSettings({
                        sidebarWorkingShelfEnabled:
                          DEFAULT_UNIFIED_SETTINGS.sidebarWorkingShelfEnabled,
                      })
                    }
                  />
                ) : null
              }
              control={
                <Switch
                  checked={settings.sidebarWorkingShelfEnabled}
                  onCheckedChange={(checked) =>
                    updateSettings({ sidebarWorkingShelfEnabled: Boolean(checked) })
                  }
                  aria-label={gt`Working section`}
                />
              }
            />
            <SettingsRow
              {...setting("section-colors")}
              description={gt`Color-code icons and headings for Working, Snoozed, and Settled sections.`}
              tooltip={gt`Makes it easier to tell Working, Snoozed, and Settled threads apart at a glance when your sidebar is long.`}
              resetAction={
                settings.sidebarSectionColorsEnabled !==
                DEFAULT_UNIFIED_SETTINGS.sidebarSectionColorsEnabled ? (
                  <SettingResetButton
                    ariaLabel={gt`Reset section colors to default`}
                    onClick={() =>
                      updateSettings({
                        sidebarSectionColorsEnabled:
                          DEFAULT_UNIFIED_SETTINGS.sidebarSectionColorsEnabled,
                      })
                    }
                  />
                ) : null
              }
              control={
                <Switch
                  checked={settings.sidebarSectionColorsEnabled}
                  onCheckedChange={(checked) =>
                    updateSettings({ sidebarSectionColorsEnabled: Boolean(checked) })
                  }
                  aria-label={gt`Section colors`}
                />
              }
            />
          </AdvancedSettings>
        </SettingsSection>
      ) : null}
      {group === "confirmations" ? (
        <SettingsSection id="confirmations" title={gt`Confirmations`}>
          <SettingsRow
            {...setting("unpin-confirmation")}
            description={<T>Ask before unpinning a thread from the pinned section.</T>}
            resetAction={
              settings.confirmThreadUnpin !== DEFAULT_UNIFIED_SETTINGS.confirmThreadUnpin ? (
                <SettingResetButton
                  ariaLabel={gt`Reset unpin confirmation to default`}
                  onClick={() =>
                    updateSettings({
                      confirmThreadUnpin: DEFAULT_UNIFIED_SETTINGS.confirmThreadUnpin,
                    })
                  }
                />
              ) : null
            }
            control={
              <Switch
                checked={settings.confirmThreadUnpin}
                onCheckedChange={(checked) =>
                  updateSettings({ confirmThreadUnpin: Boolean(checked) })
                }
                aria-label={gt`Confirm thread unpinning`}
              />
            }
          />
          <SettingsRow
            {...setting("archive-confirmation")}
            description={
              <T>
                Require a second click on the inline archive action before a thread is archived.
              </T>
            }
            resetAction={
              settings.confirmThreadArchive !== DEFAULT_UNIFIED_SETTINGS.confirmThreadArchive ? (
                <SettingResetButton
                  ariaLabel={gt`Reset archive confirmation to default`}
                  onClick={() =>
                    updateSettings({
                      confirmThreadArchive: DEFAULT_UNIFIED_SETTINGS.confirmThreadArchive,
                    })
                  }
                />
              ) : null
            }
            control={
              <Switch
                checked={settings.confirmThreadArchive}
                onCheckedChange={(checked) =>
                  updateSettings({ confirmThreadArchive: Boolean(checked) })
                }
                aria-label={gt`Confirm thread archiving`}
              />
            }
          />
          <SettingsRow
            {...setting("delete-confirmation")}
            description={<T>Ask before deleting a thread and its chat history.</T>}
            resetAction={
              settings.confirmThreadDelete !== DEFAULT_UNIFIED_SETTINGS.confirmThreadDelete ? (
                <SettingResetButton
                  ariaLabel={gt`Reset delete confirmation to default`}
                  onClick={() =>
                    updateSettings({
                      confirmThreadDelete: DEFAULT_UNIFIED_SETTINGS.confirmThreadDelete,
                    })
                  }
                />
              ) : null
            }
            control={
              <Switch
                checked={settings.confirmThreadDelete}
                onCheckedChange={(checked) =>
                  updateSettings({ confirmThreadDelete: Boolean(checked) })
                }
                aria-label={gt`Confirm thread deletion`}
              />
            }
          />
          <SettingsRow
            {...setting("terminal-close-confirmation")}
            description={<T>Ask before closing terminals and stopping their running processes.</T>}
            resetAction={
              settings.confirmTerminalClose !== DEFAULT_UNIFIED_SETTINGS.confirmTerminalClose ? (
                <SettingResetButton
                  ariaLabel={gt`Reset terminal close confirmation to default`}
                  onClick={() =>
                    updateSettings({
                      confirmTerminalClose: DEFAULT_UNIFIED_SETTINGS.confirmTerminalClose,
                    })
                  }
                />
              ) : null
            }
            control={
              <Switch
                checked={settings.confirmTerminalClose}
                onCheckedChange={(checked) =>
                  updateSettings({ confirmTerminalClose: Boolean(checked) })
                }
                aria-label={gt`Confirm terminal closing`}
              />
            }
          />
          {isElectron ? (
            <SettingsRow
              {...setting("quit-confirmation")}
              description={<T>Hold mode also quits on two quick presses.</T>}
              resetAction={
                settings.confirmQuit !== DEFAULT_UNIFIED_SETTINGS.confirmQuit ? (
                  <SettingResetButton
                    ariaLabel={gt`Reset quit shortcut behavior to default`}
                    onClick={() =>
                      updateSettings({ confirmQuit: DEFAULT_UNIFIED_SETTINGS.confirmQuit })
                    }
                  />
                ) : null
              }
              control={
                <Select
                  value={settings.confirmQuit}
                  onValueChange={(value) => {
                    if (value === "direct" || value === "hold" || value === "double-click") {
                      updateSettings({ confirmQuit: value });
                    }
                  }}
                >
                  <SelectTrigger
                    size="sm"
                    className="w-full sm:w-40"
                    aria-label={gt`Quit shortcut behavior`}
                  >
                    <SelectValue>
                      {m(QUIT_CONFIRMATION_MODE_LABELS[settings.confirmQuit])}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end" alignItemWithTrigger={false}>
                    {Object.entries(QUIT_CONFIRMATION_MODE_LABELS).map(([value, label]) => (
                      <SelectItem hideIndicator key={value} value={value}>
                        {m(label)}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              }
            />
          ) : null}
        </SettingsSection>
      ) : null}
      {group === "language" ? (
        <SettingsSection id="display" title={gt`Language & time`}>
          <SettingsRow
            {...setting("language")}
            description={<T>System default follows your browser or OS language.</T>}
            resetAction={
              settings.language !== DEFAULT_UNIFIED_SETTINGS.language ? (
                <SettingResetButton
                  ariaLabel={gt`Reset language to default`}
                  onClick={() =>
                    updateSettings({
                      language: DEFAULT_UNIFIED_SETTINGS.language,
                    })
                  }
                />
              ) : null
            }
            control={
              <Select
                value={languageValue}
                onValueChange={(value) => {
                  if (value) {
                    updateSettings({ language: value });
                  }
                }}
              >
                <SelectTrigger size="sm" className="w-full sm:w-40" aria-label={gt`Language`}>
                  <SelectValue>
                    {languageValue === SYSTEM_LANGUAGE
                      ? m(TIMESTAMP_FORMAT_LABELS.locale)
                      : nativeLanguageName(languageValue)}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  <SelectItem hideIndicator value={SYSTEM_LANGUAGE}>
                    {m(TIMESTAMP_FORMAT_LABELS.locale)}
                  </SelectItem>
                  {SUPPORTED_LOCALES.map((locale) => (
                    <SelectItem hideIndicator key={locale} value={locale}>
                      {nativeLanguageName(locale)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            }
          />
          <SettingsRow
            {...setting("time-format")}
            description={<T>System default follows your browser or OS clock preference.</T>}
            resetAction={
              settings.timestampFormat !== DEFAULT_UNIFIED_SETTINGS.timestampFormat ? (
                <SettingResetButton
                  ariaLabel={gt`Reset time format to default`}
                  onClick={() =>
                    updateSettings({
                      timestampFormat: DEFAULT_UNIFIED_SETTINGS.timestampFormat,
                    })
                  }
                />
              ) : null
            }
            control={
              <Select
                value={settings.timestampFormat}
                onValueChange={(value) => {
                  if (value === "locale" || value === "12-hour" || value === "24-hour") {
                    updateSettings({ timestampFormat: value });
                  }
                }}
              >
                <SelectTrigger
                  size="sm"
                  className="w-full sm:w-40"
                  aria-label={gt`Timestamp format`}
                >
                  <SelectValue>{m(TIMESTAMP_FORMAT_LABELS[settings.timestampFormat])}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  <SelectItem hideIndicator value="locale">
                    {m(TIMESTAMP_FORMAT_LABELS.locale)}
                  </SelectItem>
                  <SelectItem hideIndicator value="12-hour">
                    {m(TIMESTAMP_FORMAT_LABELS["12-hour"])}
                  </SelectItem>
                  <SelectItem hideIndicator value="24-hour">
                    {m(TIMESTAMP_FORMAT_LABELS["24-hour"])}
                  </SelectItem>
                </SelectPopup>
              </Select>
            }
          />
        </SettingsSection>
      ) : null}
      {group === "usage" ? (
        <SettingsSection id="usage-display" title={gt`Usage & budget`}>
          {" "}
          <SettingsRow
            {...setting("usage-limits-show-used")}
            description={
              <T>
                Fill usage limit bars from 0% to 100% used instead of draining the remaining
                allowance.
              </T>
            }
            resetAction={
              settings.usageLimitsShowUsed !== DEFAULT_UNIFIED_SETTINGS.usageLimitsShowUsed ? (
                <SettingResetButton
                  ariaLabel={gt`Reset usage limit bar direction to default`}
                  onClick={() =>
                    updateSettings({
                      usageLimitsShowUsed: DEFAULT_UNIFIED_SETTINGS.usageLimitsShowUsed,
                    })
                  }
                />
              ) : null
            }
            control={
              <Switch
                checked={settings.usageLimitsShowUsed}
                onCheckedChange={(checked) =>
                  updateSettings({ usageLimitsShowUsed: Boolean(checked) })
                }
                aria-label={gt`Show usage consumed`}
              />
            }
          />
        </SettingsSection>
      ) : null}
      {group === "legacy-import" ? (
        <SettingsSection id="legacy-import" title={gt`Import`}>
          <LegacyImportSettingsRow />
        </SettingsSection>
      ) : null}
    </SettingsPageContainer>
  );
}

export function ChatSettingsPanel() {
  const show = useSettingsTopic("/settings/chat");
  const setting = useSearchableSetting();
  const gt = useGT();
  const modifierLabel = isMacPlatform(navigator.platform) ? "⌘" : "Ctrl";
  const sendShortcutOptions = [
    { value: "enter", label: "Enter" },
    {
      value: "mod-enter-multiline",
      label: gt`${{ modifierLabel }} + Enter for multiline prompts`,
    },
    { value: "mod-enter", label: gt`${{ modifierLabel }} + Enter always` },
  ] as const;
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const [resizeImageAttachments, setResizeImageAttachments] = useResizeImageAttachments();

  return (
    <SettingsPageContainer>
      {show("composer-rich-text", "send-shortcut", "resize-image-attachments") ? (
        <SettingsSection id="composer" title={gt`Composer`}>
          <SettingsRow
            {...setting("composer-rich-text")}
            description={gt`Show formatted Markdown as you type.`}
            resetAction={
              settings.composerRichTextEnabled !==
              DEFAULT_UNIFIED_SETTINGS.composerRichTextEnabled ? (
                <SettingResetButton
                  ariaLabel={gt`Reset rich text composer to default`}
                  onClick={() =>
                    updateSettings({
                      composerRichTextEnabled: DEFAULT_UNIFIED_SETTINGS.composerRichTextEnabled,
                    })
                  }
                />
              ) : null
            }
            control={
              <Switch
                checked={settings.composerRichTextEnabled}
                onCheckedChange={(checked) =>
                  updateSettings({ composerRichTextEnabled: Boolean(checked) })
                }
                aria-label={gt`Rich text composer`}
              />
            }
          />
          <SettingsRow
            {...setting("send-shortcut")}
            description={gt`Choose when Enter sends a prompt or inserts a new line`}
            resetAction={
              settings.sendShortcut !== DEFAULT_UNIFIED_SETTINGS.sendShortcut ? (
                <SettingResetButton
                  ariaLabel={gt`Reset send shortcut to default`}
                  onClick={() =>
                    updateSettings({ sendShortcut: DEFAULT_UNIFIED_SETTINGS.sendShortcut })
                  }
                />
              ) : null
            }
            control={
              <Select
                value={settings.sendShortcut}
                onValueChange={(value) => {
                  const option = sendShortcutOptions.find((option) => option.value === value);
                  if (option) updateSettings({ sendShortcut: option.value });
                }}
              >
                <SelectTrigger
                  size="sm"
                  className="w-auto min-w-0 max-w-full"
                  aria-label={gt`Send shortcut`}
                >
                  <SelectValue>
                    {
                      sendShortcutOptions.find((option) => option.value === settings.sendShortcut)
                        ?.label
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  {sendShortcutOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      <span className="flex items-center justify-between gap-4">
                        {option.label}
                        {settings.sendShortcut === option.value && <CheckIcon aria-hidden="true" />}
                      </span>
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            }
          />
          <SettingsRow
            {...setting("resize-image-attachments")}
            devicePreference
            description={gt`Scale attached images to at most 2000px on the longest edge. Turn off to keep original dimensions up to 10 MB; some providers reject oversized images in long threads. Saved on this device.`}
            resetAction={
              resizeImageAttachments !== DEFAULT_RESIZE_IMAGE_ATTACHMENTS ? (
                <SettingResetButton
                  ariaLabel={gt`Reset image attachment resizing to default`}
                  onClick={() => setResizeImageAttachments(DEFAULT_RESIZE_IMAGE_ATTACHMENTS)}
                />
              ) : null
            }
            control={
              <Switch
                checked={resizeImageAttachments}
                onCheckedChange={(checked) => setResizeImageAttachments(Boolean(checked))}
                aria-label={gt`Resize image attachments`}
              />
            }
          />
          <AdvancedSettings targetIds={[setting("skills-in-slash-menu").id]}>
            <SettingsRow
              {...setting("skills-in-slash-menu")}
              description={gt`Also include skills in the / command menu. Skills always appear when you type $.`}
              resetAction={
                settings.showSkillsInSlashMenu !==
                DEFAULT_UNIFIED_SETTINGS.showSkillsInSlashMenu ? (
                  <SettingResetButton
                    ariaLabel={gt`Reset skills in slash menu to default`}
                    onClick={() =>
                      updateSettings({
                        showSkillsInSlashMenu: DEFAULT_UNIFIED_SETTINGS.showSkillsInSlashMenu,
                      })
                    }
                  />
                ) : null
              }
              control={
                <Switch
                  checked={settings.showSkillsInSlashMenu}
                  onCheckedChange={(checked) =>
                    updateSettings({ showSkillsInSlashMenu: Boolean(checked) })
                  }
                  aria-label={gt`Show skills in slash menu`}
                />
              }
            />
          </AdvancedSettings>
        </SettingsSection>
      ) : null}

      {show("follow-up-behavior") ? (
        <SettingsSection id="follow-ups" title={gt`Follow-ups`}>
          <SettingsRow
            {...setting("follow-up-behavior")}
            description={
              settings.sendShortcut === "mod-enter-multiline"
                ? gt`Queue follow-ups while the agent runs or steer the current run. Press ${{ modifier: modifierLabel }} + Enter for single-line prompts or ${{ modifier: modifierLabel }} + Shift + Enter for multiline prompts to do the opposite for one message.`
                : settings.sendShortcut === "mod-enter"
                  ? gt`Queue follow-ups while the agent runs or steer the current run. Press ${{ modifier: modifierLabel }} + Shift + Enter to do the opposite for one message.`
                  : gt`Queue follow-ups while the agent runs or steer the current run. Press ${{ modifier: modifierLabel }} + Enter to do the opposite for one message.`
            }
            resetAction={
              settings.followUpBehavior !== DEFAULT_UNIFIED_SETTINGS.followUpBehavior ? (
                <SettingResetButton
                  ariaLabel={gt`Reset follow-up behavior to default`}
                  onClick={() =>
                    updateSettings({
                      followUpBehavior: DEFAULT_UNIFIED_SETTINGS.followUpBehavior,
                    })
                  }
                />
              ) : null
            }
            control={
              <Select
                value={settings.followUpBehavior}
                onValueChange={(value) => {
                  if (value === "queue" || value === "steer") {
                    updateSettings({ followUpBehavior: value });
                  }
                }}
              >
                <SelectTrigger
                  size="sm"
                  className="w-auto min-w-0"
                  aria-label={gt`Follow-up behavior`}
                >
                  <SelectValue>
                    {settings.followUpBehavior === "queue" ? gt`Queue` : gt`Steer`}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  <SelectItem value="queue">
                    <T>Queue</T>
                  </SelectItem>
                  <SelectItem value="steer">
                    <T>Steer</T>
                  </SelectItem>
                </SelectPopup>
              </Select>
            }
          />
        </SettingsSection>
      ) : null}

      {show("side-thread-open-target") ? (
        <SettingsSection id="side-threads" title={gt`Subagents and side chats`}>
          <SettingsRow
            {...setting("side-thread-open-target")}
            description={
              settings.sideThreadOpenTarget === "panel"
                ? gt`Where a click opens a subagent, a side chat, or a thread on a linked environment. ${{ modifier: modifierLabel }}-click or middle-click opens it in the main view instead.`
                : gt`Where a click opens a subagent, a side chat, or a thread on a linked environment. ${{ modifier: modifierLabel }}-click or middle-click opens it in the side panel instead.`
            }
            resetAction={
              settings.sideThreadOpenTarget !== DEFAULT_UNIFIED_SETTINGS.sideThreadOpenTarget ? (
                <SettingResetButton
                  ariaLabel={gt`Reset where subagents and side chats open to default`}
                  onClick={() =>
                    updateSettings({
                      sideThreadOpenTarget: DEFAULT_UNIFIED_SETTINGS.sideThreadOpenTarget,
                    })
                  }
                />
              ) : null
            }
            control={
              <Select
                value={settings.sideThreadOpenTarget}
                onValueChange={(value) => {
                  if (value === "panel" || value === "main") {
                    updateSettings({ sideThreadOpenTarget: value });
                  }
                }}
              >
                <SelectTrigger
                  size="sm"
                  className="w-auto min-w-0"
                  aria-label={gt`Open subagents and side chats in`}
                >
                  <SelectValue>
                    {settings.sideThreadOpenTarget === "panel" ? gt`Side panel` : gt`Main view`}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  <SelectItem value="panel">
                    <T>Side panel</T>
                  </SelectItem>
                  <SelectItem value="main">
                    <T>Main view</T>
                  </SelectItem>
                </SelectPopup>
              </Select>
            }
          />
        </SettingsSection>
      ) : null}
      {show("open-threads-at-last-user-message") ? (
        <SettingsSection id="opening-threads" title={gt`Opening threads`}>
          <SettingsRow
            {...setting("open-threads-at-last-user-message")}
            description={gt`When off, threads open at the bottom.`}
            resetAction={
              settings.openThreadsAtLastUserMessage !==
              DEFAULT_UNIFIED_SETTINGS.openThreadsAtLastUserMessage ? (
                <SettingResetButton
                  ariaLabel={gt`Reset open threads at your last message to default`}
                  onClick={() =>
                    updateSettings({
                      openThreadsAtLastUserMessage:
                        DEFAULT_UNIFIED_SETTINGS.openThreadsAtLastUserMessage,
                    })
                  }
                />
              ) : null
            }
            control={
              <Switch
                checked={settings.openThreadsAtLastUserMessage}
                onCheckedChange={(checked) =>
                  updateSettings({ openThreadsAtLastUserMessage: Boolean(checked) })
                }
                aria-label={gt`Open threads at the start of the latest message`}
              />
            }
          />
        </SettingsSection>
      ) : null}

      {show("tool-call-visibility") ? (
        <SettingsSection id="activity" title={gt`Activity`}>
          <ToolCallVisibilityRow />
        </SettingsSection>
      ) : null}

      {show("screen-reader-announcements") ? (
        <SettingsSection id="screen-reader" title={gt`Screen reader`}>
          <ScreenReaderAnnouncementsRow />
          <ScreenReaderWindowTitleRow />
        </SettingsSection>
      ) : null}
    </SettingsPageContainer>
  );
}

const TOOL_CALL_VISIBILITY_LABELS: Record<ToolCallVisibility, string | Msg> = {
  showAll: msg("Show all"),
  hideSuccessful: msg("Hide successful"),
  hideAll: msg("Hide all"),
  zen: msg({ context: "tool call visibility" })`Zen`,
};

const isToolCallVisibility = Schema.is(ToolCallVisibility);

function ToolCallVisibilityRow() {
  const messages = useMessages();
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...setting("tool-call-visibility")}
      description={gt`Hide the commands, edits, and searches agents run. Hide successful keeps failures. Zen shows only final answers. Approvals, questions, and errors always show.`}
      resetAction={
        settings.toolCallVisibility !== DEFAULT_UNIFIED_SETTINGS.toolCallVisibility ? (
          <SettingResetButton
            ariaLabel={gt`Reset tool calls in chat to default`}
            onClick={() =>
              updateSettings({ toolCallVisibility: DEFAULT_UNIFIED_SETTINGS.toolCallVisibility })
            }
          />
        ) : null
      }
      control={
        <Select
          value={settings.toolCallVisibility}
          onValueChange={(value) => {
            if (isToolCallVisibility(value)) updateSettings({ toolCallVisibility: value });
          }}
        >
          <SelectTrigger size="sm" className="w-full sm:w-40" aria-label={gt`Tool calls in chat`}>
            <SelectValue>
              {messages(TOOL_CALL_VISIBILITY_LABELS[settings.toolCallVisibility])}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {ToolCallVisibility.literals.map((value) => (
              <SelectItem key={value} value={value}>
                {messages(TOOL_CALL_VISIBILITY_LABELS[value])}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}

const SCREEN_READER_ANNOUNCEMENTS_LABELS: Record<ScreenReaderAnnouncements, string> = {
  status: msg("Status only"),
  messages: msg("Status and messages"),
  everything: msg("Everything"),
};

const isScreenReaderAnnouncements = Schema.is(ScreenReaderAnnouncements);

function ScreenReaderAnnouncementsRow() {
  const messages = useMessages();
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...setting("screen-reader-announcements")}
      description={gt`What a screen reader hears from the open thread: a turn starting, needing you, and ending. Status and messages adds what the agent writes before its last message. Everything adds each step.`}
      resetAction={
        settings.screenReaderAnnouncements !==
        DEFAULT_UNIFIED_SETTINGS.screenReaderAnnouncements ? (
          <SettingResetButton
            ariaLabel={gt`Reset screen reader announcements to default`}
            onClick={() =>
              updateSettings({
                screenReaderAnnouncements: DEFAULT_UNIFIED_SETTINGS.screenReaderAnnouncements,
              })
            }
          />
        ) : null
      }
      control={
        <Select
          value={settings.screenReaderAnnouncements}
          onValueChange={(value) => {
            if (isScreenReaderAnnouncements(value)) {
              updateSettings({ screenReaderAnnouncements: value });
            }
          }}
        >
          <SelectTrigger
            size="sm"
            className="w-full sm:w-48"
            aria-label={gt`Screen reader announcements`}
          >
            <SelectValue>
              {messages(SCREEN_READER_ANNOUNCEMENTS_LABELS[settings.screenReaderAnnouncements])}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {ScreenReaderAnnouncements.literals.map((value) => (
              <SelectItem key={value} value={value}>
                {messages(SCREEN_READER_ANNOUNCEMENTS_LABELS[value])}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}

function ScreenReaderWindowTitleRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...setting("screen-reader-window-title")}
      description={gt`Start the window title with the thread's status, like Needs approval, and its name, so screen readers read them first when you switch apps. Taskbars, shared screens, and time trackers see it too.`}
      resetAction={
        settings.screenReaderWindowTitle !== DEFAULT_UNIFIED_SETTINGS.screenReaderWindowTitle ? (
          <SettingResetButton
            ariaLabel={gt`Reset screen reader window title to default`}
            onClick={() =>
              updateSettings({
                screenReaderWindowTitle: DEFAULT_UNIFIED_SETTINGS.screenReaderWindowTitle,
              })
            }
          />
        ) : null
      }
      control={
        <Switch
          checked={settings.screenReaderWindowTitle}
          onCheckedChange={(checked) => updateSettings({ screenReaderWindowTitle: checked })}
          aria-label={gt`Screen reader window title`}
        />
      }
    />
  );
}

function DiffColorsSettingsRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...setting("diff-color-scheme")}
      description={gt`Choose colors for additions and deletions, including change counts.`}
      resetAction={
        settings.diffColorScheme !== DEFAULT_UNIFIED_SETTINGS.diffColorScheme ? (
          <SettingResetButton
            ariaLabel={gt`Reset diff colors to default`}
            onClick={() =>
              updateSettings({ diffColorScheme: DEFAULT_UNIFIED_SETTINGS.diffColorScheme })
            }
          />
        ) : null
      }
      control={
        <div className="w-full sm:w-auto sm:min-w-40">
          <Select
            value={settings.diffColorScheme}
            onValueChange={(value) => {
              if (value === "red-green" || value === "blue-orange")
                updateSettings({ diffColorScheme: value });
            }}
          >
            <SelectTrigger size="sm" className="w-full min-w-0" aria-label={gt`Diff colors`}>
              <span
                aria-hidden="true"
                className={
                  settings.diffColorScheme === "blue-orange"
                    ? "flex shrink-0 flex-row-reverse gap-1"
                    : "flex shrink-0 gap-1"
                }
              >
                <span className="size-2 rounded-full bg-diff-deletion" />
                <span className="size-2 rounded-full bg-diff-addition" />
              </span>
              <SelectValue>
                {settings.diffColorScheme === "blue-orange" ? gt`Blue & orange` : gt`Red & green`}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              <SelectItem value="red-green">
                <T>Red & green (default)</T>
              </SelectItem>
              <SelectItem value="blue-orange">
                <T>Blue & orange</T>
              </SelectItem>
            </SelectPopup>
          </Select>
        </div>
      }
    />
  );
}

export function DiffsSettingsPanel() {
  const show = useSettingsTopic("/settings/diffs");
  const messages = useMessages();
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();

  return (
    <SettingsPageContainer>
      {show("diff-layout") ? (
        <SettingsSection id="diffs" title={gt`Diffs`}>
          <SettingsRow
            {...setting("diff-layout")}
            description={gt`Show diffs stacked or side by side. The toggle in the diff toolbar changes this too.`}
            resetAction={
              settings.diffLayout !== DEFAULT_UNIFIED_SETTINGS.diffLayout ? (
                <SettingResetButton
                  ariaLabel={gt`Reset diff layout to default`}
                  onClick={() =>
                    updateSettings({ diffLayout: DEFAULT_UNIFIED_SETTINGS.diffLayout })
                  }
                />
              ) : null
            }
            control={
              <Select
                value={settings.diffLayout}
                onValueChange={(value) => {
                  if (value === "stacked" || value === "split") {
                    updateSettings({ diffLayout: value });
                  }
                }}
              >
                <SelectTrigger size="sm" className="w-full sm:w-40" aria-label={gt`Diff layout`}>
                  <SelectValue>{messages(DIFF_LAYOUT_LABELS[settings.diffLayout])}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  <SelectItem hideIndicator value="stacked">
                    {messages(DIFF_LAYOUT_LABELS.stacked)}
                  </SelectItem>
                  <SelectItem hideIndicator value="split">
                    {messages(DIFF_LAYOUT_LABELS.split)}
                  </SelectItem>
                </SelectPopup>
              </Select>
            }
          />
          <SettingsRow
            {...setting("hide-whitespace-changes")}
            description={gt`Set whether the diff panel ignores whitespace-only edits by default.`}
            resetAction={
              settings.diffIgnoreWhitespace !== DEFAULT_UNIFIED_SETTINGS.diffIgnoreWhitespace ? (
                <SettingResetButton
                  ariaLabel={gt`Reset diff whitespace changes to default`}
                  onClick={() =>
                    updateSettings({
                      diffIgnoreWhitespace: DEFAULT_UNIFIED_SETTINGS.diffIgnoreWhitespace,
                    })
                  }
                />
              ) : null
            }
            control={
              <Switch
                checked={settings.diffIgnoreWhitespace}
                onCheckedChange={(checked) =>
                  updateSettings({ diffIgnoreWhitespace: Boolean(checked) })
                }
                aria-label={gt`Hide whitespace changes by default`}
              />
            }
          />
          <SettingsRow
            {...setting("default-diff-file-state")}
            description={gt`Start with files expanded or collapsed when opening diffs or a pull request's Code tab.`}
            resetAction={
              settings.diffFilesCollapsed !== DEFAULT_UNIFIED_SETTINGS.diffFilesCollapsed ? (
                <SettingResetButton
                  ariaLabel={gt`Reset default diff file state to default`}
                  onClick={() =>
                    updateSettings({
                      diffFilesCollapsed: DEFAULT_UNIFIED_SETTINGS.diffFilesCollapsed,
                    })
                  }
                />
              ) : null
            }
            control={
              <Select
                value={settings.diffFilesCollapsed ? "collapsed" : "expanded"}
                onValueChange={(value) => {
                  if (value === "expanded" || value === "collapsed") {
                    updateSettings({ diffFilesCollapsed: value === "collapsed" });
                  }
                }}
              >
                <SelectTrigger
                  size="sm"
                  className="w-full sm:w-40"
                  aria-label={gt`Default diff file state`}
                >
                  <SelectValue>
                    {settings.diffFilesCollapsed ? gt`Collapsed` : gt`Expanded`}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  <SelectItem hideIndicator value="expanded">
                    <T>Expanded</T>
                  </SelectItem>
                  <SelectItem hideIndicator value="collapsed">
                    <T>Collapsed</T>
                  </SelectItem>
                </SelectPopup>
              </Select>
            }
          />
          <DiffColorsSettingsRow />
        </SettingsSection>
      ) : null}

      {show("proactive-panels", "pull-request-links-open-in-app") ? (
        <SettingsSection id="pull-requests" title={gt`Pull requests`}>
          <SettingsRow
            {...setting("proactive-panels")}
            description={gt`Open active subagents and linked pull requests first. Otherwise, open Changes for edits to at least 3 files or 50 lines.`}
            resetAction={
              settings.proactivePanelsEnabled !==
              DEFAULT_UNIFIED_SETTINGS.proactivePanelsEnabled ? (
                <SettingResetButton
                  ariaLabel={gt`Reset proactive panels to default`}
                  onClick={() =>
                    updateSettings({
                      proactivePanelsEnabled: DEFAULT_UNIFIED_SETTINGS.proactivePanelsEnabled,
                    })
                  }
                />
              ) : null
            }
            control={
              <Switch
                checked={settings.proactivePanelsEnabled}
                onCheckedChange={(checked) =>
                  updateSettings({ proactivePanelsEnabled: Boolean(checked) })
                }
                aria-label={gt`Open subagents, pull requests, and changes panels proactively`}
              />
            }
          />
          <PullRequestLinksOpenInAppSetting />
        </SettingsSection>
      ) : null}
    </SettingsPageContainer>
  );
}

function PromptSuggestionsRow() {
  const setting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const mixed = useScopedSettingsMixed(["promptSuggestionsEnabled", "promptSuggestionMode"]);
  const mixedCount = useScopedSettingsMixed(["promptSuggestionCount"]);
  const gt = useGT();
  const mode = mixed
    ? null
    : settings.promptSuggestionsEnabled
      ? settings.promptSuggestionMode
      : "off";
  const labels = { off: gt`Off`, inline: gt`With reply`, separate: gt`Separate request` };
  const defaults = DEFAULT_UNIFIED_SETTINGS;
  return (
    <SettingsRow
      serverScoped
      {...setting("prompt-suggestions")}
      settingKeys={["promptSuggestionsEnabled", "promptSuggestionMode", "promptSuggestionCount"]}
      description={gt`Suggests what to ask next. With reply works with every provider and uses one request. Separate request works only with Claude, Codex, Pi, and supporting ACP agents, and uses extra quota for one suggestion. Restart open threads after switching to Separate request.`}
      resetAction={
        mixed ||
        mixedCount ||
        mode !== defaults.promptSuggestionMode ||
        settings.promptSuggestionCount !== defaults.promptSuggestionCount ? (
          <SettingResetButton
            ariaLabel={gt`Reset suggest next prompt to default`}
            onClick={() =>
              updateSettings({
                promptSuggestionsEnabled: defaults.promptSuggestionsEnabled,
                promptSuggestionMode: defaults.promptSuggestionMode,
                promptSuggestionCount: defaults.promptSuggestionCount,
              })
            }
          />
        ) : null
      }
      control={
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={mode}
            onValueChange={(value) => {
              if (value === "off") updateSettings({ promptSuggestionsEnabled: false });
              else if (value === "inline" || value === "separate")
                updateSettings({ promptSuggestionsEnabled: true, promptSuggestionMode: value });
            }}
          >
            <SelectTrigger size="sm" aria-label={gt`Suggest next prompt`}>
              <SelectValue>{mode === null ? gt`Mixed` : labels[mode]}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {(["off", "inline", "separate"] as const).map((key) => (
                <SelectItem hideIndicator key={key} value={key}>
                  {labels[key]}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          {mode === "inline" ? (
            <Select
              value={mixedCount ? null : String(settings.promptSuggestionCount)}
              onValueChange={(value) => {
                const count = Number(value);
                if (count === 1 || count === 2 || count === 3)
                  updateSettings({ promptSuggestionCount: count });
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Maximum suggestions`}>
                <SelectValue>
                  {gt`Maximum suggestions`} ·{" "}
                  {mixedCount ? gt`Mixed` : settings.promptSuggestionCount}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {[1, 2, 3].map((n) => (
                  <SelectItem hideIndicator key={n} value={String(n)}>
                    {n}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          ) : null}
        </div>
      }
    />
  );
}

/** The Providers panel can render without a settings scope, as its tests do; this row needs one. */
export function CompactIdleThreadsRow() {
  return useOptionalSettingsScope() === null ? null : <ScopedCompactIdleThreadsRow />;
}

const IDLE_COMPACTION_MODE_LABELS: Record<IdleCompactionMode, string | Msg> = {
  onReturn: msg("When you return"),
  beforeCacheExpires: msg("Before the cache expires (beta)"),
  off: msg({ context: "idle thread compaction mode" })`Never`,
};

function ScopedCompactIdleThreadsRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const messages = useMessages();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const { targets } = useSettingsScope();
  const idleCompaction = scopedIdleCompaction(targets.length > 0 ? targets : [{ settings }]);

  return (
    <SettingsRow
      serverScoped
      settingKeys={["idleCompaction", "compactIdleThreads"]}
      mixed={idleCompaction.mixed}
      {...setting("compact-idle-threads")}
      description={gt`When to compact an idle Claude thread over 200,000 tokens: after you return, just before its prompt cache expires, or never. Each Claude provider can override this.`}
      resetAction={
        globalIdleCompaction(settings) !== globalIdleCompaction(DEFAULT_UNIFIED_SETTINGS) ? (
          <SettingResetButton
            ariaLabel={gt`Reset compact idle threads to default`}
            onClick={() =>
              updateSettings({ idleCompaction: globalIdleCompaction(DEFAULT_UNIFIED_SETTINGS) })
            }
          />
        ) : null
      }
      control={
        <Select
          value={idleCompaction.mixed ? null : globalIdleCompaction(settings)}
          onValueChange={(value) => {
            const mode = IDLE_COMPACTION_MODES.find((candidate) => candidate.value === value);
            if (mode) updateSettings({ idleCompaction: mode.value });
          }}
        >
          <SelectTrigger size="sm" className="w-full sm:w-56" aria-label={gt`Compact idle threads`}>
            <SelectValue>
              {(value: string | null) =>
                value === null
                  ? gt`Mixed`
                  : IDLE_COMPACTION_MODES.some((mode) => mode.value === value)
                    ? messages(IDLE_COMPACTION_MODE_LABELS[value as IdleCompactionMode])
                    : undefined
              }
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {IDLE_COMPACTION_MODES.map((mode) => (
              <SelectItem
                hideIndicator
                key={mode.value}
                value={mode.value}
                // A server from before modes has only the on/off switch, so it cannot store "Never".
                disabled={mode.value === "off" && !idleCompaction.neverAvailable}
              >
                {messages(IDLE_COMPACTION_MODE_LABELS[mode.value])}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}

export function ThreadsSettingsPanel() {
  const show = useSettingsTopic("/settings/threads");
  const setting = useSearchableSetting();
  const messages = useMessages();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const navigate = useNavigate();
  const { environment, connectedEnvironments, target, scope } = useSettingsScope();
  const isProjectScope = scope.kind === "project" || scope.kind === "checkout";
  const environmentId = environment?.environmentId ?? null;
  const hasServerTargets = connectedEnvironments.length > 0;
  const mixedResponseStreamingMode = useScopedSettingsMixed(["responseStreamingMode"]);
  const providersByEnvironment = useEnvironmentProvidersIgnoringCheckedAt();
  const serverProviders =
    (environment?.serverConfig
      ? providersByEnvironment.get(environment.environmentId)
      : undefined) ?? EMPTY_SERVER_PROVIDERS;
  const supportsAutoSettlementScope = connectedEnvironments.every(
    (target) => target.serverConfig?.environment.capabilities.threadAutoSettlementScope === true,
  );

  const textGenerationTargets = useTextGenerationTargets({
    environmentId,
    settings,
    providers: serverProviders.filter((provider) => provider.supportsTextGeneration !== false),
    projectId: target?.projectId ?? null,
    selections: [settings.textGenerationModelSelection],
  });
  const textGenerationProviders = textGenerationTargets.providers;
  const textGenerationModelSelection = resolveAppModelSelectionState(
    settings,
    textGenerationProviders,
    textGenerationTargets.entries,
  );
  const textGenInstanceId = textGenerationModelSelection.instanceId;
  const textGenModel = textGenerationModelSelection.model;
  const textGenModelOptions = textGenerationModelSelection.options;
  const textGenerationModelInstanceEntries = textGenerationTargets.entries;
  const hasTextGenerationProvider = textGenerationModelInstanceEntries.some(
    (entry) => entry.enabled && entry.isAvailable,
  );
  const textGenInstanceEntry = textGenerationModelInstanceEntries.find(
    (entry) => entry.instanceId === textGenInstanceId,
  );
  const textGenProvider: ProviderDriverKind =
    textGenInstanceEntry?.driverKind ?? DEFAULT_DRIVER_KIND;
  const textGenerationModelOptionsByInstance = getTextGenerationModelOptionsByInstance(
    settings,
    textGenerationProviders,
    textGenInstanceId,
    textGenModel,
  );
  const isTextGenerationModelDirty = !Equal.equals(
    settings.textGenerationModelSelection ?? null,
    DEFAULT_UNIFIED_SETTINGS.textGenerationModelSelection ?? null,
  );
  const textGenerationModelDisabledReason = useScopedModelDisabledReason(
    settings,
    textGenerationModelInstanceEntries,
    true,
  );
  const mixedAddProjectBaseDirectory = useScopedSettingsMixed(["addProjectBaseDirectory"]);
  const mixedTextGenerationModel = useScopedSettingsMixed(["textGenerationModelSelection"]);

  return (
    <SettingsPageContainer>
      {show("add-project-starts-in") ? (
        <SettingsSection id="new-projects" title={gt`New projects`}>
          <SettingsRow
            serverScoped
            settingKeys={["addProjectBaseDirectory"]}
            {...setting("add-project-starts-in")}
            description={gt`Leave empty to use "~/" when the Add Project browser opens.`}
            resetAction={
              settings.addProjectBaseDirectory !==
              DEFAULT_UNIFIED_SETTINGS.addProjectBaseDirectory ? (
                <SettingResetButton
                  ariaLabel={gt`Reset add project base directory to default`}
                  onClick={() =>
                    updateSettings({
                      addProjectBaseDirectory: DEFAULT_UNIFIED_SETTINGS.addProjectBaseDirectory,
                    })
                  }
                />
              ) : null
            }
            control={
              <DraftInput
                size="sm"
                className="w-full sm:w-72"
                value={mixedAddProjectBaseDirectory ? "" : settings.addProjectBaseDirectory}
                onCommit={(next) => updateSettings({ addProjectBaseDirectory: next })}
                normalizeDraft={resolvePastedPath}
                placeholder={mixedAddProjectBaseDirectory ? gt`Mixed` : "~/"}
                spellCheck={false}
                aria-label={gt`Add project base directory`}
              />
            }
          />
          <SettingsRow
            serverScoped
            settingKeys={["ghqCloneLayout"]}
            {...setting("ghq-clone-layout")}
            description={gt`Clones go to github.com/owner/repo under the folder above, like ghq.`}
            resetAction={
              settings.ghqCloneLayout !== DEFAULT_UNIFIED_SETTINGS.ghqCloneLayout ? (
                <SettingResetButton
                  ariaLabel={gt`Reset clone into host folders to default`}
                  onClick={() =>
                    updateSettings({ ghqCloneLayout: DEFAULT_UNIFIED_SETTINGS.ghqCloneLayout })
                  }
                />
              ) : null
            }
            control={
              <ScopedSwitch
                settingKeys={["ghqCloneLayout"]}
                checked={settings.ghqCloneLayout}
                onCheckedChange={(checked) => updateSettings({ ghqCloneLayout: Boolean(checked) })}
                aria-label={gt`Clone into host folders`}
              />
            }
          />
        </SettingsSection>
      ) : null}

      {show("default-model", "new-threads", "project-defaults") ? (
        <ProjectDefaultsSettings category="general" />
      ) : null}

      {show("snooze-options") && !isProjectScope ? (
        <SettingsSection id="snooze" title={gt`Snooze`}>
          <SnoozePresetsRow />
        </SettingsSection>
      ) : null}

      {show("snooze-limited-threads") ? (
        <SettingsSection id="usage-limits" title={gt`Usage limits`}>
          <SettingsRow
            serverScoped
            {...setting("auto-resume-limited-threads")}
            description={gt`Resume rate-limited threads automatically when their quota resets.`}
            tooltip={gt`Best when long tasks hit a 5-hour or weekly quota while you step away. Resumes from where it paused; cancelable per thread.`}
            settingKeys={["autoResumeLimitedThreads"]}
            control={
              <ScopedSwitch
                settingKeys={["autoResumeLimitedThreads"]}
                checked={settings.autoResumeLimitedThreads}
                onCheckedChange={(checked) =>
                  updateSettings({ autoResumeLimitedThreads: Boolean(checked) })
                }
                aria-label={gt`Resume after usage limits`}
              />
            }
          />
          <SettingsRow
            serverScoped
            {...setting("snooze-limited-threads")}
            description={gt`Hide rate-limited threads until their quota resets.`}
            tooltip={gt`Keeps Active clean while waiting for a quota reset. Waking alone does not restart the agent; pair with "Resume after usage limits" to auto-resume.`}
            settingKeys={["snoozeLimitedThreads"]}
            control={
              <ScopedSwitch
                settingKeys={["snoozeLimitedThreads"]}
                checked={settings.snoozeLimitedThreads}
                onCheckedChange={(checked) =>
                  updateSettings({ snoozeLimitedThreads: Boolean(checked) })
                }
                aria-label={gt`Snooze until limits reset`}
              />
            }
          />
        </SettingsSection>
      ) : null}

      {show("spend-limits") ? <SpendLimitsSettingsSection /> : null}

      {show("auto-settle-inactive-threads") && hasServerTargets ? (
        <SettingsSection
          id="auto-settle"
          title={gt`Auto-settle`}
          titleAction={
            <HelpTooltip label={gt`About auto-settle`}>
              {gt`Use Settle for tasks done for now (unlike Archive, scheduled tasks and new replies keep working):
• Running, pinned, snoozed, and waiting threads are never auto-settled.
• Continuing in a new thread settles the original automatically.`}
            </HelpTooltip>
          }
        >
          <SettingsRow
            serverScoped
            settingKeys={["sidebarAutoSettleOnMerge"]}
            {...setting("auto-settle-merged-threads")}
            description={gt`Settle a thread when its pull request merges.`}
            tooltip={gt`Best for PR-driven workflows so finished feature threads clear from Active as soon as the PR merges.
• Closed-without-merge PRs are controlled separately in Advanced below.`}
            resetAction={
              settings.sidebarAutoSettleOnMerge !==
              DEFAULT_UNIFIED_SETTINGS.sidebarAutoSettleOnMerge ? (
                <SettingResetButton
                  ariaLabel={gt`Reset auto-settle on merge to default`}
                  onClick={() =>
                    updateSettings({
                      sidebarAutoSettleOnMerge: DEFAULT_UNIFIED_SETTINGS.sidebarAutoSettleOnMerge,
                    })
                  }
                />
              ) : null
            }
            control={
              <ScopedSwitch
                settingKeys={["sidebarAutoSettleOnMerge"]}
                checked={settings.sidebarAutoSettleOnMerge}
                onCheckedChange={(checked) =>
                  updateSettings({ sidebarAutoSettleOnMerge: Boolean(checked) })
                }
                aria-label={gt`Auto-settle merged threads`}
              />
            }
          />

          <SettingsRow
            serverScoped
            settingKeys={["sidebarAutoSettleAfterDays"]}
            {...setting("auto-settle-inactive-threads")}
            description={gt`Settle sidebar threads after the set number of idle days.`}
            tooltip={gt`Good for one-off Q&A or experiments you forget to settle manually. Running, pinned, and snoozed threads stay active, and new replies reopen them.`}
            resetAction={
              settings.sidebarAutoSettleAfterDays !==
              DEFAULT_UNIFIED_SETTINGS.sidebarAutoSettleAfterDays ? (
                <SettingResetButton
                  ariaLabel={gt`Reset auto-settle to default`}
                  onClick={() =>
                    updateSettings({
                      sidebarAutoSettleAfterDays:
                        DEFAULT_UNIFIED_SETTINGS.sidebarAutoSettleAfterDays,
                    })
                  }
                />
              ) : null
            }
            control={
              <ScopedSwitch
                settingKeys={["sidebarAutoSettleAfterDays"]}
                checked={settings.sidebarAutoSettleAfterDays !== null}
                onCheckedChange={(checked) =>
                  updateSettings({
                    sidebarAutoSettleAfterDays: checked ? AUTO_SETTLE_DEFAULT_DAYS : null,
                  })
                }
                aria-label={gt`Auto-settle inactive threads`}
              />
            }
          />
          {settings.sidebarAutoSettleAfterDays !== null ? (
            <SettingsRow
              serverScoped
              settingKeys={["sidebarAutoSettleAfterDays"]}
              title={setting("days-before-auto-settle").title}
              description={gt`Days without activity before auto-settling.`}
              tooltip={gt`Example: use 3–5 days if you create many short threads daily, or 14+ days for slower long-running tasks. Any new message un-settles the thread automatically.`}
              control={
                <AutoSettleDaysInput
                  value={settings.sidebarAutoSettleAfterDays}
                  onCommit={(days, options) =>
                    updateSettings({ sidebarAutoSettleAfterDays: days }, options)
                  }
                />
              }
            />
          ) : null}
          <AdvancedSettings
            targetIds={[
              setting("auto-settle-closed-threads").id,
              setting("keep-threads-with-pull-requests").id,
            ]}
          >
            <SettingsRow
              serverScoped
              settingKeys={["sidebarAutoSettleOnClose"]}
              {...setting("auto-settle-closed-threads")}
              description={gt`Settle an idle thread when its pull request closes unmerged.`}
              tooltip={gt`Useful if abandoned or superseded PRs should clear from Active right away instead of waiting for inactivity auto-settle.`}
              resetAction={
                settings.sidebarAutoSettleOnClose !==
                DEFAULT_UNIFIED_SETTINGS.sidebarAutoSettleOnClose ? (
                  <SettingResetButton
                    ariaLabel={gt`Reset auto-settle on close to default`}
                    onClick={() =>
                      updateSettings({
                        sidebarAutoSettleOnClose: DEFAULT_UNIFIED_SETTINGS.sidebarAutoSettleOnClose,
                      })
                    }
                  />
                ) : null
              }
              control={
                <ScopedSwitch
                  settingKeys={["sidebarAutoSettleOnClose"]}
                  checked={settings.sidebarAutoSettleOnClose}
                  onCheckedChange={(checked) =>
                    updateSettings({ sidebarAutoSettleOnClose: Boolean(checked) })
                  }
                  aria-label={gt`Auto-settle closed threads`}
                />
              }
            />
            {settings.sidebarAutoSettleAfterDays !== null && supportsAutoSettlementScope ? (
              <SettingsRow
                serverScoped
                settingKeys={["sidebarAutoSettleKeepPullRequests"]}
                title={gt`Keep threads with a PR`}
                description={gt`Keep threads with an open pull request out of inactivity auto-settle.`}
                tooltip={gt`Useful when code reviews take longer than your inactivity window. The thread stays in Active until the PR merges or closes.`}
                control={
                  <ScopedSwitch
                    settingKeys={["sidebarAutoSettleKeepPullRequests"]}
                    checked={settings.sidebarAutoSettleKeepPullRequests}
                    onCheckedChange={(checked) =>
                      updateSettings({ sidebarAutoSettleKeepPullRequests: checked })
                    }
                    aria-label={gt`Keep threads with a PR`}
                  />
                }
              />
            ) : null}
          </AdvancedSettings>
        </SettingsSection>
      ) : null}

      {show(
        "text-generation-model",
        "response-streaming",
        "mobile-settings-override",
        "prompt-suggestions",
      ) ? (
        <SettingsSection id="text-generation" title={gt`Text generation`}>
          <SettingsRow
            serverScoped
            settingKeys={["textGenerationModelSelection"]}
            {...setting("text-generation-model")}
            description={gt`For thread titles and other generated text. Source control has its own setting. Text generators from Providers also appear here.`}
            resetAction={
              hasServerTargets && isTextGenerationModelDirty ? (
                <SettingResetButton
                  ariaLabel={gt`Reset text generation model to default`}
                  onClick={() =>
                    updateSettings({
                      textGenerationModelSelection:
                        DEFAULT_UNIFIED_SETTINGS.textGenerationModelSelection,
                    })
                  }
                />
              ) : null
            }
            control={
              !hasServerTargets ? (
                <span className="text-sm text-muted-foreground">
                  <T>Connect an environment to choose its text generation model.</T>
                </span>
              ) : !hasTextGenerationProvider ? (
                <span className="text-sm text-muted-foreground">
                  <T>No text generation providers available.</T>
                </span>
              ) : (
                <div className="flex flex-wrap items-center justify-end gap-1.5">
                  <ProviderModelPicker
                    environmentId={environmentId}
                    activeInstanceId={textGenInstanceId}
                    model={textGenModel}
                    lockedProvider={null}
                    instanceEntries={textGenerationModelInstanceEntries}
                    modelOptionsByInstance={textGenerationModelOptionsByInstance}
                    triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                    {...(mixedTextGenerationModel ? { triggerLabel: gt`Mixed` } : {})}
                    getModelDisabledReason={textGenerationModelDisabledReason}
                    {...(environmentId
                      ? {
                          onOpenProviderSetup: (instanceId: ProviderInstanceId) => {
                            void navigate({
                              to: "/settings/providers",
                              search: { environmentId, instanceId },
                            });
                          },
                        }
                      : {})}
                    onInstanceModelChange={(instanceId, model) => {
                      const reason = textGenerationModelDisabledReason(instanceId, model);
                      if (reason) {
                        toastManager.add({
                          type: "error",
                          title: gt`Text generation model not saved`,
                          description: reason,
                        });
                        return;
                      }
                      updateSettings({
                        textGenerationModelSelection: resolveAppModelSelectionState(
                          {
                            ...settings,
                            textGenerationModelSelection: pickModelSelection(
                              textGenerationModelSelection,
                              instanceId,
                              model,
                            ),
                          },
                          textGenerationProviders,
                          textGenerationTargets.entries,
                        ),
                      });
                    }}
                  />
                  {textGenInstanceEntry ? (
                    <TraitsPicker
                      provider={textGenProvider}
                      models={textGenInstanceEntry?.models ?? []}
                      model={textGenModel}
                      modelOptions={textGenModelOptions}
                      allowPromptInjectedEffort={false}
                      includePlanAgent={selectsPlanAgent(textGenModelOptions)}
                      triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                      onModelOptionsChange={(nextOptions) => {
                        updateSettings({
                          textGenerationModelSelection: resolveAppModelSelectionState(
                            {
                              ...settings,
                              textGenerationModelSelection: createModelSelection(
                                textGenInstanceId,
                                textGenModel,
                                nextOptions,
                              ),
                            },
                            textGenerationProviders,
                            textGenerationTargets.entries,
                          ),
                        });
                      }}
                    />
                  ) : null}
                </div>
              )
            }
          />
          <PromptSuggestionsRow />
          <AdvancedSettings
            targetIds={[
              setting("mobile-settings-override").id,
              setting("thread-title-instructions").id,
              setting("response-streaming").id,
            ]}
          >
            <SettingsRow
              serverScoped
              {...setting("mobile-settings-override")}
              settingKeys={["mobileSettingsOverride"]}
              description={
                connectedEnvironments.length === 1
                  ? gt`Ignore shared settings changes from mobile on this host. Existing values are kept.`
                  : gt`Select one host to change its mobile settings policy.`
              }
              control={
                <ScopedSwitch
                  settingKeys={["mobileSettingsOverride"]}
                  checked={settings.mobileSettingsOverride}
                  disabled={connectedEnvironments.length !== 1 || isProjectScope}
                  onCheckedChange={(checked) =>
                    updateSettings(
                      { mobileSettingsOverride: Boolean(checked) },
                      {
                        onlyEnvironmentIds: new Set(
                          connectedEnvironments.map((host) => host.environmentId),
                        ),
                      },
                    )
                  }
                  aria-label={gt`Use individual settings on this host`}
                />
              }
            />
            <ThreadTitleInstructionsSettings />
            <SettingsRow
              serverScoped
              settingKeys={["responseStreamingMode"]}
              {...setting("response-streaming")}
              description={
                mixedResponseStreamingMode
                  ? gt`The selected targets use different streaming modes.`
                  : messages(RESPONSE_STREAMING_MODE_DESCRIPTIONS[settings.responseStreamingMode])
              }
              resetAction={
                settings.responseStreamingMode !==
                DEFAULT_UNIFIED_SETTINGS.responseStreamingMode ? (
                  <SettingResetButton
                    ariaLabel={gt`Reset response streaming to default`}
                    onClick={() =>
                      updateSettings({
                        responseStreamingMode: DEFAULT_UNIFIED_SETTINGS.responseStreamingMode,
                      })
                    }
                  />
                ) : null
              }
              control={
                <Select
                  value={mixedResponseStreamingMode ? null : settings.responseStreamingMode}
                  onValueChange={(value) => {
                    if (value === "turn" || value === "paragraph") {
                      updateSettings({ responseStreamingMode: value });
                    }
                  }}
                >
                  <SelectTrigger
                    size="sm"
                    className="w-full sm:w-56"
                    aria-label={gt`Response streaming`}
                  >
                    <SelectValue>
                      {(value: ResponseStreamingMode | null) =>
                        value === null ? gt`Mixed` : messages(RESPONSE_STREAMING_MODE_LABELS[value])
                      }
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end" alignItemWithTrigger={false}>
                    <SelectItem hideIndicator value="turn">
                      {messages(RESPONSE_STREAMING_MODE_LABELS.turn)}
                    </SelectItem>
                    <SelectItem hideIndicator value="paragraph">
                      {messages(RESPONSE_STREAMING_MODE_LABELS.paragraph)}
                    </SelectItem>
                  </SelectPopup>
                </Select>
              }
            />
          </AdvancedSettings>
        </SettingsSection>
      ) : null}
    </SettingsPageContainer>
  );
}

export function MaintenanceSettingsPanel() {
  const show = useSettingsTopic("/settings/maintenance");
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const { scope, environment, connectedEnvironments } = useSettingsScope();
  const environmentId = environment?.environmentId ?? null;
  const isEnvironmentScope = scope.environmentIds.length === 1 && environmentId !== null;
  const hasServerTargets = connectedEnvironments.length > 0;

  return (
    <SettingsPageContainer>
      {show("provider-update-checks", "continue-threads-after-server-update") ? (
        <SettingsSection id="updates" title={gt`Updates`}>
          <SettingsRow
            serverScoped
            settingKeys={["enableProviderUpdateChecks"]}
            {...setting("provider-update-checks")}
            description={gt`Check installed provider CLIs for newer available versions and fetch model catalog updates. When off, new models may not appear.`}
            resetAction={
              settings.enableProviderUpdateChecks !==
              DEFAULT_UNIFIED_SETTINGS.enableProviderUpdateChecks ? (
                <SettingResetButton
                  ariaLabel={gt`Reset provider update checks to default`}
                  onClick={() =>
                    updateSettings({
                      enableProviderUpdateChecks:
                        DEFAULT_UNIFIED_SETTINGS.enableProviderUpdateChecks,
                    })
                  }
                />
              ) : null
            }
            control={
              <ScopedSwitch
                settingKeys={["enableProviderUpdateChecks"]}
                checked={settings.enableProviderUpdateChecks}
                onCheckedChange={(checked) =>
                  updateSettings({ enableProviderUpdateChecks: Boolean(checked) })
                }
                aria-label={gt`Check provider versions`}
              />
            }
          />
          <SettingsRow
            {...setting("continue-threads-after-server-update")}
            serverScoped
            settingKeys={["continueThreadsAfterServerUpdate"]}
            description={gt`Automatically resume interrupted threads after an update, crash, or machine restart on the selected environments.`}
            status={
              !hasServerTargets
                ? gt`All selected connected environments must support restart continuation.`
                : undefined
            }
            resetAction={
              hasServerTargets &&
              settings.continueThreadsAfterServerUpdate !==
                DEFAULT_UNIFIED_SETTINGS.continueThreadsAfterServerUpdate ? (
                <SettingResetButton
                  ariaLabel={gt`Reset continue threads after restarts to default`}
                  onClick={() =>
                    updateSettings({
                      continueThreadsAfterServerUpdate:
                        DEFAULT_UNIFIED_SETTINGS.continueThreadsAfterServerUpdate,
                    })
                  }
                />
              ) : null
            }
            control={
              <ScopedSwitch
                settingKeys={["continueThreadsAfterServerUpdate"]}
                checked={settings.continueThreadsAfterServerUpdate}
                disabled={!hasServerTargets}
                onCheckedChange={(checked) =>
                  updateSettings({ continueThreadsAfterServerUpdate: Boolean(checked) })
                }
                aria-label={gt`Continue threads after restarts`}
              />
            }
          />
        </SettingsSection>
      ) : null}

      {show("background-activity", "git-fetch-interval") ? (
        <SettingsSection id="background" title={gt`Background activity`}>
          <BackgroundActivitySettingsRow />
          <SettingsRow
            serverScoped
            settingKeys={["keepAwakeWhileAgentsWork"]}
            {...setting("keep-awake-while-agents-work")}
            description={gt`Stop the computer from going to sleep while agents are working, and let it sleep once they finish. Closing a laptop lid still puts it to sleep.`}
            resetAction={
              settings.keepAwakeWhileAgentsWork !==
              DEFAULT_UNIFIED_SETTINGS.keepAwakeWhileAgentsWork ? (
                <SettingResetButton
                  ariaLabel={gt`Reset keep awake while agents work to default`}
                  onClick={() =>
                    updateSettings({
                      keepAwakeWhileAgentsWork: DEFAULT_UNIFIED_SETTINGS.keepAwakeWhileAgentsWork,
                    })
                  }
                />
              ) : null
            }
            control={
              <ScopedSwitch
                settingKeys={["keepAwakeWhileAgentsWork"]}
                checked={settings.keepAwakeWhileAgentsWork}
                onCheckedChange={(checked) =>
                  updateSettings({ keepAwakeWhileAgentsWork: Boolean(checked) })
                }
                aria-label={gt`Keep awake while agents work`}
              />
            }
          />
        </SettingsSection>
      ) : null}

      {show("storage-thread-history") ? <StorageCleanupSections /> : null}

      {show("diagnostics") ? (
        <SettingsSection id="diagnostics-section" title={gt`Diagnostics`}>
          <SettingsRow
            {...setting("diagnostics")}
            description={
              isEnvironmentScope
                ? gt`Inspect processes, resource use, and logs on this environment.`
                : gt`Inspect processes, resource use, and logs on one environment at a time.`
            }
            control={
              <Button
                render={
                  <Link
                    to="/settings/diagnostics"
                    search={{ machine: environmentId ?? undefined }}
                  />
                }
                size="sm"
                variant="outline"
              >
                <T>View diagnostics</T>
              </Button>
            }
          />
        </SettingsSection>
      ) : null}
    </SettingsPageContainer>
  );
}

export function AboutSettingsPanel() {
  const show = useSettingsTopic("/settings/about");
  const setting = useSearchableSetting();
  const gt = useGT();
  const primaryPolicy = usePrimaryManagedPolicy();
  // The Welcome page sets up this computer, so it needs one.
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  return (
    <SettingsPageContainer>
      {show("app-version", "mobile-app") ? (
        <SettingsSection id="about" title={gt`App`}>
          {primaryPolicy ? (
            <SettingsRow
              title={gt`Organization`}
              description={gt`This environment is managed by ${{ organization: primaryPolicy.organization }}. Some settings and features follow its policy.`}
              control={
                primaryPolicy.supportUrl ? (
                  <Button
                    render={
                      <a
                        href={primaryPolicy.supportUrl}
                        target="_blank"
                        rel="noreferrer noopener"
                      />
                    }
                    size="sm"
                    variant="outline"
                  >
                    <T>Get help</T>
                  </Button>
                ) : null
              }
            />
          ) : null}
          {isElectron || HOSTED_APP_CHANNEL ? (
            <AboutVersionSection />
          ) : (
            <>
              <SettingsRow
                id={setting("app-version").id}
                title={<AboutVersionTitle />}
                description={gt`Current version of the application.`}
              />
            </>
          )}
          <MobileAppSettingsRow />
          {primaryEnvironmentId === null ? null : (
            <SettingsRow
              {...setting("welcome-page")}
              description={gt`See your agents, import projects, and set up your phone.`}
              control={
                // The agents hash opens setup itself, past the first-run sign-in step.
                <Button
                  size="sm"
                  variant="outline"
                  render={<Link to="/welcome" hash={`agents:${primaryEnvironmentId}`} />}
                >
                  <T context="verb, opens a page">Open</T>
                </Button>
              }
            />
          )}
        </SettingsSection>
      ) : null}

      {show("privacy-policy") ? (
        <SettingsSection id="legal" title={gt`Legal`}>
          <SettingsRow
            {...setting("open-source-licenses")}
            description={gt`Notices for dependencies, assets, and optional tools used by K3 Code.`}
            control={
              <Button
                render={<Link to="/settings/open-source-licenses" />}
                size="sm"
                variant="outline"
              >
                <T>View licenses</T>
              </Button>
            }
          />
        </SettingsSection>
      ) : null}
    </SettingsPageContainer>
  );
}
