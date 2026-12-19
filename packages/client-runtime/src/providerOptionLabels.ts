/**
 * Translatable names for the model options a provider reports. An agent names its controls and
 * choices in English (`Fast Mode`, `Reasoning`, `High`), and the pickers show those names where
 * the rest of the UI is in the user's language. A name this table does not list is the agent's own
 * wording or a model's own tier, and shows as it was reported.
 */
import { mFallback, msg, type M, type Msg } from "gt-i18n";

const PROVIDER_OPTION_NAMES: Readonly<Record<string, string | Msg>> = {
  Agent: msg({ context: "model option name" })`Agent`,
  Auto: msg({ context: "model option name" })`Auto`,
  Build: msg({ context: "model option name" })`Build`,
  Default: msg({ context: "model option name" })`Default`,
  Effort: msg({ context: "model option name" })`Effort`,
  "Extra High": msg({ context: "model option name" })`Extra High`,
  Fast: msg({ context: "model option name" })`Fast`,
  "Fast Mode": msg({ context: "model option name" })`Fast Mode`,
  High: msg({ context: "model option name" })`High`,
  Low: msg({ context: "model option name" })`Low`,
  Max: msg({ context: "model option name" })`Max`,
  Medium: msg({ context: "model option name" })`Medium`,
  Minimal: msg({ context: "model option name" })`Minimal`,
  Mode: msg({ context: "model option name" })`Mode`,
  None: msg({ context: "model option name" })`None`,
  Normal: msg({ context: "model option name" })`Normal`,
  Off: msg({ context: "model option name" })`Off`,
  On: msg({ context: "model option name" })`On`,
  Plan: msg({ context: "model option name" })`Plan`,
  Reasoning: msg({ context: "model option name" })`Reasoning`,
  "Reasoning effort": msg({ context: "model option name" })`Reasoning effort`,
  "Service Tier": msg({ context: "model option name" })`Service Tier`,
  Speed: msg({ context: "model option name" })`Speed`,
  Standard: msg({ context: "model option name" })`Standard`,
  Thinking: msg({ context: "model option name" })`Thinking`,
  Ultrafast: msg({ context: "model option name" })`Ultrafast`,
};

/** @public */
export function providerOptionNameLabel(name: string, resolve: M = mFallback): string {
  const trimmed = name.trim();
  const key = Object.hasOwn(PROVIDER_OPTION_NAMES, name)
    ? name
    : Object.hasOwn(PROVIDER_OPTION_NAMES, trimmed)
      ? trimmed
      : null;
  return key === null ? name : resolve(PROVIDER_OPTION_NAMES[key]!);
}
