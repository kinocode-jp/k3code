import { assert, it } from "@effect/vitest";
import type { HostPressureLevel } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { makeAdmission, makeLoadReader } from "./RuntimeLoad.ts";

it("CPU 時間の差分を全接続で共有し、古い計測値や取得失敗で起動を制限し続けない", () => {
  let time = 0;
  let samples = 0;
  let idle = 0;
  let free = 8;
  let commitFree: number | undefined;
  const read = makeLoadReader(
    "win32",
    () => {
      samples++;
      if (free < 0) throw new Error("計測不能");
      return { count: 4, idle, total: time * 4, free: free * 1024 ** 3, memory: 32 * 1024 ** 3 };
    },
    () => time,
    () => commitFree,
  );
  const advance = (idleMs: number, elapsed = 1000) => {
    time += elapsed;
    idle += idleMs * 4;
    return read();
  };
  assert.equal(read(), "none");
  assert.equal(advance(30), "severe");
  for (let i = 0; i < 32; i++) assert.equal(read(), "severe");
  assert.equal(read("memory"), "none");
  assert.equal(samples, 2);
  assert.equal(advance(80), "severe");
  assert.equal(advance(200), "elevated");
  assert.equal(advance(300), "none");
  assert.equal(advance(0, 60_000), "none");
  commitFree = 1.25 * 1024 ** 3;
  assert.equal(advance(900), "severe");
  assert.equal(read("memory"), "severe");
  commitFree = undefined;
  assert.equal(advance(900), "none");
  free = 1;
  assert.equal(advance(900), "severe");
  free = -1;
  assert.equal(advance(0), "none");
  free = 8;
  assert.equal(advance(0), "none");
});

it.effect("32 件の起動待ちで枠を縮小しても実行中の処理を維持し、回復時は新着なしで再開する", () =>
  Effect.gen(function* () {
    let load: HostPressureLevel = "none";
    const admit = makeAdmission(() => load, { none: 6, elevated: 2, severe: 1 });
    const active = new Set<number>();
    const started = new Set<number>();
    const gates = yield* Effect.forEach(Array.from({ length: 32 }), () => Deferred.make<void>());
    const fibers = yield* Effect.forEach(gates, (gate, id) =>
      Effect.gen(function* () {
        started.add(id);
        active.add(id);
        yield* Deferred.await(gate);
        active.delete(id);
      }).pipe(admit, Effect.forkScoped),
    );
    const release = Effect.fnUntraced(function* (count: number) {
      for (const id of Array.from(active).slice(0, count))
        yield* Deferred.succeed(gates[id]!, undefined);
      yield* TestClock.adjust(0);
    });
    yield* TestClock.adjust(0);
    assert.equal(active.size, 6);
    load = "severe";
    yield* release(5);
    assert.equal(started.size, 6);
    assert.equal(active.size, 1);
    yield* release(1);
    assert.equal(started.size, 7);
    assert.equal(active.size, 1);
    load = "elevated";
    yield* release(1);
    assert.equal(active.size, 2);
    load = "none";
    yield* release(1);
    assert.equal(active.size, 6);
    for (const gate of gates) yield* Deferred.succeed(gate, undefined);
    for (const fiber of fibers) yield* Fiber.join(fiber);
    assert.equal(started.size, 32);
    assert.equal(active.size, 0);
  }),
);

it.effect("先頭の処理が終わらなくても、負荷が戻れば待っている処理を始める", () =>
  Effect.gen(function* () {
    let load: HostPressureLevel = "severe";
    const admit = makeAdmission(() => load, { none: 6, elevated: 2, severe: 1 });
    const started: Array<string> = [];
    yield* Effect.never.pipe(admit, Effect.forkScoped);
    yield* TestClock.adjust(0);
    for (const id of ["a", "b"])
      yield* Effect.sync(() => started.push(id)).pipe(admit, Effect.forkScoped);
    yield* TestClock.adjust("5 seconds");
    assert.deepEqual(started, []);
    load = "none";
    yield* TestClock.adjust("1 second");
    assert.deepEqual(started, ["a", "b"]);
  }),
);

it.effect("続けて枠を使う処理がいても、先に待つ処理を追い越さない", () =>
  Effect.gen(function* () {
    const admit = makeAdmission(() => "none", { none: 1, elevated: 1, severe: 1 });
    const order: Array<string> = [];
    const use = (id: string) =>
      Effect.yieldNow.pipe(Effect.andThen(Effect.sync(() => order.push(id))), admit);
    const busy = yield* use("busy").pipe(
      Effect.repeat({ times: 19 }),
      Effect.forkScoped({ startImmediately: true }),
    );
    yield* use("late");
    yield* Fiber.join(busy);
    assert.equal(order.length, 21);
    assert.isBelow(order.indexOf("late"), 3);
  }),
);

it.effect("保持の上限を過ぎた処理は、続けたまま枠を一度だけ返す", () =>
  Effect.gen(function* () {
    const admit = makeAdmission(() => "none", { none: 1, elevated: 1, severe: 1 }, "30 seconds");
    const active = new Set<string>();
    const hold = Effect.fnUntraced(function* (id: string) {
      const gate = yield* Deferred.make<void>();
      const fiber = yield* Effect.sync(() => active.add(id)).pipe(
        Effect.andThen(Deferred.await(gate)),
        Effect.ensuring(Effect.sync(() => active.delete(id))),
        admit,
        Effect.forkScoped,
      );
      return Deferred.succeed(gate, undefined).pipe(Effect.andThen(Fiber.join(fiber)));
    });
    const finishFirst = yield* hold("first");
    yield* TestClock.adjust(0);
    const finishSecond = yield* hold("second");
    yield* TestClock.adjust("29 seconds");
    assert.deepEqual([...active], ["first"]);
    yield* TestClock.adjust("1 second");
    assert.deepEqual([...active], ["first", "second"]);
    yield* finishFirst;
    const finishThird = yield* hold("third");
    yield* TestClock.adjust("1 second");
    assert.deepEqual([...active], ["second"]);
    yield* finishSecond;
    yield* finishThird;
  }),
);
