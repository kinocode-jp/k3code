import type { M } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";
import { providerOptionNameLabel } from "./providerOptionLabels.ts";

const translate = (() => "翻訳") as unknown as M;

describe("providerOptionNameLabel", () => {
  it("keeps a name the table does not list as the agent wrote it", () => {
    expect(providerOptionNameLabel("Nova 9", translate)).toBe("Nova 9");
    expect(providerOptionNameLabel("high", translate)).toBe("high");
  });

  it("shows a listed name in English until a locale resolves it", () => {
    expect(providerOptionNameLabel("High")).toBe("High");
  });

  it("resolves a listed name through the resolver it is given", () => {
    expect(providerOptionNameLabel("High", translate)).toBe("翻訳");
    expect(providerOptionNameLabel(" Thinking ", translate)).toBe("翻訳");
  });
});
