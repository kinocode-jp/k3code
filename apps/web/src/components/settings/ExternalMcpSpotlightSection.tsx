import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { AuthMcpClientAccess, type EnvironmentId } from "@t3tools/contracts";
import * as Result from "effect/Result";
import { T, useGT, useMessages } from "gt-react";
import {
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  GlobeIcon,
  KeyRoundIcon,
  PlugIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { namedClipboardTarget, useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useNowSecond } from "~/hooks/useNowSecond";
import { useK3RelayHostActions, useK3RelayHostState } from "~/k3relay/hostApi";
import { readLocalApi } from "~/localApi";
import { mintMcpApprovalCodeOn } from "~/state/peerPairingCode";
import { accessConfig } from "../auth/ConnectAgentSurface";
import { DEFAULT_MCP_ACCESS_LEVELS, useGrantableMcpLevels } from "../mcp/mcpAccessLevels";
import { GEMINI_CONNECTORS_URL, geminiConnectorUrl } from "../mcp/mcpApps";
import { openUseInAnotherApp } from "../mcp/useInAnotherAppDialogStore";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { relayMcpProblem } from "./K3RelaySettings";
import { SettingsRow, SettingsSection } from "./settingsLayout";

function openExternalUrl(
  url: string,
  errorTitle: string,
  resolveMessage: ReturnType<typeof useMessages>,
) {
  const localApi = readLocalApi();
  if (localApi) {
    void localApi.shell.openExternal(url).catch((error: unknown) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: errorTitle,
          description: thrownErrorMessage(error, resolveMessage) ?? url,
        }),
      );
    });
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

function ApprovalCodeCountdown({
  expiresAt,
  onExpired,
}: {
  readonly expiresAt: number;
  readonly onExpired: () => void;
}) {
  const gt = useGT();
  const now = useNowSecond();
  const remaining = Math.max(0, Math.floor((expiresAt - now) / 1000));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- unmounts the 1Hz clock ticker once the issued code expires
  useEffect(() => {
    if (now >= expiresAt) onExpired();
  }, [expiresAt, now, onExpired]);

  return (
    <p className="text-xs text-muted-foreground">
      {gt`Expires ${{ time: `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}` }} · one use`}
    </p>
  );
}

function ApprovalCodeBox({
  credential,
  expiresAt,
  copied,
  onCopy,
}: {
  readonly credential: string;
  readonly expiresAt: number;
  readonly copied: boolean;
  readonly onCopy: () => void;
}) {
  const gt = useGT();
  const [expired, setExpired] = useState(false);

  if (expired) {
    return (
      <p className="text-xs text-muted-foreground">
        <T>The code expired.</T>
      </p>
    );
  }

  return (
    <div className="space-y-1.5">
      <div className="flex min-w-0 items-center gap-2">
        <Input
          readOnly
          value={credential}
          onFocus={(event) => event.target.select()}
          aria-label={gt`One-time approval code`}
          spellCheck={false}
        />
        <Button
          size="icon-xs"
          variant="outline"
          aria-label={gt`Copy approval code`}
          onClick={onCopy}
        >
          {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
        </Button>
      </div>
      <ApprovalCodeCountdown expiresAt={expiresAt} onExpired={() => setExpired(true)} />
    </div>
  );
}

interface ExternalMcpSpotlightSectionProps {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel?: string | undefined;
  readonly canWrite: boolean;
  readonly supportsCodes?: boolean;
}

export function ExternalMcpSpotlightSection(props: ExternalMcpSpotlightSectionProps) {
  return (
    <ExternalMcpSpotlightView
      {...props}
      relay={useK3RelayHostState(props.environmentId)}
      host={useK3RelayHostActions(props.environmentId)}
      levels={useGrantableMcpLevels(props.environmentId, props.environmentLabel ?? "K3 Code")}
      mintCode={mintMcpApprovalCodeOn}
    />
  );
}

export function ExternalMcpSpotlightView({
  environmentId,
  environmentLabel = "K3 Code",
  canWrite,
  supportsCodes = true,
  relay: { state, error },
  host,
  levels,
  mintCode,
}: ExternalMcpSpotlightSectionProps & {
  readonly relay: ReturnType<typeof useK3RelayHostState>;
  readonly host: Pick<ReturnType<typeof useK3RelayHostActions>, "setEnabled" | "setMcp">;
  readonly levels: ReturnType<typeof useGrantableMcpLevels>;
  readonly mintCode: typeof mintMcpApprovalCodeOn;
}) {
  const gt = useGT();
  const messages = useMessages();
  const defaultAccess = supportsCodes
    ? (DEFAULT_MCP_ACCESS_LEVELS.find((level) => levels.get(level) === undefined) ?? null)
    : null;
  const [pickedAccess, setPickedAccess] = useState<AuthMcpClientAccess | null>(null);
  const access =
    supportsCodes && pickedAccess !== null && levels.get(pickedAccess) === undefined
      ? pickedAccess
      : defaultAccess;
  const [busy, setBusy] = useState(false);
  const [mintingCode, setMintingCode] = useState(false);
  const [approvalCode, setApprovalCode] = useState<{
    readonly credential: string;
    readonly expiresAt: number;
  } | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const mintEpochRef = useRef(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- guards async approval code state and clipboard updates after unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const { copyToClipboard: copyMcpUrl, isCopied: mcpUrlCopied } = useCopyToClipboard<void>({
    target: namedClipboardTarget(gt`MCP URL`),
    onError: (copyError) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not copy external MCP URL`,
          description:
            copyError instanceof Error ? copyError.message : gt`Clipboard access failed.`,
        }),
      );
    },
  });

  const { copyToClipboard: copyApprovalCode, isCopied: approvalCodeCopied } =
    useCopyToClipboard<void>({
      target: namedClipboardTarget(gt`Approval code`),
      onError: (copyError) => {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Could not copy approval code`,
            description:
              copyError instanceof Error ? copyError.message : gt`Clipboard access failed.`,
          }),
        );
      },
    });

  if (state === null) {
    return error === null ? null : (
      <SettingsSection
        id="external-mcp"
        title={gt`MCP & integrations`}
        icon={<PlugIcon aria-hidden className="size-4" />}
      >
        <SettingsRow title={gt`Could not load the relay settings`} description={error} />
      </SettingsSection>
    );
  }

  const mcpUrl = state.mcp ? state.mcpIngress.mcpUrl : null;
  const disabled = !canWrite || busy || !state.policyAllowed;

  const resetInFlightMint = () => {
    mintEpochRef.current += 1;
    setMintingCode(false);
    setApprovalCode(null);
    setCodeError(null);
  };

  const toggleMcp = (next: boolean) => {
    setBusy(true);
    if (!next) {
      resetInFlightMint();
    }
    void host
      .setMcp(next)
      .then((result) => {
        if (!result.ok && result.error !== null) {
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: gt`Could not change external MCP endpoint`,
              description: result.error,
            }),
          );
        }
      })
      .finally(() => {
        if (mountedRef.current) setBusy(false);
      });
  };

  const enableRelayAndMcp = () => {
    setBusy(true);
    void host
      .setEnabled(true)
      .then(async (enabledResult) => {
        if (!enabledResult.ok) {
          if (enabledResult.error !== null) {
            toastManager.add(
              stackedThreadToast({
                type: "error",
                title: gt`Could not change the relay`,
                description: enabledResult.error,
              }),
            );
          }
          return;
        }
        const mcpResult = await host.setMcp(true);
        if (!mcpResult.ok && mcpResult.error !== null) {
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: gt`Could not change external MCP endpoint`,
              description: mcpResult.error,
            }),
          );
        }
      })
      .finally(() => {
        if (mountedRef.current) setBusy(false);
      });
  };

  const issueAndCopyCode = async () => {
    if (access === null) return;
    const epoch = ++mintEpochRef.current;
    setMintingCode(true);
    setCodeError(null);
    const result = await mintCode(environmentId, access);
    if (!mountedRef.current || mintEpochRef.current !== epoch) return;
    setMintingCode(false);
    if (Result.isSuccess(result)) {
      setApprovalCode({
        credential: result.success.credential,
        expiresAt: result.success.expiresAt.epochMilliseconds,
      });
      copyApprovalCode(result.success.credential, undefined);
    } else {
      setCodeError(gt`Could not get a code from ${{ environment: environmentLabel }}. Try again.`);
    }
  };

  const statusBadge =
    state.enabled && state.policyAllowed && state.mcp ? (
      state.mcpIngress.status === "open" ? (
        <Badge variant="success">{gt({ context: "relay mcp status" })`Open`}</Badge>
      ) : state.mcpIngress.status === "waiting" ? (
        <Badge variant="outline">{gt({ context: "relay mcp status" })`Waiting`}</Badge>
      ) : null
    ) : null;

  const mcpProblem =
    state.enabled && state.policyAllowed ? relayMcpProblem(state.mcpIngress.status, gt) : null;

  const accessItems = AuthMcpClientAccess.literals.map((level) => ({
    value: level,
    label: messages(accessConfig[level].label),
  }));
  const firstDenial = levels.values().next().value;
  const openErrorTitle = gt`Could not open the link`;

  return (
    <SettingsSection
      id="external-mcp"
      title={gt`MCP & integrations`}
      icon={<PlugIcon aria-hidden className="size-4" />}
      headerAction={statusBadge}
      description={
        <T>
          Expose K3 Code over MCP so external AI apps like Gemini Web can work directly on your
          local projects.
        </T>
      }
    >
      <div className="bg-primary/5 px-3 py-3 sm:px-4">
        <div className="flex items-start gap-2.5">
          <GlobeIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
          <div className="min-w-0 space-y-1">
            <p className="text-sm font-medium text-foreground">
              <T>Recommended for Antigravity subscribers</T>
            </p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              <T>
                If you subscribe to Antigravity, connecting Gemini Web to K3 Code over MCP lets you
                work on local projects from Gemini Web via K3 Code, using your Gemini Web token
                allowance.
              </T>
            </p>
          </div>
        </div>
      </div>

      {!state.policyAllowed ? (
        <SettingsRow
          title={gt`Turned off by your organization`}
          description={gt`A managed policy does not allow relay connections on this machine.`}
        />
      ) : null}

      {state.policyAllowed ? (
        <SettingsRow
          title={gt`Publish external MCP endpoint (/mcp)`}
          description={
            state.enabled
              ? gt`Publishes an HTTPS MCP URL for Gemini Web and other external AI apps without storing requests or tokens.`
              : gt`Turn on K3 Connect and publish an HTTPS MCP URL so Gemini Web can connect to this machine.`
          }
          control={
            state.enabled ? (
              <Switch
                checked={state.mcp}
                disabled={disabled}
                onCheckedChange={toggleMcp}
                aria-label={gt`Turn external MCP endpoint on or off`}
              />
            ) : (
              <Button size="xs" disabled={disabled} onClick={enableRelayAndMcp}>
                <T>Enable K3 Connect & MCP</T>
              </Button>
            )
          }
        />
      ) : null}

      {mcpProblem ? (
        <SettingsRow
          title={gt`External MCP through the relay is closed`}
          description={mcpProblem}
        />
      ) : null}

      {state.enabled && state.policyAllowed && mcpUrl !== null ? (
        <div className="space-y-3 px-3 py-3 sm:px-4">
          <div className="flex min-w-0 items-center gap-2">
            <span className="shrink-0 text-xs text-muted-foreground">{gt`MCP URL`}</span>
            <Input
              readOnly
              value={mcpUrl}
              onFocus={(event) => event.target.select()}
              aria-label={gt`External MCP URL`}
              spellCheck={false}
            />
            <Button
              size="icon-xs"
              variant="outline"
              aria-label={gt`Copy external MCP URL`}
              onClick={() => copyMcpUrl(mcpUrl, undefined)}
            >
              {mcpUrlCopied ? (
                <CheckIcon className="size-3.5" />
              ) : (
                <CopyIcon className="size-3.5" />
              )}
            </Button>
          </div>

          <div className="space-y-2 rounded-lg border border-border/70 bg-muted/30 p-2.5">
            <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
              <KeyRoundIcon aria-hidden className="size-3.5 text-muted-foreground" />
              <span>
                <T>One-time approval code</T>
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select
                items={accessItems}
                value={access}
                disabled={access === null || mintingCode}
                onValueChange={(value) => {
                  if (value !== null) {
                    resetInFlightMint();
                    setPickedAccess(value);
                  }
                }}
              >
                <SelectTrigger
                  size="xs"
                  className="w-auto min-w-36"
                  aria-label={gt`Access level for external MCP`}
                >
                  <SelectValue placeholder={gt`Access level`} />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false} matchTriggerWidth={false}>
                  {AuthMcpClientAccess.literals.map((level) => (
                    <SelectItem
                      key={level}
                      value={level}
                      disabled={levels.get(level) !== undefined}
                    >
                      {messages(accessConfig[level].label)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                size="xs"
                variant={approvalCode !== null ? "outline" : "default"}
                disabled={access === null || mintingCode}
                onClick={() => void issueAndCopyCode()}
              >
                {mintingCode
                  ? gt`Getting code…`
                  : approvalCode !== null
                    ? gt`Issue new code`
                    : gt`Issue & copy code`}
              </Button>
            </div>
            {approvalCode !== null ? (
              <ApprovalCodeBox
                key={approvalCode.credential}
                credential={approvalCode.credential}
                expiresAt={approvalCode.expiresAt}
                copied={approvalCodeCopied}
                onCopy={() => copyApprovalCode(approvalCode.credential, undefined)}
              />
            ) : null}
            {access === null && firstDenial !== undefined ? (
              <p className="text-xs text-muted-foreground">{firstDenial}</p>
            ) : null}
            {codeError ? <p className="text-xs text-destructive-foreground">{codeError}</p> : null}
          </div>
        </div>
      ) : null}

      {state.policyAllowed ? (
        <div className="space-y-3 px-3 py-3 sm:px-4">
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-foreground">
              <T>How to connect Gemini Web</T>
            </p>
            <ol className="list-decimal space-y-1 pl-4 text-xs leading-relaxed text-muted-foreground">
              <li>
                <T>
                  Turn on the external MCP endpoint above and click Issue &amp; copy code to copy a
                  one-time approval code.
                </T>
              </li>
              <li>
                <T>
                  Click Open Gemini Web below (opens the connection dialog with the MCP URL
                  pre-filled; or open Customize → Connected apps → + Custom and paste the URL).
                </T>
              </li>
              <li>
                <T>
                  In Gemini Web, click Next, scroll down in the notice to check agreement and select
                  Connect → Agree and continue, paste the approval code on K3 Code sign-in, and
                  save.
                </T>
              </li>
            </ol>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {mcpUrl !== null ? (
              <Button
                size="xs"
                onClick={() =>
                  openExternalUrl(geminiConnectorUrl(mcpUrl), openErrorTitle, messages)
                }
              >
                <ExternalLinkIcon className="size-3.5" />
                <T>Open Gemini Web</T>
              </Button>
            ) : (
              <Button
                size="xs"
                variant="outline"
                onClick={() => openExternalUrl(GEMINI_CONNECTORS_URL, openErrorTitle, messages)}
              >
                <ExternalLinkIcon className="size-3.5" />
                <T>Open Gemini Web apps</T>
              </Button>
            )}
            <Button size="xs" variant="outline" onClick={() => openUseInAnotherApp(environmentId)}>
              <PlugIcon className="size-3.5" />
              <T>Open connection wizard</T>
            </Button>
          </div>
        </div>
      ) : null}
    </SettingsSection>
  );
}
