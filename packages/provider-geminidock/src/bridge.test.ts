import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Layer from "effect/Layer";
import { it, expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Runtime from "@t3tools/provider-acp/server/AcpSessionRuntime";
import { prepareRuntime } from "./runtime.ts";
import { setupStep } from "./setup.ts";
import { bridge } from "./bridge.ts";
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
import json,os
def handle_request(request):
    args = request["params"]["arguments"]
    assert request["params"]["name"] == "dispatch"
    assert args["dir"] == os.getcwd()
    assert os.path.isfile("gemini-ax-helper")
    assert os.path.samefile(os.environ["GEMINI_APP_RUN_BIN"], "gemini-app-run")
    assert os.environ["GEMINI_APP_RUN_ALLOW_OPEN_PANEL"] == "0"
    text = args["brief_text"]
    if text == "fail":
        return dict(result=dict(isError=True, content=[dict(text="no available slot")]))
    result = dict(status="done",result=text+"\nDONE\n")
    return dict(result=dict(content=[dict(text=json.dumps(result))]))
`,
      );
      const c = yield* Layer.build(
        Runtime.layer({
          cwd,
          clientInfo: { name: "K3", version: "1" },
          spawn: { command: "python3", args: ["-I", "-u", "-c", bridge, cwd], cwd },
        }),
      );
      const runtime = yield* Effect.service(Runtime.AcpSessionRuntime).pipe(Effect.provide(c));
      let answer = "";
      yield* runtime.handleSessionUpdate((n) =>
        Effect.sync(() => {
          answer += JSON.stringify(n);
        }),
      );
      yield* runtime.start();
      const send = (text: string) => runtime.prompt({ prompt: [{ type: "text", text }] });
      expect((yield* send("first")).stopReason).toBe("end_turn");
      expect(answer).toContain("first");
      expect(answer).not.toContain("DONE");
      answer = "";
      yield* send("second");
      expect(answer).toContain("first");
      expect(answer).toContain("second");
      yield* runtime.newSession();
      answer = "";
      yield* send("third");
      expect(answer).not.toContain("first");
      expect(answer).toContain("third");
      yield* runtime.newSession();
      const failure = yield* Effect.flip(send("fail"));
      expect(failure.message).toContain("no available slot");
    }),
  );
});

it.effect("guides setup without exposing account or folder names", () =>
  Effect.gen(function* () {
    const report = {
      ok: true,
      trusted: true,
      password_required: false,
      gemini_running: true,
      connected_folders: ["/private/project"],
    };
    const step = (overrides: Partial<typeof report>) =>
      setupStep(JSON.stringify({ ...report, ...overrides }));
    expect(yield* step({ password_required: true, trusted: false })).toBe("locked");
    expect(yield* step({ ok: false, trusted: false })).toBe("accessibility");
    expect(yield* step({ connected_folders: [], gemini_running: false })).toBe("open");
    expect(yield* step({ connected_folders: [] })).toBe("folder");
    expect(yield* step({ gemini_running: false })).toBe("ready");
    expect(yield* step({ ok: false })).toBe("error");
    expect(yield* Effect.isFailure(setupStep("{}"))).toBe(true);
  }),
);
