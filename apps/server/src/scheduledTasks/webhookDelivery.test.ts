import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as Workflows from "../workflows/Workflows.ts";
import type { WebhookTriggerRequest } from "./ScheduledTaskService.ts";
import * as WebhookDelivery from "./webhookDelivery.ts";

const request = (overrides: Partial<WebhookDelivery.WebhookDeliveryRequest> = {}) => ({
  hookId: "task-1",
  token: "tok",
  method: "POST",
  query: "a=1",
  headers: { "x-hub-signature-256": "sha256=1" },
  body: new TextEncoder().encode("{}"),
  ...overrides,
});

describe("WebhookDelivery", () => {
  it.effect("answers a relayed delivery the same way the HTTP route does", () =>
    Effect.gen(function* () {
      const triggered: Array<WebhookTriggerRequest> = [];
      const delivery = yield* WebhookDelivery.make({
        scheduledTasks: {
          triggerWebhook: (request) =>
            Effect.sync(() => {
              triggered.push(request);
              return { _tag: "rejected_signature" as const };
            }),
        },
        workflows: { deliver: () => Effect.succeedNone },
      });
      // K3 Relay からの配達はルーターを通らないので、本文の上限と HEAD はここで守る。
      expect(
        yield* delivery.deliver(
          request({ body: new Uint8Array(WebhookDelivery.WEBHOOK_MAX_BODY_BYTES + 1) }),
        ),
      ).toMatchObject({ status: 413, outcome: "body_too_large" });
      expect(yield* delivery.deliver(request({ method: "HEAD" }))).toMatchObject({
        status: 405,
        headers: { allow: "GET, POST, PUT, PATCH" },
      });
      expect(triggered).toHaveLength(0);

      expect(yield* delivery.deliver(request())).toEqual({
        status: 401,
        body: { error: "invalid_signature" },
        outcome: "rejected_signature",
      });
      expect(triggered[0]).toMatchObject({
        hookId: "task-1",
        token: "tok",
        query: "a=1",
        path: "/api/hooks/task-1",
        bodyText: "{}",
      });
      expect(triggered[0]?.relayDeliveryId).toBeUndefined();

      expect(yield* delivery.deliver(request({ hookId: `${Workflows.HOOK_PREFIX}x` }))).toEqual({
        status: 404,
        body: { error: "hook_not_found" },
        outcome: "not_found",
      });
    }).pipe(Effect.provide(ManagedPolicy.layerTest())),
  );
});
