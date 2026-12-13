import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  AuthProvidersManageScope,
  AuthOrchestrationOperateScope,
  BOT_SOUL_PATH,
  type EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  isManagedDriverAllowed,
} from "@t3tools/contracts";
import { K3_GUIDE_BOT_NAME, isUneditedSeedSoul, k3GuideBotSoul } from "@t3tools/shared/k3GuideBot";
import { Link } from "@tanstack/react-router";
import { T, useGT, useLocale } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { completeOnboarding } from "~/onboarding/firstRun";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { useBotActions } from "../bots/useBotActions";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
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
  const manage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const gt = useGT();
  const [manual, setManual] = useState(false);
  if (
    !manage ||
    !operate ||
    !config?.environment.capabilities.apiServices ||
    !isManagedDriverAllowed(config.managedPolicy, ProviderDriverKind.make("opencode"))
  )
    return null;
  const instances = config.settings.providerInstances;
  const existing = Object.entries(instances).find(([, instance]) => {
    const api = readApiService(instance.config);
    return (
      instance.driver === "opencode" && api?.id === service.id && api.baseUrl === service.baseUrl
    );
  });
  if (!existing && (!props.apiReady || !props.automatic))
    return (
      <div className="flex flex-wrap items-center gap-2 py-2 text-sm">
        {props.automatic ? <p role="alert">{gt`Could not save the API service.`}</p> : null}
        <Button size="xs" variant="outline" render={<Link to="/settings/providers" />}>
          <T>Provider settings</T>
        </Button>
      </div>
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
      instanceId={ProviderInstanceId.make(existing?.[0] ?? "api_kinocode")}
    />
  );
}

function SetupRun({
  environmentId,
  instanceId,
  welcome,
  onDismiss,
}: Props & {
  readonly instanceId: ProviderInstanceId;
}) {
  const gt = useGT();
  const locale = useLocale();
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const provider = providers?.find((p) => p.instanceId === instanceId);
  const model =
    provider?.status === "ready" && provider.enabled ? provider.models[0]?.slug : undefined;
  const bots = useEnvironmentQuery(serverEnvironment.botsLive({ environmentId, input: {} }));
  const guide = bots.data?.bots.find(
    (bot) => bot.name === guideName && bot.modelSelection.instanceId === instanceId,
  );
  const previousGuide = bots.data?.bots.find(
    (bot) => bot.name === "K3 Guide" && bot.modelSelection.instanceId === instanceId,
  );
  const actions = useBotActions(environmentId);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const started = useRef(false);
  const openGuide = useEffectEvent(async () => {
    if (!instanceId || !model || started.current) return;
    started.current = true;
    setSaving(true);
    const purpose = gt`Ask me about K3 Code settings, importing from T3 Code, choosing a provider, or connecting your phone.`;
    const guideSoul = k3GuideBotSoul({ name: guideName, purpose, locale });
    try {
      const existingBot = guide ?? previousGuide;
      const bot =
        existingBot ??
        (await actions.createWithoutOpening({
          name: guideName,
          purpose,
          soul: guideSoul,
          modelSelection: { instanceId, model },
          runtimeMode: "approval-required",
          folders: [],
        }));
      if (!bot) {
        setError(gt`Could not create the bot`);
        setSaving(false);
        return;
      }
      if (bot === previousGuide && !(await actions.update(bot, { name: guideName }))) {
        setError(gt`Could not finish setup`);
        setSaving(false);
        return;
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
  const ready = !!model && bots.data !== null && !bots.error && !error && !saving;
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
