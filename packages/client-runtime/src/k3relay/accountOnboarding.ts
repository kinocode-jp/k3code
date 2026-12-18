import type { EnvironmentId } from "@t3tools/contracts";
import type { AccountProvider } from "@t3tools/shared/relay";
import * as Clock from "effect/Clock";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Socket from "effect/socket/Socket";
import * as HttpClient from "effect/http/HttpClient";

import type { ConnectionAttemptError } from "../connection/model.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import { connectionRoutes } from "../connection/routes.ts";
import * as ClientCapabilities from "../platform/capabilities.ts";
import type * as Persistence from "../platform/persistence.ts";
import * as ManagedRelay from "../relay/managedRelay.ts";
import {
  K3RelayAccountClientError,
  type K3RelayAccountHost,
  type K3RelayAccountHostRequest,
  type K3RelayAccountOffer,
  type K3RelayAccountPendingSignIn,
  type K3RelayAccountSession,
  approveK3RelayAccountHostRequest,
  completeK3RelayAccountSignIn,
  connectK3RelayAccountHost,
  fetchK3RelayAccountOffer,
  listK3RelayAccountHostRequests,
  listK3RelayAccountHosts,
  prepareDeviceLeave,
  deliverDeviceLeave,
  rejectK3RelayAccountHostRequest,
  removeK3RelayAccountHost,
  renewK3RelayAccountSession,
  startK3RelayAccountSignIn,
} from "./account.ts";
import {
  K3RelayAccountSessionStore,
  type SavedK3RelayAccount,
  decodeSavedK3RelayAccount,
  encodeSavedK3RelayAccount,
} from "./accountSessionStore.ts";
import { DeviceKeyStore } from "./deviceKeyStore.ts";
import {
  type K3RelayPairingError,
  type K3RelayPairingProgress,
  saveK3RelayPairedDevice,
} from "./pairing.ts";

/**
 * The device side of accounts (spec §20) as one service, so web, desktop and mobile screens
 * reach it the same way as QR pairing. Sessions and sign-ins in progress stay in memory, held
 * by the screen; this service only owns their keys.
 */
export class K3RelayAccountOnboarding extends Context.Service<
  K3RelayAccountOnboarding,
  {
    /** What the relay offers, from `/.well-known/k3-relay`: the providers it turned on. */
    readonly offer: (
      relayUrl: string,
    ) => Effect.Effect<K3RelayAccountOffer, K3RelayAccountClientError>;
    /** Starts a sign-in. Open `authorizeUrl` in a browser that returns to `redirect`. */
    readonly startSignIn: (input: {
      readonly relayUrl: string;
      readonly provider: AccountProvider;
      readonly redirect?: string;
      readonly desktop?: boolean;
    }) => Effect.Effect<
      { readonly authorizeUrl: string; readonly pending: K3RelayAccountPendingSignIn },
      K3RelayAccountClientError
    >;
    /** Redeems a callback once. Failed redemption drops only the pending sign-in's key. */
    readonly completeSignIn: (
      pending: K3RelayAccountPendingSignIn,
      callbackUrl: string,
    ) => Effect.Effect<K3RelayAccountSession, K3RelayAccountClientError>;
    /**
     * Ends a sign-in or a session on this device by dropping its key. The hosts it added or
     * declined stay remembered for the next sign-in to the same account.
     */
    readonly forget: (keyId: string) => Effect.Effect<void>;
    /**
     * Signing out on purpose, like T3 Connect's: removes the computers added through the account
     * and forgets which hosts were added or declined here.
     */
    readonly signOut: (keyId: string) => Effect.Effect<void, K3RelayAccountClientError>;
    /** The session this device kept from an earlier launch, if it still has its key. */
    readonly restore: Effect.Effect<
      Option.Option<{ readonly session: K3RelayAccountSession; readonly provider: AccountProvider }>
    >;
    /**
     * Adds the kept account's hosts this device has not added or declined yet, one at a time.
     * This computer's own host (by id, or by environment once paired) is never added to itself.
     */
    readonly syncHosts: (input: {
      readonly ownHostId: string | null;
      readonly ownEnvironmentId: EnvironmentId | null;
      readonly deviceName: string;
    }) => Effect.Effect<ReadonlyArray<EnvironmentId>>;
    readonly listHosts: (
      session: K3RelayAccountSession,
    ) => Effect.Effect<ReadonlyArray<K3RelayAccountHost>, K3RelayAccountClientError>;
    readonly removeHost: (
      session: K3RelayAccountSession,
      hostId: string,
    ) => Effect.Effect<void, K3RelayAccountClientError>;
    readonly listHostRequests: (
      session: K3RelayAccountSession,
    ) => Effect.Effect<ReadonlyArray<K3RelayAccountHostRequest>, K3RelayAccountClientError>;
    readonly approveHostRequest: (
      session: K3RelayAccountSession,
      requestId: string,
      hk: string,
    ) => Effect.Effect<void, K3RelayAccountClientError>;
    readonly rejectHostRequest: (
      session: K3RelayAccountSession,
      requestId: string,
    ) => Effect.Effect<void, K3RelayAccountClientError>;
    /**
     * Knocks on the host, waits for its user to approve, then saves the environment. Joins a
     * background knock on the same host, showing its code, and cancelling cancels that knock.
     */
    readonly connectHost: (
      input: {
        readonly session: K3RelayAccountSession;
        readonly host: K3RelayAccountHost;
        readonly deviceName: string;
        readonly ownEnvironmentId?: EnvironmentId | null;
      },
      onProgress: (progress: K3RelayPairingProgress) => Effect.Effect<void>,
    ) => Effect.Effect<
      EnvironmentId,
      | K3RelayAccountClientError
      | K3RelayPairingError
      | ConnectionAttemptError
      | Persistence.ConnectionPersistenceError
    >;
  }
>()("@t3tools/client-runtime/k3relay/accountOnboarding/K3RelayAccountOnboarding") {}

const RENEW_MARGIN_MS = 15 * 60_000;
/** The host is not the one listed, or is this computer: asking again would repeat it. */
const DECLINED: ReadonlySet<string> = new Set(["key-mismatch", "host-mismatch"]);
/**
 * Declines only once the host showed the code. Before that, `rejected` can be the relay briefly
 * missing the host's record, and a host that truly left the account is no longer listed anyway.
 */
const DECLINED_ONCE_ASKED: ReadonlySet<string> = new Set(["rejected", "timeout"]);
/** A host that failed before any answer is left alone this long by the background. */
const RETRY_AFTER_FAILURE_MS = 3 * 60 * 60_000;
/** The `reason` a failed knock gives, if any. */
const failureReason = (exit: Exit.Exit<unknown, unknown>): string | undefined => {
  if (Exit.isSuccess(exit)) return undefined;
  const failed = exit.cause.reasons.find(Cause.isFailReason);
  const reason = (failed?.error as { readonly reason?: unknown } | undefined)?.reason;
  return typeof reason === "string" ? reason : undefined;
};

/** @public */
export const make = Effect.gen(function* () {
  const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
  const context = yield* Effect.context<
    HttpClient.HttpClient | ClientCapabilities.ClientPresentation | Socket.WebSocketConstructor
  >();
  const keys = yield* Effect.serviceOption(DeviceKeyStore);
  const dpop = yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner);
  const provided = Effect.provide(
    Layer.mergeAll(
      Layer.succeedContext(context),
      SecureRandom.layerWebCrypto,
      Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, registry),
    ),
  );
  const optional = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Option.isSome(keys) ? Effect.provideService(DeviceKeyStore, keys.value) : (self) => self,
      Option.isSome(dpop)
        ? Effect.provideService(ManagedRelay.ManagedRelayDpopSigner, dpop.value)
        : (self) => self,
    );
  const store = yield* Effect.serviceOption(K3RelayAccountSessionStore);
  const storageError = () =>
    new K3RelayAccountClientError({
      reason: "device-key-unavailable",
      detail: "Could not verify the saved account.",
    });
  // Never treat an unreadable record as an empty one when changing accounts.
  const readChecked = Option.isSome(store)
    ? store.value.read.pipe(
        Effect.mapError(storageError),
        Effect.flatMap((text) => {
          if (Option.isNone(text)) return Effect.succeedNone;
          const decoded = decodeSavedK3RelayAccount(text.value);
          return decoded === null ? Effect.fail(storageError()) : Effect.succeedSome(decoded);
        }),
      )
    : Effect.succeed(Option.none<SavedK3RelayAccount>());
  const readSaved = readChecked.pipe(Effect.orElseSucceed(() => Option.none()));
  const writeSaved = (saved: SavedK3RelayAccount) =>
    Option.isSome(store)
      ? Effect.uninterruptible(store.value.write(encodeSavedK3RelayAccount(saved)))
      : Effect.void;
  const clearSaved = Option.isSome(store) ? Effect.uninterruptible(store.value.clear) : Effect.void;
  // Every read and read-change-write of the kept record goes through this, so none is lost.
  const savedLock = yield* Semaphore.make(1);
  const acquireLock = Option.isSome(store) ? store.value.acquireLock : undefined;
  const exclusive =
    (name: "record" | "change", semaphore: Semaphore.Semaphore) =>
    <A, E, R>(work: Effect.Effect<A, E, R>) =>
      semaphore.withPermits(1)(
        acquireLock === undefined
          ? work
          : Effect.acquireUseRelease(
              acquireLock(name),
              () => work,
              (release) => Effect.sync(release),
            ),
      );
  const locked = exclusive("record", savedLock);
  const keptKeyId = (saved: Option.Option<SavedK3RelayAccount>) =>
    Option.isSome(saved) ? (saved.value.signedIn?.session.keyId ?? null) : null;
  // Sessions seen in the kept record. A save can fail without saying so; such a session lives in
  // memory only, and the record says nothing about whether it is still signed in.
  const keptKeyIds = new Set<string>();
  /** Applies `change` to the kept record while it still holds the session `keyId` names. */
  const updateSaved = (
    keyId: string,
    change: (saved: SavedK3RelayAccount) => SavedK3RelayAccount | null,
  ) =>
    locked(
      Effect.flatMap(readSaved, (saved) => {
        if (Option.isNone(saved) || keptKeyId(saved) !== keyId) return Effect.void;
        const next = change(saved.value);
        return next === null ? Effect.void : writeSaved(next);
      }),
    );
  const markHandled = (keyId: string, hostIds: ReadonlyArray<string>) =>
    updateSaved(keyId, (saved) =>
      hostIds.every((hostId) => saved.handledHostIds.includes(hostId))
        ? null
        : { ...saved, handledHostIds: [...saved.handledHostIds, ...hostIds] },
    );
  const dropKey = (keyId: string) =>
    Option.isSome(keys) ? Effect.ignore(keys.value.remove(keyId)) : Effect.void;

  const forget = (keyId: string) =>
    Effect.andThen(
      updateSaved(keyId, (saved) => ({ ...saved, signedIn: null })),
      dropKey(keyId),
    );
  // A tab can change accounts while another tab waits for a relay response.
  const currentRecord = Effect.fn("K3RelayAccountOnboarding.currentRecord")(function* (
    session: K3RelayAccountSession,
  ) {
    const saved = yield* locked(readChecked);
    if (Option.isNone(saved) || keptKeyId(saved) !== session.keyId) {
      if (Option.isSome(saved) || keptKeyIds.has(session.keyId)) {
        // Missing data can mean either a transient vault failure or a completed sign-out.
        if (Option.isNone(saved) && Option.isSome(keys)) {
          const loaded = yield* Effect.result(keys.value.load(session.keyId));
          if (loaded._tag === "Failure" || Option.isSome(loaded.success)) {
            return yield* new K3RelayAccountClientError({
              reason: "device-key-unavailable",
              detail: "Could not verify the saved sign-in.",
            });
          }
        }
        return yield* new K3RelayAccountClientError({
          reason: "session-expired",
          detail: "The account changed in another window.",
        });
      }
      return null;
    }
    return saved.value;
  });
  /**
   * The kept session's newest token, renewed well before it runs out, since a connect asks for
   * tickets through a ten-minute approval. An expired token on a relay without renewal also requires sign-in.
   */
  const fresh = Effect.fn("K3RelayAccountOnboarding.fresh")(function* (
    session: K3RelayAccountSession,
  ) {
    const saved = yield* currentRecord(session);
    if (saved === null) return session;
    const keptToken = saved.signedIn?.session;
    const latest =
      keptToken !== undefined && keptToken.expiresAt > session.expiresAt
        ? { ...session, token: keptToken.token, expiresAt: keptToken.expiresAt }
        : session;
    const now = yield* Clock.currentTimeMillis;
    if (latest.expiresAt - now > RENEW_MARGIN_MS) return latest;
    const renewed = yield* renewK3RelayAccountSession(latest).pipe(
      provided,
      Effect.catch((error) => {
        if (error.reason === "session-expired") {
          return Effect.andThen(forget(session.keyId), Effect.fail(error));
        }
        if (latest.expiresAt > now) return Effect.succeed(latest);
        if (error.reason !== "accounts-unavailable") return Effect.fail(error);
        // Older relays have no renewal endpoint. After expiry the only way back is sign-in.
        const expired = new K3RelayAccountClientError({
          reason: "session-expired",
          detail: "The sign-in expired. Sign in again.",
        });
        return Effect.andThen(forget(session.keyId), Effect.fail(expired));
      }),
    );
    // A renewal response may arrive after a different tab has already signed out.
    yield* currentRecord(session);
    if (renewed !== latest) {
      yield* updateSaved(session.keyId, (current) =>
        current.signedIn === null
          ? null
          : {
              ...current,
              signedIn: {
                ...current.signedIn,
                session: {
                  ...current.signedIn.session,
                  token: renewed.token,
                  expiresAt: renewed.expiresAt,
                },
              },
            },
      );
    }
    return renewed;
  });

  /** Moves on each time this device leaves an account; a knock from before it never saves. */
  let accountGeneration = 0;
  // Keep retrying in this process even when the keychain could not persist the marker.
  let cleanupRequired = false;
  interface ConnectInput {
    readonly session: K3RelayAccountSession;
    readonly host: K3RelayAccountHost;
    readonly deviceName: string;
    readonly ownEnvironmentId?: EnvironmentId | null;
    /** The generation the caller saw the account in; now if left out. */
    readonly generation?: number;
  }
  const connectOnce = Effect.fn("K3RelayAccountOnboarding.connectOnce")(function* (
    input: ConnectInput,
    onProgress: (progress: K3RelayPairingProgress) => Effect.Effect<void>,
    startedIn: number,
    codeShown: Effect.Effect<boolean>,
  ) {
    const stillInAccount = Effect.gen(function* () {
      if (cleanupRequired || startedIn !== accountGeneration) return yield* Effect.interrupt;
      // Another tab or window may have signed out: the kept record is what they share.
      yield* currentRecord(input.session).pipe(Effect.catch(() => Effect.interrupt));
    });
    const session = yield* fresh(input.session);
    yield* stillInAccount;
    const paired = yield* optional(
      connectK3RelayAccountHost(
        session,
        input.host,
        { deviceName: input.deviceName, currentSession: fresh(session), codeShown },
        onProgress,
      ),
    ).pipe(provided);
    // Approved but no longer wanted: the new key would never be used.
    yield* stillInAccount.pipe(Effect.onInterrupt(() => dropKey(paired.keyId)));
    yield* onProgress({ phase: "redeeming" });
    const environmentId = yield* optional(
      saveK3RelayPairedDevice(paired, input.ownEnvironmentId ?? null, "k3-account", stillInAccount),
    ).pipe(provided);
    yield* markHandled(session.keyId, [input.host.hostId]);
    return environmentId;
  });
  type ConnectError = Effect.Error<ReturnType<typeof connectOnce>>;
  type Watcher = (progress: K3RelayPairingProgress) => Effect.Effect<void>;
  interface Running {
    readonly keyId: string;
    readonly done: Deferred.Deferred<EnvironmentId, ConnectError>;
    readonly watchers: Set<Watcher>;
    last: K3RelayPairingProgress | undefined;
    fiber: Fiber.Fiber<EnvironmentId, ConnectError> | undefined;
    cancelled: boolean;
    /** The screen's user cancelled it: an answer, like a rejection. */
    cancelledByUser: boolean;
    /** A screen showed the code at some point. */
    asked: boolean;
    /** Screens watching now; the background alone cannot show the code. */
    screens: number;
  }
  // A different window can replace the sign-in without restarting this runtime.
  const knockKey = (keyId: string, hostId: string) => JSON.stringify([keyId, hostId]);
  const running = new Map<string, Running>();
  /** When a host last failed without answering, so the background does not knock it again soon. */
  const failedAt = new Map<string, number>();
  /**
   * Records how a knock ended, whoever started it: a host that said no, or whose approval was
   * cancelled or left unanswered, is not asked again; one that failed before that waits a while.
   */
  const settleKnock = Effect.fn("K3RelayAccountOnboarding.settleKnock")(function* (
    keyId: string,
    hostId: string,
    entry: Running,
    exit: Exit.Exit<EnvironmentId, ConnectError>,
  ) {
    if (Exit.isSuccess(exit)) {
      failedAt.delete(knockKey(keyId, hostId));
      return;
    }
    if (!exit.cause.reasons.some(Cause.isFailReason)) {
      if (entry.cancelledByUser && entry.asked) yield* markHandled(keyId, [hostId]);
      return;
    }
    const reason = failureReason(exit);
    if (reason === "session-expired") return;
    // Silence can also mean a slow auto-approval. Retry it after the normal backoff.
    // A wait that ran out is an answer only while someone still had the code in front of them.
    const answered = reason === "rejected" ? entry.asked : entry.asked && entry.screens > 0;
    if (
      reason !== undefined &&
      (DECLINED.has(reason) || (DECLINED_ONCE_ASKED.has(reason) && answered))
    ) {
      yield* markHandled(keyId, [hostId]);
      return;
    }
    failedAt.set(knockKey(keyId, hostId), yield* Clock.currentTimeMillis);
  });
  /**
   * One knock per sign-in and host. A later caller watches the running knock, its code included, instead of
   * knocking again; the screen cancelling its call cancels the knock on the host.
   */
  const connect = Effect.fn("K3RelayAccountOnboarding.connect")(function* (
    input: ConnectInput,
    onProgress: Watcher,
    background = false,
  ) {
    const hostId = input.host.hostId;
    const key = knockKey(input.session.keyId, hostId);
    const startedIn = input.generation ?? accountGeneration;
    // Claiming the host and starting its knock are one step: an interrupt between them would
    // leave the host claimed by a knock that never runs.
    const claim = yield* Effect.uninterruptible(
      Effect.gen(function* () {
        const current = running.get(key);
        if (current !== undefined) {
          current.watchers.add(onProgress);
          if (!background) current.screens += 1;
          return { entry: current, joined: true } as const;
        }
        const entry: Running = {
          keyId: input.session.keyId,
          done: Deferred.makeUnsafe<EnvironmentId, ConnectError>(),
          watchers: new Set([onProgress]),
          last: undefined,
          fiber: undefined,
          cancelled: false,
          cancelledByUser: false,
          asked: false,
          screens: background ? 0 : 1,
        };
        running.set(key, entry);
        const broadcast: Watcher = (progress) =>
          Effect.suspend(() => {
            entry.last = progress;
            if (progress.phase === "awaiting-approval") entry.asked = true;
            return Effect.forEach([...entry.watchers], (watch) => watch(progress), {
              discard: true,
            });
          });
        const codeShown = Effect.sync(() => entry.screens > 0);
        const fiber = yield* connectOnce(input, broadcast, startedIn, codeShown).pipe(
          Effect.interruptible,
          Effect.onExit((exit) =>
            settleKnock(input.session.keyId, hostId, entry, exit).pipe(
              Effect.ensuring(
                Effect.sync(() => {
                  if (running.get(key) === entry) running.delete(key);
                  Deferred.doneUnsafe(entry.done, exit);
                }),
              ),
            ),
          ),
          Effect.forkDetach,
        );
        entry.fiber = fiber;
        return { entry, joined: false, fiber } as const;
      }),
    );
    const { entry } = claim;
    const cancel = Effect.suspend(() => {
      entry.cancelled = true;
      entry.cancelledByUser = true;
      return entry.fiber === undefined ? Effect.void : Fiber.interrupt(entry.fiber);
    });
    const leave = Effect.sync(() => {
      entry.watchers.delete(onProgress);
      if (!background) entry.screens -= 1;
    });
    if (claim.joined) {
      const replay = entry.last === undefined ? Effect.void : onProgress(entry.last);
      return yield* Effect.andThen(replay, Deferred.await(entry.done)).pipe(
        Effect.onInterrupt(() => (background ? Effect.void : cancel)),
        Effect.ensuring(leave),
      );
    }
    const { fiber } = claim;
    if (entry.cancelled) yield* Fiber.interrupt(fiber);
    return yield* Fiber.join(fiber).pipe(
      // A screen that joined keeps the knock its code is on, when the background stops.
      Effect.onInterrupt(() =>
        background ? (entry.screens > 0 ? Effect.void : Fiber.interrupt(fiber)) : cancel,
      ),
      Effect.ensuring(leave),
    );
  });

  /**
   * Leaving an account, like T3 Connect's sign-out or account switch: every knock still waiting
   * for an approval stops, and the computers added through the account go with it.
   */
  const stopKnocks = Effect.fn("K3RelayAccountOnboarding.stopKnocks")(function* (
    onlyKeyId?: string,
  ) {
    const knocks = yield* Effect.sync(() => {
      if (onlyKeyId === undefined) accountGeneration += 1;
      const entries = [...running.values()].filter(
        (entry) => onlyKeyId === undefined || entry.keyId === onlyKeyId,
      );
      for (const entry of entries) entry.cancelled = true;
      return entries;
    });
    yield* Effect.forEach(
      knocks,
      (entry) => (entry.fiber === undefined ? Effect.void : Fiber.interrupt(entry.fiber)),
      { discard: true },
    );
  });
  const leaveAccount = Effect.gen(function* () {
    cleanupRequired = true;
    yield* stopKnocks();
    yield* registry.removeK3RelayAccountEnvironments().pipe(
      Effect.tapError((error) =>
        Effect.logWarning("Could not remove account connections.", { error }),
      ),
      Effect.mapError(
        () =>
          new K3RelayAccountClientError({
            reason: "cleanup-failed",
            detail: "Some account connections could not be removed. Try again.",
          }),
      ),
    );
    cleanupRequired = false;
    failedAt.clear();
  });

  const withChange = exclusive("change", yield* Semaphore.make(1));
  const finishSignOut = Effect.gen(function* () {
    yield* leaveAccount;
    yield* locked(
      Effect.flatMap(readSaved, (saved) =>
        Option.isSome(saved) && saved.value.cleanupPending
          ? saved.value.leaves?.length
            ? writeSaved({ ...saved.value, cleanupPending: false })
            : clearSaved
          : Effect.void,
      ),
    );
  });

  const invalidate = Effect.fn("K3RelayAccountOnboarding.invalidate")(function* (
    saved: SavedK3RelayAccount,
  ) {
    yield* writeSaved({ ...saved, signedIn: null, cleanupPending: true, handledHostIds: [] });
    const written = yield* readChecked;
    if (
      Option.isNone(written) ||
      !written.value.cleanupPending ||
      written.value.signedIn !== null
    ) {
      return yield* storageError();
    }
  });

  // Store only a signed logout request in the sealed account record. No private key is retained.
  const flushLeaves = Effect.gen(function* () {
    const saved = yield* locked(readSaved);
    if (Option.isNone(saved) || !saved.value.leaves?.length) return;
    const done = new Set<string>();
    for (const job of saved.value.leaves) {
      const sent = yield* deliverDeviceLeave(job).pipe(
        provided,
        Effect.timeout("4 seconds"),
        Effect.orElseSucceed(() => false),
      );
      if (sent) done.add(job.body.nonce);
    }
    if (done.size)
      yield* locked(
        Effect.gen(function* () {
          const latest = yield* readSaved;
          if (Option.isNone(latest) || !latest.value.leaves) return;
          const leaves = latest.value.leaves.filter((job) => !done.has(job.body.nonce));
          if (
            !leaves.length &&
            !latest.value.signedIn &&
            !latest.value.cleanupPending &&
            !latest.value.handledHostIds.length
          )
            yield* clearSaved;
          else yield* writeSaved({ ...latest.value, leaves });
        }),
      );
  });
  const signOut = Effect.fn("K3RelayAccountOnboarding.signOut")(function* (keyId: string) {
    // A stale tab can discard its own key, never the newer account's key or routes.
    const replaced = yield* locked(
      Effect.gen(function* () {
        const saved = yield* readChecked;
        if (Option.isNone(saved)) return false;
        const current = keptKeyId(saved);
        if (current !== null && current !== keyId) return true;
        const session = saved.value.signedIn?.session;
        if (session && Option.isSome(keys)) {
          const signer = yield* keys.value
            .load(keyId)
            .pipe(Effect.orElseSucceed(() => Option.none()));
          if (Option.isSome(signer)) {
            const job = yield* prepareDeviceLeave({ ...session, signer: signer.value }).pipe(
              provided,
              Effect.option,
            );
            if (Option.isSome(job)) {
              yield* invalidate({
                ...saved.value,
                leaves: [...(saved.value.leaves ?? []), job.value],
              });
              return false;
            }
          }
        }
        yield* invalidate(saved.value);
        return false;
      }),
    );
    yield* dropKey(keyId);
    if (replaced) {
      yield* stopKnocks(keyId);
      return;
    }
    yield* finishSignOut;
    yield* flushLeaves;
  }, withChange);

  const restore = Effect.gen(function* () {
    const saved = yield* locked(readSaved);
    if (Option.isSome(saved) && saved.value.leaves?.length) yield* flushLeaves;
    if (cleanupRequired || (Option.isSome(saved) && saved.value.cleanupPending)) {
      yield* withChange(
        Effect.flatMap(locked(readChecked), (latest) => {
          // A different tab already finished the cleanup and saved its new sign-in.
          if (keptKeyId(latest) !== null) {
            cleanupRequired = false;
            return Effect.void;
          }
          return cleanupRequired || (Option.isSome(latest) && latest.value.cleanupPending)
            ? finishSignOut
            : Effect.void;
        }).pipe(Effect.ignore),
      );
      return Option.none();
    }
    const unreadable = Option.isSome(saved) ? saved.value.unreadableKeyId : undefined;
    if (unreadable !== undefined) {
      yield* locked(
        Effect.flatMap(readSaved, (latest) =>
          Option.isSome(latest) && latest.value.unreadableKeyId === unreadable
            ? writeSaved({ ...latest.value, signedIn: null })
            : Effect.void,
        ),
      );
      yield* dropKey(unreadable);
      return Option.none();
    }
    const kept = Option.isSome(saved) ? saved.value.signedIn : null;
    if (kept === null || Option.isNone(keys)) return Option.none();
    keptKeyIds.add(kept.session.keyId);
    const loaded = yield* Effect.result(keys.value.load(kept.session.keyId));
    // A keychain that fails a read keeps the session for the next try; only a missing key ends it.
    if (loaded._tag === "Failure") return Option.none();
    if (Option.isNone(loaded.success)) {
      yield* forget(kept.session.keyId);
      return Option.none();
    }
    // Loading a key is asynchronous. Another tab may have replaced the record meanwhile.
    if (keptKeyId(yield* locked(readSaved)) !== kept.session.keyId) return Option.none();
    return Option.some({
      session: { ...kept.session, signer: loaded.success.value } satisfies K3RelayAccountSession,
      provider: kept.provider,
    });
  });

  const savedHostIds = Effect.map(SubscriptionRef.get(registry.entries), (entries) => {
    const ids = new Set<string>();
    for (const entry of entries.values()) {
      for (const route of connectionRoutes(entry)) {
        const profile = Option.getOrNull(route.profile);
        if (profile?._tag === "K3RelayConnectionProfile") ids.add(profile.hostId);
      }
    }
    return ids;
  });

  const syncLock = yield* Semaphore.make(1);
  const syncOnce = Effect.fn("K3RelayAccountOnboarding.syncHosts")(function* (input: {
    readonly ownHostId: string | null;
    readonly ownEnvironmentId: EnvironmentId | null;
    readonly deviceName: string;
  }) {
    const startedIn = accountGeneration;
    const restored = yield* restore;
    if (Option.isNone(restored) || !input.deviceName.trim()) return [];
    const { session } = restored.value;
    const listed = yield* fresh(session).pipe(
      Effect.flatMap((current) => listK3RelayAccountHosts(current).pipe(provided)),
      Effect.asSome,
      Effect.catch((error) =>
        error.reason === "session-expired"
          ? Effect.andThen(forget(session.keyId), Effect.succeedNone)
          : Effect.succeedNone,
      ),
    );
    if (Option.isNone(listed)) return [];
    const hosts = listed.value;
    const saved = yield* savedHostIds;
    const onAccount = new Set(hosts.map((host) => host.hostId));
    // A host already here counts as handled, so removing it later keeps it removed. Hosts that
    // left the account drop out, which keeps the record as small as the account.
    yield* updateSaved(session.keyId, (kept) => {
      const handledHostIds = [
        ...new Set([
          ...kept.handledHostIds.filter((hostId) => onAccount.has(hostId)),
          ...hosts.filter((host) => saved.has(host.hostId)).map((host) => host.hostId),
        ]),
      ];
      return handledHostIds.length === kept.handledHostIds.length &&
        handledHostIds.every((hostId, index) => hostId === kept.handledHostIds[index])
        ? null
        : { ...kept, handledHostIds };
    });
    if (startedIn !== accountGeneration || keptKeyId(yield* locked(readSaved)) !== session.keyId)
      return [];
    const activeKeys = new Set(hosts.map((host) => knockKey(session.keyId, host.hostId)));
    for (const key of failedAt.keys()) {
      if (!activeKeys.has(key)) failedAt.delete(key);
    }
    const connected: EnvironmentId[] = [];
    for (const host of hosts) {
      const key = knockKey(session.keyId, host.hostId);
      const kept = yield* locked(readSaved);
      if (startedIn !== accountGeneration) break;
      if (Option.isNone(kept) || keptKeyId(kept) !== session.keyId) break;
      if (
        host.online === false ||
        host.hostId === input.ownHostId ||
        running.has(key) ||
        (yield* savedHostIds).has(host.hostId) ||
        kept.value.handledHostIds.includes(host.hostId) ||
        (yield* Clock.currentTimeMillis) - (failedAt.get(key) ?? -Infinity) < RETRY_AFTER_FAILURE_MS
      ) {
        continue;
      }
      const exit = yield* Effect.exit(
        connect(
          {
            session,
            host,
            deviceName: input.deviceName.trim(),
            ownEnvironmentId: input.ownEnvironmentId,
            generation: startedIn,
          },
          () => Effect.void,
          true,
        ),
      );
      if (Exit.isSuccess(exit)) {
        connected.push(exit.value);
        continue;
      }
      if (failureReason(exit) === "session-expired") break;
    }
    return connected;
  });
  const syncHosts = (input: {
    readonly ownHostId: string | null;
    readonly ownEnvironmentId: EnvironmentId | null;
    readonly deviceName: string;
  }) => syncLock.withPermits(1)(syncOnce(input));

  // A browser return and an OS deep link can deliver the same one-time code.
  const consumed = new WeakSet<K3RelayAccountPendingSignIn>();
  return K3RelayAccountOnboarding.of({
    offer: Effect.fn("K3RelayAccountOnboarding.offer")(function* (relayUrl) {
      return yield* fetchK3RelayAccountOffer(relayUrl);
    }, provided),
    startSignIn: Effect.fn("K3RelayAccountOnboarding.startSignIn")(function* (input) {
      return yield* optional(startK3RelayAccountSignIn(input));
    }, provided),
    completeSignIn: Effect.fn("K3RelayAccountOnboarding.completeSignIn")(
      function* (pending, callbackUrl) {
        const previous = yield* locked(readChecked);
        const previousKeyId = keptKeyId(previous);
        if (consumed.has(pending) || previousKeyId === pending.keyId) {
          return yield* new K3RelayAccountClientError({
            reason: "sign-in-failed",
            detail: "This sign-in callback has already been handled.",
          });
        }
        consumed.add(pending);
        const session = yield* completeK3RelayAccountSignIn(pending, callbackUrl).pipe(
          Effect.onError(() => dropKey(pending.keyId)),
        );
        const replaced = previousKeyId !== null;
        const switching =
          cleanupRequired ||
          (Option.isSome(previous) &&
            (previous.value.cleanupPending || previous.value.accountId !== session.accountId));
        if (switching) {
          // Keep the previous account from adding hosts while its routes are being removed.
          if (Option.isSome(previous)) {
            yield* locked(invalidate(previous.value)).pipe(
              Effect.onError(() => dropKey(session.keyId)),
            );
          }
          if (replaced) yield* dropKey(previousKeyId);
          yield* leaveAccount.pipe(Effect.onError(() => dropKey(session.keyId)));
        } else if (replaced) {
          // Knocks still running under the old session would lose its key midway.
          yield* stopKnocks();
        }
        yield* locked(
          Effect.flatMap(readChecked, (latest) =>
            writeSaved({
              ...(Option.isSome(latest) && latest.value.leaves
                ? { leaves: latest.value.leaves }
                : {}),
              accountId: session.accountId,
              // Hosts removed here stay removed after signing in again to the same account.
              handledHostIds:
                Option.isSome(latest) && latest.value.accountId === session.accountId
                  ? latest.value.handledHostIds
                  : [],
              signedIn: {
                session: {
                  offer: session.offer,
                  accountId: session.accountId,
                  token: session.token,
                  expiresAt: session.expiresAt,
                  keyId: session.keyId,
                },
                provider: pending.provider,
              },
            }).pipe(
              Effect.andThen(readChecked),
              Effect.flatMap((written) => {
                if (keptKeyId(written) === session.keyId) keptKeyIds.add(session.keyId);
                else if (Option.isSome(written)) return Effect.fail(storageError());
                return Effect.void;
              }),
            ),
          ),
        ).pipe(Effect.onError(() => dropKey(session.keyId)));
        // One sign-in at a time: a new one ends the kept one, once the new one is written.
        if (replaced && !switching) yield* dropKey(previousKeyId);
        return session;
      },
      withChange,
      provided,
    ),
    forget,
    signOut,
    restore,
    syncHosts,
    listHosts: Effect.fn("K3RelayAccountOnboarding.listHosts")(function* (session) {
      const hosts = yield* listK3RelayAccountHosts(yield* fresh(session));
      const saved = yield* currentRecord(session);
      if (saved === null) return hosts;
      const handled = new Set(saved.handledHostIds);
      return hosts.map((host) => (handled.has(host.hostId) ? { ...host, handled: true } : host));
    }, provided),
    removeHost: Effect.fn("K3RelayAccountOnboarding.removeHost")(function* (session, hostId) {
      return yield* removeK3RelayAccountHost(yield* fresh(session), hostId);
    }, provided),
    listHostRequests: Effect.fn("K3RelayAccountOnboarding.listHostRequests")(function* (session) {
      const requests = yield* listK3RelayAccountHostRequests(yield* fresh(session));
      yield* currentRecord(session);
      return requests;
    }, provided),
    approveHostRequest: Effect.fn("K3RelayAccountOnboarding.approveHostRequest")(function* (
      session,
      requestId,
      hk,
    ) {
      return yield* approveK3RelayAccountHostRequest(yield* fresh(session), requestId, hk);
    }, provided),
    rejectHostRequest: Effect.fn("K3RelayAccountOnboarding.rejectHostRequest")(function* (
      session,
      requestId,
    ) {
      return yield* rejectK3RelayAccountHostRequest(yield* fresh(session), requestId);
    }, provided),
    connectHost: connect,
  });
});

export const layer = Layer.effect(K3RelayAccountOnboarding, make);
