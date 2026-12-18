import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { runEnd } from "./adapter.ts";
import { makeCli, diagnostic } from "./cli.ts";
import { OpenDesignDriver } from "./server.ts";

it("連続タスクの途中の成功を確定せず、中止先を次の実行に切り替える", () => {
  const first = runEnd("r1", {
    status: "succeeded",
    strategyTask: { terminal: false, activeRunId: "r2" },
  });
  expect(first).toEqual({ run: "r2", status: undefined });
  const second = runEnd(first.run, {
    status: "succeeded",
    strategyTask: { terminal: false, activeRunId: "r2", nextRunId: "r3" },
  });
  expect(second).toEqual({ run: "r3", status: undefined });
  expect(runEnd(second.run, { status: "failed", strategyTask: { terminal: true } }).status).toBe(
    "failed",
  );
  expect(
    runEnd("r1", {
      status: "succeeded",
      strategyTask: { terminal: false, activeRunId: "x & echo" },
    }),
  ).toEqual({ run: "r1", status: undefined });
});

it("個別の実行が成功してもタスク全体の停止と中止を優先する", () => {
  for (const outcome of ["blocked", "canceled"]) {
    expect(
      runEnd("r1", { status: "succeeded", strategyTask: { terminal: true, outcome } }).status,
    ).toBe(outcome);
  }
});

it("診断には認証情報や本文を含めない", () => {
  expect(diagnostic("401 unauthorized token=secret")).toContain("認証");
  expect(diagnostic("insufficient_quota secret")).toContain("利用枠");
  expect(diagnostic("401 unauthorized token=secret")).not.toContain("secret");
  expect(diagnostic("unexpected secret")).toBeUndefined();
});

it.effect("開始応答が消失したとき同一依頼の実行だけを復元し、再送しない", () =>
  Effect.gen(function* () {
    let requestId = "";
    let starts = 0;
    const spawner = ChildProcessSpawner.make((command) =>
      Effect.sync(() => {
        if (!ChildProcess.isStandardCommand(command)) throw new Error("標準コマンドが必要です");
        const args = command.args.map(String);
        const start = args.includes("start");
        if (start) {
          starts++;
          requestId = args[args.indexOf("--client-request-id") + 1] ?? "";
        }
        const match = {
          id: "accepted",
          clientRequestId: requestId,
          projectId: "p1",
          conversationId: "c1",
        };
        const output = JSON.stringify({
          runs: [
            { ...match, id: "other", conversationId: "c2" },
            { ...match, id: "older", clientRequestId: "old" },
            match,
          ],
        });
        return ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(123),
          exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(start ? 1 : 0)),
          exitStatus: Effect.never,
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          unref: Effect.succeed(Effect.void),
          stdin: Sink.drain,
          stdout: start ? Stream.empty : Stream.make(new TextEncoder().encode(output)),
          stderr: Stream.empty,
          all: Stream.empty,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
        });
      }),
    );
    const cli = yield* makeCli(
      { ...OpenDesignDriver.defaultConfig(), binaryPath: process.execPath },
      {},
    ).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner));
    expect(yield* cli.start("p1:c1", "test", "run-1")).toBe("accepted");
    expect(starts).toBe(1);
    expect(requestId).toMatch(/^[a-f0-9]{64}$/);
  }).pipe(Effect.provide(NodeServices.layer)),
);
