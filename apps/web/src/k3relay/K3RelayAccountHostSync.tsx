import { RegistryContext } from "@effect/atom-react";
import * as Option from "effect/Option";
import { useContext, useEffect, useEffectEvent } from "react";

import { k3relayAccount } from "~/connection/onboarding";
import { currentClientMetadata } from "~/connection/platform";
import { isHostedStaticApp } from "~/hostedPairing";
import { isLocalEnvironmentDisabled } from "~/localEnvironment";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { useAtomCommand } from "../state/use-atom-command";
import {
  failedDesktopChallengeAtom,
  dispatchK3RelayAccount,
  k3relayAccountScreenAtom,
} from "./accountSignIn";
import { takeDesktopSignIn, useK3RelayAccountState, useK3RelayHostState } from "./hostApi";

const SYNC_INTERVAL_MS = 5 * 60_000;
const SYNC_LOCK = "k3relay-account-host-sync";

/**
 * Keeps the account signed in across launches and adds its new hosts without opening the
 * sign-in screen, like T3 Connect does. Renders nothing.
 */
export function K3RelayAccountHostSync() {
  const registry = useContext(RegistryContext);
  const restore = useAtomCommand(k3relayAccount.restore, { reportFailure: false });
  const syncHosts = useAtomCommand(k3relayAccount.syncHosts, { reportFailure: false });
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const relay = useK3RelayHostState(primaryEnvironmentId);
  const { state: host } = useK3RelayAccountState(primaryEnvironmentId);
  const complete = useAtomCommand(k3relayAccount.completeSignIn, { reportFailure: false });
  const signOut = useAtomCommand(k3relayAccount.signOut, { reportFailure: false });
  // Known before the first knock, so this computer never asks itself for approval.
  const ownHostId = relay.state?.hostId ?? null;

  const run = useEffectEvent(async () => {
    // A computer with its own server waits for it, so it can tell itself apart from the rest.
    const noLocalServer = isHostedStaticApp() || isLocalEnvironmentDisabled();
    if (
      (document.hidden && !host?.desktopCode) ||
      (primaryEnvironmentId === null && !noLocalServer)
    )
      return;
    if (!relay.loaded) return;
    // Signed out already before the check too: a sign-out that ends meanwhile stays signed out.
    if (primaryEnvironmentId && host?.desktopCode && host.signedIn) {
      const pending = takeDesktopSignIn(primaryEnvironmentId, host.desktopCode.challenge);
      if (pending) {
        const url = new URL(pending.redirect);
        url.searchParams.set("state", pending.appState);
        url.searchParams.set("code", host.desktopCode.code);
        const result = await complete({ pending, callbackUrl: url.toString() });
        registry.set(
          failedDesktopChallengeAtom,
          result._tag === "Success" ? null : host.desktopCode.challenge,
        );
        if (result._tag !== "Success") return;
        dispatchK3RelayAccount(registry, { type: "signed-out" });
      }
    }
    const before = registry.get(k3relayAccountScreenAtom);
    const restored = await restore(undefined);
    if (restored._tag !== "Success" || Option.isNone(restored.value)) return;
    const { session, provider } = restored.value.value;
    if (session.keyId.startsWith("k3relay-account:desktop:")) {
      if (!host) return;
      if (!host.signedIn || host.accountId !== session.accountId) {
        await signOut({ keyId: session.keyId });
        dispatchK3RelayAccount(registry, { type: "signed-out" });
        return;
      }
    }
    const screen = registry.get(k3relayAccountScreenAtom);
    if (
      before.kind === "signed-out" &&
      screen.kind === "signed-out" &&
      before.signIn === null &&
      screen.signIn === null
    ) {
      dispatchK3RelayAccount(registry, {
        type: "session-restored",
        relayUrl: session.offer.relayUrl,
        session,
        provider,
      });
    }
    const sync = () =>
      syncHosts({
        ownHostId,
        ownEnvironmentId: primaryEnvironmentId,
        deviceName: currentClientMetadata().label ?? "K3 Code",
      });
    // Tabs share the kept session; one at a time adds hosts, and the others skip this round.
    if (typeof navigator.locks?.request === "function") {
      await navigator.locks.request(SYNC_LOCK, { ifAvailable: true }, (lock) =>
        lock === null ? undefined : sync(),
      );
    } else {
      await sync();
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- アカウントに後から加わったホストを、画面を開かずに定期的に取り込む。
  useEffect(() => {
    if (!relay.loaded) return;
    if (primaryEnvironmentId === null && !isHostedStaticApp() && !isLocalEnvironmentDisabled())
      return;
    if (host?.signedIn && !host.accountId) return;
    if (
      host?.desktopCode?.code ||
      !host?.signedIn ||
      ownHostId ||
      isHostedStaticApp() ||
      isLocalEnvironmentDisabled()
    )
      void run();
    const timer = setInterval(() => void run(), SYNC_INTERVAL_MS);
    const onVisible = () => {
      if (!document.hidden) void run();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [
    primaryEnvironmentId,
    relay.loaded,
    host?.desktopCode?.code,
    host?.signedIn,
    host?.accountId,
    ownHostId,
  ]);

  return null;
}
