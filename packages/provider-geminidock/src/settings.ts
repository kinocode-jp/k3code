import { makeProviderSettingsSchema, ProviderDriverKind } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";

export const kind = ProviderDriverKind.make("geminidock");
export const GeminiDockSettings = makeProviderSettingsSchema(
  {
    enabled: Schema.Boolean.pipe(
      Schema.withDecodingDefault(Effect.succeed(false)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
  },
  { order: [] },
);
export type GeminiDockSettings = typeof GeminiDockSettings.Type;
