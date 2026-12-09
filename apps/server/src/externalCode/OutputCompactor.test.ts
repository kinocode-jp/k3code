import { describe, expect, it } from "vite-plus/test";

import { compactCommandOutput } from "./OutputCompactor.ts";

describe("OutputCompactor", () => {
  it("compacts vitest failures and strips ANSI codes", () => {
    const stdout = [
      "\u001b[32m✓\u001b[39m src/a.test.ts (12 tests) 15ms",
      "\u001b[32m✓\u001b[39m src/b.test.ts (8 tests) 10ms",
      "\u001b[31mFAIL\u001b[39m src/c.test.ts > math > adds numbers",
      "AssertionError: expected 3 to be 4",
      "  - Expected: 4",
      "  + Received: 3",
      "Test Files  1 failed | 2 passed (3)",
      "Tests       1 failed | 20 passed (21)",
    ].join("\n");

    const result = compactCommandOutput({
      command: "vitest",
      args: ["run"],
      stdout,
      stderr: "",
      exitCode: 1,
      timedOut: false,
    });

    expect(result.format).toBe("vitest-jest");
    expect(result.text).toContain("FAIL src/c.test.ts");
    expect(result.text).toContain("AssertionError");
    expect(result.text).toContain("Test Files  1 failed");
    expect(result.text).not.toContain("\u001b[");
  });

  it("compacts TypeScript compiler errors", () => {
    const stdout = [
      "Building project...",
      "src/foo.ts(12,5): error TS2322: Type 'string' is not assignable to type 'number'.",
      "Some noise line",
      "Found 1 error.",
    ].join("\n");

    const result = compactCommandOutput({
      command: "tsc",
      args: ["--noEmit"],
      stdout,
      stderr: "",
      exitCode: 2,
      timedOut: false,
    });

    expect(result.format).toBe("tsc");
    expect(result.text).toContain("error TS2322");
    expect(result.text).toContain("Found 1 error.");
    expect(result.text).not.toContain("Some noise line");
  });

  it("compacts pytest output and redacts secrets", () => {
    const stdout = [
      "collected 5 items",
      "tests/test_auth.py ....F",
      "FAILED tests/test_auth.py::test_token - AssertionError",
      "E   AssertionError: token=ghp_1234567890abcdefghijklmnop123456",
      "=== 1 failed, 4 passed in 0.21s ===",
    ].join("\n");

    const result = compactCommandOutput({
      command: "pytest",
      args: [],
      stdout,
      stderr: "",
      exitCode: 1,
      timedOut: false,
    });

    expect(result.format).toBe("pytest");
    expect(result.text).toContain("FAILED tests/test_auth.py::test_token");
    expect(result.text).toContain("[REDACTED");
    expect(result.text).not.toContain("ghp_1234567890");
  });
});
