import { describe, expect, it, vi } from "vite-plus/test";

const getRandomValues = vi.fn(<T>(array: T) => array);
const randomUUID = vi.fn(() => "uuid");

vi.mock("expo-crypto", () => ({ getRandomValues, randomUUID }));

const { installWebCryptoPolyfill } = await import("./webCryptoPolyfill");

describe("installWebCryptoPolyfill", () => {
  it("adds crypto.getRandomValues when the runtime has no crypto object", () => {
    const target: { crypto?: unknown } = {};
    installWebCryptoPolyfill(target);
    const crypto = target.crypto as { getRandomValues: (a: Uint8Array) => Uint8Array };
    const bytes = new Uint8Array(4);
    expect(crypto.getRandomValues(bytes)).toBe(bytes);
    expect(getRandomValues).toHaveBeenCalledWith(bytes);
  });

  it("keeps a getRandomValues that already exists and fills only the missing members", () => {
    const own = vi.fn();
    const target: { crypto?: unknown } = { crypto: { getRandomValues: own } };
    installWebCryptoPolyfill(target);
    const crypto = target.crypto as { getRandomValues: unknown; randomUUID: unknown };
    expect(crypto.getRandomValues).toBe(own);
    expect(crypto.randomUUID).toBe(randomUUID);
  });
});
