import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { type StaticScreenProps, useNavigation, usePreventRemove } from "@react-navigation/native";
import {
  type BotId,
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
  type ModelSelection,
  type ProjectId,
  type RuntimeMode,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { buildModelOptions, groupByProvider } from "../../lib/modelOptions";
import { resolveProviderOptionDescriptors } from "../../lib/providerOptions";
import { useEnvironmentServerConfig, useProjects } from "../../state/entities";
import { mobilePreferencesAtom } from "../../state/preferences";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { FormField, PickerRow, SelectRow } from "../settings/components/SettingsFormRows";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { SettingsSection } from "../settings/components/SettingsSection";
import { scheduledTaskDefaultModel } from "../settings/scheduledTaskDraft";
import { ThreadSettingsPickerScreen } from "../threads/ThreadSettingsSheet";
import { RUNTIME_MODE_CHOICES } from "../threads/thread-settings-options";
import {
  botDraftHasChanges,
  botDraftSessionAtom,
  clearBotDraft,
  updateBotDraft,
  type BotDraft,
} from "./bot-draft-state";
import { BOT_TEMPLATES, templateSoul, type BotTemplate } from "./botTemplates";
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
  const settingsProject =
    projects.find(
      (project) =>
        project.environmentId === environmentId &&
        project.id === (bot?.projectId ?? draft?.folderProjectId),
    ) ?? null;
  const settings = config?.settings ?? DEFAULT_SERVER_SETTINGS;
  const model: ModelSelection | null =
    draft?.modelSelection ??
    bot?.modelSelection ??
    scheduledTaskDefaultModel(config, settingsProject);
  const runtimeMode: RuntimeMode =
    draft?.runtimeMode ??
    bot?.runtimeMode ??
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
  const trimmedName = draft.name.trim();
  const trimmedPurpose = draft.purpose.trim();
  const ready = trimmedName.length > 0 && model !== null;

  const modelLabel =
    model === null
      ? gt`No models available`
      : (buildModelOptions(config, model, undefined, settingsProject?.id ?? null).find(
          (option) =>
            option.selection.instanceId === model.instanceId &&
            option.selection.model === model.model,
        )?.label ?? model.model);
  const modeChoice = RUNTIME_MODE_CHOICES.find((choice) => choice.mode === runtimeMode);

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
    const template = allTemplates.find((candidate) => candidate.id === draft.templateId);
    const purpose = trimmedPurpose.length === 0 ? null : trimmedPurpose;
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
              ...(template === undefined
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
    setSaving(false);
    const title = bot !== null ? gt`Could not save the bot` : gt`Could not create the bot`;
    if (actions.failure(title, result)) return;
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
          <SettingsSection
            footer={gt`A bot has a home folder of its own, where it keeps who it is and what it remembers. Every conversation with it starts there.`}
          >
            <SelectRow
              label={gt`Start from`}
              value={(() => {
                const selected = allTemplates.find((template) => template.id === draft.templateId);
                return selected === undefined ? gt`Create new` : templateLabel(selected);
              })()}
              actions={[
                { id: BLANK, title: gt`Create new` },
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
            value={`${modelLabel} · ${modeChoice === undefined ? runtimeMode : resolve(modeChoice.label)}`}
            disabled={saving}
            onPress={() => navigation.navigate("SettingsBotModel")}
          />
        </SettingsSection>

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
  const selectedOption = models.find(
    (option) =>
      option.selection.instanceId === model?.instanceId && option.selection.model === model.model,
  );
  const optionDescriptors = useMemo(
    () =>
      resolveProviderOptionDescriptors({
        capabilities: selectedOption?.capabilities,
        selections: model?.options,
      }),
    [selectedOption?.capabilities, model?.options],
  );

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
        updateBotDraft((current) => ({ ...current, modelSelection: option.selection }))
      }
      optionDescriptors={optionDescriptors}
      onUpdateOptionSelections={(options) =>
        updateBotDraft((current) =>
          model === null ? current : { ...current, modelSelection: { ...model, options } },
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
