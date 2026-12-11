import { encodeBase64url } from "@t3tools/shared/relay";
import { layerE2eeCrypto } from "@t3tools/shared/socketE2ee";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Socket from "effect/socket/Socket";

import { K3RelayAdmissionError } from "./admission.ts";
import { forgetK3RelayNotificationSync } from "./notify.ts";
import { type K3RelayTunnel, type K3RelayTunnelInput, openK3RelayTunnel } from "./tunnel.ts";

/** A tunnel with no open stream for this long closes, so a closed session does not leave one behind. */
const IDLE_CHECK_INTERVAL = "15 seconds";

/**
 * When true, `K3RelayTunnels.acquire` opens a fresh standby tunnel without closing the cached one,
 * so a replacement connect can race a suspect live tunnel without tearing it down early.
 */
export const K3RelayPreferFreshTunnel = Context.Reference<boolean>(
  "@t3tools/client-runtime/k3relay/tunnels/K3RelayPreferFreshTunnel",
  { defaultValue: () => false },
);

/**
 * Optional hook invoked when `K3RelayTunnels.acquire` hands out a tunnel, so an establishment
 * attempt that times out during `preparing` (before `prepared` is published) can still close it.
 */
export const K3RelayOnTunnelAcquired = Context.Reference<
  ((close: Effect.Effect<void>) => void) | undefined
>("@t3tools/client-runtime/k3relay/tunnels/K3RelayOnTunnelAcquired", {
  defaultValue: () => undefined,
});

export interface AcquireK3RelayTunnelOptions {
  readonly fresh?: boolean;
}

/**
 * One tunnel per saved relay connection, shared by its RPC socket and HTTP requests. A tunnel
 * that dies is forgotten, and the next `acquire` (the supervisor's reconnect) opens a fresh one.
 */
export class K3RelayTunnels extends Context.Service<
  K3RelayTunnels,
  {
    readonly acquire: (
      connectionId: string,
      input: K3RelayTunnelInput,
      options?: AcquireK3RelayTunnelOptions,
    ) => Effect.Effect<K3RelayTunnel, K3RelayAdmissionError>;
    readonly close: (connectionId: string) => Effect.Effect<void>;
  }
>()("@t3tools/client-runtime/k3relay/tunnels/K3RelayTunnels") {}

interface Entry {
  readonly fingerprint: string;
  tunnel: K3RelayTunnel;
  readonly scope: Scope.Closeable;
  reaper: Fiber.Fiber<void> | undefined;
}

// The grant only matters at admission, so a renewed grant does not replace a live tunnel.
const fingerprint = (input: K3RelayTunnelInput) =>
  [
    input.relayUrl,
    input.hostId,
    encodeBase64url(input.hostIdentityKey),
    input.signer.alg,
    encodeBase64url(input.signer.publicKey),
  ].join("|");

/** @public */
export const make = Effect.gen(function* () {
  const layerScope = yield* Effect.scope;
  const webSocketConstructor = yield* Socket.WebSocketConstructor;
  const entries = new Map<string, Entry>();
  const standby = new Map<string, Set<Entry>>();
  const closeEpochs = new Map<string, number>();
  const locks = new Map<string, Semaphore.Semaphore>();
  const lockFor = (connectionId: string) => {
    let lock = locks.get(connectionId);
    if (lock === undefined) {
      lock = Semaphore.makeUnsafe(1);
      locks.set(connectionId, lock);
    }
    return lock;
  };

  const isTracked = (connectionId: string, entry: Entry) =>
    entries.get(connectionId) === entry || (standby.get(connectionId)?.has(entry) ?? false);

  const closeEntry = (connectionId: string, entry: Entry) =>
    Effect.withFiber((self) => {
      if (entries.get(connectionId) === entry) {
        entries.delete(connectionId);
        forgetK3RelayNotificationSync(connectionId);
      }
      const pending = standby.get(connectionId);
      if (pending !== undefined) {
        pending.delete(entry);
        if (pending.size === 0) standby.delete(connectionId);
      }
      const reaper = entry.reaper;
      entry.reaper = undefined;
      // Never interrupt the reaper fiber itself, or Effect discards `Scope.close` before it runs.
      if (reaper !== undefined && reaper !== self) {
        reaper.interruptUnsafe();
      }
      return Scope.close(entry.scope, Exit.void);
    });

  const stripAdopt = (tunnel: K3RelayTunnel): K3RelayTunnel => {
    const { adopt: _adopt, ...transport } = tunnel.transport;
    return { ...tunnel, transport };
  };

  const adoptEntry = (connectionId: string, entry: Entry) =>
    lockFor(connectionId).withPermits(1)(
      Effect.gen(function* () {
        const pending = standby.get(connectionId);
        if (pending === undefined || !pending.has(entry)) return false;
        const previous = entries.get(connectionId);
        if (previous !== undefined && previous !== entry) {
          yield* closeEntry(connectionId, previous);
        }
        // Re-check after closing `previous`: `entry` may have died while `Scope.close` suspended.
        const stillPending = standby.get(connectionId);
        if (stillPending === undefined || !stillPending.has(entry)) return false;
        stillPending.delete(entry);
        if (stillPending.size === 0) standby.delete(connectionId);
        entry.tunnel = stripAdopt(entry.tunnel);
        entries.set(connectionId, entry);
        return true;
      }),
    );

  const idleReaper = Effect.fnUntraced(function* (connectionId: string, entry: Entry) {
    let idleChecks = 0;
    while (isTracked(connectionId, entry)) {
      yield* Effect.sleep(IDLE_CHECK_INTERVAL);
      const stats = yield* entry.tunnel.mux.stats;
      idleChecks = stats.activeStreams === 0 ? idleChecks + 1 : 0;
      if (idleChecks >= 2) return yield* closeEntry(connectionId, entry);
    }
  });

  const open = Effect.fnUntraced(function* (
    connectionId: string,
    input: K3RelayTunnelInput,
    fresh: boolean,
  ) {
    return yield* Effect.uninterruptibleMask(
      Effect.fnUntraced(function* (restore) {
        const callerScope = fresh ? yield* Effect.serviceOption(Scope.Scope) : Option.none();
        const epochAtStart = closeEpochs.get(connectionId) ?? 0;
        const scope = yield* Scope.fork(layerScope);
        const rawTunnel = yield* restore(
          openK3RelayTunnel(input).pipe(
            Scope.provide(scope),
            Effect.provideService(Socket.WebSocketConstructor, webSocketConstructor),
            Effect.provide(layerE2eeCrypto),
          ),
        ).pipe(
          Effect.onExit((exit) => (Exit.isSuccess(exit) ? Effect.void : Scope.close(scope, exit))),
        );
        if (fresh && (closeEpochs.get(connectionId) ?? 0) !== epochAtStart) {
          yield* Scope.close(scope, Exit.void);
          return yield* new K3RelayAdmissionError({
            reason: "relay-unreachable",
            detail: "Relay connection closed while opening a replacement tunnel.",
          });
        }
        const entry: Entry = {
          fingerprint: fingerprint(input),
          tunnel: rawTunnel,
          scope,
          reaper: undefined,
        };
        const close = closeEntry(connectionId, entry);
        const adopt = fresh ? adoptEntry(connectionId, entry) : undefined;
        const tunnel: K3RelayTunnel = {
          ...rawTunnel,
          transport: {
            ...rawTunnel.transport,
            close,
            ...(adopt === undefined ? {} : { adopt }),
          },
        };
        entry.tunnel = tunnel;
        if (fresh) {
          let pending = standby.get(connectionId);
          if (pending === undefined) {
            pending = new Set();
            standby.set(connectionId, pending);
          }
          pending.add(entry);
          // Tie unadopted standby cleanup to the caller's attempt scope so no handoff interrupt leaks it.
          if (Option.isSome(callerScope)) {
            yield* Scope.addFinalizer(
              callerScope.value,
              Effect.suspend(() => (standby.get(connectionId)?.has(entry) ? close : Effect.void)),
            );
          }
        } else {
          entries.set(connectionId, entry);
        }
        yield* tunnel.closed.pipe(Effect.andThen(close), Effect.forkIn(layerScope));
        entry.reaper = yield* idleReaper(connectionId, entry).pipe(Effect.forkIn(layerScope));
        return tunnel;
      }),
    );
  });

  return K3RelayTunnels.of({
    acquire: Effect.fn("K3RelayTunnels.acquire")(function* (connectionId, input, options) {
      const onAcquired = yield* K3RelayOnTunnelAcquired;
      const tunnel =
        options?.fresh === true
          ? yield* open(connectionId, input, true)
          : yield* lockFor(connectionId).withPermits(1)(
              Effect.gen(function* () {
                const existing = entries.get(connectionId);
                if (existing !== undefined) {
                  if (existing.fingerprint === fingerprint(input)) return existing.tunnel;
                  yield* closeEntry(connectionId, existing);
                }
                return yield* open(connectionId, input, false);
              }),
            );
      if (onAcquired !== undefined && tunnel.transport.close !== undefined) {
        onAcquired(tunnel.transport.close);
      }
      return tunnel;
    }),
    close: Effect.fn("K3RelayTunnels.close")(function* (connectionId) {
      yield* lockFor(connectionId).withPermits(1)(
        Effect.gen(function* () {
          closeEpochs.set(connectionId, (closeEpochs.get(connectionId) ?? 0) + 1);
          const existing = entries.get(connectionId);
          if (existing !== undefined) yield* closeEntry(connectionId, existing);
          const pending = standby.get(connectionId);
          if (pending !== undefined) {
            standby.delete(connectionId);
            for (const entry of pending) {
              yield* closeEntry(connectionId, entry);
            }
          }
        }),
      );
    }),
  });
});

export const layer = Layer.effect(K3RelayTunnels, make);
