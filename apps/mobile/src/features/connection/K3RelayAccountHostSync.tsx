import { RegistryContext } from "@effect/atom-react";
import * as Device from "expo-device";
import * as Option from "effect/Option";
import { useContext, useEffect, useEffectEvent, useRef } from "react";

import { k3relayAccount } from "../../connection/onboarding";
import { useAppActive } from "../../lib/appState";
import { useAtomCommand } from "../../state/use-atom-command";
import { dispatchK3RelayAccount, k3relayAccountScreenAtom } from "./k3relayAccount";

const SYNC_INTERVAL_MS = 5 * 60_000;

/**
 * Keeps the account signed in across launches and adds its new hosts while the app is in
 * front, without opening Add environment. A phone is never a host, so none is skipped as its own.
 */
export function K3RelayAccountHostSync() {
  const registry = useContext(RegistryContext);
  const restore = useAtomCommand(k3relayAccount.restore, { reportFailure: false });
  const syncHosts = useAtomCommand(k3relayAccount.syncHosts, { reportFailure: false });
  const active = useAppActive();
  // A run can wait minutes on approvals; the next one is skipped rather than queued behind it.
  const running = useRef(false);

  const syncOnce = async () => {
    // Signed out already before the check too: a sign-out that ends meanwhile stays signed out.
    const before = registry.get(k3relayAccountScreenAtom);
    const restored = await restore(undefined);
    if (restored._tag !== "Success" || Option.isNone(restored.value)) return;
    const { session, provider } = restored.value.value;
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
    await syncHosts({
      ownHostId: null,
      ownEnvironmentId: null,
      deviceName: Device.deviceName ?? "K3 Code",
    });
  };
  const run = useEffectEvent(async () => {
    if (running.current) return;
    running.current = true;
    await syncOnce().finally(() => {
      running.current = false;
    });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- アプリが前面にある間、アカウントに後から加わったホストを定期的に取り込む。
  useEffect(() => {
    if (!active) return;
    void run();
    const timer = setInterval(() => void run(), SYNC_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [active]);

  return null;
}
