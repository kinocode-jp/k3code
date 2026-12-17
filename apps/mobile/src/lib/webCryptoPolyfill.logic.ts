// Hermes has no `globalThis.crypto`. The K3 Relay pairing, device keys and notification code reach
// randomness through Effect's `SecureRandom.layerWebCrypto` and `@noble/hashes`, which both call
// `globalThis.crypto.getRandomValues`; without it pairing fails with "Cannot read property
// 'getRandomValues' of undefined" on release builds. Only the missing members are filled in.
type WebCryptoLike = {
  getRandomValues?: unknown;
  randomUUID?: unknown;
};

export function installWebCryptoPolyfill(
  target: { crypto?: unknown },
  source: Required<WebCryptoLike>,
): void {
  const existing = (target.crypto ?? {}) as WebCryptoLike;
  const missingRandomValues = typeof existing.getRandomValues !== "function";
  const missingRandomUuid = typeof existing.randomUUID !== "function";
  if (!missingRandomValues && !missingRandomUuid) return;

  const next = target.crypto === undefined ? {} : (target.crypto as Record<string, unknown>);
  if (missingRandomValues) next.getRandomValues = source.getRandomValues;
  if (missingRandomUuid) next.randomUUID = source.randomUUID;
  if (target.crypto === undefined) {
    Object.defineProperty(target, "crypto", { value: next, configurable: true, writable: true });
  }
}
