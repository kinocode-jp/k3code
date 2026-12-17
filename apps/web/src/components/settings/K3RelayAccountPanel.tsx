import { reserveSignInTab, openSignInPage } from "~/k3relay/signInBrowser";
import { RegistryContext, useAtom, useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  type K3RelayAccountHost,
  type K3RelayAccountHostRequest,
  type K3RelayAccountScreenError,
  automaticAccountHost,
  k3relayAccountCallbackMatches,
  k3relayAccountScreenError,
  k3relayAccountScreenErrorText,
  k3relayAccountSignInChoices,
  k3relayAccountWebRedirect,
} from "@t3tools/client-runtime/k3relay";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { DEFAULT_K3_RELAY_URL, type EnvironmentId } from "@t3tools/contracts";
import { ACCOUNT_APP_REDIRECT, type AccountProvider } from "@t3tools/shared/relay";
import { RadioTowerIcon, ShieldCheckIcon } from "lucide-react";
import { T, useGT, useMessages, Var } from "gt-react";
import { useContext, useEffect, useEffectEvent, useRef, useState } from "react";

import { k3relayAccount } from "~/connection/onboarding";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { m } from "~/i18n/messages";
import {
  type WebK3RelayAccountEvent,
  type WebK3RelayAccountScreen,
  abortK3RelayConnect,
  clearK3RelayConnectAbort,
  dispatchK3RelayAccount,
  isCurrentK3RelayConnectAbort,
  k3relayAccountScreenAtom,
  k3relayHostRequestsAtom,
  k3relayRemovingHostIdAtom,
  listenForK3RelayAccountCallbacks,
  pendingK3RelayAccountCallbackAtom,
  registerK3RelayConnectAbort,
} from "~/k3relay/accountSignIn";
import { useAtomCommand } from "../../state/use-atom-command";
import { Alert, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";

const EXTERNAL_PROVIDER_NAMES: Record<Exclude<AccountProvider, "kinocode">, string> = {
  github: "GitHub",
  google: "Google",
  apple: "Apple",
};

function providerName(provider: AccountProvider, gt: ReturnType<typeof useGT>): string {
  return provider === "kinocode" ? gt`Kinocode` : EXTERNAL_PROVIDER_NAMES[provider];
}

/** Host ids are long; the start is enough to tell a few machines apart until the host names itself. */
const shortHostId = (hostId: string) => hostId.slice(0, 10);

const hostSortRank = (host: K3RelayAccountHost) =>
  host.online === true ? 0 : host.online === false ? 2 : 1;

const sortAccountHosts = (hosts: ReadonlyArray<K3RelayAccountHost>) =>
  hosts.toSorted((left, right) => hostSortRank(left) - hostSortRank(right));

export interface K3RelayAccountPanelActions {
  readonly changeRelayUrl: (relayUrl: string) => void;
  readonly retryOffer: () => void;
  readonly signIn: (provider: AccountProvider) => void;
  readonly cancelSignIn: () => void;
  readonly signOut: () => void;
  readonly refreshHosts: () => void;
  readonly connect: (host: K3RelayAccountHost) => void;
  readonly cancelConnect?: () => void;
  readonly removeHost?: (hostId: string) => void;
  readonly approveHostRequest?: (requestId: string, hk: string) => void;
  readonly rejectHostRequest?: (requestId: string) => void;
}

/** Stateless apart from the relay field being edited, so tests render each step directly. */
export function K3RelayAccountView({
  state,
  canReturn,
  deviceName,
  savedHostIds,
  savedHostLabels,
  browserFailed = false,
  hostRequests = [],
  decidingRequestId = null,
  removingHostId = null,
  onDeviceNameChange,
  actions,
}: {
  readonly state: WebK3RelayAccountScreen;
  /** Whether the browser can come back here; false on a plain-HTTP address the relay can't allow. */
  readonly canReturn: boolean;
  readonly browserFailed?: boolean;
  readonly deviceName: string;
  readonly savedHostIds: ReadonlySet<string>;
  readonly savedHostLabels?: ReadonlyMap<string, string> | undefined;
  readonly hostRequests?: ReadonlyArray<K3RelayAccountHostRequest>;
  readonly decidingRequestId?: string | null;
  readonly removingHostId?: string | null;
  readonly onDeviceNameChange: (name: string) => void;
  readonly actions: K3RelayAccountPanelActions;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const [relayDraft, setRelayDraft] = useState<string | null>(null);
  const [confirmRemoveHostId, setConfirmRemoveHostId] = useState<string | null>(null);
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const errorText = (error: K3RelayAccountScreenError) =>
    k3relayAccountScreenErrorText(error, resolve);
  const isOfficialCloud =
    state.relayUrl === DEFAULT_K3_RELAY_URL ||
    state.relayUrl === DEFAULT_K3_RELAY_URL.replace(/^wss:/u, "https:");
  const pendingRequests = hostRequests.filter((req) => req.status === "pending");

  return (
    <div className="space-y-4">
      {state.kind === "signed-out" ? (
        <div className="flex gap-3 rounded-md border border-border/60 bg-muted/30 px-3 py-2.5">
          <ShieldCheckIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="space-y-1 text-xs leading-relaxed text-muted-foreground">
            <p>
              <T>
                An account only lets this device into the relay and lists your hosts. To use a host,
                you still approve this device on that host.
              </T>
            </p>
            <p>
              <T>The relay does not store your email address or name.</T>
            </p>
            <p>
              <T>
                Turn on two-step verification with your sign-in provider to protect the account.
              </T>
            </p>
          </div>
        </div>
      ) : null}

      {state.kind === "signed-out" ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="xs"
              variant={isOfficialCloud && relayDraft === null ? "default" : "outline"}
              disabled={state.signIn !== null}
              onClick={() => {
                setRelayDraft(null);
                if (!isOfficialCloud) actions.changeRelayUrl(DEFAULT_K3_RELAY_URL);
              }}
            >
              <T>Kinocode Cloud</T>
            </Button>
            <Button
              size="xs"
              variant={!isOfficialCloud || relayDraft !== null ? "default" : "outline"}
              disabled={state.signIn !== null}
              onClick={() => setRelayDraft(state.relayUrl)}
            >
              <T>Self-host (k3-relay)</T>
            </Button>
          </div>
          {relayDraft === null ? (
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted-foreground">
              <RadioTowerIcon aria-hidden className="size-3 shrink-0" />
              <span>
                <T>
                  Server:{" "}
                  <span className="font-mono break-all text-foreground">
                    <Var>{state.relayUrl}</Var>
                  </span>
                </T>
              </span>
              <Button
                size="micro"
                variant="ghost"
                disabled={state.signIn !== null}
                onClick={() => setRelayDraft(state.relayUrl)}
              >
                <T>Change</T>
              </Button>
            </p>
          ) : (
            <form
              className="flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const next = relayDraft.trim();
                setRelayDraft(null);
                if (next !== "" && next !== state.relayUrl) actions.changeRelayUrl(next);
              }}
            >
              <Input
                value={relayDraft}
                onChange={(event) => setRelayDraft(event.target.value)}
                spellCheck={false}
                autoComplete="off"
                aria-label={gt`Relay server address`}
              />
              <Button type="submit" size="xs" variant="outline">
                <T>Save</T>
              </Button>
              <Button type="button" size="xs" variant="ghost" onClick={() => setRelayDraft(null)}>
                <T>Cancel</T>
              </Button>
            </form>
          )}

          {!canReturn ? (
            <Alert variant="warning">
              <AlertDescription>
                <T>
                  Signing in from this address is not possible: the relay only returns to HTTPS
                  pages and to this computer. Open K3 Code over HTTPS or on localhost, or pair with
                  a link or QR code instead.
                </T>
              </AlertDescription>
            </Alert>
          ) : state.signIn?.step === "waiting" ? (
            <div className="space-y-3 rounded-lg border border-border/60 px-4 py-4" role="status">
              <p className="flex items-center gap-2 text-sm text-foreground">
                <Spinner className="size-3" />
                {gt`Finish signing in with ${{ provider: providerName(state.signIn.provider, gt) }} in your browser.`}
              </p>
              {browserFailed ? (
                <p role="alert">
                  <T>Unable to open link.</T>
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button
                  size="xs"
                  variant="outline"
                  render={
                    <a href={state.signIn.pending.authorizeUrl} target="_blank" rel="noreferrer" />
                  }
                >
                  <T>Open the sign-in page again</T>
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    if (state.signIn?.step === "waiting")
                      void copyToClipboard(state.signIn.pending.authorizeUrl, undefined);
                  }}
                >
                  {isCopied ? <T>Copied</T> : <T>Copy link</T>}
                </Button>
                <Button size="xs" variant="ghost" onClick={actions.cancelSignIn}>
                  <T>Cancel</T>
                </Button>
              </div>
            </div>
          ) : state.offer.status === "loading" || state.offer.status === "idle" ? (
            <p className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
              <Spinner className="size-3" />
              <T>Checking which sign-ins the relay offers…</T>
            </p>
          ) : state.offer.status === "failed" ? (
            <div className="space-y-2">
              <p className="text-xs text-destructive">{errorText(state.offer.error)}</p>
              <Button size="xs" variant="outline" onClick={actions.retryOffer}>
                <T>Try again</T>
              </Button>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {k3relayAccountSignInChoices(state.offer.providers, "web").providers.map(
                (provider) => (
                  <Button
                    key={provider}
                    variant="outline"
                    className="w-full"
                    disabled={state.signIn !== null}
                    onClick={() => actions.signIn(provider)}
                  >
                    {state.signIn?.provider === provider
                      ? gt`Opening ${{ provider: providerName(provider, gt) }}…`
                      : gt`Sign in with ${{ provider: providerName(provider, gt) }}`}
                  </Button>
                ),
              )}
            </div>
          )}
        </>
      ) : (
        <>
          <div className="flex items-center gap-3 rounded-xl border border-border bg-muted/20 p-3">
            <ShieldCheckIcon className="size-5 shrink-0 text-primary" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-foreground">
                {gt`Signed in with ${{ provider: providerName(state.provider, gt) }}`}
              </p>
              <p className="truncate font-mono text-2xs text-muted-foreground">{state.relayUrl}</p>
            </div>
            <Button
              size="xs"
              variant="outline"
              disabled={state.connecting !== null || removingHostId !== null}
              onClick={() => {
                setConfirmRemoveHostId(null);
                actions.signOut();
              }}
            >
              <T>Sign out</T>
            </Button>
          </div>

          {pendingRequests.length > 0 ? (
            <div className="space-y-2">
              <p className="text-xs font-medium text-foreground">
                <T>Machines waiting to join</T>
              </p>
              <ul className="divide-y divide-border/60 rounded-md border border-border/60">
                {pendingRequests.map((req) => (
                  <li key={req.requestId} className="space-y-2 px-3 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground">
                          {req.hostName ?? shortHostId(req.hostId)}
                        </p>
                        {(req.platform || req.version) && (
                          <p className="text-2xs text-muted-foreground">
                            {[req.platform, req.arch, req.version].filter(Boolean).join(" · ")}
                          </p>
                        )}
                      </div>
                      <p className="font-mono text-sm font-semibold text-foreground">
                        {req.confirmationCode}
                      </p>
                    </div>
                    <div className="flex justify-end gap-2">
                      <Button
                        size="xs"
                        variant="destructive-outline"
                        disabled={decidingRequestId === req.requestId}
                        onClick={() => actions.rejectHostRequest?.(req.requestId)}
                      >
                        <T>Reject</T>
                      </Button>
                      <Button
                        size="xs"
                        disabled={decidingRequestId === req.requestId}
                        onClick={() => actions.approveHostRequest?.(req.requestId, req.hk)}
                      >
                        <T>Approve</T>
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {state.connecting?.step === "awaiting-approval" ? (
            <div className="space-y-3 rounded-lg border border-primary/40 bg-primary/5 px-4 py-4 text-center">
              <p className="text-xs font-medium text-muted-foreground">
                <T>Confirmation code</T>
              </p>
              <p
                className="font-mono text-3xl font-semibold tracking-widest text-foreground tabular-nums"
                data-testid="k3relay-account-confirmation-code"
              >
                {state.connecting.confirmationCode}
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                <T>
                  Check that the host shows exactly this code, then approve there. If the codes
                  differ, reject on the host: someone else may be pairing.
                </T>
              </p>
              <p
                className="flex items-center justify-center gap-2 text-xs text-muted-foreground"
                role="status"
              >
                <Spinner className="size-3" />
                <T>Waiting for the host to approve…</T>
              </p>
              <p className="text-2xs leading-relaxed text-muted-foreground">
                <T>
                  You can switch windows or apps to approve on the host; this connection will resume
                  automatically.
                </T>
              </p>
              {actions.cancelConnect ? (
                <div className="pt-1">
                  <Button size="xs" variant="ghost" onClick={actions.cancelConnect}>
                    <T>Cancel</T>
                  </Button>
                </div>
              ) : null}
            </div>
          ) : (
            <>
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium text-foreground">
                  <T>Name for this device</T>
                </span>
                <Input
                  value={deviceName}
                  onChange={(event) => onDeviceNameChange(event.target.value)}
                  maxLength={64}
                  disabled={state.connecting !== null}
                />
                <span className="mt-1 block text-2xs text-muted-foreground">
                  <T>Shown on the host's approval screen. The relay never sees it.</T>
                </span>
              </label>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-foreground">
                    <T>Hosts on this account</T>
                  </p>
                  <Button
                    size="micro"
                    variant="ghost"
                    disabled={
                      state.hosts.status === "loading" ||
                      state.connecting !== null ||
                      removingHostId !== null
                    }
                    onClick={() => {
                      setConfirmRemoveHostId(null);
                      actions.refreshHosts();
                    }}
                  >
                    <T>Refresh</T>
                  </Button>
                </div>
                {state.hosts.status === "loading" ? (
                  <p
                    className="flex items-center gap-2 text-xs text-muted-foreground"
                    role="status"
                  >
                    <Spinner className="size-3" />
                    <T>Loading your hosts…</T>
                  </p>
                ) : state.hosts.status === "failed" ? (
                  <p className="text-xs text-destructive">{errorText(state.hosts.error)}</p>
                ) : state.hosts.hosts.length === 0 ? (
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    <T>
                      No hosts on this account yet. On the host, open Settings › Relay and sign in
                      with the same account.
                    </T>
                  </p>
                ) : (
                  <ul className="divide-y divide-border/60 rounded-md border border-border/60">
                    {sortAccountHosts(state.hosts.hosts).map((host) => {
                      const saved = savedHostIds.has(host.hostId);
                      const connecting = state.connecting?.hostId === host.hostId;
                      const removing = removingHostId === host.hostId;
                      const removingAny = removingHostId !== null;
                      const confirmingRemove =
                        state.connecting === null &&
                        !removingAny &&
                        confirmRemoveHostId === host.hostId;
                      const label = savedHostLabels?.get(host.hostId) ?? host.hostName ?? null;
                      return (
                        <li
                          key={host.hostId}
                          className="flex items-center justify-between gap-3 px-3 py-2"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-foreground">
                              {label ?? (
                                <T>
                                  Host{" "}
                                  <span className="font-mono">
                                    <Var>{shortHostId(host.hostId)}</Var>
                                  </span>
                                </T>
                              )}
                            </p>
                            <p className="flex flex-wrap items-center gap-2 text-2xs text-muted-foreground">
                              {label !== null ? (
                                <span className="font-mono">{shortHostId(host.hostId)}</span>
                              ) : null}
                              {host.online === true ? (
                                <span className="text-success-foreground">
                                  {gt({ context: "host connection status" })`Online`}
                                </span>
                              ) : host.online === false ? (
                                <span>{gt({ context: "host connection status" })`Offline`}</span>
                              ) : null}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {confirmingRemove ? (
                              <>
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  disabled={removingAny || state.connecting !== null}
                                  onClick={() => setConfirmRemoveHostId(null)}
                                >
                                  <T>Cancel</T>
                                </Button>
                                <Button
                                  size="xs"
                                  variant="destructive"
                                  disabled={removingAny || state.connecting !== null}
                                  onClick={() => {
                                    setConfirmRemoveHostId(null);
                                    actions.removeHost?.(host.hostId);
                                  }}
                                >
                                  {gt({
                                    context: "verb, confirms removing a host from the account",
                                  })`Remove`}
                                </Button>
                              </>
                            ) : (
                              <>
                                <Button
                                  size="xs"
                                  variant="outline"
                                  disabled={
                                    saved ||
                                    removingAny ||
                                    state.connecting !== null ||
                                    deviceName.trim() === ""
                                  }
                                  onClick={() => {
                                    setConfirmRemoveHostId(null);
                                    actions.connect(host);
                                  }}
                                >
                                  {saved
                                    ? gt({
                                        context: "an environment already on this device",
                                      })`Added`
                                    : connecting
                                      ? state.connecting?.step === "redeeming"
                                        ? gt`Signing in…`
                                        : gt`Connecting…`
                                      : gt({ context: "verb, connects to a host" })`Connect`}
                                </Button>
                                {actions.removeHost ? (
                                  <Button
                                    size="xs"
                                    variant="ghost"
                                    disabled={removingAny || state.connecting !== null}
                                    onClick={() => setConfirmRemoveHostId(host.hostId)}
                                  >
                                    {removing
                                      ? gt`Removing…`
                                      : gt({
                                          context: "verb, removes a host from the account",
                                        })`Remove`}
                                  </Button>
                                ) : null}
                              </>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <p className="text-2xs text-muted-foreground">
                  <T>
                    Offline or older hosts are shown by their ID. Remove stale hosts you no longer
                    use.
                  </T>
                </p>
              </div>
            </>
          )}
          {!state.connecting ? (
            <details>
              <summary className="cursor-pointer text-xs text-muted-foreground">
                <T>Headless server enrollment</T>
              </summary>{" "}
              <div className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-muted/20 px-3 py-2">
                <div className="min-w-0">
                  <p className="text-2xs font-medium text-muted-foreground">
                    <T>Headless server enrollment</T>
                  </p>
                  <p className="truncate font-mono text-2xs text-foreground">
                    {/* oxlint-disable-next-line t3code/no-untranslated-copy -- CLI command */}
                    {`k3 connect --for ${state.session.accountId}`}
                  </p>
                </div>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    copyToClipboard(`k3 connect --for ${state.session.accountId}`, undefined)
                  }
                >
                  {isCopied ? <T>Copied</T> : <T>Copy</T>}
                </Button>
              </div>
            </details>
          ) : null}
        </>
      )}

      {state.error !== null ? (
        <Alert variant="error">
          <AlertDescription>{errorText(state.error)}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}

const screenError = (result: {
  readonly cause: Parameters<typeof squashAtomCommandFailure>[0]["cause"];
}): K3RelayAccountScreenError => {
  const error = squashAtomCommandFailure(result);
  return (
    k3relayAccountScreenError(error) ??
    (error instanceof Error
      ? { kind: "message", message: thrownErrorMessage(error, m) ?? error.message }
      : { kind: "account", reason: "sign-in-failed" })
  );
};

const isSessionExpired = (error: K3RelayAccountScreenError) =>
  error.kind === "account" && error.reason === "session-expired";

/**
 * Signs this device in to a relay account (spec §20), lists the account's hosts and connects to
 * one through its approval. In a browser tab the provider returns to this origin's callback page,
 * which hands the result back here; the desktop app gets `k3relay://account/callback` from the OS.
 */
export function K3RelayAccountPanel({
  defaultDeviceName,
  savedHostIds,
  savedHostLabels,
  ownHostId,
  ownEnvironmentId = null,
  onConnected,
  onAdded,
}: {
  /**
   * This computer's own host and environment, never connected to itself. While the host id is
   * undefined (not known yet) nothing connects automatically.
   */
  readonly ownHostId?: string | null | undefined;
  readonly ownEnvironmentId?: EnvironmentId | null;
  readonly defaultDeviceName: string;
  readonly savedHostIds: ReadonlySet<string>;
  readonly savedHostLabels?: ReadonlyMap<string, string> | undefined;
  readonly onConnected: (environmentId: EnvironmentId) => void;
  /** A host added in a run that then stopped on an error: confirmed while the screen stays. */
  readonly onAdded?: (environmentId: EnvironmentId) => void;
}) {
  const registry = useContext(RegistryContext);
  const state = useAtomValue(k3relayAccountScreenAtom);
  const [desktopCallback, setDesktopCallback] = useAtom(pendingK3RelayAccountCallbackAtom);
  const [deviceName, setDeviceName] = useState(defaultDeviceName);
  const hostRequests = useAtomValue(k3relayHostRequestsAtom);
  const [decidingRequestId, setDecidingRequestId] = useState<string | null>(null);
  const removingHostId = useAtomValue(k3relayRemovingHostIdAtom);
  const redeemingRef = useRef(false);
  const offer = useAtomCommand(k3relayAccount.offer, { reportFailure: false });
  const startSignIn = useAtomCommand(k3relayAccount.startSignIn, { reportFailure: false });
  const completeSignIn = useAtomCommand(k3relayAccount.completeSignIn, { reportFailure: false });
  const forget = useAtomCommand(k3relayAccount.forget, { reportFailure: false });
  const listHosts = useAtomCommand(k3relayAccount.listHosts, { reportFailure: false });
  const removeHostCmd = useAtomCommand(k3relayAccount.removeHost, { reportFailure: false });
  const listHostRequests = useAtomCommand(k3relayAccount.listHostRequests, {
    reportFailure: false,
  });
  const approveHostRequestCmd = useAtomCommand(k3relayAccount.approveHostRequest, {
    reportFailure: false,
  });
  const rejectHostRequestCmd = useAtomCommand(k3relayAccount.rejectHostRequest, {
    reportFailure: false,
  });
  const connectHost = useAtomCommand(k3relayAccount.connectHost, { reportFailure: false });
  const signOutCommand = useAtomCommand(k3relayAccount.signOut, { reportFailure: false });
  const [browserFailed, setBrowserFailed] = useState(false);
  const desktop = window.desktopBridge;
  // Desktop opens the system browser, which returns through the app's own scheme.
  const redirect =
    desktop === undefined
      ? k3relayAccountWebRedirect(window.location.origin)
      : ACCOUNT_APP_REDIRECT;
  const loadOfferIfUnasked = () => {
    // Read from the registry, not this render: a load started a moment ago already moved it on.
    const current = registry.get(k3relayAccountScreenAtom);
    if (current.kind === "signed-out" && current.offer.status === "idle") {
      void loadOffer(current.relayUrl);
    }
  };
  // Signing out, an expired session and a new relay all leave the offer unasked.
  const dispatch = (event: WebK3RelayAccountEvent) => {
    dispatchK3RelayAccount(registry, event);
    loadOfferIfUnasked();
  };

  const loadOffer = async (relayUrl: string) => {
    dispatch({ type: "offer-loading" });
    const result = await offer({ relayUrl });
    const current = registry.get(k3relayAccountScreenAtom);
    // The user moved to another relay meanwhile.
    if (current.kind !== "signed-out" || current.relayUrl !== relayUrl) return;
    dispatch(
      result._tag === "Success"
        ? { type: "offer-loaded", providers: result.value.providers }
        : { type: "offer-failed", error: screenError(result) },
    );
  };

  const refreshInFlight = useRef(new Set<string>());
  const loadHosts = async (background = false) => {
    const current = registry.get(k3relayAccountScreenAtom);
    if (
      current.kind !== "signed-in" ||
      current.connecting ||
      registry.get(k3relayRemovingHostIdAtom) !== null ||
      refreshInFlight.current.has(current.session.keyId)
    )
      return;
    const session = current.session;
    refreshInFlight.current.add(session.keyId);
    if (!background) dispatch({ type: "hosts-requested" });
    const [result, reqResult] = await Promise.all([
      listHosts({ session }),
      listHostRequests({ session }),
    ]).finally(() => {
      refreshInFlight.current.delete(session.keyId);
    });
    const latest = registry.get(k3relayAccountScreenAtom);
    if (
      latest.kind !== "signed-in" ||
      latest.session !== session ||
      latest.connecting ||
      registry.get(k3relayRemovingHostIdAtom) !== null
    )
      return;
    // Either response can be the first to observe a sign-out in another window.
    if (reqResult._tag !== "Success") {
      const error = screenError(reqResult);
      if (isSessionExpired(error)) {
        void forget({ keyId: session.keyId });
        dispatch({ type: "hosts-failed", error });
        return;
      }
    }
    if (result._tag === "Success") {
      if (reqResult._tag === "Success") {
        registry.set(k3relayHostRequestsAtom, reqResult.value);
      }
      dispatch({ type: "hosts-loaded", hosts: result.value });
      return;
    }
    const error = screenError(result);
    if (isSessionExpired(error)) void forget({ keyId: session.keyId });
    dispatch({ type: "hosts-failed", error });
  };

  const approveHostRequest = async (requestId: string, hk: string) => {
    if (state.kind !== "signed-in") return;
    setDecidingRequestId(requestId);
    const result = await approveHostRequestCmd({ session: state.session, requestId, hk }).finally(
      () => setDecidingRequestId(null),
    );
    if (result._tag === "Success") {
      await loadHosts();
    }
  };

  const rejectHostRequest = async (requestId: string) => {
    if (state.kind !== "signed-in") return;
    setDecidingRequestId(requestId);
    const result = await rejectHostRequestCmd({ session: state.session, requestId }).finally(() =>
      setDecidingRequestId(null),
    );
    if (result._tag === "Success") {
      await loadHosts();
    }
  };

  const receiveCallback = async (url: string) => {
    const current = registry.get(k3relayAccountScreenAtom);
    if (current.kind !== "signed-out" || current.signIn?.step !== "waiting") return;
    const { pending } = current.signIn.pending;
    // Another sign-in's callback (an old tab, a second click) is not ours to redeem.
    if (redeemingRef.current || !k3relayAccountCallbackMatches(pending, url)) return;
    redeemingRef.current = true;
    const result = await completeSignIn({ pending, callbackUrl: url }).finally(() => {
      redeemingRef.current = false;
    });
    if (result._tag === "Success") {
      dispatch({ type: "signed-in", session: result.value });
      await loadHosts();
      return;
    }
    dispatch(
      isAtomCommandInterrupted(result)
        ? { type: "sign-in-cancelled" }
        : { type: "sign-in-failed", error: screenError(result) },
    );
  };

  const signIn = async (provider: AccountProvider) => {
    if (state.kind !== "signed-out" || redirect === null) return;
    setBrowserFailed(false);
    const popup = reserveSignInTab();
    dispatch({ type: "sign-in-requested", provider });
    const result = await startSignIn({ relayUrl: state.relayUrl, provider, redirect });
    if (result._tag === "Failure") {
      popup?.close();
      dispatch(
        isAtomCommandInterrupted(result)
          ? { type: "sign-in-cancelled" }
          : { type: "sign-in-failed", error: screenError(result) },
      );
      return;
    }
    const { authorizeUrl, pending } = result.value;
    dispatch({ type: "sign-in-opened", pending: { pending, authorizeUrl } });
    setBrowserFailed(!(await openSignInPage(authorizeUrl, popup)));
  };

  const cancelSignIn = () => {
    if (state.kind !== "signed-out" || state.signIn?.step !== "waiting") return;
    // The callback already arrived and is being redeemed; let it finish.
    if (redeemingRef.current) return;
    void forget({ keyId: state.signIn.pending.pending.keyId });
    dispatch({ type: "sign-in-cancelled" });
  };

  const connectedInRun = useRef<EnvironmentId | null>(null);
  const signOut = async () => {
    if (state.kind !== "signed-in") return;
    // Signing out removes them again, so they get no confirmation.
    connectedInRun.current = null;
    // Dropped first, so a background check running meanwhile cannot bring the session back.
    const result = await signOutCommand({ keyId: state.session.keyId });
    if (result._tag !== "Success") {
      dispatch({ type: "sign-out-failed", error: screenError(result) });
      return;
    }
    dispatch({ type: "signed-out" });
  };

  const removeHost = async (hostId: string) => {
    const current = registry.get(k3relayAccountScreenAtom);
    if (
      current.kind !== "signed-in" ||
      current.connecting !== null ||
      registry.get(k3relayRemovingHostIdAtom) !== null
    ) {
      return;
    }
    const session = current.session;
    registry.set(k3relayRemovingHostIdAtom, hostId);
    const result = await removeHostCmd({ session, hostId }).finally(() => {
      if (registry.get(k3relayRemovingHostIdAtom) === hostId) {
        registry.set(k3relayRemovingHostIdAtom, null);
      }
    });
    const latest = registry.get(k3relayAccountScreenAtom);
    if (latest.kind !== "signed-in" || latest.session !== session || latest.connecting !== null) {
      return;
    }
    if (result._tag === "Success") {
      dispatch({ type: "host-removed", hostId });
      return;
    }
    const error = screenError(result);
    if (isSessionExpired(error)) void forget({ keyId: session.keyId });
    dispatch({ type: "host-remove-failed", error });
  };

  const cancelConnect = () => {
    abortK3RelayConnect(registry);
  };

  const connect = async (host: K3RelayAccountHost) => {
    const current = registry.get(k3relayAccountScreenAtom);
    if (
      current.kind !== "signed-in" ||
      current.connecting !== null ||
      registry.get(k3relayRemovingHostIdAtom) !== null
    ) {
      return;
    }
    const session = current.session;
    const controller = new AbortController();
    const isStillCurrent = () => {
      const latest = registry.get(k3relayAccountScreenAtom);
      return (
        latest.kind === "signed-in" &&
        latest.session === session &&
        isCurrentK3RelayConnectAbort(registry, controller)
      );
    };
    registerK3RelayConnectAbort(registry, controller);
    dispatch({ type: "connect-requested", hostId: host.hostId });
    const result = await connectHost(
      {
        session,
        host,
        deviceName: deviceName.trim(),
        ownEnvironmentId,
        onProgress: (progress) => {
          if (isStillCurrent()) dispatch({ type: "connect-progress", progress });
        },
      },
      { signal: controller.signal },
    );
    const stillCurrent = isStillCurrent();
    clearK3RelayConnectAbort(registry, controller);
    if (!stillCurrent) return;
    if (result._tag === "Success") {
      dispatch({ type: "connect-ended", error: null });
      // Leaving now would strand the account's other hosts, so wait for the last one.
      const next = nextAutomaticHost(
        registry.get(k3relayAccountScreenAtom),
        attempted.current,
        host.hostId,
      );
      if (next) {
        connectedInRun.current = result.value;
      } else {
        connectedInRun.current = null;
        onConnected(result.value);
      }
      return;
    }
    if (isAtomCommandInterrupted(result)) {
      dispatch({ type: "connect-ended", error: null });
      // Cancelled: hosts added before this one still get their confirmation.
      const added = connectedInRun.current;
      connectedInRun.current = null;
      if (added !== null) onConnected(added);
      return;
    }
    const error = screenError(result);
    if (isSessionExpired(error)) void forget({ keyId: session.keyId });
    dispatch({ type: "connect-ended", error });
    // Hosts added before this one are confirmed without leaving, so the error stays on screen.
    const added = connectedInRun.current;
    connectedInRun.current = null;
    if (added !== null) onAdded?.(added);
  };

  // The ref serves handlers at once; the state lets render pick the same next host.
  const attempted = useRef(new Set<string>());
  const [attemptedKeys, setAttemptedKeys] = useState<ReadonlySet<string>>(() => new Set());
  const nextAutomaticHost = (
    screen: WebK3RelayAccountScreen,
    skipKeys?: ReadonlySet<string>,
    connectedHostId?: string,
  ) => {
    if (!deviceName.trim() || ownHostId === undefined) return null;
    const skip = new Set(savedHostIds);
    if (ownHostId !== null) skip.add(ownHostId);
    if (connectedHostId !== undefined) skip.add(connectedHostId);
    return automaticAccountHost(screen, skip, skipKeys);
  };
  // Undefined while a host is being removed, so the run picks up again once that ends.
  const automaticKey =
    removingHostId === null ? nextAutomaticHost(state, attemptedKeys)?.key : undefined;
  const connectAutomatically = useEffectEvent(() => {
    const candidate = nextAutomaticHost(registry.get(k3relayAccountScreenAtom), attempted.current);
    const current = registry.get(k3relayAccountScreenAtom);
    if (!candidate || candidate.key !== automaticKey) return;
    // Busy now: the key stays open so the next change tries again.
    if (current.kind !== "signed-in" || current.connecting !== null) return;
    if (registry.get(k3relayRemovingHostIdAtom) !== null) return;
    attempted.current.add(candidate.key);
    setAttemptedKeys(new Set(attempted.current));
    void connect(candidate.host);
  });
  // The host that was next went away (offline, added elsewhere): confirm the ones added so far.
  const finishAutomaticRun = useEffectEvent(() => {
    const current = registry.get(k3relayAccountScreenAtom);
    if (current.kind === "signed-in" && current.connecting !== null) return;
    const added = connectedInRun.current;
    connectedInRun.current = null;
    if (added !== null) onConnected(added);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 同じアカウントの未追加のホストを、1台ずつ順に接続する。
  useEffect(() => {
    if (automaticKey) connectAutomatically();
    else if (removingHostId === null) finishAutomaticRun();
  }, [automaticKey, removingHostId]);

  const waitingForHost =
    state.kind === "signed-in" &&
    state.provider === "kinocode" &&
    state.connecting === null &&
    state.hosts.status === "ready" &&
    state.hosts.hosts.length === 0;
  const checkForHost = useEffectEvent(() => {
    if (waitingForHost && !document.hidden) void loadHosts(true);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- リモート端末が先にログインした場合にもPCの登録を検出する。
  useEffect(() => {
    if (!waitingForHost) return;
    const timer = setInterval(() => checkForHost(), 8000);
    return () => clearInterval(timer);
  }, [waitingForHost]);

  const onCallback = useEffectEvent((url: string) => void receiveCallback(url));
  const loadAccountOnOpen = useEffectEvent(() => {
    const current = registry.get(k3relayAccountScreenAtom);
    if (current.kind === "signed-in") {
      void loadHosts();
    } else {
      loadOfferIfUnasked();
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads relay providers or account hosts/requests when the screen opens
  useEffect(() => {
    loadAccountOnOpen();
  }, []);

  // A session restored in the background while this is open still needs its host list.
  const restoredKeyId =
    state.kind === "signed-in" && state.hosts.status === "loading" ? state.session.keyId : null;
  const loadRestoredHosts = useEffectEvent(() => void loadHosts());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- バックグラウンドで復元されたサインインのホスト一覧を読み込む。
  useEffect(() => {
    if (restoredKeyId !== null) loadRestoredHosts();
  }, [restoredKeyId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the callback pages of this origin's other tabs, where a browser sign-in returns
  useEffect(() => {
    if (desktop !== undefined) return;
    return listenForK3RelayAccountCallbacks(onCallback);
  }, [desktop]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- takes the callback the desktop shell received from the OS
  useEffect(() => {
    if (desktopCallback === null) return;
    setDesktopCallback(null);
    onCallback(desktopCallback);
  }, [desktopCallback, setDesktopCallback]);

  return (
    <K3RelayAccountView
      state={state}
      canReturn={redirect !== null}
      browserFailed={browserFailed}
      deviceName={deviceName}
      savedHostIds={savedHostIds}
      savedHostLabels={savedHostLabels}
      hostRequests={hostRequests}
      decidingRequestId={decidingRequestId}
      removingHostId={removingHostId}
      onDeviceNameChange={setDeviceName}
      actions={{
        changeRelayUrl: (relayUrl) => dispatch({ type: "relay-url-changed", relayUrl }),
        retryOffer: () => {
          if (state.kind === "signed-out") void loadOffer(state.relayUrl);
        },
        signIn: (provider) => void signIn(provider),
        cancelSignIn,
        signOut: () => void signOut(),
        refreshHosts: () => void loadHosts(),
        connect: (host) => void connect(host),
        cancelConnect,
        removeHost: (hostId) => void removeHost(hostId),
        approveHostRequest: (requestId, hk) => void approveHostRequest(requestId, hk),
        rejectHostRequest: (requestId) => void rejectHostRequest(requestId),
      }}
    />
  );
}
