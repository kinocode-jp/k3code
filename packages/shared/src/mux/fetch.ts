import * as Effect from "effect/Effect";

import type { MuxClient } from "./client.ts";
import { MuxResetCode, MuxStreamStateError } from "./errors.ts";
import type { MuxHeaders } from "./open.ts";
import type { MuxOpenOptions, MuxStream } from "./session.ts";

/** Where relative URLs resolve. Only path and query reach the host; the host name never leaves the device. */
export const MUX_DEFAULT_BASE_URL = "http://mux.invalid";

export type MuxFetch = (
  input: Request | string | URL,
  init?: RequestInit & { readonly maxBufferedBytes?: number } & MuxOpenOptions,
) => Promise<Response>;

export interface MuxFetchOptions {
  readonly baseUrl?: string | undefined;
}

/** Statuses a `Response` cannot carry a body for. */
const NULL_BODY_STATUSES = new Set([204, 205, 304]);

const abortReason = (signal: AbortSignal): unknown =>
  signal.reason ?? new DOMException("This operation was aborted", "AbortError");

const networkError = (cause: unknown) => new TypeError("fetch failed", { cause });

const pumpRequestBody = (body: ReadableStream<Uint8Array>, stream: MuxStream) =>
  Effect.acquireUseRelease(
    Effect.sync(() => body.getReader()),
    (reader) =>
      Effect.gen(function* () {
        while (true) {
          const result = yield* Effect.tryPromise({
            try: () => reader.read(),
            catch: () => new MuxStreamStateError({ detail: "The request body failed." }),
          });
          if (result.done) break;
          yield* stream.send(result.value);
        }
        yield* stream.close();
      }),
    (reader) => Effect.promise(() => reader.cancel().catch(() => undefined)),
  ).pipe(
    // The body is part of the request: if it breaks, the exchange is over.
    Effect.catch(() => stream.reset(MuxResetCode.Cancel, "The request body failed.")),
  );

const isReadableStream = (value: unknown): value is ReadableStream<Uint8Array> =>
  typeof ReadableStream === "function" && value instanceof ReadableStream;

const bytesToBodyStream = (bytes: Uint8Array): ReadableStream<Uint8Array> | null => {
  if (bytes.byteLength === 0) return null;
  let offset = 0;
  return {
    getReader: () => ({
      read: async () => {
        if (offset >= bytes.byteLength) return { done: true, value: undefined };
        const value = bytes.subarray(offset, offset + REQUEST_BODY_CHUNK_BYTES);
        offset += value.byteLength;
        return { done: false, value };
      },
      cancel: async () => undefined,
      releaseLock: () => undefined,
      closed: Promise.resolve(undefined),
    }),
  } as unknown as ReadableStream<Uint8Array>;
};

const directInitBodyStream = (
  body: unknown,
):
  | { readonly matched: true; readonly stream: ReadableStream<Uint8Array> | null }
  | { readonly matched: false } => {
  if (body === undefined || body === null) return { matched: false };
  if (isReadableStream(body)) return { matched: true, stream: body };
  if (body instanceof Uint8Array) return { matched: true, stream: bytesToBodyStream(body) };
  if (ArrayBuffer.isView(body)) {
    return {
      matched: true,
      stream: bytesToBodyStream(new Uint8Array(body.buffer, body.byteOffset, body.byteLength)),
    };
  }
  if (body instanceof ArrayBuffer) {
    return { matched: true, stream: bytesToBodyStream(new Uint8Array(body)) };
  }
  return { matched: false };
};

/**
 * The request's body as a stream. React Native's `Request` has no `body` stream, only the
 * readers, so its body is read whole and sent in pieces.
 */
const requestBodyStream = async (request: Request): Promise<ReadableStream<Uint8Array> | null> => {
  if (isReadableStream(request.body)) return request.body;
  if (request.body === null || request.method === "GET" || request.method === "HEAD") return null;
  const bytes = new Uint8Array(await request.arrayBuffer());
  return bytesToBodyStream(bytes);
};

const REQUEST_BODY_CHUNK_BYTES = 64 * 1024;

const streamSupport = new WeakMap<typeof Response, boolean>();

/**
 * Whether `new Response(stream)` keeps the stream as the body. React Native's `Response` does not:
 * it turns the stream into the text "[object ReadableStream]", so every JSON answer over the mux
 * would fail to parse there.
 */
const responseTakesStream = (): boolean => {
  const cached = streamSupport.get(Response);
  if (cached !== undefined) return cached;
  let supported = false;
  try {
    const stream = new ReadableStream<Uint8Array>({ start: (c) => c.close() });
    supported = new Response(stream).body === stream;
  } catch {
    // Some implementations reject stream bodies outright.
  }
  streamSupport.set(Response, supported);
  return supported;
};

const isTextContentType = (contentType: string | null): boolean =>
  contentType !== null &&
  /^(?:text\/|application\/(?:[\w.+-]*\+)?(?:json|xml)|application\/x-www-form-urlencoded)/iu.test(
    contentType,
  );

/** A response body read whole, for runtimes whose `Response` cannot wrap a stream. */
const readWholeBody = async (
  body: ReadableStream<Uint8Array>,
  asText: boolean,
  maxBytes = Infinity,
): Promise<string | ArrayBuffer> => {
  const reader = body.getReader();
  const chunks: Array<Uint8Array> = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maxBytes) {
      await reader.cancel();
      throw new RangeError("受信サイズが上限を超えました");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return asText ? new TextDecoder().decode(bytes) : bytes.buffer;
};

/**
 * `fetch` over the mux. Request and response bodies stream with backpressure; an abort resets the
 * stream, so the host stops work. Redirects are not followed (the host's answer is returned as is).
 * Like the native one, a streaming request body needs `duplex: "half"` in `init`.
 */
export const makeMuxFetch = (client: MuxClient, options: MuxFetchOptions = {}): MuxFetch => {
  const baseUrl = options.baseUrl ?? MUX_DEFAULT_BASE_URL;

  return async (input, init) => {
    // A stream or binary view body is taken directly: WebKit/React Native cannot build a `Request`
    // around a stream, and React Native's whatwg-fetch `Request.arrayBuffer()` fails or clones whole
    // buffers on Uint8Array/ArrayBuffer uploads.
    const directBody = directInitBodyStream(init?.body);
    const request = new Request(
      typeof input === "string" || input instanceof URL ? new URL(input, baseUrl) : input,
      directBody.matched ? { ...init, body: null } : init,
    );
    const { signal } = request;
    if (signal.aborted) throw abortReason(signal);

    const run = async <A, E>(effect: Effect.Effect<A, E>): Promise<A> => {
      try {
        return await client.runPromise(effect, { signal });
      } catch (error) {
        throw signal.aborted ? abortReason(signal) : networkError(error);
      }
    };

    const requestBody = directBody.matched
      ? directBody.stream
      : await requestBodyStream(request).catch((error: unknown) => {
          throw networkError(error);
        });
    const url = new URL(request.url);
    const headers: MuxHeaders = [...request.headers];
    // Not tied to the signal: once OPEN is queued the stream exists and must be reset if we abort.
    const stream = await client
      .runPromise(
        client.open(
          {
            kind: "http",
            method: request.method,
            path: url.pathname + url.search,
            headers,
          },
          { background: init?.background },
        ),
      )
      .catch((error: unknown) => {
        throw networkError(error);
      });

    const cancel = (detail: string) => client.runFork(stream.reset(MuxResetCode.Cancel, detail));
    const onAbort = () => cancel("aborted");
    signal.addEventListener("abort", onAbort, { once: true });
    const detach = () => signal.removeEventListener("abort", onAbort);
    if (signal.aborted) {
      detach();
      cancel("aborted");
      throw abortReason(signal);
    }

    if (requestBody === null) client.runFork(Effect.ignore(stream.close()));
    else client.runFork(pumpRequestBody(requestBody, stream));

    const head = await run(stream.awaitResponse).catch((error: unknown) => {
      detach();
      cancel("no response");
      throw error;
    });
    if (head.status < 200) {
      detach();
      cancel("unexpected informational status");
      throw networkError(new Error(`Unexpected response status ${head.status}.`));
    }

    let body: ReadableStream<Uint8Array> | null = null;
    if (NULL_BODY_STATUSES.has(head.status)) {
      detach();
      cancel("no body");
    } else {
      body = new ReadableStream<Uint8Array>(
        {
          async pull(controller) {
            try {
              const chunk = await client.runPromise(stream.read);
              if (chunk._tag === "End") {
                detach();
                controller.close();
              } else {
                controller.enqueue(chunk.bytes);
              }
            } catch (error) {
              detach();
              controller.error(signal.aborted ? abortReason(signal) : networkError(error));
            }
          },
          cancel() {
            detach();
            return client.runPromise(stream.reset(MuxResetCode.Cancel, "The body was cancelled."));
          },
        },
        { highWaterMark: 0 },
      );
    }

    const responseHeaders = new Headers(head.headers as Array<[string, string]>);
    // A server-sent event stream never ends, so it cannot be read whole; it stays a stream.
    const contentType = responseHeaders.get("content-type");
    const isEventStream =
      contentType?.split(";", 1)[0]?.trim().toLowerCase() === "text/event-stream";
    const fallbackBody = body !== null && !responseTakesStream() ? body : null;
    let responseBody: ReadableStream<Uint8Array> | string | ArrayBuffer | null = body;
    if (fallbackBody !== null && isEventStream) {
      // EventSource reads and cancels .body directly. Never stringify or buffer an open feed.
      responseBody = null;
    } else if (fallbackBody !== null) {
      try {
        responseBody = await readWholeBody(
          fallbackBody,
          isTextContentType(contentType),
          init?.maxBufferedBytes,
        );
        detach();
      } catch (error) {
        detach();
        throw signal.aborted ? abortReason(signal) : networkError(error);
      }
    }
    let response: Response;
    try {
      response = new Response(responseBody, {
        status: head.status,
        ...(head.statusText === undefined ? {} : { statusText: head.statusText }),
        headers: responseHeaders,
      });
    } catch {
      response = new Response(responseBody, { status: head.status, headers: responseHeaders });
    }
    if (fallbackBody !== null && isEventStream) {
      Object.defineProperty(response, "body", { value: fallbackBody, configurable: true });
    }
    return response;
  };
};
