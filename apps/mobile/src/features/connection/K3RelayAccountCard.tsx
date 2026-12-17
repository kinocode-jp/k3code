import { useIsFocused, useNavigation } from "@react-navigation/native";
import { isAppActive, useAppActive } from "../../lib/appState";
import { RegistryContext, useAtom, useAtomValue } from "@effect/atom-react";
import { connectionRoutes } from "@t3tools/client-runtime/connection";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  type K3RelayAccountHost,
  type K3RelayAccountScreenError,
  automaticAccountHost,
  k3relayAccountCallbackMatches,
  k3relayAccountScreenError,
  k3relayAccountScreenErrorText,
  k3relayAccountSignInChoices,
} from "@t3tools/client-runtime/k3relay";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { DEFAULT_K3_RELAY_URL, type EnvironmentId } from "@t3tools/contracts";
import { ACCOUNT_APP_REDIRECT, type AccountProvider } from "@t3tools/shared/relay";
import * as Option from "effect/Option";
import * as WebBrowser from "expo-web-browser";
import { T, useGT, useMessages } from "gt-react-native";
import { useContext, useEffect, useEffectEvent, useRef, useState } from "react";
import { ActivityIndicator, Platform, Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { useRemoteConnectionStatus } from "../../state/use-remote-environment-registry";
import { environmentCatalog } from "../../connection/catalog";
import { k3relayAccount } from "../../connection/onboarding";
import { m } from "../../i18n/messages";
import { cn } from "../../lib/cn";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  type MobileK3RelayAccountEvent,
  abortK3RelayConnect,
  authSessionCallback,
  clearK3RelayConnectAbort,
  dispatchK3RelayAccount,
  isCurrentK3RelayConnectAbort,
  k3relayAccountScreenAtom,
  k3relayHostRequestsAtom,
  k3relayRemovingHostIdAtom,
  pendingK3RelayAccountCallbackAtom,
  registerK3RelayConnectAbort,
} from "./k3relayAccount";

const EXTERNAL_PROVIDER_NAMES: Record<Exclude<AccountProvider, "kinocode">, string> = {
  github: "GitHub",
  google: "Google",
  apple: "Apple",
};

function providerName(provider: AccountProvider, gt: ReturnType<typeof useGT>): string {
  return provider === "kinocode" ? gt`Kinocode` : EXTERNAL_PROVIDER_NAMES[provider];
}

/** Host ids are long; the start tells a few machines apart until the host names itself. */
const shortHostId = (hostId: string) => hostId.slice(0, 10);

const hostSortRank = (host: K3RelayAccountHost) =>
  host.online === true ? 0 : host.online === false ? 2 : 1;

const sortAccountHosts = (hosts: ReadonlyArray<K3RelayAccountHost>) =>
  [...hosts].sort((left, right) => hostSortRank(left) - hostSortRank(right));

const screenError = (result: {
  readonly cause: Parameters<typeof squashAtomCommandFailure>[0]["cause"];
}): K3RelayAccountScreenError => {
  const error = squashAtomCommandFailure(result);
  return (
    k3relayAccountScreenError(error) ??
    (error instanceof Error
      ? { kind: "message", message: errorDisplayMessage(error, m) ?? error.message }
      : { kind: "account", reason: "sign-in-failed" })
  );
};

const isSessionExpired = (error: K3RelayAccountScreenError) =>
  error.kind === "account" && error.reason === "session-expired";

/**
 * Signs this device in to a K3 Relay account (spec §20), lists the account's hosts and connects
 * to one through its approval. The provider page opens in an auth session (Safari on iOS, Custom
 * Tabs on Android) that returns through `k3relay://account/callback`. On iOS Sign in with Apple
 * sits beside the other sign-ins, and without it the relay's other sign-ins are not offered.
 */
export function K3RelayAccountCard({
  method,
  defaultDeviceName,
  onConnected,
  onAdded,
}: {
  readonly method?: "kinocode" | "self-host" | undefined;
  readonly defaultDeviceName: string;
  readonly onConnected: (environmentId: EnvironmentId) => void;
  /** A host added in a run that then stopped on an error: confirmed while the screen stays. */
  readonly onAdded?: (environmentId: EnvironmentId) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const registry = useContext(RegistryContext);
  const state = useAtomValue(k3relayAccountScreenAtom);
  const navigation = useNavigation();
  // Hosts this device already reaches through a relay are marked added.
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const { connectedEnvironments } = useRemoteConnectionStatus();
  const online = new Set(
    connectedEnvironments
      .filter((host) => host.connectionState === "connected")
      .map((host) => host.environmentId),
  );
  const connectedHostIds = new Set<string>();
  const savedHostIds = new Set<string>();
  const savedHostLabels = new Map<string, string>();
  for (const entry of catalog.entries.values()) {
    for (const { profile } of connectionRoutes(entry)) {
      if (Option.isNone(profile) || profile.value._tag !== "K3RelayConnectionProfile") continue;
      const { hostId, environmentId, label } = profile.value;
      savedHostIds.add(hostId);
      if (online.has(environmentId)) connectedHostIds.add(hostId);
      if (label.trim()) savedHostLabels.set(hostId, label.trim());
    }
  }
  const [linkedCallback, setLinkedCallback] = useAtom(pendingK3RelayAccountCallbackAtom);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [deviceName, setDeviceName] = useState(defaultDeviceName);
  const [relayDraft, setRelayDraft] = useState<string | null>(() =>
    method === "self-host" && state.kind === "signed-out" ? state.relayUrl : null,
  );
  const [hostRequests, setHostRequests] = useAtom(k3relayHostRequestsAtom);
  const [decidingRequestId, setDecidingRequestId] = useState<string | null>(null);
  const removingHostId = useAtomValue(k3relayRemovingHostIdAtom);
  const redeemingRef = useRef(false);
  const offer = useAtomCommand(k3relayAccount.offer, { reportFailure: false });
  const startSignIn = useAtomCommand(k3relayAccount.startSignIn, { reportFailure: false });
  const completeSignIn = useAtomCommand(k3relayAccount.completeSignIn, { reportFailure: false });
  const forget = useAtomCommand(k3relayAccount.forget, { reportFailure: false });
  const signOutCommand = useAtomCommand(k3relayAccount.signOut, { reportFailure: false });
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
  const errorText = (error: K3RelayAccountScreenError) =>
    k3relayAccountScreenErrorText(error, resolve);

  const loadOffer = async (relayUrl: string) => {
    dispatch({ type: "offer-loading" });
    const result = await offer({ relayUrl });
    const current = registry.get(k3relayAccountScreenAtom);
    if (current.kind !== "signed-out" || current.relayUrl !== relayUrl) return;
    dispatch(
      result._tag === "Success"
        ? { type: "offer-loaded", providers: result.value.providers }
        : { type: "offer-failed", error: screenError(result) },
    );
  };
  const loadOfferIfUnasked = () => {
    const current = registry.get(k3relayAccountScreenAtom);
    if (current.kind === "signed-out" && current.offer.status === "idle") {
      void loadOffer(current.relayUrl);
    }
  };
  // Signing out, an expired session and a new relay all leave the offer unasked.
  const dispatch = (event: MobileK3RelayAccountEvent) => {
    dispatchK3RelayAccount(registry, event);
    loadOfferIfUnasked();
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
        setHostRequests(reqResult.value);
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
    const pending = current.signIn.pending;
    // Another sign-in's callback is not ours to redeem.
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

  const cancelWaitingSignIn = () => {
    const current = registry.get(k3relayAccountScreenAtom);
    if (current.kind !== "signed-out" || current.signIn?.step !== "waiting") return;
    // The callback already arrived (as a link) and is being redeemed; let it finish.
    if (redeemingRef.current) return;
    void forget({ keyId: current.signIn.pending.keyId });
    dispatch({ type: "sign-in-cancelled" });
  };

  const signIn = async (provider: AccountProvider) => {
    if (state.kind !== "signed-out") return;
    dispatch({ type: "sign-in-requested", provider });
    const started = await startSignIn({
      relayUrl: state.relayUrl,
      provider,
      redirect: ACCOUNT_APP_REDIRECT,
    });
    if (started._tag === "Failure") {
      dispatch(
        isAtomCommandInterrupted(started)
          ? { type: "sign-in-cancelled" }
          : { type: "sign-in-failed", error: screenError(started) },
      );
      return;
    }
    dispatch({ type: "sign-in-opened", pending: started.value.pending });
    let callback: string | null = null;
    try {
      callback = authSessionCallback(
        await WebBrowser.openAuthSessionAsync(started.value.authorizeUrl, ACCOUNT_APP_REDIRECT),
      );
    } catch {
      callback = null;
    }
    // Android can hand the callback to the app as a link instead; the link handler keeps it.
    const linked = registry.get(pendingK3RelayAccountCallbackAtom);
    if (callback === null && linked !== null) {
      registry.set(pendingK3RelayAccountCallbackAtom, null);
      callback = linked;
    }
    if (callback === null) {
      cancelWaitingSignIn();
      return;
    }
    await receiveCallback(callback);
  };

  const connectedInRun = useRef<EnvironmentId | null>(null);
  const signOut = async () => {
    setDetailsOpen(false);
    setDeviceName(defaultDeviceName);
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

  const confirmRemoveHost = (host: K3RelayAccountHost) => {
    if (registry.get(k3relayRemovingHostIdAtom) !== null) return;
    const name =
      savedHostLabels.get(host.hostId) ??
      host.hostName ??
      gt`Host ${{ hostId: shortHostId(host.hostId) }}`;
    Dialog.confirm({
      title: gt`Remove host from account?`,
      message: gt`Remove ${{ host: name }} from your K3 Connect account list? You can add it again later from that computer.`,
      confirmText: gt({ context: "verb, confirms removing a host from the account" })`Remove`,
      destructive: true,
      onConfirm: () => {
        void removeHost(host.hostId);
      },
    });
  };

  const cancelConnect = () => {
    abortK3RelayConnect(registry);
  };

  // The ref serves handlers at once; the state lets render pick the same next host.
  const attempted = useRef(new Set<string>());
  const [attemptedKeys, setAttemptedKeys] = useState<ReadonlySet<string>>(() => new Set());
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
      // Leaving now would strand the account's other hosts, so wait for the last one. Only while
      // the run can go on: the same conditions as `automaticKey`, read as they are now.
      const next =
        method !== "self-host" &&
        deviceName.trim() !== "" &&
        isAppActive() &&
        navigation.isFocused() &&
        registry.get(k3relayRemovingHostIdAtom) === null &&
        automaticAccountHost(
          registry.get(k3relayAccountScreenAtom),
          new Set(savedHostIds).add(host.hostId),
          attempted.current,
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

  const isOfficialCloud =
    state.relayUrl === DEFAULT_K3_RELAY_URL ||
    state.relayUrl === DEFAULT_K3_RELAY_URL.replace(/^wss:/u, "https:");
  const onOpen = useEffectEvent(() => {
    if (
      method === "kinocode" &&
      state.kind === "signed-out" &&
      state.signIn === null &&
      !isOfficialCloud
    ) {
      dispatch({ type: "relay-url-changed", relayUrl: DEFAULT_K3_RELAY_URL });
      return;
    }
    loadOfferIfUnasked();
    if (registry.get(k3relayAccountScreenAtom).kind === "signed-in") {
      void loadHosts();
    }
  });
  const onLinkedCallback = useEffectEvent((url: string) => void receiveCallback(url));

  const active = useAppActive();
  const focused = useIsFocused();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ホストの追加画面へ戻った時点の登録状況をリレーから取得する。
  useEffect(() => {
    if (active && focused) onOpen();
  }, [active, focused]);

  // Undefined while a host is being removed, so the run picks up again once that ends.
  const automaticKey =
    active && focused && method !== "self-host" && deviceName.trim() && removingHostId === null
      ? automaticAccountHost(state, savedHostIds, attemptedKeys)?.key
      : undefined;
  const connectAutomatically = useEffectEvent(() => {
    const candidate = automaticAccountHost(
      registry.get(k3relayAccountScreenAtom),
      savedHostIds,
      attempted.current,
    );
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
  const runCanGoOn = active && focused && removingHostId === null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 同じアカウントの未追加のホストを、1台ずつ順に接続する。
  useEffect(() => {
    if (automaticKey) connectAutomatically();
    else if (runCanGoOn) finishAutomaticRun();
  }, [automaticKey, runCanGoOn]);

  // A session restored in the background while this is open still needs its host list.
  const restoredKeyId =
    state.kind === "signed-in" && state.hosts.status === "loading" ? state.session.keyId : null;
  const loadRestoredHosts = useEffectEvent(() => void loadHosts());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- バックグラウンドで復元されたサインインのホスト一覧を読み込む。
  useEffect(() => {
    if (restoredKeyId !== null) loadRestoredHosts();
  }, [restoredKeyId]);

  const waitingForHost =
    state.kind === "signed-in" &&
    state.connecting === null &&
    state.hosts.status === "ready" &&
    state.hosts.hosts.length === 0;
  const checkForHost = useEffectEvent(() => {
    if (waitingForHost) void loadHosts(true);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- スマホが先にログインした場合、一覧を開いている間だけPCの登録を検出する。
  useEffect(() => {
    if (!active || !focused || !waitingForHost) return;
    const timer = setInterval(() => checkForHost(), 8000);
    return () => clearInterval(timer);
  }, [active, focused, waitingForHost]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- takes a callback that reached the app as a link; one with no sign-in waiting is dropped
  useEffect(() => {
    if (linkedCallback === null) return;
    setLinkedCallback(null);
    onLinkedCallback(linkedCallback);
  }, [linkedCallback, setLinkedCallback]);

  const interrupted =
    state.error?.kind === "account" && state.error.reason === "approval-interrupted";
  const hostDisplayName = (hostId: string, hostName?: string | null) =>
    savedHostLabels.get(hostId) ?? hostName ?? null;
  const connectingHost =
    state.kind === "signed-in" && state.connecting !== null && state.hosts.status === "ready"
      ? state.hosts.hosts.find((host) => host.hostId === state.connecting?.hostId)
      : undefined;
  const connectingHostLabel =
    state.kind === "signed-in" && state.connecting !== null
      ? hostDisplayName(state.connecting.hostId, connectingHost?.hostName)
      : null;
  const pendingHostRequests = hostRequests.filter((req) => req.status === "pending");
  const choices =
    state.kind === "signed-out" && state.offer.status === "ready"
      ? k3relayAccountSignInChoices(
          state.offer.providers,
          Platform.OS === "ios" ? "ios" : "android",
        )
      : null;
  return (
    <View collapsable={false} className="gap-2">
      <Text className="px-4 text-sm font-t3-medium text-foreground-muted">
        <T>K3 Connect account</T>
      </Text>
      <View
        collapsable={false}
        className="gap-3 rounded-[26px] border-continuous bg-grouped-card p-4"
      >
        {state.kind === "signed-out" ? (
          <>
            <Text className="text-sm leading-normal text-foreground-muted">
              <T>
                Connect safely to K3 Code on your home PC or server. Regular actions, chats, and
                notifications are end-to-end encrypted; the relay server cannot read them and does
                not store your email address or name.
              </T>
            </Text>

            <View collapsable={false} className="flex-row flex-wrap gap-2">
              <Pressable
                accessibilityRole="button"
                disabled={state.signIn !== null}
                onPress={() => {
                  setRelayDraft(null);
                  if (!isOfficialCloud) {
                    dispatch({ type: "relay-url-changed", relayUrl: DEFAULT_K3_RELAY_URL });
                  }
                }}
                className={cn(
                  "min-h-[40px] justify-center rounded-full px-4",
                  isOfficialCloud && relayDraft === null ? "bg-primary" : "border border-border",
                )}
              >
                <Text
                  className={cn(
                    "text-sm font-t3-medium",
                    isOfficialCloud && relayDraft === null
                      ? "text-primary-foreground"
                      : "text-foreground",
                  )}
                >
                  <T>Kinocode Cloud</T>
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={state.signIn !== null}
                onPress={() => setRelayDraft(state.relayUrl)}
                className={cn(
                  "min-h-[40px] justify-center rounded-full px-4",
                  !isOfficialCloud || relayDraft !== null ? "bg-primary" : "border border-border",
                )}
              >
                <Text
                  className={cn(
                    "text-sm font-t3-medium",
                    !isOfficialCloud || relayDraft !== null
                      ? "text-primary-foreground"
                      : "text-foreground",
                  )}
                >
                  <T>Self-host (k3-relay)</T>
                </Text>
              </Pressable>
            </View>
            {relayDraft === null ? (
              <View collapsable={false} className="flex-row flex-wrap items-center gap-2">
                <Text className="flex-1 text-sm leading-normal text-foreground-muted">
                  {gt`Server: ${{ relayUrl: state.relayUrl }}`}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={state.signIn !== null}
                  onPress={() => setRelayDraft(state.relayUrl)}
                  className="min-h-[44px] justify-center px-2"
                >
                  <Text className="text-base text-primary-text">
                    <T>Change</T>
                  </Text>
                </Pressable>
              </View>
            ) : (
              <View collapsable={false} className="gap-2">
                <AppTextInput
                  value={relayDraft}
                  onChangeText={setRelayDraft}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  accessibilityLabel={gt`Relay server address`}
                  className="min-h-[44px] text-base"
                />
                <View collapsable={false} className="flex-row justify-end gap-3">
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setRelayDraft(null)}
                    className="min-h-[44px] justify-center px-3"
                  >
                    <Text className="text-base text-foreground-muted">
                      <T>Cancel</T>
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      const next = relayDraft.trim();
                      setRelayDraft(null);
                      if (next !== "" && next !== state.relayUrl) {
                        dispatch({ type: "relay-url-changed", relayUrl: next });
                      }
                    }}
                    className="min-h-[44px] justify-center rounded-full bg-primary px-4"
                  >
                    <Text className="text-base font-t3-medium text-primary-foreground">
                      <T>Save</T>
                    </Text>
                  </Pressable>
                </View>
              </View>
            )}

            {state.signIn !== null ? (
              <View collapsable={false} className="flex-row items-center gap-2 py-1">
                <ActivityIndicator size="small" />
                <Text accessibilityLiveRegion="polite" className="text-sm text-foreground-muted">
                  {gt`Finish signing in with ${{ provider: providerName(state.signIn.provider, gt) }} in your browser.`}
                </Text>
              </View>
            ) : state.offer.status === "loading" || state.offer.status === "idle" ? (
              <View collapsable={false} className="flex-row items-center gap-2 py-1">
                <ActivityIndicator size="small" />
                <Text className="text-sm text-foreground-muted">
                  <T>Checking which sign-ins the relay offers…</T>
                </Text>
              </View>
            ) : state.offer.status === "failed" ? (
              <View collapsable={false} className="gap-2">
                <Text className="text-sm text-danger-foreground">
                  {errorText(state.offer.error)}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void loadOffer(state.relayUrl)}
                  className="min-h-[44px] justify-center self-start px-1"
                >
                  <Text className="text-base text-primary-text">
                    <T>Try again</T>
                  </Text>
                </Pressable>
              </View>
            ) : choices?.appleRequired ? (
              <Text className="text-sm leading-normal text-foreground-muted">
                <T>
                  This relay does not offer Sign in with Apple, which account sign-in needs on
                  iPhone and iPad. Pair with a QR code instead.
                </T>
              </Text>
            ) : (
              <View collapsable={false} className="gap-2">
                {(choices?.providers ?? []).map((provider) => (
                  <Pressable
                    key={provider}
                    accessibilityRole="button"
                    onPress={() => void signIn(provider)}
                    className={cn(
                      "min-h-[48px] flex-row items-center justify-center gap-2 rounded-full px-4",
                      provider === "apple" ? "bg-black" : "border border-border bg-transparent",
                    )}
                  >
                    {provider === "apple" && Platform.OS === "ios" ? (
                      <SymbolView
                        name={{ ios: "apple.logo", android: "lock" }}
                        size={18}
                        tintColor="#ffffff"
                      />
                    ) : null}
                    <Text
                      className={cn(
                        "text-base font-t3-medium",
                        provider === "apple" ? "text-white" : "text-foreground",
                      )}
                    >
                      {gt`Sign in with ${{ provider: providerName(provider, gt) }}`}
                    </Text>
                  </Pressable>
                ))}
                <Text className="text-xs leading-normal text-foreground-muted">
                  <T>
                    Turn on two-step verification with your sign-in provider to protect the account.
                  </T>
                </Text>
              </View>
            )}
          </>
        ) : (
          <>
            <View collapsable={false} className="flex-row items-center gap-3">
              <View className="size-11 items-center justify-center rounded-full bg-primary/10">
                <SymbolView
                  name="checkmark.circle.fill"
                  size={26}
                  tintColorClassName="accent-primary"
                />
              </View>
              <View className="flex-1 gap-1">
                <Text className="text-base font-t3-semibold text-foreground">{gt`Signed in with ${{ provider: providerName(state.provider, gt) }}`}</Text>
                <Text className="text-sm text-foreground-muted" numberOfLines={1}>
                  {deviceName.trim() || defaultDeviceName}
                </Text>
              </View>
            </View>
            {state.connecting ? (
              <View className="flex-row items-center gap-3 rounded-2xl bg-primary/10 p-3">
                <ActivityIndicator size="small" />
                <View className="flex-1 gap-1">
                  <Text
                    accessibilityLiveRegion="polite"
                    className="text-base font-t3-semibold text-foreground"
                  >
                    {state.connecting.step === "awaiting-approval"
                      ? gt`Waiting for the host to approve…`
                      : state.connecting.step === "redeeming"
                        ? gt`Signing in…`
                        : gt`Connecting…`}
                  </Text>
                  <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                    {connectingHostLabel ??
                      gt`Host ${{ hostId: shortHostId(state.connecting.hostId) }}`}
                  </Text>
                </View>
              </View>
            ) : null}
            {state.error ? (
              <Text
                selectable
                accessibilityLiveRegion="polite"
                className="rounded-xl bg-danger/10 p-3 text-sm leading-normal text-danger-foreground"
              >
                {errorText(state.error)}
              </Text>
            ) : null}
            {pendingHostRequests.length > 0 ? (
              <View collapsable={false} className="gap-2">
                <Text className="text-sm font-t3-medium text-foreground">
                  <T>Machines waiting to join</T>
                </Text>
                {pendingHostRequests.map((req) => (
                  <View
                    key={req.requestId}
                    collapsable={false}
                    className="gap-2 rounded-2xl border border-border p-3"
                  >
                    <View
                      collapsable={false}
                      className="flex-row items-center justify-between gap-2"
                    >
                      <Text className="flex-1 text-sm font-t3-medium text-foreground">
                        {req.hostName ?? shortHostId(req.hostId)}
                      </Text>
                      <Text
                        selectable
                        className="font-mono text-base font-t3-semibold text-foreground"
                      >
                        {req.confirmationCode}
                      </Text>
                    </View>
                    <View collapsable={false} className="flex-row justify-end gap-2">
                      <Pressable
                        accessibilityRole="button"
                        disabled={decidingRequestId === req.requestId}
                        onPress={() => void rejectHostRequest(req.requestId)}
                        className="min-h-[40px] justify-center rounded-full border border-border px-4"
                      >
                        <Text className="text-sm font-t3-medium text-danger-foreground">
                          <T>Reject</T>
                        </Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        disabled={decidingRequestId === req.requestId}
                        onPress={() => void approveHostRequest(req.requestId, req.hk)}
                        className="min-h-[40px] justify-center rounded-full bg-primary px-4"
                      >
                        <Text className="text-sm font-t3-medium text-primary-foreground">
                          <T>Approve</T>
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                ))}
              </View>
            ) : null}

            {state.connecting?.step === "awaiting-approval" ? (
              <View
                collapsable={false}
                className="items-center gap-3 rounded-2xl border border-border px-3 py-4"
              >
                <Text className="text-sm text-foreground-muted">
                  <T>Confirmation code</T>
                </Text>
                <Text
                  selectable
                  accessibilityLabel={gt`Confirmation code ${{ code: state.connecting.confirmationCode }}`}
                  className="font-mono text-3xl font-t3-semibold tracking-widest text-foreground"
                >
                  {state.connecting.confirmationCode}
                </Text>
                <Text className="text-center text-sm leading-normal text-foreground-muted">
                  <T>
                    Check that the host shows exactly this code, then approve there. If the codes
                    differ, reject on the host: someone else may be pairing.
                  </T>
                </Text>
                <Text className="text-center text-sm text-primary-text">
                  <T>
                    On your computer, go to Settings › Mobile &amp; access › K3 Connect. You can
                    switch apps while waiting. This app will resume and finish connecting when you
                    return.
                  </T>
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={cancelConnect}
                  className="min-h-[44px] justify-center rounded-full border border-border px-5"
                >
                  <Text className="text-sm font-t3-medium text-foreground">
                    <T>Cancel</T>
                  </Text>
                </Pressable>
              </View>
            ) : (
              <>
                <View collapsable={false} className="gap-1">
                  <View collapsable={false} className="flex-row items-center justify-between">
                    <Text className="text-sm font-t3-medium text-foreground">
                      <T>Hosts on this account</T>
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      disabled={
                        state.hosts.status === "loading" ||
                        state.connecting !== null ||
                        removingHostId !== null
                      }
                      onPress={() => void loadHosts()}
                      className="min-h-[44px] justify-center px-2"
                    >
                      <Text className="text-base text-primary-text">
                        <T>Refresh</T>
                      </Text>
                    </Pressable>
                  </View>
                  {state.hosts.status === "loading" ? (
                    <View collapsable={false} className="flex-row items-center gap-2 py-1">
                      <ActivityIndicator size="small" />
                      <Text className="text-sm text-foreground-muted">
                        <T>Loading your hosts…</T>
                      </Text>
                    </View>
                  ) : state.hosts.status === "failed" ? (
                    <Text className="text-sm text-danger-foreground">
                      {errorText(state.hosts.error)}
                    </Text>
                  ) : state.hosts.hosts.length === 0 ? (
                    <Text className="text-sm leading-normal text-foreground-muted">
                      <T>
                        Waiting for a computer. Sign in with the same account under Settings ›
                        Mobile &amp; access on your computer. This list refreshes automatically.
                      </T>
                    </Text>
                  ) : (
                    sortAccountHosts(state.hosts.hosts).map((host) => {
                      const saved = connectedHostIds.has(host.hostId);
                      const connecting = state.connecting?.hostId === host.hostId;
                      const removing = removingHostId === host.hostId;
                      const removingAny = removingHostId !== null;
                      const disabled =
                        saved ||
                        removingAny ||
                        state.connecting !== null ||
                        deviceName.trim() === "";
                      const label = hostDisplayName(host.hostId, host.hostName);
                      return (
                        <View
                          key={host.hostId}
                          collapsable={false}
                          className="min-h-[52px] flex-row items-center justify-between gap-2.5 py-1"
                        >
                          <SymbolView
                            name="desktopcomputer"
                            size={22}
                            tintColorClassName={
                              host.online === false ? "accent-foreground-muted" : "accent-primary"
                            }
                          />
                          <View collapsable={false} className="flex-1 gap-0.5">
                            <Text
                              className={cn(
                                "text-sm font-t3-medium text-foreground",
                                label === null && "font-mono",
                              )}
                              numberOfLines={1}
                            >
                              {label ?? gt`Host ${{ hostId: shortHostId(host.hostId) }}`}
                            </Text>
                            <View collapsable={false} className="flex-row items-center gap-2">
                              {label !== null ? (
                                <Text className="font-mono text-xs text-foreground-muted">
                                  {shortHostId(host.hostId)}
                                </Text>
                              ) : null}
                              {host.online === true ? (
                                <Text className="text-xs font-t3-medium text-primary-text">
                                  {gt({ context: "host connection status" })`Online`}
                                </Text>
                              ) : host.online === false ? (
                                <Text className="text-xs text-foreground-muted">
                                  {gt({ context: "host connection status" })`Offline`}
                                </Text>
                              ) : null}
                            </View>
                          </View>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={gt({
                              context: "verb, removes a host from the account",
                            })`Remove`}
                            disabled={removingAny || state.connecting !== null}
                            onPress={() => confirmRemoveHost(host)}
                            className={cn(
                              "min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-border px-3",
                              (removingAny || state.connecting !== null) && "opacity-50",
                            )}
                          >
                            <Text className="text-xs font-t3-medium text-danger-foreground">
                              {removing
                                ? gt`Removing…`
                                : gt({
                                    context: "verb, removes a host from the account",
                                  })`Remove`}
                            </Text>
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            disabled={disabled}
                            onPress={() => void connect(host)}
                            className={cn(
                              "min-h-[44px] justify-center rounded-full bg-primary px-4",
                              disabled && "opacity-50",
                            )}
                          >
                            <Text className="text-base font-t3-medium text-primary-foreground">
                              {saved
                                ? gt({ context: "an environment already on this device" })`Added`
                                : connecting
                                  ? state.connecting?.step === "redeeming"
                                    ? gt`Signing in…`
                                    : gt`Connecting…`
                                  : interrupted || savedHostIds.has(host.hostId)
                                    ? gt`Reconnect`
                                    : gt({ context: "verb, connects to a host" })`Connect`}
                            </Text>
                          </Pressable>
                        </View>
                      );
                    })
                  )}
                  {state.hosts.status === "ready" && state.hosts.hosts.length > 0 ? (
                    <Text className="text-xs leading-normal text-foreground-muted">
                      <T>
                        Offline or older hosts are shown by their ID. Remove stale hosts you no
                        longer use.
                      </T>
                    </Text>
                  ) : null}
                </View>
              </>
            )}
            {!state.connecting ? (
              <>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: detailsOpen }}
                  onPress={() => setDetailsOpen(!detailsOpen)}
                  className="min-h-[48px] flex-row items-center justify-between border-t border-border"
                >
                  <Text className="text-sm font-t3-medium text-foreground">
                    <T>Device and account settings</T>
                  </Text>
                  <SymbolView
                    name={detailsOpen ? "chevron.up" : "chevron.down"}
                    size={16}
                    tintColorClassName="accent-foreground-muted"
                  />
                </Pressable>
                {detailsOpen || !deviceName.trim() ? (
                  <>
                    <View collapsable={false} className="gap-1">
                      <Text className="text-sm text-foreground-muted">
                        <T>Name for this device</T>
                      </Text>
                      <AppTextInput
                        value={deviceName}
                        onChangeText={setDeviceName}
                        maxLength={64}
                        editable={state.connecting === null}
                        accessibilityLabel={gt`Name for this device`}
                        className="min-h-[44px] text-base"
                      />
                      <Text className="text-xs text-foreground-muted">
                        <T>Shown on the host's approval screen. The relay never sees it.</T>
                      </Text>
                    </View>
                    <Text selectable className="text-xs text-foreground-muted">
                      {state.relayUrl}
                    </Text>
                    <View
                      collapsable={false}
                      className="gap-1 rounded-2xl border border-border px-3 py-2.5"
                    >
                      <Text className="text-xs font-t3-medium text-foreground-muted">
                        <T>Headless server enrollment</T>
                      </Text>
                      <Text selectable className="font-mono text-xs text-foreground">
                        {/* oxlint-disable-next-line t3code/no-untranslated-copy -- CLI command */}
                        {`k3 connect --for ${state.session.accountId}`}
                      </Text>
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      disabled={state.connecting !== null || removingHostId !== null}
                      onPress={() => void signOut()}
                      className={cn(
                        "min-h-[44px] justify-center px-2",
                        (state.connecting !== null || removingHostId !== null) && "opacity-50",
                      )}
                    >
                      <Text className="text-base text-primary-text">
                        <T>Sign out</T>
                      </Text>
                    </Pressable>
                  </>
                ) : null}
              </>
            ) : null}
          </>
        )}

        {state.kind === "signed-out" && state.error !== null ? (
          <Text accessibilityLiveRegion="polite" className="text-sm text-danger-foreground">
            {errorText(state.error)}
          </Text>
        ) : null}
      </View>
    </View>
  );
}
