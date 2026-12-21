import { guideSettingsIndex } from "./settingsSearch";
import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  AuthProvidersManageScope,
  AuthOrchestrationOperateScope,
  type Bot,
  BOT_SOUL_PATH,
  type EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ThreadId,
  isManagedDriverAllowed,
} from "@t3tools/contracts";
import {
  K3_GUIDE_BOT_NAME,
  isSetupGuide,
  isUneditedSeedSoul,
  k3GuideBotSoul,
} from "@t3tools/shared/k3GuideBot";
import { Link } from "@tanstack/react-router";
import { T, useGT, useLocale, useMessages } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useComposerDraftStore } from "~/composerDraftStore";
import { completeOnboarding } from "~/onboarding/firstRun";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { useBotActions } from "../bots/useBotActions";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { ApiServiceDialog } from "./ApiServiceDialog";
import { API_SERVICES, readApiService } from "./apiServices";

const service = API_SERVICES.find((entry) => entry.id === "kinocode")!;
const guideName = K3_GUIDE_BOT_NAME;

interface Props {
  readonly environmentId: EnvironmentId;
  readonly apiReady: boolean;
  readonly automatic: boolean;
  readonly welcome: boolean;
  readonly onDismiss: () => void;
}

export function KinocodeSetup(props: Props) {
  const { environmentId } = props;
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const manage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const [manual, setManual] = useState(false);
  if (
    !manage ||
    !operate ||
    !config?.environment.capabilities.apiServices ||
    !isManagedDriverAllowed(config.managedPolicy, ProviderDriverKind.make("opencode"))
  )
    return null;
  const instances = config.settings.providerInstances;
  const matchingKinocodeIds = Object.entries(instances)
    .filter(([, instance]) => {
      const api = readApiService(instance.config);
      return (
        instance.driver === "opencode" && api?.id === service.id && api.baseUrl === service.baseUrl
      );
    })
    .map(([id]) => id);
  const readyKinocodeId = matchingKinocodeIds.find((id) => {
    const p = providers?.find((entry) => entry.instanceId === id);
    return p !== undefined && p.enabled && p.status === "ready" && p.models.length > 0;
  });
  const preferredInstanceId = ProviderInstanceId.make(
    readyKinocodeId ?? matchingKinocodeIds[0] ?? "api_kinocode",
  );
  if (!manual && !props.automatic)
    return (
      <Button variant="outline" size="sm" onClick={() => setManual(true)}>
        <T>Open the K3 setup bot</T>
      </Button>
    );
  return (
    <SetupRun
      {...props}
      onDismiss={() => {
        setManual(false);
        props.onDismiss();
      }}
      instanceId={preferredInstanceId}
    />
  );
}

export function KinocodeApiMissingBanner(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly bot: Bot;
}) {
  const { environmentId, threadId, bot } = props;
  const gt = useGT();
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const manage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const actions = useBotActions(environmentId);
  const [dialogOpen, setDialogOpen] = useState(false);
  const repairedKeyRef = useRef<string | null>(null);

  const isK3GuideBot =
    isSetupGuide(bot) || bot.modelSelection.instanceId === ProviderInstanceId.make("api_kinocode");

  const kinocodeInstanceIds = config
    ? Object.entries(config.settings.providerInstances)
        .filter(([, instance]) => {
          const api = readApiService(instance.config);
          return (
            instance.driver === "opencode" &&
            api?.id === service.id &&
            api.baseUrl === service.baseUrl
          );
        })
        .map(([id]) => id)
    : [];
  const readyKinocodeProvider = providers?.find(
    (entry) =>
      kinocodeInstanceIds.includes(entry.instanceId) &&
      entry.enabled &&
      entry.status === "ready" &&
      entry.models.length > 0,
  );
  const readyKinocodeModel = readyKinocodeProvider?.models[0]?.slug;
  const botPointsToBrokenKinocode =
    (bot.modelSelection.instanceId === ProviderInstanceId.make("api_kinocode") ||
      kinocodeInstanceIds.includes(bot.modelSelection.instanceId)) &&
    (bot.modelSelection.model === "default" ||
      bot.modelSelection.instanceId !== readyKinocodeProvider?.instanceId);
  const repairKey =
    isK3GuideBot &&
    operate &&
    readyKinocodeProvider !== undefined &&
    readyKinocodeModel !== undefined &&
    botPointsToBrokenKinocode
      ? `${bot.id}:${readyKinocodeProvider.instanceId}:${readyKinocodeModel}`
      : null;

  const repairBotModel = useEffectEvent(async () => {
    if (!readyKinocodeProvider || !readyKinocodeModel || !repairKey) return;
    if (repairedKeyRef.current === repairKey) return;
    repairedKeyRef.current = repairKey;
    const nextSelection = {
      instanceId: readyKinocodeProvider.instanceId,
      model: readyKinocodeModel,
    };
    await actions.update(bot, { modelSelection: nextSelection });
    const draftStore = useComposerDraftStore.getState();
    draftStore.setModelSelection({ environmentId, threadId }, nextSelection);
    if (bot.homeThreadId !== threadId) {
      draftStore.setModelSelection({ environmentId, threadId: bot.homeThreadId }, nextSelection);
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Kinocode API が復旧した直後にダミーの default モデル選択を実モデルへ一度だけ同期する。
  useEffect(() => {
    if (repairKey === null) return;
    void repairBotModel();
  }, [repairKey]);

  if (!isK3GuideBot || !config || !providers) return null;
  if (readyKinocodeProvider !== undefined) return null;

  const botProvider = providers.find((entry) => entry.instanceId === bot.modelSelection.instanceId);
  const botHasOtherReadyProvider =
    !kinocodeInstanceIds.includes(bot.modelSelection.instanceId) &&
    bot.modelSelection.instanceId !== ProviderInstanceId.make("api_kinocode") &&
    botProvider !== undefined &&
    botProvider.enabled &&
    botProvider.status === "ready" &&
    bot.modelSelection.model !== "default";
  if (botHasOtherReadyProvider) return null;

  const canAddApiService =
    manage &&
    config.environment.capabilities.apiServices &&
    isManagedDriverAllowed(config.managedPolicy, ProviderDriverKind.make("opencode"));
  const replaceInstanceId = kinocodeInstanceIds[0]
    ? ProviderInstanceId.make(kinocodeInstanceIds[0])
    : undefined;

  const brokenKinocodeProvider = providers.find(
    (entry) =>
      kinocodeInstanceIds.includes(entry.instanceId) &&
      (!entry.enabled || entry.status !== "ready" || entry.models.length === 0),
  );
  const brokenKinocodeMessage = brokenKinocodeProvider?.message?.trim() || null;

  return (
    <>
      <div
        role="alert"
        data-testid="kinocode-api-missing-banner"
        className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-foreground"
      >
        <div className="min-w-0 flex-1 space-y-0.5">
          <p>{gt`The Kinocode API could not be loaded properly.`}</p>
          {brokenKinocodeMessage ? (
            <p className="text-muted-foreground">{brokenKinocodeMessage}</p>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {canAddApiService ? (
            <Button size="xs" variant="outline" onClick={() => setDialogOpen(true)}>
              <T context="button, refetch Kinocode API key">Refetch</T>
            </Button>
          ) : null}
          <Button size="xs" variant="outline" render={<Link to="/settings/providers" />}>
            <T>Provider settings</T>
          </Button>
        </div>
      </div>
      {dialogOpen && canAddApiService ? (
        <ApiServiceDialog
          environmentId={environmentId}
          environmentLabel={config.environment.label}
          initialServiceId={service.id}
          {...(replaceInstanceId !== undefined ? { replaceInstanceId } : {})}
          onClose={() => setDialogOpen(false)}
        />
      ) : null}
    </>
  );
}

function SetupRun({
  environmentId,
  instanceId,
  apiReady,
  welcome,
  onDismiss,
}: Props & {
  readonly instanceId: ProviderInstanceId;
}) {
  const gt = useGT();
  const locale = useLocale();
  const resolve = useMessages();
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const provider = providers?.find((p) => p.instanceId === instanceId);
  const readyKinocodeModel =
    provider?.status === "ready" && provider.enabled ? provider.models[0]?.slug : undefined;
  const kinocodeSettledUnavailable =
    !apiReady ||
    (provider !== undefined &&
      (!provider.enabled ||
        provider.status === "error" ||
        ((provider.status === "ready" || (provider.status === "warning" && provider.installed)) &&
          provider.models.length === 0)));
  const fallbackProvider =
    readyKinocodeModel === undefined && kinocodeSettledUnavailable
      ? providers?.find((p) => p.status === "ready" && p.enabled && p.models.length > 0)
      : undefined;
  const targetInstanceId =
    readyKinocodeModel !== undefined ? instanceId : (fallbackProvider?.instanceId ?? instanceId);
  const model =
    readyKinocodeModel ??
    fallbackProvider?.models[0]?.slug ??
    (providers != null && kinocodeSettledUnavailable ? "default" : undefined);
  const bots = useEnvironmentQuery(serverEnvironment.botsLive({ environmentId, input: {} }));
  const guide = bots.data?.bots.find((bot) => isSetupGuide(bot) && bot.name !== "K3 Guide");
  const previousGuide = bots.data?.bots.find((bot) => isSetupGuide(bot) && bot.name === "K3 Guide");
  const actions = useBotActions(environmentId);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const started = useRef(false);
  const openGuide = useEffectEvent(async () => {
    if (!targetInstanceId || !model || started.current) return;
    started.current = true;
    setSaving(true);
    const purpose = gt`Ask me about K3 Code settings, importing from T3 Code, choosing a provider, or connecting your phone.`;
    const guideSoul = k3GuideBotSoul({
      name: guideName,
      purpose,
      locale,
      settingsIndex: guideSettingsIndex(resolve),
    });
    try {
      const existingBot = guide ?? previousGuide;
      const bot =
        existingBot ??
        (await actions.createWithoutOpening({
          name: guideName,
          purpose,
          setupGuide: true,
          soul: guideSoul,
          modelSelection: { instanceId: targetInstanceId, model },
          runtimeMode: "approval-required",
          folders: [],
        }));
      if (!bot) {
        setError(gt`Could not create the bot`);
        setSaving(false);
        return;
      }
      const needsRename = bot === previousGuide;
      const needsModelUpgrade =
        existingBot !== undefined &&
        readyKinocodeModel !== undefined &&
        bot.modelSelection.model === "default";
      if (
        (needsRename || needsModelUpgrade) &&
        !(await actions.update(bot, {
          ...(needsRename ? { name: guideName } : {}),
          ...(needsModelUpgrade
            ? { modelSelection: { instanceId, model: readyKinocodeModel } }
            : {}),
        }))
      ) {
        setError(gt`Could not finish setup`);
        setSaving(false);
        return;
      }
      if (needsModelUpgrade) {
        useComposerDraftStore
          .getState()
          .setModelSelection(
            { environmentId, threadId: bot.homeThreadId },
            { instanceId, model: readyKinocodeModel },
          );
      }
      // Upgrade an unedited default SOUL.md on an existing K3 bot without touching user edits.
      if (existingBot !== undefined) {
        const readResult = await runAtomCommand(
          appAtomRegistry,
          serverEnvironment.readBotFile,
          { environmentId, input: { id: bot.id, path: BOT_SOUL_PATH } },
          { label: "Read K3 guide soul", reportFailure: false },
        );
        if (
          readResult._tag === "Success" &&
          (!readResult.value.exists || isUneditedSeedSoul(readResult.value.contents))
        ) {
          await runAtomCommand(
            appAtomRegistry,
            serverEnvironment.writeBotFile,
            { environmentId, input: { id: bot.id, path: BOT_SOUL_PATH, contents: guideSoul } },
            { label: "Upgrade K3 guide soul", reportFailure: false },
          );
        }
      }
      if (welcome) await completeOnboarding();
      actions.openThread(bot.homeThreadId);
      toastManager.add({ type: "success", title: guideName, description: purpose, timeout: 0 });
      setSaving(false);
      onDismiss();
    } catch {
      setError(gt`Could not finish setup`);
      setSaving(false);
    }
  });
  const ready =
    providers != null && !!model && bots.data != null && !bots.error && !error && !saving;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- サーバーからモデルと既存の Bot 一覧が届いたら一度だけ開く。
  useEffect(() => {
    if (!ready) return;
    let active = true;
    queueMicrotask(() => {
      if (active) void openGuide();
    });
    return () => {
      active = false;
    };
  }, [ready]);
  const problem =
    error ??
    bots.error ??
    (provider && !model ? (provider.message ?? gt`Check the provider settings.`) : null);
  return (
    <div className="space-y-2 py-3 text-sm">
      <p role="status">{problem ?? gt`Preparing your K3 setup bot…`}</p>
      <div className="flex flex-wrap gap-2">
        {!model ? (
          <Button size="xs" variant="outline" render={<Link to="/settings/providers" />}>
            <T>Provider settings</T>
          </Button>
        ) : null}
        <Button size="xs" variant="ghost" disabled={saving} onClick={onDismiss}>
          <T>Cancel</T>
        </Button>
      </div>
    </div>
  );
}
