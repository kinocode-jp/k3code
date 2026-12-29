import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Layer from "effect/Layer";
import { it, expect } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Stream from "effect/Stream";
import * as Runtime from "@t3tools/provider-acp/server/AcpSessionRuntime";
import { prepareRuntime } from "./runtime.ts";
import { setupReport } from "./setup.ts";
import { bridge } from "./bridge.ts";
import { geminiDockPromptFailure } from "./failure.ts";
import { GeminiDockDriver } from "./server.ts";

it("requires opt-in", () => expect(GeminiDockDriver.defaultConfig().enabled).toBe(false));

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("GeminiDock ACP", (it) => {
  it.effect(
    "prepares a self-contained runtime in a fresh home without touching existing installs",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const home = yield* fs.makeTempDirectoryScoped({ prefix: "k3-dock-home-" });
        const root = yield* prepareRuntime(fs, home);
        for (const file of [
          "LICENSE",
          "mcp_server.py",
          "gemini-app-run",
          "run_status.py",
          "ax_helper.swift",
        ]) {
          expect(yield* fs.exists(root + "/" + file)).toBe(true);
        }
        expect(yield* fs.exists(home + "/.local")).toBe(false);
        const before = yield* fs.stat(root + "/ax_helper.swift");
        yield* prepareRuntime(fs, home);
        expect((yield* fs.stat(root + "/ax_helper.swift")).mtime).toEqual(before.mtime);
      }),
  );
  it.effect("keeps context within one session and removes the completion marker", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "k3-geminidock-" });
      yield* fs.writeFileString(
        cwd + "/gemini-app-run",
        String.raw`
import sys
from pathlib import Path
assert sys.argv[1:] == ["check"]
Path("gemini-ax-helper").touch()
`,
      );
      yield* fs.writeFileString(
        cwd + "/mcp_server.py",
        String.raw`
import json,os,subprocess,sys
long = None
polls = []
def reply(**fields):
    return dict(result=dict(content=[dict(text=json.dumps(fields))]))
def handle_request(request):
    global long
    args = request["params"]["arguments"]
    if request["params"]["name"] == "status":
        if args["task_id"] == "ask":
            polls.append(1)
            waiting = dict(needs_attention=True,attention_text="Use a remote computer?\nDon't allow / Allow once") if len(polls) < 5 else dict()
            return reply(status="running" if waiting else "done",task_id="ask",result="ok\nDONE\n",**waiting)
        if args["task_id"] == "steps":
            polls.append(1)
            return reply(status="running" if len(polls) == 1 else "done",task_id="steps",result="alpha\nbeta\nDONE\n")
        running = long.poll() is None
        return reply(status="running" if running else "cancelled",task_id="t",pid=long.pid,conv_id="c",result="one\ntwo\nhalf")
    assert request["params"]["name"] == "dispatch"
    assert args["dir"] == os.getcwd()
    assert os.path.isfile("gemini-ax-helper")
    assert os.path.samefile(os.environ["GEMINI_APP_RUN_BIN"], "gemini-app-run")
    assert os.environ["GEMINI_APP_RUN_ALLOW_OPEN_PANEL"] == "0"
    text = args["brief_text"]
    if text.endswith("long"):
        long = subprocess.Popen([getattr(sys, "_base_executable", sys.executable), "-c", "import time; time.sleep(60)"], stdout=subprocess.DEVNULL)
        return reply(status="running",task_id="t",pid=long.pid)
    if text.endswith("ask"):
        return reply(status="running",task_id="ask")
    if text.endswith("steps"):
        return reply(status="running",task_id="steps")
    if text == "fail":
        return dict(result=dict(isError=True, content=[dict(text="no available slot")]))
    if text == "stop":
        return dict(result=dict(content=[dict(text=json.dumps(dict(status="failed",exit_code=17,error="wait")))]))
    result = dict(status="done",result=text+"\nmodel="+args.get("model","app")+"\nDONE\n")
    return dict(result=dict(content=[dict(text=json.dumps(result))]))
`,
      );
      const c = yield* Layer.build(
        Runtime.layer({
          cwd,
          clientInfo: { name: "K3", version: "1" },
          cancelBehavior: "wait-for-prompt",
          spawn: { command: "python3", args: ["-I", "-u", "-c", bridge, cwd], cwd },
        }),
      );
      const runtime = yield* Effect.service(Runtime.AcpSessionRuntime).pipe(Effect.provide(c));
      let answer = "";
      const progress = yield* Deferred.make<void>();
      yield* runtime.handleSessionUpdate((n) =>
        Effect.sync(() => {
          answer += JSON.stringify(n);
          return answer.includes("two");
        }).pipe(
          Effect.flatMap((seen) => (seen ? Deferred.succeed(progress, undefined) : Effect.void)),
        ),
      );
      yield* runtime.getEvents().pipe(
        Stream.runForEach((event) =>
          event._tag === "EventStreamBarrier"
            ? Deferred.succeed(event.acknowledge, undefined)
            : Effect.void,
        ),
        Effect.forkScoped,
      );
      yield* runtime.start();
      const send = (text: string) => runtime.prompt({ prompt: [{ type: "text", text }] });
      expect((yield* send("first")).stopReason).toBe("end_turn");
      expect(answer).toContain("first");
      expect(answer).toContain("model=app");
      expect(answer).not.toContain("DONE");
      yield* runtime.setSessionModel("Neon");
      answer = "";
      yield* send("second");
      expect(answer).toContain("first");
      expect(answer).toContain("second");
      expect(answer).toContain("model=Neon");
      answer = "";
      const long = yield* Effect.forkChild(send("long"));
      yield* Deferred.await(progress);
      expect(answer).toContain("two");
      expect(answer).not.toContain("half");
      yield* runtime.cancel;
      expect((yield* Fiber.join(long)).stopReason).toBe("cancelled");
      expect(answer).toContain("Could not confirm that Gemini stopped.");
      expect(yield* fs.readFileString(cwd + "/.gemini-task/.gitignore")).toBe("*\n");
      yield* runtime.newSession();
      answer = "";
      yield* send("third");
      expect(answer).not.toContain("first");
      expect(answer).toContain("third");
      answer = "";
      yield* send("steps");
      expect(answer.split("beta")).toHaveLength(2);
      expect(answer).not.toContain("DONE");
      answer = "";
      yield* send("ask");
      expect(answer.split("waiting for your confirmation")).toHaveLength(2);
      expect(answer).toContain("Allow once");
      yield* runtime.newSession();
      const failure = yield* Effect.flip(send("fail"));
      expect(failure.message).toContain("no available slot");
      expect(geminiDockPromptFailure(failure)?.message).toBe("no available slot");
      const stopped = yield* Effect.flip(send("stop"));
      expect(geminiDockPromptFailure(stopped)?.message).toContain("waiting for your confirmation");
    }),
  );
});

it.effect("guides setup and lists folders without exposing the account", () =>
  Effect.gen(function* () {
    const report = {
      ok: true,
      trusted: true,
      password_required: false,
      gemini_running: true,
      connected_folders: ["/private/project"],
      active_account: "person@example.com",
    };
    const step = (overrides: Partial<typeof report>) =>
      setupReport(JSON.stringify({ ...report, ...overrides })).pipe(
        Effect.map((result) => result.step),
      );
    expect(yield* setupReport(JSON.stringify(report))).toEqual({
      step: "ready",
      folders: ["/private/project"],
    });
    expect(yield* step({ password_required: true, trusted: false })).toBe("locked");
    expect(yield* step({ ok: false, trusted: false })).toBe("accessibility");
    expect(yield* step({ connected_folders: [], gemini_running: false })).toBe("open");
    expect(yield* step({ connected_folders: [] })).toBe("folder");
    expect(yield* step({ gemini_running: false })).toBe("ready");
    expect(yield* step({ ok: false })).toBe("error");
    expect(yield* Effect.isFailure(setupReport("{}"))).toBe(true);
  }),
);
