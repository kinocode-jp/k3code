import { EnvironmentHttpApi } from "@t3tools/contracts";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as HttpTraceContext from "effect/http/HttpTraceContext";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import * as Metrics from "../observability/Metrics.ts";
import * as RelayDeliveryProof from "./RelayDeliveryProof.ts";
import * as WebhookDelivery from "./webhookDelivery.ts";

// The relay records this outcome header.
const WEBHOOK_OUTCOME_HEADER = "x-t3-hook-outcome";

const json = (
  status: number,
  body: Readonly<Record<string, string>>,
  outcome: string,
  headers?: Readonly<Record<string, string>>,
) =>
  HttpServerResponse.jsonUnsafe(body, {
    status,
    headers: { ...headers, [WEBHOOK_OUTCOME_HEADER]: outcome },
  });

export const layer = HttpApiBuilder.group(
  EnvironmentHttpApi,
  "webhooks",
  Effect.fnUntraced(function* (handlers) {
    const delivery = yield* WebhookDelivery.WebhookDelivery;
    const relayDeliveryProof = yield* RelayDeliveryProof.RelayDeliveryProof;
    /**
     * The endpoint is raw so the signature is checked over the exact body
     * bytes; the service checks the token and signature.
     */
    // Only verified relay deliveries join a trace; direct requests keep their existing context.
    const handler = Effect.fnUntraced(function* ({
      params,
      request,
    }: {
      readonly params: { readonly hookId: string; readonly token: string };
      readonly request: HttpServerRequest.HttpServerRequest;
    }) {
      const headers: Record<string, string> = {};
      for (const [name, value] of Object.entries(request.headers)) {
        // Webhook senders do not use cookies, so the request a task reads carries none.
        if (typeof value === "string" && name.toLowerCase() !== "cookie") {
          headers[name.toLowerCase()] = value;
        }
      }
      const queryIndex = request.url.indexOf("?");
      const query = queryIndex === -1 ? "" : request.url.slice(queryIndex + 1);
      if (request.method === "HEAD") {
        const answer = yield* delivery.deliver({
          hookId: params.hookId,
          token: params.token,
          method: request.method,
          query,
          headers,
          body: new Uint8Array(0),
        });
        return json(answer.status, answer.body, answer.outcome, answer.headers);
      }
      const contentLength = Number(request.headers["content-length"] ?? "0");
      if (
        !Number.isFinite(contentLength) ||
        contentLength > WebhookDelivery.WEBHOOK_MAX_BODY_BYTES
      ) {
        return json(413, { error: "body_too_large" }, "body_too_large");
      }
      // Chunked requests carry no content-length, so the reader itself is capped.
      const body = yield* request.arrayBuffer.pipe(
        Effect.map((buffer) => new Uint8Array(buffer)),
        Effect.provideService(
          HttpIncomingMessage.MaxBodySize,
          ByteSize.bytes(WebhookDelivery.WEBHOOK_MAX_BODY_BYTES),
        ),
        Effect.option,
      );
      const tooLarge = (error: string) =>
        Metrics.increment(Metrics.webhookDeliveriesTotal, {
          outcome: "body_too_large",
          source: request.headers["x-t3-relay-delivery-id"] ? "relay" : "direct",
        }).pipe(Effect.as(json(413, { error }, "body_too_large")));
      if (Option.isNone(body)) return yield* tooLarge("body_too_large_or_unreadable");
      if (body.value.byteLength > WebhookDelivery.WEBHOOK_MAX_BODY_BYTES) {
        return yield* tooLarge("body_too_large");
      }

      // The relay's delivery id and receive time count only with its signed
      // proof; the URL can also be called directly. The receive time matters
      // for requests the relay held while we were offline.
      const relay = yield* relayDeliveryProof.verify({ headers, hookId: params.hookId });
      // A relay delivery joins the relay's trace, and goes to the T3 Connect
      // tracer with it. Anyone else's traceparent is never trusted.
      const relayParent = Option.isSome(relay)
        ? Option.getOrUndefined(HttpTraceContext.fromHeaders(request.headers))
        : undefined;
      const answer = yield* delivery.deliver({
        hookId: params.hookId,
        token: params.token,
        method: request.method,
        query,
        headers,
        body: body.value,
        ...(Option.isSome(relay)
          ? { relayDeliveryId: relay.value.deliveryId, relayReceivedAt: relay.value.receivedAt }
          : {}),
        ...(relayParent ? { relayParent } : {}),
      });
      return json(answer.status, answer.body, answer.outcome, answer.headers);
    });
    return handlers
      .handleRaw("webhookPost", handler)
      .handleRaw("webhookPut", handler)
      .handleRaw("webhookPatch", handler)
      .handleRaw("webhookGet", handler);
  }),
);
