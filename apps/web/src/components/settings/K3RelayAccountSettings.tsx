import { createPortal } from "react-dom";
import { useAtomValue } from "@effect/atom-react";
import { failedDesktopChallengeAtom, k3relayAccountScreenAtom } from "~/k3relay/accountSignIn";
import { Link } from "@tanstack/react-router";
import { AuthProvidersManageScope } from "@t3tools/contracts";
import { useEnvironmentScope } from "~/state/session";
import type {
  EnvironmentId,
  K3RelayDevice,
  K3RelayAccountFailure,
  K3RelayAccountProvider,
  K3RelayAccountState,
} from "@t3tools/contracts";
import { MonitorIcon, ShieldCheckIcon, AlertTriangleIcon } from "lucide-react";
import { T, useGT } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import {
  type K3RelayHostCall,
  useK3RelayAccountActions,
  useK3RelayAccountState,
} from "~/k3relay/hostApi";
import { reserveSignInTab, openSignInPage } from "~/k3relay/signInBrowser";
import { Alert, AlertDescription } from "../ui/alert";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { ITEM_ROW_CLASSNAME } from "./itemRows";
import { KinocodeSetup } from "./KinocodeSetup";
import { SettingsRow } from "./settingsLayout";

type GT = ReturnType<typeof useGT>;

const EXTERNAL_PROVIDER_NAMES: Record<Exclude<K3RelayAccountProvider, "kinocode">, string> = {
  github: "GitHub",
  google: "Google",
  apple: "Apple",
};

function providerName(provider: K3RelayAccountProvider, gt: GT): string {
  return provider === "kinocode" ? gt`Kinocode` : EXTERNAL_PROVIDER_NAMES[provider];
}

function failureText(failure: K3RelayAccountFailure, gt: GT): string {
  switch (failure) {
    case "policy-disallowed":
      return gt`A managed policy does not allow relay connections on this machine.`;
    case "disabled":
      return gt`Turn on the relay before signing in.`;
    case "not-registered":
      return gt`This machine is not registered with the relay yet. Wait until it is online.`;
    case "provider-unavailable":
      return gt`The relay does not offer this sign-in.`;
    case "relay-unreachable":
      return gt`This machine can't reach the relay.`;
    case "sign-in-failed":
      return gt`Signing in did not finish. Try again.`;
    case "sign-in-cancelled":
      return gt`Signing in was cancelled.`;
    case "risk-not-acknowledged":
      return gt`Turning approval off needs the risk acknowledged.`;
    case "internal":
      return gt`The relay could not complete the request.`;
  }
}

export interface K3RelayAccountSettingsActions {
  readonly signIn: (provider: K3RelayAccountProvider, allowDevices?: boolean) => void;
  readonly signOut: () => void;
  readonly setApproval: (requireApproval: boolean) => void;
}

function InterruptedPairing({ at }: { readonly at: number }) {
  const [hidden, setHidden] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 切断した要求を承認可能に見せず、直近の失敗だけを通知する。
  useEffect(() => {
    const timer = setTimeout(() => setHidden(true), Math.max(0, at + 120000 - Date.now()));
    return () => clearTimeout(timer);
  }, [at]);
  return hidden ? null : (
    <Alert variant="warning">
      <AlertTriangleIcon aria-hidden />
      <AlertDescription>
        <T>
          A device requested access but disconnected before approval. Select Connect again on that
          device.
        </T>
      </AlertDescription>
    </Alert>
  );
}

export function AccountDirectory({
  directory,
  devices,
  hostId,
  online,
}: {
  readonly directory: K3RelayAccountState["directory"];
  readonly devices: ReadonlyArray<K3RelayDevice>;
  readonly hostId: string | null;
  readonly online: boolean;
}) {
  const gt = useGT();

  const unpaired =
    directory?.devices.filter((d) => !devices.some((local) => local.deviceId === d.deviceId)) ?? [];
  const active = devices.filter(
    (d) => d.status === "active" && !directory?.hosts.some((h) => h.pairedDeviceId === d.deviceId),
  );
  const row = (key: string, label: string, status: string, connected: boolean) => (
    <li key={key} className="flex items-center gap-2 py-1.5 text-sm">
      <span
        aria-hidden
        className={
          connected
            ? "size-2 shrink-0 rounded-full bg-success"
            : "size-2 shrink-0 rounded-full bg-muted-foreground/50"
        }
      />
      <bdi className="min-w-0 flex-1 truncate">{label}</bdi>
      <span className="text-xs text-muted-foreground">{status}</span>
    </li>
  );
  return (
    <div className="border-t border-border/60 pt-3">
      <h4 className="text-xs font-medium">{gt`Account computers`}</h4>
      <ul>
        {row("self", gt`This computer`, online ? gt`Online` : gt`Offline`, online)}
        {directory?.hosts
          .filter((h) => h.hostId !== hostId)
          .map((h) =>
            row(
              h.hostId,
              h.hostName ||
                devices.find((d) => d.deviceId === h.pairedDeviceId)?.name ||
                "PC · " + h.hostId.slice(0, 10),
              h.online ? gt`Online` : gt`Offline`,
              h.online,
            ),
          )}
      </ul>
      {directory === null ? (
        <p role="status" className="text-xs text-muted-foreground">
          {gt`Device list unavailable. Retrying automatically.`}
        </p>
      ) : null}
      {active.length > 0 ? (
        <>
          <h4 className="mt-2 text-xs font-medium">{gt`Paired with this computer`}</h4>
          <ul>
            {active.map((d) =>
              row(
                d.deviceId,
                d.name,
                d.connectedSessions > 0 ? gt`Connected` : gt`Offline`,
                d.connectedSessions > 0,
              ),
            )}
          </ul>
        </>
      ) : null}
      {unpaired.length > 0 ? (
        <>
          <h4 className="mt-2 text-xs font-medium">{gt`Other account devices`}</h4>
          <ul>
            {unpaired.map((d) =>
              row(d.alias, gt`Device` + " · " + d.alias.slice(0, 8), gt`Registered`, false),
            )}
          </ul>
        </>
      ) : null}
    </div>
  );
}

function K3RelayAccountSettingsView({
  advanced,
  accountConnections,
  online,
  hostId,
  devices,
  connectedDevices,
  setupPanel,
  official,
  welcome,
  localHost,
  browserUrl,
  offered,
  state,
  canWrite,
  busy,
  actions,
}: {
  readonly online: boolean;
  readonly hostId: string | null;
  readonly devices: ReadonlyArray<K3RelayDevice>;
  readonly accountConnections?: React.ReactNode;
  readonly advanced?: HTMLDivElement | null | undefined;
  readonly connectedDevices: number;
  readonly setupPanel: React.ReactNode;
  readonly official: boolean;
  readonly localHost: boolean;
  readonly welcome: boolean;
  readonly browserUrl: string | null;
  readonly offered: ReadonlyArray<K3RelayAccountProvider>;
  readonly state: K3RelayAccountState;
  readonly canWrite: boolean;
  readonly busy: boolean;
  readonly actions: K3RelayAccountSettingsActions;
}) {
  const gt = useGT();
  const { copyToClipboard: copyLogin, isCopied: loginCopied } = useCopyToClipboard();
  const [confirmingOptOut, setConfirmingOptOut] = useState(false);
  const { copyToClipboard: copyAccountCommand, isCopied: accountCommandCopied } =
    useCopyToClipboard();
  const disabled = !canWrite || busy;
  if (!state.signedIn && offered.length === 0) return null;

  const compact = advanced !== undefined;
  const inAdvanced = (content: React.ReactNode) =>
    advanced === undefined ? content : advanced ? createPortal(content, advanced) : null;
  const account = (
    <>
      {compact && state.signedIn && (
        <span className="text-sm font-medium">
          {state.provider
            ? gt`Signed in with ${{ provider: providerName(state.provider, gt) }}`
            : gt`Linked to K3 Connect account`}
        </span>
      )}
      {compact && online && !state.signedIn && offered.includes("kinocode") && (
        <KinocodeConnectionButton
          disabled={disabled || !localHost || (state.signInPending && !!browserUrl)}
          onClick={() => actions.signIn("kinocode")}
        />
      )}
      {inAdvanced(
        state.signedIn ? (
          <section
            className="my-3 space-y-3 rounded-xl border border-border bg-muted/20 p-4"
            data-testid="connect-signed-in"
          >
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <MonitorIcon className="size-5" aria-hidden />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-semibold">
                  {state.provider
                    ? gt`Signed in with ${{ provider: providerName(state.provider, gt) }}`
                    : gt`Linked to K3 Connect account`}
                </h3>
                {hostId ? (
                  <p className="font-mono text-xs text-muted-foreground">{gt`Host ${{ hostId: hostId.slice(0, 10) }}`}</p>
                ) : null}
              </div>
              <Button size="xs" variant="ghost" disabled={disabled} onClick={actions.signOut}>
                <T>Sign out</T>
              </Button>
            </div>
            <div role="status" className="flex items-start gap-2 border-t border-border/60 pt-3">
              <span
                aria-hidden
                className={
                  online
                    ? "mt-1.5 size-2 shrink-0 rounded-full bg-success"
                    : "mt-1.5 size-2 shrink-0 rounded-full bg-warning"
                }
              />
              <div className="space-y-1 text-sm">
                <p className="font-medium">
                  {!online
                    ? gt`Offline`
                    : state.pendingDevice
                      ? gt`Review device request`
                      : connectedDevices
                        ? gt`Connected devices: ${{ count: connectedDevices }}`
                        : gt`Ready to connect`}
                </p>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {!online
                    ? gt`Check the relay connection on this computer.`
                    : state.pendingDevice
                      ? gt`Compare the code on both devices and approve the request here.`
                      : official && state.provider === "kinocode"
                        ? gt`On your phone, open Hosts › Add host › K3 Connect and sign in with the same account.`
                        : gt`Sign in with the same account on your other device.`}
                </p>
                {online ? (
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <ShieldCheckIcon className="size-3.5 shrink-0" aria-hidden />
                    {state.requireApproval
                      ? gt`New devices need approval`
                      : gt`Devices signed in to the same account connect automatically.`}
                  </p>
                ) : null}
              </div>
            </div>
            {localHost && canWrite ? (
              <AccountDirectory
                directory={state.directory}
                devices={devices}
                hostId={hostId}
                online={online}
              />
            ) : null}
            {localHost && canWrite && state.directory?.hosts.some((h) => h.hostId !== hostId)
              ? accountConnections
              : null}
          </section>
        ) : (
          <SettingsRow
            title={gt`Find this machine by signing in`}
            description={
              !localHost && !state.signedIn
                ? gt`The browser comes back to this machine only, so sign in on the computer that runs K3 Code.`
                : official && !state.signedIn && offered.includes("kinocode")
                  ? gt`Devices signed in to the same account can control this computer without a code. A compromised account or relay could give someone access.`
                  : state.requireApproval
                    ? gt`Compare the code on both devices and approve the request here.`
                    : gt`Devices signed in to the same account connect automatically.`
            }
            control={
              <div className="flex flex-wrap gap-2">
                {official && offered.includes("kinocode") ? (
                  <Button
                    size="xs"
                    disabled={disabled || !localHost || state.signInPending}
                    onClick={() => actions.signIn("kinocode", true)}
                  >
                    <T>Sign in and allow my Kinocode devices</T>
                  </Button>
                ) : null}
                {offered
                  .filter((provider) => !compact || provider !== "kinocode")
                  .map((provider) => (
                    <Button
                      key={provider}
                      size="xs"
                      variant="outline"
                      disabled={disabled || !localHost || (state.signInPending && !!browserUrl)}
                      onClick={() => actions.signIn(provider)}
                    >
                      {gt`Sign in with ${{ provider: providerName(provider, gt) }}`}
                    </Button>
                  ))}
              </div>
            }
          />
        ),
      )}
      {state.signedIn && (
        <>
          {state.lastPairingInterruptedAt && online && !state.pendingDevice ? (
            <InterruptedPairing
              key={state.lastPairingInterruptedAt}
              at={state.lastPairingInterruptedAt}
            />
          ) : null}
          {setupPanel}
        </>
      )}
      {state.signInPending ? (
        <SettingsRow
          title={gt`Finish signing in in your browser`}
          control={
            browserUrl && (
              <div className="flex flex-wrap gap-2">
                <Button
                  size="xs"
                  variant="outline"
                  render={<a href={browserUrl} target="_blank" rel="noreferrer" />}
                >
                  <T>Open browser again</T>
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => void copyLogin(browserUrl, undefined)}
                >
                  {loginCopied ? <T>Copied</T> : <T>Copy link</T>}
                </Button>
              </div>
            )
          }
          description={gt`The browser comes back to this machine only, so sign in on the computer that runs K3 Code.`}
        />
      ) : null}
      {state.lastError !== null ? (
        <SettingsRow title={gt`Sign-in problem`} description={failureText(state.lastError, gt)} />
      ) : null}
    </>
  );
  if (welcome && !state.signedIn) return account;
  return (
    <>
      {account}
      {state.pendingDevice !== null && welcome ? (
        <Button size="xs" render={<Link to="/settings/access" />}>
          <T>Review device request</T>
        </Button>
      ) : state.pendingDevice !== null ? (
        <div className={ITEM_ROW_CLASSNAME} data-testid="k3relay-account-pending">
          <p className="text-xs leading-relaxed text-muted-foreground">
            {state.pendingDevice.oneTap ? (
              <T>
                The device waiting above came through your account, and you just added a device:
                approve it if it is the one in your hands.
              </T>
            ) : (
              <T>
                The device waiting above came through your account: this connection trusts the
                relay. Approve only if a new device is in your hands and shows the same code.
              </T>
            )}
          </p>
        </div>
      ) : null}
      {inAdvanced(
        <>
          {" "}
          <SettingsRow
            title={gt`Approve new devices`}
            description={
              state.requireApproval
                ? gt`On. A device that signs in to your account waits until you compare codes and approve it here. Recommended.`
                : gt`Off. Any device signed in to your account connects without asking. If the relay or your account were taken over, someone could reach this machine.`
            }
            control={
              <Switch
                checked={state.requireApproval}
                disabled={disabled}
                onCheckedChange={(checked) => {
                  if (checked) actions.setApproval(true);
                  else setConfirmingOptOut(true);
                }}
                aria-label={gt`Approve new devices`}
              />
            }
          />
          {!welcome && state.signedIn && state.accountId !== null ? (
            <details className="py-2">
              <summary className="cursor-pointer text-xs text-muted-foreground">
                <T>Unattended server enrollment</T>
              </summary>
              <SettingsRow
                title={gt`Copy CLI command`}
                description={gt`Run this command on a headless server to request linking without saving credentials there, then approve the request from K3 Connect on a signed-in device.`}
                control={
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() =>
                      copyAccountCommand(`k3 connect --for ${state.accountId}`, undefined)
                    }
                  >
                    {accountCommandCopied ? <T>Copied</T> : <T>Copy CLI command</T>}
                  </Button>
                }
              />
            </details>
          ) : null}
        </>,
      )}
      <AlertDialog open={confirmingOptOut} onOpenChange={setConfirmingOptOut}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{gt`Let account devices in without asking?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {gt`With approval off, this machine trusts the relay to say which devices belong to your account. A compromised relay, a leaked relay key, a hijacked GitHub, Google or Apple account, or a provider's mistake would let someone run code on this machine. Keep approval on unless you accept that risk. Turn on two-factor sign-in at your provider either way.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Alert variant="warning">
            <AlertTriangleIcon aria-hidden />
            <AlertDescription>
              <T>Devices you paired with a QR code are not affected. They always compare codes.</T>
            </AlertDescription>
          </Alert>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T>Keep approval on</T>
            </AlertDialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirmingOptOut(false);
                actions.setApproval(false);
              }}
            >
              <T>I understand, turn it off</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}

interface K3RelayAccountSettingsProps {
  readonly hostId: string | null;
  readonly devices: ReadonlyArray<K3RelayDevice>;
  readonly accountConnections?: React.ReactNode;
  readonly advanced?: HTMLDivElement | null | undefined;
  readonly connectedDevices: number;
  readonly environmentId: EnvironmentId;
  readonly canWrite: boolean;
  readonly localHost: boolean;
  readonly online: boolean;
  readonly official: boolean;
  readonly welcome?: boolean;
  readonly requestSignIn: boolean;
  readonly onConsumed: () => void;
}

export function K3RelayAccountSettings(props: K3RelayAccountSettingsProps) {
  return (
    <K3RelayAccountPanel
      {...props}
      session={useK3RelayAccountState(props.environmentId)}
      account={useK3RelayAccountActions(props.environmentId)}
      canSetUpApi={useEnvironmentScope(props.environmentId, AuthProvidersManageScope)}
    />
  );
}

export function K3RelayAccountPanel({
  advanced,
  accountConnections,
  devices,
  hostId,
  connectedDevices,
  environmentId,
  canWrite,
  localHost,
  online,
  official,
  welcome = false,
  requestSignIn,
  onConsumed,
  session: { state, error },
  account,
  canSetUpApi,
}: K3RelayAccountSettingsProps & {
  readonly session: ReturnType<typeof useK3RelayAccountState>;
  readonly account: ReturnType<typeof useK3RelayAccountActions>;
  readonly canSetUpApi: boolean;
}) {
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const screen = useAtomValue(k3relayAccountScreenAtom);
  const failedChallenge = useAtomValue(failedDesktopChallengeAtom);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [browserUrl, setBrowserUrl] = useState<string | null>(null);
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
  const [setup, setSetup] = useState(false);
  const signIn = async (
    provider: K3RelayAccountProvider,
    directClick = true,
    allowDevices = false,
  ) => {
    const tab = directClick ? reserveSignInTab() : null;
    setBusy(true);
    setLoginError(null);
    setBrowserUrl(null);
    try {
      const result =
        provider === "kinocode" && official && localHost && allowDevices
          ? await account.signIn(provider, canSetUpApi, true)
          : provider === "kinocode" && official && localHost && canSetUpApi
            ? await account.signIn(provider, true)
            : await account.signIn(provider);
      if (!result.ok) {
        tab?.close();
        setLoginError(result.error || gt`Could not start signing in`);
      } else {
        setSetup(provider === "kinocode");
        setBrowserUrl(result.value.authorizeUrl);
        if (!(await openSignInPage(result.value.authorizeUrl, tab)))
          setLoginError(gt`Unable to open link.`);
      }
    } catch {
      tab?.close();
      setLoginError(gt`Could not start signing in`);
    }
    setBusy(false);
  };
  const consume = useEffectEvent((start: boolean) => {
    onConsumed();
    if (start) void signIn("kinocode", false, welcome);
  });
  const consumed = useRef(false);
  // 接続直後や取得失敗時も一覧は空になる。公式リレーへのサインイン開始時にはサーバーが最新の対応状況を再確認する。
  const offerKinocode = official && localHost && state?.availableProviders.length === 0;
  const ready = online && (offerKinocode || state?.availableProviders.includes("kinocode"));
  const cancel =
    !canWrite ||
    !localHost ||
    !official ||
    busy ||
    state?.signedIn ||
    state?.signInPending ||
    error !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- この端末でオンにした後、リレーの登録完了を待って外部ブラウザーを開く。
  useEffect(() => {
    if (!requestSignIn) {
      consumed.current = false;
      return;
    }
    if (consumed.current || (!cancel && !ready)) return;
    consumed.current = true;
    consume(!cancel);
  }, [requestSignIn, cancel, ready]);
  if (state === null)
    return online && error ? <SettingsRow title={gt`Sign-in problem`} description={error} /> : null;
  if (!state.signedIn && !online) return null;
  return (
    <>
      {window.k3relayDeviceKeys &&
      localHost &&
      canWrite &&
      state.signedIn &&
      state.provider &&
      !state.signInPending &&
      (failedChallenge === state.desktopCode?.challenge ||
        screen.kind !== "signed-in" ||
        screen.session.accountId !== state.accountId ||
        !screen.session.keyId.startsWith("k3relay-account:desktop:")) ? (
        <div role="alert" className="flex items-center gap-2 text-sm">
          {gt`This computer is signed in, but syncing other computers is not ready. Sign in again if this continues.`}
          <Button
            disabled={busy}
            onClick={() => {
              if (state.provider) void signIn(state.provider);
            }}
          >{gt`Retry`}</Button>
        </div>
      ) : null}
      {loginError ? (
        <p role="alert" className="text-sm text-destructive">
          {loginError}
        </p>
      ) : null}
      <K3RelayAccountSettingsView
        advanced={advanced}
        accountConnections={accountConnections}
        online={online}
        hostId={hostId}
        devices={devices}
        connectedDevices={connectedDevices}
        setupPanel={
          official &&
          localHost &&
          canWrite &&
          !state.signInPending &&
          state.signedIn &&
          state.provider === "kinocode" ? (
            <KinocodeSetup
              key={state.signedInAt}
              environmentId={environmentId}
              welcome={welcome}
              automatic={setup}
              apiReady={state.apiSetup === "ready"}
              onDismiss={() => setSetup(false)}
            />
          ) : null
        }
        official={official}
        welcome={welcome}
        localHost={localHost}
        browserUrl={localHost && canWrite ? browserUrl : null}
        state={state}
        offered={offerKinocode ? ["kinocode"] : state.availableProviders}
        canWrite={canWrite}
        busy={busy}
        actions={{
          signIn: (provider, allowDevices) => void signIn(provider, true, allowDevices),
          signOut: run(gt`Could not sign out`, account.signOut, () => setSetup(false)),
          setApproval: (requireApproval) =>
            run(gt`Could not change approval`, account.setApproval)(
              requireApproval,
              !requireApproval,
            ),
        }}
      />
    </>
  );
}

export function KinocodeConnectionButton({
  disabled,
  onClick,
}: {
  disabled: boolean;
  onClick: () => void;
}) {
  const gt = useGT();
  return (
    <div className="min-w-0 flex-1 basis-60 space-y-1.5">
      <Button
        size="sm"
        variant="outline"
        disabled={disabled}
        onClick={onClick}
      >{gt`Sign in with ${{ provider: providerName("kinocode", gt) }}`}</Button>
      <p className="text-xs text-muted-foreground">
        <T>
          Sign in on both devices with the same Kinocode account, then select this computer on your
          phone.
        </T>
      </p>
    </div>
  );
}
