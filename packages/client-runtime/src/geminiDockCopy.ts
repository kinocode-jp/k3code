import { mSource, msg, type M } from "gt-i18n";

// The Mac's bridge and failure adapter write these sentences in English.
const texts = new Map<string, string>([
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
    "Gemini could not switch models or send the request.",
    msg("Gemini could not switch models or send the request."),
  ],
  [
    "The GeminiDock helper did not run on the Mac.",
    msg("The Gemini Web helper did not run on the Mac."),
  ],
  ["Gemini stopped partway through the task.", msg("Gemini stopped partway through the task.")],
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
