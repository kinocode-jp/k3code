import { describe, expect, it } from "@effect/vitest";
import { parseSkydiveShortcut } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as SkydiveService from "./SkydiveService.ts";
import { buildSkydiveShortcutAppleScript } from "./SkydiveShortcut.ts";

interface MockCommandCall {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly stdin?: string | undefined;
}

const INSTALLED_PATHS = new Set([
  "/Applications/ChatGPT.app",
  "/Applications/ChatGPT.app/Contents/Resources/Skydive.app",
]);

function makeTestLayer(options: {
  readonly platform?: NodeJS.Platform;
  readonly existingPaths?: ReadonlySet<string>;
  readonly shortcut?: string;
  readonly onRun?: (call: MockCommandCall) => {
    readonly code: number;
    readonly stdout?: string;
    readonly stderr?: string;
  };
}) {
  const calls: Array<MockCommandCall> = [];
  const existing = options.existingPaths ?? new Set<string>();
  const settingsLayer = ServerSettings.layerTest({
    skydiveShortcut: options.shortcut ?? "Control+Space",
  });
  const fsLayer = FileSystem.layerNoop({
    exists: (target) => Effect.succeed(existing.has(target)),
  });
  const runnerLayer = Layer.succeed(
    ProcessRunner.ProcessRunner,
    ProcessRunner.ProcessRunner.of({
      run: (input) => {
        const call: MockCommandCall = {
          command: input.command,
          args: input.args,
          stdin: input.stdin,
        };
        calls.push(call);
        const outcome = options.onRun?.(call) ?? { code: 0, stdout: "", stderr: "" };
        return Effect.succeed({
          code: outcome.code as never,
          stdout: outcome.stdout ?? "",
          stderr: outcome.stderr ?? "",
          timedOut: false,
          stdoutTruncated: false,
          stderrTruncated: false,
          stdoutInvalidUtf8: false,
          stderrInvalidUtf8: false,
        });
      },
    }),
  );

  const serviceLayer = SkydiveService.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        settingsLayer,
        fsLayer,
        runnerLayer,
        Path.layer,
        Layer.succeed(HostProcess.Platform, options.platform ?? "darwin"),
        Layer.succeed(HostProcess.HomeDirectory, "/Users/tester"),
      ),
    ),
  );

  return { serviceLayer, calls };
}

describe("SkydiveShortcut", () => {
  it("normalizes modifier aliases and builds safe AppleScript key codes", () => {
    const parsed = parseSkydiveShortcut("cmd + shift + ctrl + space");
    expect(parsed).toEqual({
      keyCode: 49,
      modifiers: ["control", "shift", "command"],
      normalized: "Control+Shift+Command+Space",
    });
    expect(buildSkydiveShortcutAppleScript(parsed!)).toBe(
      'tell application "System Events" to key code 49 using {control down, shift down, command down}',
    );
  });

  it("rejects shortcuts without modifiers, unknown keys, or shell/AppleScript injection", () => {
    expect(parseSkydiveShortcut("Space")).toBeNull();
    expect(parseSkydiveShortcut("Control+")).toBeNull();
    expect(parseSkydiveShortcut('Control+Space"; do shell script "id')).toBeNull();
    expect(parseSkydiveShortcut("Control+A+B")).toBeNull();
    expect(parseSkydiveShortcut("Control+constructor")).toBeNull();
    expect(parseSkydiveShortcut("Control+__proto__")).toBeNull();
    expect(parseSkydiveShortcut("Control+toString")).toBeNull();
  });
});

describe("SkydiveService", () => {
  it.effect("reports unsupported on non-macOS hosts", () => {
    const { serviceLayer } = makeTestLayer({ platform: "linux" });
    return Effect.gen(function* () {
      const skydive = yield* SkydiveService.SkydiveService;
      const state = yield* skydive.getState;
      expect(state.supported).toBe(false);
      expect(state.installed).toBe(false);

      const exit = yield* Effect.exit(skydive.launch({}));
      expect(Exit.isFailure(exit)).toBe(true);
    }).pipe(Effect.provide(serviceLayer));
  });

  it.effect("returns not_installed when ChatGPT lacks Skydive.app", () => {
    const { serviceLayer } = makeTestLayer({
      existingPaths: new Set(["/Applications/ChatGPT.app"]),
    });
    return Effect.gen(function* () {
      const skydive = yield* SkydiveService.SkydiveService;
      const state = yield* skydive.getState;
      expect(state.supported).toBe(true);
      expect(state.installed).toBe(false);
      expect(state.chatGptAppPath).toBe("/Applications/ChatGPT.app");

      const error = yield* Effect.flip(skydive.launch({}));
      expect(error.code).toBe("not_installed");
    }).pipe(Effect.provide(serviceLayer));
  });

  it.effect("returns invalid_shortcut when the configured shortcut cannot be parsed", () => {
    const { serviceLayer } = makeTestLayer({
      existingPaths: INSTALLED_PATHS,
      shortcut: "Space",
    });
    return Effect.gen(function* () {
      const skydive = yield* SkydiveService.SkydiveService;
      const error = yield* Effect.flip(skydive.launch({}));
      expect(error.code).toBe("invalid_shortcut");
    }).pipe(Effect.provide(serviceLayer));
  });

  it.effect("detects Skydive without spawning osascript and launches with clipboard prompt", () => {
    const { serviceLayer, calls } = makeTestLayer({
      existingPaths: INSTALLED_PATHS,
      shortcut: "Option+Space",
      onRun: (call) => {
        if (call.command === "plutil") return { code: 0, stdout: "26.1213.1002518\n" };
        if (call.command === "osascript" && call.args[1]?.includes("is running")) {
          return { code: 0, stdout: "true\n" };
        }
        return { code: 0, stdout: "" };
      },
    });
    return Effect.gen(function* () {
      const skydive = yield* SkydiveService.SkydiveService;
      const state = yield* skydive.getState;
      expect(state).toEqual({
        supported: true,
        installed: true,
        chatGptAppPath: "/Applications/ChatGPT.app",
        skydiveVersion: "26.1213.1002518",
        shortcut: "Option+Space",
        platform: "darwin",
      });
      expect(calls.some((call) => call.command === "osascript")).toBe(false);

      const launchResult = yield* skydive.launch({ prompt: "Open Safari and check docs" });
      expect(launchResult.launched).toBe(true);
      expect(launchResult.promptCopied).toBe(true);
      expect(launchResult.shortcut).toBe("Option+Space");

      expect(calls.find((call) => call.command === "pbcopy")?.stdin).toBe(
        "Open Safari and check docs",
      );
      expect(
        calls.find(
          (call) =>
            call.command === "osascript" &&
            call.args[1] === 'tell application "System Events" to key code 49 using {option down}',
        ),
      ).toBeDefined();
    }).pipe(Effect.provide(serviceLayer));
  });

  it.effect("skips pbcopy when launch is called without a prompt", () => {
    const { serviceLayer, calls } = makeTestLayer({
      existingPaths: INSTALLED_PATHS,
      onRun: (call) => {
        if (call.command === "osascript" && call.args[1]?.includes("is running")) {
          return { code: 0, stdout: "true\n" };
        }
        return { code: 0, stdout: "" };
      },
    });
    return Effect.gen(function* () {
      const skydive = yield* SkydiveService.SkydiveService;
      const result = yield* skydive.launch({});
      expect(result.launched).toBe(true);
      expect(result.promptCopied).toBe(false);
      expect(calls.some((call) => call.command === "pbcopy")).toBe(false);
    }).pipe(Effect.provide(serviceLayer));
  });

  it.effect(
    "starts ChatGPT in the background when stopped and waits before sending shortcut",
    () => {
      let runningChecks = 0;
      const { serviceLayer, calls } = makeTestLayer({
        existingPaths: INSTALLED_PATHS,
        onRun: (call) => {
          if (call.command === "osascript" && call.args[1]?.includes("is running")) {
            runningChecks += 1;
            return { code: 0, stdout: runningChecks >= 2 ? "true\n" : "false\n" };
          }
          return { code: 0, stdout: "" };
        },
      });
      return Effect.gen(function* () {
        const skydive = yield* SkydiveService.SkydiveService;
        const fiber = yield* Effect.forkChild(skydive.launch({}));
        yield* TestClock.adjust(Duration.seconds(1));
        const result = yield* Fiber.join(fiber);
        expect(result.launched).toBe(true);
        expect(
          calls.some(
            (call) =>
              call.command === "open" && call.args.join(" ") === "-g -a /Applications/ChatGPT.app",
          ),
        ).toBe(true);
        expect(
          calls.some(
            (call) =>
              call.command === "osascript" &&
              call.args[1]?.includes('tell application "System Events"'),
          ),
        ).toBe(true);
      }).pipe(Effect.provide(serviceLayer));
    },
  );

  it.effect(
    "fails with launch_failed without sending keystrokes or touching clipboard if ChatGPT never finishes starting",
    () => {
      const { serviceLayer, calls } = makeTestLayer({
        existingPaths: INSTALLED_PATHS,
        onRun: (call) => {
          if (call.command === "osascript" && call.args[1]?.includes("is running")) {
            return { code: 0, stdout: "false\n" };
          }
          return { code: 0, stdout: "" };
        },
      });
      return Effect.gen(function* () {
        const skydive = yield* SkydiveService.SkydiveService;
        const fiber = yield* Effect.forkChild(
          Effect.flip(skydive.launch({ prompt: "Do not clobber clipboard" })),
        );
        yield* TestClock.adjust(Duration.seconds(5));
        const error = yield* Fiber.join(fiber);
        expect(error.code).toBe("launch_failed");
        expect(calls.some((call) => call.command === "pbcopy")).toBe(false);
        expect(
          calls.some(
            (call) =>
              call.command === "osascript" &&
              call.args[1]?.includes('tell application "System Events"'),
          ),
        ).toBe(false);
      }).pipe(Effect.provide(serviceLayer));
    },
  );

  it.effect(
    "prefers ~/Applications/ChatGPT.app when /Applications/ChatGPT.app lacks Skydive.app and uses its CFBundleIdentifier",
    () => {
      const { serviceLayer, calls } = makeTestLayer({
        existingPaths: new Set([
          "/Applications/ChatGPT.app",
          "/Users/tester/Applications/ChatGPT.app",
          "/Users/tester/Applications/ChatGPT.app/Contents/Resources/Skydive.app",
        ]),
        onRun: (call) => {
          if (call.command === "plutil" && call.args[1] === "CFBundleIdentifier") {
            return { code: 0, stdout: "com.openai.chat\n" };
          }
          if (call.command === "plutil" && call.args[1] === "CFBundleShortVersionString") {
            return { code: 0, stdout: "26.1214.1\n" };
          }
          if (
            call.command === "osascript" &&
            call.args[1] === 'application id "com.openai.chat" is running'
          ) {
            return { code: 0, stdout: "true\n" };
          }
          return { code: 0, stdout: "" };
        },
      });
      return Effect.gen(function* () {
        const skydive = yield* SkydiveService.SkydiveService;
        const state = yield* skydive.getState;
        expect(state).toMatchObject({
          installed: true,
          chatGptAppPath: "/Users/tester/Applications/ChatGPT.app",
          skydiveVersion: "26.1214.1",
        });

        const result = yield* skydive.launch({});
        expect(result.launched).toBe(true);
        expect(
          calls.some(
            (call) =>
              call.command === "osascript" &&
              call.args[1] === 'application id "com.openai.chat" is running',
          ),
        ).toBe(true);
      }).pipe(Effect.provide(serviceLayer));
    },
  );

  it.effect("returns accessibility_denied when System Events rejects keystrokes", () => {
    const { serviceLayer } = makeTestLayer({
      existingPaths: INSTALLED_PATHS,
      onRun: (call) => {
        if (call.command === "osascript" && call.args[1]?.includes("is running")) {
          return { code: 0, stdout: "true\n" };
        }
        if (call.command === "osascript" && call.args[1]?.includes("System Events")) {
          return {
            code: 1,
            stderr:
              "execution error: System Events got an error: osascript is not allowed to send keystrokes. (1002)",
          };
        }
        return { code: 0 };
      },
    });
    return Effect.gen(function* () {
      const skydive = yield* SkydiveService.SkydiveService;
      const error = yield* Effect.flip(skydive.launch({ prompt: "Click Save" }));
      expect(error.code).toBe("accessibility_denied");
      expect(error.detail).toContain("Accessibility");
    }).pipe(Effect.provide(serviceLayer));
  });
});
