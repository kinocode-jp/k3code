import {
  DeviceKeyStore,
  DeviceKeyStoreError,
  type DeviceSecretVault,
  K3RelayAccountSessionStore,
  makeSoftwareDeviceKeyStore,
} from "@t3tools/client-runtime/k3relay";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SecureStore from "expo-secure-store";

/**
 * K3 Relay device keys (spec §13, P1): software Ed25519 secrets in the Keychain / Keystore, for
 * this device only, never in backups, readable after the first unlock so a reconnect in the
 * background still works.
 */
const deviceOnly = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
} satisfies SecureStore.SecureStoreOptions;

// SecureStore keys allow only letters, digits, ".", "-" and "_".
const storeKey = (keyId: string) => `k3relay.device.${keyId.replace(/[^A-Za-z0-9._-]/gu, "_")}`;

const vaultError = (operation: DeviceKeyStoreError["operation"]) => () =>
  new DeviceKeyStoreError({ operation, detail: "The device keychain is unavailable." });

const secureStoreVault: DeviceSecretVault = {
  read: (keyId) =>
    Effect.tryPromise({
      try: () => SecureStore.getItemAsync(storeKey(keyId), deviceOnly),
      catch: vaultError("load"),
    }).pipe(Effect.map(Option.fromNullishOr)),
  write: (keyId, secret) =>
    Effect.tryPromise({
      try: () => SecureStore.setItemAsync(storeKey(keyId), secret, deviceOnly),
      catch: vaultError("create"),
    }),
  remove: (keyId) =>
    Effect.tryPromise({
      try: () => SecureStore.deleteItemAsync(storeKey(keyId), deviceOnly),
      catch: vaultError("remove"),
    }),
};

export const layer = Layer.effect(
  DeviceKeyStore,
  makeSoftwareDeviceKeyStore(secureStoreVault, "ed25519"),
).pipe(Layer.provide(SecureRandom.layerWebCrypto));

const ACCOUNT_SESSION_KEY = "k3relay.account.session";
// SecureStore keeps about 2 KB a value, so the record is split into numbered parts. Parts go
// under one of two slots; the head names the slot and count and is written last, so a save cut
// short leaves the previous record readable.
const ACCOUNT_SESSION_PART_LENGTH = 1800;
const accountSessionPartKey = (slot: number, index: number) =>
  `${ACCOUNT_SESSION_KEY}.${slot}.${index}`;

const readAccountSessionHead = async () => {
  const head = await SecureStore.getItemAsync(ACCOUNT_SESSION_KEY, deviceOnly);
  const match = head === null ? null : /^([01]):([1-9]\d*)$/u.exec(head);
  return match === null ? null : { slot: Number(match[1]), count: Number(match[2]) };
};
const deleteAccountSessionParts = (slot: number, count: number) =>
  Promise.all(
    Array.from({ length: count }, (_, index) =>
      SecureStore.deleteItemAsync(accountSessionPartKey(slot, index), deviceOnly),
    ),
  );
const readAccountSession = async () => {
  const head = await readAccountSessionHead();
  if (head === null) return null;
  const parts = await Promise.all(
    Array.from({ length: head.count }, (_, index) =>
      SecureStore.getItemAsync(accountSessionPartKey(head.slot, index), deviceOnly),
    ),
  );
  return parts.every((part) => part !== null) ? parts.join("") : null;
};
const clearAccountSession = async () => {
  const head = await readAccountSessionHead();
  // Parts first: a clear cut short leaves the head, which still finds them next time.
  if (head !== null) await deleteAccountSessionParts(head.slot, head.count);
  await SecureStore.deleteItemAsync(ACCOUNT_SESSION_KEY, deviceOnly);
};
const writeAccountSession = async (text: string) => {
  const previous = await readAccountSessionHead();
  const slot = previous?.slot === 0 ? 1 : 0;
  const parts: string[] = [];
  for (let start = 0; start < text.length; start += ACCOUNT_SESSION_PART_LENGTH) {
    parts.push(text.slice(start, start + ACCOUNT_SESSION_PART_LENGTH));
  }
  await Promise.all(
    parts.map((part, index) =>
      SecureStore.setItemAsync(accountSessionPartKey(slot, index), part, deviceOnly),
    ),
  );
  await SecureStore.setItemAsync(ACCOUNT_SESSION_KEY, `${slot}:${parts.length}`, deviceOnly);
  if (previous !== null) await deleteAccountSessionParts(previous.slot, previous.count);
};

/** The kept account session; useless without its key, which stays in the keychain above. */
const accountSessionWork = (action: string, work: () => Promise<unknown>) =>
  Effect.tryPromise({ try: work, catch: (cause) => ({ cause }) }).pipe(
    Effect.asVoid,
    Effect.catch((cause) =>
      Effect.logWarning(`Could not ${action} the kept account sign-in.`, { cause }),
    ),
  );

export const accountSessionLayer = Layer.succeed(
  K3RelayAccountSessionStore,
  K3RelayAccountSessionStore.of({
    read: Effect.tryPromise({ try: readAccountSession, catch: () => "unavailable" as const }).pipe(
      Effect.map(Option.fromNullishOr),
      Effect.orElseSucceed(() => Option.none()),
    ),
    write: Effect.fn("K3RelayAccountSessionStore.write")((text) =>
      accountSessionWork("save", () => writeAccountSession(text)),
    ),
    clear: accountSessionWork("clear", clearAccountSession),
  }),
);
