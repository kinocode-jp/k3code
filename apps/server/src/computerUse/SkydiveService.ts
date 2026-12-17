import {
  DEFAULT_SKYDIVE_SHORTCUT,
  parseSkydiveShortcut,
  SkydiveError,
  type SkydiveLaunchInput,
  type SkydiveLaunchResult,
  type SkydiveState,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import { buildSkydiveShortcutAppleScript } from "./SkydiveShortcut.ts";

const DEFAULT_CHATGPT_BUNDLE_ID = "com.openai.codex";
const BUNDLE_ID_PATTERN = /^[A-Za-z0-9.-]+$/;
const LAUNCH_POLL_ATTEMPTS = 8;
const LAUNCH_POLL_INTERVAL = Duration.millis(400);
const POST_LAUNCH_SETTLE = Duration.millis(300);
const SHORT_COMMAND_TIMEOUT = Duration.seconds(5);

function isAccessibilityDeniedStderr(stderr: string): boolean {
  const lower = stderr.toLowerCase();
  return (
    lower.includes("not allowed to send keystrokes") ||
    lower.includes("not allowed assistive access") ||
    lower.includes("assistive access") ||
    lower.includes("(-1719)") ||
    lower.includes("(-25211)") ||
    lower.includes("(1002)")
  );
}

export class SkydiveService extends Context.Service<
  SkydiveService,
  {
    readonly getState: Effect.Effect<SkydiveState>;
    readonly launch: (
      input: SkydiveLaunchInput,
    ) => Effect.Effect<SkydiveLaunchResult, SkydiveError>;
  }
>()("t3/computerUse/SkydiveService") {}

const make = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const processRunner = yield* ProcessRunner.ProcessRunner;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const hostPlatform = yield* HostProcess.Platform;
  const homeDirectory = yield* HostProcess.HomeDirectory;

  const readShortcut = () =>
    settings.getSettings.pipe(
      Effect.map((current) => current.skydiveShortcut || DEFAULT_SKYDIVE_SHORTCUT),
      Effect.orElseSucceed(() => DEFAULT_SKYDIVE_SHORTCUT),
    );

  const findInstallation = Effect.fn("SkydiveService.findInstallation")(function* () {
    const candidates = [
      "/Applications/ChatGPT.app",
      path.join(homeDirectory, "Applications", "ChatGPT.app"),
    ];
    let fallback: { readonly chatGptAppPath: string; readonly skydiveAppPath: null } | null = null;
    for (const chatGptAppPath of candidates) {
      const chatGptExists = yield* fs
        .exists(chatGptAppPath)
        .pipe(Effect.orElseSucceed(() => false));
      if (!chatGptExists) continue;

      const resourcesDir = path.join(chatGptAppPath, "Contents", "Resources");
      const skydiveAppPath = path.join(resourcesDir, "Skydive.app");
      const hyperdriveAppPath = path.join(resourcesDir, "Hyperdrive.app");
      const hasSkydive = yield* fs.exists(skydiveAppPath).pipe(Effect.orElseSucceed(() => false));
      const helperPath = hasSkydive
        ? skydiveAppPath
        : (yield* fs.exists(hyperdriveAppPath).pipe(Effect.orElseSucceed(() => false)))
          ? hyperdriveAppPath
          : null;

      if (helperPath !== null) {
        return {
          chatGptAppPath,
          skydiveAppPath: helperPath,
        };
      }
      fallback ??= { chatGptAppPath, skydiveAppPath: null };
    }
    return fallback;
  });

  const readBundleIdentifier = Effect.fn("SkydiveService.readBundleIdentifier")(function* (
    chatGptAppPath: string,
  ) {
    const infoPlistPath = path.join(chatGptAppPath, "Contents", "Info.plist");
    const result = yield* processRunner
      .run({
        command: "plutil",
        args: ["-extract", "CFBundleIdentifier", "raw", "-o", "-", infoPlistPath],
        timeout: SHORT_COMMAND_TIMEOUT,
      })
      .pipe(Effect.orElseSucceed(() => null));
    const candidate = result && result.code === 0 ? result.stdout.trim() : "";
    return BUNDLE_ID_PATTERN.test(candidate) ? candidate : DEFAULT_CHATGPT_BUNDLE_ID;
  });

  const readSkydiveVersion = Effect.fn("SkydiveService.readSkydiveVersion")(function* (
    skydiveAppPath: string,
  ) {
    const infoPlistPath = path.join(skydiveAppPath, "Contents", "Info.plist");
    const result = yield* processRunner
      .run({
        command: "plutil",
        args: ["-extract", "CFBundleShortVersionString", "raw", "-o", "-", infoPlistPath],
        timeout: SHORT_COMMAND_TIMEOUT,
      })
      .pipe(Effect.orElseSucceed(() => null));
    if (!result || result.code !== 0) return null;
    const version = result.stdout.trim();
    return version.length > 0 ? version : null;
  });

  const isChatGptRunning = Effect.fn("SkydiveService.isChatGptRunning")(function* (
    bundleId: string,
  ) {
    const result = yield* processRunner
      .run({
        command: "osascript",
        args: ["-e", `application id "${bundleId}" is running`],
        timeout: SHORT_COMMAND_TIMEOUT,
      })
      .pipe(Effect.orElseSucceed(() => null));
    return result !== null && result.code === 0 && result.stdout.trim().toLowerCase() === "true";
  });

  const getState: Effect.Effect<SkydiveState> = Effect.gen(function* () {
    const shortcut = yield* readShortcut();
    if (hostPlatform !== "darwin") {
      return {
        supported: false,
        installed: false,
        chatGptAppPath: null,
        skydiveVersion: null,
        shortcut,
        platform: hostPlatform,
      };
    }

    const installation = yield* findInstallation();
    if (!installation) {
      return {
        supported: true,
        installed: false,
        chatGptAppPath: null,
        skydiveVersion: null,
        shortcut,
        platform: hostPlatform,
      };
    }

    const skydiveVersion = installation.skydiveAppPath
      ? yield* readSkydiveVersion(installation.skydiveAppPath)
      : null;

    return {
      supported: true,
      installed: installation.skydiveAppPath !== null,
      chatGptAppPath: installation.chatGptAppPath,
      skydiveVersion,
      shortcut,
      platform: hostPlatform,
    };
  }).pipe(Effect.withSpan("SkydiveService.getState"));

  const ensureChatGptRunning = Effect.fn("SkydiveService.ensureChatGptRunning")(function* (
    chatGptAppPath: string,
  ) {
    const bundleId = yield* readBundleIdentifier(chatGptAppPath);
    if (yield* isChatGptRunning(bundleId)) return;

    const openResult = yield* processRunner
      .run({
        command: "open",
        args: ["-g", "-a", chatGptAppPath],
        timeout: SHORT_COMMAND_TIMEOUT,
      })
      .pipe(
        Effect.mapError(
          (cause) =>
            new SkydiveError({
              code: "launch_failed",
              detail: "Could not start the ChatGPT desktop app.",
              cause,
            }),
        ),
      );
    if (openResult.code !== 0) {
      return yield* new SkydiveError({
        code: "launch_failed",
        detail:
          openResult.stderr.trim() ||
          `Could not start the ChatGPT desktop app (exit ${String(openResult.code)}).`,
      });
    }

    for (let attempt = 0; attempt < LAUNCH_POLL_ATTEMPTS; attempt += 1) {
      yield* Effect.sleep(LAUNCH_POLL_INTERVAL);
      if (yield* isChatGptRunning(bundleId)) {
        yield* Effect.sleep(POST_LAUNCH_SETTLE);
        return;
      }
    }

    return yield* new SkydiveError({
      code: "launch_failed",
      detail: "ChatGPT did not finish launching in time. Open ChatGPT manually and try again.",
    });
  });

  const copyPromptToClipboard = Effect.fn("SkydiveService.copyPromptToClipboard")(function* (
    prompt: string,
  ) {
    const copyResult = yield* processRunner
      .run({
        command: "pbcopy",
        args: [],
        stdin: prompt,
        timeout: SHORT_COMMAND_TIMEOUT,
      })
      .pipe(
        Effect.mapError(
          (cause) =>
            new SkydiveError({
              code: "launch_failed",
              detail: "Could not copy the prompt to the macOS clipboard.",
              cause,
            }),
        ),
      );
    if (copyResult.code !== 0) {
      return yield* new SkydiveError({
        code: "launch_failed",
        detail:
          copyResult.stderr.trim() ||
          `Could not copy the prompt to the macOS clipboard (exit ${String(copyResult.code)}).`,
      });
    }
  });

  const launch = Effect.fn("SkydiveService.launch")(function* (input: SkydiveLaunchInput) {
    if (hostPlatform !== "darwin") {
      return yield* new SkydiveError({
        code: "unsupported_platform",
        detail: `OpenAI Skydive is currently only available in the macOS ChatGPT desktop app (this host is ${hostPlatform}).`,
      });
    }

    const installation = yield* findInstallation();
    if (!installation || installation.skydiveAppPath === null) {
      return yield* new SkydiveError({
        code: "not_installed",
        detail: installation
          ? "ChatGPT is installed, but this version does not include Skydive. Update the macOS ChatGPT app to a build with Skydive support."
          : "ChatGPT for macOS is not installed in /Applications or ~/Applications.",
      });
    }

    const configuredShortcut = yield* readShortcut();
    const parsedShortcut = parseSkydiveShortcut(configuredShortcut);
    if (!parsedShortcut) {
      return yield* new SkydiveError({
        code: "invalid_shortcut",
        detail: `Invalid Skydive shortcut "${configuredShortcut}". Use a modifier plus a key, such as "Control+Space" or "Option+Space".`,
      });
    }

    yield* ensureChatGptRunning(installation.chatGptAppPath);

    const trimmedPrompt = input.prompt?.trim() ?? "";
    const promptCopied = trimmedPrompt.length > 0;
    if (promptCopied) {
      yield* copyPromptToClipboard(trimmedPrompt);
    }

    const script = buildSkydiveShortcutAppleScript(parsedShortcut);
    const triggerResult = yield* processRunner
      .run({
        command: "osascript",
        args: ["-e", script],
        timeout: SHORT_COMMAND_TIMEOUT,
      })
      .pipe(
        Effect.mapError(
          (cause) =>
            new SkydiveError({
              code: "launch_failed",
              detail: "Could not invoke macOS System Events to trigger Skydive.",
              cause,
            }),
        ),
      );

    if (triggerResult.code !== 0) {
      const stderr = triggerResult.stderr.trim();
      if (isAccessibilityDeniedStderr(stderr)) {
        return yield* new SkydiveError({
          code: "accessibility_denied",
          detail: promptCopied
            ? `Prompt copied to clipboard, but K3 Code needs macOS Accessibility permission to send ${parsedShortcut.normalized}. Allow access in System Settings -> Privacy & Security -> Accessibility, or press ${parsedShortcut.normalized} manually.`
            : `K3 Code needs macOS Accessibility permission to send ${parsedShortcut.normalized}. Allow access in System Settings -> Privacy & Security -> Accessibility, or press ${parsedShortcut.normalized} manually.`,
        });
      }
      return yield* new SkydiveError({
        code: "launch_failed",
        detail:
          stderr ||
          `Could not send the Skydive shortcut ${parsedShortcut.normalized} (exit ${String(triggerResult.code)}).`,
      });
    }

    return {
      launched: true,
      promptCopied,
      shortcut: parsedShortcut.normalized,
      message: promptCopied
        ? `Opened OpenAI Skydive (${parsedShortcut.normalized}) and copied the prompt to the clipboard. Press Command+D then Command+V in Skydive to paste it.`
        : `Opened OpenAI Skydive (${parsedShortcut.normalized}).`,
    };
  });

  return SkydiveService.of({
    getState,
    launch,
  });
});

export const layer = Layer.effect(SkydiveService, make);
