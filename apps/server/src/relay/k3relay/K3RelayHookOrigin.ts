import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

/**
 * K3 Relay の Webhook の入口（`https://<relay>/h/<ingressKey>`）。`RelayConnector` が書き、
 * `ScheduledTaskService` の公開 URL の組み立てが読む。両者が互いの層に依存しないよう、
 * 値だけをここに置く。
 */
export class K3RelayHookOrigin extends Context.Service<
  K3RelayHookOrigin,
  {
    readonly baseUrl: Effect.Effect<string | null>;
    /** 変わるたびに 1 回（いまの値は出さない）。タスクの一覧を出し直すのに使う。 */
    readonly changes: Stream.Stream<string | null>;
    readonly set: (baseUrl: string | null) => Effect.Effect<void>;
  }
>()("t3/relay/k3relay/K3RelayHookOrigin") {}

export const layer = Layer.effect(
  K3RelayHookOrigin,
  Effect.gen(function* () {
    const ref = yield* SubscriptionRef.make<string | null>(null);
    const set = Effect.fn("K3RelayHookOrigin.set")(function* (baseUrl: string | null) {
      yield* SubscriptionRef.set(ref, baseUrl);
    });
    return K3RelayHookOrigin.of({
      baseUrl: SubscriptionRef.get(ref),
      changes: SubscriptionRef.changes(ref).pipe(Stream.changes, Stream.drop(1)),
      set,
    });
  }),
);
