import {
  createK3RelayEnvironmentAtoms,
  hostLacksK3Relay,
} from "@t3tools/client-runtime/state/k3relay";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type { K3RelayAccountPendingSignIn } from "@t3tools/client-runtime/k3relay";
import { ACCOUNT_APP_REDIRECT, encodeBase64url, pkceChallenge } from "@t3tools/shared/relay";
import { k3relayAccount } from "../connection/onboarding";
import * as Schema from "effect/Schema";
import {
  K3RelayAccountError,
  type EnvironmentId,
  type K3RelayAccountFailure,
  type K3RelayAccountProvider,
  type K3RelayAccountState,
  type K3RelayHostState,
  type K3RelayKinocodeUsageResult,
  type K3RelayPairingOffer,
} from "@t3tools/contracts";
import { useMessages } from "gt-react";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironmentQuery, useEnvironmentQuerySelector } from "../state/query";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";

/** The host's relay over its RPCs; on/off and the URL are server settings. */
const k3RelayEnvironment = createK3RelayEnvironmentAtoms(connectionAtomRuntime);

export interface K3RelayHostStateView {
  readonly state: K3RelayHostState | null;
  /** Null too for a host without the relay (an older K3 Code): its settings leave it out. */
  readonly error: string | null;
  /**
   * The host's relay is known: none, off, blocked by policy, registered, or failed to register
   * (an unregistered host is on no account list). A failed query or a relay still registering is not an answer, so
   * nothing waiting on this mistakes the host for another one before asking it for approval.
   */
  readonly loaded: boolean;
}

/** The host's live relay state. Nothing until the first state, so hosts without it show nothing. */
export function useK3RelayHostState(environmentId: EnvironmentId | null): K3RelayHostStateView {
  const resolve = useMessages();
  const atom =
    environmentId === null ? null : k3RelayEnvironment.state({ environmentId, input: {} });
  const query = useEnvironmentQuery(atom, resolve);
  const lacksRelay = useEnvironmentQuerySelector(atom, hostLacksK3Relay);
  return {
    state: query.data,
    error: query.data === null && !lacksRelay ? query.error : null,
    loaded:
      atom === null ||
      lacksRelay ||
      (query.isSuccess &&
        (query.data === null ||
          !query.data.enabled ||
          !query.data.policyAllowed ||
          !query.data.transportPolicyAllowed ||
          query.data.hostId !== null ||
          query.data.error !== null)),
  };
}

/** A failed call's message, or null when it succeeded or was cut off. */
export type K3RelayHostCall<A = unknown> = Promise<
  | { readonly ok: true; readonly value: A }
  | {
      readonly ok: false;
      readonly error: string | null;
      readonly failure?: K3RelayAccountFailure | undefined;
    }
>;

const isK3RelayAccountError = Schema.is(K3RelayAccountError);

const settle = async <A, E>(pending: Promise<AtomCommandResult<A, E>>): K3RelayHostCall<A> => {
  const result = await pending;
  if (result._tag === "Success") return { ok: true, value: result.value };
  if (isAtomCommandInterrupted(result)) return { ok: false, error: null };
  const error = squashAtomCommandFailure(result);
  const failure = isK3RelayAccountError(error) ? error.failure : undefined;
  return {
    ok: false,
    error: error instanceof Error ? error.message : String(error),
    ...(failure !== undefined ? { failure } : {}),
  };
};

export interface K3RelayHostActions {
  readonly setEnabled: (enabled: boolean) => K3RelayHostCall;
  readonly setNotifications: (notifications: boolean) => K3RelayHostCall;
  /** 自動化の Webhook を、リレーの公開 URL で受けるか。 */
  readonly setWebhooks: (webhooks: boolean) => K3RelayHostCall;
  /** 外部 AI クライアント向けの公開 `/mcp` 受け口をリレー上に開くか。 */
  readonly setMcp: (mcp: boolean) => K3RelayHostCall;
  readonly setRelayUrl: (url: string) => K3RelayHostCall;
  readonly createOffer: () => K3RelayHostCall<K3RelayPairingOffer>;
  readonly cancelOffer: () => K3RelayHostCall;
  /** With the confirmation code the user compared; omitted only when the host offered one tap. */
  readonly approve: (deviceId: string, confirmationCode?: string) => K3RelayHostCall;
  readonly reject: () => K3RelayHostCall;
  readonly revoke: (deviceId: string) => K3RelayHostCall;
  readonly rename: (deviceId: string, name: string) => K3RelayHostCall;
  /** Whether the device may introduce others and revoke ordinary devices (spec §18.2). */
  readonly setInvite: (deviceId: string, invite: boolean) => K3RelayHostCall;
}

export function useK3RelayHostActions(environmentId: EnvironmentId): K3RelayHostActions {
  const options = { reportFailure: false } as const;
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, options);
  const createPairingOffer = useAtomCommand(k3RelayEnvironment.createPairingOffer, options);
  const cancelPairing = useAtomCommand(k3RelayEnvironment.cancelPairing, options);
  const approvePairing = useAtomCommand(k3RelayEnvironment.approvePairing, options);
  const rejectPairing = useAtomCommand(k3RelayEnvironment.rejectPairing, options);
  const revokeDevice = useAtomCommand(k3RelayEnvironment.revokeDevice, options);
  const renameDevice = useAtomCommand(k3RelayEnvironment.renameDevice, options);
  const setDevicePermissions = useAtomCommand(k3RelayEnvironment.setDevicePermissions, options);
  return {
    setEnabled: (enabled) =>
      settle(updateSettings({ environmentId, input: { patch: { relay: { enabled } } } })),
    setNotifications: (notifications) =>
      settle(updateSettings({ environmentId, input: { patch: { relay: { notifications } } } })),
    setWebhooks: (webhooks) =>
      settle(updateSettings({ environmentId, input: { patch: { relay: { webhooks } } } })),
    setMcp: (mcp) =>
      settle(updateSettings({ environmentId, input: { patch: { relay: { mcp } } } })),
    setRelayUrl: (url) =>
      settle(updateSettings({ environmentId, input: { patch: { relay: { url } } } })),
    createOffer: () => settle(createPairingOffer({ environmentId, input: {} })),
    cancelOffer: () => settle(cancelPairing({ environmentId, input: {} })),
    approve: (deviceId, confirmationCode) =>
      settle(
        approvePairing({
          environmentId,
          input: confirmationCode === undefined ? { deviceId } : { deviceId, confirmationCode },
        }),
      ),
    reject: () => settle(rejectPairing({ environmentId, input: {} })),
    revoke: (deviceId) => settle(revokeDevice({ environmentId, input: { deviceId } })),
    rename: (deviceId, name) => settle(renameDevice({ environmentId, input: { deviceId, name } })),
    setInvite: (deviceId, invite) =>
      settle(setDevicePermissions({ environmentId, input: { deviceId, invite } })),
  };
}

export interface K3RelayAccountStateView {
  readonly state: K3RelayAccountState | null;
  readonly error: string | null;
}

/** The host's account at the relay and its approval policy (spec §20). Null on older hosts. */
export function useK3RelayAccountState(
  environmentId: EnvironmentId | null,
): K3RelayAccountStateView {
  const resolve = useMessages();
  const query = useEnvironmentQuery(
    environmentId === null ? null : k3RelayEnvironment.accountState({ environmentId, input: {} }),
    resolve,
  );
  return { state: query.data, error: query.data === null ? query.error : null };
}

// Only the initiating renderer has the verifier and the device key.
const desktopPending = new Map<EnvironmentId, K3RelayAccountPendingSignIn>();
export function takeDesktopSignIn(id: EnvironmentId, challenge: string) {
  const pending = desktopPending.get(id);
  if (!pending || pkceChallenge(pending.verifier) !== challenge) return null;
  desktopPending.delete(id);
  return pending;
}
export interface K3RelayAccountActions {
  readonly signIn: (
    provider: K3RelayAccountProvider,
    setupApi?: boolean,
    allowAccountDevices?: boolean,
  ) => K3RelayHostCall<{ readonly authorizeUrl: string }>;
  readonly signOut: () => K3RelayHostCall;
  readonly setApproval: (requireApproval: boolean, acknowledgedRisk: boolean) => K3RelayHostCall;
  readonly getKinocodeUsage: () => K3RelayHostCall<K3RelayKinocodeUsageResult>;
}

export function useK3RelayAccountActions(environmentId: EnvironmentId): K3RelayAccountActions {
  const options = { reportFailure: false } as const;
  const relay = useK3RelayHostState(environmentId);
  const prepare = useAtomCommand(k3relayAccount.startSignIn, options);
  const forget = useAtomCommand(k3relayAccount.forget, options);
  const signIn = useAtomCommand(k3RelayEnvironment.accountSignIn, options);
  const signOut = useAtomCommand(k3RelayEnvironment.accountSignOut, options);
  const setApproval = useAtomCommand(k3RelayEnvironment.accountSetApproval, options);
  const getKinocodeUsage = useAtomCommand(k3RelayEnvironment.getKinocodeUsage, options);
  return {
    signIn: async (provider, setupApi, allowAccountDevices) => {
      const previous = desktopPending.get(environmentId);
      if (previous) {
        desktopPending.delete(environmentId);
        await forget({ keyId: previous.keyId });
      }
      let desktop;
      if (window.k3relayDeviceKeys) {
        if (!relay.state?.relayUrl) return { ok: false, error: null };
        const prepared = await settle(
          prepare({
            provider,
            relayUrl: relay.state.relayUrl,
            redirect: ACCOUNT_APP_REDIRECT,
            desktop: true,
          }),
        );
        if (!prepared.ok) return prepared;
        const { pending } = prepared.value;
        desktopPending.set(environmentId, pending);
        desktop = {
          alg: pending.signer.alg,
          key: encodeBase64url(pending.signer.publicKey),
          challenge: pkceChallenge(pending.verifier),
        };
      }
      const result = await settle(
        signIn({
          environmentId,
          input: {
            provider,
            ...(desktop ? { desktop } : {}),
            ...(setupApi ? { setupApi: true } : {}),
            ...(allowAccountDevices ? { allowAccountDevices: true } : {}),
          },
        }),
      );
      if (!result.ok && desktop) {
        const pending = takeDesktopSignIn(environmentId, desktop.challenge);
        if (pending) await forget({ keyId: pending.keyId });
      }
      return result;
    },
    signOut: () => settle(signOut({ environmentId, input: {} })),
    setApproval: (requireApproval, acknowledgedRisk) =>
      settle(setApproval({ environmentId, input: { requireApproval, acknowledgedRisk } })),
    getKinocodeUsage: () => settle(getKinocodeUsage({ environmentId, input: {} })),
  };
}
