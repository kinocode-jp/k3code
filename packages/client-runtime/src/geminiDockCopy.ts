import type { ServerProvider } from "@t3tools/contracts";
import { mSource, msg, type M } from "gt-i18n";

export function geminiDockGuidance(provider: ServerProvider, resolve: M) {
  const windows = provider.geminiDockPlatform === "win32";
  const step = provider.geminiDockSetup;
  const guidance = {
    unsupported: msg("Select Windows or an Apple Silicon Mac with macOS 15 or later."),
    install: windows
      ? msg("Install Gemini for Windows, then check again.")
      : msg("Install Gemini in Applications on the Mac, then check again."),
    locked: msg("Unlock the Mac, then check again."),
    accessibility: msg(
      "On the Mac, open System Settings → Privacy & Security → Accessibility. Allow K3 Code and gemini-ax-helper if listed.",
    ),
    open: windows
      ? msg("Open Gemini on Windows and sign in.")
      : msg("Open Gemini on the Mac and sign in."),
    folder: windows
      ? provider.geminiDockFolders?.length
        ? msg("Close settings in Gemini on Windows and leave the input empty before sending.")
        : msg(
            "In Gemini on Windows, attach your project folder once in Task. Leave the input empty. K3 Code can reuse connected folders.",
          )
      : msg(
          "In Gemini on the Mac, sign in and add your project under Settings → Tasks → Connected folders.",
        ),
    ready: windows
      ? msg(
          "Choose a model and Full access. Gemini opens automatically. Answer questions in K3 Code or in Gemini on Windows.",
        )
      : msg("Folder access detected. Choose Gemini Task and Full access in a connected project."),
    error: windows
      ? msg("Could not check Gemini Web. Check Windows PowerShell and reopen Gemini.")
      : msg("Could not check Gemini Web. Restart K3 Code on the Mac and try again."),
  };
  return {
    hint: resolve(
      step
        ? guidance[step]
        : windows
          ? msg("Run Gemini Task on Windows. Requires the Gemini app and Full access.")
          : msg(
              "Run Gemini Task on an Apple Silicon Mac. Requires the Gemini app and Full access.",
            ),
    ),
    folders: resolve(
      windows
        ? msg(
            "Gemini can read and edit everything in a connected folder. For the full list, open Settings → Tasks in Gemini on Windows and check again.",
          )
        : msg(
            "Gemini can read and edit these folders and everything inside them. Add or remove folders in Gemini on the Mac.",
          ),
    ),
    error: resolve(guidance.error),
    download: resolve(
      windows ? msg("Download Gemini for Windows") : msg("Download Gemini for Mac"),
    ),
  };
}

const texts = new Map<string, string>([
  [
    "Check Gemini on Windows. The task may still be running.",
    msg("Check Gemini on Windows. The task may still be running."),
  ],
  [
    "Gemini did not return a complete result. Check the task on Windows.",
    msg("Gemini did not return a complete result. Check the task on Windows."),
  ],
  [
    "Another Gemini task is running on Windows. Wait for it to finish.",
    msg("Another Gemini task is running on Windows. Wait for it to finish."),
  ],
  [
    "Open an empty Gemini task on Windows and attach this project folder. Leave the input box empty.",
    msg(
      "Open an empty Gemini task on Windows and attach this project folder. Leave the input box empty.",
    ),
  ],
  [
    "Gemini's window is blank. Bring it to the front once on Windows, then try again.",
    msg("Gemini's window is blank. Bring it to the front once on Windows, then try again."),
  ],
  [
    "Allow K3 Code under Accessibility in System Settings on the Mac, then try again.",
    msg("Allow K3 Code under Accessibility in System Settings on the Mac, then try again."),
  ],
  [
    "K3 Code could not open the Gemini window. Unlock the Mac, open Gemini, then try again.",
    msg("K3 Code could not open the Gemini window. Unlock the Mac, open Gemini, then try again."),
  ],
  [
    "Gemini could not start a new task. Check on the Mac that tasks are available in Gemini.",
    msg("Gemini could not start a new task. Check on the Mac that tasks are available in Gemini."),
  ],
  [
    "Gemini could not use this project's folder. Check that Gemini management lists it as connected.",
    msg(
      "Gemini could not use this project's folder. Check that Gemini management lists it as connected.",
    ),
  ],
  [
    "Gemini did not list this project's folder. If it is on an external drive, the drive may be busy. Wait, then try again. If this continues, quit and reopen Gemini on the Mac.",
    msg(
      "Gemini did not list this project's folder. If it is on an external drive, the drive may be busy. Wait, then try again. If this continues, quit and reopen Gemini on the Mac.",
    ),
  ],
  [
    "This task was not sent to Gemini. Wait a moment, then try again.",
    msg("This task was not sent to Gemini. Wait a moment, then try again."),
  ],
  [
    "Gemini could not switch models or send the request.",
    msg("Gemini could not switch models or send the request."),
  ],
  [
    "The GeminiDock helper did not run on the Mac.",
    msg("The Gemini Web helper did not run on the Mac."),
  ],
  ["Gemini stopped partway through the task.", msg("Gemini stopped partway through the task.")],
  [
    "Gemini is waiting for your confirmation. Open Gemini on Windows.",
    msg("Gemini is waiting for your confirmation. Open Gemini on Windows."),
  ],
  [
    "Gemini is waiting for your confirmation. Open Gemini on the Mac.",
    msg("Gemini is waiting for your confirmation. Open Gemini on the Mac."),
  ],
  [
    "This task's conversation is no longer in Gemini.",
    msg("This task's conversation is no longer in Gemini."),
  ],
  [
    "The task did not finish in time. It may still be running in Gemini.",
    msg("The task did not finish in time. It may still be running in Gemini."),
  ],
  [
    "Could not confirm that Gemini stopped. Check Gemini on the Mac.",
    msg("Could not confirm that Gemini stopped. Check Gemini on the Mac."),
  ],
  [
    "Gemini ran this task without a backup. To undo its changes, use your own copy, such as Git.",
    msg(
      "Gemini ran this task without a backup. To undo its changes, use your own copy, such as Git.",
    ),
  ],
]);

/** Translates the leading GeminiDock sentence and keeps any technical detail after it as written. */
export function geminiDockText(message: string, resolve: M = mSource): string | null {
  const end = message.indexOf("\n\n");
  const text = texts.get(end < 0 ? message : message.slice(0, end));
  return text === undefined ? null : resolve(text) + (end < 0 ? "" : message.slice(end));
}
