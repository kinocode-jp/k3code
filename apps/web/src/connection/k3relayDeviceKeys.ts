import {
  type DeviceSecretVault,
  DeviceKeyStore,
  DeviceKeyStoreError,
  K3RelayAccountSessionStore,
  type WebDeviceKeyRecord,
  type WebDeviceKeyRecordStore,
  makeSoftwareDeviceKeyStore,
  makeWebCryptoDeviceKeyStore,
} from "@t3tools/client-runtime/k3relay";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

const DATABASE = "t3code-k3relay-device-keys";
const STORE = "keys";

const request = <A>(open: () => IDBRequest<A>) =>
  new Promise<A>((resolve, reject) => {
    const pending = open();
    pending.addEventListener("success", () => resolve(pending.result));
    pending.addEventListener("error", () => reject(pending.error));
  });

let database: Promise<IDBDatabase> | undefined;
const openDatabase = () => {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const opening = indexedDB.open(DATABASE, 1);
    opening.addEventListener("upgradeneeded", () => opening.result.createObjectStore(STORE));
    opening.addEventListener("success", () => resolve(opening.result));
    opening.addEventListener("error", () => {
      database = undefined;
      reject(opening.error);
    });
  });
  return database;
};

const store = async (mode: IDBTransactionMode) =>
  (await openDatabase()).transaction(STORE, mode).objectStore(STORE);

/** IndexedDB keeps `CryptoKey` objects structured-cloned, so a non-extractable key stays one. */
const indexedDbDeviceKeyRecords: WebDeviceKeyRecordStore = {
  get: async (keyId) => {
    const keys = await store("readonly");
    return (await request(() => keys.get(keyId))) as WebDeviceKeyRecord | undefined;
  },
  put: async (keyId, record) => {
    const keys = await store("readwrite");
    await request(() => keys.put(record, keyId));
  },
  delete: async (keyId) => {
    const keys = await store("readwrite");
    await request(() => keys.delete(keyId));
  },
};

/** The desktop shell keeps device keys encrypted with the OS keychain (Electron `safeStorage`). */
export interface DesktopK3RelayDeviceKeys {
  readonly read: (keyId: string) => Promise<string | null>;
  readonly write: (keyId: string, secret: string) => Promise<boolean>;
  readonly remove: (keyId: string) => Promise<boolean>;
}

const vaultError = (operation: DeviceKeyStoreError["operation"]) => () =>
  new DeviceKeyStoreError({ operation, detail: "The desktop key store is unavailable." });

const desktopDeviceSecretVault = (bridge: DesktopK3RelayDeviceKeys): DeviceSecretVault => ({
  read: (keyId) =>
    Effect.tryPromise({ try: () => bridge.read(keyId), catch: vaultError("load") }).pipe(
      Effect.map(Option.fromNullishOr),
    ),
  write: (keyId, secret) =>
    Effect.tryPromise({ try: () => bridge.write(keyId, secret), catch: vaultError("create") }).pipe(
      Effect.filterOrFail((saved) => saved, vaultError("create")),
      Effect.asVoid,
    ),
  remove: (keyId) =>
    Effect.tryPromise({ try: () => bridge.remove(keyId), catch: vaultError("remove") }).pipe(
      Effect.asVoid,
    ),
});

export const layer = Layer.effect(
  DeviceKeyStore,
  Effect.suspend(() => {
    const desktop = window.k3relayDeviceKeys;
    return desktop === undefined
      ? makeWebCryptoDeviceKeyStore(indexedDbDeviceKeyRecords)
      : makeSoftwareDeviceKeyStore(desktopDeviceSecretVault(desktop));
  }),
).pipe(Layer.provide(SecureRandom.layerWebCrypto));

const ACCOUNT_SESSION_ID = "k3relay-account-session";

interface SealedAccountSession {
  readonly key: CryptoKey;
  readonly iv: Uint8Array<ArrayBuffer>;
  readonly data: ArrayBuffer;
}

/**
 * The browser seals the kept session with a non-extractable AES-GCM key kept beside it, like the
 * device keys: page code can use it, but the stored bytes alone do not reveal the session.
 */
const browserAccountSession = {
  read: async () => {
    const records = await store("readonly");
    const sealed = (await request(() => records.get(ACCOUNT_SESSION_ID))) as
      | SealedAccountSession
      | undefined;
    if (sealed === undefined) return null;
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: sealed.iv },
      sealed.key,
      sealed.data,
    );
    return new TextDecoder().decode(plain);
  },
  write: async (text: string) => {
    const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
      "encrypt",
      "decrypt",
    ]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      key,
      new TextEncoder().encode(text),
    );
    const records = await store("readwrite");
    await request(() =>
      records.put({ key, iv, data } satisfies SealedAccountSession, ACCOUNT_SESSION_ID),
    );
    return true;
  },
  remove: async () => {
    const records = await store("readwrite");
    await request(() => records.delete(ACCOUNT_SESSION_ID));
    return true;
  },
};

/** On desktop the OS keychain encrypts it (Electron `safeStorage`), as it does device keys. */
const desktopAccountSession = (bridge: DesktopK3RelayDeviceKeys) => ({
  read: () => bridge.read(ACCOUNT_SESSION_ID),
  write: (text: string) => bridge.write(ACCOUNT_SESSION_ID, text),
  remove: () => bridge.remove(ACCOUNT_SESSION_ID),
});

/**
 * The kept account session, always encrypted at rest. Where that is impossible (no keychain), it
 * is not kept and the device signs in again after a restart.
 */
export const accountSessionLayer = Layer.sync(K3RelayAccountSessionStore, () => {
  const bridge = window.k3relayDeviceKeys;
  const sealed = bridge === undefined ? browserAccountSession : desktopAccountSession(bridge);
  return K3RelayAccountSessionStore.of({
    acquireLock: Effect.fn("K3RelayAccountSessionStore.acquireLock")((name) =>
      Effect.callback<() => void>((resume) => {
        const localOnly = () => resume(Effect.succeed(() => undefined));
        if (typeof navigator.locks?.request !== "function") {
          localOnly();
          return;
        }
        // The lock remains held until the Effect finalizer resolves the browser callback.
        void navigator.locks
          .request(
            `k3relay-account-${name}`,
            () => new Promise<void>((release) => resume(Effect.succeed(release))),
          )
          .catch(localOnly);
      }),
    ),
    read: Effect.tryPromise({ try: () => sealed.read(), catch: () => "unavailable" as const }).pipe(
      Effect.map(Option.fromNullishOr),
    ),
    write: Effect.fn("K3RelayAccountSessionStore.write")((text) =>
      Effect.ignore(
        Effect.tryPromise({ try: () => sealed.write(text), catch: () => "unavailable" }),
      ),
    ),
    clear: Effect.ignore(
      Effect.tryPromise({ try: () => sealed.remove(), catch: () => "unavailable" }),
    ),
  });
});
