import { topics, readTopic, type TopicScreenProps } from "./settings-topics";
import { backgroundCompactionDescription } from "@t3tools/client-runtime/contract-labels";
import { T, useGT, msg, useMessages } from "gt-react-native";
import { Button } from "../../components/ui/Button";
import {
  type AgentFeedbackMode,
  AuthSettingsWriteScope,
  isManagedSettingPath,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { useEnvironmentsWithScope } from "../../state/session";
import { AutoSettleDaysField } from "./components/AutoSettleDaysField";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useState, type ComponentProps } from "react";
import { Pressable, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts";
import { supportsSharedSettingsSync } from "@t3tools/client-runtime/state/shared-settings";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useSettingsWriter } from "./useSettingsWriter";
import { useAtomCommand } from "../../state/use-atom-command";
import { ListChoiceRow as SettingsChoiceRow } from "../../components/ui/ListChoiceRow";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { SettingsScreen } from "./components/SettingsScreen";
import { planAutoSettleSettingsSync, type AutoSettleSettings } from "./autoSettleSettingsSync";
import { useSharedSettingsTargets } from "./settings-environment-filter";
import {
  managedSettingReason,
  resolveMobileSettingsTargets,
  uniformMobileSetting,
} from "./settings-scoped-server";

export function SettingsLabsRouteScreen(props: TopicScreenProps) {
  const topic = readTopic(props.route?.params, "SettingsLabs");
  const environmentMenu = useSettingsEnvironmentMenu();
  const { selectedProjectKey } = useSharedSettingsTargets();
  const m = useMessages();
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const boringSidebarEnabled =
    AsyncResult.isSuccess(preferences) && preferences.value.boringSidebarEnabled === true;

  // Preference load errors resolve to empty preferences, so this only waits out the first read.
  if (!AsyncResult.isSuccess(preferences))
    return <SettingsScreen title={gt`Labs`}>{null}</SettingsScreen>;
  if (preferences.value.labsWarningAccepted !== true) {
    return (
      <SettingsScreen title={gt`Labs`}>
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          className="flex-1"
          contentContainerClassName="gap-9 px-8 pt-8 pb-6"
        >
          <View className="items-center gap-5">
            <SymbolView name="flask" size={44} tintColorClassName="accent-warning-foreground" />
            <Text className="text-center text-2xl font-t3-bold text-foreground">
              {gt`Labs features are not stable`}
            </Text>
          </View>
          <View className="gap-6">
            <LabsWarningPoint
              icon="hammer"
              title={gt`Still being built`}
              body={gt`Features here can change or go away in any update.`}
            />
            <LabsWarningPoint
              icon="exclamationmark.triangle"
              title={gt`Things can break`}
              body={gt`Some act on your threads and machines, so expect rough edges.`}
            />
            <LabsWarningPoint
              icon="slider.horizontal.3"
              title={gt`You stay in control`}
              body={gt`Turn on only what you want to try. You can turn any of them off here later.`}
            />
          </View>
        </ScrollView>
        <View className="px-6 pt-3" style={{ paddingBottom: Math.max(insets.bottom, 18) + 6 }}>
          <Button
            tone="primary"
            fullWidth
            label={gt`I understand`}
            onPress={() => {
              void savePreferences({ labsWarningAccepted: true });
            }}
          />
        </View>
      </SettingsScreen>
    );
  }

  return (
    <SettingsScreen
      title={topic ? m(topics[topic].title) : gt`Labs`}
      menus={topic === "folders" ? undefined : [environmentMenu]}
    >
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {!topic || topic === "folders" ? (
          <View className="gap-3">
            <SettingsSection title={gt`Sidebar`}>
              <SettingsSwitchRow
                icon="folder"
                label={gt`Boring sidebar (group by project)`}
                value={boringSidebarEnabled}
                onValueChange={(value) => {
                  void savePreferences({ boringSidebarEnabled: value });
                }}
              />
              <SettingsSwitchRow
                icon="paintbrush"
                label={gt`Group color background`}
                value={preferences.value.sidebarThreadGroupTint === true}
                onValueChange={(value) => void savePreferences({ sidebarThreadGroupTint: value })}
              />
            </SettingsSection>
            <Text className="px-2 text-sm text-foreground-muted">
              {gt`Group sidebar threads into project folders. Pinned threads stay on top, and Snoozed and Settled stay below the folders.`}
            </Text>
          </View>
        ) : null}
        {selectedProjectKey !== null ? (
          topic !== "folders" ? (
            <Text className="px-2 text-foreground-muted">{gt`Environment-wide setting. Select All projects to change it.`}</Text>
          ) : null
        ) : (
          <>
            {!topic || topic === "groups" ? (
              <MachineBetaSection
                title={gt`Thread groups`}
                icon="square.grid.2x2"
                capability="threadGroups"
                setting="threadGroupsEnabled"
                description={gt`Keep a machine's related threads together in the thread list, with threads from other projects and machines. Its agents can read and change groups. Turn it on for each machine. Create and edit groups on web or desktop.`}
              />
            ) : null}
            {!topic || topic === "checkout" ? (
              <MachineBetaSection
                title={gt`Fast worktree checkout`}
                icon="bolt.circle"
                capability="fastWorktreeCheckout"
                setting="fastWorktreeCheckout"
                description={gt`On a Mac, clone new worktrees from a checkout cached in the K3 home folder instead of writing every file. Uses Git’s normal checkout when it can’t. Turning it off deletes the cache.`}
              />
            ) : null}
            {!topic || topic === "compaction" ? (
              <MachineBetaSection
                title={gt`Background compaction`}
                icon="arrow.down.right.and.arrow.up.left"
                setting="backgroundCompactionEnabled"
                description={m(backgroundCompactionDescription)}
              />
            ) : null}
            {!topic || topic === "feedback" ? <AgentFeedbackSection /> : null}
          </>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

function LabsWarningPoint(props: {
  readonly icon: ComponentProps<typeof SymbolView>["name"];
  readonly title: string;
  readonly body: string;
}) {
  return (
    <View className="flex-row gap-4">
      <SymbolView name={props.icon} size={26} tintColorClassName="accent-primary-text" />
      <View className="flex-1 gap-0.5">
        <Text className="text-base font-t3-medium text-foreground">{props.title}</Text>
        <Text className="text-base text-foreground-muted">{props.body}</Text>
      </View>
    </View>
  );
}

function SpendLimitInput({
  label,
  value,
  disabled,
  save,
}: {
  readonly label: string;
  readonly value: number | null | "mixed";
  readonly disabled: boolean;
  readonly save: (amount: number | null) => void;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState<string>();
  return (
    <TextInput
      accessibilityLabel={label}
      keyboardType="decimal-pad"
      value={draft ?? (typeof value === "number" ? String(value) : "")}
      placeholder={value === "mixed" ? gt`Mixed` : gt`Off`}
      editable={!disabled}
      onChangeText={setDraft}
      onEndEditing={(event) => {
        setDraft(undefined);
        const text = event.nativeEvent.text.trim();
        if (!text) {
          if (typeof value === "number") save(null);
          return;
        }
        const parsed = Number(text);
        const rounded = Math.round(parsed * 100) / 100;
        if (rounded > 0 && parsed <= 1_000_000 && rounded !== value) save(rounded);
      }}
      className="min-w-24 rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-right text-sm text-foreground"
    />
  );
}
const AUTO_SETTLE_DEFAULT_DAYS = DEFAULT_SERVER_SETTINGS.sidebarAutoSettleAfterDays ?? 7;

function SectionHelpButton(props: {
  readonly label: string;
  readonly title: string;
  readonly message: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      hitSlop={8}
      className="rounded-full p-1 active:opacity-60"
      onPress={() => Dialog.alert(props.title, props.message)}
    >
      <SymbolView
        name="questionmark.circle"
        size={16}
        tintColorClassName="accent-foreground-muted"
      />
    </Pressable>
  );
}

/**
 * Usage-limit and auto-settle rows. The Threads page owns their writes, so they share its queue
 * with the page's other project overrides, and their project override reset.
 */
export function AutoSettleSettingsRows(props: {
  readonly topic?: "settlement" | "limits" | undefined;
  readonly write: (patch: ServerSettingsPatch) => void;
  readonly pending: boolean;
}) {
  const m = useMessages();
  const gt = useGT();
  const { selectedTargets, projectGroups, selectedProjectKey } = useSharedSettingsTargets();
  const selectedProject = projectGroups.find((group) => group.key === selectedProjectKey);
  const writableEnvironments = useEnvironmentsWithScope(selectedTargets, AuthSettingsWriteScope);
  const projectSelected = selectedProjectKey !== null;

  const projectMembers = projectSelected
    ? (selectedProject?.members.map((member) => member.project) ?? [])
    : null;
  const displayTargets = resolveMobileSettingsTargets(
    selectedTargets.filter(supportsSharedSettingsSync),
    projectMembers,
  );
  // The page saves to all its targets, so any read-only one blocks the save.
  const canWriteSettings =
    displayTargets.length > 0 &&
    resolveMobileSettingsTargets(selectedTargets, projectMembers).every((target) =>
      writableEnvironments.has(target.environment.environmentId),
    );
  const reference = displayTargets[0] ?? null;
  const referenceSettings = reference?.settings ?? null;

  if (reference === null || referenceSettings === null) {
    return props.topic ? (
      <Text className="text-foreground-muted">{gt`Not available on this environment`}</Text>
    ) : null;
  }

  const writeToAll = (
    patch: Partial<AutoSettleSettings> & {
      autoResumeLimitedThreads?: boolean;
      snoozeLimitedThreads?: boolean;
    },
  ) => props.write(patch);

  const { patch: autoSettlePatch, mismatches } = planAutoSettleSettingsSync(
    {
      environmentId: reference.environment.environmentId,
      projectId: reference.projectId,
      settings: referenceSettings,
    },
    displayTargets.map((target) => ({
      environmentId: target.environment.environmentId,
      projectId: target.projectId,
      label: target.environment.label,
      settings: target.settings,
    })),
  );

  const disabled = !canWriteSettings || props.pending;
  const disabledFor = (...keys: string[]) =>
    disabled || managedSettingReason(displayTargets, keys, m) !== undefined;
  const afterDays = referenceSettings.sidebarAutoSettleAfterDays;

  return (
    <View className="gap-6">
      {props.topic !== "settlement" ? (
        <>
          {!projectSelected ? (
            <SettingsSection
              title={gt`Usage limits`}
              trailing={
                <SectionHelpButton
                  label={gt`About usage limits`}
                  title={gt`Usage limits & Snooze`}
                  message={gt`• Resume after limits: resumes long tasks automatically when quota resets (cancelable per thread).\n• Snooze until reset: hides limited threads until reset without restarting the agent unless auto-resume is on.\n• Manual snooze: background work continues; wakes quietly on time, or early on approvals, questions, errors, or new messages.`}
                />
              }
            >
              <SettingsSwitchRow
                icon="clock"
                label={gt`Resume after usage limits`}
                subtitle={gt`Resume rate-limited threads automatically when quota resets.`}
                value={uniformMobileSetting(displayTargets, "autoResumeLimitedThreads")}
                disabled={disabledFor("autoResumeLimitedThreads")}
                onValueChange={(value) => writeToAll({ autoResumeLimitedThreads: value })}
              />
              <SettingsSwitchRow
                icon="clock"
                label={gt`Snooze until limits reset`}
                subtitle={gt`Hide rate-limited threads until quota resets.`}
                value={uniformMobileSetting(displayTargets, "snoozeLimitedThreads")}
                disabled={disabledFor("snoozeLimitedThreads")}
                onValueChange={(value) => writeToAll({ snoozeLimitedThreads: value })}
              />
            </SettingsSection>
          ) : null}
          <SettingsSection title={gt`Spend limits`}>
            {(
              [
                ["perSessionUsd", gt`Per-session limit ($ USD)`],
                ["perDayUsd", gt`Per-day limit ($ USD)`],
                ["perMonthUsd", gt`Per-month limit ($ USD)`],
              ] as const
            ).map(([field, label], idx) => {
              const firstVal = displayTargets[0]?.settings.spendLimits?.[field] ?? null;
              const isUniform = displayTargets.every(
                (target) => (target.settings.spendLimits?.[field] ?? null) === firstVal,
              );
              const val = isUniform ? firstVal : "mixed";
              const scopeKey = displayTargets
                .map((target) => `${target.environment.environmentId}:${target.projectId ?? ""}`)
                .join("|");
              return (
                <View
                  key={field}
                  className={
                    idx > 0
                      ? "flex-row items-center justify-between gap-3 border-t border-border-subtle px-4 py-3"
                      : "flex-row items-center justify-between gap-3 px-4 py-3"
                  }
                >
                  <Text className="flex-1 text-base text-foreground">{label}</Text>
                  <SpendLimitInput
                    key={scopeKey}
                    label={label}
                    value={val}
                    disabled={disabledFor("spendLimits")}
                    save={(amount) => props.write({ spendLimits: { [field]: amount } })}
                  />
                </View>
              );
            })}
          </SettingsSection>
        </>
      ) : null}
      {props.topic !== "limits" ? (
        <>
          <SettingsSection
            title={gt`Auto-settle`}
            footer={gt`Settled threads leave Active but stay searchable and reopen on any new message.`}
            trailing={
              <SectionHelpButton
                label={gt`About auto-settle`}
                title={gt`Auto-settle`}
                message={gt`• For tasks done for now (unlike Archive, scheduled tasks and replies keep working).\n• Running, pinned, snoozed, and waiting threads are never auto-settled.\n• Continuing in a new thread also settles the original automatically.`}
              />
            }
          >
            <SettingsSwitchRow
              icon="arrow.triangle.branch"
              label={gt`Auto-settle merged threads`}
              value={referenceSettings.sidebarAutoSettleOnMerge}
              disabled={disabledFor("sidebarAutoSettleOnMerge")}
              onValueChange={(value) => writeToAll({ sidebarAutoSettleOnMerge: value })}
            />
            <SettingsSwitchRow
              icon="xmark.circle.fill"
              label={gt`Auto-settle closed threads`}
              value={referenceSettings.sidebarAutoSettleOnClose}
              disabled={disabledFor("sidebarAutoSettleOnClose")}
              onValueChange={(value) => writeToAll({ sidebarAutoSettleOnClose: value })}
            />
            <SettingsSwitchRow
              icon="clock"
              label={gt`Auto-settle inactive threads`}
              value={afterDays !== null}
              disabled={disabledFor("sidebarAutoSettleAfterDays")}
              onValueChange={(value) =>
                writeToAll({ sidebarAutoSettleAfterDays: value ? AUTO_SETTLE_DEFAULT_DAYS : null })
              }
            />
            {afterDays !== null ? (
              <View className="flex-row items-center gap-4 px-4 py-4 android:min-h-14 android:py-3">
                <View className="w-[22px] android:w-6" />
                <Text className="flex-1 text-foreground text-lg android:text-base">
                  <T>Inactive days</T>
                </Text>
                <AutoSettleDaysField
                  value={afterDays}
                  disabled={disabledFor("sidebarAutoSettleAfterDays")}
                  onValueChange={(value) => writeToAll({ sidebarAutoSettleAfterDays: value })}
                />
              </View>
            ) : null}
          </SettingsSection>
          {!props.pending && mismatches.length > 0 ? (
            <SettingsSection title={gt`Across environments`}>
              <View className="gap-3 p-4">
                <Text className="text-base text-foreground">
                  <T>Auto-settle defaults differ</T>
                </Text>
                <Text className="text-sm text-foreground-muted">
                  {mismatches.map((mismatch) => mismatch.label).join(", ")}
                </Text>
                <Button
                  label={gt`Apply auto-settle defaults`}
                  tone="secondary"
                  disabled={disabledFor(
                    "sidebarAutoSettleOnMerge",
                    "sidebarAutoSettleOnClose",
                    "sidebarAutoSettleAfterDays",
                  )}
                  onPress={() => writeToAll(autoSettlePatch)}
                />
              </View>
            </SettingsSection>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

export function WorkingSectionSettings() {
  const gt = useGT();
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const workingShelfEnabled =
    AsyncResult.isSuccess(preferences) && preferences.value.workingShelfEnabled !== false;
  const sectionColorsEnabled =
    AsyncResult.isSuccess(preferences) && preferences.value.sectionColorsEnabled !== false;

  return (
    <View className="gap-3">
      <SettingsSection
        title={gt`Sidebar`}
        footer={gt`Fold running and monitoring threads into a separate Working section.`}
        trailing={
          <SectionHelpButton
            label={gt`About sidebar sections`}
            title={gt`Sidebar sections`}
            message={gt`• Working section: reserves Active for threads waiting on you; background threads jump back up when they need you.\n• Section colors: color-codes Working, Snoozed, and Settled icons and headings.`}
          />
        }
      >
        <SettingsSwitchRow
          icon="bolt.circle"
          label={gt`Chat status summary`}
          subtitle={gt`Show counts for working, needs attention, and failed chats above the chat list.`}
          disabled={!AsyncResult.isSuccess(preferences)}
          value={
            AsyncResult.isSuccess(preferences) &&
            preferences.value.chatStatusSummaryEnabled === true
          }
          onValueChange={(value) => {
            void savePreferences({ chatStatusSummaryEnabled: value });
          }}
        />
        <SettingsSwitchRow
          icon="paintbrush"
          label={gt`Section colors`}
          value={sectionColorsEnabled}
          onValueChange={(value) => {
            void savePreferences({ sectionColorsEnabled: value });
          }}
        />
        <SettingsSwitchRow
          icon="bolt.circle"
          label={gt`Working section`}
          value={workingShelfEnabled}
          onValueChange={(value) => {
            void savePreferences({ workingShelfEnabled: value });
          }}
        />
      </SettingsSection>
    </View>
  );
}

export function NewThreadSettingsSection() {
  const gt = useGT();
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const useLastProject =
    AsyncResult.isSuccess(preferences) && preferences.value.useLastProjectForNewThreads !== false;

  return (
    <SettingsSection title={gt`New threads`}>
      <SettingsSwitchRow
        icon="square.and.pencil"
        label={gt`Use last project`}
        subtitle={gt`Start new threads in the last project you used on this device.`}
        value={useLastProject}
        onValueChange={(value) => {
          void savePreferences({ useLastProjectForNewThreads: value });
        }}
      />
    </SettingsSection>
  );
}

type MachineBetaSetting =
  | "fastWorktreeCheckout"
  | "threadGroupsEnabled"
  | "backgroundCompactionEnabled";

const AGENT_FEEDBACK_CHOICES: ReadonlyArray<{
  readonly mode: AgentFeedbackMode;
  readonly label: string;
  readonly description: string;
}> = [
  { mode: "off", label: msg("Off"), description: msg("Agents send no feedback to the K3 team.") },
  {
    mode: "on-request",
    label: msg("When I ask"),
    description: msg("When you ask, you see a short report and send it if you approve."),
  },
  {
    mode: "auto",
    label: msg("Automatic"),
    description: msg("Agents also report K3 Code problems they hit on their own."),
  },
];

/** One choice list per connected machine that offers it, since each machine's own setting decides. */
function AgentFeedbackSection() {
  const gt = useGT();
  const m = useMessages();
  const { selectedTargets } = useSharedSettingsTargets(true);
  const supported = selectedTargets.filter(
    (environment) => environment.serverConfig.environment.capabilities.agentFeedback === true,
  );
  const write = useSettingsWriter();
  const targets = resolveMobileSettingsTargets(supported, null);
  const apply = (patch: ServerSettingsPatch) =>
    write(
      targets,
      supported.map((t) => ({ environmentId: t.environmentId, patch })),
      patch,
    );
  if (supported.length === 0)
    return <Text className="text-foreground-muted">{gt`Not available on this environment`}</Text>;
  return (
    <View className="gap-3">
      <SettingsSection title={gt`Beta: Agent feedback`}>
        {AGENT_FEEDBACK_CHOICES.map((choice, index) => (
          <SettingsChoiceRow
            key={choice.mode}
            label={m(choice.label)}
            description={m(choice.description)}
            selected={supported.every(
              (t) => t.serverConfig.settings.agentFeedback.mode === choice.mode,
            )}
            separated={index > 0}
            disabled={supported.some((t) =>
              isManagedSettingPath(t.serverConfig.managedPolicy, "agentFeedback"),
            )}
            onPress={() => void apply({ agentFeedback: { mode: choice.mode } })}
          />
        ))}
      </SettingsSection>
      <Text className="px-2 text-sm text-foreground-muted">
        <T>
          Reports go to the K3 team. A report you ask for is shown to you first in a card, with an
          outline of recent turns. Turn on Include the conversation there to add the messages of the
          turns the report is about.
        </T>
      </Text>
    </View>
  );
}

function MachineBetaSection({
  title,
  icon,
  capability,
  setting,
  description,
}: {
  readonly title: string;
  readonly icon: ComponentProps<typeof SettingsSwitchRow>["icon"];
  readonly capability?: "fastWorktreeCheckout" | "threadGroups";
  readonly setting: MachineBetaSetting;
  readonly description: string;
}) {
  const gt = useGT();
  const { selectedTargets } = useSharedSettingsTargets(true);
  const supported = selectedTargets.filter(
    (environment) =>
      capability === undefined ||
      environment.serverConfig.environment.capabilities[capability] === true,
  );
  const write = useSettingsWriter();
  const targets = resolveMobileSettingsTargets(supported, null);
  const apply = (patch: ServerSettingsPatch) =>
    write(
      targets,
      supported.map((t) => ({ environmentId: t.environmentId, patch })),
      patch,
    );
  if (supported.length === 0)
    return <Text className="text-foreground-muted">{gt`Not available on this environment`}</Text>;
  return (
    <View className="gap-3">
      <SettingsSection title={gt`Beta: ${{ feature: title }}`}>
        <SettingsSwitchRow
          icon={icon}
          label={title}
          subtitle={supported.map((t) => t.label).join(", ")}
          disabled={supported.some((t) =>
            isManagedSettingPath(t.serverConfig.managedPolicy, setting),
          )}
          value={
            supported.every((t) => t.serverConfig.settings[setting] === true)
              ? true
              : supported.every((t) => !t.serverConfig.settings[setting])
                ? false
                : null
          }
          onValueChange={(value) => void apply({ [setting]: value })}
        />
      </SettingsSection>
      <Text className="px-2 text-sm text-foreground-muted">{description}</Text>
    </View>
  );
}
