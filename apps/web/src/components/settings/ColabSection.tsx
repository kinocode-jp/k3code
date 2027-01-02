import { useAtomValue } from "@effect/atom-react";
import { useLocation } from "@tanstack/react-router";
import type {
  ColabDashboard,
  ColabRequest,
  EnvironmentId,
  McpServerConfig,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { CheckIcon, CopyIcon, CpuIcon, RefreshCwIcon } from "lucide-react";
import { useEffect, useEffectEvent, useId, useState } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "../../state/query";
import { filesystemEnvironment, useFilesystemReadAccess } from "../../state/filesystem";
import {
  getFilesystemBrowsePath,
  filterFilesystemBrowseEntries,
} from "@t3tools/client-runtime/state/filesystem";
import { getEnvironmentBrowsePlatform } from "../CommandPalette.logic";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Input } from "../ui/input";
import {
  colabLocation,
  colabRequest,
  matchesColabTransport,
  type ColabLocation,
} from "@t3tools/client-runtime/colab-storage";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { GeminiDockSection } from "./GeminiDockSection";
import {
  GeminiAccountsSection,
  GoogleCloudSection,
  GoogleWorkspaceSection,
} from "./GoogleBalances";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

type GoogleManagementTab = "gemini" | "dock" | "colab" | "workspace" | "cloud";

declare module "@tanstack/react-router" {
  interface HistoryState {
    googleTab?: GoogleManagementTab;
  }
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
  const [signIn, setSignIn] = useState<{ action: string; controller: AbortController } | null>(
    null,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ホストのサインイン待ち受けを持つ要求を、画面を離れたときに閉じる。
  useEffect(() => () => signIn?.controller.abort(), [signIn]);
  const requestedTab = useLocation({
    select: ({ state, hash }) =>
      state.googleTab ?? (hash.replace(/^#/, "") === "gemini-management" ? "dock" : undefined),
  });
  const [selectedTab, setSelectedTab] = useState<{
    readonly requested: GoogleManagementTab | undefined;
    readonly tab: GoogleManagementTab;
  }>({ requested: requestedTab, tab: requestedTab ?? "gemini" });
  const tab = selectedTab.requested === requestedTab ? selectedTab.tab : (requestedTab ?? "gemini");
  const setTab = (next: GoogleManagementTab) =>
    setSelectedTab({ requested: requestedTab, tab: next });
  const locations = [
    { id: "auto", label: gt`Automatic` },
    { id: "folder", label: gt`Custom folder` },
    { id: "drive", label: gt`Google Drive` },
    { id: "upload", label: gt`Drive API` },
  ] as const;
  const savedLocation = colabLocation(config);
  const [draft, setDraft] = useState<ColabLocation>();
  const location = draft ?? savedLocation;
  const canBrowse = useFilesystemReadAccess(environmentId, m).canReadFiles;
  const drives = useEnvironmentQuery(
    canBrowse && location.mode === "drive" && tab === "colab"
      ? filesystemEnvironment.browse({
          environmentId,
          input: { partialPath: "~/", cloudFoldersOnly: true },
        })
      : null,
  );
  const driveFolders = drives.data?.cloudFolders?.filter((f) => f.provider === "Google Drive");
  const listId = useId();
  const platform = useAtomValue(serverEnvironment.configValueAtom(environmentId))?.environment
    .platform.os;
  const path = getFilesystemBrowsePath(
    location.directory,
    getEnvironmentBrowsePlatform(platform),
    canBrowse && tab === "colab" && location.mode !== "upload" && !!draft,
  );
  const folders = useEnvironmentQuery(
    path.isBrowsing && path.directoryPath
      ? filesystemEnvironment.browse({ environmentId, input: { partialPath: path.directoryPath } })
      : null,
  );
  const suggestions = filterFilesystemBrowseEntries(
    folders.data?.entries ?? [],
    path.filterQuery,
  ).visibleEntries.slice(0, 12);
  const changed =
    location.mode !== savedLocation.mode || location.directory.trim() !== savedLocation.directory;
  const direct = location.mode === "upload";
  const invalid =
    location.mode !== "auto" &&
    (!location.directory.trim() ||
      (direct && (location.directory.length > 120 || /[\\/]/.test(location.directory))));
  const folderLabel = direct ? gt`Drive folder name` : gt`Absolute folder path on the host`;
  const transfer = {
    saved: gt`Saved to Drive`,
    sending: gt`Uploading to Drive`,
    failed: gt`Drive upload failed`,
  };
  const hint = direct
    ? gt`After setup, connect Google Drive on the host. Only output files are uploaded. Local copies are kept.`
    : location.mode === "drive"
      ? gt`Choose an existing Google Drive folder synced on the host. Code, logs and files will sync.`
      : gt`Changing the folder leaves previous jobs and files in place.`;
  const transport = config?.transport;
  const checkedLocation =
    checked && config && colabLocation({ ...config, transport: checked.transport });
  const stale = Boolean(
    checkedLocation &&
    (checkedLocation.mode !== savedLocation.mode ||
      checkedLocation.directory !== savedLocation.directory),
  );
  const conflict =
    transport !== undefined &&
    (transport.type !== "stdio" ||
      !/(?:^|[\\/])colab-gpu\.py$/.test(transport.args.at(-1) ?? "") ||
      (checked !== null && !matchesColabTransport(transport, checked.transport, stale)));
  const enabled = config?.enabled === true && !conflict;
  const report = config && !conflict && !stale ? checked : null;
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
    return result._tag === "Success";
  }
  async function run(input: ColabRequest, setup = false, storing = false) {
    setPending(true);
    setFailure(null);
    setConfirmStop(null);
    const controller = new AbortController();
    if (input.action === "login" || input.action === "connectDrive") {
      setSignIn({ action: input.action, controller });
    }
    const result = await inspect(
      {
        environmentId,
        input: colabRequest(input, setup || storing ? location : savedLocation),
      },
      { signal: controller.signal },
    );
    setSignIn(null);
    if (controller.signal.aborted) {
      setPending(false);
      return;
    }
    if (result._tag === "Failure") {
      setReport(null);
      setFailure(
        (setup || storing) && location.mode !== "auto"
          ? gt`Check the folder path and write access on the host.`
          : gt`Could not set up Colab. Install uv on the host, check the network and try again.`,
      );
    } else {
      if (!storing && !setup) setReport(result.value);
      setCheckedAt(new Date().getTime());
      if (
        (setup || storing) &&
        result.value.status !== "error" &&
        (!transport || matchesColabTransport(transport, result.value.transport, changed))
      ) {
        if (
          await change({
            ...config,
            enabled: setup || config?.enabled === true,
            transport: result.value.transport,
          })
        ) {
          setDraft(undefined);
          setReport(result.value);
        }
      } else if (storing || setup) {
        setFailure(gt`Could not read your Colab balance. Check the host connection and try again.`);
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
  const cancelSignIn = (action: ColabRequest["action"]) =>
    signIn?.action === action ? (
      <Button
        size="sm"
        variant="ghost"
        onClick={() => signIn.controller.abort()}
      >{gt`Cancel`}</Button>
    ) : null;
  const autoCheckColab = useEffectEvent((locationChanged: boolean) => {
    if (config && !unavailable && !pending && (checkedAt === 0 || locationChanged)) {
      void run({ action: "check" });
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Colab タブを開いたときだけホスト側の残高とジョブを自動取得する。
  useEffect(() => {
    if (tab !== "colab" || !enabled) return;
    let mounted = true;
    queueMicrotask(() => {
      if (mounted) autoCheckColab(stale);
    });
    return () => {
      mounted = false;
    };
  }, [tab, enabled, stale]);

  const tabOptions: readonly { readonly id: GoogleManagementTab; readonly label: string }[] = [
    { id: "gemini", label: "Antigravity" },
    { id: "dock", label: gt`Gemini Web` },
    { id: "colab", label: gt`Google Colab GPU` },
    { id: "workspace", label: gt`Google Workspace` },
    { id: "cloud", label: gt`Google Cloud` },
  ];

  return (
    <>
      <SettingsSection
        {...searchable("colab-gpu")}
        variant="plain"
        description={gt`Antigravity, the Gemini app, Colab, Workspace and Cloud each manage their own sign-ins on this host.`}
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
      {tab === "dock" && <GeminiDockSection environmentId={environmentId} />}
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
                    disabled={disabled || invalid}
                    onClick={() => run({ action: "check" }, true)}
                  >
                    {pending && !config ? gt`Working…` : gt`Set up Colab`}
                  </Button>
                )}
              </div>
            }
          />
          <SettingsRow title={gt`Colab storage`} description={hint}>
            <div className="grid min-w-0 gap-2 py-2">
              <ToggleGroup
                aria-label={gt`Colab storage`}
                variant="segmented"
                className="flex-wrap"
                value={[location.mode]}
                disabled={disabled}
                onValueChange={(values) => {
                  const item = locations.find((o) => o.id === values[0]);
                  if (item)
                    setDraft(
                      item.id === savedLocation.mode
                        ? savedLocation
                        : { mode: item.id, directory: item.id === "upload" ? "K3 Colab" : "" },
                    );
                }}
              >
                {locations.map((o) => (
                  <Toggle key={o.id} value={o.id}>
                    {o.label}
                  </Toggle>
                ))}
              </ToggleGroup>
              {location.mode === "drive" &&
                driveFolders?.map((f) => (
                  <Button
                    key={f.path}
                    size="sm"
                    variant="outline"
                    disabled={disabled}
                    onClick={() => setDraft({ mode: "drive", directory: f.path })}
                  >
                    {f.path}
                  </Button>
                ))}
              <datalist id={listId}>
                {suggestions.map((f) => (
                  <option key={f.fullPath} value={f.fullPath} />
                ))}
              </datalist>
              {location.mode !== "auto" && (
                <Input
                  list={direct ? undefined : listId}
                  disabled={disabled}
                  aria-label={folderLabel}
                  placeholder={folderLabel}
                  value={location.directory}
                  onChange={(event) => setDraft({ ...location, directory: event.target.value })}
                />
              )}
              {report && (direct || report.drive === "ready") && !changed && config && (
                <>
                  {report?.drive === "missing" && (
                    <span role="alert">{gt`Google sign-in is unavailable on this host. Update K3 Code or contact the host administrator.`}</span>
                  )}
                  {(report?.drive === "error" || (report && !report.drive)) && (
                    <span role="alert">{gt`Google request failed`}</span>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={disabled}
                    onClick={() =>
                      run({
                        action: report?.drive === "ready" ? "disconnectDrive" : "connectDrive",
                      })
                    }
                  >
                    {report?.drive === "ready" ? gt`Disconnect Drive` : gt`Sign in with Google`}
                  </Button>
                  {cancelSignIn("connectDrive")}
                </>
              )}
              {!changed && report && (
                <code className="break-all text-xs select-all">{report.directory}</code>
              )}
              {changed && config && (
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    disabled={disabled || invalid}
                    onClick={() => run({ action: "check" }, false, true)}
                  >{gt`Save`}</Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    onClick={() => setDraft(undefined)}
                  >{gt`Cancel`}</Button>
                </div>
              )}
            </div>
          </SettingsRow>
          {failure && <SettingsRow role="alert" title={failure} />}
          {report?.status === "error" && (
            <SettingsRow
              role="alert"
              title={gt`Could not read your Colab balance. Check the host connection and try again.`}
            />
          )}
          {report?.status === "signIn" && (
            <SettingsRow
              title={gt`Sign in to Google on the host`}
              description={
                report.colabSignInError === "missing"
                  ? gt`Google sign-in is unavailable on this host. Update K3 Code or contact the host administrator.`
                  : report.colabSignInError
                    ? gt`Google request failed`
                    : undefined
              }
              control={
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    disabled={disabled}
                    onClick={() => run({ action: "login" })}
                  >{gt`Sign in with Google`}</Button>
                  {cancelSignIn("login")}
                </div>
              }
            />
          )}
          {report?.colabConnected && (
            <SettingsRow
              title={gt`Google Colab GPU`}
              control={
                <Button
                  size="sm"
                  variant="outline"
                  disabled={disabled}
                  onClick={() => run({ action: "disconnectColab" })}
                >{gt`Disconnect`}</Button>
              }
            />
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
              {report && checkedAt > 0 && (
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
                    {job.upload && (
                      <span>
                        {transfer[job.upload]} {job.driveFolder}
                      </span>
                    )}
                    {job.upload === "failed" &&
                      job.phase !== "unknown" &&
                      report.drive === "ready" &&
                      savedLocation.mode === "upload" &&
                      savedLocation.directory === job.driveFolder && (
                        <Button
                          size="sm"
                          disabled={disabled}
                          onClick={() => run({ action: "retryDrive", jobId: job.id })}
                        >{gt`Retry upload`}</Button>
                      )}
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
