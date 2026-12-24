import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { type StaticScreenProps, useNavigation, usePreventRemove } from "@react-navigation/native";
import {
  type BotId,
  type BotInheritanceOptions,
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
  type ModelSelection,
  type ProjectId,
  type RuntimeMode,
} from "@t3tools/contracts";
import { getProviderOptionCurrentLabel } from "@t3tools/shared/model";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useMemo, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import {
  buildModelOptions,
  groupByProvider,
  isModelSelectionUnavailable,
} from "../../lib/modelOptions";
import { resolveProviderOptionDescriptors } from "../../lib/providerOptions";
import { useEnvironmentServerConfig, useProjects } from "../../state/entities";
import { mobilePreferencesAtom } from "../../state/preferences";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { FormField, PickerRow, SelectRow } from "../settings/components/SettingsFormRows";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { SettingsSection } from "../settings/components/SettingsSection";
import { ExternalBotChoices } from "./ExternalBots";
import { scheduledTaskDefaultModel } from "../settings/scheduledTaskDraft";
import { ThreadSettingsPickerScreen } from "../threads/ThreadSettingsSheet";
import { RUNTIME_MODE_CHOICES } from "../threads/thread-settings-options";
import {
  botDraftHasChanges,
  botDraftSessionAtom,
  clearBotDraft,
  updateBotDraft,
  type BotCreateMode,
  type BotDraft,
} from "./bot-draft-state";
import { BOT_TEMPLATES, templateSoul, type BotTemplate } from "./botTemplates";
import { BotDraftIconPickerSection } from "./BotIconPickerSection";
import { MobileBotIcon } from "./MobileBotIcon";
import { useBot, useEnvironmentBots } from "./useBots";
import { useBotActions } from "./useBotActions";

export function BotNewRouteScreen({
  route,
}: StaticScreenProps<{ readonly environmentId: EnvironmentId }>) {
  const gt = useGT();
  return <BotFormScreen title={gt`New bot`} environmentId={route.params.environmentId} />;
}

export function BotEditRouteScreen({
  route,
}: StaticScreenProps<{ readonly environmentId: EnvironmentId; readonly botId: BotId }>) {
  const gt = useGT();
  return (
    <BotFormScreen
      title={gt`Edit bot`}
      environmentId={route.params.environmentId}
      botId={route.params.botId}
    />
  );
}

/**
 * What a bot with no choice made yet would start on: the defaults of the project it works in,
 * or its own settings once it exists. The form and the model picker read the same answer.
 */
function useBotDraftDefaults(environmentId: EnvironmentId | null, draft: BotDraft | null) {
  const config = useEnvironmentServerConfig(environmentId);
  const projects = useProjects();
  const bot = useBot(environmentId, draft?.botId ?? null);
  const inheritSourceBot = useBot(
    environmentId,
    draft?.botId === null && draft.createMode === "inherit"
      ? (draft.inheritFromBotId ?? null)
      : null,
  );
  const settingsProject =
    projects.find(
      (project) =>
        project.environmentId === environmentId &&
        project.id === (bot?.projectId ?? draft?.folderProjectId),
    ) ?? null;
  const settings = config?.settings ?? DEFAULT_SERVER_SETTINGS;
  // 作業フォルダーの設定で使えないプロバイダーを選んでいたら、既定のモデルに戻す。
  const pickedModel =
    draft?.botId === null &&
    isModelSelectionUnavailable(config, draft.modelSelection, settingsProject?.id ?? null)
      ? null
      : draft?.modelSelection;
  const baseModel: ModelSelection | null =
    pickedModel ??
    bot?.modelSelection ??
    inheritSourceBot?.modelSelection ??
    scheduledTaskDefaultModel(config, settingsProject);
  const options = draft?.optionSelection;
  const model =
    options && options.instanceId === baseModel?.instanceId && options.model === baseModel.model
      ? options
      : baseModel;
  const runtimeMode: RuntimeMode =
    draft?.runtimeMode ??
    bot?.runtimeMode ??
    inheritSourceBot?.runtimeMode ??
    resolveProjectSettings(settings, settingsProject?.id ?? null, settingsProject ?? undefined)
      .settings.defaultRuntimeMode;
  return { config, bot, settingsProject, model, runtimeMode };
}

function MissingDraft() {
  const gt = useGT();
  return (
    <SettingsScreen title={gt`Bot`}>
      <Text className="p-5 text-base text-foreground-muted">{gt`Open a bot form first.`}</Text>
    </SettingsScreen>
  );
}

const BLANK = "blank";
const OWN_FOLDER = "none";

function BotFormScreen(props: {
  readonly title: string;
  readonly environmentId: EnvironmentId;
  readonly botId?: BotId;
}) {
  const session = useAtomValue(botDraftSessionAtom);
  const draft = session?.current ?? null;
  if (draft === null || draft.environmentId !== props.environmentId) return <MissingDraft />;
  return <BotForm title={props.title} draft={draft} hasChanges={botDraftHasChanges(session)} />;
}

function BotForm(props: {
  readonly title: string;
  readonly draft: BotDraft;
  readonly hasChanges: boolean;
}) {
  const { title, draft, hasChanges } = props;
  const { environmentId } = draft;
  const gt = useGT();
  const locale = useLocale();
  const resolve = useMessages();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const actions = useBotActions(environmentId);
  const { bots } = useEnvironmentBots(environmentId);
  const projects = useProjects();
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const customTemplates = AsyncResult.isSuccess(preferencesResult)
    ? (preferencesResult.value.customBotTemplates ?? [])
    : [];
  const allTemplates: ReadonlyArray<BotTemplate> = [
    ...customTemplates.map((entry) => ({ ...entry, isCustom: true as const })),
    ...BOT_TEMPLATES,
  ];
  const templateLabel = (candidate: BotTemplate) =>
    candidate.isCustom ? candidate.name : resolve(candidate.name);
  const templatePurpose = (candidate: BotTemplate) =>
    candidate.isCustom ? candidate.purpose : resolve(candidate.purpose);
  const { config, bot, settingsProject, model, runtimeMode } = useBotDraftDefaults(
    environmentId,
    draft,
  );
  const createBot = useAtomCommand(serverEnvironment.createBot, {
    label: "bot create",
    reportFailure: false,
  });
  const upsertBot = useAtomCommand(serverEnvironment.upsertBot, {
    label: "bot update",
    reportFailure: false,
  });
  const [saving, setSaving] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  // Set once the save lands, so the removal guard lets the form close.
  const saved = useRef(false);

  // A bot's own project is its home, not somewhere another bot works.
  const workProjects = useMemo(
    () =>
      projects.filter(
        (project) =>
          project.environmentId === environmentId &&
          project.isScratch !== true &&
          !bots.some((candidate) => candidate.projectId === project.id),
      ),
    [projects, bots, environmentId],
  );
  const workProject = workProjects.find((project) => project.id === draft.folderProjectId) ?? null;
  const isNew = draft.botId === null;
  const inheritSourceBot =
    isNew && draft.createMode === "inherit"
      ? (bots.find((candidate) => candidate.id === draft.inheritFromBotId) ?? bots[0] ?? null)
      : null;
  const trimmedName = draft.name.trim();
  const trimmedPurpose = draft.purpose.trim();
  const ready = trimmedName.length > 0 && model !== null;

  const modelOption =
    model === null
      ? undefined
      : buildModelOptions(config, model, undefined, settingsProject?.id ?? null).find(
          (option) =>
            option.selection.instanceId === model.instanceId &&
            option.selection.model === model.model,
        );
  const modelLabel = model === null ? gt`No models available` : (modelOption?.label ?? model.model);
  // エフォートなど、選択式のオプションの現在値。
  const optionLabels = resolveProviderOptionDescriptors({
    capabilities: modelOption?.capabilities,
    selections: model?.options,
  }).flatMap((descriptor) =>
    descriptor.type === "select" ? (getProviderOptionCurrentLabel(descriptor, model) ?? []) : [],
  );
  const modeChoice = RUNTIME_MODE_CHOICES.find((choice) => choice.mode === runtimeMode);
  const advancedSummary =
    inheritSourceBot !== null
      ? gt`Defaults from ${{ name: inheritSourceBot.name }}`
      : (workProject?.title ?? gt`Only its own folder`);

  usePreventRemove(hasChanges, ({ data }) => {
    // The save has landed and the draft is cleared; the render that lifts this guard comes after.
    if (saved.current) {
      navigation.dispatch(data.action);
      return;
    }
    if (saving) return;
    Dialog.alert(gt`Discard changes?`, gt`Your unsaved changes will be lost.`, [
      { text: gt`Keep editing`, style: "cancel" },
      {
        text: gt`Discard changes`,
        style: "destructive",
        onPress: () => {
          clearBotDraft();
          navigation.dispatch(data.action);
        },
      },
    ]);
  });

  const submit = async () => {
    if (!ready || saving || model === null) return;
    setSaving(true);
    const template =
      isNew && draft.createMode === "template"
        ? allTemplates.find((candidate) => candidate.id === draft.templateId)
        : undefined;
    const purpose = trimmedPurpose.length === 0 ? null : trimmedPurpose;
    const inheritFrom: BotInheritanceOptions | undefined =
      inheritSourceBot !== null && (draft.inheritSkills || draft.inheritMemory || draft.inheritSoul)
        ? {
            sourceBotId: inheritSourceBot.id,
            soul: draft.inheritSoul,
            memory: draft.inheritMemory,
            skills: draft.inheritSkills,
          }
        : undefined;
    const result =
      bot !== null
        ? await upsertBot({
            environmentId,
            input: {
              id: bot.id,
              name: trimmedName,
              purpose,
              enabled: bot.enabled,
              modelSelection: model,
              runtimeMode,
            },
          })
        : await createBot({
            environmentId,
            input: {
              name: trimmedName,
              ...(purpose === null ? {} : { purpose }),
              modelSelection: model,
              runtimeMode,
              ...(inheritFrom === undefined ? {} : { inheritFrom }),
              ...(template === undefined || inheritFrom?.soul === true
                ? {}
                : {
                    soul: templateSoul(template, { name: trimmedName, purpose }, resolve, locale),
                  }),
              folders:
                workProject === null
                  ? []
                  : [{ path: workProject.workspaceRoot, name: workProject.title }],
            },
          });
    const title = bot !== null ? gt`Could not save the bot` : gt`Could not create the bot`;
    if (actions.failure(title, result)) {
      setSaving(false);
      return;
    }
    if (bot === null && result._tag === "Success" && draft.iconDraft !== null) {
      const createdBot = result.value.bot;
      if (draft.iconDraft.kind === "override") {
        await actions.setIcon(createdBot, draft.iconDraft.icon);
      } else {
        await actions.uploadIcon(createdBot, {
          filename: draft.iconDraft.filename,
          contentBase64: draft.iconDraft.contentBase64,
        });
      }
    }
    setSaving(false);
    saved.current = true;
    clearBotDraft();
    navigation.goBack();
    if (bot === null && result._tag === "Success")
      actions.openThread(result.value.bot.homeThreadId);
  };

  return (
    <SettingsScreen title={title} guardBack={hasChanges}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-5 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {isNew ? (
          <View className="gap-3">
            <ExternalBotChoices environmentId={environmentId} onAdded={() => navigation.goBack()} />
            <View className="flex-row gap-1 rounded-xl border border-border-subtle bg-surface-secondary p-1">
              {(
                [
                  { id: "blank" as const, label: gt`From scratch` },
                  { id: "template" as const, label: gt`Template` },
                  ...(bots.length > 0
                    ? [{ id: "inherit" as const, label: gt`Inherit from bot` }]
                    : []),
                ] satisfies ReadonlyArray<{ readonly id: BotCreateMode; readonly label: string }>
              ).map((tab) => {
                const active = draft.createMode === tab.id;
                return (
                  <Pressable
                    key={tab.id}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                    disabled={saving}
                    onPress={() =>
                      updateBotDraft((current) => ({
                        ...current,
                        createMode: tab.id,
                        inheritFromBotId:
                          tab.id === "inherit"
                            ? (current.inheritFromBotId ?? bots[0]?.id ?? null)
                            : current.inheritFromBotId,
                      }))
                    }
                    className={
                      active
                        ? "flex-1 items-center justify-center rounded-lg bg-surface-primary px-2 py-2"
                        : "flex-1 items-center justify-center rounded-lg px-2 py-2 active:opacity-70"
                    }
                  >
                    <Text
                      className={
                        active
                          ? "text-xs font-semibold text-foreground"
                          : "text-xs font-medium text-foreground-muted"
                      }
                      numberOfLines={1}
                    >
                      {tab.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {draft.createMode === "template" ? (
              <SettingsSection>
                <SelectRow
                  label={gt`Template`}
                  value={(() => {
                    const selected = allTemplates.find(
                      (template) => template.id === draft.templateId,
                    );
                    return selected === undefined ? gt`Choose a template` : templateLabel(selected);
                  })()}
                  actions={[
                    { id: BLANK, title: gt`Choose a template` },
                    ...allTemplates.map((template) => ({
                      id: template.id,
                      title: templateLabel(template),
                    })),
                  ]}
                  onSelect={(id) => {
                    const template = allTemplates.find((candidate) => candidate.id === id);
                    updateBotDraft((current) =>
                      template === undefined
                        ? { ...current, templateId: null }
                        : {
                            ...current,
                            templateId: template.id,
                            name: templateLabel(template),
                            purpose: templatePurpose(template),
                          },
                    );
                  }}
                />
              </SettingsSection>
            ) : null}

            {draft.createMode === "inherit" && bots.length > 0 ? (
              <SettingsSection
                footer={
                  !draft.inheritSkills && !draft.inheritMemory && !draft.inheritSoul
                    ? gt`Turn on at least one item to copy from this bot.`
                    : undefined
                }
              >
                <View className="gap-3 p-4">
                  <View className="gap-2">
                    {bots.map((candidate) => {
                      const selected = inheritSourceBot?.id === candidate.id;
                      return (
                        <Pressable
                          key={candidate.id}
                          accessibilityRole="radio"
                          accessibilityState={{ checked: selected }}
                          disabled={saving}
                          onPress={() =>
                            updateBotDraft((current) => ({
                              ...current,
                              inheritFromBotId: candidate.id,
                            }))
                          }
                          className={
                            selected
                              ? "flex-row items-center gap-3 rounded-xl border border-primary bg-primary/10 px-3 py-2.5"
                              : "flex-row items-center gap-3 rounded-xl border border-border-subtle bg-surface-primary px-3 py-2.5 active:opacity-70"
                          }
                        >
                          <View className="size-8 items-center justify-center rounded-lg border border-border-subtle bg-surface-secondary">
                            <MobileBotIcon
                              botId={candidate.id}
                              environmentId={environmentId}
                              projectId={candidate.projectId}
                              botName={candidate.name}
                              size={18}
                            />
                          </View>
                          <View className="min-w-0 flex-1">
                            <Text
                              className="text-sm font-semibold text-foreground"
                              numberOfLines={1}
                            >
                              {candidate.name}
                            </Text>
                            <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                              {candidate.modelSelection.model}
                            </Text>
                          </View>
                          {selected ? (
                            <SymbolView
                              name="checkmark"
                              size={14}
                              tintColorClassName="accent-primary"
                              type="monochrome"
                            />
                          ) : null}
                        </Pressable>
                      );
                    })}
                  </View>

                  <View className="gap-2">
                    <Text className="text-xs font-medium text-foreground-muted">
                      {gt`What to copy`}
                    </Text>
                    <View className="flex-row flex-wrap gap-2">
                      {(
                        [
                          {
                            key: "skills" as const,
                            label: gt`Skills`,
                            checked: draft.inheritSkills,
                            toggle: () =>
                              updateBotDraft((current) => ({
                                ...current,
                                inheritSkills: !current.inheritSkills,
                              })),
                          },
                          {
                            key: "memory" as const,
                            label: gt`Memory`,
                            checked: draft.inheritMemory,
                            toggle: () =>
                              updateBotDraft((current) => ({
                                ...current,
                                inheritMemory: !current.inheritMemory,
                              })),
                          },
                          {
                            key: "soul" as const,
                            label: gt`Personality`,
                            checked: draft.inheritSoul,
                            toggle: () =>
                              updateBotDraft((current) => ({
                                ...current,
                                inheritSoul: !current.inheritSoul,
                              })),
                          },
                        ] as const
                      ).map((chip) => (
                        <Pressable
                          key={chip.key}
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: chip.checked }}
                          disabled={saving}
                          onPress={chip.toggle}
                          className={
                            chip.checked
                              ? "flex-row items-center gap-1.5 rounded-full border border-primary bg-primary/15 px-3 py-1.5"
                              : "flex-row items-center gap-1.5 rounded-full border border-border-subtle bg-surface-primary px-3 py-1.5 active:opacity-70"
                          }
                        >
                          <SymbolView
                            name={chip.checked ? "checkmark" : "plus"}
                            size={11}
                            tintColorClassName={
                              chip.checked ? "accent-primary" : "accent-foreground-muted"
                            }
                            type="monochrome"
                          />
                          <Text
                            className={
                              chip.checked
                                ? "text-xs font-semibold text-primary"
                                : "text-xs font-medium text-foreground-muted"
                            }
                          >
                            {chip.label}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                </View>
              </SettingsSection>
            ) : null}
          </View>
        ) : null}

        <SettingsSection>
          <FormField
            label={gt`Name`}
            value={draft.name}
            placeholder={gt`Release helper`}
            disabled={saving}
            onChange={(name) => updateBotDraft((current) => ({ ...current, name }))}
          />
          <FormField
            label={gt`What it is for`}
            value={draft.purpose}
            placeholder={gt`Checks open pull requests every morning and reports what is stuck.`}
            disabled={saving}
            borderTop
            onChange={(purpose) => updateBotDraft((current) => ({ ...current, purpose }))}
          />
        </SettingsSection>

        {isNew ? (
          <BotDraftIconPickerSection
            draftIcon={draft.iconDraft}
            fallbackBotId={draft.name.trim() || "bot"}
            disabled={saving}
            onChange={(iconDraft) => updateBotDraft((current) => ({ ...current, iconDraft }))}
          />
        ) : null}

        <SettingsSection
          footer={[
            gt`New conversations with this bot start on this model.`,
            modeChoice === undefined ? "" : resolve(modeChoice.description),
            isNew
              ? ""
              : gt`This applies to new conversations. A conversation already open keeps its own setting.`,
          ]
            .filter((line) => line.length > 0)
            .join(" ")}
        >
          <PickerRow
            label={gt`Model and permissions`}
            value={[
              modelLabel,
              ...optionLabels,
              modeChoice === undefined ? runtimeMode : resolve(modeChoice.label),
            ].join(" · ")}
            disabled={saving}
            onPress={() => navigation.navigate("SettingsBotModel")}
          />
        </SettingsSection>

        {isNew ? (
          <SettingsSection>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: advancedOpen }}
              disabled={saving}
              onPress={() => setAdvancedOpen((current) => !current)}
              className="min-h-[48px] flex-row items-center gap-3 px-4 py-3 active:opacity-70"
            >
              <View className="min-w-0 flex-1 gap-0.5">
                <Text textRole="body" className="text-foreground">
                  {gt`Advanced settings`}
                </Text>
                <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                  {advancedSummary}
                </Text>
              </View>
              <SymbolView
                name={advancedOpen ? "chevron.down" : "chevron.right"}
                size={13}
                tintColorClassName="accent-foreground-muted"
                type="monochrome"
              />
            </Pressable>
          </SettingsSection>
        ) : null}

        {isNew && advancedOpen ? (
          <SettingsSection
            footer={
              workProject === null
                ? undefined
                : gt`The bot can read and change this project's folder. Add or remove folders later under Settings, Projects.`
            }
          >
            <SelectRow
              label={gt`Works in`}
              value={workProject?.title ?? gt`Only its own folder`}
              actions={[
                { id: OWN_FOLDER, title: gt`Only its own folder` },
                ...workProjects.map((project) => ({ id: project.id, title: project.title })),
              ]}
              onSelect={(id) =>
                updateBotDraft((current) => ({
                  ...current,
                  folderProjectId: id === OWN_FOLDER ? null : (id as ProjectId),
                }))
              }
            />
          </SettingsSection>
        ) : null}

        <View>
          <Button
            tone="primary"
            fullWidth
            loading={saving}
            disabled={!actions.canOperate || !ready}
            label={isNew ? gt`Create bot` : gt`Save`}
            onPress={() => void submit()}
          />
        </View>
      </ScrollView>
    </SettingsScreen>
  );
}

/** The model and permission picker the form opens, on the same sheet a thread's settings use. */
export function BotModelRouteScreen() {
  const navigation = useNavigation();
  const session = useAtomValue(botDraftSessionAtom);
  const draft = session?.current ?? null;
  const { config, settingsProject, model, runtimeMode } = useBotDraftDefaults(
    draft?.environmentId ?? null,
    draft,
  );
  const projectId = settingsProject?.id ?? null;
  const models = useMemo(
    () => buildModelOptions(config, model, undefined, projectId),
    [config, model, projectId],
  );
  const providerGroups = useMemo(() => groupByProvider(models), [models]);
  if (draft === null) return <MissingDraft />;

  return (
    <ThreadSettingsPickerScreen
      environmentId={draft.environmentId}
      projectId={projectId}
      cwd={null}
      providerGroups={providerGroups}
      selectedModel={model}
      prompt=""
      onPromptChange={() => {}}
      onSelectModel={(option) =>
        updateBotDraft((current) => ({
          ...current,
          modelSelection: option.selection,
          optionSelection: null,
        }))
      }
      onUpdateOptionSelections={(options) =>
        updateBotDraft((current) =>
          model === null ? current : { ...current, optionSelection: { ...model, options } },
        )
      }
      runtimeMode={runtimeMode}
      onUpdateRuntimeMode={(next) =>
        updateBotDraft((current) => ({ ...current, runtimeMode: next }))
      }
      onClose={() => navigation.goBack()}
    />
  );
}
