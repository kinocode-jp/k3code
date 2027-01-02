import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  ProviderInstanceConfigMap,
  ProviderInstanceEnvironmentVariable,
} from "./providerInstance.ts";

const decodeConfigMap = Schema.decodeSync(ProviderInstanceConfigMap);
const decodeEnvironmentVariable = Schema.decodeUnknownSync(ProviderInstanceEnvironmentVariable);

it("reads the Gemini Web name saved by v0.2.62 and earlier as the current one", () => {
  const instances = decodeConfigMap({
    geminidock: { driver: "geminidock", enabled: true },
    geminidock_work: { driver: "geminidock" },
  });
  expect(instances).toEqual({
    geminiWeb: { driver: "geminiWeb", enabled: true },
    geminidock_work: { driver: "geminiWeb" },
  });
});

describe("ProviderInstanceEnvironmentVariable", () => {
  it("treats a stored reference as sensitive even when the flag is missing or false", () => {
    const secret = { provider: "onepassword", reference: "op://Private/item/field" };
    expect(decodeEnvironmentVariable({ name: "API_KEY", secret })).toMatchObject({
      value: secret,
      sensitive: true,
    });
    expect(decodeEnvironmentVariable({ name: "API_KEY", sensitive: false, secret }).sensitive).toBe(
      true,
    );
  });
});
