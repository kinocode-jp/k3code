import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import {
  checkK3RelayNotificationSync,
  forgetK3RelayNotificationSync,
  rememberK3RelayNotificationSync,
  resyncK3RelayNotifications,
} from "./notify.ts";

describe("接続ごとの通知の同期", () => {
  it.effect("同じ接続の同期は直列にし、手放した接続は同期し直さない", () =>
    Effect.gen(function* () {
      const log: string[] = [];
      const release = yield* Deferred.make<void>();
      const first = yield* rememberK3RelayNotificationSync(
        "connection-a",
        Effect.sync(() => void log.push("first:start")).pipe(
          Effect.andThen(Deferred.await(release)),
          Effect.andThen(Effect.sync(() => void log.push("first:end"))),
        ),
      );
      const running = yield* Effect.forkChild(first);
      yield* Effect.yieldNow;
      yield* rememberK3RelayNotificationSync(
        "connection-a",
        Effect.sync(() => void log.push("second")),
      ).pipe(Effect.asVoid);
      const resync = yield* Effect.forkChild(resyncK3RelayNotifications);
      yield* Effect.yieldNow;
      // 前の同期が終わるまで、次は始まらない。
      assert.deepStrictEqual(log, ["first:start"]);
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(running);
      yield* Fiber.join(resync);
      assert.deepStrictEqual(log, ["first:start", "first:end", "second"]);

      forgetK3RelayNotificationSync("connection-a");
      yield* resyncK3RelayNotifications;
      assert.deepStrictEqual(log, ["first:start", "first:end", "second"]);
    }),
  );
});

it.effect("通知同期で未接続、一部失敗、成功を区別する", () =>
  Effect.gen(function* () {
    assert.strictEqual(yield* checkK3RelayNotificationSync, "offline");
    yield* rememberK3RelayNotificationSync("ok", Effect.void).pipe(Effect.asVoid);
    yield* rememberK3RelayNotificationSync("bad", Effect.succeed(false)).pipe(Effect.asVoid);
    assert.strictEqual(yield* checkK3RelayNotificationSync, "failed");
    forgetK3RelayNotificationSync("bad");
    assert.strictEqual(yield* checkK3RelayNotificationSync, "ok");
    forgetK3RelayNotificationSync("ok");
  }),
);
