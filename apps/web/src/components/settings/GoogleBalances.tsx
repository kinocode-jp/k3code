import {
  antigravityDriver,
  createAntigravityAccount,
  nextAntigravityName,
} from "@t3tools/client-runtime/antigravity-accounts";
import { randomUUID } from "../../lib/utils";
import { geminiChatMutation, geminiDriver, geminiId } from "@t3tools/client-runtime/gemini-chat";
import { useEnvironment } from "../../state/environments";
import {
  ProviderSetupActions,
  configuredBinaryPath,
  readAntigravityAuthMethod,
} from "./ProviderSetupSection";
import { ProviderAuthenticationSection } from "./ProviderAuthenticationSection";
import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import {
  AuthProvidersManageScope,
  type ProviderInstanceId,
  isManagedSettingPath,
  isManagedDriverAllowed,
  type EnvironmentId,
  type GoogleWorkspaceOperation,
  type GoogleWorkspaceService,
  type GoogleUsageRequest,
  type GoogleUsageResult,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useEnvironmentScope } from "../../state/session";
import { LimitWindows } from "../usage/UsageLimits";
import { RedactedSensitiveText } from "./RedactedSensitiveText";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Checkbox } from "../ui/checkbox";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Spinner } from "../ui/spinner";
import { SettingsSection } from "./settingsLayout";

type Service = Extract<GoogleUsageResult, { kind: "services" }>["services"][number];
type Run = (input: GoogleUsageRequest, signal: AbortSignal) => Promise<GoogleUsageResult>;

function useGoogleRequest(run: Run, initial?: GoogleUsageRequest) {
  const [result, setResult] = useState<GoogleUsageResult>();
  const [pending, setPending] = useState(false);
  const [checked, setChecked] = useState<number>();
  const active = useRef<AbortController | null>(null);
  const request = async (input: GoogleUsageRequest) => {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    const next = await run(input, controller.signal);
    if (controller.signal.aborted) return;
    setResult(next);
    setChecked(Date.now());
    setPending(false);
    return next;
  };
  const start = useEffectEvent(() => {
    if (initial) void request(initial);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 対象ホストとプロジェクトの表示中だけ読み取り要求を保持する。
  useEffect(() => {
    let mounted = true;
    queueMicrotask(() => {
      if (mounted) start();
    });
    return () => {
      mounted = false;
      active.current?.abort();
    };
  }, []);
  // 中断はホストにも伝わり、サインインの待ち受けを閉じる。
  const cancel = () => {
    active.current?.abort();
    setPending(false);
  };
  return { request, cancel, pending, result, checked };
}
function Status({ state }: { state: ReturnType<typeof useGoogleRequest> }) {
  const gt = useGT();
  if (state.pending) return <Spinner size="sm" />;
  if (state.result?.kind !== "error")
    return state.checked ? (
      <span className="text-xs text-muted-foreground">
        {new Date(state.checked).toLocaleString()}
      </span>
    ) : null;
  const messages = {
    auth: gt`Sign in on the host to retrieve usage.`,
    permission: gt`Your Google account needs permission for this project or billing account.`,
    billing: gt`No active billing account was found for this project.`,
    browser: gt`Install Chrome or Edge on the host and close any other billing sign-in window.`,
    unavailable: gt`No verified balance was returned. Sign in again or retry later.`,
    missing: gt`Google sign-in is unavailable on this host. Update K3 Code or contact the host administrator.`,
    invalid: gt`Google sign-in is unavailable on this host. Update K3 Code or contact the host administrator.`,
    failed: gt`Request failed. Refresh the list and check permissions and dependent services.`,
    busy: gt`A billing check is already running on this host.`,
  };
  return (
    <span role="alert" className="text-xs text-destructive">
      {messages[state.result.reason]}
    </span>
  );
}

function Balances({
  state,
  cloud,
}: {
  state: ReturnType<typeof useGoogleRequest>;
  cloud: boolean;
}) {
  const gt = useGT();
  const data = state.result;
  if (data?.kind !== "balances") return null;
  return (
    <div className="grid gap-2 text-xs">
      {data.account && <span className="text-muted-foreground">{data.account}</span>}
      {data.rows.length === 0 && gt`No active limits reported`}
      {data.rows.map((row) => (
        <div
          key={JSON.stringify(row)}
          className="grid gap-1 rounded-lg bg-muted/50 p-3 wrap-anywhere"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{row.label}</span>
            <strong className="text-base tabular-nums">{row.remaining}</strong>
          </div>
          {row.status && <span>{row.status}</span>}
          {row.until && (
            <span>
              {cloud ? gt`Expires at` : gt`Resets at`} · {row.until}
            </span>
          )}
          {row.scope && <span>{row.scope}</span>}
        </div>
      ))}
    </div>
  );
}

function CreditUsage({ project, run }: { project: string; run: Run }) {
  const gt = useGT();
  const credits = useGoogleRequest(run, { action: "credits", project });
  const [connecting, setConnecting] = useState(false);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <strong>{gt`Cloud credits`}</strong>
        <Status state={credits} />
        <Button
          size="sm"
          variant="outline"
          disabled={credits.pending}
          onClick={() => credits.request({ action: "credits", project })}
        >{gt`Refresh`}</Button>
        <Button
          size="sm"
          variant="outline"
          disabled={credits.pending}
          onClick={async () => {
            setConnecting(true);
            await credits.request({ action: "connectCredits", project });
            setConnecting(false);
          }}
        >{gt`Connect billing`}</Button>
        {connecting && credits.pending && (
          <Button size="sm" variant="ghost" onClick={credits.cancel}>{gt`Cancel`}</Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{gt`Sign in once in the dedicated host browser. Only the credit table for the selected project's billing account is read. Usage outside its scope may cost extra.`}</p>
      <Balances state={credits} cloud />
    </>
  );
}

function ProjectUsage({
  project,
  run,
  setChanging,
  refreshing,
}: {
  refreshing: boolean;
  project: string;
  run: Run;
  setChanging: (changing: boolean) => void;
}) {
  const gt = useGT();

  const enabled = useGoogleRequest(run, { action: "services", project });
  const catalog = useGoogleRequest(run);
  const mutation = useGoogleRequest(run);
  const [search, setSearch] = useState("");
  const [confirm, setConfirm] = useState<{ service: Service; action: "enable" | "disable" } | null>(
    null,
  );
  const active = enabled.result?.kind === "services" ? enabled.result.services : null;
  const names = new Set(active?.map((item) => item.name));
  const all = catalog.result?.kind === "services" ? catalog.result.services : [];
  const query = search.trim().toLowerCase();
  const filtered = [...(active ?? []), ...all.filter((item) => !names.has(item.name))].filter(
    (item) => (item.name + " " + item.title).toLowerCase().includes(query),
  );
  const locked = refreshing || enabled.pending || mutation.pending;
  async function apply() {
    if (locked || !confirm) return;
    const { action, service } = confirm;
    setConfirm(null);
    setChanging(true);
    await mutation
      .request({ action, project, service: service.name })
      .then((reply) => (reply ? enabled.request({ action: "services", project }) : undefined))
      .finally(() => setChanging(false));
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
        <strong>{gt`Manage APIs`}</strong>
        <Status state={enabled} />
        <Button
          size="sm"
          variant="outline"
          disabled={locked}
          onClick={() => {
            setConfirm(null);
            void enabled.request({ action: "services", project });
          }}
        >{gt`Refresh`}</Button>
        <Button
          size="sm"
          disabled={catalog.pending || locked || !active}
          variant="outline"
          onClick={() => catalog.request({ action: "catalog", project })}
        >{gt`Load API library`}</Button>
        {catalog.result?.kind !== "services" && <Status state={catalog} />}
      </div>
      {mutation.result?.kind !== "done" && <Status state={mutation} />}
      {active && (
        <>
          <Input
            type="search"
            aria-label={gt`Search APIs`}
            placeholder={all.length ? gt`Search APIs` : gt`Search enabled APIs`}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {confirm && (
            <div role="alert" className="grid gap-2 rounded-lg bg-muted/60 p-3">
              <strong className="wrap-anywhere">
                {project} · {confirm.service.name}
              </strong>
              <span>
                {confirm.action === "enable"
                  ? gt`Using this API may incur charges. Enable it for this project?`
                  : gt`Disabling this API may interrupt applications. Other resources may still incur charges.`}
              </span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  disabled={locked}
                  variant={confirm.action === "disable" ? "destructive" : "default"}
                  onClick={apply}
                >
                  {confirm.action === "enable" ? gt`Confirm enable` : gt`Confirm disable`}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setConfirm(null)}
                >{gt`Cancel`}</Button>
              </div>
            </div>
          )}
          <div className="max-h-80 overflow-y-auto divide-y divide-border/50">
            {!filtered.length && (
              <p className="py-3 text-xs">{gt`No matching APIs. Load the API library to find more.`}</p>
            )}
            {filtered.map((service) => {
              const on = names.has(service.name);
              return (
                <div key={service.name} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0 text-xs wrap-anywhere">
                    <div>{service.title}</div>
                    <span className="text-muted-foreground">
                      {service.name} · {on ? gt`Enabled` : gt`Off`}
                    </span>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={locked || !!confirm}
                    onClick={() => setConfirm({ service, action: on ? "disable" : "enable" })}
                  >
                    {on ? gt`Disable` : gt`Enable`}
                  </Button>
                </div>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}
function AntigravityAccounts({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const config = serverEnvironment.configValueAtom(environmentId);
  const policy = useAtomValue(config, (value) => value?.managedPolicy);
  const instances = useAtomValue(config, (value) => value?.settings.providerInstances);
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const accounts = providers?.filter((provider) => provider.driver === antigravityDriver);
  const environment = useEnvironment(environmentId);
  const canWrite = useAtomValue(
    serverEnvironment.mutateProviderInstance.permissionAtom(environmentId),
  );
  const mutate = useAtomCommand(serverEnvironment.mutateProviderInstance);
  const [name, setName] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [selected, select] = useState<ProviderInstanceId | null>(null);
  const canAdd = canManage && canWrite && !policy?.lockedSettings.includes("providerInstances");
  async function add() {
    if (!canAdd || pending || !name?.trim()) return;
    const mutation = createAntigravityAccount(name, randomUUID());
    if (isManagedSettingPath(policy, `providerInstances.${mutation.instanceId}`)) return;
    setPending(true);
    const result = await mutate({
      environmentId,
      input: { patch: {}, providerInstanceMutation: mutation },
    }).finally(() => setPending(false));
    if (result._tag === "Success") {
      select(mutation.instanceId);
      setName(null);
    }
  }
  if (
    !accounts ||
    (!accounts.length && !canManage) ||
    !isManagedDriverAllowed(policy, antigravityDriver)
  )
    return null;
  return (
    <div className="grid gap-2 px-4 py-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <a
          className="text-xs text-muted-foreground underline underline-offset-2"
          href="https://kinocode.jp/api/auth/google/manage"
          target="_blank"
          rel="noopener noreferrer"
        >
          {gt`Kinocode`} · {gt`Google accounts`}
        </a>
        {canAdd && name === null && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setName(nextAntigravityName(accounts))}
          >{gt`Add account`}</Button>
        )}
      </div>
      {canAdd && name !== null && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void add();
          }}
        >
          <label className="grid min-w-40 flex-1 gap-1">
            {gt`Account name`}
            <Input
              value={name}
              disabled={pending}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <Button type="submit" size="sm" disabled={pending || !name.trim()}>
            {pending && <Spinner />}
            {gt`Add account`}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={pending}
            onClick={() => setName(null)}
          >{gt`Cancel`}</Button>
        </form>
      )}
      {accounts.map((provider) => {
        const { driver, instanceId, displayName, enabled, auth, usageLimits } = provider;
        const inline =
          canManage && enabled && (provider.setup?.canAuthenticate || provider.setup?.canInstall);
        const instanceConfig = instances?.[instanceId]?.config;
        const signedIn = enabled && auth.status === "authenticated";
        return (
          <div key={instanceId} className="grid min-w-0 gap-2 rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">
                {displayName && !displayName.includes("@") ? displayName : instanceId}
              </span>
              {accounts.some(
                (other) => other.instanceId !== instanceId && other.displayName === displayName,
              ) &&
                displayName &&
                !displayName.includes("@") &&
                displayName !== instanceId && (
                  <span className="text-xs text-muted-foreground">{instanceId}</span>
                )}
              {signedIn && auth.email && (
                <RedactedSensitiveText
                  key={auth.email}
                  value={auth.email}
                  ariaLabel={gt`Toggle account email visibility`}
                  revealTooltip={gt`Click to reveal email`}
                  hideTooltip={gt`Click to hide email`}
                  className="max-w-full truncate"
                />
              )}
              {inline && !signedIn && selected !== instanceId && (
                <Button size="sm" onClick={() => select(instanceId)}>{gt`Sign in`}</Button>
              )}
              {canManage && (
                <Button
                  size="sm"
                  variant="outline"
                  render={<Link to="/settings/providers" search={{ environmentId, instanceId }} />}
                >
                  {gt`Manage providers`}
                </Button>
              )}
            </div>
            {inline &&
              selected === instanceId &&
              !signedIn &&
              (!provider.installed ? (
                <ProviderSetupActions
                  environmentId={environmentId}
                  environmentLabel={environment?.label ?? environmentId}
                  instanceId={instanceId}
                  provider={provider}
                  binaryPath={configuredBinaryPath(instanceConfig)}
                  authMethod={readAntigravityAuthMethod(instanceConfig)}
                  enabled={enabled}
                  name="Antigravity"
                  managedRuntime
                />
              ) : (
                <ProviderAuthenticationSection
                  environmentId={environmentId}
                  environmentLabel={environment?.label ?? environmentId}
                  instanceId={instanceId}
                  provider={provider}
                  readOnly={false}
                />
              ))}
            {inline && selected === instanceId && !signedIn ? null : signedIn &&
              usageLimits?.windows.length ? (
              <LimitWindows compact driver={driver} windows={usageLimits.windows} now={now} />
            ) : (
              <span className="text-xs text-muted-foreground">
                {!enabled ? gt`Off` : signedIn ? gt`Signed in` : gt`Not connected`}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

function useGoogleRunner(environmentId: EnvironmentId) {
  const allowed = useAtomValue(serverEnvironment.googleUsage.permissionAtom(environmentId));
  const invoke = useAtomCommand(serverEnvironment.googleUsage, { reportFailure: false });
  const run: Run = async (input, signal) => {
    const reply = await invoke({ environmentId, input }, { signal });
    return reply._tag === "Success" ? reply.value : { kind: "error", reason: "failed" };
  };
  return { allowed, run };
}

function GeminiWebCard({ environmentId, run }: { environmentId: EnvironmentId; run: Run }) {
  const gt = useGT();
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const hints = providers?.filter(
    (p) =>
      p.driver === antigravityDriver &&
      p.enabled &&
      p.auth.status === "authenticated" &&
      p.auth.email,
  );
  // null = 既定で先頭の Antigravity アカウントを login_hint に使う。"" = アカウント未指定で開く。
  const [chosenEmail, setChosenEmail] = useState<string | null>(null);
  const selectedEmail = chosenEmail === null ? (hints?.[0]?.auth.email ?? "") : chosenEmail;
  const [linked, setLinked] = useLocalStorage(
    "k3code.geminiUsage." + environmentId,
    false,
    Schema.Boolean,
  );
  const geminiStatus = useGoogleRequest(run, { action: "geminiStatus" });
  const geminiInfo = geminiStatus.result?.kind === "geminiStatus" ? geminiStatus.result : null;
  const usable = geminiInfo?.configured === true;
  const gemini = useGoogleRequest(run);
  const autoCheck = useEffectEvent(() => {
    if (linked) void gemini.request({ action: "gemini" });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 専用クライアントの有無はホストの応答で分かるので、判明してから自動確認する。
  useEffect(() => {
    if (usable) autoCheck();
  }, [usable]);
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const canWrite = useAtomValue(
    serverEnvironment.mutateProviderInstance.permissionAtom(environmentId),
  );
  const mutate = useAtomCommand(serverEnvironment.mutateProviderInstance);
  const chat = useGoogleRequest(run);
  const [saving, setSaving] = useState(false);
  const accessPending = gemini.pending || geminiStatus.pending || saving;
  const connected = geminiInfo?.chat === true;
  const instances = config?.settings.providerInstances;
  const ready = connected && instances?.[geminiId]?.enabled;
  const canManage =
    canWrite &&
    config &&
    isManagedDriverAllowed(config.managedPolicy, geminiDriver) &&
    !isManagedSettingPath(config.managedPolicy, `providerInstances.${geminiId}`);
  async function configure(enabled: boolean) {
    if (!instances || !canManage || saving) return;
    const mutation = geminiChatMutation(instances, enabled);
    if (enabled && !mutation) return;
    setSaving(true);
    try {
      const result = await chat.request({
        action: enabled ? "connectGeminiChat" : "forgetGeminiChat",
      });
      if (result?.kind !== "done") return;
      if (mutation)
        await mutate({ environmentId, input: { patch: {}, providerInstanceMutation: mutation } });
      await geminiStatus.request({ action: "geminiStatus" });
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="grid gap-3 px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        {!ready && (
          <Button
            size="sm"
            disabled={!canManage || accessPending || !geminiInfo}
            onClick={() => configure(true)}
          >{gt`Sign in with Google`}</Button>
        )}
        {ready && <span role="status">{gt`Select Gemini Web in the chat model picker.`}</span>}
        {connected && (
          <Button
            size="sm"
            variant="outline"
            // 残量確認のサインインは応答を最大3分待つので、解除はその間も押せるようにする。
            disabled={!canManage || saving}
            onClick={() => configure(false)}
          >{gt`Disconnect Gemini Web`}</Button>
        )}
        {chat.pending || chat.result?.kind === "error" ? <Status state={chat} /> : null}
        {geminiStatus.result?.kind === "error" && (
          <>
            <Status state={geminiStatus} />
            <Button
              size="sm"
              variant="outline"
              disabled={accessPending}
              onClick={() => geminiStatus.request({ action: "geminiStatus" })}
            >
              {gt`Refresh`}
            </Button>
          </>
        )}
      </div>
      {(usable || geminiInfo?.signedIn) && (
        <details>
          <summary className="cursor-pointer text-sm">{gt`Quota and agent access`}</summary>
          <div className="grid gap-3 pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <Status state={gemini} />
              {usable && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={gemini.pending}
                  onClick={async () => {
                    const reply = await gemini.request({ action: "gemini" });
                    if (reply?.kind === "balances") setLinked(true);
                  }}
                >{gt`Check balance`}</Button>
              )}
              {usable && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={accessPending}
                  onClick={async () => {
                    const reply = await gemini.request({
                      action: "connectGemini",
                      ...(selectedEmail ? { email: selectedEmail } : {}),
                    });
                    if (reply?.kind === "balances") setLinked(true);
                    void geminiStatus.request({ action: "geminiStatus" });
                  }}
                >{gt`Sign in with Google`}</Button>
              )}
              {usable && linked && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setLinked(false)}
                >{gt`Stop automatic checks`}</Button>
              )}
              {geminiInfo?.signedIn && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={accessPending}
                  onClick={async () => {
                    if ((await gemini.request({ action: "forgetGemini" }))?.kind === "done") {
                      setLinked(false);
                      void geminiStatus.request({ action: "geminiStatus" });
                    }
                  }}
                >{gt`Forget Gemini session`}</Button>
              )}
            </div>
            {usable && hints && hints.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {hints.map((p) => (
                  <Button
                    key={p.instanceId}
                    size="sm"
                    disabled={gemini.pending}
                    variant={selectedEmail === p.auth.email ? "default" : "outline"}
                    onClick={() =>
                      setChosenEmail(selectedEmail === p.auth.email ? "" : (p.auth.email ?? ""))
                    }
                  >
                    {gt`Use Antigravity account`} ·{" "}
                    {p.displayName &&
                    !p.displayName.includes("@") &&
                    !providers?.some(
                      (other) =>
                        other.instanceId !== p.instanceId && other.displayName === p.displayName,
                    )
                      ? p.displayName
                      : p.instanceId}
                  </Button>
                ))}
              </div>
            )}
            {usable && (
              <p className="text-xs text-muted-foreground">{gt`Checks connect directly to Google's unofficial Gemini Web endpoint from the host. Google may restrict or suspend your account. Checking once enables automatic checks on this device.`}</p>
            )}
            {geminiInfo?.signedIn && (
              <div className="grid gap-1.5">
                <label className="flex items-center gap-2 text-xs">
                  <Checkbox
                    disabled={accessPending}
                    checked={geminiInfo.agent}
                    onCheckedChange={(on) =>
                      void geminiStatus.request({
                        action: "updateGeminiAccess",
                        agent: Boolean(on),
                        youtube: Boolean(on) && geminiInfo.youtube,
                      })
                    }
                  />
                  {gt`Allow agents on this host to use Gemini Web (ask, search, image generation)`}
                </label>
                <label className="flex items-center gap-2 text-xs">
                  <Checkbox
                    disabled={accessPending || !geminiInfo.agent}
                    checked={geminiInfo.agent && geminiInfo.youtube}
                    onCheckedChange={(on) =>
                      void geminiStatus.request({
                        action: "updateGeminiAccess",
                        agent: true,
                        youtube: Boolean(on),
                      })
                    }
                  />
                  {gt`Allow YouTube video analysis (opt-in)`}
                </label>
              </div>
            )}
            {usable && <Balances state={gemini} cloud={false} />}
          </div>
        </details>
      )}
    </div>
  );
}

export function GeminiAccountsSection({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const { allowed, run } = useGoogleRunner(environmentId);
  return (
    <>
      <SettingsSection
        title="Antigravity"
        description={gt`Manage Antigravity accounts and check usage windows on this host.`}
      >
        <AntigravityAccounts key={environmentId} environmentId={environmentId} />
      </SettingsSection>
      <SettingsSection
        title={gt`Gemini Web`}
        description={gt`Sign in with Google on the host to let K3 Code send chat and tool results to Gemini Web. Pi runs local tools. Unofficial access may put your account at risk.`}
      >
        {allowed ? (
          <GeminiWebCard key={environmentId} environmentId={environmentId} run={run} />
        ) : (
          <p className="px-4 py-3 text-sm text-muted-foreground">{gt`This connection cannot manage Google services.`}</p>
        )}
      </SettingsSection>
    </>
  );
}

export function GoogleWorkspaceSection({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const { allowed, run } = useGoogleRunner(environmentId);
  return (
    <SettingsSection
      title={gt`Google Workspace`}
      description={gt`Connect Google Drive, Gmail, Calendar, Docs and Sheets on this host.`}
    >
      {allowed ? (
        <div className="px-4 py-3 text-sm">
          <WorkspaceAccounts key={environmentId} environmentId={environmentId} run={run} />
        </div>
      ) : (
        <p className="px-4 py-3 text-sm text-muted-foreground">{gt`This connection cannot manage Google services.`}</p>
      )}
    </SettingsSection>
  );
}

function GoogleCloudCard({ environmentId, run }: { environmentId: EnvironmentId; run: Run }) {
  const gt = useGT();
  const [savedProject, saveProject] = useLocalStorage(
    "k3code.googleProject." + environmentId,
    "",
    Schema.String,
  );
  // A selection in another tab must not unmount an in-flight API change.
  const [selected, setSelected] = useState(savedProject);
  const disconnect = useGoogleRequest(run);
  const [billingRevision, setBillingRevision] = useState(0);
  const [changing, setChanging] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const projects = useGoogleRequest(run, { action: "projects" });
  const list = projects.result?.kind === "projects" ? projects.result : null;
  const project = list?.projects.includes(selected)
    ? selected
    : list?.current || list?.projects[0] || "";
  return (
    <div className="grid gap-3 px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Status state={projects} />
        <Button
          size="sm"
          variant="outline"
          disabled={projects.pending || changing}
          onClick={() => projects.request({ action: "projects" })}
        >{gt`Refresh`}</Button>
        {projects.result?.kind === "error" && (
          <Button
            size="sm"
            variant="outline"
            disabled={projects.pending}
            onClick={async () => {
              setSigningIn(true);
              const reply = await projects.request({ action: "login" });
              setSigningIn(false);
              if (reply?.kind === "done") await projects.request({ action: "projects" });
            }}
          >{gt`Sign in on host`}</Button>
        )}
        {signingIn && projects.pending && (
          <Button size="sm" variant="ghost" onClick={projects.cancel}>{gt`Cancel`}</Button>
        )}
        <Status state={disconnect} />
        <Button
          size="sm"
          variant="ghost"
          disabled={disconnect.pending}
          onClick={async () => {
            if ((await disconnect.request({ action: "disconnect" }))?.kind === "done")
              setBillingRevision((value) => value + 1);
          }}
        >{gt`Forget billing session`}</Button>
      </div>
      {list &&
        (project ? (
          <Select
            disabled={changing || projects.pending}
            value={project}
            onValueChange={(value) => {
              if (value) {
                setSelected(value);
                saveProject(value);
              }
            }}
          >
            <SelectTrigger aria-label={gt`Cloud project`}>
              <SelectValue>{project}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {list.projects.map((id) => (
                <SelectItem key={id} value={id}>
                  {id}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        ) : (
          <span>{gt`No accessible projects`}</span>
        ))}
      {project && (
        <>
          <CreditUsage key={project + ":" + billingRevision} project={project} run={run} />
          <ProjectUsage
            refreshing={projects.pending}
            setChanging={setChanging}
            key={project}
            project={project}
            run={run}
          />
        </>
      )}
    </div>
  );
}

export function GoogleCloudSection({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const { allowed, run } = useGoogleRunner(environmentId);
  return (
    <SettingsSection
      title={gt`Google Cloud`}
      description={gt`Inspect Cloud projects, billing credits and enabled APIs on this host.`}
      headerAction={
        <a
          className="text-xs underline underline-offset-2"
          href="https://console.cloud.google.com/billing"
          target="_blank"
          rel="noopener noreferrer"
        >
          {gt`Cloud credits`}
        </a>
      }
    >
      {allowed ? (
        <GoogleCloudCard key={environmentId} environmentId={environmentId} run={run} />
      ) : (
        <p className="px-4 py-3 text-sm text-muted-foreground">{gt`This connection cannot manage Google services.`}</p>
      )}
    </SettingsSection>
  );
}
type WorkspaceAccount = Extract<GoogleUsageResult, { kind: "accounts" }>["accounts"][number];
const products = {
  drive: "Google Drive",
  gmail: "Gmail",
  calendar: "Google Calendar",
  docs: "Google Docs",
  sheets: "Google Sheets",
} as const;
const services = Object.keys(products) as GoogleWorkspaceService[];

function WorkspaceAccounts({ environmentId, run }: { environmentId: EnvironmentId; run: Run }) {
  const gt = useGT();
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const hints = providers?.filter(
    (p) =>
      p.driver === "antigravity" && p.enabled && p.auth.status === "authenticated" && p.auth.email,
  );
  const state = useGoogleRequest(run, { action: "accounts" });
  const change = useGoogleRequest(run);
  const [saved, save] = useLocalStorage("k3code.workspace." + environmentId, "", Schema.String);
  const [selected, select] = useState<GoogleWorkspaceService[]>(["drive"]);
  const [email, setEmail] = useState("");
  const [agent, setAgent] = useState(false);
  const [adding, setAdding] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const info = state.result?.kind === "accounts" ? state.result : null;
  const account = info?.accounts.find((a) => a.id === saved) ?? info?.accounts[0];
  const connect = async () => {
    setConnecting(true);
    const reply = await change.request({
      action: "connectWorkspace",
      services: selected,
      agent,
      ...(email ? { email } : {}),
    });
    setConnecting(false);
    if (reply?.kind === "accounts") {
      save(reply.accounts[0]?.id ?? "");
      setAdding(false);
      setAgent(false);
      setEmail("");
      await state.request({ action: "accounts" });
    }
  };
  const forget = async () => {
    if (
      !account ||
      !window.confirm(
        gt`Remove this account from K3 Code on this host? This stops agent access too.`,
      )
    )
      return;
    const reply = await change.request({ action: "forgetWorkspace", account: account.id });
    if (reply?.kind === "accounts") {
      save("");
      setAdding(false);
      setEmail("");
      setAgent(false);
      select(["drive"]);
      await state.request({ action: "accounts" });
    }
  };
  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Status state={state} />
        <Button
          size="sm"
          variant="ghost"
          disabled={state.pending || change.pending}
          onClick={() => void state.request({ action: "accounts" })}
        >{gt`Refresh`}</Button>
        {account && (
          <Button
            size="sm"
            variant="outline"
            disabled={change.pending}
            onClick={() => {
              setAdding(!adding);
              setEmail("");
              setAgent(false);
              select(["drive"]);
            }}
          >
            {adding ? gt`Cancel` : gt`Add account`}
          </Button>
        )}
      </div>
      {info && !info.configured && (
        <p className="text-xs text-muted-foreground">
          {gt`Google sign-in is unavailable on this host. Update K3 Code or contact the host administrator.`}
        </p>
      )}
      {account && info && (
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={account.id}
            disabled={change.pending}
            onValueChange={(v) => {
              if (v) {
                save(v);
                setAdding(false);
              }
            }}
          >
            <SelectTrigger aria-label={gt`Google accounts`}>
              <SelectValue>{account.email}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {info.accounts.map((a) => (
                <SelectItem key={a.id} value={a.id}>
                  {a.email}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          <Button
            size="sm"
            variant="outline"
            disabled={change.pending}
            onClick={() => {
              setAdding(true);
              setEmail(account.email);
              setAgent(account.agent);
              select([...account.services]);
            }}
          >{gt`Change permissions`}</Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={change.pending}
            onClick={() => void forget()}
          >{gt`Remove account`}</Button>
          <a
            className="text-xs underline"
            href={"https://one.google.com/storage?authuser=" + encodeURIComponent(account.email)}
            target="_blank"
            rel="noreferrer"
          >
            {gt`Google One`}
          </a>
        </div>
      )}
      {info && (!account || adding) && (
        <div className="grid gap-2">
          <div className="flex flex-wrap gap-2">
            {hints?.map((p) => (
              <Button
                key={p.instanceId}
                size="sm"
                disabled={change.pending}
                variant={email === p.auth.email ? "default" : "outline"}
                onClick={() => {
                  setAgent(false);
                  setEmail(email === p.auth.email ? "" : (p.auth.email ?? ""));
                }}
              >
                {gt`Use Antigravity account`} ·{" "}
                {p.displayName &&
                !p.displayName.includes("@") &&
                !hints.some(
                  (other) =>
                    other.instanceId !== p.instanceId && other.displayName === p.displayName,
                )
                  ? p.displayName
                  : p.instanceId}
              </Button>
            ))}
          </div>
          {email && <span className="text-xs">{email}</span>}
          <div className="flex flex-wrap gap-3">
            {services.map((s) => (
              <label key={s} className="flex items-center gap-1.5 text-xs">
                <Checkbox
                  disabled={change.pending}
                  checked={selected.includes(s)}
                  onCheckedChange={(on) =>
                    select(on ? [...selected, s] : selected.filter((v) => v !== s))
                  }
                />
                {products[s]}
              </label>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">{gt`Drive access covers all files. Gmail is read-only. Calendar, Docs and Sheets allow edits. Sign in on the host.`}</p>
          <label className="flex items-center gap-2 text-xs">
            <Checkbox disabled={change.pending} checked={agent} onCheckedChange={setAgent} />
            {gt`Allow agents on this host to read and change data in selected services`}
          </label>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={!info.configured || !selected.length || change.pending}
              onClick={() => void connect()}
            >
              {change.pending ? gt`Working…` : gt`Sign in with Google`}
            </Button>
            {connecting && change.pending && (
              <Button size="sm" variant="ghost" onClick={change.cancel}>{gt`Cancel`}</Button>
            )}
          </div>
        </div>
      )}
      {change.result?.kind === "error" && <Status state={change} />}
      {account && !adding && (
        <WorkspaceFiles key={JSON.stringify(account)} account={account} run={run} />
      )}
    </div>
  );
}

function WorkspaceFiles({ account, run }: { account: WorkspaceAccount; run: Run }) {
  const gt = useGT();
  const state = useGoogleRequest(run);
  const [service, setService] = useState<GoogleWorkspaceService>(account.services[0] ?? "drive");
  const [query, setQuery] = useState("");
  const [text, setText] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [opened, setOpened] = useState("");
  const data = state.result?.kind === "workspace" ? state.result : null;
  const request = (operation: GoogleWorkspaceOperation) =>
    state.request({ action: "workspace", account: account.id, operation });
  const list = async (s: GoogleWorkspaceService, q: string, page?: string) => {
    setOpened("");
    if (s === "docs" || s === "sheets") {
      if (!q) return;
      const reply = await request({ op: s === "docs" ? "document" : "spreadsheet", id: q });
      if (reply?.kind === "workspace") setOpened(q);
    } else await request({ op: s, query: q, ...(page ? { page } : {}) });
  };
  const edit = async (operation: GoogleWorkspaceOperation) => {
    if ((await request(operation))?.kind === "workspace") {
      setText("");
      await list(service, query);
    }
  };
  const file = service === "docs" || service === "sheets";
  const [oversize, setOversize] = useState(false);
  const upload = (f: File) => {
    setOversize(f.size > 1048576);
    if (f.size > 1048576) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string")
        void edit({ op: "upload", name: f.name, data: reader.result.split(",")[1] ?? "" });
    };
    reader.readAsDataURL(f);
  };
  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex flex-wrap items-center gap-1">
        {account.services.map((s) => (
          <Button
            size="sm"
            variant={s === service ? "default" : "outline"}
            key={s}
            disabled={state.pending}
            onClick={() => {
              setService(s);
              setQuery("");
              setText("");
              setOversize(false);
              void list(s, "");
            }}
          >
            {products[s]}
          </Button>
        ))}
        {account.agent && <span className="text-xs">{gt`Agent access enabled`}</span>}
      </div>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void list(service, query.trim());
        }}
      >
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={file ? gt`Document or spreadsheet ID` : gt`Search`}
        />
        <Button type="submit" variant="outline" disabled={state.pending || (file && !query.trim())}>
          {file ? gt`Open` : gt`Search`}
        </Button>
      </form>
      {service === "drive" && (
        <label className="flex flex-wrap gap-2 text-xs">
          {gt`Upload to Drive (up to 1 MiB)`}
          <input
            type="file"
            disabled={state.pending}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) upload(f);
              e.target.value = "";
            }}
          />
        </label>
      )}
      {oversize && <span role="alert">{gt`File too large`}</span>}
      {service === "calendar" && (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            placeholder={gt`Event title`}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <Input
            type="datetime-local"
            aria-label={gt`Start`}
            value={start}
            onChange={(e) => setStart(e.target.value)}
          />
          <Input
            type="datetime-local"
            aria-label={gt`End`}
            value={end}
            onChange={(e) => setEnd(e.target.value)}
          />
          <Button
            size="sm"
            disabled={state.pending || !text || !start || end <= start}
            onClick={() =>
              void edit({
                op: "event",
                text,
                start: new Date(start).toISOString(),
                end: new Date(end).toISOString(),
              })
            }
          >{gt`Add event`}</Button>
        </div>
      )}
      {state.pending || state.result?.kind === "error" ? <Status state={state} /> : null}
      {data && !state.pending && (!file || opened) && (
        <>
          {data.used && (
            <span className="text-xs">
              {gt`Google One`} · {(Number(data.used) / 1e9).toFixed(2)}{" "}
              {data.limit ? "/ " + (Number(data.limit) / 1e9).toFixed(2) : ""} {"GB"}
            </span>
          )}
          <div className="grid max-h-80 min-w-0 gap-2 overflow-auto">
            {!data.items.length && <span>{gt`No results`}</span>}
            {data.items.map((item) => (
              <div key={item.id} className="grid min-w-0 gap-1 border-t border-border py-2 text-xs">
                <strong className="break-all">{item.title}</strong>
                <span className="whitespace-pre-wrap break-all text-muted-foreground">
                  {service === "drive"
                    ? item.detail.replace("application/vnd.google-apps.", "Google ")
                    : item.detail}
                </span>
                {service === "drive" && (
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      className="underline"
                      href={
                        "https://drive.google.com/open?id=" +
                        encodeURIComponent(item.id) +
                        "&authuser=" +
                        encodeURIComponent(account.email)
                      }
                      target="_blank"
                      rel="noreferrer"
                    >{gt`Open`}</a>
                    {account.services.map((s) =>
                      (s === "docs" && item.detail === "application/vnd.google-apps.document") ||
                      (s === "sheets" &&
                        item.detail === "application/vnd.google-apps.spreadsheet") ? (
                        <Button
                          key={s}
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setQuery(item.id);
                            setService(s);
                            void list(s, item.id);
                          }}
                        >
                          {products[s]}
                        </Button>
                      ) : null,
                    )}
                    <RenameFile
                      name={item.title}
                      rename={(name) => void edit({ op: "rename", id: item.id, text: name })}
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        if (window.confirm(gt`Move this file to the trash?`))
                          void edit({ op: "trash", id: item.id });
                      }}
                    >{gt`Move to trash`}</Button>
                  </div>
                )}
                {service === "gmail" && !opened && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setOpened(item.id);
                      void request({ op: "message", id: item.id });
                    }}
                  >{gt`Read message`}</Button>
                )}
                {service === "calendar" && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      if (window.confirm(gt`Delete this event?`))
                        void edit({ op: "deleteEvent", id: item.id });
                    }}
                  >{gt`Delete event`}</Button>
                )}
              </div>
            ))}
          </div>
          {file && opened && (
            <div className="flex gap-2">
              <Input
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={
                  service === "docs" ? gt`Text to append` : gt`Row to append (tab-separated)`
                }
              />
              <Button
                size="sm"
                disabled={!text || query.trim() !== opened}
                onClick={() =>
                  void edit({
                    op: service === "docs" ? "appendDocument" : "appendSheet",
                    id: opened,
                    text,
                  })
                }
              >{gt`Append`}</Button>
            </div>
          )}
          {data.next && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => void list(service, query, data.next)}
            >{gt`Next page`}</Button>
          )}
        </>
      )}
    </div>
  );
}
function RenameFile({ name, rename }: { name: string; rename: (value: string) => void }) {
  const gt = useGT();
  const [value, setValue] = useState(name);
  const [editing, setEditing] = useState(false);
  return editing ? (
    <>
      <Input value={value} onChange={(e) => setValue(e.target.value)} />
      <Button size="sm" disabled={!value.trim()} onClick={() => rename(value)}>{gt`Save`}</Button>
      <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>{gt`Cancel`}</Button>
    </>
  ) : (
    <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>{gt`Rename`}</Button>
  );
}
