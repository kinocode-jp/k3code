import type {
  EnvironmentId,
  K3RelayAccountFailure,
  K3RelayAccountProvider,
  K3RelayAccountState,
} from "@t3tools/contracts";
import { AlertTriangleIcon } from "lucide-react";
import { T, useGT } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import {
  type K3RelayHostCall,
  useK3RelayAccountActions,
  useK3RelayAccountState,
} from "~/k3relay/hostApi";
import { readLocalApi } from "~/localApi";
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
import { SettingsRow } from "./settingsLayout";

type GT = ReturnType<typeof useGT>;

const PROVIDER_NAMES: Record<K3RelayAccountProvider, string> = {
  kinocode: "Kinocode",
  github: "GitHub",
  google: "Google",
  apple: "Apple",
};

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
  readonly signIn: (provider: K3RelayAccountProvider) => void;
  readonly signOut: () => void;
  readonly setApproval: (requireApproval: boolean) => void;
}

function K3RelayAccountSettingsView({
  localHost,
  retryBrowser,
  state,
  canWrite,
  busy,
  actions,
}: {
  readonly localHost: boolean;
  readonly retryBrowser: (() => void) | null;
  readonly state: K3RelayAccountState;
  readonly canWrite: boolean;
  readonly busy: boolean;
  readonly actions: K3RelayAccountSettingsActions;
}) {
  const gt = useGT();
  const [confirmingOptOut, setConfirmingOptOut] = useState(false);
  const { copyToClipboard: copyAccountCommand, isCopied: accountCommandCopied } =
    useCopyToClipboard();
  const disabled = !canWrite || busy;
  const offered = state.availableProviders;
  if (!state.signedIn && offered.length === 0) return null;

  return (
    <>
      <SettingsRow
        title={
          state.signedIn && state.provider !== null
            ? gt`Signed in with ${{ provider: PROVIDER_NAMES[state.provider] }}`
            : state.signedIn
              ? gt`Linked to K3 Connect account`
              : gt`Find this machine by signing in`
        }
        description={
          !localHost && !state.signedIn
            ? gt`The browser comes back to this machine only, so sign in on the computer that runs K3 Code.`
            : gt`Optional. Devices signed in to the same account see this machine and can ask to connect. They still need your approval. Pairing with a QR code works without an account.`
        }
        control={
          state.signedIn ? (
            <Button size="xs" variant="outline" disabled={disabled} onClick={actions.signOut}>
              <T>Sign out</T>
            </Button>
          ) : (
            <div className="flex flex-wrap gap-2">
              {offered.map((provider) => (
                <Button
                  key={provider}
                  size="xs"
                  variant="outline"
                  disabled={disabled || !localHost || state.signInPending}
                  onClick={() => actions.signIn(provider)}
                >
                  {gt`Sign in with ${{ provider: PROVIDER_NAMES[provider] }}`}
                </Button>
              ))}
            </div>
          )
        }
      />
      {state.signInPending ? (
        <SettingsRow
          title={gt`Finish signing in in your browser`}
          control={
            retryBrowser && (
              <Button size="xs" variant="outline" onClick={retryBrowser}>
                <T>Open browser again</T>
              </Button>
            )
          }
          description={gt`The browser comes back to this machine only, so sign in on the computer that runs K3 Code.`}
        />
      ) : null}
      {state.lastError !== null ? (
        <SettingsRow title={gt`Sign-in problem`} description={failureText(state.lastError, gt)} />
      ) : null}
      {state.pendingDevice !== null ? (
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
      {state.signedIn && state.accountId !== null ? (
        <SettingsRow
          title={gt`Unattended server enrollment`}
          description={gt`Run this command on a headless server to request linking without saving credentials there, then approve the request from K3 Connect on a signed-in device.`}
          control={
            <Button
              size="xs"
              variant="outline"
              onClick={() => copyAccountCommand(`k3 connect --for ${state.accountId}`, undefined)}
            >
              {accountCommandCopied ? <T>Copied</T> : <T>Copy CLI command</T>}
            </Button>
          }
        />
      ) : null}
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

export function K3RelayAccountSettings({
  environmentId,
  canWrite,
  localHost,
  online,
  official,
  requestSignIn,
  onConsumed,
}: {
  readonly environmentId: EnvironmentId;
  readonly canWrite: boolean;
  readonly localHost: boolean;
  readonly online: boolean;
  readonly official: boolean;
  readonly requestSignIn: boolean;
  readonly onConsumed: () => void;
}) {
  const gt = useGT();
  const { state, error } = useK3RelayAccountState(environmentId);
  const account = useK3RelayAccountActions(environmentId);
  const [busy, setBusy] = useState(false);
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
  const openInBrowser = ({ authorizeUrl }: { readonly authorizeUrl: string }) => {
    setBrowserUrl(authorizeUrl);
    void readLocalApi()
      ?.shell.openExternal(authorizeUrl)
      .catch(() => {
        toastManager.add(stackedThreadToast({ type: "error", title: gt`Unable to open link.` }));
      });
  };
  const signIn = run(gt`Could not start signing in`, account.signIn, openInBrowser);
  const consume = useEffectEvent((start: boolean) => {
    onConsumed();
    if (start) signIn("kinocode");
  });
  const consumed = useRef(false);
  const ready = online && state?.availableProviders.includes("kinocode");
  const cancel =
    !canWrite ||
    !localHost ||
    !official ||
    busy ||
    state?.signedIn ||
    state?.signInPending ||
    error !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- この端末でオンにした後、リレーの登録完了と認証方法の受信を待って外部ブラウザーを開く。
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
  if (!state.signedIn && official && state.availableProviders.length === 0) {
    return (
      <SettingsRow
        title={gt`K3 Connect account`}
        description={
          state.lastError === "relay-unreachable"
            ? failureText(state.lastError, gt)
            : gt`This relay does not offer sign-in. Pair with a QR code instead.`
        }
        control={
          localHost && canWrite ? (
            <Button
              size="xs"
              variant="outline"
              disabled={busy || state.signInPending}
              onClick={() => {
                onConsumed();
                signIn("kinocode");
              }}
            >
              <T>Try again</T>
            </Button>
          ) : null
        }
      />
    );
  }
  return (
    <K3RelayAccountSettingsView
      localHost={localHost}
      retryBrowser={
        localHost && canWrite && browserUrl
          ? () => openInBrowser({ authorizeUrl: browserUrl })
          : null
      }
      state={state}
      canWrite={canWrite}
      busy={busy}
      actions={{
        signIn,
        signOut: run(gt`Could not sign out`, account.signOut),
        setApproval: (requireApproval) =>
          run(gt`Could not change approval`, account.setApproval)(
            requireApproval,
            !requireApproval,
          ),
      }}
    />
  );
}
