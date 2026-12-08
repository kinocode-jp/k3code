import { resolveTracingConfig } from "./tracing";

/** Disabled in K3 Code (no telemetry / trace uploads). */
export const connectionTracesAvailable = resolveTracingConfig() !== null && false;

/** Disabled in K3 Code. */
export function ConnectionTracesSwitch() {
  return null;
}
