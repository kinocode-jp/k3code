import type * as Effect from "effect/Effect";
import { inflateSync } from "fflate";

import type { MuxHeaders } from "./open.ts";

/**
 * Optional compression of the host's text messages. The client asks with this header on OPEN and
 * the host confirms with the same header on its 101, so a peer that predates it sees no change.
 *
 * Each message is compressed alone, never against earlier ones: the relay sees record sizes, and a
 * shared window would let text an attacker plants reveal secrets from other messages.
 */
const MUX_MESSAGE_ENCODING_HEADER = "x-k3-message-encoding";
const DEFLATE_RAW = "deflate-raw";

export const MUX_DEFLATE_HEADERS: MuxHeaders = [[MUX_MESSAGE_ENCODING_HEADER, DEFLATE_RAW]];

export const hasMuxDeflateHeader = (headers: MuxHeaders): boolean =>
  headers.some(
    ([name, value]) =>
      name.toLowerCase() === MUX_MESSAGE_ENCODING_HEADER && value.trim() === DEFLATE_RAW,
  );

/** Raw DEFLATE. The host passes its platform's native one in. */
export type MuxDeflate = (bytes: Uint8Array) => Effect.Effect<Uint8Array>;

/** Below this, inflating costs a phone about as much as the smaller record saves. */
export const MUX_DEFLATE_MIN_BYTES = 1024;
const SIZE_PREFIX_BYTES = 4;

/** `[inflated size: u32][raw DEFLATE]`, so the receiver can refuse a size before inflating. */
export const encodeDeflated = (size: number, deflated: Uint8Array): Uint8Array => {
  const payload = new Uint8Array(SIZE_PREFIX_BYTES + deflated.length);
  new DataView(payload.buffer).setUint32(0, size);
  payload.set(deflated, SIZE_PREFIX_BYTES);
  return payload;
};

export const decodeDeflated = (payload: Uint8Array, maxBytes: number): Uint8Array | undefined => {
  if (payload.length <= SIZE_PREFIX_BYTES) return undefined;
  const size = new DataView(payload.buffer, payload.byteOffset, SIZE_PREFIX_BYTES).getUint32(0);
  if (size > maxBytes) return undefined;
  try {
    const bytes = inflateSync(payload.subarray(SIZE_PREFIX_BYTES), { out: new Uint8Array(size) });
    return bytes.length === size ? bytes : undefined;
  } catch {
    return undefined;
  }
};
