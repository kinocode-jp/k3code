import * as NodeZlib from "node:zlib";

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as HttpEffect from "effect/http/HttpEffect";
import type * as HttpRouter from "effect/http/HttpRouter";
import type * as HttpServerError from "effect/http/HttpServerError";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import {
  PEER_LINK_THREAD_HISTORY_ROUTE,
  PEER_LINK_THREAD_ITEM_ROUTE,
  PEER_LINK_THREAD_STREAM_ROUTE,
  K3_RELAY_UPLOAD_ROUTE_PREFIX,
  GUEST_MESSAGE_MAX_ATTACHMENT_BYTES,
  GUEST_ROUTE_PREFIX,
  K3_RELAY_PROVISIONAL_ORIGIN,
  type K3RelayUnsupportedFeature,
  SPEECH_STREAM_PATH,
  k3RelayUnsupportedResponse,
} from "@t3tools/contracts";
import {
  type MuxHandler,
  type MuxHeaders,
  type MuxHttpRequest,
  type MuxHttpResponse,
  type MuxStreamError,
  MuxStreamStateError,
  makeMuxHandler,
  serveHttp,
  serveWebSocket,
} from "@t3tools/shared/mux";

import { markRelayRequest } from "../../auth/transportSecurity.ts";
import { socketFromMuxChannel } from "./relaySockets.ts";

/**
 * The in-process bridge (spec §7): each mux stream becomes a request the server's own router
 * answers, with no loopback TCP in between. Every request is built here and marked as relayed,
 * so its transport is `k3relay` whatever the device put in its headers.
 */

/** The server's router and the context its routes run in. */
export interface RelayRouter {
  readonly router: HttpRouter.HttpRouter;
  readonly context: Context.Context<never>;
}

/** Device-only routes the connector answers itself, inside the mux. */
export type RelayLocalRoute = (
  request: MuxHttpRequest,
) => Effect.Effect<MuxHttpResponse<never>> | undefined;

type RouterEffect = Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  HttpServerError.HttpServerError,
  HttpServerRequest.HttpServerRequest | Scope.Scope
>;

// The router fails with whatever its routes fail with; `toHandled` turns any failure into a
// response, so the bridge treats them as one error type.
const routerEffect = (relay: RelayRouter): RouterEffect =>
  // oxlint-disable-next-line effecttsgo/any-unknown-in-error-context -- HTTPルーターが受け付けるエラー型をそのまま渡す。
  Effect.mapError(relay.router.asHttpEffect(), (error) => error as HttpServerError.HttpServerError);

// Hop-by-hop and connection-describing headers: the bridge is the connection.
const DROPPED_HEADERS = new Set([
  "host",
  "connection",
  "keep-alive",
  "transfer-encoding",
  "te",
  "trailer",
  "upgrade",
  "content-length",
  "proxy-authorization",
  "proxy-connection",
  "sec-websocket-key",
  "sec-websocket-version",
  "sec-websocket-extensions",
  "sec-websocket-accept",
]);

// What a proxy in front of the host would say about the client. The device is not such a proxy,
// so whatever it put here is dropped (the mux host already drops most; this is the bridge's own).
const SPOOFABLE_HEADERS = new Set(["forwarded", "x-real-ip", "true-client-ip"]);

const isSpoofable = (lower: string) =>
  SPOOFABLE_HEADERS.has(lower) || lower.startsWith("x-forwarded-") || lower.startsWith("cf-");

const requestHeaders = (headers: MuxHeaders): Headers => {
  const out = new Headers();
  for (const [name, value] of headers) {
    const lower = name.toLowerCase();
    if (!DROPPED_HEADERS.has(lower) && !isSpoofable(lower)) out.append(name, value);
  }
  return out;
};

/**
 * Routes that cannot work through the relay (spec §12), refused here before the router sees them.
 * They hand out or redeem credentials in URLs, or reach for the Node socket under the request,
 * which a bridged request does not have. Their own handlers refuse relayed requests too.
 */
const REFUSED_ROUTES: ReadonlyArray<readonly [prefix: string, feature: K3RelayUnsupportedFeature]> =
  [
    [GUEST_ROUTE_PREFIX, "guest-share"],
    ["/api/preview/tunnel", "preview-tunnel"],
    ["/api/device-hub", "device-hub"],
    ["/api/preview-stream", "preview-stream"],
    [SPEECH_STREAM_PATH, "voice-input"],
    // Scheduled-task webhooks: a token in the path, for services outside, not for devices.
    ["/api/hooks", "signed-url"],
  ];

const normalizePosixPath = (rawPath: string): string => {
  const stack: Array<string> = [];
  for (const segment of rawPath.replace(/\\/gu, "/").split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      stack.pop();
      continue;
    }
    stack.push(segment);
  }
  return `/${stack.join("/")}`;
};

const parseRelayedPathname = (path: string): string | null => {
  if (!path.startsWith("/") || /[\0\r\n]/u.test(path)) return null;
  let parsed: URL;
  try {
    parsed = new URL(relayUrl(path));
  } catch {
    return null;
  }
  if (parsed.origin !== K3_RELAY_PROVISIONAL_ORIGIN) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(parsed.pathname);
  } catch {
    return null;
  }
  return normalizePosixPath(decoded).toLowerCase();
};

/** The refused feature for a relayed path. Matching is loose on purpose: refusing more is safe. */
export const refusedRelayFeature = (path: string): K3RelayUnsupportedFeature | undefined => {
  const normalized = parseRelayedPathname(path);
  // Fail closed on malformed paths or encodings rather than risking a route check bypass.
  if (normalized === null) return "signed-url";
  for (const [prefix, feature] of REFUSED_ROUTES) {
    if (normalized === prefix || normalized.startsWith(`${prefix}/`)) return feature;
  }
  return undefined;
};

/**
 * ゲストの端末が通れる道か。ゲストの経路の下だけで、`..` などで外へ出る形は通さない。
 * URL として解いた道と、解く前の道の両方が、ゲストの経路の下にあることを求める。
 */
export const isGuestRelayPath = (path: string): boolean => {
  const normalized = parseRelayedPathname(path);
  const raw = path.split(/[?#]/u, 1)[0] ?? "";
  let decodedRaw: string;
  try {
    decodedRaw = decodeURIComponent(raw);
  } catch {
    return false;
  }
  return (
    normalized !== null &&
    normalized.startsWith(`${GUEST_ROUTE_PREFIX}/`) &&
    raw.startsWith(`${GUEST_ROUTE_PREFIX}/`) &&
    !/(^|\/)\.\.?(\/|$)/u.test(decodedRaw)
  );
};
const refusalBody = (feature: K3RelayUnsupportedFeature) =>
  new TextEncoder().encode(JSON.stringify(k3RelayUnsupportedResponse(feature)));

const refusalHeaders: MuxHeaders = [
  ["content-type", "application/json"],
  ["cache-control", "no-store"],
];

/**
 * The most a relayed request body may carry. Uploads stream through with backpressure, so this
 * bounds what one request can make the host write, not what it holds in memory.
 */
const RELAY_MAX_REQUEST_BODY_BYTES = 64 * 1024 * 1024;

const responseHeaders = (headers: Headers): MuxHeaders => {
  const out: Array<readonly [string, string]> = [];
  headers.forEach((value, name) => {
    if (name !== "set-cookie" && !DROPPED_HEADERS.has(name)) out.push([name, value]);
  });
  for (const cookie of headers.getSetCookie()) out.push(["set-cookie", cookie]);
  return out;
};

const METHODS_WITHOUT_BODY = new Set(["GET", "HEAD"]);

// Concatenated, not resolved: a path like `//elsewhere/x` must stay a path on the provisional host.
const relayUrl = (path: string) => `${K3_RELAY_PROVISIONAL_ORIGIN}${path}`;

const relayedResponse = (response: Response): MuxHttpResponse<MuxStreamStateError> => {
  const body = response.body;
  return {
    status: response.status,
    statusText: response.statusText,
    headers: responseHeaders(response.headers),
    body:
      body === null
        ? undefined
        : Stream.fromReadableStream({
            evaluate: () => body,
            onError: () => new MuxStreamStateError({ detail: "The relayed response body failed." }),
          }),
  };
};

const tooLarge = (maxBytes: number): MuxHttpResponse<never> => ({
  status: 413,
  headers: [["content-type", "text/plain; charset=utf-8"]],
  body: `A request through the relay carries at most ${maxBytes} bytes.`,
});

/** The request's scope spans its body too, so aborting it on close never cuts a response short. */
const forwardHttp = Effect.fn("RelayBridge.forwardHttp")(function* (
  relay: RelayRouter,
  deviceId: string,
  request: MuxHttpRequest,
  maxBodyBytes: number,
  refuse: (path: string) => K3RelayUnsupportedFeature | undefined = refusedRelayFeature,
  peerMembership?: string,
) {
  const refused = refuse(request.path);
  if (refused !== undefined) {
    return {
      status: 403,
      headers: refusalHeaders,
      body: refusalBody(refused),
    } satisfies MuxHttpResponse<never>;
  }
  const declared = request.headers.find(([name]) => name.toLowerCase() === "content-length")?.[1];
  if (declared !== undefined && Number(declared) > maxBodyBytes) return tooLarge(maxBodyBytes);
  const signal = yield* Effect.abortSignal;
  let received = 0;
  let overflowed = false;
  const body = METHODS_WITHOUT_BODY.has(request.method.toUpperCase())
    ? undefined
    : Stream.toReadableStream(
        request.body.pipe(
          Stream.mapEffect((chunk) => {
            received += chunk.byteLength;
            if (received <= maxBodyBytes) return Effect.succeed(chunk);
            overflowed = true;
            return Effect.fail(
              new MuxStreamStateError({ detail: "The relayed request body is too large." }),
            );
          }),
        ),
      );
  const init: RequestInit & { readonly duplex?: "half" } = {
    method: request.method,
    headers: requestHeaders(request.headers),
    signal,
    ...(body === undefined ? {} : { body, duplex: "half" }),
  };
  const webRequest = new Request(relayUrl(request.path), init);
  markRelayRequest({ source: webRequest }, { deviceId, peerMembership });
  const handler = HttpEffect.toWebHandlerWith<
    never,
    HttpServerRequest.HttpServerRequest | Scope.Scope
  >(relay.context)(routerEffect(relay));
  const response = yield* Effect.promise(() => handler(webRequest));
  if (overflowed) {
    // Whatever the route made of a cut-off body, the answer is that it was too large.
    yield* Effect.promise(() => response.body?.cancel() ?? Promise.resolve());
    return tooLarge(maxBodyBytes);
  }
  return relayedResponse(response);
});

const serveRelayedHttp =
  (relay: RelayRouter, deviceId: string, local: RelayLocalRoute, maxBodyBytes: number) =>
  (...args: Parameters<ReturnType<typeof serveHttp>>) =>
    Effect.scoped(
      serveHttp(
        (request: MuxHttpRequest) =>
          local(request) ??
          (forwardHttp(relay, deviceId, request, maxBodyBytes) as Effect.Effect<
            MuxHttpResponse<MuxStreamStateError>,
            never,
            Scope.Scope
          >),
      )(...args),
    );

const SYNC_DEFLATE_MAX_BYTES = 64 * 1024;

/** A phone decrypts in JavaScript, so fewer bytes save it more time than inflating them costs. */
const deflateMessage = (bytes: Uint8Array) =>
  bytes.length <= SYNC_DEFLATE_MAX_BYTES
    ? Effect.sync((): Uint8Array => NodeZlib.deflateRawSync(bytes))
    : Effect.callback<Uint8Array>((resume) => {
        NodeZlib.deflateRaw(bytes, (error, deflated) =>
          resume(error === null ? Effect.succeed(deflated) : Effect.die(error)),
        );
      });

const forwardWebSocket = Effect.fn("RelayBridge.forwardWebSocket")(function* (
  relay: RelayRouter,
  deviceId: string,
  request: Parameters<Parameters<typeof serveWebSocket>[0]>[0],
) {
  const refused = refusedRelayFeature(request.path);
  // 画面配信だけは暗号化チャネルで認証ヘッダーを渡せる。ファイル転送とポート転送は対象外。
  const preview = request.path.split("?", 1)[0] === "/api/preview-stream/ws";
  if (refused !== undefined && !(preview && refused === "preview-stream")) {
    return yield* request.reject(403, { headers: refusalHeaders, body: refusalBody(refused) });
  }
  const headers = requestHeaders(request.headers);
  if (preview) headers.set("upgrade", "websocket");
  const webRequest = new Request(relayUrl(request.path), {
    method: "GET",
    headers,
  });
  markRelayRequest({ source: webRequest }, { deviceId });
  let upgraded = false;
  const upgrade = Effect.suspend(() => {
    if (upgraded) return Effect.die("A relayed WebSocket request upgrades once.");
    upgraded = true;
    return Effect.map(
      request.accept(undefined, { deflate: preview ? undefined : deflateMessage }),
      socketFromMuxChannel,
    );
  }).pipe(Effect.orDie);
  const serverRequest: HttpServerRequest.HttpServerRequest = Object.create(
    HttpServerRequest.fromWeb(webRequest),
    { upgrade: { value: upgrade }, upgradeWith: { value: () => upgrade } },
  );
  // A route that answers without upgrading (refused auth, policy) is sent back as HTTP.
  const sendRefusal = (_request: unknown, response: HttpServerResponse.HttpServerResponse) =>
    upgraded
      ? Effect.void
      : Effect.gen(function* () {
          const web = HttpServerResponse.toWeb(response, { context: relay.context });
          const bytes = new Uint8Array(yield* Effect.promise(() => web.arrayBuffer()));
          yield* request.reject(web.status, {
            headers: responseHeaders(web.headers),
            body: bytes,
          });
        });
  yield* HttpEffect.toHandled(Effect.interruptible(routerEffect(relay)), sendRefusal).pipe(
    Effect.provideContext(
      Context.add(relay.context, HttpServerRequest.HttpServerRequest, serverRequest),
    ),
  );
});

/** The mux handler for one E2E-authenticated device session. */
export const makeRelayMuxHandler = (input: {
  readonly relay: RelayRouter;
  readonly deviceId: string;
  readonly local: RelayLocalRoute;
  /** Defaults to {@link RELAY_MAX_REQUEST_BODY_BYTES}. */
  readonly maxRequestBodyBytes?: number | undefined;
}): MuxHandler<MuxStreamError> =>
  makeMuxHandler({
    http: serveRelayedHttp(
      input.relay,
      input.deviceId,
      input.local,
      input.maxRequestBodyBytes ?? RELAY_MAX_REQUEST_BODY_BYTES,
    ),
    ws: serveWebSocket((request) => forwardWebSocket(input.relay, input.deviceId, request)),
  });

const peerRoutes = new Set([
  "GET /.well-known/t3/environment",
  "POST /oauth/mcp/register",
  "POST /oauth/mcp/decision",
  "POST /oauth/mcp/token",
  "POST /oauth/mcp/revoke",
  "POST /mcp",
  "POST /api/peer-link/client-pairing",
  "GET " + PEER_LINK_THREAD_HISTORY_ROUTE,
  "GET " + PEER_LINK_THREAD_ITEM_ROUTE,
  "GET " + PEER_LINK_THREAD_STREAM_ROUTE,
]);

export const allowsPeerRequest = (method: string, path: string) => {
  const pathname = path.split("?")[0] ?? "";
  return (
    peerRoutes.has(method + " " + pathname) ||
    (method === "POST" &&
      pathname.startsWith(K3_RELAY_UPLOAD_ROUTE_PREFIX + "-") &&
      /^[A-Za-z0-9_-]+$/u.test(pathname.slice(K3_RELAY_UPLOAD_ROUTE_PREFIX.length + 1)))
  );
};

export const makePeerMuxHandler = (
  relay: RelayRouter,
  deviceId: string,
  membership: Effect.Effect<string | null>,
): MuxHandler<MuxStreamError> =>
  makeMuxHandler({
    http: (...args: Parameters<ReturnType<typeof serveHttp>>) =>
      Effect.scoped(
        serveHttp((request: MuxHttpRequest) =>
          Effect.gen(function* () {
            if (!allowsPeerRequest(request.method, request.path))
              return { status: 403, headers: refusalHeaders };
            const peerMembership = yield* membership;
            if (!peerMembership) return { status: 503, headers: refusalHeaders };
            return yield* forwardHttp(
              relay,
              deviceId,
              request,
              RELAY_MAX_REQUEST_BODY_BYTES,
              refusedRelayFeature,
              peerMembership,
            );
          }),
        )(...args),
      ),
    ws: serveWebSocket((request) => request.reject(403)),
  });

/** ゲストのメッセージの添付の上限に、本文の分の余裕を足したもの。 */
const GUEST_MAX_REQUEST_BODY_BYTES = GUEST_MESSAGE_MAX_ATTACHMENT_BYTES + 256 * 1024;

const guestRefusal: MuxHttpResponse<never> = {
  status: 403,
  headers: refusalHeaders,
  body: new TextEncoder().encode(
    JSON.stringify({ reason: "invalid", message: "A guest link reaches only its shared thread." }),
  ),
};

/**
 * ゲストのリンクの使い捨ての端末の mux の受け口。ゲストの経路だけを通し、ほかの HTTP と
 * WebSocket はすべて 403 にする。通した要求も、普段の端末と同じく印をつけて経路に渡すので、
 * ゲストの経路が毎回、端末と共有が合うかを確かめる。
 */
export const makeGuestRelayMuxHandler = (input: {
  readonly relay: RelayRouter;
  readonly deviceId: string;
}): MuxHandler<MuxStreamError> =>
  makeMuxHandler({
    http: (...args: Parameters<ReturnType<typeof serveHttp>>) =>
      Effect.scoped(
        serveHttp((request: MuxHttpRequest) =>
          isGuestRelayPath(request.path)
            ? (forwardHttp(
                input.relay,
                input.deviceId,
                request,
                GUEST_MAX_REQUEST_BODY_BYTES,
                () => undefined,
              ) as Effect.Effect<MuxHttpResponse<MuxStreamStateError>, never, Scope.Scope>)
            : Effect.succeed(guestRefusal),
        )(...args),
      ),
    ws: serveWebSocket((request) =>
      request.reject(403, { headers: guestRefusal.headers, body: guestRefusal.body as Uint8Array }),
    ),
  });

/**
 * Captures the router and the routes' context from inside the routes layer. Each request gets its
 * own scope from `toHandled`, so the layer's scope in this context is never used by a route.
 */
export const captureRelayRouter = (router: HttpRouter.HttpRouter) =>
  Effect.map(Effect.context<never>(), (context): RelayRouter => ({ router, context }));
