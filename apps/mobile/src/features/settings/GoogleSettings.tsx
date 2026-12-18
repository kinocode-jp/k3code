import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  AuthProvidersManageScope,
  ProviderDriverKind,
  ProviderInstanceId,
  isManagedDriverAllowed,
  isManagedSettingPath,
  type GoogleUsageRequest,
  type GoogleUsageResult,
  type ColabDashboard,
  type ColabRequest,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { AsyncResult } from "effect/reactivity";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListChoiceRow as Choice } from "../../components/ui/ListChoiceRow";
import { serverEnvironment } from "../../state/server";
import { useNowMinuteMs } from "../../lib/clock";
import { AccountLimits } from "../usage/UsageLimitsSection";
import { openSettingsForHost } from "./settings-navigation";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import type { SettingsTarget } from "./settings-environment-filter";

type Balances = Extract<GoogleUsageResult, { kind: "balances" }>;
type Services = Extract<GoogleUsageResult, { kind: "services" }>["services"];

export function GoogleSettings({ targets }: { readonly targets: readonly SettingsTarget[] }) {
  const gt = useGT();
  const [id, select] = useState(targets[0]?.environmentId);
  const target = targets.find((t) => t.environmentId === id);
  return (
    <>
      <SettingsSection
        title={gt`Host`}
        footer={gt`Account and API actions only affect the selected host and project. Finish signing in on that host.`}
      >
        {targets.map((t, i) => (
          <Choice
            key={t.environmentId}
            label={t.label}
            description={t.displayUrl ?? t.environmentId}
            separated={i > 0}
            selected={target === t}
            onPress={() => select(t.environmentId)}
          />
        ))}
      </SettingsSection>
      {target ? (
        <GoogleHost key={target.environmentId} target={target} />
      ) : (
        <Text className="text-foreground-muted">{gt`Select a connected host.`}</Text>
      )}
    </>
  );
}

const antigravity = ProviderDriverKind.make("antigravity");
const defaultAccount = ProviderInstanceId.make("antigravity");

function AntigravityAccounts({ target }: { readonly target: SettingsTarget }) {
  const gt = useGT();
  const navigation = useNavigation();
  const now = useNowMinuteMs();
  const { environmentId, serverConfig } = target;
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const canWrite = useAtomValue(
    serverEnvironment.mutateProviderInstance.permissionAtom(environmentId),
  );
  const mutate = useAtomCommand(serverEnvironment.mutateProviderInstance, { reportFailure: true });
  const [pending, setPending] = useState(false);
  if (!providers || !isManagedDriverAllowed(serverConfig.managedPolicy, antigravity)) return null;
  const accounts = providers.filter((p) => p.driver === antigravity);
  const open = () => openSettingsForHost(navigation, environmentId, "SettingsProviderAccounts");
  const current = serverConfig.settings.providerInstances[defaultAccount];
  const canEnable =
    canManage &&
    canWrite &&
    !accounts.some((p) => p.enabled) &&
    (!current || current.driver === antigravity) &&
    !isManagedSettingPath(serverConfig.managedPolicy, `providerInstances.${defaultAccount}`);
  async function enable() {
    setPending(true);
    try {
      const result = await mutate({
        environmentId,
        input: {
          patch: {},
          providerInstanceMutation: {
            operation: current ? "upsert" : "create",
            instanceId: defaultAccount,
            instance: { ...current, driver: antigravity, enabled: true },
          },
        },
      });
      if (result._tag === "Success") open();
    } finally {
      setPending(false);
    }
  }
  if (!accounts.length && !canEnable) return null;
  return (
    <SettingsSection title="Antigravity">
      {accounts.map(({ driver, instanceId, displayName, enabled, auth, usageLimits }, index) => {
        const name =
          displayName &&
          !displayName.includes("@") &&
          !accounts.some(
            (other) => other.instanceId !== instanceId && other.displayName === displayName,
          )
            ? displayName
            : instanceId;
        const signedIn = enabled && auth.status === "authenticated";
        return signedIn && usageLimits ? (
          <AccountLimits
            key={instanceId}
            driver={driver}
            label={name}
            instanceLabel={auth.email || name}
            detail={undefined}
            limits={usageLimits}
            now={now}
            first={index === 0}
            dense
          />
        ) : (
          <Text key={instanceId} className="border-b border-border-subtle p-4 text-foreground">
            {name} · {!enabled ? gt`Off` : signedIn ? gt`Signed in` : gt`Not signed in`}
          </Text>
        );
      })}
      {canManage && (
        <SettingsRow
          icon="person.crop.circle"
          label={canEnable ? gt`Enable Antigravity` : gt`Manage providers`}
          disabled={pending}
          onPress={() =>
            canEnable
              ? Dialog.confirm({
                  title: gt`Enable Antigravity`,
                  message: target.label,
                  confirmText: gt`Enable`,
                  onConfirm: () => void enable(),
                })
              : open()
          }
        />
      )}
    </SettingsSection>
  );
}

function GoogleHost({ target }: { readonly target: SettingsTarget }) {
  const gt = useGT();
  const { environmentId, serverConfig } = target;
  const hostName = [target.label, target.displayUrl ?? environmentId].join(" · ");
  const canGoogle = useAtomValue(serverEnvironment.googleUsage.permissionAtom(environmentId));
  const canColab = useAtomValue(serverEnvironment.colabDashboard.permissionAtom(environmentId));
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const google = useAtomCommand(serverEnvironment.googleUsage, { reportFailure: true });
  const inspect = useAtomCommand(serverEnvironment.colabDashboard, { reportFailure: true });
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: true });
  const prefs = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  const auto = AsyncResult.isSuccess(prefs) && prefs.value.autoGeminiUsage === true;
  const [busy, setBusy] = useState(false);
  const [gemini, setGemini] = useState<Balances>();
  const [credits, setCredits] = useState<Balances>();
  const [dashboard, setDashboard] = useState<ColabDashboard>();
  const [projects, setProjects] = useState<readonly string[]>([]);
  const [project, select] = useState("");
  const [enabled, setEnabled] = useState<Services>();
  const [catalog, setCatalog] = useState<Services>();
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(20);
  const config = serverConfig.settings.mcpServers["colab-gpu"];
  const choose = (id: string) => {
    if (project === id) return;
    select(id);
    setEnabled(undefined);
    setCatalog(undefined);
    setCredits(undefined);
    setQuery("");
    setLimit(20);
  };
  const messages = {
    auth: gt`Sign in on the host to retrieve usage.`,
    permission: gt`Your Google account needs permission for this project or billing account.`,
    billing: gt`No active billing account was found for this project.`,
    browser: gt`Install Chrome or Edge on the host and close any other billing sign-in window.`,
    unavailable: gt`No verified balance was returned. Sign in again or retry later.`,
    missing: gt`Install the Google Cloud CLI for Cloud, or Node.js and npm for Gemini, on the host.`,
    failed: gt`Request failed. Refresh the list and check permissions and dependent services.`,
    busy: gt`A billing check is already running on this host.`,
  };
  const run = async (input: GoogleUsageRequest) => {
    const result = await google({ environmentId, input });
    if (result._tag !== "Success") return;
    const data = result.value;
    switch (data.kind) {
      case "balances":
        if (input.action === "gemini" || input.action === "connectGemini") setGemini(data);
        else setCredits(data);
        break;
      case "projects":
        setProjects(data.projects);
        choose(data.projects.includes(project) ? project : data.current || data.projects[0] || "");
        break;
      case "services":
        if (input.action === "catalog") setCatalog(data.services);
        else setEnabled(data.services);
        break;
      case "error":
        if (input.action === "gemini" || input.action === "connectGemini") setGemini(undefined);
        if (input.action === "credits" || input.action === "connectCredits") setCredits(undefined);
        if (input.action === "services") setEnabled(undefined);
        if (input.action === "projects" || input.action === "login") {
          setProjects([]);
          choose("");
        }
        Dialog.alert(gt`Google request failed`, messages[data.reason]);
        break;
      case "done":
        if (input.action === "disconnect") setCredits(undefined);
        if (input.action === "enable" || input.action === "disable")
          await run({ action: "services", project });
        if (input.action === "login") await run({ action: "projects" });
        if (input.action === "connectGemini") await run({ action: "gemini" });
        if (input.action === "connectCredits") await run({ action: "credits", project });
    }
  };
  const colab = async (input: ColabRequest, setup = false) => {
    const reply = await inspect({ environmentId, input });
    if (reply._tag !== "Success") return;
    setDashboard(reply.value);
    if (reply.value.status === "error") Dialog.alert(gt`Google request failed`, messages.failed);
    else if (reply.value.status === "signIn") Dialog.alert(gt`Sign in to Colab`, messages.auth);
    if (setup && !config && reply.value.status !== "error")
      await update({
        environmentId,
        input: {
          patch: {
            mcpServers: { "colab-gpu": { enabled: true, transport: reply.value.transport } },
          },
        },
      });
  };
  const execute = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };
  const initial = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Refresh on opening a linked host, once permissions arrive.
  useEffect(() => {
    if (initial.current || !auto || !canGoogle || busy) return;
    initial.current = true;
    void execute(() => run({ action: "gemini" }));
  }, [auto, canGoogle, busy, execute, run]);
  const row = (label: string, fn: () => Promise<unknown>, message?: string, disabled = false) => (
    <SettingsRow
      icon="gearshape"
      label={label}
      disabled={busy || disabled}
      onPress={() =>
        message
          ? Dialog.confirm({
              title: label,
              message: hostName + "\n" + message,
              confirmText: gt`Continue`,
              onConfirm: () => void execute(fn),
            })
          : void execute(fn)
      }
    />
  );
  const balances = (data?: Balances) =>
    data ? (
      <Text className="p-4 text-foreground">
        {[
          data.account,
          ...data.rows.map((b) =>
            [b.label, b.remaining, b.scope, b.until, b.status].filter(Boolean).join(" · "),
          ),
        ].join("\n")}
      </Text>
    ) : null;
  const active = new Set(enabled?.map((s) => s.name));
  const list = (catalog ?? enabled ?? []).filter((s) =>
    (s.name + " " + s.title).toLowerCase().includes(query.toLowerCase()),
  );
  const phases = {
    running: gt`Running`,
    done: gt`Done`,
    failed: gt`Failed`,
    cancelled: gt`Cancelled`,
    stopping: gt`Stopping…`,
    unknown: gt`Unknown`,
  };
  const account = dashboard?.account;
  return (
    <>
      <AntigravityAccounts target={target} />
      {busy ? <Text className="text-foreground-muted">{gt`Loading…`}</Text> : null}
      {canColab ? (
        <SettingsSection title={gt`Colab`}>
          {account ? (
            <Text className="p-4 text-foreground">{gt`${{ balance: account.balance }} CU · ${{ rate: account.rate }} CU/h · ${{ active: account.active }} active`}</Text>
          ) : null}
          {row(gt`Refresh Colab`, () => colab({ action: "check" }))}
          {row(gt`Sign in to Colab`, () => colab({ action: "login" }))}
          {!config
            ? row(
                gt`Set up Colab GPU`,
                () => colab({ action: "check" }, true),
                gt`Enable the Colab GPU server for all projects on this host?`,
                !canManage,
              )
            : null}
          {config?.transport.type === "stdio" &&
          /(?:^|[\\/])colab-gpu\.py$/.test(config.transport.args.at(-1) ?? "") ? (
            <SettingsSwitchRow
              icon="gearshape"
              label={gt`Colab GPU`}
              value={config.enabled}
              disabled={busy || !canManage}
              onValueChange={(value) =>
                void execute(() =>
                  update({
                    environmentId,
                    input: {
                      patch: { mcpServers: { "colab-gpu": { ...config, enabled: value } } },
                    },
                  }),
                )
              }
            />
          ) : null}
          {dashboard?.jobs.map((job) => (
            <SettingsRow
              key={job.id}
              icon="gearshape"
              label={job.gpu + " · " + phases[job.phase]}
              value={job.id}
              disabled={busy || job.phase !== "running"}
              onPress={() =>
                Dialog.confirm({
                  title: gt`Stop and release GPU?`,
                  message: hostName + " · " + job.id,
                  destructive: true,
                  confirmText: gt`Stop`,
                  onConfirm: () => void execute(() => colab({ action: "stop", jobId: job.id })),
                })
              }
            />
          ))}
        </SettingsSection>
      ) : null}
      {canGoogle ? (
        <>
          <SettingsSection title={gt`Gemini Web`} footer={gt`Uses an unofficial tool on the host.`}>
            {balances(gemini)}
            {row(gt`Sign in to Gemini Web`, () => run({ action: "connectGemini" }))}
            {row(gt`Refresh usage`, () => run({ action: "gemini" }))}
            <SettingsSwitchRow
              icon="clock"
              label={gt`Refresh Gemini when opened`}
              value={auto}
              onValueChange={(value) => void save({ autoGeminiUsage: value })}
            />
          </SettingsSection>
          <SettingsSection title={gt`Google Cloud`}>
            {row(gt`Sign in to Google Cloud`, () => run({ action: "login" }))}
            {row(gt`Refresh projects`, () => run({ action: "projects" }))}
            {projects.map((id) => (
              <Choice
                key={id}
                label={id}
                selected={project === id}
                separated
                disabled={busy}
                onPress={() => choose(id)}
              />
            ))}
          </SettingsSection>
          {project ? (
            <>
              <SettingsSection
                title={gt`Cloud credits`}
                footer={gt`Check the eligible services. Credits may not cover all charges.`}
              >
                {balances(credits)}
                {row(gt`Connect billing`, () => run({ action: "connectCredits", project }))}
                {row(gt`Refresh credits`, () => run({ action: "credits", project }))}
                {row(
                  gt`Remove billing session`,
                  () => run({ action: "disconnect" }),
                  gt`Disconnect billing on this host?`,
                )}
              </SettingsSection>
              <SettingsSection title={"API · " + project}>
                {row(gt`Show enabled APIs`, () => {
                  setCatalog(undefined);
                  setQuery("");
                  return run({ action: "services", project });
                })}
                {row(gt`Load API library`, async () => {
                  await run({ action: "services", project });
                  await run({ action: "catalog", project });
                })}
                {enabled ? (
                  <SettingsRow
                    icon="gearshape"
                    label={gt`Search APIs`}
                    value={query}
                    onPress={() =>
                      Dialog.prompt({
                        title: gt`Search APIs`,
                        initialValue: query,
                        confirmText: gt`Search`,
                        onConfirm: (v) => {
                          setQuery(v.trim());
                          setLimit(20);
                        },
                      })
                    }
                  />
                ) : null}
                {enabled
                  ? list.slice(0, limit).map((service) => {
                      const on = active.has(service.name);
                      return (
                        <SettingsRow
                          key={service.name}
                          icon="gearshape"
                          label={service.title || service.name}
                          value={on ? gt`Disable API` : gt`Enable API`}
                          disabled={busy}
                          onPress={() =>
                            Dialog.confirm({
                              title: on ? gt`Disable API` : gt`Enable API`,
                              message: [
                                hostName,
                                project,
                                service.name,
                                on
                                  ? gt`Applications using this API may stop working.`
                                  : gt`Using this API may incur charges.`,
                              ].join("\n"),
                              destructive: on,
                              confirmText: gt`Apply`,
                              onConfirm: () =>
                                void execute(() =>
                                  run({
                                    action: on ? "disable" : "enable",
                                    project,
                                    service: service.name,
                                  }),
                                ),
                            })
                          }
                        />
                      );
                    })
                  : null}
                {list.length > limit ? (
                  <SettingsRow
                    icon="gearshape"
                    label={gt`Show more`}
                    onPress={() => setLimit(limit + 20)}
                  />
                ) : null}
              </SettingsSection>
            </>
          ) : null}
        </>
      ) : (
        <Text className="text-foreground-muted">{gt`Google usage is unavailable on this host.`}</Text>
      )}
    </>
  );
}
