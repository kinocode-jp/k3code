import { useAtomValue } from "@effect/atom-react";
import { useLocation } from "@tanstack/react-router";
import type {
  ColabDashboard,
  ColabRequest,
  EnvironmentId,
  McpServerConfig,
  McpStdioTransport,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { CheckIcon, CopyIcon, CpuIcon, RefreshCwIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import {
  GeminiAccountsSection,
  GoogleCloudSection,
  GoogleWorkspaceSection,
} from "./GoogleBalances";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

type GoogleManagementTab = "gemini" | "colab" | "workspace" | "cloud";

declare module "@tanstack/react-router" {
  interface HistoryState {
    googleTab?: GoogleManagementTab;
  }
}

const loginCommand = "uvx --python 3.13 --from google-colab-cli==0.8.1 colab usage";

function matchesColabTransport(actual: McpServerConfig["transport"], expected: McpStdioTransport) {
  return (
    actual.type === "stdio" &&
    actual.command === expected.command &&
    actual.args.length === expected.args.length &&
    expected.args.every((arg, index) => actual.args[index] === arg) &&
    actual.env.length === expected.env.length &&
    expected.env.every(({ name, value }) =>
      actual.env.some(
        (entry) => entry.name === name && !entry.valueRedacted && entry.value === value,
      ),
    )
  );
}

function CopyAction({ text, label }: { text: string; label: string }) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  return (
    <Button size="sm" variant="outline" onClick={() => copyToClipboard(text)}>
      {isCopied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
      {isCopied ? gt`Copied` : label}
    </Button>
  );
}

export function ColabSection({
  environmentId,
  config,
  canEdit,
  disabledReason,
}: {
  environmentId: EnvironmentId;
  config: McpServerConfig | undefined;
  canEdit: boolean;
  disabledReason: string | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const searchable = useSearchableSetting();
  const allowed = useAtomValue(serverEnvironment.colabDashboard.permissionAtom(environmentId));
  const inspect = useAtomCommand(serverEnvironment.colabDashboard, { reportFailure: false });
  const save = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const [checked, setReport] = useState<ColabDashboard | null>(null);
  const [checkedAt, setCheckedAt] = useState(0);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [confirmStop, setConfirmStop] = useState<string | null>(null);
  const requestedTab = useLocation({ select: (location) => location.state.googleTab });
  const [selectedTab, setSelectedTab] = useState<{
    readonly requested: GoogleManagementTab | undefined;
    readonly tab: GoogleManagementTab;
  }>({ requested: requestedTab, tab: requestedTab ?? "gemini" });
  const tab = selectedTab.requested === requestedTab ? selectedTab.tab : (requestedTab ?? "gemini");
  const setTab = (next: GoogleManagementTab) =>
    setSelectedTab({ requested: requestedTab, tab: next });
  const transport = config?.transport;
  const conflict =
    transport !== undefined &&
    (transport.type !== "stdio" ||
      !/(?:^|[\\/])colab-gpu\.py$/.test(transport.args.at(-1) ?? "") ||
      (checked !== null && !matchesColabTransport(transport, checked.transport)));
  const enabled = config?.enabled === true && !conflict;
  const report = config && !conflict ? checked : null;
  const unavailable = !allowed || !canEdit || disabledReason !== undefined || conflict;
  const disabled = pending || unavailable;
  const account = report?.account;
  const example = gt`Check my Colab balance and list my recent jobs without starting a GPU.`;
  const demo = gt`Use an L4 on Colab to save the GPU name to gpu.txt. Download the file and release the GPU. Limit the job to five minutes.`;
  const phases = {
    stopping: gt`Stopping…`,
    running: gt`Running`,
    done: gt`Completed`,
    failed: gt`Failed`,
    cancelled: gt`Cancelled`,
    unknown: gt`Check GPU release`,
  };
  async function change(next: McpServerConfig) {
    const result = await save({
      environmentId,
      input: { patch: { mcpServers: { "colab-gpu": next } } },
    });
    if (result._tag === "Failure") setFailure(formatEnvironmentQueryError(result.cause, m));
  }
  async function run(input: ColabRequest, setup = false) {
    setPending(true);
    setFailure(null);
    setConfirmStop(null);
    const result = await inspect({ environmentId, input });
    if (result._tag === "Failure") {
      setReport(null);
      setFailure(
        gt`Could not set up Colab. Install uv on the host, check the network and try again.`,
      );
    } else {
      setReport(result.value);
      setCheckedAt(Date.now());
      if (
        setup &&
        result.value.status !== "error" &&
        (!transport || matchesColabTransport(transport, result.value.transport))
      ) {
        await change({ enabled: true, transport: result.value.transport });
      }
    }
    setPending(false);
  }
  async function disable() {
    if (!config) return;
    setPending(true);
    setFailure(null);
    await change({ ...config, enabled: false });
    setConfirmStop(null);
    setPending(false);
  }
  const autoCheckColab = useEffectEvent(() => {
    if (config && !unavailable && !pending && checkedAt === 0) {
      void run({ action: "check" });
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Colab タブを開いたときだけホスト側の残高とジョブを自動取得する。
  useEffect(() => {
    if (tab !== "colab" || !enabled) return;
    let mounted = true;
    queueMicrotask(() => {
      if (mounted) autoCheckColab();
    });
    return () => {
      mounted = false;
    };
  }, [tab, enabled]);

  const tabOptions: readonly { readonly id: GoogleManagementTab; readonly label: string }[] = [
    { id: "gemini", label: gt`Gemini & Antigravity` },
    { id: "colab", label: gt`Google Colab GPU` },
    { id: "workspace", label: gt`Google Workspace` },
    { id: "cloud", label: gt`Google Cloud` },
  ];

  return (
    <>
      <SettingsSection
        {...searchable("colab-gpu")}
        variant="plain"
        description={gt`Antigravity, Gemini, Colab, Workspace and Cloud each manage their own sign-ins on this host.`}
      >
        <div className="px-3 sm:px-4">
          <ToggleGroup
            aria-label={gt`Google service category`}
            variant="segmented"
            value={[tab]}
            onValueChange={(next) => {
              const picked = tabOptions.find((option) => option.id === next[0]);
              if (picked) setTab(picked.id);
            }}
          >
            {tabOptions.map((option) => (
              <Toggle key={option.id} value={option.id}>
                {option.label}
              </Toggle>
            ))}
          </ToggleGroup>
        </div>
      </SettingsSection>
      {tab === "gemini" && <GeminiAccountsSection environmentId={environmentId} />}
      {tab === "workspace" && <GoogleWorkspaceSection environmentId={environmentId} />}
      {tab === "cloud" && <GoogleCloudSection environmentId={environmentId} />}
      {tab === "colab" && (
        <SettingsSection
          icon={<CpuIcon className="size-4" aria-hidden />}
          title={gt`Google Colab GPU`}
          titleAction={
            <Badge variant={enabled && report?.status === "ready" ? "success" : "secondary"}>
              {enabled ? (report?.status === "ready" ? gt`Connected` : gt`Enabled`) : gt`Off`}
            </Badge>
          }
          description={gt`Run Python on a Google GPU from chat. Jobs spend Colab compute units. Checking your balance is free.`}
        >
          <SettingsRow
            title={enabled ? gt`Colab connection` : gt`Use Colab in all projects on this host`}
            description={
              conflict
                ? gt`Another server uses the name colab-gpu. Rename it in MCP servers first.`
                : (disabledReason ??
                  (!allowed
                    ? gt`This connection cannot manage Colab.`
                    : enabled
                      ? gt`Check your Google sign-in, balance and recent jobs.`
                      : gt`Setup uses uv to install the Google CLI and lets agents send code and selected files to Colab.`))
            }
            control={
              <div className="flex flex-wrap items-center gap-2">
                {enabled && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={disabled}
                    onClick={disable}
                  >{gt`Disable`}</Button>
                )}
                {config && !conflict && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={disabled}
                    onClick={() => run({ action: "check" })}
                  >
                    {pending ? <Spinner size="sm" /> : <RefreshCwIcon aria-hidden />}
                    {pending ? gt`Working…` : gt`Check connection`}
                  </Button>
                )}
                {!enabled && (
                  <Button
                    size="sm"
                    disabled={disabled}
                    onClick={() => run({ action: "check" }, true)}
                  >
                    {pending && !config ? gt`Working…` : gt`Set up Colab`}
                  </Button>
                )}
              </div>
            }
          />
          {failure && <SettingsRow role="alert" title={failure} />}
          {!conflict && checked?.status === "error" && (
            <SettingsRow
              role="alert"
              title={gt`Could not read your Colab balance. Check the host connection and try again.`}
            />
          )}
          {report?.status === "signIn" && (
            <SettingsRow
              title={gt`Sign in to Google on the host`}
              description={gt`Opens Google sign-in in your browser automatically. Paste the displayed code into the terminal, press Enter, then check the connection again.`}
              control={
                report.windows && (
                  <Button
                    size="sm"
                    disabled={disabled}
                    onClick={() => run({ action: "login" })}
                  >{gt`Open sign-in terminal`}</Button>
                )
              }
            >
              <div className="flex flex-wrap items-center justify-between gap-2 py-2">
                <code className="select-all wrap-anywhere text-xs text-muted-foreground">
                  {loginCommand}
                </code>
                <CopyAction label={gt`Copy command`} text={loginCommand} />
              </div>
            </SettingsRow>
          )}
          {account && (
            <div role="status" className="grid grid-cols-3 gap-3 px-4 py-3">
              {[
                [gt`Compute units left`, account.balance],
                [gt`Units per hour`, account.rate],
                [gt`Active sessions`, account.active],
              ].map(([label, value]) => (
                <div key={label} className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">{label}</span>
                  <span className="text-lg font-semibold tabular-nums">{value}</span>
                </div>
              ))}
              {checkedAt > 0 && (
                <span className="col-span-3 text-xs text-muted-foreground">
                  {new Date(checkedAt).toLocaleString()}
                </span>
              )}
            </div>
          )}
          {report && report.jobs.length > 0 && (
            <SettingsRow
              title={gt`Recent jobs`}
              description={<code className="select-all break-all">{report.directory}</code>}
            >
              <div className="divide-y divide-border/50 py-2">
                {report.jobs.map((job) => (
                  <div key={job.id} className="flex flex-wrap items-center gap-2 py-2 text-xs">
                    <Badge variant="outline">{job.gpu}</Badge>
                    <code className="select-all">{job.id}</code>
                    <span className="ms-auto">{phases[job.phase]}</span>
                    {(job.phase === "running" || job.phase === "unknown") &&
                      (confirmStop === job.id ? (
                        <>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setConfirmStop(null)}
                          >{gt`Cancel`}</Button>
                          <Button
                            variant="destructive"
                            size="sm"
                            disabled={disabled}
                            onClick={() => run({ action: "stop", jobId: job.id })}
                          >{gt`Stop and release GPU`}</Button>
                        </>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={disabled}
                          onClick={() => setConfirmStop(job.id)}
                        >{gt`Stop`}</Button>
                      ))}
                  </div>
                ))}
              </div>
            </SettingsRow>
          )}
          {enabled && report?.status !== "signIn" && (
            <SettingsRow
              title={gt`Try in a new chat`}
              description={example}
              control={<CopyAction label={gt`Copy prompt`} text={example} />}
            />
          )}
          {enabled && account && (
            <SettingsRow
              title={gt`Test the GPU · uses compute units`}
              description={demo}
              control={<CopyAction label={gt`Copy prompt`} text={demo} />}
            />
          )}
        </SettingsSection>
      )}
    </>
  );
}
