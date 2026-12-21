import { describe, expect, it } from "vite-plus/test";

import { resolveMobileLocaleSelection } from "./locales";

describe("resolveMobileLocaleSelection", () => {
  it("uses Japanese when no language is saved", () => {
    expect(resolveMobileLocaleSelection(undefined, ["en-US"]).catalogLocale).toBe("ja");
  });

  it("keeps an explicitly saved language", () => {
    expect(resolveMobileLocaleSelection("en", ["ja-JP"]).catalogLocale).toBe("en");
    expect(resolveMobileLocaleSelection("ja", ["en-US"]).catalogLocale).toBe("ja");
  });

  it("follows the device language for system default and falls back to Japanese", () => {
    expect(resolveMobileLocaleSelection("system", ["fr-FR"]).catalogLocale).toBe("fr");
    expect(resolveMobileLocaleSelection("system", ["th-TH"]).catalogLocale).toBe("ja");
  });
});
