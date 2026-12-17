import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type * as Tracer from "effect/Tracer";
import { withRelayClientTracing } from "@t3tools/shared/relayTracing";

import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as Workflows from "../workflows/Workflows.ts";
import * as ScheduledTaskService from "./ScheduledTaskService.ts";

/** リレーも同じ上限を守る。 */
export const WEBHOOK_MAX_BODY_BYTES = 1024 * 1024;

export interface WebhookDeliveryRequest {
  readonly hookId: string;
  readonly token: string;
  readonly method: string;
  readonly query: string;
  /** 小文字の名前。 */
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
  /** T3 Connect の署名つきの証明が通ったときだけ。 */
  readonly relayDeliveryId?: string;
  readonly relayReceivedAt?: string;
  readonly relayParent?: Tracer.ExternalSpan;
}

/** 送り手への返事。`outcome` は送り手には見せず、リレーが件数を数えるのに使う。 */
export interface WebhookDeliveryReply {
  readonly status: number;
  readonly body: Readonly<Record<string, string>>;
  readonly outcome: string;
  readonly headers?: Readonly<Record<string, string>>;
}

const reply = (
  status: number,
  body: Record<string, string>,
  outcome: string,
  headers?: Record<string, string>,
): WebhookDeliveryReply => ({ status, body, outcome, ...(headers ? { headers } : {}) });

/**
 * Webhook の 1 回の配達。HTTP の受け口（`webhookRoute.ts`）と、K3 Relay からの配達
 * （`RelayHookIngress.ts`）が、ルーターを通さずに同じものを呼ぶ。トークンと署名の検査は
 * `ScheduledTaskService` と `Workflows` が行う。
 */
export class WebhookDelivery extends Context.Service<
  WebhookDelivery,
  { readonly deliver: (request: WebhookDeliveryRequest) => Effect.Effect<WebhookDeliveryReply> }
>()("t3/scheduledTasks/webhookDelivery") {}

export const make = Effect.fnUntraced(function* ({
  scheduledTasks,
  workflows,
}: {
  readonly scheduledTasks: Pick<
    ScheduledTaskService.ScheduledTaskService["Service"],
    "triggerWebhook"
  >;
  readonly workflows: Pick<Workflows.Workflows["Service"], "deliver">;
}) {
  const managedPolicy = yield* ManagedPolicy.ManagedPolicy;

  const deliver = Effect.fn("WebhookDelivery.deliver")(function* (request: WebhookDeliveryRequest) {
    // ルーターは HEAD を GET の経路で受ける。リンクの確認は HEAD で来る。
    if (request.method === "HEAD") {
      return reply(405, { error: "method_not_allowed" }, "method_not_allowed", {
        allow: "GET, POST, PUT, PATCH",
      });
    }
    if (request.body.byteLength > WEBHOOK_MAX_BODY_BYTES) {
      return reply(413, { error: "body_too_large" }, "body_too_large");
    }
    const bodyText = new TextDecoder().decode(request.body);
    if (request.hookId.startsWith(Workflows.HOOK_PREFIX)) {
      if (ManagedPolicy.deniedBy(managedPolicy, "webhookTasks") !== undefined) {
        return reply(403, { error: "blocked_by_policy" }, "blocked_by_policy");
      }
      // 実行を保存してから返す。返事が届かなかった送り手は、もう一度送ってよい。
      const started = yield* workflows
        .deliver({
          hookId: request.hookId,
          token: request.token,
          request: {
            method: request.method,
            headers: request.headers,
            query: request.query,
            body: bodyText,
          },
          ...(request.relayDeliveryId ? { deliveryId: `relay:${request.relayDeliveryId}` } : {}),
        })
        .pipe(Effect.result);
      if (Result.isFailure(started)) {
        if (started.failure._tag === "WorkflowInputError") {
          return reply(
            400,
            { error: "invalid_request", problem: started.failure.problem },
            "invalid",
          );
        }
        if (started.failure._tag === "WorkflowHookBusyError") {
          return reply(429, { error: "rate_limited" }, "rate_limited", { "retry-after": "60" });
        }
        yield* Effect.logWarning("Workflow hook delivery failed", { hookId: request.hookId });
        return reply(500, { error: "internal_error" }, "error");
      }
      return Option.isNone(started.success)
        ? reply(404, { error: "hook_not_found" }, "not_found")
        : reply(202, { runId: started.success.value.runId }, "accepted");
    }
    const relayParent = request.relayParent;
    const result = yield* scheduledTasks
      .triggerWebhook({
        hookId: request.hookId,
        token: request.token,
        method: request.method,
        path: `${ScheduledTaskService.WEBHOOK_ROUTE_PREFIX}/${encodeURIComponent(request.hookId)}`,
        query: request.query,
        headers: request.headers,
        body: request.body,
        bodyText,
        ...(request.relayDeliveryId ? { relayDeliveryId: request.relayDeliveryId } : {}),
        ...(request.relayReceivedAt ? { receivedAt: request.relayReceivedAt } : {}),
      })
      .pipe(
        relayParent !== undefined
          ? (effect) => effect.pipe(Effect.withParentSpan(relayParent), withRelayClientTracing)
          : (effect) => effect,
        Effect.catchCause((cause) =>
          Effect.logWarning("Webhook delivery failed").pipe(
            Effect.annotateLogs({ hookId: request.hookId }),
            Effect.andThen(Effect.logDebug("Webhook delivery failure cause", { cause })),
            Effect.as({ _tag: "error" as const }),
          ),
        ),
      );

    switch (result._tag) {
      case "accepted":
        return reply(202, { deliveryId: result.deliveryId }, result.outcome);
      case "not_found":
        return reply(404, { error: "hook_not_found" }, "not_found");
      case "rejected_signature":
        return reply(401, { error: "invalid_signature" }, "rejected_signature");
      case "disabled":
        return reply(409, { error: "hook_disabled" }, "disabled");
      case "blocked_by_policy":
        return reply(403, { error: "blocked_by_policy" }, "blocked_by_policy");
      case "rate_limited":
        return reply(429, { error: result.outcome }, result.outcome);
      case "expired":
        return reply(410, { error: "delivery_too_old" }, "expired");
      case "error":
        return reply(500, { error: "internal_error" }, "error");
    }
  });

  return WebhookDelivery.of({ deliver });
});

export const layer = Layer.effect(
  WebhookDelivery,
  Effect.gen(function* () {
    return yield* make({
      scheduledTasks: yield* ScheduledTaskService.ScheduledTaskService,
      workflows: yield* Workflows.Workflows,
    });
  }),
);
