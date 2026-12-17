import type { ParsedSkydiveShortcut, SkydiveShortcutModifier } from "@t3tools/contracts";

const APPLESCRIPT_MODIFIER: Readonly<Record<SkydiveShortcutModifier, string>> = {
  control: "control down",
  option: "option down",
  shift: "shift down",
  command: "command down",
};

export function buildSkydiveShortcutAppleScript(shortcut: ParsedSkydiveShortcut): string {
  const modifiers = shortcut.modifiers.map((modifier) => APPLESCRIPT_MODIFIER[modifier]).join(", ");
  return `tell application "System Events" to key code ${shortcut.keyCode} using {${modifiers}}`;
}
