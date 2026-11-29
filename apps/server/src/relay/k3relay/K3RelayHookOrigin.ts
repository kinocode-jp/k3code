import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import type * as Scope from "effect/Scope";

/**
 * K3 Relay の Webhook の入口（`https://<relay>/h/<ingressKey>`）。`RelayConnector` が書き、
 * `ScheduledTaskService` の公開 URL の組み立てが読む。両者が互いの層に依存しないよう、
 * 値だけをここに置く。
 */
export class K3RelayHookOrigin extends Context.Service<
  K3RelayHookOrigin,
  {
    readonly baseUrl: Effect.Effect<string | null>;
    /** 変わるたびに 1 回（いまの値は出さない）。読む前に購読して、変化を取りこぼさない。 */
    readonly subscribe: Effect.Effect<PubSub.Subscription<string | null>, never, Scope.Scope>;
    readonly set: (baseUrl: string | null) => Effect.Effect<void>;
  }
>()("t3/relay/k3relay/K3RelayHookOrigin") {}

export const make = Effect.gen(function* () {
  const ref = yield* Ref.make<string | null>(null);
  const changes = yield* PubSub.unbounded<string | null>();
  const set = Effect.fn("K3RelayHookOrigin.set")(function* (baseUrl: string | null) {
    const previous = yield* Ref.getAndSet(ref, baseUrl);
    if (previous !== baseUrl) yield* PubSub.publish(changes, baseUrl);
  });
  return K3RelayHookOrigin.of({
    baseUrl: Ref.get(ref),
    subscribe: PubSub.subscribe(changes),
    set,
  });
});

export const layer = Layer.effect(K3RelayHookOrigin, make);
