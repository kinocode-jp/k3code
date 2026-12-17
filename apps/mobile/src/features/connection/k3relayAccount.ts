import {
  type K3RelayAccountHost,
  type K3RelayAccountHostRequest,
  type K3RelayAccountPendingSignIn,
  type K3RelayAccountScreenEvent,
  type K3RelayAccountScreenState,
  type K3RelayAccountSession,
  initialK3RelayAccountScreen,
  isK3RelayAccountCallback,
  reduceK3RelayAccountScreen,
} from "@t3tools/client-runtime/k3relay";
import { DEFAULT_K3_RELAY_URL } from "@t3tools/contracts";
import { Atom, type AtomRegistry } from "effect/reactivity";

export type MobileK3RelayAccountScreen = K3RelayAccountScreenState<
  K3RelayAccountPendingSignIn,
  K3RelayAccountSession,
  K3RelayAccountHost
>;
export type MobileK3RelayAccountEvent = K3RelayAccountScreenEvent<
  K3RelayAccountPendingSignIn,
  K3RelayAccountSession,
  K3RelayAccountHost
>;

/**
 * The device's account screen, kept while the app runs so leaving Add environment does not sign
 * out. The session is also kept across launches (`K3RelayAccountHostSync`).
 */
export const k3relayAccountScreenAtom: Atom.Writable<MobileK3RelayAccountScreen> = Atom.make(
  initialK3RelayAccountScreen<
    K3RelayAccountPendingSignIn,
    K3RelayAccountSession,
    K3RelayAccountHost
  >(DEFAULT_K3_RELAY_URL),
).pipe(Atom.withLabel("k3relay-account-screen"), Atom.keepAlive);

export const k3relayHostRequestsAtom = Atom.make<ReadonlyArray<K3RelayAccountHostRequest>>([]).pipe(
  Atom.withLabel("k3relay-host-requests"),
  Atom.keepAlive,
);

export const k3relayRemovingHostIdAtom = Atom.make<string | null>(null).pipe(
  Atom.withLabel("k3relay-removing-host-id"),
  Atom.keepAlive,
);

const connectAbortByRegistry = new WeakMap<AtomRegistry.AtomRegistry, AbortController>();

export const registerK3RelayConnectAbort = (
  registry: AtomRegistry.AtomRegistry,
  controller: AbortController,
) => {
  connectAbortByRegistry.set(registry, controller);
};

export const isCurrentK3RelayConnectAbort = (
  registry: AtomRegistry.AtomRegistry,
  controller: AbortController,
) => connectAbortByRegistry.get(registry) === controller;

export const clearK3RelayConnectAbort = (
  registry: AtomRegistry.AtomRegistry,
  controller: AbortController,
) => {
  if (connectAbortByRegistry.get(registry) === controller) {
    connectAbortByRegistry.delete(registry);
  }
};

export const abortK3RelayConnect = (registry: AtomRegistry.AtomRegistry) => {
  connectAbortByRegistry.get(registry)?.abort();
};

export const dispatchK3RelayAccount = (
  registry: AtomRegistry.AtomRegistry,
  event: MobileK3RelayAccountEvent,
) => {
  registry.update(k3relayAccountScreenAtom, (state) => reduceK3RelayAccountScreen(state, event));
  if (registry.get(k3relayAccountScreenAtom).kind !== "signed-in") {
    abortK3RelayConnect(registry);
    registry.set(k3relayRemovingHostIdAtom, null);
    registry.set(k3relayHostRequestsAtom, []);
  }
};

/**
 * A `k3relay://account/callback` that reached the app as a link rather than through the auth
 * session (Android can deliver both), until the account card takes it.
 */
export const pendingK3RelayAccountCallbackAtom = Atom.make<string | null>(null).pipe(
  Atom.withLabel("k3relay-account-callback"),
  Atom.keepAlive,
);

/** What `WebBrowser.openAuthSessionAsync` returned, as the callback to redeem, if any. */
export function authSessionCallback(result: {
  readonly type: string;
  readonly url?: string;
}): string | null {
  return result.type === "success" &&
    typeof result.url === "string" &&
    isK3RelayAccountCallback(result.url)
    ? result.url
    : null;
}
