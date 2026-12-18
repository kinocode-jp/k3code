import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import {
  AuthProvidersManageScope,
  ProviderDriverKind,
  ProviderInstanceId,
  isManagedDriverAllowed,
  type EnvironmentId,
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
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Spinner } from "../ui/spinner";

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
  return { request, pending, result, checked };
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
    missing: gt`Install the Google Cloud CLI for Cloud, or Node.js and npm for Gemini, on the host.`,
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
          onClick={() => credits.request({ action: "connectCredits", project })}
        >{gt`Connect billing`}</Button>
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
    try {
      const reply = await mutation.request({ action, project, service: service.name });
      if (reply) await enabled.request({ action: "services", project });
    } finally {
      setChanging(false);
    }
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
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const accounts = providers?.filter((provider) => provider.driver === "antigravity");
  if (
    !accounts ||
    (!accounts.length && !canManage) ||
    !isManagedDriverAllowed(policy, ProviderDriverKind.make("antigravity"))
  )
    return null;
  return (
    <div className="grid gap-2 border-b border-border pb-3">
      <strong>Antigravity</strong>
      {accounts.map(({ driver, instanceId, displayName, enabled, auth, usageLimits }) => {
        const signedIn = enabled && auth.status === "authenticated";
        return (
          <div key={instanceId} className="grid min-w-0 gap-2 rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">
                {displayName && !displayName.includes("@") ? displayName : instanceId}
              </span>
              {accounts.length > 1 &&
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
              {canManage && (
                <Button
                  size="sm"
                  variant="outline"
                  render={<Link to="/settings/providers" search={{ environmentId, instanceId }} />}
                >
                  {!enabled ? gt`Add provider` : signedIn ? gt`Manage providers` : gt`Sign in`}
                </Button>
              )}
            </div>
            {signedIn && usageLimits?.windows.length ? (
              <LimitWindows compact driver={driver} windows={usageLimits.windows} now={now} />
            ) : (
              <span className="text-xs text-muted-foreground">
                {!enabled ? gt`Off` : signedIn ? gt`Signed in` : gt`Not connected`}
              </span>
            )}
          </div>
        );
      })}
      {!accounts.length && (
        <div>
          <Button
            size="sm"
            variant="outline"
            render={
              <Link
                to="/settings/providers"
                search={{ environmentId, instanceId: ProviderInstanceId.make("antigravity") }}
              />
            }
          >
            {gt`Add provider`}
          </Button>
        </div>
      )}
    </div>
  );
}

export function GoogleBalances({
  environmentId,
  colab,
  colabEnabled,
  refresh,
  pending,
}: {
  environmentId: EnvironmentId;
  colab: { balance: number; checked: number } | null;
  colabEnabled: boolean;
  refresh: (() => void) | undefined;
  pending: boolean;
}) {
  const gt = useGT();
  const allowed = useAtomValue(serverEnvironment.googleUsage.permissionAtom(environmentId));
  const invoke = useAtomCommand(serverEnvironment.googleUsage, { reportFailure: false });
  const run: Run = async (input, signal) => {
    const reply = await invoke({ environmentId, input }, { signal });
    return reply._tag === "Success" ? reply.value : { kind: "error", reason: "failed" };
  };
  const autoColab = useEffectEvent(() => {
    refresh?.();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ホストごとの設定画面を開いた時に Colab の残量を再取得する。
  useEffect(() => {
    let mounted = true;
    queueMicrotask(() => {
      if (mounted && colabEnabled) autoColab();
    });
    return () => {
      mounted = false;
    };
  }, [colabEnabled]);
  return (
    <div className="grid gap-3 px-4 py-3 text-sm">
      <AntigravityAccounts environmentId={environmentId} />
      <div className="flex flex-wrap items-center gap-2">
        <strong>{gt`Google Colab`}</strong>
        {colab ? (
          <span className="text-xs">
            {gt`Compute units left`} · <strong className="text-base">{colab.balance}</strong> ·{" "}
            {new Date(colab.checked).toLocaleString()}
          </span>
        ) : (
          <span className="text-xs">{colabEnabled ? gt`Not checked` : gt`Off`}</span>
        )}
        {refresh && (
          <Button size="sm" variant="outline" disabled={pending} onClick={refresh}>
            {pending ? gt`Working…` : gt`Check balance`}
          </Button>
        )}
      </div>
      {allowed ? (
        <GoogleConnections key={environmentId} environmentId={environmentId} run={run} />
      ) : (
        <span>{gt`This connection cannot manage Google services.`}</span>
      )}
    </div>
  );
}

function GoogleConnections({ environmentId, run }: { environmentId: EnvironmentId; run: Run }) {
  const gt = useGT();
  const [savedProject, saveProject] = useLocalStorage(
    "k3code.googleProject." + environmentId,
    "",
    Schema.String,
  );
  // A selection in another tab must not unmount an in-flight API change.
  const [selected, setSelected] = useState(savedProject);
  const [linked, setLinked] = useLocalStorage(
    "k3code.geminiUsage." + environmentId,
    false,
    Schema.Boolean,
  );
  const gemini = useGoogleRequest(run, linked ? { action: "gemini" } : undefined);
  const disconnect = useGoogleRequest(run);
  const [billingRevision, setBillingRevision] = useState(0);
  const [changing, setChanging] = useState(false);
  const projects = useGoogleRequest(run, { action: "projects" });
  const list = projects.result?.kind === "projects" ? projects.result : null;
  const project = list?.projects.includes(selected)
    ? selected
    : list?.current || list?.projects[0] || "";
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
        <strong>{gt`Gemini Web`}</strong>
        <Status state={gemini} />
        <Button
          size="sm"
          variant="outline"
          disabled={gemini.pending}
          onClick={() => {
            setLinked(true);
            void gemini.request({ action: "gemini" });
          }}
        >{gt`Check balance`}</Button>
        <Button
          size="sm"
          variant="outline"
          disabled={gemini.pending}
          onClick={() => {
            setLinked(true);
            void gemini.request({ action: "connectGemini" });
          }}
        >{gt`Sign in`}</Button>
        {linked && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setLinked(false)}
          >{gt`Stop automatic checks`}</Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{gt`Checks use the unofficial Gemini App2API tool on the host. Google may suspend your account. Checking once enables automatic checks on this device.`}</p>
      <Balances state={gemini} cloud={false} />
      <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
        <strong>{gt`Google Cloud`}</strong>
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
              const reply = await projects.request({ action: "login" });
              if (reply?.kind === "done") await projects.request({ action: "projects" });
            }}
          >{gt`Sign in on host`}</Button>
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
    </>
  );
}
