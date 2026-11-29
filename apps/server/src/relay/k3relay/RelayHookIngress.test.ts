import type { K3RelayHostState } from "@t3tools/contracts";
import { assert, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { HttpClient, HttpClientRequest } from "effect/http";

import * as ServerSettings from "../../serverSettings.ts";
import type { WebhookDeliveryRequest } from "../../scheduledTasks/webhookDelivery.ts";
import {
  layerK3RelayTestHost as layerHost,
  startK3RelayTestRelayWith as startRelayWith,
} from "./k3relayHost.testkit.ts";
import * as RelayConnector from "./RelayConnector.ts";
import {
  decodeHookRequest,
  encodeHookReply,
  hookIngressKey,
  relaySupportsHooks,
} from "./RelayHookIngress.ts";

const awaitState = (predicate: (state: K3RelayHostState) => boolean) =>
  Effect.flatMap(RelayConnector.RelayConnector, (connector) =>
    connector.changes.pipe(
      Stream.filter(predicate),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
      Effect.timeout("20 seconds"),
    ),
  );

const frame = (header: object, body: string) => {
  const json = new TextEncoder().encode(JSON.stringify(header));
  const bytes = new TextEncoder().encode(body);
  const out = new Uint8Array(4 + json.length + bytes.length);
  new DataView(out.buffer).setUint32(0, json.length, false);
  out.set(json, 4);
  out.set(bytes, 4 + json.length);
  return out;
};

const post = (url: string, init: { headers?: Record<string, string>; body: string }) =>
  Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient;
    const response = yield* http.execute(
      HttpClientRequest.post(url).pipe(
        HttpClientRequest.setHeaders(init.headers ?? {}),
        HttpClientRequest.bodyText(init.body, init.headers?.["content-type"]),
      ),
    );
    return { status: response.status, text: yield* response.text };
  }).pipe(Effect.orDie);

describe("RelayHookIngress", () => {
  it("derives the ingress key the relay derives (infra/k3-relay/src/hooks.test.ts)", () => {
    expect(hookIngressKey(new Uint8Array(32).fill(1), new Uint8Array(16).fill(2))).toBe(
      "xdqzofrdqz7vas3w2jqzrmg5q3fhma33",
    );
  });

  it("reads the relay's frame and refuses anything else", () => {
    const header = {
      v: 1,
      method: "POST",
      rawHookId: "task%2D1",
      rawToken: "tok",
      query: "a=1",
      headers: { "X-Hub-Signature-256": "sha256=1" },
      receivedAt: "2026-11-29T00:00:00.000Z",
    };
    const request = decodeHookRequest(frame(header, "{}"));
    expect(request).toMatchObject({
      hookId: "task-1",
      token: "tok",
      method: "POST",
      query: "a=1",
      headers: { "x-hub-signature-256": "sha256=1" },
    });
    expect(new TextDecoder().decode(request?.body)).toBe("{}");
    expect(decodeHookRequest(frame({ ...header, v: 2 }, ""))).toBeNull();
    expect(decodeHookRequest(frame({ ...header, method: "DELETE" }, ""))).toBeNull();
    expect(decodeHookRequest(frame({ ...header, rawHookId: "%E0%A4%A" }, ""))).toBeNull();
    expect(decodeHookRequest(new Uint8Array([0, 0, 1, 0]))).toBeNull();

    const reply = encodeHookReply({
      status: 202,
      body: { deliveryId: "d", padding: "x".repeat(5000) },
      outcome: "accepted",
    });
    const length = new DataView(reply.buffer).getUint32(0, false);
    expect(JSON.parse(new TextDecoder().decode(reply.subarray(4, 4 + length)))).toEqual({
      status: 202,
      outcome: "accepted",
      contentType: "application/json",
    });
    expect(new TextDecoder().decode(reply.subarray(4 + length))).toBe("{}");
  });

  it.live("delivers a request through the relay, and answers 503 once the user turns it off", () =>
    Effect.gen(function* () {
      const { url } = yield* startRelayWith({ hookIngress: true });
      const delivered: Array<WebhookDeliveryRequest> = [];
      yield* Effect.gen(function* () {
        const open = yield* awaitState((state) => state.hookIngress.status === "open");
        const baseUrl = open.hookIngress.baseUrl;
        assert.isNotNull(baseUrl);
        expect(baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/h\/[a-z2-7]{32}$/u);

        const answer = yield* post(`${baseUrl}/task%2D1/tok-abc?ref=main`, {
          headers: { "content-type": "application/json", "x-hub-signature-256": "sha256=1" },
          body: '{"action":"opened"}',
        });
        expect(answer).toEqual({ status: 202, text: '{"deliveryId":"d-1"}' });
        expect(delivered).toHaveLength(1);
        expect(delivered[0]).toMatchObject({
          hookId: "task-1",
          token: "tok-abc",
          method: "POST",
          query: "ref=main",
        });
        expect(delivered[0]?.headers["x-hub-signature-256"]).toBe("sha256=1");
        expect(new TextDecoder().decode(delivered[0]?.body)).toBe('{"action":"opened"}');

        const settings = yield* ServerSettings.ServerSettingsService;
        yield* settings.updateSettings({ relay: { webhooks: false } });
        const off = yield* awaitState((state) => state.hookIngress.status === "off");
        expect(off.status).toBe("connected");
        expect((yield* post(`${baseUrl}/task%2D1/tok-abc`, { body: "{}" })).status).toBe(503);
        expect(delivered).toHaveLength(1);
      }).pipe(
        Effect.provide(
          layerHost({
            relayUrl: url,
            webhooks: true,
            deliverWebhook: (request) =>
              Effect.sync(() => {
                delivered.push(request);
                return { status: 202, body: { deliveryId: "d-1" }, outcome: "accepted" };
              }),
          }),
        ),
      );
    }),
  );

  it.live("keeps the control connection when the relay has no ingress", () =>
    Effect.gen(function* () {
      const { url } = yield* startRelayWith({});
      yield* Effect.gen(function* () {
        const state = yield* awaitState((next) => next.hookIngress.status === "unsupported");
        expect(state.hookIngress.baseUrl).toBeNull();
        expect(state.status).toBe("connected");
      }).pipe(Effect.provide(layerHost({ relayUrl: url, webhooks: true })));
    }),
  );

  it.live("never opens the ingress under private-e2ee-only, and closes it on the switch", () =>
    Effect.gen(function* () {
      const { url } = yield* startRelayWith({ hookIngress: true });
      const delivered: Array<WebhookDeliveryRequest> = [];
      yield* Effect.gen(function* () {
        const initial = yield* awaitState(
          (next) => next.status === "connected" && next.hookIngress.status === "transport-policy",
        );
        expect(initial.hookIngress.baseUrl).toBeNull();

        const settings = yield* ServerSettings.ServerSettingsService;
        yield* settings.updateSettings({ remoteTransportPolicy: "any" });
        const open = yield* awaitState((next) => next.hookIngress.status === "open");
        const baseUrl = open.hookIngress.baseUrl;
        assert.isNotNull(baseUrl);

        yield* settings.updateSettings({ remoteTransportPolicy: "private-e2ee-only" });
        const closed = yield* awaitState(
          (next) => next.status === "connected" && next.hookIngress.status === "transport-policy",
        );
        expect(closed.hookIngress.baseUrl).toBeNull();
        expect((yield* post(`${baseUrl}/task/tok`, { body: "{}" })).status).toBe(503);
        expect(delivered).toHaveLength(0);
      }).pipe(
        Effect.provide(
          layerHost({
            relayUrl: url,
            webhooks: true,
            remoteTransportPolicy: "private-e2ee-only",
            deliverWebhook: (request) =>
              Effect.sync(() => {
                delivered.push(request);
                return { status: 202, body: {}, outcome: "accepted" };
              }),
          }),
        ),
      );
    }),
  );

  it.effect("stops waiting for a relay that does not answer the support check", () =>
    Effect.gen(function* () {
      const check = yield* relaySupportsHooks({
        http: "https://relay.invalid",
        ws: "wss://relay.invalid",
      }).pipe(
        Effect.provideService(
          HttpClient.HttpClient,
          HttpClient.make(() => Effect.never),
        ),
        Effect.forkChild,
      );
      yield* TestClock.adjust("10 seconds");
      expect(yield* Fiber.join(check)).toBeUndefined();
    }),
  );
});
