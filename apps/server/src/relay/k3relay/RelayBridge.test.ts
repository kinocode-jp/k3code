import * as NodeHttpServerRequest from "@effect/platform-node/NodeHttpServerRequest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { makeMuxClient, makeMuxFetch, makeMuxHost } from "@t3tools/shared/mux";

import { classifyRequestTransport, relayDeviceIdOf } from "../../auth/transportSecurity.ts";
import {
  allowsPeerRequest,
  captureRelayRouter,
  isGuestRelayPath,
  makeGuestRelayMuxHandler,
  makePeerMuxHandler,
  makeRelayMuxHandler,
  refusedRelayFeature,
} from "./RelayBridge.ts";

/**
 * The bridge on its own: a router with a few routes, a mux over an in-memory socket, and the
 * device's `fetch`. What the routes see is what the server's real routes would see.
 */

it("暗号化された端末間経路に通常の端末操作や署名付きURLを通さない", () => {
  expect(allowsPeerRequest("POST", "/mcp")).toBe(true);
  expect(allowsPeerRequest("POST", "/api/attachments/upload/relay-abc")).toBe(true);
  for (const path of [
    "/api/relay/bootstrap",
    "/api/auth/bootstrap",
    "/api/attachments/upload/body.signature",
    "/api/attachments/upload/relay-a/../x",
    "/mcp/../api/auth",
    "/ws",
  ]) {
    expect(allowsPeerRequest("POST", path)).toBe(false);
  }
});

/** Two sockets back to back in memory: the E2E channel without the relay or the crypto. */
const socketPair = Effect.gen(function* () {
  const toA = yield* Queue.unbounded<Uint8Array | string, Socket.SocketError>();
  const toB = yield* Queue.unbounded<Uint8Array | string, Socket.SocketError>();
  const side = (
    inbound: Queue.Queue<Uint8Array | string, Socket.SocketError>,
    outbound: Queue.Queue<Uint8Array | string, Socket.SocketError>,
  ) => {
    const write = (chunk: Uint8Array | string | Socket.CloseEvent) =>
      Socket.isCloseEvent(chunk) ? Effect.void : Effect.asVoid(Queue.offer(outbound, chunk));
    return Socket.make({
      reader: Effect.succeed({
        upgrade: () => Effect.die("unsupported"),
        pull: Effect.map(Queue.take(inbound), (chunk) => [chunk] as const),
      }),
      writer: Effect.succeed({
        write,
        writeAll: (chunks) => Effect.forEach(chunks, write, { discard: true }),
      }),
    });
  };
  return { a: side(toA, toB), b: side(toB, toA) };
});

let routeCalls = 0;

const routes = Layer.mergeAll(
  // Counts the body as it streams in, without holding it.
  HttpRouter.add(
    "POST",
    "/count",
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      let bytes = 0;
      let chunks = 0;
      yield* Stream.runForEach(request.stream, (chunk) =>
        Effect.sync(() => {
          bytes += chunk.byteLength;
          chunks += 1;
        }),
      ).pipe(
        // A failed body read answers as the router answers any failure (both go through
        // `Respondable`); as a defect it no longer leaves an unhandled `Request<"Error">` marker
        // in the routes layer's requirements.
        Effect.orDie,
      );
      return HttpServerResponse.jsonUnsafe({ bytes, chunks });
    }),
  ),
  HttpRouter.add(
    "GET",
    "/seen",
    Effect.map(HttpServerRequest.HttpServerRequest, (request) =>
      HttpServerResponse.jsonUnsafe({
        transport: classifyRequestTransport(request),
        deviceId: relayDeviceIdOf(request) ?? null,
        forwardedFor: request.headers["x-forwarded-for"] ?? null,
        realIp: request.headers["x-real-ip"] ?? null,
        cf: request.headers["cf-connecting-ip"] ?? null,
        url: request.url,
      }),
    ),
  ),
  // ゲストの経路の代わり。リレーの印と端末を返す。
  HttpRouter.add(
    "GET",
    "/api/guest/session",
    Effect.map(HttpServerRequest.HttpServerRequest, (request) => {
      routeCalls += 1;
      return HttpServerResponse.jsonUnsafe({
        transport: classifyRequestTransport(request),
        deviceId: relayDeviceIdOf(request) ?? null,
      });
    }),
  ),
  // As the device hub, preview stream and preview tunnel do: the Node socket under the request.
  HttpRouter.add(
    "*",
    "/api/device-hub/*",
    Effect.map(HttpServerRequest.HttpServerRequest, (request) => {
      routeCalls += 1;
      NodeHttpServerRequest.toIncomingMessage(request).socket.destroy();
      return HttpServerResponse.empty();
    }),
  ),
);

const layerRouter = routes.pipe(Layer.provideMerge(HttpRouter.layer));

const DEVICE = "device-under-test";

const openBridge = (maxRequestBodyBytes?: number) =>
  Effect.gen(function* () {
    const relay = yield* captureRelayRouter(yield* HttpRouter.HttpRouter);
    const pair = yield* socketPair;
    yield* makeMuxHost({
      socket: pair.b,
      handler: makeRelayMuxHandler({
        relay,
        deviceId: DEVICE,
        local: () => undefined,
        maxRequestBodyBytes,
      }),
    });
    const client = yield* makeMuxClient({ socket: pair.a });
    return makeMuxFetch(client, { baseUrl: "https://k3host.invalid" });
  });

const openGuestBridge = Effect.gen(function* () {
  const relay = yield* captureRelayRouter(yield* HttpRouter.HttpRouter);
  const pair = yield* socketPair;
  yield* makeMuxHost({
    socket: pair.b,
    handler: makeGuestRelayMuxHandler({ relay, deviceId: DEVICE }),
  });
  const client = yield* makeMuxClient({ socket: pair.a });
  return makeMuxFetch(client, { baseUrl: "https://k3host.invalid" });
});

const chunkedBody = (chunks: number, chunkBytes: number) => {
  let sent = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent === chunks) return controller.close();
      sent += 1;
      controller.enqueue(new Uint8Array(chunkBytes).fill(sent % 251));
    },
  });
};

describe("RelayBridge", () => {
  it.effect("端末の所属を確認できないときは再試行を許し、許可されない経路は常に拒否する", () =>
    Effect.gen(function* () {
      const relay = yield* captureRelayRouter(yield* HttpRouter.HttpRouter);
      const pair = yield* socketPair;
      yield* makeMuxHost({
        socket: pair.b,
        handler: makePeerMuxHandler(relay, DEVICE, Effect.succeed(null)),
      });
      const client = yield* makeMuxClient({ socket: pair.a });
      const fetch = makeMuxFetch(client, { baseUrl: "https://k3host.invalid" });
      expect((yield* Effect.promise(() => fetch("/mcp", { method: "POST" }))).status).toBe(503);
      expect(
        (yield* Effect.promise(() => fetch("/api/relay/bootstrap", { method: "POST" }))).status,
      ).toBe(403);
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(layerRouter, NodeServices.layer))),
  );
  it.effect("streams a large body to the route in pieces, not as one buffer", () =>
    Effect.gen(function* () {
      const fetch = yield* openBridge();
      const result = yield* Effect.promise(async () => {
        const response = await fetch("/count", {
          method: "POST",
          body: chunkedBody(64, 64 * 1024),
          duplex: "half",
        } as RequestInit);
        return { status: response.status, body: (await response.json()) as Record<string, number> };
      });
      expect(result.status).toBe(200);
      expect(result.body.bytes).toBe(64 * 64 * 1024);
      // 4 MiB arrives as many mux frames: the bridge never gathered it first.
      expect(result.body.chunks).toBeGreaterThan(64);
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(layerRouter, NodeServices.layer))),
  );

  it.effect("answers 413 to a body over the cap, declared or streamed", () =>
    Effect.gen(function* () {
      const fetch = yield* openBridge(256 * 1024);
      const declared = yield* Effect.promise(async () => {
        const response = await fetch("/count", {
          method: "POST",
          headers: { "content-length": String(1024 * 1024) },
          body: new Uint8Array(1024 * 1024),
        });
        await response.body?.cancel();
        return response.status;
      });
      expect(declared).toBe(413);
      const streamed = yield* Effect.promise(async () => {
        const response = await fetch("/count", {
          method: "POST",
          body: chunkedBody(32, 64 * 1024),
          duplex: "half",
        } as RequestInit);
        await response.body?.cancel();
        return response.status;
      });
      expect(streamed).toBe(413);
      // Under the cap still goes through.
      const small = yield* Effect.promise(async () => {
        const response = await fetch("/count", { method: "POST", body: new Uint8Array(1000) });
        return (await response.json()) as Record<string, number>;
      });
      expect(small.bytes).toBe(1000);
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(layerRouter, NodeServices.layer))),
  );

  it.effect("drops forwarding headers and marks the request with the E2E device", () =>
    Effect.gen(function* () {
      const fetch = yield* openBridge();
      const seen = yield* Effect.promise(async () =>
        (
          await fetch("/seen?x=1", {
            headers: {
              "x-forwarded-for": "127.0.0.1",
              "X-Forwarded-Proto": "http",
              "x-forwarded-host": "localhost",
              "x-real-ip": "127.0.0.1",
              "true-client-ip": "127.0.0.1",
              "cf-connecting-ip": "127.0.0.1",
              forwarded: "for=127.0.0.1",
            },
          })
        ).json(),
      );
      expect(seen).toEqual({
        transport: "k3relay",
        deviceId: DEVICE,
        forwardedFor: null,
        realIp: null,
        cf: null,
        url: "/seen?x=1",
      });
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(layerRouter, NodeServices.layer))),
  );

  it.effect(
    "refuses routes that need the Node socket before they run, however the path is spelled",
    () =>
      Effect.gen(function* () {
        const fetch = yield* openBridge();
        routeCalls = 0;
        const paths = [
          "/api/device-hub/api/accessibility",
          "/api//device-hub/x",
          "/api/x/../device-hub/x",
          "/API/Device-Hub/x",
          "/api/%64evice-hub/x",
        ];
        for (const path of paths) {
          const refusal = yield* Effect.promise(async () => {
            const response = await fetch(path);
            return { status: response.status, body: await response.json() };
          });
          expect(refusal).toEqual({
            status: 403,
            body: {
              code: "relay-unsupported",
              feature: "device-hub",
              message: "Devices on the host cannot be used through the K3 relay.",
            },
          });
        }
        expect(routeCalls).toBe(0);
      }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(layerRouter, NodeServices.layer))),
  );
});

describe("guest relay sessions", () => {
  it.effect("reach only the guest routes, marked with the guest's device", () =>
    Effect.gen(function* () {
      const fetch = yield* openGuestBridge;
      routeCalls = 0;
      const allowed = yield* Effect.promise(async () => {
        const response = await fetch("/api/guest/session?share=a");
        return { status: response.status, body: await response.json() };
      });
      expect(allowed).toEqual({ status: 200, body: { transport: "k3relay", deviceId: DEVICE } });
      expect(routeCalls).toBe(1);
      // ゲストの経路の外は、ふだんの端末なら通る道でも、経路に届く前に断る。
      for (const path of [
        "/seen",
        "/api/guestx/session",
        "/api/guest/../device-hub/x",
        "/api/guest/%2e%2e/device-hub/x",
        "/api/device-hub/x",
        "/ws",
      ]) {
        const status = yield* Effect.promise(async () => {
          const response = await fetch(path);
          await response.body?.cancel();
          return response.status;
        });
        expect(status, path).toBe(403);
      }
      expect(routeCalls).toBe(1);
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(layerRouter, NodeServices.layer))),
  );

  it("treats only paths under the guest prefix as guest paths", () => {
    expect(isGuestRelayPath("/api/guest/stream?share=a")).toBe(true);
    expect(isGuestRelayPath("/api/guest/redeem")).toBe(true);
    expect(isGuestRelayPath("/api/guest")).toBe(false);
    expect(isGuestRelayPath("/api/guests/x")).toBe(false);
    expect(isGuestRelayPath("/api/guest/../ws")).toBe(false);
    expect(isGuestRelayPath("/API/guest/stream")).toBe(false);
    expect(isGuestRelayPath("//api/guest/stream")).toBe(false);
  });
});

describe("refusedRelayFeature", () => {
  it("names what each refused route is", () => {
    expect(refusedRelayFeature("/api/guest/stream?share=a")).toBe("guest-share");
    expect(refusedRelayFeature("/api/guest")).toBe("guest-share");
    expect(refusedRelayFeature("/api/preview/tunnel?port=3000")).toBe("preview-tunnel");
    expect(refusedRelayFeature("/api/device-hub/api/devices/ws")).toBe("device-hub");
    expect(refusedRelayFeature("/api/preview-stream/ws")).toBe("preview-stream");
    expect(refusedRelayFeature("/ws/voice")).toBe("voice-input");
    expect(refusedRelayFeature("/api/hooks/abc/token")).toBe("signed-url");
  });

  it("refuses encoded dot traversal, percent-encoded slashes, backslashes, and malformed paths", () => {
    expect(refusedRelayFeature("/api/%2e%2e/api/guest/stream")).toBe("guest-share");
    expect(refusedRelayFeature("/api/foo/..%2fguest")).toBe("guest-share");
    expect(refusedRelayFeature("/api%2fpreview%2ftunnel")).toBe("preview-tunnel");
    expect(refusedRelayFeature("/api\\guest")).toBe("guest-share");
    expect(refusedRelayFeature("@evil/api/guest")).toBe("signed-url");
    expect(refusedRelayFeature("/bad%ZZ")).toBe("signed-url");
  });

  it("lets everything else through", () => {
    for (const path of [
      "/ws",
      "/oauth/token",
      "/api/auth/session",
      "/api/assets/file/abc/x.png",
      "/api/attachments/upload/relay/abc",
      "/api/orchestration/shell",
      "/api/guests-list",
      "/api/previews",
      "/.well-known/t3/environment",
    ]) {
      expect(refusedRelayFeature(path)).toBeUndefined();
    }
  });
});
