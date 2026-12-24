import { MobileAppSettingsRow } from "./MobileAppSettingsRow";
import { AdvancedSettings } from "./AdvancedSettings";
import {
  DEFAULT_K3_RELAY_URL,
  type EnvironmentId,
  type K3RelayConnectionError,
  type K3RelayConnectionStatus,
  type K3RelayDevice,
  type K3RelayHookIngressStatus,
  type K3RelayHostState,
  type K3RelayPairingOffer,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { QrCodeIcon, AlertTriangleIcon, CheckIcon, CopyIcon, RadioTowerIcon } from "lucide-react";
import { T, useGT, Var } from "gt-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { K3RelayAccountSettings, KinocodeConnectionButton } from "./K3RelayAccountSettings";

import { namedClipboardTarget, useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import {
  type K3RelayHostCall,
  useK3RelayHostActions,
  useK3RelayHostState,
} from "~/k3relay/hostApi";
import { Alert, AlertDescription } from "../ui/alert";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { QRCodeSvg } from "../ui/qr-code";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { ITEM_ROW_CLASSNAME, ITEM_ROW_INNER_CLASSNAME } from "./itemRows";
import { SettingsRow, SettingsSection } from "./settingsLayout";

type GT = ReturnType<typeof useGT>;

function statusLabel(status: K3RelayConnectionStatus, gt: GT): string {
  switch (status) {
    case "connected":
      return gt({ context: "relay connection status" })`Online`;
    case "disconnected":
      return gt({ context: "relay connection status" })`Offline`;
    case "connecting":
      return gt({ context: "relay connection status" })`Connecting`;
    case "error":
      return gt({ context: "relay connection status" })`Error`;
    case "disabled":
      return gt({ context: "relay connection status" })`Off`;
  }
}

const statusVariant = (status: K3RelayConnectionStatus) =>
  status === "connected"
    ? "success"
    : status === "error"
      ? "error"
      : status === "disconnected"
        ? "warning"
        : "outline";

export function errorText(error: K3RelayConnectionError, gt: GT): string {
  switch (error) {
    case "policy-disallowed":
      return gt`A managed policy does not allow relay connections on this machine.`;
    case "invalid-url":
      return gt`The relay server address is not a valid wss:// or https:// URL.`;
    case "registration-failed":
      return gt`The relay did not accept this machine's registration. It will try again.`;
    case "unauthorized":
      return gt`The relay no longer recognizes this machine. It will register again.`;
    case "blocked":
      return gt`The relay operator has blocked this machine.`;
    case "network":
      return gt`This machine can't reach the relay. It will keep trying.`;
    case "identity-unavailable":
      return gt`This machine's identity key could not be loaded.`;
  }
}

const formatTime = (epochMs: number) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(epochMs);

/** 受け口が開かない理由。開いている、または待っているだけなら null。 */
export function relayWebhookProblem(status: K3RelayHookIngressStatus, gt: GT): string | null {
  switch (status) {
    case "unsupported":
      return gt`This relay does not accept webhooks. Its operator can turn them on with ${{ setting: "HOOK_INGRESS=1" }}.`;
    case "transport-policy":
      return gt`Remote access is limited to private, end-to-end encrypted transports, so webhooks through the relay stay closed.`;
    case "off":
    case "waiting":
    case "open":
      return null;
  }
}

export function relayMcpProblem(status: K3RelayHookIngressStatus, gt: GT): string | null {
  switch (status) {
    case "unsupported":
      return gt`This relay does not accept external MCP connections. Its operator can turn them on with ${{ setting: "MCP_INGRESS=1" }}.`;
    case "transport-policy":
      return gt`Remote access is limited to private, end-to-end encrypted transports, so external MCP through the relay stays closed.`;
    case "off":
    case "waiting":
    case "open":
      return null;
  }
}

export interface K3RelaySettingsActions {
  readonly setEnabled: (enabled: boolean) => void;
  readonly setNotifications: (notifications: boolean) => void;
  readonly setWebhooks: (webhooks: boolean) => void;
  readonly setMcp: (mcp: boolean) => void;
  readonly setRelayUrl: (relayUrl: string) => void;
  readonly createOffer: () => void;
  readonly cancelOffer: () => void;
  /** With the compared code, or without one when the host offered one tap. */
  readonly approve: (deviceId: string, confirmationCode?: string) => void;
  readonly reject: () => void;
  readonly revoke: (deviceId: string) => void;
  readonly rename: (deviceId: string, name: string) => void;
  readonly setInvite: (deviceId: string, invite: boolean) => void;
}

/** Stateless, so each state (pending approval, revoked, off) renders directly in tests. */
export function K3RelaySettingsView({
  renderAccount,
  state,
  offer,
  networkAccessEnabled,
  canWrite,
  busy,
  showExternalMcp = true,
  actions,
}: {
  readonly renderAccount?: (advanced: HTMLDivElement | null) => ReactNode;
  readonly state: K3RelayHostState;
  /** The link from this client's own `createPairingOffer`; the host never broadcasts the secret. */
  readonly offer: K3RelayPairingOffer | null;
  readonly networkAccessEnabled: boolean;
  readonly canWrite: boolean;
  readonly busy: boolean;
  readonly showExternalMcp?: boolean;
  readonly actions: K3RelaySettingsActions;
}) {
  const gt = useGT();
  const [advanced, setAdvanced] = useState<HTMLDivElement | null>(null);
  const [relayUrlDraft, setRelayUrlDraft] = useState<string | null>(null);
  const displayedRelayUrl = relayUrlDraft ?? state.relayUrl;
  const [showLink, setShowLink] = useState(false);
  const [renaming, setRenaming] = useState<{ deviceId: string; name: string } | null>(null);
  const { copyToClipboard: copyMcpUrl, isCopied: mcpUrlCopied } = useCopyToClipboard({
    timeout: 1500,
    target: namedClipboardTarget("MCP URL"),
  });
  const mcpUrl = state.mcp ? state.mcpIngress.mcpUrl : null;
  const disabled = !canWrite || busy;
  const activeDevices = state.devices.filter((device) => device.status === "active");
  const connected = activeDevices.filter((device) => device.connectedSessions > 0);
  const revokedDevices = state.devices.filter((device) => device.status === "revoked");
  const pending = state.pairing.phase === "awaiting-approval" ? state.pairing : null;
  const pendingPanel = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 設定の下部を見ているときも新しい承認要求を画面内に表示する。
  useEffect(() => {
    if (pending?.deviceId) pendingPanel.current?.scrollIntoView({ block: "nearest" });
  }, [pending?.deviceId]);
  const nameOf = (deviceId: string | null) =>
    state.devices.find((device) => device.deviceId === deviceId)?.name ?? null;
  const introduction = state.introduction.phase === "idle" ? null : state.introduction;
  const openOffer =
    state.pairing.phase === "open" && offer !== null && offer.expiresAt === state.pairing.expiresAt
      ? offer
      : null;

  const renderDevice = (device: K3RelayDevice) => (
    <div key={device.deviceId} className={ITEM_ROW_CLASSNAME} data-testid="k3relay-device">
      <div className={ITEM_ROW_INNER_CLASSNAME}>
        <div className="min-w-0 flex-1 space-y-0.5">
          {renaming?.deviceId === device.deviceId ? (
            <form
              className="flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                actions.rename(device.deviceId, renaming.name);
                setRenaming(null);
              }}
            >
              <Input
                value={renaming.name}
                onChange={(event) => setRenaming({ ...renaming, name: event.target.value })}
                maxLength={64}
                aria-label={gt`Device name`}
                autoFocus
              />
              <Button type="submit" size="xs" disabled={renaming.name.trim() === ""}>
                <T>Save</T>
              </Button>
            </form>
          ) : (
            <p className="truncate text-sm font-medium text-foreground">{device.name}</p>
          )}
          {device.approvedVia === "introduction" ? (
            <p className="text-xs text-muted-foreground" data-testid="k3relay-device-introduced">
              {nameOf(device.introducedBy) === null ? (
                <T>Added by introduction from another device</T>
              ) : (
                <T>
                  Added by introduction from <Var>{nameOf(device.introducedBy)}</Var>
                </T>
              )}
            </p>
          ) : null}
          <p className="text-xs text-muted-foreground">
            {device.status === "active" && device.notifications ? (
              <span className="me-1" data-testid="k3relay-device-notifications">
                <T>Notifications on ·</T>
              </span>
            ) : null}
            {device.revokedAt !== null && device.status === "revoked" ? (
              <T>
                Revoked <Var>{formatTime(device.revokedAt)}</Var>
              </T>
            ) : device.lastSeenAt !== null ? (
              <T>
                Approved <Var>{formatTime(device.createdAt)}</Var> · last seen{" "}
                <Var>{formatTime(device.lastSeenAt)}</Var>
              </T>
            ) : (
              <T>
                Approved <Var>{formatTime(device.createdAt)}</Var>
              </T>
            )}
          </p>
        </div>
        {device.status === "active" && renaming?.deviceId !== device.deviceId ? (
          <div className="flex shrink-0 items-center gap-2">
            {device.approvedVia === "introduction" ? null : (
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Switch
                  checked={device.permissions.includes("devices:invite")}
                  disabled={disabled}
                  onCheckedChange={(checked) => actions.setInvite(device.deviceId, checked)}
                  aria-label={gt`Let ${{ name: device.name }} introduce devices`}
                />
                <T>Can introduce</T>
              </label>
            )}
            <Button
              size="xs"
              variant="ghost-muted"
              disabled={disabled}
              onClick={() => setRenaming({ deviceId: device.deviceId, name: device.name })}
            >
              <T>Rename</T>
            </Button>
            <Button
              size="xs"
              variant="destructive-outline"
              disabled={disabled}
              onClick={() => actions.revoke(device.deviceId)}
            >
              <T>Revoke</T>
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );

  return (
    <SettingsSection
      id="k3-relay"
      // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
      title="K3 Connect"
      icon={<RadioTowerIcon aria-hidden className="size-4" />}
    >
      <MobileAppSettingsRow inRelay />
      {pending !== null ? (
        <div
          role="status"
          className="space-y-3 rounded-lg border border-primary/40 bg-primary/5 p-3"
          ref={pendingPanel}
          data-testid="k3relay-pending"
        >
          <p className="text-sm font-medium text-foreground">
            <T>
              <Var>{pending.deviceName}</Var> wants to connect
            </T>
          </p>
          {pending.approval === "one-tap" ? (
            <p className="text-xs leading-relaxed text-muted-foreground">
              <T>
                It arrived while Add device was open, so one tap approves it. Approve only if the
                new device is in your hands.
              </T>
            </p>
          ) : (
            <>
              <p className="font-mono text-2xl font-semibold tracking-widest text-foreground tabular-nums">
                {pending.confirmationCode}
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                <T>
                  Approve only if the new device is in your hands and shows this exact code. A
                  different code means someone else is pairing: reject it.
                </T>
              </p>
            </>
          )}
          <div className="flex gap-2">
            <Button
              size="xs"
              variant="destructive-outline"
              disabled={disabled}
              onClick={actions.reject}
            >
              <T>Reject</T>
            </Button>
            <Button
              size="xs"
              disabled={disabled}
              onClick={() =>
                actions.approve(
                  pending.deviceId,
                  pending.approval === "one-tap" ? undefined : pending.confirmationCode,
                )
              }
            >
              <T>Approve</T>
            </Button>
          </div>
        </div>
      ) : null}
      {!state.policyAllowed ? (
        <SettingsRow
          title={gt`Turned off by your organization`}
          description={gt`A managed policy does not allow relay connections on this machine.`}
        />
      ) : null}
      {activeDevices.length > 0 && state.reachableWhenNetworkAccessOff && !networkAccessEnabled ? (
        <SettingsRow
          title={gt`Network access is off`}
          description={gt`Devices paired through the relay can still reach this machine. Revoke them below to stop that.`}
        />
      ) : null}
      {state.policyAllowed && state.enabled && !state.transportPolicyAllowed ? (
        <SettingsRow
          title={gt`K3 Connect connections are being refused`}
          description={gt`"Private transports only" is on. Devices can still pair, but they can't connect through K3 Connect until you turn it off.`}
          control={
            <Button
              size="xs"
              variant="outline"
              render={<Link to="/settings/access" search={true} hash="private-transports-only" />}
            >
              <T>Go to the setting</T>
            </Button>
          }
        />
      ) : null}
      {state.policyAllowed && state.enabled && state.error !== null ? (
        <SettingsRow
          title={gt`The relay reported a problem`}
          description={errorText(state.error, gt)}
        />
      ) : null}
      {state.policyAllowed && (
        <div className="flex flex-wrap items-start gap-3 px-4 py-4">
          {!pending && !openOffer && (
            <div className="min-w-0 flex-1 basis-60 space-y-1.5">
              <Button
                size="sm"
                disabled={disabled}
                onClick={() => {
                  setShowLink(false);
                  actions.createOffer();
                }}
              >
                <QrCodeIcon />
                <T>Pair with a QR code</T>
              </Button>
              <p className="text-xs text-muted-foreground">
                <T>
                  Scan with your phone and compare the codes on both screens. No sign-in required.
                </T>
              </p>
            </div>
          )}
          {renderAccount?.(advanced)}
        </div>
      )}
      {state.enabled && !pending && openOffer !== null && (
        <div className={ITEM_ROW_CLASSNAME}>
          <div className="space-y-3" data-testid="k3relay-offer">
            <p className="text-sm font-medium text-foreground">
              <T>Scan with the new device</T>
            </p>
            <div className="flex justify-center rounded-xl border border-border/60 bg-muted/30 p-4">
              <QRCodeSvg
                value={openOffer.link}
                size={148}
                level="M"
                marginSize={2}
                title={gt`Relay pairing code. Scan it with the new device`}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              <T>
                Valid until <Var>{formatTime(openOffer.expiresAt)}</Var>. Scanning in person is
                safest.
              </T>
            </p>
            {showLink ? (
              <div className="space-y-2">
                <Alert variant="warning">
                  <AlertTriangleIcon aria-hidden />
                  <AlertDescription>
                    <T>
                      Anyone who gets this link before the new device uses it can try to pair in its
                      place. Send it only over a channel you trust, and still compare the codes
                      before approving.
                    </T>
                  </AlertDescription>
                </Alert>
                <Input
                  readOnly
                  value={openOffer.link}
                  onFocus={(event) => event.target.select()}
                  aria-label={gt`Relay pairing link`}
                  spellCheck={false}
                />
              </div>
            ) : (
              <Button size="xs" variant="ghost-muted" onClick={() => setShowLink(true)}>
                <T>Show as a link instead</T>
              </Button>
            )}
            <Button size="xs" variant="outline" disabled={disabled} onClick={actions.cancelOffer}>
              <T>Cancel</T>
            </Button>
          </div>
        </div>
      )}
      {introduction !== null ? (
        <div className={ITEM_ROW_CLASSNAME} data-testid="k3relay-introduction">
          <p className="text-sm text-foreground">
            {introduction.deviceName === null ? (
              <T>
                <Var>{nameOf(introduction.introducerDeviceId) ?? "?"}</Var> is introducing a new
                device
              </T>
            ) : (
              <T>
                <Var>{nameOf(introduction.introducerDeviceId) ?? "?"}</Var> is introducing{" "}
                <Var>{introduction.deviceName}</Var>
              </T>
            )}
          </p>
          <p className="text-xs text-muted-foreground">
            <T>
              Devices that can introduce add new devices after comparing a code on both screens.
              Revoke the device here if you did not expect this.
            </T>
          </p>
        </div>
      ) : null}
      {connected.length > 0 && (
        <div
          className="flex flex-wrap items-center gap-2 px-4 py-3 text-sm"
          data-testid="connected-phones"
        >
          <span>{gt`Connected devices: ${{ count: connected.length }}`}</span>
          {connected.map((device) => (
            <Badge key={device.deviceId} variant="outline">
              <span className="size-2 rounded-full bg-success" />
              {device.name}
            </Badge>
          ))}
        </div>
      )}
      {showExternalMcp && state.enabled && state.policyAllowed ? (
        <SettingsRow
          title={gt`External MCP endpoint (/mcp)`}
          description={gt`Exposes a public HTTPS URL for external AI apps (such as Gemini Web or Claude Web). Off by default; when enabled, the relay forwards OAuth and MCP traffic over TLS without storing or logging requests or tokens.`}
          status={
            state.mcp && state.mcpIngress.status === "open" ? (
              <Badge variant="success">{gt({ context: "relay mcp status" })`Open`}</Badge>
            ) : state.mcp && state.mcpIngress.status === "waiting" ? (
              <Badge variant="outline">{gt({ context: "relay mcp status" })`Waiting`}</Badge>
            ) : null
          }
          control={
            <Switch
              checked={state.mcp}
              disabled={disabled}
              onCheckedChange={(checked) => actions.setMcp(checked)}
              aria-label={gt`Turn external MCP endpoint on or off`}
            />
          }
        />
      ) : null}
      {showExternalMcp &&
      state.enabled &&
      state.policyAllowed &&
      relayMcpProblem(state.mcpIngress.status, gt) ? (
        <SettingsRow
          title={gt`External MCP through the relay is closed`}
          description={relayMcpProblem(state.mcpIngress.status, gt)}
        />
      ) : null}
      {showExternalMcp && state.enabled && state.policyAllowed && mcpUrl !== null ? (
        <div className={ITEM_ROW_CLASSNAME}>
          <div className={ITEM_ROW_INNER_CLASSNAME}>
            <div className="flex min-w-0 flex-1 items-center gap-2">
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
          </div>
        </div>
      ) : null}
      <AdvancedSettings targetIds={[]} keepsState>
        <SettingsRow
          title={gt`Connect safely from any network`}
          description={gt`Connect safely to K3 Code on your home PC or server from your phone or a browser anywhere. Regular actions, chats, and notifications are end-to-end encrypted and cannot be read by the relay server.`}
          status={
            <Badge variant={statusVariant(state.status)} data-testid="k3relay-status">
              {statusLabel(state.status, gt)}
            </Badge>
          }
          control={
            <Switch
              checked={state.enabled}
              disabled={disabled || !state.policyAllowed}
              onCheckedChange={(checked) => actions.setEnabled(checked)}
              aria-label={gt`Turn K3 Connect on or off`}
            />
          }
        />
        <div ref={setAdvanced} className="empty:hidden" />
        {activeDevices.length > 0 ? (
          <p className="px-4 pt-2 text-xs text-muted-foreground">
            <T>
              A device that can introduce adds your other devices with one code comparison, and can
              revoke ordinary devices if one is lost. Devices it adds cannot introduce.
            </T>
          </p>
        ) : null}
        {activeDevices.map(renderDevice)}
        {revokedDevices.map(renderDevice)}
        {state.enabled && state.policyAllowed ? (
          <SettingsRow
            title={gt`Notifications through the relay`}
            description={gt`Paired phones that turn on relay notifications hear about approvals, input requests and finished or failed runs. Each notification is end-to-end encrypted to its device; the relay, Apple and Google cannot read it, and it never carries thread titles or file contents.`}
            control={
              <Switch
                checked={state.notifications}
                disabled={disabled}
                onCheckedChange={(checked) => actions.setNotifications(checked)}
                aria-label={gt`Turn relay notifications on or off`}
              />
            }
          />
        ) : null}

        {state.enabled && state.policyAllowed ? (
          <SettingsRow
            title={gt`Webhooks through the relay`}
            description={gt`Gives automation webhooks a public URL on the relay. Unlike connections from your devices, webhooks are not end-to-end encrypted: the relay can read what senders post, though it neither stores nor logs it. While this machine is offline, senders get 503 and retry on their own.`}
            status={
              state.webhooks && state.hookIngress.status === "open" ? (
                <Badge variant="success">{gt({
                  context: "relay webhook status",
                })`Receiving`}</Badge>
              ) : state.webhooks && state.hookIngress.status === "waiting" ? (
                <Badge variant="outline">{gt({ context: "relay webhook status" })`Waiting`}</Badge>
              ) : null
            }
            control={
              <Switch
                checked={state.webhooks}
                disabled={disabled}
                onCheckedChange={(checked) => actions.setWebhooks(checked)}
                aria-label={gt`Turn relay webhooks on or off`}
              />
            }
          />
        ) : null}
        {state.enabled &&
        state.policyAllowed &&
        relayWebhookProblem(state.hookIngress.status, gt) ? (
          <SettingsRow
            title={gt`Webhooks through the relay are closed`}
            description={relayWebhookProblem(state.hookIngress.status, gt)}
          />
        ) : null}
        <SettingsRow
          title={gt`Connection server`}
          description={
            state.relayUrl === DEFAULT_K3_RELAY_URL
              ? gt`Sign in on both devices with the same Kinocode account, or pair using a QR code.`
              : gt`Self-host (No account needed · Full parity): Connected to your own k3-relay server without using a Kinocode account or official servers.`
          }
          control={
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="xs"
                variant={displayedRelayUrl === DEFAULT_K3_RELAY_URL ? "default" : "outline"}
                disabled={disabled}
                onClick={() => {
                  setRelayUrlDraft(null);
                  if (state.relayUrl !== DEFAULT_K3_RELAY_URL) {
                    actions.setRelayUrl(DEFAULT_K3_RELAY_URL);
                  }
                }}
              >
                <T>Kinocode Cloud</T>
              </Button>
              <Button
                size="xs"
                variant={displayedRelayUrl !== DEFAULT_K3_RELAY_URL ? "default" : "outline"}
                disabled={disabled}
                onClick={() => {
                  if (displayedRelayUrl === DEFAULT_K3_RELAY_URL) {
                    setRelayUrlDraft("wss://");
                  }
                }}
              >
                <T>Self-host (k3-relay)</T>
              </Button>
            </div>
          }
        />
        {displayedRelayUrl !== DEFAULT_K3_RELAY_URL ? (
          <SettingsRow
            title={gt`Self-host k3-relay address`}
            description={gt`Specify the WebSocket URL of your self-hosted k3-relay instance (e.g. wss://relay.example). Devices paired before keep using the server they were paired with.`}
            control={
              <form
                className="flex w-full items-center gap-2 sm:w-80"
                onSubmit={(event) => {
                  event.preventDefault();
                  const nextUrl = displayedRelayUrl.trim();
                  setRelayUrlDraft(null);
                  actions.setRelayUrl(nextUrl);
                }}
              >
                <Input
                  value={displayedRelayUrl}
                  onChange={(event) => setRelayUrlDraft(event.target.value)}
                  disabled={disabled}
                  spellCheck={false}
                  aria-label={gt`Relay server address`}
                />
                {relayUrlDraft !== null ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={disabled}
                    onClick={() => setRelayUrlDraft(null)}
                  >
                    <T>Cancel</T>
                  </Button>
                ) : null}
                <Button
                  type="submit"
                  size="xs"
                  variant="outline"
                  disabled={
                    disabled ||
                    displayedRelayUrl.trim() === "" ||
                    displayedRelayUrl.trim() === state.relayUrl
                  }
                >
                  <T>Save</T>
                </Button>
              </form>
            }
          />
        ) : null}
      </AdvancedSettings>
    </SettingsSection>
  );
}

/** The host's relay settings, shown once the host streams its relay state. */
interface K3RelaySettingsProps {
  readonly accountConnections?: ReactNode;
  readonly localHost: boolean;
  readonly environmentId: EnvironmentId;
  readonly canWrite: boolean;
  readonly networkAccessEnabled: boolean;
  readonly showExternalMcp?: boolean;
}

export function K3RelaySettings(props: K3RelaySettingsProps) {
  return (
    <K3RelaySettingsPanel
      {...props}
      relay={useK3RelayHostState(props.environmentId)}
      host={useK3RelayHostActions(props.environmentId)}
      Account={K3RelayAccountSettings}
    />
  );
}

export function K3RelaySettingsPanel({
  accountConnections,
  localHost,
  environmentId,
  canWrite,
  networkAccessEnabled,
  showExternalMcp = true,
  relay: { state, error },
  host,
  Account,
}: K3RelaySettingsProps & {
  readonly relay: ReturnType<typeof useK3RelayHostState>;
  readonly host: ReturnType<typeof useK3RelayHostActions>;
  readonly Account: typeof K3RelayAccountSettings;
}) {
  const gt = useGT();
  const [requestSignIn, setRequestSignIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [offer, setOffer] = useState<K3RelayPairingOffer | null>(null);
  if (state === null) {
    return (
      <SettingsSection id="k3-relay" title={gt`Relay`}>
        <MobileAppSettingsRow inRelay />
        {error !== null && (
          <SettingsRow title={gt`Could not load the relay settings`} description={error} />
        )}
      </SettingsSection>
    );
  }
  const run =
    <A extends ReadonlyArray<unknown>, B>(
      title: string,
      action: (...args: A) => K3RelayHostCall<B>,
      onSuccess?: (value: B) => void,
    ) =>
    (...args: A) => {
      setBusy(true);
      void action(...args)
        .then((result) => {
          if (result.ok) onSuccess?.(result.value);
          else if (result.error !== null) {
            toastManager.add(
              stackedThreadToast({ type: "error", title, description: result.error }),
            );
          }
        })
        .finally(() => setBusy(false));
    };
  const actions = {
    setEnabled: (enabled) => {
      setRequestSignIn(false);
      run(gt`Could not change the relay`, host.setEnabled)(enabled);
    },
    setNotifications: run(gt`Could not change relay notifications`, host.setNotifications),
    setWebhooks: run(gt`Could not change relay webhooks`, host.setWebhooks),
    setMcp: run(gt`Could not change external MCP endpoint`, host.setMcp),
    setRelayUrl: (url) => {
      setRequestSignIn(false);
      run(gt`Could not save the relay address`, host.setRelayUrl)(url);
    },
    createOffer: run(
      gt`Could not create a pairing code`,
      async () => {
        setRequestSignIn(false);
        if (!state.enabled) {
          const result = await host.setEnabled(true);
          if (!result.ok) return result;
        }
        return host.createOffer();
      },
      setOffer,
    ),
    cancelOffer: run(gt`Could not cancel pairing`, host.cancelOffer, () => setOffer(null)),
    approve: run(gt`Could not approve the device`, host.approve),
    reject: run(gt`Could not reject the device`, host.reject),
    revoke: run(gt`Could not revoke the device`, host.revoke),
    rename: run(gt`Could not rename the device`, host.rename),
    setInvite: run(gt`Could not change what the device may do`, host.setInvite),
  } satisfies K3RelaySettingsActions;
  return (
    <K3RelaySettingsView
      renderAccount={(advanced) => (
        <>
          {!state.enabled && localHost && state.relayUrl === DEFAULT_K3_RELAY_URL && (
            <KinocodeConnectionButton
              disabled={!canWrite || busy}
              onClick={() =>
                run(gt`Could not change the relay`, host.setEnabled, () => setRequestSignIn(true))(
                  true,
                )
              }
            />
          )}
          <Account
            advanced={advanced}
            accountConnections={accountConnections}
            devices={state.devices}
            hostId={state.hostId}
            connectedDevices={state.connectedDevices}
            environmentId={environmentId}
            canWrite={canWrite && state.policyAllowed}
            localHost={localHost}
            online={state.enabled && state.status === "connected" && state.registered}
            official={state.relayUrl === DEFAULT_K3_RELAY_URL}
            requestSignIn={requestSignIn}
            onConsumed={() => setRequestSignIn(false)}
          />
        </>
      )}
      state={state}
      offer={offer}
      networkAccessEnabled={networkAccessEnabled}
      canWrite={canWrite}
      busy={busy}
      showExternalMcp={showExternalMcp}
      actions={actions}
    />
  );
}
