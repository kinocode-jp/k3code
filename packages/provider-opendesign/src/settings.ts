// Shared with the client settings form; keep schema code browser-safe.
import {
  CustomModelSetting,
  makeBinaryPathSetting,
  makeProviderSettingsSchema,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const OpenDesignSettings = makeProviderSettingsSchema(
  {
    enabled: Schema.Boolean.pipe(
      Schema.withDecodingDefault(Effect.succeed(false)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    binaryPath: makeBinaryPathSetting("od").pipe(
      Schema.annotateKey({
        title: "Binary path",
        description: "OpenDesign CLI (od / od.cmd)",
        providerSettingsForm: { placeholder: "od", clearWhenEmpty: "omit" },
      }),
    ),
    agentId: Schema.String.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Agent ID",
        description:
          "モデルでエージェントを選ばずに実行するときのエージェント ID です。空欄の場合は OpenDesign の既定のエージェントを使います。",
        providerSettingsForm: { clearWhenEmpty: "omit" },
      }),
    ),
    customModels: Schema.Array(CustomModelSetting).pipe(
      Schema.withDecodingDefault(Effect.succeed([])),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
  },
  {
    order: ["binaryPath", "agentId"],
  },
);
export type OpenDesignSettings = typeof OpenDesignSettings.Type;
