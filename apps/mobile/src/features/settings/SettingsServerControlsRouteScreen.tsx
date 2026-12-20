import {
  projectToolApprovals,
  T3_TOOLS_TITLE,
  alwaysAllowedCount,
  revokeToolApprovalWrites,
} from "@t3tools/client-runtime/state/shared-settings";
import { SharedHostSections, isSharedTopic } from "./SharedHostSections";
import { CloudStorageSettings } from "./CloudStorageSettings";
import { GoogleSettings } from "./GoogleSettings";
import { topics, readTopic, type SettingsTopic, type TopicScreenProps } from "./settings-topics";
import { environmentPresentations } from "../../state/presentation";
import { fallbackModelChoices } from "@t3tools/shared/projectSettings";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { msg, T, useGT, useMessages, Var, type Msg } from "gt-react-native";
import { useNavigation } from "@react-navigation/native";
import { SettingsRow } from "./components/SettingsRow";
import {
  AuthAccessWriteScope,
  AuthOrchestrationOperateScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  codexMcpToolApprovalKey,
  requiredScopesForServerSettingsPatch,
  type EnvironmentId,
} from "@t3tools/contracts";
import {
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentsWithScope,
} from "../../state/session";
import { useEnvironments } from "../../state/environments";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { AppText as Text } from "../../components/ui/AppText";
import {
  type ResponseStreamingMode,
  type ServerSettings,
  type ServerSettingsPatch,
  type ThreadEnvMode,
  type WorktreeSubmodules,
  PROJECT_SCOPED_SERVER_SETTING_KEYS,
} from "@t3tools/contracts";
import {
  MOBILE_LEGACY_AUTO_SETTLE_SETTING_KEYS,
  MOBILE_SETTINGS_PAGE_PROJECT_KEYS,
} from "@t3tools/shared/projectSettings";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  RUNTIME_MODE_CHOICES,
  withManagedRuntimeModeLimits,
} from "../threads/thread-settings-options";
import { SettingsScreen } from "./components/SettingsScreen";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { BranchNamingSettings } from "./components/BranchNamingSettings";
import { DatabaseStorageNotice } from "./components/DatabaseStorageNotice";
import { ThreadHistoryTrimSection } from "./components/ThreadHistoryTrimSection";
import { ListChoiceRow as SettingsChoiceRow } from "../../components/ui/ListChoiceRow";
import { SymbolView } from "../../components/ui/AppSymbol";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { ExternalCodeMcpMobileSection } from "./components/ExternalCodeMcpMobileSection";
import { IssueTrackerSection } from "./components/IssueTrackerSection";
import { SourceControlProvidersSection } from "./components/SourceControlProvidersSection";
import { SettingsProjectOverridesSection } from "./components/SettingsProjectOverridesSection";
import { useSharedSettingsTargets } from "./settings-environment-filter";
import { useSettingsWriter } from "./useSettingsWriter";
import {
  managedSettingReason,
  planMobileScopedSettingsClear,
  planMobileScopedSettingsPatch,
  resolveMobileSettingsTargets,
  uniformMobileSetting,
  type ScopedMobileSettingsTarget,
} from "./settings-scoped-server";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { resolveDefaultThreadEnvironmentId } from "@t3tools/client-runtime/state/project-grouping";
import { AutoSettleSettingsRows } from "./ThreadSettingsSections";
import { supportsSharedSettingsSync } from "@t3tools/client-runtime/state/shared-settings";
import {
  computerUseEnvironment,
  useComputerUseState,
  useSkydiveState,
} from "../../state/computerUse";
import { formatEnvironmentQueryError } from "../../state/query";

type SettingsPage = "fallback-model" | "threads" | "source-control" | "worktrees" | "maintenance";

const PAGE_TITLES: Record<SettingsPage, string | Msg> = {
  "fallback-model": msg("Fallback model"),
  threads: msg({ context: "settings page title" })`Threads`,
  "source-control": msg("Source control & issues"),
  worktrees: msg("Worktrees"),
  maintenance: msg("Maintenance"),
};

const PAGE_PROJECT_KEYS = MOBILE_SETTINGS_PAGE_PROJECT_KEYS;

const SUBMODULE_CHOICES: ReadonlyArray<{
  readonly mode: WorktreeSubmodules | null;
  readonly label: string | Msg;
  readonly description: string;
}> = [
  {
    mode: null,
    label: msg({ context: "use the inherited value" })`Inherit`,
    description: msg("Use the repository's k3.json, or initialize recursively."),
  },
  {
    mode: "recursive",
    label: msg({ context: "initialize submodules recursively" })`Recursive`,
    description: msg("Initialize nested submodules too."),
  },
  {
    mode: "top-level",
    label: msg("Top level only"),
    description: msg("Skip submodules declared inside other submodules."),
  },
  {
    mode: "none",
    label: msg({ context: "do not initialize submodules" })`Skip`,
    description: msg("Leave submodules empty for a setup script."),
  },
];

const WORKSPACE_CHOICES: ReadonlyArray<{
  readonly mode: ThreadEnvMode | null;
  readonly label: string | Msg;
  readonly description: string;
}> = [
  {
    mode: null,
    label: msg({ context: "use the inherited value" })`Inherit`,
    description: msg("Use the repository's k3.json, or the current checkout."),
  },
  {
    mode: "local",
    label: msg("Current checkout"),
    description: msg("Start new threads in the existing workspace."),
  },
  {
    mode: "worktree",
    label: msg("New worktree"),
    description: msg("Give each new thread a separate checkout."),
  },
];

const STREAMING_CHOICES: ReadonlyArray<{
  readonly mode: ResponseStreamingMode;
  readonly label: string;
  readonly description: string;
}> = [
  {
    mode: "turn",
    label: msg("After the turn"),
    description: msg("Show the answer when the agent finishes."),
  },
  {
    mode: "paragraph",
    label: msg("Finished paragraphs"),
    description: msg("Show each paragraph or code block as it completes."),
  },
];

// Only servers with thread auto-settlement store these, so other targets get the rest of a patch.
const AUTO_SETTLE_SETTING_KEYS = MOBILE_LEGACY_AUTO_SETTLE_SETTING_KEYS;

function mergeQueuedSettings(
  previous: ServerSettingsPatch,
  next: ServerSettingsPatch,
): ServerSettingsPatch {
  return {
    ...previous,
    ...next,
    ...(previous.spendLimits && next.spendLimits
      ? { spendLimits: { ...previous.spendLimits, ...next.spendLimits } }
      : {}),
  };
}

function planServerSettingsWrites(
  targets: readonly ScopedMobileSettingsTarget[],
  projectSelected: boolean,
  patch: ServerSettingsPatch,
) {
  const capable = targets.filter((target) => supportsSharedSettingsSync(target.environment));
  const others = targets.filter((target) => !supportsSharedSettingsSync(target.environment));
  const othersPatch = Object.fromEntries(
    Object.entries(patch).filter(([key]) => !AUTO_SETTLE_SETTING_KEYS.has(key)),
  ) as ServerSettingsPatch;
  return [
    ...planMobileScopedSettingsPatch(capable, projectSelected, patch),
    ...(Object.keys(othersPatch).length > 0
      ? planMobileScopedSettingsPatch(others, projectSelected, othersPatch)
      : []),
  ];
}

function MobileDesktopAutomationSection(props: {
  readonly environmentId: EnvironmentId | null;
  readonly skydiveShortcut?: string | undefined;
  readonly disabled: boolean;
  readonly managedSubtitle: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const { state, loaded, error } = useComputerUseState(props.environmentId);
  const { state: skydiveState, refresh: refreshSkydive } = useSkydiveState(props.environmentId);
  const canOperateSkydive = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const setEnabledCmd = useAtomCommand(computerUseEnvironment.setEnabled, {
    label: "toggle desktop automation",
    reportFailure: false,
  });
  const uninstallCmd = useAtomCommand(computerUseEnvironment.uninstall, {
    label: "remove cua-driver",
    reportFailure: false,
  });
  const launchSkydiveCmd = useAtomCommand(computerUseEnvironment.launchSkydive, {
    label: "launch skydive",
    reportFailure: false,
  });
  const [busyAction, setBusyAction] = useState<
    "enable" | "disable" | "uninstall" | "skydive" | null
  >(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [skydiveNotice, setSkydiveNotice] = useState<{
    readonly environmentId: EnvironmentId;
    readonly text: string;
  } | null>(null);

  if (props.environmentId === null) {
    return (
      <SettingsSection title={gt`Desktop automation`}>
        <SettingsRow
          icon="desktopcomputer"
          label={gt`Desktop automation`}
          value={gt`Select a single environment to configure desktop automation.`}
          valuePosition="below"
        />
      </SettingsSection>
    );
  }

  const isBusy = busyAction !== null || state.installState === "installing";
  const subtitle =
    actionError ??
    (error !== null && !loaded
      ? error
      : !state.supported && loaded
        ? gt`Desktop automation is not supported on this host OS.`
        : state.installState === "installing" ||
            (busyAction === "enable" && state.installState !== "installed")
          ? gt`Downloading cua-driver…`
          : state.lastError
            ? state.lastError
            : state.permissions?.guidance
              ? state.permissions.guidance
              : props.managedSubtitle);

  const toggle = async (checked: boolean) => {
    const envId = props.environmentId;
    if (envId === null) return;
    setBusyAction(checked ? "enable" : "disable");
    setActionError(null);
    const result = await setEnabledCmd({
      environmentId: envId,
      input: { enabled: checked },
    }).finally(() => {
      setBusyAction(null);
    });
    if (result._tag === "Failure") {
      setActionError(
        checked
          ? gt`Could not enable Desktop Automation.`
          : gt`Could not disable Desktop Automation.`,
      );
    }
  };

  const remove = async () => {
    const envId = props.environmentId;
    if (envId === null) return;
    setBusyAction("uninstall");
    setActionError(null);
    const result = await uninstallCmd({
      environmentId: envId,
      input: {},
    }).finally(() => {
      setBusyAction(null);
    });
    if (result._tag === "Failure") {
      setActionError(gt`Could not remove cua-driver.`);
    }
  };

  const launchSkydive = async () => {
    const envId = props.environmentId;
    if (envId === null || !readEnvironmentScope(envId, AuthOrchestrationOperateScope)) return;
    setBusyAction("skydive");
    setSkydiveNotice(null);
    const result = await launchSkydiveCmd({
      environmentId: envId,
      input: {},
    }).finally(() => {
      setBusyAction(null);
    });
    if (result._tag === "Failure") {
      setSkydiveNotice({
        environmentId: envId,
        text: formatEnvironmentQueryError(result.cause, m),
      });
    } else if (result._tag === "Success") {
      setSkydiveNotice({
        environmentId: envId,
        text: gt`Opened OpenAI Skydive on this host.`,
      });
      refreshSkydive();
    }
  };

  const activeSkydiveNotice =
    skydiveNotice?.environmentId === props.environmentId ? skydiveNotice.text : null;
  const activeSkydiveShortcut = props.skydiveShortcut ?? skydiveState.shortcut;
  const skydiveValue =
    activeSkydiveNotice ??
    (skydiveState.installed
      ? gt`Tap to open OpenAI Skydive on this Mac (${{ shortcut: activeSkydiveShortcut }}).`
      : gt`Install or update the ChatGPT desktop app on this Mac to enable Skydive.`);
  const showSkydiveRow = skydiveState.supported;

  return (
    <SettingsSection title={gt`Desktop automation`}>
      <SettingsSwitchRow
        icon="desktopcomputer"
        label={gt`Desktop automation`}
        subtitle={subtitle}
        value={state.enabled}
        disabled={props.disabled || !loaded || !state.supported || isBusy}
        onValueChange={(value) => void toggle(value)}
      />
      {state.installState === "installed" ? (
        <SettingsRow
          icon="trash"
          label={gt`Remove cua-driver`}
          value={gt`Uninstall the managed desktop automation binary from this host.`}
          valuePosition="below"
          disabled={props.disabled || isBusy}
          onPress={() => void remove()}
        />
      ) : null}
      {showSkydiveRow ? (
        <SettingsRow
          icon="desktopcomputer"
          label={gt`OpenAI Skydive`}
          value={busyAction === "skydive" ? gt`Launching OpenAI Skydive…` : skydiveValue}
          valuePosition="below"
          disabled={!skydiveState.installed || !canOperateSkydive || isBusy}
          {...(skydiveState.installed && canOperateSkydive
            ? { onPress: () => void launchSkydive() }
            : {})}
        />
      ) : null}
    </SettingsSection>
  );
}

export function SettingsFallbackModelRouteScreen() {
  return <ServerSettingsDetail page="fallback-model" />;
}

export function SettingsThreadsRouteScreen(props: TopicScreenProps) {
  return (
    <ServerSettingsDetail
      page="threads"
      topic={readTopic(props.route?.params, "SettingsThreads")}
    />
  );
}

export function SettingsEnvironmentSourceControlRouteScreen() {
  return <ServerSettingsDetail page="source-control" />;
}

export function SettingsWorktreesRouteScreen() {
  return <ServerSettingsDetail page="worktrees" />;
}

export function SettingsEnvironmentMaintenanceRouteScreen() {
  return <ServerSettingsDetail page="maintenance" />;
}

function ServerSettingsDetail(props: {
  readonly page: SettingsPage;
  readonly topic?: SettingsTopic | undefined;
}) {
  const topic = props.topic;
  const projectKeys = PAGE_PROJECT_KEYS[props.page].filter((key) => {
    switch (topic) {
      case "defaults":
        return key === "defaultThreadEnvMode" || key === "defaultRuntimeMode";
      case "streaming":
        return key === "responseStreamingMode";
      case "access":
        return key === "enableAgentBrowserAccess";
      case "limits":
        return key === "spendLimits";
      case "settlement":
        return key.startsWith("sidebarAutoSettle");
      default:
        return true;
    }
  });
  const gt = useGT();
  const m = useMessages();
  const environmentMenu = useSettingsEnvironmentMenu();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const { selectedTargets, scopedTargets, availableTargets, projectGroups, selectedProjectKey } =
    useSharedSettingsTargets(topic !== undefined && isSharedTopic(topic));
  const { environments } = useEnvironments();
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const defaultThreadEnvironmentId = resolveDefaultThreadEnvironmentId(
    AsyncResult.isSuccess(preferencesResult)
      ? preferencesResult.value.defaultThreadEnvironmentId
      : null,
    (environmentId) =>
      environments.some((environment) => environment.environmentId === environmentId),
  );
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const setDefaultThreadEnvironmentId = (environmentId: EnvironmentId | null) => {
    void savePreferences({ defaultThreadEnvironmentId: environmentId });
  };
  const selectedProject = projectGroups.find((group) => group.key === selectedProjectKey);
  const writableEnvironments = useEnvironmentsWithScope(selectedTargets, AuthSettingsWriteScope);
  const providersManageEnvs = useEnvironmentsWithScope(selectedTargets, AuthProvidersManageScope);
  const accessWriteEnvs = useEnvironmentsWithScope(selectedTargets, AuthAccessWriteScope);
  const orchestrationOperateEnvs = useEnvironmentsWithScope(
    selectedTargets,
    AuthOrchestrationOperateScope,
  );
  const projectSelected = selectedProjectKey !== null;
  const targets = resolveMobileSettingsTargets(
    selectedTargets,
    projectSelected ? (selectedProject?.members.map((member) => member.project) ?? []) : null,
  );
  const [pendingWrites, setPendingWrites] = useState(0);
  const writeInFlight = useRef(false);
  // Closing views can save after controls disable; queue those patches behind the pending write.
  const queuedPatch = useRef<{ key: string; patch: ServerSettingsPatch } | null>(null);
  const providersByEnvironment = useAtomValue(environmentPresentations.providersByEnvironmentAtom);
  const targetsKey = targets
    .map((target) => `${target.environment.environmentId}:${target.projectId}`)
    .join(",");
  const [pendingTargets, setPendingTargets] = useState<
    readonly ScopedMobileSettingsTarget[] | null
  >(null);
  const canWriteSettings =
    targets.length > 0 &&
    targets.every((target) => writableEnvironments.has(target.environment.environmentId));
  const localTargets =
    scopedTargets.length === 1
      ? targets.filter((t) => scopedTargets[0]?.environmentId === t.environment.environmentId)
      : [];
  const canWriteExternalCode =
    localTargets.length === 1 &&
    localTargets.every((target) => {
      const id = target.environment.environmentId;
      return (
        writableEnvironments.has(id) &&
        providersManageEnvs.has(id) &&
        accessWriteEnvs.has(id) &&
        orchestrationOperateEnvs.has(id)
      );
    });
  const displayTargets = pendingWrites > 0 && pendingTargets !== null ? pendingTargets : targets;
  const hasConnectedSelection = targets.length > 0;
  const reference = displayTargets[0] ?? null;
  const uniform = <K extends keyof ServerSettings>(key: K) =>
    uniformMobileSetting(displayTargets, key);
  // `uniform` folds a real null into "mixed"; nullable keys need the distinction.
  const isMixed = (key: keyof ServerSettings) =>
    reference === null ||
    displayTargets.some((entry) => entry.settings[key] !== reference.settings[key]);
  const writeSettings = useSettingsWriter();
  const [approvalsOpen, setApprovalsOpen] = useState(false);
  const rememberedApprovals =
    props.page === "threads" ? projectToolApprovals(targets, projectGroups) : [];
  const write = (patch: ServerSettingsPatch) => {
    if (writeInFlight.current) {
      const queued = queuedPatch.current;
      queuedPatch.current = {
        key: targetsKey,
        patch: queued?.key === targetsKey ? mergeQueuedSettings(queued.patch, patch) : patch,
      };
      return;
    }
    const neededScopes = requiredScopesForServerSettingsPatch(patch);
    if (
      !hasConnectedSelection ||
      !targets.every((target) =>
        neededScopes.every((scope) =>
          readEnvironmentScope(target.environment.environmentId, scope),
        ),
      )
    )
      return;
    const writes = planServerSettingsWrites(targets, projectSelected, patch);
    if (writes.length === 0) return;
    writeInFlight.current = true;
    setPendingTargets(targets);
    setPendingWrites((count) => count + 1);
    void writeSettings(targets, writes, projectSelected ? undefined : patch).finally(() => {
      writeInFlight.current = false;
      setPendingTargets(null);
      setPendingWrites((count) => count - 1);
      const queued = queuedPatch.current;
      queuedPatch.current = null;
      // These targets may not show this write yet, so send it again with the
      // queued patch; project overrides are replaced whole.
      if (queued?.key === targetsKey) write(mergeQueuedSettings(patch, queued.patch));
    });
  };
  const clearProjectOverrides = () => {
    if (
      writeInFlight.current ||
      !targets.every((target) =>
        readEnvironmentScope(target.environment.environmentId, AuthSettingsWriteScope),
      )
    )
      return;
    const writes = planMobileScopedSettingsClear(targets, projectKeys);
    if (writes.length === 0) return;
    writeInFlight.current = true;
    setPendingTargets(targets);
    setPendingWrites((count) => count + 1);
    void writeSettings(targets, writes).finally(() => {
      writeInFlight.current = false;
      // Resending a draft over these pre-clear targets would undo the clear.
      queuedPatch.current = null;
      setPendingTargets(null);
      setPendingWrites((count) => count - 1);
    });
  };
  const disabled = !canWriteSettings || pendingWrites > 0 || !hasConnectedSelection;
  const managed = (...keys: string[]) => managedSettingReason(targets, keys, m);
  // A locked row keeps its explanation and says who manages it.
  const managedSubtitle = (key: string, subtitle: string) => {
    const reason = managed(key);
    return reason === undefined ? subtitle : gt`${{ subtitle }} ${{ reason }}`;
  };
  const runtimeModeChoices = withManagedRuntimeModeLimits(
    RUNTIME_MODE_CHOICES,
    targets.map((target) => target.environment.serverConfig.managedPolicy),
    m,
  );
  const disabledFor = (key: string) =>
    disabled ||
    managed(key) !== undefined ||
    (projectSelected &&
      !PROJECT_SCOPED_SERVER_SETTING_KEYS.includes(
        key as (typeof PROJECT_SCOPED_SERVER_SETTING_KEYS)[number],
      ));

  return (
    <SettingsScreen
      title={topic ? m(topics[topic].title) : m(PAGE_TITLES[props.page])}
      menus={
        topic && (isSharedTopic(topic) || topic === "google" || topic === "cloudStorage")
          ? []
          : [environmentMenu]
      }
    >
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {!projectSelected && topic !== "google" && topic !== "cloudStorage" ? (
          <Text className="px-2 text-sm text-foreground-muted">
            {gt`Shared settings apply to all writable hosts. Changes to offline hosts are sent on reconnect.`}
            {availableTargets.length > selectedTargets.length
              ? gt` Excluded hosts: ${{
                  hosts: availableTargets
                    .filter((t) => !selectedTargets.includes(t))
                    .map((t) =>
                      availableTargets.some((other) => other !== t && other.label === t.label)
                        ? [t.label, t.displayUrl ?? t.environmentId].join(" · ")
                        : t.label,
                    )
                    .join(", "),
                }}`
              : null}
          </Text>
        ) : null}
        {topic === "cloudStorage" ? (
          <CloudStorageSettings targets={availableTargets} />
        ) : topic === "google" ? (
          <GoogleSettings targets={availableTargets} />
        ) : !hasConnectedSelection || reference === null ? (
          <Text className="px-2 text-base text-foreground-muted">
            {projectSelected
              ? gt`Select a project with a checkout on a connected environment.`
              : gt`Connect a writable host with individual settings turned off.`}
          </Text>
        ) : (
          <>
            <ManagedPolicyNotice targets={targets} />
            {projectSelected && props.page !== "fallback-model" ? (
              <SettingsProjectOverridesSection
                projectLabel={selectedProject?.label ?? gt`Unavailable project`}
                hasOverrides={targets.some((target) =>
                  projectKeys.some((key) => target.sources[key] === "project"),
                )}
                pending={pendingWrites > 0}
                disabled={!canWriteSettings}
                onClear={clearProjectOverrides}
              />
            ) : null}
            {props.page === "fallback-model" ? (
              <SettingsSection
                title={gt`Fallback model`}
                footer={
                  projectSelected
                    ? gt`Environment-wide setting. Select All projects to change it.`
                    : (managed("fallbackModelSelection") ??
                      gt`Prefers another account on the same provider with the same model, then another provider with the same model, and falls back to this shared model if none is available.`)
                }
              >
                <SettingsChoiceRow
                  label={gt`Automatic`}
                  separated={false}
                  selected={displayTargets.every(
                    (target) => target.settings.fallbackModelSelection === null,
                  )}
                  disabled={disabledFor("fallbackModelSelection")}
                  onPress={() => write({ fallbackModelSelection: null })}
                />
                {fallbackModelChoices(
                  displayTargets.map(
                    (target) => providersByEnvironment.get(target.environment.environmentId) ?? [],
                  ),
                ).map(({ key, label, selection }) => (
                  <SettingsChoiceRow
                    key={key}
                    label={label}
                    separated
                    disabled={disabledFor("fallbackModelSelection")}
                    selected={displayTargets.every(
                      (target) =>
                        target.settings.fallbackModelSelection?.instanceId ===
                          selection.instanceId &&
                        target.settings.fallbackModelSelection.model === selection.model,
                    )}
                    onPress={() => write({ fallbackModelSelection: selection })}
                  />
                ))}
              </SettingsSection>
            ) : null}
            {props.page === "threads" ? (
              <>
                {topic && isSharedTopic(topic) ? (
                  <SharedHostSections
                    topic={topic}
                    targets={displayTargets}
                    disabledFor={disabledFor}
                    write={write}
                    providers={displayTargets.map(
                      (target) =>
                        providersByEnvironment.get(target.environment.environmentId) ?? [],
                    )}
                  />
                ) : null}
                {!topic || topic === "defaults" ? (
                  <>
                    {!projectSelected && environments.length > 0 ? (
                      <SettingsSection title={gt`Default environment`}>
                        <SettingsChoiceRow
                          label={gt`Automatic`}
                          description={gt`Use your last used or primary environment.`}
                          selected={defaultThreadEnvironmentId === null}
                          separated={false}
                          onPress={() => setDefaultThreadEnvironmentId(null)}
                        />
                        {environments.map((environment) => (
                          <SettingsChoiceRow
                            key={environment.environmentId}
                            label={environment.label}
                            selected={defaultThreadEnvironmentId === environment.environmentId}
                            separated
                            onPress={() => setDefaultThreadEnvironmentId(environment.environmentId)}
                          />
                        ))}
                      </SettingsSection>
                    ) : null}
                    <SettingsSection
                      title={gt`Default workspace`}
                      footer={managed("defaultThreadEnvMode")}
                      trailing={
                        pendingWrites === 0 && isMixed("defaultThreadEnvMode") ? (
                          <MixedValuesLabel projectSelected={projectSelected} />
                        ) : null
                      }
                    >
                      {WORKSPACE_CHOICES.filter(
                        (choice) => choice.mode !== null || !projectSelected,
                      ).map((choice, index) => (
                        <SettingsChoiceRow
                          key={choice.mode ?? "inherit"}
                          label={m(choice.label)}
                          description={m(choice.description)}
                          selected={
                            !isMixed("defaultThreadEnvMode") &&
                            uniform("defaultThreadEnvMode") === choice.mode
                          }
                          separated={index > 0}
                          disabled={disabledFor("defaultThreadEnvMode")}
                          onPress={() => write({ defaultThreadEnvMode: choice.mode })}
                        />
                      ))}
                    </SettingsSection>
                    <SettingsSection
                      title={gt`Default permissions`}
                      footer={managed("defaultRuntimeMode")}
                      trailing={
                        pendingWrites === 0 && uniform("defaultRuntimeMode") === null ? (
                          <MixedValuesLabel projectSelected={projectSelected} />
                        ) : null
                      }
                    >
                      {runtimeModeChoices.map((choice, index) => (
                        <SettingsChoiceRow
                          key={choice.mode}
                          label={m(choice.label)}
                          description={choice.disabledReason ?? m(choice.description)}
                          selected={uniform("defaultRuntimeMode") === choice.mode}
                          separated={index > 0}
                          disabled={
                            disabledFor("defaultRuntimeMode") || choice.disabledReason !== undefined
                          }
                          onPress={() => write({ defaultRuntimeMode: choice.mode })}
                        />
                      ))}
                    </SettingsSection>
                  </>
                ) : null}
                {!topic || topic === "streaming" ? (
                  <SettingsSection
                    title={gt`Response streaming`}
                    footer={managed("responseStreamingMode")}
                    trailing={
                      pendingWrites === 0 && uniform("responseStreamingMode") === null ? (
                        <MixedValuesLabel projectSelected={projectSelected} />
                      ) : null
                    }
                  >
                    {STREAMING_CHOICES.map((choice, index) => (
                      <SettingsChoiceRow
                        key={choice.mode}
                        label={m(choice.label)}
                        description={m(choice.description)}
                        selected={uniform("responseStreamingMode") === choice.mode}
                        separated={index > 0}
                        disabled={disabledFor("responseStreamingMode")}
                        onPress={() => write({ responseStreamingMode: choice.mode })}
                      />
                    ))}
                  </SettingsSection>
                ) : null}
                {!topic || topic === "access" ? (
                  <>
                    <SettingsSection title={gt`Preview browser`}>
                      <SettingsSwitchRow
                        icon="globe"
                        label={gt`Agent browser access`}
                        subtitle={managedSubtitle(
                          "enableAgentBrowserAccess",
                          gt`Allow agents to use the in-app preview browser.`,
                        )}
                        value={uniform("enableAgentBrowserAccess")}
                        disabled={disabledFor("enableAgentBrowserAccess")}
                        onValueChange={(value) => write({ enableAgentBrowserAccess: value })}
                      />
                    </SettingsSection>
                    {projectSelected ? null : (
                      <MobileDesktopAutomationSection
                        environmentId={
                          localTargets.length === 1
                            ? (localTargets[0]?.environment.environmentId ?? null)
                            : null
                        }
                        skydiveShortcut={
                          localTargets.length === 1
                            ? localTargets[0]?.environment.serverConfig.settings.skydiveShortcut
                            : undefined
                        }
                        disabled={disabledFor("enableComputerUse")}
                        managedSubtitle={managedSubtitle(
                          "enableComputerUse",
                          gt`Allow agents to inspect and operate desktop apps in the background using cua-driver.`,
                        )}
                      />
                    )}
                    {projectSelected ? null : (
                      <ExternalCodeMcpMobileSection
                        environmentId={
                          localTargets.length === 1
                            ? (localTargets[0]?.environment.environmentId ?? null)
                            : null
                        }
                        settings={
                          localTargets.length === 1
                            ? (localTargets[0]?.environment.serverConfig.settings ?? null)
                            : null
                        }
                        disabled={disabledFor("externalCodeMcp") || !canWriteExternalCode}
                        footer={managed("externalCodeMcp")}
                        onChange={(patch) => {
                          if (canWriteExternalCode)
                            void writeSettings(
                              localTargets,
                              planServerSettingsWrites(localTargets, false, patch),
                            );
                        }}
                      />
                    )}
                  </>
                ) : null}
                {!topic || topic === "limits" || topic === "settlement" ? (
                  <AutoSettleSettingsRows topic={topic} write={write} pending={pendingWrites > 0} />
                ) : null}
                {!topic && rememberedApprovals.length > 0 ? (
                  <SettingsSection>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ expanded: approvalsOpen }}
                      accessibilityLabel={[
                        m(T3_TOOLS_TITLE),
                        m(alwaysAllowedCount(rememberedApprovals.length)),
                      ].join(", ")}
                      className="min-h-14 flex-row items-center gap-3 px-4 py-3 active:opacity-60"
                      onPress={() => setApprovalsOpen(!approvalsOpen)}
                    >
                      <SymbolView
                        name="wrench.and.screwdriver"
                        size={22}
                        tintColorClassName="accent-icon"
                      />
                      <Text textRole="body" className="flex-1 text-foreground">
                        {m(T3_TOOLS_TITLE)}
                      </Text>
                      <Text
                        textRole="footnote"
                        className="max-w-[40%] text-right text-foreground-muted"
                      >
                        {m(alwaysAllowedCount(rememberedApprovals.length))}
                      </Text>
                      <SymbolView
                        name={approvalsOpen ? "chevron.down" : "chevron.right"}
                        size={16}
                        tintColorClassName="accent-chevron"
                      />
                    </Pressable>
                    {approvalsOpen ? (
                      <>
                        {rememberedApprovals.map((entry) => {
                          const { approval, environmentId, detail } = entry;
                          const disabled = !writableEnvironments.has(environmentId);
                          return (
                            <View
                              key={JSON.stringify([
                                environmentId,
                                codexMcpToolApprovalKey(approval),
                              ])}
                              className="min-h-16 flex-row items-center gap-2 border-t border-border-subtle ps-4 pe-1"
                            >
                              <View className="min-w-0 flex-1 gap-1 py-3">
                                <Text textRole="body" className="text-foreground">
                                  {approval.tool}
                                </Text>
                                <Text textRole="footnote" className="text-foreground-muted">
                                  {detail}
                                </Text>
                              </View>
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={`${gt`Revoke approval for ${{ tool: approval.tool }}`} · ${detail}`}
                                className="min-h-[48px] justify-center px-3 active:opacity-60 disabled:opacity-45"
                                disabled={disabled}
                                onPress={() =>
                                  void writeSettings(targets, revokeToolApprovalWrites([entry]))
                                }
                              >
                                <Text className="text-sm font-t3-medium text-primary-text">{gt`Revoke`}</Text>
                              </Pressable>
                            </View>
                          );
                        })}
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={gt`Reset all`}
                          className="min-h-[48px] items-center justify-center border-t border-border-subtle px-4 active:opacity-60 disabled:opacity-45"
                          disabled={
                            !rememberedApprovals.every(({ environmentId }) =>
                              writableEnvironments.has(environmentId),
                            )
                          }
                          onPress={() =>
                            void writeSettings(
                              targets,
                              revokeToolApprovalWrites(rememberedApprovals),
                            )
                          }
                        >
                          <Text
                            textRole="body"
                            className="text-danger-foreground"
                          >{gt`Reset all`}</Text>
                        </Pressable>
                      </>
                    ) : null}
                  </SettingsSection>
                ) : null}
              </>
            ) : null}

            {props.page === "source-control" ? (
              <>
                {projectSelected ? null : (
                  <SourceControlProvidersSection
                    environments={selectedTargets}
                    canWrite={(environmentId) => writableEnvironments.has(environmentId)}
                  />
                )}
                {projectSelected ? null : <IssueTrackerSection environments={scopedTargets} />}
                <SettingsSection title={gt`Pull requests`}>
                  <SettingsSwitchRow
                    icon={PullRequestGlyph.merged}
                    label={gt`Remove agent credits when merging`}
                    subtitle={managedSubtitle(
                      "removeAgentCreditsOnMerge",
                      gt`Remove recognized agent credits from merge and squash messages on hosts that support it, keeping human co-authors. Includes auto-merge. Excludes merge queues, stack merges, and existing commits.`,
                    )}
                    value={uniform("removeAgentCreditsOnMerge")}
                    disabled={disabledFor("removeAgentCreditsOnMerge")}
                    onValueChange={(value) => write({ removeAgentCreditsOnMerge: value })}
                  />
                  <View className="border-t border-border-subtle">
                    <SettingsSwitchRow
                      icon="checkmark.circle"
                      label={gt`Verify review guides & AI reviews`}
                      subtitle={managedSubtitle(
                        "reviewGuideVerify",
                        gt`Run an adversarial second pass that verifies findings against actual files before surfacing them.`,
                      )}
                      value={uniform("reviewGuideVerify")}
                      disabled={disabledFor("reviewGuideVerify")}
                      onValueChange={(value) => write({ reviewGuideVerify: value })}
                    />
                  </View>
                </SettingsSection>
                <SettingsSection title={gt`Default branch`}>
                  <SettingsSwitchRow
                    icon="arrow.down.circle"
                    label={gt`Automatically pull`}
                    subtitle={managedSubtitle(
                      "defaultAutoPull",
                      gt`Keep the default branch current when there are no local changes.`,
                    )}
                    value={uniform("defaultAutoPull")}
                    disabled={disabledFor("defaultAutoPull")}
                    onValueChange={(value) => write({ defaultAutoPull: value })}
                  />
                </SettingsSection>
                <SettingsSection title={gt`Clones`}>
                  <SettingsSwitchRow
                    icon="folder"
                    label={gt`Clone into host folders`}
                    subtitle={gt`Clones go to ${{ path: "github.com/owner/repo" }} under the Add project folder, like ${{ tool: "ghq" }}.`}
                    value={uniform("ghqCloneLayout")}
                    disabled={disabledFor("ghqCloneLayout")}
                    onValueChange={(value) => write({ ghqCloneLayout: value })}
                  />
                </SettingsSection>
              </>
            ) : null}

            {props.page === "worktrees" ? (
              <>
                <SettingsSection title={gt`New worktrees`}>
                  <SettingsSwitchRow
                    icon="arrow.triangle.branch"
                    label={gt`Start from remote`}
                    subtitle={managedSubtitle(
                      "newWorktreesStartFromOrigin",
                      gt`Uses the latest commit of the base branch’s tracked remote branch, even if its name differs. Otherwise uses the same-named branch on origin. Uses your local branch if that remote branch is missing.`,
                    )}
                    value={uniform("newWorktreesStartFromOrigin")}
                    disabled={disabledFor("newWorktreesStartFromOrigin")}
                    onValueChange={(value) => write({ newWorktreesStartFromOrigin: value })}
                  />
                </SettingsSection>
                <SettingsSection
                  title={gt`Worktree submodules`}
                  footer={managed("worktreeSubmodules")}
                  trailing={
                    pendingWrites === 0 && isMixed("worktreeSubmodules") ? (
                      <MixedValuesLabel projectSelected={projectSelected} />
                    ) : null
                  }
                >
                  {SUBMODULE_CHOICES.filter(
                    (choice) => choice.mode !== null || !projectSelected,
                  ).map((choice, index) => (
                    <SettingsChoiceRow
                      key={choice.mode ?? "inherit"}
                      label={m(choice.label)}
                      description={m(choice.description)}
                      selected={
                        !isMixed("worktreeSubmodules") &&
                        uniform("worktreeSubmodules") === choice.mode
                      }
                      separated={index > 0}
                      disabled={disabledFor("worktreeSubmodules")}
                      onPress={() => write({ worktreeSubmodules: choice.mode })}
                    />
                  ))}
                </SettingsSection>
                <BranchNamingSettings
                  key={targetsKey}
                  mode={uniform("branchNamingMode")}
                  prefix={uniform("branchNamePrefix")}
                  instructions={uniform("branchNameInstructions")}
                  disabled={{
                    mode: disabledFor("branchNamingMode"),
                    prefix: disabledFor("branchNamePrefix"),
                    instructions: disabledFor("branchNameInstructions"),
                  }}
                  onChange={write}
                />
              </>
            ) : null}

            {props.page === "maintenance" ? (
              <>
                {!projectSelected ? (
                  <DatabaseStorageNotice
                    targets={scopedTargets.filter(
                      (target) =>
                        target.serverConfig.environment.capabilities.databaseStorage === true,
                    )}
                  />
                ) : null}
                {!projectSelected ? <ThreadHistoryTrimSection targets={scopedTargets} /> : null}
                {!projectSelected ? (
                  <SettingsSection title={gt`Manage environments`}>
                    {scopedTargets.map((target) => (
                      <SettingsRow
                        key={target.environmentId}
                        icon="server.rack"
                        label={target.label}
                        value={gt`Server and provider updates`}
                        onPress={() =>
                          navigation.navigate("SettingsEnvironmentDetail", {
                            environmentId: target.environmentId,
                          })
                        }
                      />
                    ))}
                  </SettingsSection>
                ) : null}
                <SettingsSection title={gt`Updates`}>
                  <SettingsSwitchRow
                    icon="arrow.clockwise"
                    label={gt`Check provider updates`}
                    subtitle={managedSubtitle(
                      "enableProviderUpdateChecks",
                      projectSelected
                        ? gt`Environment-wide setting. Select All projects to change it.`
                        : gt`Check installed provider CLIs for newer versions and fetch model catalog updates. When off, new models may not appear.`,
                    )}
                    value={uniform("enableProviderUpdateChecks")}
                    disabled={disabledFor("enableProviderUpdateChecks")}
                    onValueChange={(value) => write({ enableProviderUpdateChecks: value })}
                  />
                  <View className="border-t border-border-subtle">
                    <SettingsSwitchRow
                      icon="arrow.uturn.forward"
                      label={gt`Continue after restart`}
                      subtitle={managedSubtitle(
                        "continueThreadsAfterServerUpdate",
                        gt`Resume interrupted threads after an update or restart.`,
                      )}
                      value={uniform("continueThreadsAfterServerUpdate")}
                      disabled={disabledFor("continueThreadsAfterServerUpdate")}
                      onValueChange={(value) => write({ continueThreadsAfterServerUpdate: value })}
                    />
                  </View>
                  <View className="border-t border-border-subtle">
                    <SettingsSwitchRow
                      icon="bolt.circle"
                      label={gt`Keep awake while agents work`}
                      subtitle={managedSubtitle(
                        "keepAwakeWhileAgentsWork",
                        projectSelected
                          ? gt`Environment-wide setting. Select All projects to change it.`
                          : gt`Stop the computer from sleeping while agents work. Closing a laptop lid still sleeps it.`,
                      )}
                      value={uniform("keepAwakeWhileAgentsWork")}
                      disabled={disabledFor("keepAwakeWhileAgentsWork")}
                      onValueChange={(value) => write({ keepAwakeWhileAgentsWork: value })}
                    />
                  </View>
                </SettingsSection>
              </>
            ) : null}
          </>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

function MixedValuesLabel(props: { readonly projectSelected: boolean }) {
  const gt = useGT();
  return (
    <Text
      accessibilityLabel={
        props.projectSelected
          ? gt`Selected project checkouts use different values`
          : gt`Selected environments use different values`
      }
      className="px-2 text-sm text-foreground-muted android:px-4"
    >
      <T>Mixed</T>
    </Text>
  );
}

/** Locked settings are refused when saved; say so before the user tries. */
function ManagedPolicyNotice(props: { readonly targets: readonly ScopedMobileSettingsTarget[] }) {
  const organizations = [
    ...new Set(
      props.targets.flatMap((target) => {
        const policy = target.environment.serverConfig.managedPolicy;
        return policy !== undefined && policy.lockedSettings.length > 0
          ? [policy.organization]
          : [];
      }),
    ),
  ];
  if (organizations.length === 0) return null;
  return (
    <Text className="px-2 text-sm text-foreground-muted android:px-4">
      <T>
        Some settings are managed by <Var>{organizations.join(", ")}</Var> and cannot be changed
        here.
      </T>
    </Text>
  );
}
