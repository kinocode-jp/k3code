import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderInstanceMutation,
  type ServerSettings,
} from "@t3tools/contracts";

export const geminiDriver = ProviderDriverKind.make("pi");
export const geminiArgs = "--no-extensions --provider k3-gemini --model auto --models k3-gemini/*";
export const geminiId = ProviderInstanceId.make("pi_k3_gemini");

export function geminiChatMutation(
  instances: ServerSettings["providerInstances"],
  enabled: boolean,
) {
  const current = instances[geminiId];
  if (
    current &&
    (current.driver !== geminiDriver ||
      !current.config ||
      typeof current.config !== "object" ||
      !("launchArgs" in current.config) ||
      current.config.launchArgs !== geminiArgs)
  )
    return null;
  if (!current && !enabled) return null;
  return {
    operation: current ? "upsert" : "create",
    instanceId: geminiId,
    instance: {
      ...(current ?? {
        driver: geminiDriver,
        displayName: "Gemini Web",
        config: { launchArgs: geminiArgs },
      }),
      enabled,
    },
  } satisfies ProviderInstanceMutation;
}
