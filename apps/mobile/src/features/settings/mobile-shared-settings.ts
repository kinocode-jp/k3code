import { ServerSettingsPatch, type EnvironmentId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";

const wire = Schema.fromJsonString(ServerSettingsPatch);
export type PendingSettings = Readonly<Record<string, string>>;

export function decodePending(value: string | undefined) {
  return value ? Option.getOrUndefined(Schema.decodeOption(wire)(value)) : undefined;
}

export function queueSettings(
  current: PendingSettings = {},
  ids: readonly EnvironmentId[],
  patch: ServerSettingsPatch,
) {
  const next = { ...current };
  for (const id of ids) {
    const prior = decodePending(current[id]);
    next[id] = Schema.encodeSync(wire)({
      ...(patch.backgroundActivityProfile === undefined
        ? prior
        : Object.fromEntries(
            Object.entries(prior ?? {}).filter(
              ([key]) =>
                key !== "automaticGitFetchInterval" && key !== "providerHealthRefreshInterval",
            ),
          )),
      ...patch,

      ...(prior?.worktreeCleanup?.mode === "custom" && patch.worktreeCleanup?.mode === "custom"
        ? {
            worktreeCleanup: {
              mode: "custom" as const,
              rules: { ...prior.worktreeCleanup.rules, ...patch.worktreeCleanup.rules },
            },
          }
        : {}),
      ...(prior?.sourceControlWritingStyle && patch.sourceControlWritingStyle
        ? {
            sourceControlWritingStyle: {
              ...prior.sourceControlWritingStyle,
              ...patch.sourceControlWritingStyle,
            },
          }
        : {}),
      ...(prior?.spendLimits && patch.spendLimits
        ? { spendLimits: { ...prior.spendLimits, ...patch.spendLimits } }
        : {}),
    });
  }
  return next;
}

export function acknowledgeSettings(
  current: PendingSettings = {},
  id: EnvironmentId,
  sent: string,
) {
  if (current[id] !== sent) return current;
  const next = { ...current };
  delete next[id];
  return next;
}
