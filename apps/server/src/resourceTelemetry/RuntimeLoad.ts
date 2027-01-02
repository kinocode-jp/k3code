import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import type { HostPressureLevel } from "@t3tools/contracts";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Semaphore from "effect/Semaphore";

/** CPU とメモリの厳しい方を返す。`"memory"` を渡すとメモリだけを見る。 */
type ReadLoad = (resource?: "memory") => HostPressureLevel;

export const RuntimeLoad = Context.Reference<ReadLoad>("t3/resourceTelemetry/RuntimeLoad", {
  defaultValue: () => () => "none",
});

type Admission = <A, E, R>(work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;

/** プロバイダーのプロセス起動が共有する枠。更新待ちの前に取ると、更新と互いを待ち続ける。 */
export const StartupAdmission = Context.Reference<Admission>(
  "t3/resourceTelemetry/StartupAdmission",
  { defaultValue: () => (work) => work },
);

const GiB = 1024 ** 3;

// 物理メモリが空いていても Windows のコミット上限に達すると新規割り当ては失敗する。
// 単体実行ファイルでも既存の koffi を読めるようにし、利用できない環境では OS 標準の計測に戻す。
function windowsCommitReader() {
  try {
    const koffi = NodeModule.createRequire(import.meta.url)("koffi") as typeof import("koffi");
    const status = koffi.struct({
      dwLength: "uint32",
      dwMemoryLoad: "uint32",
      ullTotalPhys: "uint64",
      ullAvailPhys: "uint64",
      ullTotalPageFile: "uint64",
      ullAvailPageFile: "uint64",
      ullTotalVirtual: "uint64",
      ullAvailVirtual: "uint64",
      ullAvailExtendedVirtual: "uint64",
    });
    const query = koffi
      .load("kernel32.dll")
      .func("__stdcall", "GlobalMemoryStatusEx", "int", [koffi.inout(koffi.pointer(status))]);
    const data = { dwLength: koffi.sizeof(status), ullAvailPageFile: 0 };
    return () => {
      try {
        return query(data) === 1 ? Number(data.ullAvailPageFile) : undefined;
      } catch {
        return undefined;
      }
    };
  } catch {
    return undefined;
  }
}

function sampleHost() {
  let idle = 0;
  let total = 0;
  const cpus = NodeOS.cpus();
  for (const { times } of cpus) {
    idle += times.idle;
    total += times.user + times.nice + times.sys + times.idle + times.irq;
  }
  return { idle, total, count: cpus.length, free: NodeOS.freemem(), memory: NodeOS.totalmem() };
}

// Windows の loadavg は常に 0。全接続で CPU 時間の差分を共有し、アイドル時は計測しない。
export function makeLoadReader(
  platform: NodeJS.Platform,
  sample = sampleHost,
  now = () => performance.now(),
  readCommit = platform === "win32" ? windowsCommitReader() : undefined,
): ReadLoad {
  let previous: ReturnType<typeof sampleHost> | undefined;
  let sampledAt = -Infinity;
  let cpu: HostPressureLevel = "none";
  let memory: HostPressureLevel = "none";
  const level = (resource?: "memory") =>
    resource === "memory" || memory === "severe" || cpu === "none" ? memory : cpu;
  return (resource) => {
    const at = now();
    const elapsed = at - sampledAt;
    if (elapsed >= 0 && elapsed < 1000) return level(resource);
    sampledAt = at;
    const before = previous;
    let current: ReturnType<typeof sampleHost>;
    try {
      current = sample();
    } catch {
      previous = undefined;
      cpu = memory = "none";
      return "none";
    }
    previous = current;
    const idle =
      before &&
      elapsed >= 0 &&
      elapsed <= 10_000 &&
      before.count === current.count &&
      current.total > before.total &&
      current.idle >= before.idle
        ? (current.idle - before.idle) / (current.total - before.total)
        : 1;
    cpu =
      idle <= (cpu === "severe" ? 0.1 : 0.04)
        ? "severe"
        : idle <= (cpu === "none" ? 0.15 : 0.25)
          ? "elevated"
          : "none";
    // macOS の空きページ数には再利用できるキャッシュが含まれない。
    const free =
      platform === "darwin" ? Infinity : Math.min(current.free, readCommit?.() ?? Infinity);
    const low = Math.min(2 * GiB, current.memory * 0.06);
    const tight = Math.min(5 * GiB, current.memory * 0.12);
    memory =
      free <= low * (memory === "severe" ? 1.25 : 1)
        ? "severe"
        : free <= tight * (memory === "none" ? 1 : 1.2)
          ? "elevated"
          : "none";
    return level(resource);
  };
}

// 縮小時も取得済みの枠は返却まで保持する。先頭の処理が固まっても負荷の回復で行列が進むよう、
// 待っている間は処理の完了だけでなく時間でも負荷を見直す。
export function makeAdmission(
  read: ReadLoad,
  capacity: Readonly<Record<HostPressureLevel, number>>,
  /** 過ぎた処理は続けたまま枠だけ返す。応答しない処理が残りを止め続けないようにする。 */
  maxHold?: Duration.Input,
): Admission {
  const permits = Semaphore.makeUnsafe(capacity.none);
  let limit = capacity.none;
  let waiting = 0;
  const refresh = Effect.suspend(() => {
    const next = capacity[read()];
    if (limit === next) return Effect.void;
    limit = next;
    return permits.resize(next);
  });
  const watchLoad = refresh.pipe(Effect.uninterruptible, Effect.delay("1 second"), Effect.forever);
  return (work) =>
    Effect.uninterruptibleMask(
      Effect.fnUntraced(function* (restore) {
        yield* refresh;
        // 空きだけを見て取ると、続けて枠を使う処理が先に待つ処理を追い越し続ける。
        if (waiting > 0 || !(yield* permits.takeIfAvailable(1))) {
          waiting++;
          const watching = yield* Effect.forkChild(watchLoad);
          yield* restore(permits.take(1)).pipe(
            Effect.ensuring(
              Effect.suspend(() => {
                waiting--;
                return Fiber.interrupt(watching);
              }),
            ),
          );
        }
        let held = true;
        const giveBack = Effect.suspend(() => {
          if (!held) return Effect.void;
          held = false;
          return refresh.pipe(Effect.andThen(permits.release(1)), Effect.asVoid);
        });
        if (maxHold === undefined) return yield* restore(work).pipe(Effect.ensuring(giveBack));
        const expiry = yield* giveBack.pipe(
          Effect.uninterruptible,
          Effect.delay(maxHold),
          Effect.forkChild,
        );
        return yield* restore(work).pipe(
          Effect.ensuring(Fiber.interrupt(expiry).pipe(Effect.andThen(giveBack))),
        );
      }),
    );
}
